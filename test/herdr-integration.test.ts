import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { herdrSocketReporter } from "../src/herdr-omo-reporter.ts";
import { blockKind, CoreReporter } from "../src/modules/herdr/core-reporter.ts";
import { countRunningChildren, HerdrReporter } from "../src/modules/herdr/reporter.ts";
import { coreFrontend, osc7501 } from "../src/shared/herdr-core.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const scratch = (): string => { const dir = mkdtempSync(join(tmpdir(), "omo-mods-herdr-int-")); dirs.push(dir); return dir; };

type Call = { method: string; params: Record<string, unknown> };
const recorder = () => {
	const calls: Call[] = [];
	return { calls, send: async (method: string, params: Record<string, unknown>) => { calls.push({ method, params }); return {}; } };
};

test("the pane claim carries the command Herdr resumes OmO with", async () => {
	const { calls, send } = recorder();
	const reporter = new HerdrReporter({ paneId: "p1", send });
	await reporter.claim({ agent_session_path: "/s/a.jsonl" }, "startup");
	await reporter.claim({ agent_session_id: "01ab" });
	expect(calls.map(c => c.params.resume_argv)).toEqual([["omo", "--session", "/s/a.jsonl"], ["omo", "--session", "01ab"]]);
	expect(calls[0]?.params.session_start_source).toBe("startup");
});

test("the app token is reported with the title and cleared before the pane is released", async () => {
	const { calls, send } = recorder();
	const reporter = new HerdrReporter({ paneId: "p1", send });
	await reporter.title("");
	expect(calls[0]).toMatchObject({ method: "pane.report_metadata", params: { title: "", tokens: { app: "omo" } } });
	await reporter.release();
	expect(calls.slice(1).map(c => [c.method, c.params.tokens])).toEqual([["pane.report_metadata", { app: null }], ["pane.release_agent", undefined]]);
	await reporter.title("after quit");
	await reporter.publish(true);
	expect(calls).toHaveLength(3);
});

test("herdr-core gets the blocker kind its event named, and a guess only when it named none", () => {
	expect(blockKind("ask-1", "Which file?", "permission")).toBe("permission");
	expect(blockKind("login", undefined, "auth")).toBe("auth");
	expect(blockKind("tool-approval", undefined)).toBe("permission");
	expect(blockKind("ask-1", "Which file?")).toBe("question");
	const writes: string[] = [];
	const reporter = new CoreReporter(wire => writes.push(wire));
	reporter.setBlocked("ask-1", true, "Which file?", "permission");
	reporter.publish();
	expect(writes.at(-1)).toContain("kind=permission");
	reporter.releaseDialogs();
	reporter.publish();
	expect(writes.at(-1)).toContain("state=idle");
	reporter.setBlocked("ask-1", true, "Which file?");
	reporter.publish();
	expect(writes.at(-1)).toContain("kind=question");
	reporter.setBlocked("ask-1", false);
	reporter.setBlocked("q", true, "Pick", "question");
	reporter.releaseDialogs();
	reporter.publish();
	expect(writes.at(-1)).toContain("kind=question");
	reporter.setBlocked("q", false);
	reporter.setBlocked("q", true, "Again");
	reporter.releaseDialogs();
	reporter.publish();
	expect(writes.at(-1)).toContain("state=idle");
});

test("status records drop invisible formatting and never cut a surrogate pair", () => {
	const wire = osc7501({ state: "working", msg: "a\u200bb\u202ec\u2066d\ufeffe\u00adf" });
	const text = (record: string) => Buffer.from(record.slice(record.indexOf("msg=") + 4, -1), "base64").toString();
	expect(text(wire)).toBe("abcdef");
	expect(text(osc7501({ state: "working", msg: "fix-login: 한글" }))).toBe("fix-login: 한글");
	const long = osc7501({ state: "working", msg: `${"x".repeat(199)}😀tail` });
	const msg = text(long);
	expect(msg).toBe(`${"x".repeat(199)}😀`);
	expect(msg).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
});

