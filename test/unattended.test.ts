import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Alert } from "../src/shared/alerts.ts";
import { parseStallArgs, StallWatch } from "../src/modules/control/stall.ts";
import { Dedupe, maskTopic, runHook, sendNtfy } from "../src/modules/notify/deliver.ts";
import { classifyFailure, compilePattern } from "../src/modules/usage/classify.ts";
import { operational, parseSummary, StatusCache, statusPageFor, statusSummary } from "../src/modules/usage/providers/status.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tempDir = (): string => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-unattended-"));
	dirs.push(dir);
	return dir;
};

const MIN = 60_000;

describe("stuck-turn watchdog", () => {
	test("reports once after the silent limit, re-arms on progress, and gives a running tool three times as long", () => {
		const watch = new StallWatch();
		watch.start(0);
		expect(watch.check(9 * MIN, 10)).toBeUndefined();
		expect(watch.check(10 * MIN, 10)).toEqual({ silentMs: 10 * MIN, inTool: false });
		expect(watch.check(11 * MIN, 10)).toBeUndefined();
		watch.progress(12 * MIN);
		watch.toolStart(12 * MIN);
		expect(watch.check(12 * MIN + 29 * MIN, 10)).toBeUndefined();
		expect(watch.check(12 * MIN + 30 * MIN, 10)?.inTool).toBe(true);
		watch.settle();
		expect(watch.check(100 * MIN, 10)).toBeUndefined();
	});

	test("an idle session and a disabled watchdog never report", () => {
		const watch = new StallWatch();
		expect(watch.check(60 * MIN, 10)).toBeUndefined();
		watch.start(0);
		expect(watch.check(60 * MIN, 0)).toBeUndefined();
	});

	test("arguments set minutes, action, or off", () => {
		expect(parseStallArgs(["15m", "retry"], { minutes: 10, action: "notify" })).toEqual({ minutes: 15, action: "retry" });
		expect(parseStallArgs(["off"], { minutes: 10, action: "retry" })).toEqual({ minutes: 0, action: "retry" });
		expect(() => parseStallArgs(["soon"], { minutes: 10, action: "notify" })).toThrow("usage");
	});
});

describe("custom error patterns", () => {
	test("your patterns win over the built-in lists, account before server", () => {
		const proxy = "LiteLLM: upstream parameter mismatch for tool_choice";
		expect(classifyFailure(proxy)).toBe("server");
		expect(classifyFailure(proxy, { account: ["parameter mismatch"] })).toBe("account");
		expect(classifyFailure("gateway said: flux capacitor offline")).toBe("other");
		expect(classifyFailure("gateway said: flux capacitor offline", { server: ["flux capacitor"] })).toBe("server");
		expect(classifyFailure("429 too many requests", { server: ["too many"] })).toBe("server");
	});

	test("an invalid pattern is rejected when added and ignored if one is already stored", () => {
		expect(() => compilePattern("(unclosed")).toThrow("not a valid pattern");
		expect(classifyFailure("500 internal server error", { account: ["(unclosed"] })).toBe("server");
	});
});

describe("provider status pages", () => {
	const summary = (indicator: string, incidents: unknown[] = []) => ({ status: { indicator, description: indicator === "none" ? "All Systems Operational" : "Partial Outage" }, incidents });

	test("parses the Statuspage summary shape and maps providers to pages", () => {
		const down = parseSummary("claude", summary("major", [{ name: "Elevated errors on Opus", impact: "major", status: "investigating", shortlink: "https://stspg.io/x" }]), 1);
		expect(operational(down)).toBe(false);
		expect(statusSummary(down)).toBe("Claude: Partial Outage · Elevated errors on Opus (investigating)");
		expect(operational(parseSummary("openai", summary("none"), 1))).toBe(true);
		expect(() => parseSummary("openai", { page: {} }, 1)).toThrow("status block");
		expect(statusPageFor("anthropic-subscription")).toBe("claude");
		expect(statusPageFor("chatgpt-subscription")).toBe("openai");
		expect(statusPageFor("openrouter")).toBeUndefined();
	});

	test("the cache refetches only pages older than the limit and records failures instead of throwing", async () => {
		const dir = tempDir();
		const cache = new StatusCache(join(dir, "status.json"));
		const calls: string[] = [];
		const fetchImpl = async (url: string) => {
			calls.push(url);
			if (url.includes("openai")) return new Response("nope", { status: 503 });
			return Response.json(summary("none"));
		};
		const first = await cache.refresh(["claude", "openai"], 1_000, 60_000, fetchImpl);
		expect(first.claude?.indicator).toBe("none");
		expect(first.openai?.error).toBe("status page answered HTTP 503");
		await cache.refresh(["claude"], 30_000, 60_000, fetchImpl);
		expect(calls).toHaveLength(2);
		await cache.refresh(["claude"], 70_000, 60_000, fetchImpl);
		expect(calls).toHaveLength(3);
		expect(cache.get("claude")?.fetchedAt).toBe(70_000);
	});
});

describe("notifications", () => {
	const alert: Alert = { kind: "done", title: "OmO finished · api", body: "The turn finished after 12m → ok", at: 1 };

	test("ntfy gets one JSON publish with topic, title, priority and tag, plus the token when set", async () => {
		const seen: Array<{ url: string; init: RequestInit }> = [];
		await sendNtfy({ server: "https://ntfy.example/", topic: "omo-abc", token: "tk" }, { ...alert, urgent: true }, async (url, init) => {
			seen.push({ url, init });
			return new Response("{}", { status: 200 });
		});
		expect(seen[0]?.url).toBe("https://ntfy.example/");
		expect(JSON.parse(String(seen[0]?.init.body))).toEqual({ topic: "omo-abc", title: alert.title, message: alert.body, priority: 4, tags: ["white_check_mark"] });
		expect((seen[0]?.init.headers as Record<string, string>).Authorization).toBe("Bearer tk");
		await expect(sendNtfy({ server: "https://ntfy.example", topic: "t" }, alert, async () => new Response("", { status: 403 }))).rejects.toThrow("HTTP 403");
	});

	test("a hook runs in a shell with the alert in its environment, and a failing hook is an error", async () => {
		const dir = tempDir();
		const out = join(dir, "hook.txt");
		await runHook(`printf '%s|%s|%s' "$OMO_ALERT_KIND" "$OMO_ALERT_TITLE" "$OMO_ALERT_URGENT" > '${out}'`, alert);
		expect(readFileSync(out, "utf8")).toBe("done|OmO finished · api|0");
		await expect(runHook("exit 3", alert)).rejects.toThrow("exited with 3");
		await expect(runHook("sleep 5", alert, 200)).rejects.toThrow("timed out");
	});

	test("the same alert inside a minute is a repeat; the topic is masked for display", () => {
		const dedupe = new Dedupe(60_000);
		expect(dedupe.fresh({ ...alert, at: 0 })).toBe(true);
		expect(dedupe.fresh({ ...alert, at: 30_000 })).toBe(false);
		expect(dedupe.fresh({ ...alert, at: 91_000 })).toBe(true);
		expect(maskTopic("omo-secret-topic")).toBe("********pic");
	});
});
