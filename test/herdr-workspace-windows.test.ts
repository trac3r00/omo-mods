import { expect, test } from "bun:test";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

// Bundle each mod's real imports; only the app boundary is fake. No global module mocks or child processes.
async function load(file: string, host: object = {}, ui: object = {}) {
	const result = await Bun.build({
		entrypoints: [join(import.meta.dir, "../herdr-app/mods", `omo-${file}.js`)],
		plugins: [{ name: "herdr-shared-transport", setup(build) {
			build.onResolve({ filter: /^\.\/remote\.js$/ }, () => ({ path: join(import.meta.dir, "../herdr-app/mods/omo-session/remote.js") }));
		} }],
		external: ["herdr", "gpui-kit", "gpui-base"], format: "cjs", target: "node",
	});
	const output = result.outputs[0];
	if (!result.success || !output) throw new AggregateError(result.logs);
	return runInNewContext(`${await output.text()}\nmodule.exports`, {
		module: { exports: {} },
		require: (name: string) => {
			if (name === "herdr") return host;
			if (name === "gpui-kit" || name === "gpui-base") return { View: class {}, ...ui };
			throw new Error(`Unexpected module: ${name}`);
		},
	});
}

function context() {
	const tasks: Promise<unknown>[] = [];
	const cx = {
		notify() {},
		spawn(run: (view: object) => Promise<unknown>) { tasks.push(run(cx)); },
		async drain() { while (tasks.length) await tasks.shift(); },
	};
	return cx;
}

const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
const missing = { code: 1, stdout: "", stderr: "not found" };
const windows = () => ({ platform: "windows" });

test.each(["git", "files", "changes"])("%s reads the shown remote terminal's folder on its machine, not the underlying local pane", async mod => {
	const local = { pane: "p1", tab: "tab", terminal: "t1", cwd: "/local" };
	const remote = { pane: "imac/p5", tab: "imac/tab", terminal: "imac/t5", cwd: "/remote" };
	const focus = { ...local, shown: null as string | null };
	const calls: { cwd: string; on: string | null }[] = [];
	const { default: Panel } = await load(`${mod}/main`, {
		focused: () => focus, panes: () => [local, remote], props: () => ({}), window: () => ({ platform: "macos" }),
		spaces: () => [{ active: true, machine: null, folder: local.cwd }],
		exec: async (cmd: string, args: string[], opts: { cwd: string; on: string | null }) => {
			if (cmd === "sh") return ok();
			if (args.includes("--show-toplevel")) calls.push(opts);
			return missing;
		},
	});
	const view = new Panel(), cx = context();
	view.saved = new Map();
	view.input = { set_value() {} };
	view.refresh(cx);
	await cx.drain();
	focus.shown = remote.terminal;
	view.refresh(cx);
	await cx.drain();
	expect(calls).toEqual([{ cwd: "/local", on: null }, { cwd: "/remote", on: "imac" }]);
});

test("Files resolves drive URIs, relative backslashes and UNC parents without escaping the share", async () => {
	const paths = await load("files/paths");
	expect(paths.resolveLink("C:\\Docs\\a.md", "file:///D:/A%20B/test.md")).toEqual({ file: "D:/A B/test.md" });
	expect(paths.resolveLink("C:\\Docs\\a.md", "..\\src\\b.ts")).toEqual({ file: "C:/src/b.ts" });
	expect(paths.resolvePath("..\\..\\b", "\\\\server\\share\\src")).toBe("//server/share/b");
	expect(paths.resolvePath("dir\\file", "/work")).toBe("/work/dir\\file");
	expect(paths.resolveLink("/work/a.md", "//example.test/a")).toEqual({ url: "https://example.test/a" });
});

test("terminal links accept absolute Windows paths without cwd and decode drive URLs before sharing", async () => {
	const requests: unknown[] = [];
	const { handleLink } = await load("files/link", {
		window: windows, run() {}, setShared: (_key: string, value: unknown) => requests.push(value),
	});
	const source = { machine: "pc", cwd: null };
	for (const path of ["C:\\Docs\\a.ts", "\\\\server\\share\\a.ts"]) {
		expect(await handleLink({ link: { kind: "file", path, line: 7, column: 3 }, source })).toBe("handled");
		expect(requests.at(-1)).toMatchObject({ machine: "pc", path: path.replaceAll("\\", "/"), line: 7, column: 3 });
	}
	expect(await handleLink({ link: { kind: "url", raw: "omo-open:///D%3A/A%20B/a.ts" }, source })).toBe("handled");
	expect(requests.at(-1)).toMatchObject({ path: "D:/A B/a.ts" });
	expect(await handleLink({ link: { kind: "file", path: "relative.ts" }, source })).toBe("pass");
});