test("the frontend is Herdr.app when it lists the terminal, else Doriterm when its bridge runs, else hc", async () => {
	const ls = JSON.stringify({ spaces: [{ id: "sp1", tabs: [{ id: "tb1", terminals: [{ terminal: "t8", pane: "p8" }] }] }] });
	const exec = async () => ls;
	expect(await coreFrontend("t8", { exec, doriterm: async () => true })).toBe("Herdr.app");
	expect(await coreFrontend("t9", { exec, doriterm: async () => true })).toBe("Doriterm");
	expect(await coreFrontend("t9", { exec: async () => { throw new Error("no Herdr window"); }, doriterm: async () => false })).toBe("hc");
});

test("the child count follows records that are added, revived, rewritten and removed", () => {
	const root = scratch();
	const dir = join(root, "tasks");
	const other = join(root, "other");
	mkdirSync(dir);
	mkdirSync(other);
	const put = (folder: string, name: string, record: Record<string, unknown>, mtime: number) => {
		const path = join(folder, `${name}.json`);
		writeFileSync(path, JSON.stringify(record));
		utimesSync(path, mtime, mtime);
	};
	put(dir, "a", { status: "running", root_session_id: "S" }, 1_000);
	put(dir, "b", { status: "aborted", parent_session_id: "S" }, 1_000);
	put(dir, "c", { status: "pending", root_session_id: "S", parent_session_id: "S" }, 1_000);
	put(other, "c", { status: "running", root_session_id: "S" }, 1_000);
	put(other, "d", { status: "running", parent_session_id: "S" }, 1_000);
	expect(countRunningChildren([dir, other], "S")).toBe(3);
	expect(countRunningChildren([dir, other], "T")).toBe(0);
	put(dir, "b", { status: "running", parent_session_id: "S" }, 2_000);
	expect(countRunningChildren([dir, other], "S")).toBe(4);
	put(dir, "a", { status: "aborted", root_session_id: "S" }, 3_000);
	expect(countRunningChildren([dir, other], "S")).toBe(3);
	unlinkSync(join(dir, "c.json"));
	expect(countRunningChildren([dir, other], "S")).toBe(3);
	unlinkSync(join(other, "c.json"));
	expect(countRunningChildren([dir, other], "S")).toBe(2);
	writeFileSync(join(dir, "e.json"), "{\"status\":\"runn");
	expect(countRunningChildren([dir, other], "S")).toBe(2);
	put(dir, "e", { status: "running", root_session_id: "S" }, 4_000);
	expect(countRunningChildren([dir, other], "S")).toBe(3);
});

test("terminal herdr wiring claims with resume, reports the token at start and gives it back on quit", async () => {
	const { calls, send: record } = recorder();
	let tokenSent!: () => void;
	const started = new Promise<void>(resolve => { tokenSent = resolve; });
	const send = async (method: string, params: Record<string, unknown>) => {
		const reply = await record(method, params);
		if (method === "pane.report_metadata" && (params.tokens as { app?: unknown } | undefined)?.app === "omo") tokenSent();
		return reply;
	};
	const handlers = new Map<string, Array<(event: unknown, ctx: unknown) => unknown>>();
	const pi = {
		on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => void handlers.set(name, [...(handlers.get(name) ?? []), handler]),
		events: { on: () => () => {}, emit: () => {} },
	};
	const cwd = scratch();
	const ctx = { mode: "tui", cwd, ui: {}, isIdle: () => true, sessionManager: { getSessionId: () => "sid", getSessionFile: () => "/s/sid.jsonl", getSessionName: () => undefined } };
	const fire = async (name: string, event: unknown = {}) => { for (const h of handlers.get(name) ?? []) await h(event, ctx); };
	herdrSocketReporter(pi as unknown as Parameters<typeof herdrSocketReporter>[0], send, "p1");
	await fire("session_start", { reason: "resume" });
	await started;
	await fire("session_shutdown", { reason: "quit" });
	const byMethod = (method: string) => calls.filter(c => c.method === method);
	expect(byMethod("pane.report_agent_session")[0]?.params).toMatchObject({ resume_argv: ["omo", "--session", "/s/sid.jsonl"], session_start_source: "resume" });
	expect(byMethod("pane.report_metadata").map(c => c.params.tokens)).toEqual([{ app: "omo" }, { app: null }]);
	expect(calls.at(-1)?.method).toBe("pane.release_agent");
});
