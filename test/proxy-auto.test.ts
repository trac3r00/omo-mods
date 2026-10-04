import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureProxy, proxyArgv, proxyCliEntry } from "../src/modules/proxy/auto.ts";
import { readProxyState, writeProxyState } from "../src/modules/proxy/state.ts";

function dir(): string {
	return mkdtempSync(join(tmpdir(), "omo-ext-proxy-auto-"));
}

test("ensureProxy starts a proxy when none is live and reports it as started", async () => {
	const agentDir = dir();
	try {
		let spawned: readonly string[] | undefined;
		const result = await ensureProxy({
			agentDir,
			waitMs: 200,
			spawnDetached: (argv) => {
				spawned = argv;
				writeProxyState({ pid: process.pid, port: 44771, startedAt: new Date().toISOString(), url: "http://127.0.0.1:44771" }, agentDir);
				return process.pid;
			},
		});
		expect(spawned?.slice(2)).toEqual(["proxy", "start"]);
		expect(result).toEqual({ status: "running", url: "http://127.0.0.1:44771", port: 44771, pid: process.pid, started: true });
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("ensureProxy reuses a live proxy instead of starting a second one", async () => {
	const agentDir = dir();
	try {
		writeProxyState({ pid: process.pid, port: 44771, startedAt: new Date().toISOString(), url: "http://127.0.0.1:44771" }, agentDir);
		let spawns = 0;
		const result = await ensureProxy({ agentDir, waitMs: 50, spawnDetached: () => { spawns += 1; return process.pid; } });
		expect(spawns).toBe(0);
		expect(result.status).toBe("running");
		expect(result.status === "running" && result.started).toBe(false);
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("a stale pid is replaced and a failed spawn leaves the session usable", async () => {
	const agentDir = dir();
	try {
		writeProxyState({ pid: 2 ** 30, port: 44771, startedAt: new Date().toISOString(), url: "http://127.0.0.1:44771" }, agentDir);
		let spawns = 0;
		const restart = await ensureProxy({
			agentDir,
			waitMs: 200,
			spawnDetached: () => {
				spawns += 1;
				writeProxyState({ pid: process.pid, port: 44772, startedAt: new Date().toISOString(), url: "http://127.0.0.1:44772" }, agentDir);
				return process.pid;
			},
		});
		expect(spawns).toBe(1);
		expect(restart).toEqual({ status: "running", url: "http://127.0.0.1:44772", port: 44772, pid: process.pid, started: true });

		const dead = dir();
		try {
			const failed = await ensureProxy({ agentDir: dead, waitMs: 150, spawnDetached: () => { throw new Error("spawn ENOENT"); } });
			expect(failed).toEqual({ status: "unavailable", reason: "spawn ENOENT" });
			expect(readProxyState(dead)).toBeUndefined();
		} finally {
			rmSync(dead, { recursive: true, force: true });
		}
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("proxyArgv runs the extension's own CLI, never the host process argv", () => {
	const entry = proxyCliEntry();
	expect(entry.endsWith("omo-extension.js")).toBe(true);
	expect(entry).not.toBe(process.argv[1]);
	expect(proxyArgv()).toEqual([process.execPath, entry, "proxy", "start"]);
	expect(proxyArgv(45555).slice(-2)).toEqual(["--port", "45555"]);
});
