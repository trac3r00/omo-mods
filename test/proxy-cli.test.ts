import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { proxyCommand, type ProxyCliOverrides } from "../src/modules/proxy/cli.ts";
import { clearProxyState, proxyAlive, readProxyState, writeProxyState } from "../src/modules/proxy/state.ts";

function tempDir(): string {
	return mkdtempSync(join(tmpdir(), "omo-ext-proxy-cli-"));
}

async function capture(fn: () => Promise<number>): Promise<{ code: number; out: string; err: string }> {
	const originalOut = process.stdout.write;
	const originalErr = process.stderr.write;
	const decoder = new TextDecoder();
	let out = "";
	let err = "";
	process.stdout.write = ((chunk: string | Uint8Array): boolean => {
		out += typeof chunk === "string" ? chunk : decoder.decode(chunk);
		return true;
	}) as typeof process.stdout.write;
	process.stderr.write = ((chunk: string | Uint8Array): boolean => {
		err += typeof chunk === "string" ? chunk : decoder.decode(chunk);
		return true;
	}) as typeof process.stderr.write;
	try {
		const code = await fn();
		return { code, out, err };
	} finally {
		process.stdout.write = originalOut;
		process.stderr.write = originalErr;
	}
}

function spawnSleep(): { pid: number; exited: Promise<void>; kill: () => void } {
	const child = spawn("sleep", ["30"], { stdio: "ignore" });
	const exited = new Promise<void>((resolve) => {
		child.once("exit", () => resolve());
	});
	return {
		pid: child.pid ?? 0,
		exited,
		kill: () => {
			child.kill("SIGTERM");
		},
	};
}

function stateFor(pid: number, port: number): { pid: number; port: number; startedAt: string; url: string } {
	return { pid, port, startedAt: new Date(0).toISOString(), url: `http://127.0.0.1:${port}` };
}

test("state round-trips, clears, and follows a real child's liveness", async () => {
	const dir = tempDir();
	const child = spawnSleep();
	try {
		writeProxyState(stateFor(child.pid, 45123), dir);
		const state = readProxyState(dir)!;
		expect(state.port).toBe(45123);
		expect(proxyAlive(state)).toBe(true);
		child.kill();
		await child.exited;
		expect(proxyAlive(state)).toBe(false);
		clearProxyState(dir);
		expect(readProxyState(dir)).toBeUndefined();
	} finally {
		child.kill();
		await child.exited;
		rmSync(dir, { recursive: true, force: true });
	}
});

test("status with no state says not running", async () => {
	const dir = tempDir();
	try {
		const result = await capture(() => proxyCommand(["status"], { stateDir: dir }));
		expect(result.code).toBe(0);
		expect(result.out).toContain("proxy: not running");
		expect(readProxyState(dir)).toBeUndefined();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("a stale state file is cleared by status and by stop", async () => {
	const dir = tempDir();
	const dead = spawnSleep();
	dead.kill();
	await dead.exited;
	try {
		writeProxyState(stateFor(dead.pid, 45123), dir);
		const status = await capture(() => proxyCommand(["status"], { stateDir: dir }));
		expect(status.code).toBe(0);
		expect(status.out).toContain("stale state cleared");
		expect(readProxyState(dir)).toBeUndefined();
		writeProxyState(stateFor(dead.pid, 45123), dir);
		const stop = await capture(() => proxyCommand(["stop"], { stateDir: dir }));
		expect(stop.code).toBe(0);
		expect(stop.out).toContain("stale state cleared");
		expect(readProxyState(dir)).toBeUndefined();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("start --detach re-execs the CLI with the foreground argv and reports the live child", async () => {
	const dir = tempDir();
	const child = spawnSleep();
	try {
		let argvSeen: readonly string[] = [];
		const result = await capture(() => proxyCommand(["start", "--port", "45999"], {
			stateDir: dir,
			spawnDetached: (argv) => {
				argvSeen = [...argv];
				writeProxyState(stateFor(child.pid, 45999), dir);
				return child.pid;
			},
		}));
		expect(argvSeen).toEqual(["proxy", "start", "--foreground", "--port", "45999"]);
		expect(result.code).toBe(0);
		expect(result.out).toContain("proxy: running at http://127.0.0.1:45999");
	} finally {
		child.kill();
		await child.exited;
		rmSync(dir, { recursive: true, force: true });
	}
});

test("start --foreground records the bound port and clears state after shutdown", async () => {
	const dir = tempDir();
	try {
		let closed = false;
		const result = await capture(() => proxyCommand(["start", "--foreground", "--port", "0"], {
			stateDir: dir,
			startServer: (async () => ({
				port: 45123,
				host: "127.0.0.1",
				close: async () => {
					closed = true;
				},
			})) as ProxyCliOverrides["startServer"],
			shutdown: async () => {},
		}));
		expect(result.code).toBe(0);
		expect(result.out).toContain("proxy: listening on http://127.0.0.1:45123");
		expect(closed).toBe(true);
		expect(readProxyState(dir)).toBeUndefined();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("stop SIGTERMs a live proxy child and clears its state", async () => {
	const dir = tempDir();
	const child = spawnSleep();
	try {
		writeProxyState(stateFor(child.pid, 45123), dir);
		const result = await capture(() => proxyCommand(["stop"], { stateDir: dir }));
		expect(result.code).toBe(0);
		expect(result.out).toContain("proxy: stopped");
		expect(readProxyState(dir)).toBeUndefined();
		await child.exited;
	} finally {
		child.kill();
		await child.exited;
		rmSync(dir, { recursive: true, force: true });
	}
});

test("status probes healthz with the injected fetch and reports the gated count", async () => {
	const dir = tempDir();
	const child = spawnSleep();
	try {
		writeProxyState(stateFor(child.pid, 45123), dir);
		const fetchImpl = (async () => ({
			ok: true,
			json: async () => ({ ok: true, gatedModels: ["a", "b"] }),
		})) as unknown as typeof fetch;
		const result = await capture(() => proxyCommand(["status"], { stateDir: dir, fetchImpl }));
		expect(result.code).toBe(0);
		expect(result.out).toContain("2 gated models");
	} finally {
		child.kill();
		await child.exited;
		rmSync(dir, { recursive: true, force: true });
	}
});

test("an unknown subcommand prints usage on stderr and exits 2", async () => {
	const dir = tempDir();
	try {
		const result = await capture(() => proxyCommand(["frobnicate"], { stateDir: dir }));
		expect(result.code).toBe(2);
		expect(result.err).toContain("unknown subcommand");
		expect(result.err).toContain("usage: omo-extension proxy");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
