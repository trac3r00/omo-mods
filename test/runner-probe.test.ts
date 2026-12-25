import { afterEach, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { statusLines } from "../src/modules/runner/cli.ts";
import { parseProbe, PROBE_SCRIPT, probeAll, probeRunner, type Exec } from "../src/modules/runner/remote.ts";
import { leaveWhenOwnerGone } from "../src/modules/dashboard/teardown.ts";
import { Herdr } from "../src/shared/herdr.ts";
import { writeOwner } from "../src/modules/dashboard/config.ts";
import { posixTest } from "./platform.ts";

const dirs: string[] = [];
function temporary(): string {
	const dir = mkdtempSync(join(tmpdir(), "runner-probe-"));
	dirs.push(dir);
	return dir;
}
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("overlapping refreshes and duplicate runners share a bounded remote scan", async () => {
	const gate = Promise.withResolvers<{ code: number; stdout: string; stderr: string }>();
	const calls: { argv: string[]; timeout?: number }[] = [];
	const exec: Exec = (argv, options) => {
		calls.push({ argv, timeout: options?.timeoutMs });
		return gate.promise;
	};
	const first = probeAll([{ name: "r1" }, { name: "r1" }], exec);
	const second = probeAll([{ name: "r1" }], exec);
	expect(calls).toHaveLength(1);
	expect(calls[0]?.argv.at(-1)).toStartWith("timeout -k 5s 45s ");
	expect(calls[0]?.timeout).toBe(55_000);
	gate.resolve({ code: 0, stdout: '{"sessions":[]}', stderr: "" });
	expect((await first).every((status) => status.up)).toBe(true);
	await second;
	await probeRunner({ name: "r1" }, exec);
	expect(calls).toHaveLength(2);
});

test("a crashed probe reports its error, not bun's source frame", async () => {
	const stderr = "1 | \n2 | const fs = require(\"node:fs\");\n6 | const load1 = Number(fs.readFileSync(\"/proc/loadavg\"));\n                            ^\nENOENT: no such file or directory, open '/proc/loadavg'\n";
	const [status] = await probeAll([{ name: "r-crash" }], async () => ({ code: 1, stdout: "", stderr }));
	expect(status?.up).toBe(false);
	expect(status?.error).toBe("ENOENT: no such file or directory, open '/proc/loadavg'");
});

posixTest("the probe script reports host facts on the platform it runs on", async () => {
	// An empty home keeps the scan off this machine's own transcripts.
	const child = spawn(process.execPath, ["-e", PROBE_SCRIPT], { env: { ...process.env, HOME: temporary() }, stdio: ["ignore", "pipe", "pipe"] });
	let out = "";
	let err = "";
	child.stdout.on("data", (data) => { out += data; });
	child.stderr.on("data", (data) => { err += data; });
	expect((await once(child, "close"))[0], err).toBe(0);
	const facts = parseProbe(out);
	expect(facts.cores).toBeGreaterThan(0);
	expect(facts.load1).toBeGreaterThanOrEqual(0);
	expect(facts.totalMb).toBeGreaterThan(0);
	expect(facts.availMb).toBeGreaterThan(0);
	expect(facts.sessions).toEqual([]);
}, 30_000);

posixTest("the probe lists Claude Code sessions whose process still runs, with Claude's own title", async () => {
	const home = temporary();
	const write = (path: string, text: string, mode = 0o644) => { mkdirSync(dirname(join(home, path)), { recursive: true }); writeFileSync(join(home, path), text, { mode }); };
	write(".local/bin/claude", "#!/bin/sh\n[ \"$1\" = --version ] && echo '2.1.358 (Claude Code)' && exit\nread line\n", 0o755);
	const open = spawn(join(home, ".local/bin/claude"), [], { stdio: ["pipe", "ignore", "ignore"] });
	await once(open, "spawn");
	const session = (pid: number, id: string) => write(`.claude/sessions/${pid}.json`, JSON.stringify({ pid, sessionId: id, cwd: "/src/my_app", name: "my-app-1", status: "idle", statusUpdatedAt: 7 }));
	session(open.pid!, "s-open");
	session(process.pid, "s-reused-pid");
	write(".claude/projects/-src-my-app/s-open.jsonl", `${JSON.stringify({ type: "ai-title", aiTitle: "Fix the login" })}\n`);
	try {
		const { CLAUDE_CONFIG_DIR: _, ...env } = process.env;
		const child = Bun.spawnSync([process.execPath, "-e", PROBE_SCRIPT], { env: { ...env, HOME: home } });
		expect(parseProbe(child.stdout.toString()).claude).toEqual({ version: "2.1.358", sessions: [{ id: "s-open", cwd: "/src/my_app", title: "Fix the login", status: "idle", lastAt: 7, live: true }] });
	} finally { open.kill(); }
}, 30_000);

posixTest("a runner's version is asked from the omo it launches", async () => {
	const home = temporary();
	const omo = join(home, "my tools", "omo");
	for (const [path, version] of [[omo, "omo 5.1.184"], [join(home, ".bun/bin/omo"), "omo 5.1.164"], [join(home, ".local/bin/omo"), "omo 5.1.184"]] as const) {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, `#!/bin/sh\necho "${version}"\n`, { mode: 0o755 });
	}
	symlinkSync(process.execPath, join(home, ".bun/bin/bun"));
	const local: Exec = async (argv) => {
		const child = Bun.spawnSync(["/bin/sh", "-c", (argv.at(-1) ?? "").replace(/\btimeout -k 5s 45s /, "")], { env: { HOME: home, PATH: "/usr/bin:/bin" } });
		return { code: child.exitCode ?? 1, stdout: child.stdout.toString(), stderr: child.stderr.toString() };
	};
	expect(await probeRunner({ name: "own", omo }, local)).toMatchObject({ up: true, omoVersion: "omo 5.1.184" });
	expect(await probeRunner({ name: "own" }, local)).toMatchObject({ up: true, omoVersion: "omo 5.1.164" });
	const missing = await probeRunner({ name: "own", omo: "~/retired/omo" }, local);
	expect([missing.up, missing.omoVersion]).toEqual([true, undefined]);
	expect(statusLines([missing])[0]).toContain("omo not found");
});