test("terminal clicks follow the live Files switch without reopening a disabled panel", async () => {
	const actions: unknown[] = [];
	let panel_files = false;
	const { handleLink } = await load("files/link", {
		window: () => ({ platform: "macos" }), layoutOptions: () => ({ panel_files }),
		appHome: () => "/app", home: () => "/me", readTextFile: async () => null,
		run: (name: string) => actions.push(name), setShared: (key: string) => actions.push(key),
		exec: async (...args: unknown[]) => {
			if (args[0] === "/me/.bun/bin/bun") return missing;
			actions.push(args);
			return ok();
		},
	});
	const source = { machine: null, cwd: "/work" };
	const link = { kind: "url", raw: "omo-open:///work/A%20B.md", url: "omo-open:///work/A%20B.md" };
	expect(await handleLink({ link: { kind: "file", raw: "A.md:3", path: "/work/A.md", line: 3 }, source })).toBe("pass");
	expect(await handleLink({ link: { kind: "file", raw: "file:///work/A.md", path: "/work/A.md" }, source })).toBe("pass");
	expect(actions).toEqual([]);
	expect(await handleLink({ link, source })).toBe("handled");
	expect(actions.splice(0)).toEqual([["open", ["/work/A B.md"]]]);
	await expect(handleLink({ link, source: { ...source, machine: "remote" } })).rejects.toThrow(missing.stderr);
	expect(actions).toEqual([]);
	panel_files = true;
	expect(await handleLink({ link, source })).toBe("handled");
	expect(actions).toEqual(["omo.files.open", "layout.select", "layout.show"]);
});

