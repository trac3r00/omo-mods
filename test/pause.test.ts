import { afterEach, describe, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { TURN_RETRY_SUPPRESSION_PREFIX } from "../src/modules/usage/classify.ts";

mock.module("@earendil-works/pi-tui", () => ({ matchesKey: () => false }));
const { default: usageModule } = await import("../src/modules/usage/index.ts");

type Handler = (event: unknown, ctx: unknown) => Promise<unknown>;

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function harness() {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-mods-pause-"));
	dirs.push(agentDir);
	const handlers = new Map<string, Handler>();
	const pi = { on: (name: string, fn: Handler) => handlers.set(name, fn), registerCommand: () => undefined };
	usageModule(pi as never, new Hub(0));
	const notices: string[] = [];
	const ctx = { agentDir, cwd: agentDir, mode: "print", hasUI: true, ui: { notify: (m: string) => notices.push(m), setStatus: () => undefined } };
	const messageEnd = handlers.get("message_end");
	if (!messageEnd) throw new Error("message_end not registered");
	return { run: (message: Record<string, unknown>) => messageEnd({ type: "message_end", message }, ctx), notices };
}

const assistant = (errorMessage: string, provider = "chatgpt-subscription") => ({ role: "assistant", stopReason: "error", errorMessage, provider, content: [] });

describe("server-error pause", () => {
	test("a pre-header connection failure leaves native recovery open", async () => {
		const { run } = harness();
		const message = assistant("upstream connect error or disconnect/reset before headers. reset reason: remote connection failure, transport failure reason: delayed connect error: Connection refused");
		expect(await run(message)).toBeUndefined();
		expect(message.errorMessage.startsWith(TURN_RETRY_SUPPRESSION_PREFIX)).toBe(false);
	});

	test("marks a server-side failure so the engine neither retries nor falls back", async () => {
		const { run, notices } = harness();
		const result = (await run(assistant("529 overloaded_error: Overloaded"))) as { message: { errorMessage: string } };
		expect(result.message.errorMessage.startsWith(TURN_RETRY_SUPPRESSION_PREFIX)).toBe(true);
		expect(result.message.errorMessage).toContain("529 overloaded_error");
		expect(notices[0]).toContain("Paused");
	});

	test("a stream timeout keeps the engine's retry and fallback path open", async () => {
		const { run, notices } = harness();
		expect(await run(assistant("Provider stream start timed out after 90000ms (raise streamStartTimeoutMs)"))).toBeUndefined();
		expect(await run(assistant("Idle timeout waiting for provider stream after 300000ms"))).toBeUndefined();
		expect(notices.some((note) => note.includes("timed out"))).toBe(true);
	});

	test("a provider without a status page is not frozen - opengateway keeps its fallback chain", async () => {
		const { run, notices } = harness();
		expect(await run(assistant("503 Service Unavailable", "opengateway"))).toBeUndefined();
		expect(await run(assistant("Provider stream start timed out after 90000ms", "opengateway"))).toBeUndefined();
		expect(notices.some((note) => note.includes("not pausing"))).toBe(true);
	});

	test("leaves quota, auth and context failures to native rotation and fallback", async () => {
		const { run } = harness();
		expect(await run(assistant("429 You've hit your usage limit"))).toBeUndefined();
		expect(await run(assistant("401 Unauthorized"))).toBeUndefined();
		expect(await run(assistant("prompt is too long: 300000 tokens"))).toBeUndefined();
		expect(await run({ role: "assistant", stopReason: "stop", content: [] })).toBeUndefined();
		expect(await run(assistant(`${TURN_RETRY_SUPPRESSION_PREFIX} already marked 502`))).toBeUndefined();
	});
});
