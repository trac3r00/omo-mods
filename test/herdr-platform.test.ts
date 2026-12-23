import { afterAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { posixTest } from "./platform.ts";

const scratch = mkdtempSync(join(tmpdir(), "herdr-platform-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const mods = join(import.meta.dir, "../herdr-app/mods");

async function load(file: string, host: object = {}, globals: object = {}) {
	const result = await Bun.build({
		entrypoints: [join(mods, file)],
		plugins: [{ name: "herdr-shared-transport", setup(build) {
			build.onResolve({ filter: /^\.\/remote\.js$/ }, () => ({ path: join(mods, "omo-session/remote.js") }));
		} }],
		external: ["herdr", "gpui-kit", "gpui-base"], format: "cjs", target: "node",
	});
	const output = result.outputs[0];
	if (!result.success || !output) throw new AggregateError(result.logs);
	return runInNewContext(`${await output.text()}\nmodule.exports`, {
		module: { exports: {} }, TextEncoder, URL, ...globals,
		require: (name: string) => (name === "herdr" ? host : { View: class {} }),
	});
}

type Call = { cmd: string; args: string[]; on: string | null };
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
const recorder = (platform: string, reply: (call: Call) => ReturnType<typeof ok> = () => ok()) => {
	const calls: Call[] = [];
	return { calls, host: {
		window: () => ({ platform }), appHome: () => "/app",
		exec: async (cmd: string, args: string[] = [], options?: { on?: string | null }) => {
			const call = { cmd, args, on: options?.on ?? null };
			calls.push(call);
			return reply(call);
		},
	} };
};
const decoded = (script: string) => [...script.matchAll(/UnescapeDataString\('([^']*)'\)/g)].map((m) => decodeURIComponent(m[1] ?? ""));
const reply = () => ok(JSON.stringify({ path: "mods/omo-files/.cache/x.png", width: 10, height: 20, pages: 3, page: 2 }));
const hostile = "C:\\Users\\한 글\\a b\\Bob's ’ $(x) `y`.pdf";

test.each([
	["pdf", hostile], ["image", hostile.replace("pdf", "heic")], ["image", hostile.replace("pdf", "png")],
])("Windows previews a %s through Windows PowerShell with the path only as encoded data", async (type, file) => {
	const h = recorder("windows", reply);
	const { loadMedia } = await load("omo-files/media.js", h.host);
	expect(await loadMedia(file, null, 2, type)).toMatchObject({ pages: 3, page: 2 });
	expect(h.calls.map((c) => c.cmd)).toEqual(["powershell.exe"]);
	const script = h.calls[0]?.args.at(-1) ?? "";
	expect(decoded(script)).toContain(file);
	expect(script).not.toContain("Bob's");
});

function png(width: number, height: number) {
	const bytes = Buffer.alloc(33);
	Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(bytes);
	bytes.writeUInt32BE(width, 16);
	bytes.writeUInt32BE(height, 20);
	return bytes;
}

async function linux(tools: Record<string, string>) {
	const root = mkdtempSync(join(scratch, "한 글 "));
	const bin = join(root, "bin");
	mkdirSync(bin);
	writeFileSync(join(root, "page.png"), png(1191, 1684));
	for (const [name, body] of Object.entries(tools)) {
		writeFileSync(join(bin, name), `#!/bin/sh\nPAGE='${join(root, "page.png")}'\n${body}\n`);
		chmodSync(join(bin, name), 0o755);
	}
	const python = execFileSync("python3", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).trim();
	const h = { calls: [] as Call[] };
	const { loadMedia } = await load("omo-files/media.js", {
		window: () => ({ platform: "linux" }), appHome: () => root,
		exec: async (cmd: string, args: string[]) => {
			h.calls.push({ cmd, args, on: null });
			const run = Bun.spawnSync([python, ...args], { env: { PATH: bin } });
			return { code: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
		},
	});
	const file = (name: string) => {
		const path = join(root, name);
		writeFileSync(path, "source");
		return path;
	};
	return { root, loadMedia, file, cache: join(root, "mods/omo-files/.cache") };
}

const last = 'for a in "$@"; do last=$a; done';
const poppler = {
	pdfinfo: 'echo "Pages:          3"; echo "Page    2 size:      595 x 842 pts (A4)"',
	pdftoppm: `${last}; echo "$@" > "$PAGE.args"; /bin/cp "$PAGE" "$last.png"`,
};

posixTest("Linux renders one PDF page with pdftoppm, at the macOS size and with the macOS cache rules", async () => {
	const l = await linux(poppler);
	mkdirSync(l.cache, { recursive: true });
	for (let i = 0; i < 400; i++) {
		writeFileSync(join(l.cache, `old-${i}`), "");
		utimesSync(join(l.cache, `old-${i}`), i + 1, i + 1);
	}
	const media = await l.loadMedia(l.file("보고서 1.pdf"), null, 9, "pdf");
	expect(media).toMatchObject({ width: 1191, height: 1684, pages: 3, page: 3 });
	expect(media.path).toMatch(/^mods\/omo-files\/\.cache\/[\w-]+-page-3\.png$/);
	expect(readFileSync(join(l.root, "page.png.args"), "utf8")).toContain("-f 3 -l 3 -singlefile -png -scale-to 1684");
	expect(readdirSync(l.cache)).toHaveLength(300);
	expect(existsSync(join(l.root, media.path))).toBe(true);
	expect(existsSync(join(l.cache, "old-0"))).toBe(false);
});

posixTest("Linux falls back to mutool for a PDF", async () => {
	const l = await linux({ mutool: `if [ "$1" = show ]; then echo 4; else for a in "$@"; do [ "$p" = -o ] && /bin/cp "$PAGE" "$a"; p=$a; done; fi` });
	expect(await l.loadMedia(l.file("a.pdf"), null, 2, "pdf")).toMatchObject({ pages: 4, page: 2, width: 1191 });
});

posixTest.each([
	["pdf", "a.pdf", /poppler-utils/],
	["image", "a.tiff", /Install imagemagick/],
	["image", "a.heic", /libheif-examples/],
])("Linux without a %s tool for %s names the package to install", async (type, name, message) => {
	const l = await linux({});
	await expect(l.loadMedia(l.file(name), null, 1, type)).rejects.toThrow(message);
});

posixTest.each([
	["heif-convert", "a b.heic", '/bin/cp "$PAGE" "${2%.png}-1.png"'],
	["convert", "[0] a:b.tiff", `${last}; /bin/cp "$PAGE" "\${last#png:}"`],
])("Linux converts with %s", async (tool, name, body) => {
	const l = await linux({ [tool]: body });
	const media = await l.loadMedia(l.file(name), null, 1, "image");
	expect(media).toMatchObject({ width: 1191, height: 1684, pages: 1 });
	expect(media.path).toEndWith(".png");
	expect(readdirSync(l.cache)).toHaveLength(1);
});

test("a Linux app bot is found by its own command and opened by its launcher, here and on another machine", async () => {
	const h = recorder("linux", (call) => (call.cmd === "uname" ? ok("Linux\n") : ok()));
	const statuses: Record<string, { state: string }> = {};
	const { Bots } = await load("omo-bots/bots.js", { ...h.host,
		shared: () => statuses, setShared: (_key: string, value: object) => Object.assign(statuses, value),
	});
	for (const machine of [undefined, "box"]) {
		h.calls.length = 0;
		const bots = new Bots({}, { watch: false });
		const bot = { id: "g", adapter: "app", app: "Grok Bot", machine };
		bots.config = { bots: [bot] };
		const tasks: Promise<void>[] = [];
		const cx = { notify() {}, spawn: (run: (cx: object) => Promise<void>) => tasks.push(run(cx)) };
		bots.refresh(cx);
		await Promise.all(tasks);
		await bots.openApp(bot);
		expect(statuses.g?.state).toBe("unknown");
		const real = h.calls.filter((c) => c.cmd !== "uname");
		expect(real.map((c) => [c.cmd, c.on])).toEqual([["pgrep", machine ?? null], ["sh", machine ?? null]]);
		const pattern = new RegExp(real[0]?.args.at(-1) ?? "", "i");
		for (const line of ["grok-bot", "/opt/Grok Bot/grok-bot --x", "/usr/bin/grok_bot"]) expect(pattern.test(line)).toBe(true);
		for (const line of ["vim /home/me/grok-bot", "pgrep -i -f grok", "grok-bot-helper"]) expect(pattern.test(line)).toBe(false);
		expect(real[1]?.args.slice(2)).toEqual(["sh", "Grok Bot", "grok-bot"]);
	}
});

posixTest("the Linux launcher starts the desktop entry, and says what to set when there is none", async () => {
	const h = recorder("linux");
	const { Bots } = await load("omo-bots/bots.js", h.host);
	await new Bots({}, { watch: false }).openApp({ adapter: "app", app: "Grok Bot" });
	const bin = mkdtempSync(join(scratch, "launch-"));
	const launch = () => Bun.spawnSync(["/bin/sh", ...(h.calls[0]?.args ?? [])], { env: { PATH: bin } });
	const missing = launch();
	expect(missing.exitCode).toBe(1);
	expect(missing.stderr.toString()).toContain("omo-bots.json");
	writeFileSync(join(bin, "gtk-launch"), `#!/bin/sh\n[ "$1" = grok-bot ] || exit 1\necho "$1" > '${join(bin, "started")}'\n`);
	chmodSync(join(bin, "gtk-launch"), 0o755);
	expect(launch().exitCode).toBe(0);
	expect(readFileSync(join(bin, "started"), "utf8")).toBe("grok-bot\n");
});

const hcPaths = await import(join(mods, "omo-files/open-link.mjs"));

test("the link opener finds hc where each system installs it, else leaves it to Path", () => {
	const home = mkdtempSync(join(scratch, "home-"));
	const local = join(home, "Local");
	const env = { LOCALAPPDATA: local };
	expect(hcPaths.localHcPath(env, "win32", home)).toBe("hc");
	mkdirSync(join(local, "Programs", "herdr-core"), { recursive: true });
	writeFileSync(join(local, "Programs", "herdr-core", "hc.exe"), "");
	expect(hcPaths.localHcPath(env, "win32", home)).toBe(join(local, "Programs", "herdr-core", "hc.exe"));
	expect(hcPaths.localHcPath(env, "linux", home)).toBe("hc");
});

const snapshotModule = await import(join(mods, "omo-files/snapshot.mjs"));
const script = (args: string[]) => Buffer.from(args.at(-1) ?? "", "base64").toString("utf16le");
const values = (text: string) => [...text.matchAll(/FromBase64String\('([^']*)'\)/g)].map((m) => Buffer.from(m[1] ?? "", "base64").toString());

test("Windows opens a copied file through Start-Process, never explorer.exe whose exit code is always 1", async () => {
	const file = await snapshotModule.prepareFile({
		path: "/r/a b.log", targets: null, platform: "win32", tempRoot: scratch,
		editor: { code: null, remoteSsh: false },
		runRemote: async () => JSON.stringify({ data: Buffer.from("x").toString("base64") }),
	});
	try {
		expect(file.command).toBe("powershell.exe");
		expect(values(script(file.args))).toEqual(["notepad.exe", `"${file.snapshot}"`]);
	} finally { await file.close(); }
});

test("Windows uses VS Code's program, since its .cmd launcher cannot be started", async () => {
	const root = mkdtempSync(join(scratch, "vscode-"));
	mkdirSync(join(root, "bin"));
	for (const name of ["Code.exe", "bin/code.cmd"]) writeFileSync(join(root, name), "");
	const editor = snapshotModule.detectEditor(() => join(root, "bin", "code.cmd"), "win32");
	expect(editor.code).toBe(join(root, "Code.exe"));
	const file = await snapshotModule.prepareFile({
		path: "/r/a b.ts", line: 3, targets: ["dev@box"], platform: "win32",
		editor: { code: editor.code, remoteSsh: true }, runRemote: async () => JSON.stringify({ path: "/r/a b.ts" }),
	});
	expect(file.command).toBe("powershell.exe");
	expect(values(script(file.args))).toEqual([editor.code, '"--remote" "ssh-remote+dev@box" "--goto" "/r/a b.ts:3"']);
});

test.each([
	["macos", [["stat", "-f"]]],
	["linux", [["stat", "-f"], ["stat", "-c"]]],
	["windows", [["powershell.exe", "-NoProfile"]]],
])("the session panel reads when a transcript last changed on %s", async (platform, commands) => {
	const h = recorder(platform, (call) => (platform === "linux" && call.args[0] === "-f" ? { code: 1, stdout: "", stderr: "" } : ok("1700000000\n")));
	const { modifiedAt } = await load("omo-session/main.js", h.host);
	expect(await modifiedAt("/s/a b.jsonl", null)).toBe(1_700_000_000_000);
	expect(h.calls.map((c) => [c.cmd, c.args[0]])).toEqual(commands);
});

test("Windows expands an SSH Include pattern without sh", async () => {
	const h = recorder("windows", () => ok("C:\\Users\\me\\.ssh\\config.d\\a\r\n"));
	const { expandGlob } = await load("omo-machines/store.js", h.host, { localStorage: undefined });
	expect(await expandGlob("C:\\Users\\me/.ssh/config.d/*")).toEqual(["C:\\Users\\me\\.ssh\\config.d\\a"]);
	expect(h.calls.map((c) => c.cmd)).toEqual(["powershell.exe"]);
	expect(decoded(h.calls[0]?.args.at(-1) ?? "")).toEqual(["C:\\Users\\me/.ssh/config.d/*"]);
});

const setup = await import(join(mods, "omo-machines/ssh-setup.mjs"));

test("a Windows computer installs a key on Mac or Linux without ssh-copy-id; others keep it", () => {
	expect(setup.unixKeyCommand(["u@h"], "darwin")[0]).toBe("ssh-copy-id");
	expect(setup.unixKeyCommand(["u@h"], "linux")[0]).toBe("ssh-copy-id");
	expect(setup.unixKeyCommand(["u@h"], "win32")[0]).toBe("ssh");
});

posixTest("the key added from Windows lands once, privately, after whatever the file held", () => {
	const home = mkdtempSync(join(scratch, "remote-"));
	mkdirSync(join(home, ".ssh"));
	writeFileSync(join(home, ".ssh", "authorized_keys"), "ssh-rsa OLD no-newline");
	const remote = setup.unixKeyCommand(["u@h"], "win32")[1].at(-1);
	for (let i = 0; i < 2; i++) execFileSync("sh", ["-c", remote], { env: { HOME: home, PATH: "/usr/bin:/bin" }, input: "ssh-ed25519 AAAAkey\n" });
	expect(readFileSync(join(home, ".ssh", "authorized_keys"), "utf8").split("\n").filter(Boolean)).toEqual(["ssh-rsa OLD no-newline", "ssh-ed25519 AAAAkey"]);
});
