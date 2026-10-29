import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import herdrModule from "../src/modules/herdr/index.ts";

const saved = { ...process.env };
const keys = ["HERDR_ENV", "HERDR_PANE_ID", "HERDR_WORKSPACE_ID", "HERDR_SOCKET_PATH"] as const;
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0)) await cleanup();
	for (const key of keys) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
});

async function fixture() {
	const dir = mkdtempSync(join(tmpdir(), "herdr-start-"));
	const path = join(dir, "api.sock");
	const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
	const server = createServer((socket) => {
		let buffer = "";
		socket.on("data", (chunk) => {
			buffer += chunk.toString();
			if (!buffer.includes("\n")) return;
			const request = JSON.parse(buffer.slice(0, buffer.indexOf("\n")));
			calls.push({ method: request.method, params: request.params });
			socket.end(`${JSON.stringify({ id: request.id, result: { type: "ok" } })}\n`);
		});
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(path, resolve);
	});
	Object.assign(process.env, { HERDR_ENV: "1", HERDR_PANE_ID: "w9:p2", HERDR_WORKSPACE_ID: "w9", HERDR_SOCKET_PATH: path });
	const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
	const pi = { on: (name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) => handlers.set(name, handler), registerCommand: () => {} };
	herdrModule(pi as never, {} as never);
	let name: string | undefined;
	const ctx = { mode: "tui", cwd: "/projects/omo-mods", agentDir: dir, sessionManager: { getSessionName: () => name } };
	const emit = async (name: string, reason = "startup"): Promise<void> => {
		await handlers.get(name)?.({ type: name, reason }, ctx);
	};
	cleanups.push(async () => {
		await emit("session_shutdown");
		await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
		rmSync(dir, { recursive: true, force: true });
	});
	const title = async (value: string | undefined): Promise<void> => {
		name = value;
		await handlers.get("session_info_changed")?.({ type: "session_info_changed", name }, ctx);
	};
	return { calls, ctx, emit, path, title };
}

test("startup renames its explicit workspace once despite later lifecycle events", async () => {
	const { calls, ctx, emit } = await fixture();
	await emit("session_start");
	ctx.cwd = "/projects/another-project";
	for (const name of ["agent_start", "agent_end"]) await emit(name);
	for (const reason of ["reload", "resume", "fork", "startup"]) await emit("session_start", reason);
	await emit("session_shutdown");
	await emit("session_start");
	expect(calls).toEqual([{ method: "workspace.rename", params: { workspace_id: "w9", label: "omo-mods" } }]);
});

test("startup labels normalize whitespace and stay short", async () => {
	const { calls, ctx, emit } = await fixture();
	ctx.cwd = `/projects/  a\n${"long-project-".repeat(8)}  `;
	await emit("session_start");
	// The rename runs off the startup path; shutdown waits for it.
	await emit("session_shutdown");
	expect(calls[0]?.params.label).toBe(`a ${"long-project-".repeat(8)}`.slice(0, 32));
});

for (const reason of ["reload", "resume", "fork"]) {
	test(`${reason} does not rename when the module is freshly loaded`, async () => {
		const { calls, emit } = await fixture();
		await emit("session_start", reason);
		expect(calls).toEqual([]);
	});
}

test("new sessions name their workspace from the task title", async () => {
	const { calls, emit, title } = await fixture();
	await title("Fix startup automation");
	await emit("session_start", "new");
	await emit("session_shutdown");
	expect(calls).toEqual([{ method: "workspace.rename", params: { workspace_id: "w9", label: "Fix startup automation" } }]);
});

test("a task title replaces the initial project label without duplicate writes", async () => {
	const { calls, emit, title } = await fixture();
	await emit("session_start");
	await title("Fix startup automation");
	await title("Fix startup automation");
	expect(calls.map((call) => call.params.label)).toEqual(["omo-mods", "Fix startup automation"]);
});

for (const missing of keys) {
	test(`startup without ${missing} never targets a focused workspace`, async () => {
		const { calls, emit } = await fixture();
		delete process.env[missing];
		await emit("session_start");
		expect(calls).toEqual([]);
	});
}

test("non-TUI startup leaves the workspace unchanged", async () => {
	const { calls, ctx, emit } = await fixture();
	ctx.mode = "rpc";
	await emit("session_start");
	expect(calls).toEqual([]);
});

test("an unavailable socket does not fail startup or cause a later retry", async () => {
	const { calls, emit, path } = await fixture();
	process.env.HERDR_SOCKET_PATH = `${path}.missing`;
	await emit("session_start");
	process.env.HERDR_SOCKET_PATH = path;
	await emit("session_start");
	expect(calls).toEqual([]);
});
