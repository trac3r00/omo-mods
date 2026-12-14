import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeJsonAtomic } from "../src/modules/usage/util.ts";
import { dashboardDir } from "../src/modules/dashboard/config.ts";
import { handlePanelRequest, type MessageRequest, PanelRequests } from "../src/modules/dashboard/requests.ts";
import { deliverHere, parseSessionRef, remoteOutcome, resolveRoute, sendToRef } from "../src/modules/dashboard/session-ref.ts";
import type { RunResult } from "../src/shared/process.ts";
import { hcBin } from "../src/shared/herdr-core.ts";

const roots: string[] = [];
const channels: PanelRequests[] = [];
afterEach(async () => {
	for (const channel of channels.splice(0)) await channel.stop();
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function dataDir(): string {
	const root = mkdtempSync(join(tmpdir(), "omo-session-ref-"));
	roots.push(root);
	return root;
}

const hud = (dir: string, pane: string, sessionId: string, updatedAt = 1): void =>
	writeJsonAtomic(join(dashboardDir(dir), "hud", `${pane}.json`), { statuses: {}, sessionId, updatedAt });

function session(dir: string, pane: string, message: (request: MessageRequest) => Promise<{ data: Record<string, unknown> }>): void {
	const pi = { setModel: async () => true, setThinkingLevel: () => {} };
	const ctx = { modelRegistry: { getAvailable: () => [] }, ui: { pasteToEditor: () => {}, getEditorText: () => "", setEditorText: () => {} } };
	channels.push(new PanelRequests(dir, pane, (raw) => handlePanelRequest(raw, pi as never, ctx as never, { message })));
}

test("parses session and runner refs, rejects others", () => {
	expect(parseSessionRef("omo://imac/session/01a26fbd-x")).toEqual({ host: "imac", kind: "session", id: "01a26fbd-x" });
	expect(parseSessionRef("omo://cms-mbp/worker%2008/session/s3")).toEqual({ host: "cms-mbp", runner: "worker 08", kind: "session", id: "s3" });
	expect(parseSessionRef("omo://launcher/worker/job/j").kind).toBe("job");
	expect(() => parseSessionRef("https://imac/session/x")).toThrow(/Not a Session Ref/);
	expect(() => parseSessionRef("omo://imac/session/a%20b")).toThrow(/unsafe id/);
});

test("resolves this computer, a Herdr machine by name or host, and names an unknown host", () => {
	const machines = [{ name: "imac", host: "chodae-avs-imac" }, { name: "bob-mini", host: "bob-mini" }];
	expect(resolveRoute(parseSessionRef("omo://CMS-MBP.local/session/s"), "cms-mbp", machines)).toEqual({ kind: "here" });
	expect(resolveRoute(parseSessionRef("omo://imac/r1/session/s"), "cms-mbp", machines)).toEqual({ kind: "machine", machine: "imac", runner: "r1" });
	expect(resolveRoute(parseSessionRef("omo://chodae-avs-imac.local/session/s"), "cms-mbp", machines)).toEqual({ kind: "machine", machine: "imac" });
	const missing = resolveRoute(parseSessionRef("omo://studio/session/s"), "cms-mbp", machines);
	expect(missing).toMatchObject({ status: "unresolved", host: "studio" });
	expect((missing as { message: string }).message).toContain('"studio"');
	expect((missing as { message: string }).message).toContain("imac, bob-mini");
	expect((missing as { message: string }).message).toContain("thread_send");
	expect((resolveRoute(parseSessionRef("omo://studio/session/s"), "cms-mbp", undefined) as { message: string }).message).toContain("hc (herdr-core) is not available");
});

test("delivers to the running session's pane and reports a busy session as queued", async () => {
	const dir = dataDir();
	hud(dir, "old", "s1", 5);
	hud(dir, "t9", "s1", 1);
	const seen: MessageRequest[] = [];
	session(dir, "t9", async (request) => { seen.push(request); return { data: { queued: true } }; });
	const outcome = await deliverHere(dir, "s1", "values: a=1; $(rm -rf /)", 5_000);
	expect(outcome).toMatchObject({ status: "delivered", pane: "t9", queued: true });
	expect(seen).toHaveLength(1);
	expect(seen[0]).toMatchObject({ action: "message", text: "values: a=1; $(rm -rf /)", sessionId: "s1" });
});

test("a session that refuses (another session now in the pane) is reported as refused", async () => {
	const dir = dataDir();
	hud(dir, "t9", "s1");
	session(dir, "t9", async () => { throw new Error("Session s1 is no longer in this pane"); });
	expect(await deliverHere(dir, "s1", "hi", 5_000)).toMatchObject({ status: "refused", message: expect.stringContaining("no longer in this pane") });
});

test("distinguishes an unknown session, a closed one, and one that never answers", async () => {
	const dir = dataDir();
	expect((await deliverHere(dir, "nope", "hi", 5_000)).status).toBe("not_found");
	hud(dir, "t1", "closed");
	expect(await deliverHere(dir, "closed", "hi", 5_000)).toMatchObject({ status: "not_running", pane: "t1" });
	hud(dir, "t2", "silent");
	mkdirSync(join(dashboardDir(dir), "requests", "t2"), { recursive: true });
	expect(await deliverHere(dir, "silent", "hi", 300)).toMatchObject({ status: "not_running", message: expect.stringContaining("withdrawn") });
	expect(readdirSync(join(dashboardDir(dir), "requests", "t2"))).toEqual([]);
	expect((await deliverHere(dir, "silent", "   ", 300)).status).toBe("refused");
});

test("a remote ref runs omo-mods session deliver through hc exec with the text on stdin, not argv", async () => {
	const calls: Array<{ argv: readonly string[]; input: string }> = [];
	const run = async (argv: readonly string[], input: string): Promise<RunResult> => {
		calls.push({ argv, input });
		return { code: 0, stdout: `${JSON.stringify({ status: "delivered", message: "Delivered to session s1 in pane t5", pane: "t5" })}\n`, stderr: "" };
	};
	const text = "it's $HOME `id`";
	const outcome = await sendToRef("omo://imac/session/s1", text, { dataDir: dataDir(), localHost: "cms-mbp", machines: async () => [{ name: "imac" }], run, timeoutMs: 15_000 });
	expect(outcome).toMatchObject({ status: "delivered", host: "imac", pane: "t5" });
	expect(calls).toEqual([{ argv: [hcBin(), "exec", "--on", "imac", "-i", "sh", "-lc", 'exec omo-mods session deliver "$@"', "sh", "--json", "--timeout", "15", "s1"], input: text }]);
	const runner = await sendToRef("omo://imac/worker/session/s2", "x", { dataDir: dataDir(), localHost: "cms-mbp", machines: async () => [{ name: "imac" }], run, timeoutMs: 15_000 });
	expect(runner.host).toBe("imac/worker");
	expect(calls[1]?.argv.slice(-6)).toEqual(["--json", "--timeout", "15", "--runner", "worker", "s2"]);
});

test("explains remote failures instead of a bare not_found", () => {
	expect(remoteOutcome("imac", { code: 4, stdout: "", stderr: '{"error":{"kind":"machine_offline","message":"imac is offline"}}' }))
		.toMatchObject({ status: "unreachable", message: expect.stringContaining("imac is offline") });
	expect(remoteOutcome("imac", { code: 127, stdout: "", stderr: "sh: omo-mods: command not found" }))
		.toMatchObject({ status: "unreachable", message: expect.stringContaining("no omo-mods CLI") });
	expect(remoteOutcome("imac", { code: 1, stdout: "omo-mods - add-ons for OmO\n\n  usage: omo-mods ...", stderr: "" }))
		.toMatchObject({ status: "refused", message: expect.stringContaining("too old") });
	expect(remoteOutcome("imac", { code: 5, stdout: '{"status":"not_running","message":"gone","pane":"t1"}', stderr: "" }))
		.toMatchObject({ status: "not_running", host: "imac" });
});

test("a Job Ref and an unknown host never fall back to the account relay", async () => {
	const run = async (): Promise<RunResult> => { throw new Error("must not run"); };
	expect((await sendToRef("omo://imac/w/job/j", "x", { dataDir: dataDir(), localHost: "cms-mbp", machines: async () => [], run })).status).toBe("refused");
	expect((await sendToRef("omo://imac/session/s", "x", { dataDir: dataDir(), localHost: "cms-mbp", machines: async () => [], run })).status).toBe("unresolved");
});
