import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { windows } from "./platform.ts";

const root = join(import.meta.dir, "..");
const manifest = (name: string, version: string): string => JSON.stringify({ name, version });

function files(dir: string, contents: Record<string, string>): void {
	for (const [name, text] of Object.entries(contents)) {
		mkdirSync(dirname(join(dir, name)), { recursive: true });
		writeFileSync(join(dir, name), text);
	}
}

describe.skipIf(!windows)("omo-mods update from PowerShell", () => {
	let base = "";
	let release = "";
	let server: ReturnType<typeof Bun.serve>;
	const git = Bun.which("git") ?? "git";

	function commit(cwd: string, ...args: string[]): void {
		const done = Bun.spawnSync([git, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=", ...args], { cwd });
		if (done.exitCode !== 0) throw new Error(done.stderr.toString());
	}

	beforeAll(() => {
		base = mkdtempSync(join(tmpdir(), "omo-install-"));
		release = join(base, "release");
		files(release, {
			"package.json": manifest("omo-mods", "1.9.0"),
			"dist/bin/omo-mods.js": 'console.log("cli ran:", process.argv.slice(2).join(" "));\n',
			"bench/보고서.md": "not needed to run",
		});
		commit(release, "init", "-q", "-b", "main");
		commit(release, "add", ".");
		commit(release, "commit", "-q", "-m", "earlier release");
		commit(base, "clone", "-q", release, "behind");
		files(release, { "package.json": manifest("omo-mods", "2.0.0") });
		commit(release, "commit", "-q", "-am", "release");
		commit(release, "archive", "--format=zip", "--prefix=trac3r00-omo-mods-abc1234/", "-o", join(base, "release.zip"), "main");
		commit(release, "checkout", "-q", "-b", "newer-lockfile");
		files(release, { "bun.lock": '{ "lockfileVersion": 99, "workspaces": { "": { "name": "omo-mods" } }, "packages": {} }' });
		commit(release, "add", ".");
		commit(release, "commit", "-q", "-m", "newer lockfile");
		commit(release, "archive", "--format=zip", "--prefix=trac3r00-omo-mods-abc1234/", "-o", join(base, "newer-lockfile.zip"), "newer-lockfile");
		commit(release, "checkout", "-q", "main");
		server = Bun.serve({
			port: 0,
			fetch(request) {
				const { pathname } = new URL(request.url);
				if (request.headers.has("authorization")) return new Response("", { status: 401 });
				if (pathname === "/repos/trac3r00/omo-mods/contents/install.ps1") return new Response(Bun.file(join(root, "install.ps1")));
				if (pathname === "/repos/trac3r00/omo-mods/zipball/main") return new Response(Bun.file(join(base, "release.zip")));
				if (pathname === "/repos/trac3r00/omo-mods/zipball/newer-lockfile") return new Response(Bun.file(join(base, "newer-lockfile.zip")));
				return new Response("", { status: 404 });
			},
		});
	});
	afterAll(async () => {
		await server?.stop(true);
		rmSync(base, { recursive: true, force: true });
	});

	type Before = "copy" | "checkout" | "nothing" | "someone else's folder";

	function prepare(before: Before, folder: string) {
		const home = mkdtempSync(join(base, "home-"));
		const mods = join(home, folder);
		const dir = join(mods, "omo-mods");
		mkdirSync(mods, { recursive: true });
		files(join(home, "stubs"), { "omo.cmd": "@exit /b 0\r\n" });
		if (before === "checkout") {
			commit(mods, "clone", "-q", join(base, "behind"), dir);
			commit(dir, "remote", "set-url", "origin", release);
		}
		if (before === "copy") files(dir, { "package.json": manifest("omo-mods", "1.5.0"), "src/mine.ts": "my edit" });
		if (before === "someone else's folder") files(dir, { "package.json": manifest("other", "1.0.0"), "notes.txt": "keep" });
		const system = process.env.SystemRoot ?? "C:\\Windows";
		const path = [join(home, "stubs"), dirname(process.execPath), join(system, "System32"), join(system, "System32", "WindowsPowerShell", "v1.0")];
		const update = async (flags: string[] = [], options: { git?: boolean; token?: string; api?: string } = {}) => {
			const { PATH: _path, Path: _Path, ...rest } = process.env;
			const child = Bun.spawn([process.execPath, join(root, "bin", "omo-mods.ts"), "update", ...flags], {
				cwd: home, stdout: "pipe", stderr: "pipe",
				env: { ...rest, PATH: [...path, ...(options.git ? [dirname(git)] : [])].join(";"), USERPROFILE: home, OMO_MODS_DIR: dir, OMO_MODS_BIN_DIR: join(home, "bin"), GITHUB_API_URL: server.url.origin + (options.api ?? ""), GITHUB_TOKEN: options.token ?? "" },
			});
			const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
			return { code, output: stdout + stderr };
		};
		const version = (path: string): string => (JSON.parse(readFileSync(join(path, "package.json"), "utf8")) as { version: string }).version;
		return { home, dir, update, version, beside: () => readdirSync(mods).filter((name) => name !== "omo-mods") };
	}

	for (const [before, folder] of [["copy", "mods"], ["copy", "my mods"], ["nothing", "my mods"]] as const) {
		test(`updates ${before} in "${folder}" on a computer without Git`, async () => {
			const t = prepare(before, folder);
			const r = await t.update();
			expect(r.output).toContain("cli ran: setup --replace");
			expect({ code: r.code, version: t.version(t.dir), bench: existsSync(join(t.dir, "bench")) }).toEqual({ code: 0, version: "2.0.0", bench: false });
			expect(t.beside()).toEqual(before === "copy" ? ["omo-mods.previous"] : []);
			if (before === "copy") expect(readFileSync(join(`${t.dir}.previous`, "src/mine.ts"), "utf8")).toBe("my edit");
			const command = Bun.spawnSync(["cmd.exe", "/d", "/c", join(t.home, "bin", "omo-mods.cmd"), "status"], { env: { ...process.env, USERPROFILE: t.home } });
			expect(command.stdout.toString()).toBe("cli ran: status\n");
		}, 60_000);
	}

	test("an expired GitHub sign-in does not stop the update", async () => {
		const t = prepare("copy", "mods");
		const r = await t.update([], { token: "expired" });
		expect({ code: r.code, version: t.version(t.dir) }).toEqual({ code: 0, version: "2.0.0" });
	}, 60_000);

	test("a second update keeps one earlier version, not a pile of them", async () => {
		const t = prepare("copy", "mods");
		await t.update();
		const r = await t.update();
		expect({ code: r.code, beside: t.beside(), previous: t.version(`${t.dir}.previous`) }).toEqual({ code: 0, beside: ["omo-mods.previous"], previous: "2.0.0" });
	}, 60_000);

	test("updates with a Bun too old to read the lockfile", async () => {
		const t = prepare("copy", "mods");
		const r = await t.update(["--ref", "newer-lockfile"]);
		expect(r.output).toContain("cli ran: setup --replace");
		expect({ code: r.code, version: t.version(t.dir) }).toEqual({ code: 0, version: "2.0.0" });
	}, 60_000);

	test("a Git checkout stays one and moves forward", async () => {
		const t = prepare("checkout", "my mods");
		const r = await t.update([], { git: true });
		expect(r.output).toContain("cli ran: setup --replace");
		expect({ code: r.code, version: t.version(t.dir), git: existsSync(join(t.dir, ".git")), beside: t.beside() }).toEqual({ code: 0, version: "2.0.0", git: true, beside: [] });
	}, 60_000);

	for (const [name, before, flags, options, message] of [
		["the installer cannot be downloaded", "copy", [], { api: "/unavailable" }, "could not download install.ps1 from GitHub (HTTP 404)"],
		["the version does not exist", "copy", ["--ref", "missing"], {}, "could not download trac3r00/omo-mods (missing)"],
		["a checkout is updated without Git", "checkout", [], {}, "git is not on Path"],
		["the folder is not omo-mods", "someone else's folder", [], {}, "exists and is not omo-mods"],
	] as const) {
		test(`changes nothing when ${name}`, async () => {
			const t = prepare(before, "my mods");
			const contents = () => readdirSync(t.dir, { recursive: true }).toSorted();
			const earlier = contents();
			const r = await t.update([...flags], options);
			expect(r.output).toContain(message);
			expect({ code: r.code, contents: contents(), beside: t.beside() }).toEqual({ code: 1, contents: earlier, beside: [] });
		}, 60_000);
	}

	test("updates while a running program has omo-mods loaded, as /mods update does", async () => {
		const t = prepare("copy", "mods");
		await t.update();
		const loaded = Bun.spawn([process.execPath, "-e", `await import(${JSON.stringify(join(t.dir, "dist", "bin", "omo-mods.js"))}); console.log("ready"); setInterval(() => {}, 1000);`], { cwd: t.home, stdout: "pipe" });
		try {
			let printed = "";
			for await (const chunk of loaded.stdout) {
				printed += new TextDecoder().decode(chunk);
				if (printed.includes("ready")) break;
			}
			expect(printed).toContain("ready");
			const r = await t.update();
			expect({ code: r.code, stillRunning: loaded.exitCode === null }).toEqual({ code: 0, stillRunning: true });
		} finally {
			loaded.kill();
			await loaded.exited;
		}
	}, 60_000);

	test("changes nothing while another program uses the folder", async () => {
		const t = prepare("copy", "mods");
		const holder = Bun.spawn(["cmd.exe", "/d", "/c", "pause"], { cwd: t.dir, stdin: "pipe", stdout: "ignore" });
		try {
			const r = await t.update();
			expect(r.output).toContain("is in use, so nothing was changed");
			expect({ code: r.code, version: t.version(t.dir), beside: t.beside() }).toEqual({ code: 1, version: "1.5.0", beside: [] });
		} finally {
			holder.kill();
			await holder.exited;
		}
	}, 60_000);
});
