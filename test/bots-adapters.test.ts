import { expect, test } from "bun:test";
import { appProbe, BotAdapters, BotError, parseBots, type BotExec } from "../src/modules/bots/adapters.ts";

const result = (value: unknown) => ({ code: 0, stdout: typeof value === "string" ? value : JSON.stringify(value), stderr: "" });

test("bot config accepts supported adapters and rejects ambiguous names and unsafe config", () => {
	const bots = parseBots({ version: 1, bots: [{ id: "bop", label: "Bop", adapter: "bop", machine: "bob-mini" }] });
	expect(bots).toEqual([{ id: "bop", label: "Bop", adapter: "bop", machine: "bob-mini" }]);
	for (const raw of [
		null, { version: 2, bots: [] },
		{ version: 1, bots: [{ id: "x", label: "X", adapter: "grok-build" }] },
		{ version: 1, bots: [{ id: "x", label: "X", adapter: "terminal" }] },
		{ version: 1, bots: [{ id: "x", label: "X", adapter: "app" }] },
		{ version: 1, bots: [{ id: "status", label: "X", adapter: "bop" }] },
		{ version: 1, bots: [{ id: "x", label: "X", adapter: "bop", machine: "-bad" }] },
		{ version: 1, bots: [{ id: "x", label: "X", adapter: "bop", command: 1 }] },
		{ version: 1, bots: [{ id: "x", label: "Other", adapter: "bop" }, { id: "OTHER", label: "Y", adapter: "hermes" }] },
		...["file:///secret", "https://user:secret@example.com", "https://example.com?apiKey=secret"].map((baseUrl) =>
			({ version: 1, bots: [{ id: "x", label: "X", adapter: "openai-chat", baseUrl }] })),
	]) expect(() => parseBots(raw)).toThrow(BotError);
});

test("Bop remote enqueue preserves text argv and job polling distinguishes pending success and failure", async () => {
	let job = "";
	const requests: { command: string; args: string[]; timeout: number; cwd?: string }[] = [];
	const responses = [
		{ status: "queued" }, { status: "running" }, { status: "ready" }, { status: "sending" },
		{ status: "done", response: "finished" }, { status: "failed", error: "job broke" },
	];
	const exec: BotExec = async (command, args, options) => {
		requests.push({ command, args, timeout: options.timeout, cwd: options.cwd });
		expect(command).toBe("hc");
		expect(args.slice(0, 7)).toEqual(["exec", "--on", "bob-mini", "--cwd", "/remote/work", "--", "/remote/bop"]);
		if (args[7] === "enqueue") { job = args[args.length - 1] ?? ""; return result({ id: job }); }
		if (args[7] === "jobs" && args[8] === job) return result(responses.shift());
		if (args[7] === "status") return result({ activeJobs: [1] });
		throw new Error("Unexpected CLI request");
	};
	const adapters = new BotAdapters({ exec });
	const bot = { id: "bop", label: "Bop", adapter: "bop" as const, machine: "bob-mini", command: "/remote/bop", cwd: "/remote/work" };
	const text = "a 'quoted' task; $(not-a-shell)\nsecond line";
	expect(await adapters.status(bot)).toEqual({ state: "busy", detail: "1 running" });
	const sent = await adapters.send(bot, text);
	expect(sent).toEqual({ pending: job, status: "queued" });
	expect(job).toMatch(/^[0-9a-f-]{36}$/);
	expect(requests[1]?.args).toEqual(["exec", "--on", "bob-mini", "--cwd", "/remote/work", "--", "/remote/bop", "enqueue", text, "--chat", "--thread", "local:herdr", "--id", job]);
	expect(requests.every((request) => request.timeout > 0 && request.cwd === undefined)).toBe(true);
	for (const status of ["queued", "running", "ready", "sending"]) expect(await adapters.poll(bot, job)).toEqual({ pending: job, status });
	expect(await adapters.poll(bot, job)).toEqual({ text: "finished", failed: false });
	expect(await adapters.poll(bot, job)).toEqual({ text: "job broke", failed: true });
});

test("Hermes resumes its conversation and local commands honor cwd", async () => {
	let resumed = false;
	const adapters = new BotAdapters({ exec: async (command, args, options) => {
		expect(command).toBe("hermes");
		expect(options.cwd).toBe("/work");
		if (args[0] === "gateway") return { code: 1, stdout: "", stderr: "gateway off" };
		expect(args.slice(-4, -1)).toEqual(["--oneshot", "-Q", "-q"]);
		if (args.includes("--resume")) {
			expect(args.slice(0, 3)).toEqual(["chat", "--resume", "session-123"]);
			resumed = true;
			return result("second answer");
		}
		return result("Session: session-123\nfirst answer");
	} });
	const bot = { id: "h", label: "Hermes", adapter: "hermes" as const, cwd: "/work" };
	expect((await adapters.status(bot)).state).toBe("ready");
	expect(await adapters.send(bot, "first")).toEqual({ text: "Session: session-123\nfirst answer" });
	expect(await adapters.send(bot, "second")).toEqual({ text: "second answer" });
	expect(resumed).toBe(true);
});

test("OpenClaw reads payloads and reports failed jobs without treating them as success", async () => {
	let status = "ok";
	const adapters = new BotAdapters({ exec: async (_command, args) => {
		if (args[0] === "gateway") return result({ ok: false });
		expect(args).toEqual(["agent", "--session-key", "agent:custom", "--message", "task", "--json"]);
		return result({ status, result: { payloads: [{ text: "one" }, {}, { text: "two" }] } });
	} });
	const bot = { id: "o", label: "OpenClaw", adapter: "openclaw" as const, sessionKey: "agent:custom" };
	expect((await adapters.status(bot)).state).toBe("unavailable");
	expect(await adapters.send(bot, "task")).toEqual({ text: "one\n\ntwo", failed: false });
	status = "error";
	expect(await adapters.send(bot, "task")).toEqual({ text: "one\n\ntwo", failed: true });
});