test.each([false, true])("web links open with the Windows default browser regardless of Files (%s)", async panel_files => {
	const calls: unknown[] = [];
	const { handleLink } = await load("files/link", {
		window: windows, layoutOptions: () => ({ panel_files }), exec: async (...args: unknown[]) => { calls.push(args); return ok(); },
	});
	const url = "https://example.test/?a=1&b=2";
	expect(await handleLink({ link: { kind: "url", url }, source: { machine: "remote" } })).toBe("handled");
	const [command, args] = calls[0] as [string, string[]];
	expect([calls.length, command]).toEqual([1, "powershell.exe"]);
	expect(args.at(-1)).toContain("Start-Process");
	expect(decodeURIComponent(/UnescapeDataString\('([^']+)'\)/.exec(args.at(-1) ?? "")?.[1] ?? "")).toBe(url);
});

test("Windows opens a UNC path literally, and never through explorer.exe whose exit code is always 1", async () => {
	const calls: unknown[] = [];
	const { openFile } = await load("files/media", {
		window: windows, exec: async (...args: unknown[]) => { calls.push(args); return ok(); },
	});
	await openFile("//server/share/A B/a.txt", null);
	const [command, args] = calls[0] as [string, string[]];
	expect([calls.length, command]).toEqual([1, "powershell.exe"]);
	expect(args.at(-1)).toContain("Invoke-Item -LiteralPath");
	expect(decodeURIComponent(/UnescapeDataString\('([^']+)'\)/.exec(args.at(-1) ?? "")?.[1] ?? "")).toBe("//server/share/A B/a.txt");
});

for (const machine of [null, "pc"]) {
	test(`Files opens a reference inside a native ${machine ?? "local"} Windows pane without sh or losing the root`, async () => {
		const cwd = "C:\\Work Space", file = "C:\\Work Space\\src\\한's [a].ts";
		const reads: unknown[] = [], calls: string[] = [];
		const { default: Files } = await load("files/main", {
			window: () => ({ platform: machine ? "linux" : "windows" }), props: () => ({}), run() {},
			spaces: () => [{ active: true, machine }], focused: () => ({ pane: "p" }), panes: () => [{ pane: "p", cwd }],
			exec: async (cmd: string, args: string[], opts: { on: string | null }) => {
				if (cmd === "git") return missing;
				calls.push(cmd);
				if (!/^powershell(?:\.exe)?$/i.test(cmd) || opts?.on !== machine) return missing;
				const script = args.join(" ");
				if (script.includes("Get-ChildItem")) return ok('{"name":"src","dir":true}\r\n');
				if (script.includes("한's") || !script.includes("LiteralPath")) return missing;
				return ok(`${file}\r\n`);
			},
			readTextFile: async (...args: unknown[]) => { reads.push(args); return "abc"; },
			theme: () => ({}), settings: () => ({}),
		}, { EditorState: { new: () => ({}) } });
		const view = new Files(), cx = context();
		view.saved = new Map();
		view.openSequence = 0;
		view.refresh(cx);
		await cx.drain();
		view.openReference({ path: "src\\한's [a].ts:9:2", machine }, cx);
		await cx.drain();
		expect(calls).not.toContain("sh");
		expect(view.actionError).toBeNull();
		expect(view.root).toBe("C:/Work Space");
		expect([...view.folders]).toEqual(["src"]);
		expect(reads).toEqual([["C:/Work Space/src/한's [a].ts", { on: machine }]]);
		expect(view.jumpHint).toBe("Line 9:2");
	});
}

test("a Windows client still lists a remote POSIX folder through sh, with the path separate", async () => {
	const calls: unknown[] = [];
	const { default: Files } = await load("files/main", {
		window: windows, props: () => ({ file: "/work/a.txt" }),
		exec: async (cmd: string, args: string[], opts: object) => {
			calls.push([cmd, args.at(-1), opts]);
			return ok("f\0file\0");
		},
	});
	const view = new Files();
	await view.loadFolder("", { cwd: "/work/a b", on: "linux" });
	expect(calls).toEqual([["sh", "/work/a b", { on: "linux" }]]);
});

test("Git matches native pane paths to Git worktrees by component and machine, not prefix", async () => {
	const { default: Git } = await load("git/main", {
		agents: () => [], spaces: () => [], panes: () => [
			{ terminal: "t1", cwd: "c:\\Work\\repo\\src" }, { terminal: "t2", cwd: "C:\\Work\\repo-old" },
			{ terminal: "pc/t3", cwd: "C:/Work/repo" }, { terminal: "t4", cwd: "/Work/Repo" },
		],
	});
	const git = new Git();
	expect(git.sessionsIn("C:/Work/repo", null).map(({ pane }: { pane: { terminal: string } }) => pane.terminal)).toEqual(["t1"]);
	expect(git.sessionsIn("/Work/repo", null)).toEqual([]);
});

const worktrees = "worktree C:/Work/repo\r\nbranch refs/heads/main\r\n\r\nworktree D:\\second\r\nbranch refs/heads/topic\r\n\r\n";
async function repoExec(cmd: string, args: string[]) {
	if (cmd === "gh") return args.includes("list") ? ok("[]") : args.includes("repo") ? ok("https://example.test/repo\r\n") : missing;
	if (args.includes("--show-toplevel")) return missing;
	if (args.includes("--absolute-git-dir")) return ok("C:\\Work\\repo\\.git\r\n");
	if (args.includes("core.bare")) return ok("true\r\n");
	if (args.includes("worktree")) return ok(worktrees);
	return ok();
}

test("Git recognizes a native bare checkout and separates CRLF worktrees", async () => {
	const { default: Git } = await load("git/main", { exec: repoExec });
	const data = await new Git().read({ cwd: "C:\\Work\\repo", on: null });
	expect(data.top).toBe("C:/Work/repo");
	expect(data.worktrees).toMatchObject([{ path: "C:/Work/repo", branch: "main" }, { path: "D:/second", branch: "topic" }]);
});

test("Changes associates the checkout with its PR and opens Create via the host URL action", async () => {
	let click: ((event: object, cx: object) => void) | undefined;
	const builder = () => {
		let id = "";
		const node: object = new Proxy({}, { get: (_, key) => (arg: unknown, branch: unknown) => {
			if (key === "id") id = String(arg);
			if (key === "when" && arg && typeof branch === "function") branch(node);
			if (key === "on_click" && id === "pr-create" && typeof arg === "function") click = (e, cx) => arg(e, cx);
			return node;
		} });
		return node;
	};
	const { default: Changes } = await load("changes/main", {
		exec: repoExec, window: windows, focused: () => null, spaces: () => [{ active: true, folder: "C:\\Work\\repo\\src" }],
	}, { div: builder, h_flex: builder, v_flex: builder });
	const view = new Changes(), cx = context();
	view.input = { set_value() {} };
	view.refresh(cx);
	await cx.drain();
	expect(view.pre).toEqual(["--work-tree", "C:/Work/repo"]);
	expect(view.worktrees).toHaveLength(2);
	view.workSection({});
	const opened: string[] = [];
	click?.({}, { open_url: (url: string) => opened.push(url) });
	expect(opened).toEqual(["https://example.test/repo/compare/main?expand=1"]);
});
