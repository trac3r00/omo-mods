import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { herdrCoreReporter, herdrSocketReporter } from "../src/herdr-omo-reporter.ts";

const token = "fixture-7577-token-only_123";
const windowsFile = "C:\\Users\\한 글\\a & 'b'.jsonl";
const uncFile = "\\\\server\\share\\other.jsonl";

function session(file?: string) {
	const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
	const pi = {
		on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => handlers.set(name, handler),
		events: { on: () => () => {} },
	};
	const target = { file, id: "01ab", cwd: "/work/한 글" };
	const ctx = {
		mode: "tui", ui: {}, isIdle: () => true,
		get cwd() { return target.cwd; },
		sessionManager: { getSessionFile: () => target.file, getSessionId: () => target.id, getCwd: () => target.cwd },
	};
	const fire = async (name: string, reason?: string) => {
		const handler = handlers.get(name);
		if (!handler) throw new Error(`No handler for ${name}`);
		await handler({ reason }, ctx);
	};
	return { pi: pi as unknown as Parameters<typeof herdrCoreReporter>[0], target, fire };
}

function core(file?: string, env: NodeJS.ProcessEnv = { OSC7577_TOKEN: token }) {
	const omo = session(file);
	const writes: string[] = [];
	herdrCoreReporter(omo.pi, wire => writes.push(wire), env);
	return { ...omo, writes, records: () => writes.filter(wire => wire.startsWith("\x1b]7577;")) };
}

// Decode at the wire boundary, independently of the producer (OSC 7577 rev 0.5).
function decode(wire: string) {
	const match = /^\x1b\]7577;(pid=(\d+):time=(\d+):(?:clear=1|argv=([\w+/=,]+)(?::cwd=([\w+/=]+))?)):mac=([a-f0-9]{64})\x1b\\$/.exec(wire);
	if (!match) throw new Error("Invalid resume frame");
	const [, body, pid, seconds, args, cwd, mac] = match;
	expect(Number(pid)).toBe(process.pid);
	expect(Number(seconds)).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
	expect(mac).toBe(createHash("sha256").update(`${body}:${token}`).digest("hex"));
	const utf8 = (v: string) => Buffer.from(v, "base64").toString("utf8");
	return args ? { argv: args.split(",").map(utf8), cwd: cwd && utf8(cwd) } : "clear";
}

test("hc gets a signed command, updates it on session changes, and clears it on ordinary quit", async () => {
	const { fire, target, records, writes } = core();
	await fire("session_start", "startup");
	try {
		await fire("agent_start");
		target.file = "/work/한 글/a;$b.jsonl";
		await fire("agent_end");
		target.cwd = "C:\\Users\\한 글";
		target.file = windowsFile;
		await fire("agent_start");
	} finally {
		await fire("session_shutdown", "quit");
	}
	expect(records().map(decode)).toEqual([
		{ argv: ["omo", "--session", "01ab"], cwd: "/work/한 글" },
		{ argv: ["omo", "--session", "/work/한 글/a;$b.jsonl"], cwd: "/work/한 글" },
		{ argv: ["omo", "--session", windowsFile], cwd: undefined },
		"clear",
	]);
	expect(writes).toContain("\x1b]7501;state=clear\x07");
});

test.each(["loss", "resume"])("hc retains the command on %s", async reason => {
	const { fire, records } = core(uncFile);
	await fire("session_start");
	await fire("session_shutdown", reason);
	expect(records().map(decode)).toEqual([{ argv: ["omo", "--session", uncFile], cwd: "/work/한 글" }]);
});

test("reload keeps the token private and the replacement reporter can update and clear recovery", async () => {
	const env = { OSC7577_TOKEN: token };
	const first = core("/s/first.jsonl", env);
	await first.fire("session_start");
	await first.fire("session_shutdown", "reload");
	expect(env.OSC7577_TOKEN).toBeUndefined();
	expect(first.records().map(decode)).toEqual([{ argv: ["omo", "--session", "/s/first.jsonl"], cwd: "/work/한 글" }]);
	const replacement = core("/s/second.jsonl", env);
	await replacement.fire("session_start");
	await replacement.fire("session_shutdown", "quit");
	expect(replacement.records().map(decode)).toEqual([{ argv: ["omo", "--session", "/s/second.jsonl"], cwd: "/work/한 글" }, "clear"]);
});

test("invalid replacements clear the stale command, never leaking controls or an oversized frame", async () => {
	const { fire, target, records } = core("/s/a.jsonl");
	await fire("session_start");
	try {
		for (const ch of ["\x07", "\x1b", "\n", "\x7f", "\x9c", "x".repeat(2048)]) {
			target.file = `/s/${ch}.jsonl`;
			target.id = `id${ch}`;
			await fire("agent_start");
		}
	} finally {
		await fire("session_shutdown", "quit");
	}
	expect(records().map(decode)).toEqual([{ argv: ["omo", "--session", "/s/a.jsonl"], cwd: "/work/한 글" }, "clear"]);
});

test("missing or malformed hc tokens leave native host recovery alone without disabling status", async () => {
	for (const env of [{}, { OSC7577_TOKEN: "invalid" }]) {
		const { fire, writes, records } = core("/s/a.jsonl", env);
		await fire("session_start");
		await fire("session_shutdown", "quit");
		expect(records()).toEqual([]);
		expect(writes.at(-1)).toBe("\x1b]7501;state=clear\x07");
	}
});

test("legacy Herdr claims Windows paths verbatim and falls back to a safe session ID", async () => {
	const { pi, target, fire } = session(windowsFile);
	const claims: unknown[] = [];
	let next = Promise.withResolvers<void>();
	herdrSocketReporter(pi, async (method, params) => {
		if (method === "pane.report_agent_session") {
			claims.push(params.resume_argv);
			next.resolve();
		}
		return {};
	}, "p1");
	try {
		for (const file of [windowsFile, uncFile, "/bad\x1bfile"]) {
			next = Promise.withResolvers<void>();
			target.file = file;
			await fire(file === windowsFile ? "session_start" : "agent_start");
			await next.promise;
		}
	} finally {
		await fire("session_shutdown", "quit");
	}
	expect(claims).toEqual([windowsFile, uncFile, "01ab"].map(ref => ["omo", "--session", ref]));
});