test("terminal sends only to idle targets and reads the resulting reply; app bots reject sends", async () => {
	let idle = true;
	const [probe, probeArgs] = appProbe(process.platform, "Bot", "/[B]ot\\.app/Contents/MacOS/");
	const adapters = new BotAdapters({ exec: async (command, args) => {
		if (command === probe && JSON.stringify(args) === JSON.stringify(probeArgs)) return result("123");
		expect(command).toBe("hc");
		if (args[0] === "get") return result({ result: { status: idle ? "idle" : "working" } });
		if (args[0] === "send") {
			expect(args).toEqual(["send", "terminal:1", "task", "--if", "idle", "--wait", "--timeout", "180"]);
			return idle ? result("") : { code: 1, stdout: "", stderr: "busy" };
		}
		if (args[0] === "read") return result("terminal answer");
		throw new Error("Unexpected command");
	} });
	const terminal = { id: "t", label: "Terminal", adapter: "terminal" as const, terminal: "terminal:1" };
	expect((await adapters.status(terminal)).state).toBe("ready");
	expect(await adapters.send(terminal, "task")).toEqual({ text: "terminal answer" });
	idle = false;
	expect((await adapters.status(terminal)).state).toBe("busy");
	await expect(adapters.send(terminal, "task")).rejects.toThrow("exit 1");
	const app = { id: "a", label: "App", adapter: "app" as const, app: "Bot" };
	expect((await adapters.status(app)).state).toBe("unknown");
	await expect(adapters.send(app, "task")).rejects.toThrow("status-only");
});

test("OpenAI-compatible endpoint maintains conversation and never exposes HTTP error bodies", async () => {
	const bodies: unknown[] = [];
	let fail = false;
	const adapters = new BotAdapters({ fetch: async (input, init) => {
		expect(String(input)).toBe("https://example.test/v1/chat/completions");
		expect(new Headers(init?.headers).get("authorization")).toBe("Bearer secret-key");
		expect(init?.signal).toBeInstanceOf(AbortSignal);
		bodies.push(JSON.parse(String(init?.body)));
		return fail ? new Response("secret-key", { status: 401 }) : Response.json({ choices: [{ message: { content: "answer" } }] });
	} });
	const bot = { id: "api", label: "API", adapter: "openai-chat" as const, baseUrl: "https://example.test/v1/", model: "local", apiKey: "secret-key" };
	expect(await adapters.send(bot, "first")).toEqual({ text: "answer" });
	await adapters.send(bot, "second");
	expect(bodies).toEqual([
		{ model: "local", stream: false, messages: [{ role: "user", content: "first" }] },
		{ model: "local", stream: false, messages: [{ role: "user", content: "first" }, { role: "assistant", content: "answer" }, { role: "user", content: "second" }] },
	]);
	fail = true;
	await expect(adapters.send(bot, "third")).rejects.toThrow("Bot HTTP request failed (401)");
});

test("malformed and failed command responses cannot become successful bot replies", async () => {
	const bot = { id: "b", label: "Bop", adapter: "bop" as const };
	const malformed = new BotAdapters({ exec: async () => result("not json") });
	await expect(malformed.poll(bot, "id")).rejects.toThrow("invalid JSON");
	const failed = new BotAdapters({ exec: async () => ({ code: 2, stdout: "", stderr: "secret task" }) });
	await expect(failed.send(bot, "secret task")).rejects.toThrow("Bot command failed (exit 2)");
	expect((await failed.status(bot)).state).toBe("unavailable");
});

test("a remote app is looked up the way its own system names programs", async () => {
	const asked: string[][] = [];
	const machines: Record<string, { code: number; stdout: string; stderr: string }> = { mac: { code: 0, stdout: "Darwin\n", stderr: "" }, box: { code: 0, stdout: "Linux\n", stderr: "" }, pc: { code: 1, stdout: "", stderr: "cannot start uname: program not found" }, gone: { code: 255, stdout: "", stderr: "connection refused" } };
	const adapters = new BotAdapters({ exec: async (_command, args) => {
		const [machine = "", program = ""] = [args[2], args[4]];
		if (program === "uname") return machines[machine]!;
		asked.push([machine, program]);
		return result("123");
	} });
	const status = async (machine: string) => (await adapters.status({ id: machine, label: machine, adapter: "app", app: "Hermes", machine })).state;
	for (const machine of ["mac", "box", "pc", "box"]) expect(await status(machine)).toBe("unknown");
	expect(asked).toEqual([["mac", "/usr/bin/pgrep"], ["box", "pgrep"], ["pc", "tasklist.exe"], ["box", "pgrep"]]);
	expect(await status("gone")).toBe("unavailable");
	machines.away = { code: 1, stdout: "", stderr: "cannot start uname: ENOENT: working directory /gone" };
	expect(await status("away")).toBe("unavailable");
	machines.away = { code: 0, stdout: "", stderr: "" };
	expect(await status("away")).toBe("unavailable");
	machines.away = { code: 0, stdout: "Welcome to the box\n", stderr: "" };
	expect(await status("away")).toBe("unavailable");
	machines.away = { code: 0, stdout: "WindowsUpdate\nLinux\n", stderr: "" };
	await status("away");
	expect(asked.at(-1)).toEqual(["away", "pgrep"]);
});