test("independent processes use one lease and reuse its result until the TTL expires", async () => {
	const dir = temporary();
	const script = `
		import { probeRunner } from ${JSON.stringify(join(import.meta.dir, "../src/modules/runner/remote.ts"))};
		const exec = async () => {
			console.log("PROBE");
			await new Promise(resolve => process.stdin.once("data", resolve));
			return { code: 0, stdout: '{"hostname":"shared","sessions":[]}', stderr: "" };
		};
		console.log(JSON.stringify(await probeRunner({ name: "r1" }, exec, () => Number(process.argv[2]), process.argv[1])));
	`;
	const start = (at: number) => spawn(process.execPath, ["-e", script, dir, String(at)], { stdio: ["pipe", "pipe", "pipe"] });
	const first = start(100_000);
	const firstExit = once(first, "exit");
	try {
		const [chunk] = await once(first.stdout, "data");
		expect(String(chunk)).toContain("PROBE");
		const runOther = async (at: number): Promise<string> => {
			const child = start(at);
			const exit = once(child, "exit");
			let out = "";
			child.stdout.on("data", (data) => { out += data; });
			// A broken lease must fail this assertion rather than hang on the fake Exec gate.
			child.stdin.end("release");
			expect((await exit)[0]).toBe(0);
			return out;
		};
		expect(await runOther(100_000)).not.toContain("PROBE");
		first.stdin.end("release");
		expect((await firstExit)[0]).toBe(0);
		expect(await runOther(129_999)).toContain('"hostname":"shared"');
		expect(await runOther(129_999)).not.toContain("PROBE");
		expect(await runOther(130_000)).toContain("PROBE");
	} finally {
		first.kill();
	}
});

test("an abandoned lease expires without starting a second probe during takeover", async () => {
	const dir = temporary();
	const gate = Promise.withResolvers<{ code: number; stdout: string; stderr: string }>();
	const firstExec: Exec = () => gate.promise;
	const pending = probeRunner({ name: "r1" }, firstExec, () => 100_000, dir);
	const lock = join(dir, readdirSync(dir).find((file) => file.endsWith(".lock"))!);
	utimesSync(lock, new Date(0), new Date(0));
	const exec: Exec = async () => ({ code: 0, stdout: '{"sessions":[]}', stderr: "" });
	expect((await probeRunner({ name: "r1" }, exec, () => 100_000, dir)).error).toBe("probe in progress");
	gate.resolve({ code: 0, stdout: '{"sessions":[]}', stderr: "" });
	await pending;
});

test("a roster exits after its pane disappears while its owner remains alive", async () => {
	const dir = temporary();
	let at = 0;
	let present = true;
	const herdr = new Herdr(async () => JSON.stringify({ result: { pane: present ? { pane_id: "self" } : null } }));
	writeOwner(dir, "owner", { pid: process.pid, sessionId: "session", sessionDir: dir, cwd: dir, updatedAt: 0 });
	const leave = leaveWhenOwnerGone({ dataDir: dir, ownerPane: "owner", selfPane: "self", herdr, now: () => at, alive: () => true });
	expect(await leave()).toBe(false);
	present = false;
	at = 10_000;
	expect(await leave()).toBe(false);
	at = 20_000;
	present = true;
	expect(await leave()).toBe(false);
	present = false;
	at = 30_000;
	expect(await leave()).toBe(false);
	at = 40_000;
	expect(await leave()).toBe(true);
});
