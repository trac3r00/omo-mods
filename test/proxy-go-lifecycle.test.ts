import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureProxy, proxyArgv, useProxyFor } from "../src/modules/proxy/auto.ts";
import { proxyCommand, type ProxyCliOverrides } from "../src/modules/proxy/cli.ts";
import { clearProxyState, readProxyState, writeProxyState } from "../src/modules/proxy/state.ts";
import { GO_PROXY_APIS } from "../src/modules/proxy/go-routing.ts";

function tempDir(): string {
	return mkdtempSync(join(tmpdir(), "omo-mods-proxy-go-"));
}

async function capture(fn: () => Promise<number>): Promise<{ code: number; out: string; err: string }> {
	const originalOut = process.stdout.write;
	const originalErr = process.stderr.write;
	let out = "";
	let err = "";
	process.stdout.write = ((chunk: string | Uint8Array): boolean => {
		out += typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
		return true;
	}) as typeof process.stdout.write;
	process.stderr.write = ((chunk: string | Uint8Array): boolean => {
		err += typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
		return true;
	}) as typeof process.stderr.write;
	try {
		return { code: await fn(), out, err };
	} finally {
		process.stdout.write = originalOut;
		process.stderr.write = originalErr;
	}
}

test("Go and OpenGateway state remain isolated for read and clear", () => {
	const dir = tempDir();
	const state = { pid: process.pid, port: 44772, startedAt: new Date(0).toISOString(), url: "http://127.0.0.1:44772" };
	try {
		writeProxyState(state, dir);
		writeProxyState(state, dir, "opencode-go");
		clearProxyState(dir, "opencode-go");
		expect(readProxyState(dir, "opencode-go")).toBeUndefined();
		expect(readProxyState(dir)).toEqual(state);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("Go auto-start selects its provider and detached agent directory", async () => {
	const agentDir = tempDir();
	try {
		let spawned: readonly string[] = [];
		const result = await ensureProxy({
			agentDir,
			provider: "opencode-go",
			waitMs: 200,
			spawnDetached: (argv) => {
				spawned = argv;
				writeProxyState({ pid: process.pid, port: 44772, startedAt: new Date(0).toISOString(), url: "http://127.0.0.1:44772" }, agentDir, "opencode-go");
				return process.pid;
			},
		});
		expect(spawned.slice(2)).toEqual(["proxy", "start", "--provider", "opencode-go", "--agent-dir", agentDir]);
		expect(result.status).toBe("running");
		expect(proxyArgv(undefined, "opencode-go", agentDir).slice(-4)).toEqual(["--provider", "opencode-go", "--agent-dir", agentDir]);
		const registered: string[] = [];
		expect(useProxyFor(result, { registerProvider: (name) => registered.push(name) }, ["opencode-go"])).toEqual(["opencode-go"]);
		expect(registered).toEqual(["opencode-go"]);
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("Go CLI propagates selector and agent directory to detached child", async () => {
	const dir = tempDir();
	try {
		let childArgv: readonly string[] = [];
		const overrides: ProxyCliOverrides = {
			stateDir: dir,
			spawnDetached: (argv) => {
				childArgv = [...argv];
				writeProxyState({ pid: process.pid, port: 44772, startedAt: new Date(0).toISOString(), url: "http://127.0.0.1:44772" }, dir, "opencode-go");
				return process.pid;
			},
		};
		const result = await capture(() => proxyCommand(["start", "--provider", "opencode-go"], overrides));
		expect(result.code).toBe(0);
		expect(childArgv).toEqual(["proxy", "start", "--foreground", "--provider", "opencode-go", "--agent-dir", dir]);
		expect(readProxyState(dir, "opencode-go")?.port).toBe(44772);
		expect(readProxyState(dir)).toBeUndefined();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("Go foreground lifecycle starts the Go server and registers base URL only", async () => {
	const dir = tempDir();
	try {
		let options: { port?: number; agentDir?: string } | undefined;
		const result = await capture(() => proxyCommand(["start", "--foreground", "--provider=opencode-go"], {
			stateDir: dir,
			startGoServer: (async (value) => {
				options = value;
				return { port: 44772, host: "127.0.0.1", close: async () => {} };
			}) as ProxyCliOverrides["startGoServer"],
			shutdown: async () => {
				expect(readProxyState(dir, "opencode-go")?.protocols).toEqual(GO_PROXY_APIS);
			},
		}));
		expect(result.code).toBe(0);
		expect(options).toEqual({ port: undefined, agentDir: dir });
		expect(readProxyState(dir, "opencode-go")).toBeUndefined();
		const registrations: { name: string; config: { baseUrl?: string } }[] = [];
		useProxyFor({ status: "running", url: "http://127.0.0.1:44772", port: 44772, pid: process.pid, started: true }, {
			registerProvider: (name, config) => registrations.push({ name, config }),
		}, ["opencode-go"]);
		expect(registrations).toEqual([{ name: "opencode-go", config: { baseUrl: "http://127.0.0.1:44772/v1" } }]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("parsed Go agent directory is used for state and server startup", async () => {
	const agentDir = tempDir();
	try {
		let options: { port?: number; agentDir?: string } | undefined;
		let childArgv: readonly string[] = [];
		const result = await capture(() => proxyCommand(["--provider", "opencode-go", "start", "--foreground", "--agent-dir", agentDir], {
			startGoServer: (async (value) => {
				options = value;
				return { port: 44772, host: "127.0.0.1", close: async () => {} };
			}) as ProxyCliOverrides["startGoServer"],
			shutdown: async () => {},
		}));
		expect(result.code).toBe(0);
		expect(options).toEqual({ port: undefined, agentDir });
		expect(readProxyState(agentDir, "opencode-go")).toBeUndefined();
		expect(readProxyState(agentDir)).toBeUndefined();
		const detached = await capture(() => proxyCommand(["start", "--provider=opencode-go", "--agent-dir", agentDir], {
			spawnDetached: (argv) => {
				childArgv = [...argv];
				writeProxyState({ pid: process.pid, port: 44772, startedAt: new Date(0).toISOString(), url: "http://127.0.0.1:44772" }, agentDir, "opencode-go");
				return process.pid;
			},
		}));
		expect(detached.code).toBe(0);
		expect(childArgv).toEqual(["proxy", "start", "--foreground", "--provider", "opencode-go", "--agent-dir", agentDir]);
		expect(readProxyState(agentDir, "opencode-go")?.port).toBe(44772);
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("CLI rejects unknown providers", async () => {
	const result = await capture(() => proxyCommand(["status", "--provider", "other"]));
	expect(result.code).toBe(2);
	expect(result.err).toContain("unknown provider");
});

test("CLI rejects a missing provider value and shows provider help", async () => {
	const missing = await capture(() => proxyCommand(["start", "--provider"]));
	expect(missing.code).toBe(2);
	expect(missing.err).toContain("missing --provider value");
	const help = await capture(() => proxyCommand(["--help"]));
	expect(help.code).toBe(0);
	expect(help.out).toContain("--provider opengateway|opencode-go");
});
