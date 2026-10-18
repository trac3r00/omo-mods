import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import dashboardModule from "../src/modules/dashboard/index.ts";
import { readHud } from "../src/modules/dashboard/hud.ts";
import { clockPaneRenderer } from "../src/modules/dashboard/watch.ts";
import { renderClock } from "../src/modules/dashboard/render.ts";

const dirs = [];
const owner = process.env.HERDR_PANE_ID;
const herdrEnv = process.env.HERDR_ENV;
const brand = process.env.SENPI_BRAND;
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
	if (owner === undefined) delete process.env.HERDR_PANE_ID;
	else process.env.HERDR_PANE_ID = owner;
	if (herdrEnv === undefined) delete process.env.HERDR_ENV;
	else process.env.HERDR_ENV = herdrEnv;
	if (brand === undefined) delete process.env.SENPI_BRAND;
	else process.env.SENPI_BRAND = brand;
});

function fixture(tier, rows = 3) {
	const dir = mkdtempSync(join(tmpdir(), "omo-clock-"));
	dirs.push(dir);
	process.env.HERDR_PANE_ID = "clock-owner";
	process.env.HERDR_ENV = "1";
	process.env.SENPI_BRAND = JSON.stringify({ name: "OmO", displayVersion: "5.1.33" });
	const hooks = new Map();
	dashboardModule({
		on: (event, handler) => hooks.set(event, handler),
		registerCommand: () => {},
		getThinkingLevel: () => "high",
	}, new Hub());
	const ctx = {
		agentDir: dir, cwd: dir, mode: "rpc", hasUI: false,
		model: { id: "gpt-6.1-sol", provider: "chatgpt-subscription", reasoning: true, contextWindow: 400_000 },
		serviceTier: undefined, effectiveServiceTier: tier,
		sessionManager: {
			getSessionId: () => "new-session", getSessionDir: () => join(dir, "sessions"),
			getSessionFile: () => undefined, getSessionName: () => undefined,
		},
		getContextUsage: () => undefined,
	};
	const dataDir = join(dir, "omo-mods");
	const render = () => clockPaneRenderer({
		dataDir, ownerPane: "clock-owner", sessionsDir: join(dir, "sessions"),
		quota: () => ({ providers: [], api: [] }), rows: () => rows,
	}).render(70, 0).join("\n").replace(/\x1b\[[0-9;]*m/g, "");
	return { ctx, hooks, dataDir, render };
}

test("a new priority session reports its model and fast mode before any footer render", async () => {
	const { ctx, hooks, dataDir, render } = fixture("priority");
	await hooks.get("session_start")({}, ctx);
	expect(readHud(dataDir, "clock-owner")).toMatchObject({ model: "gpt-6.1-sol:high", fastMode: true });
	expect(render()).toContain("gpt-6.1-sol:high");
	expect(render()).toContain("fast");
	expect(render()).toContain("fast (codex)");
	expect(readHud(dataDir, "clock-owner")?.provider).toBe("chatgpt-subscription");
	await hooks.get("session_shutdown")({ reason: "reload" });
});

test("model selection refreshes the Clock and clears fast mode without a toggle", async () => {
	const { ctx, hooks, dataDir, render } = fixture("priority");
	await hooks.get("session_start")({}, ctx);
	ctx.model = { ...ctx.model, id: "gpt-6-luna" };
	ctx.effectiveServiceTier = "auto";
	await hooks.get("model_select")({}, ctx);
	expect(readHud(dataDir, "clock-owner")).toMatchObject({ model: "gpt-6-luna:high", fastMode: false });
	expect(render()).toContain("gpt-6-luna:high");
	expect(render()).not.toContain("fast");
	await hooks.get("session_shutdown")({ reason: "reload" });
});

test.each([
	[undefined, true],
	["auto", false],
])("native effective tier %s takes precedence over the catalog priority", async (tier, fastMode) => {
	const { ctx, hooks, dataDir } = fixture(tier);
	ctx.serviceTier = "priority";
	await hooks.get("session_start")({}, ctx);
	expect(readHud(dataDir, "clock-owner")?.fastMode).toBe(fastMode);
	await hooks.get("session_shutdown")({ reason: "reload" });
});

test("the Clock shows the host's OmO version reported in the HUD snapshot", async () => {
	const { ctx, hooks, dataDir, render } = fixture("auto", 8);
	await hooks.get("session_start")({}, ctx);
	expect(readHud(dataDir, "clock-owner")?.omoVersion).toBe("5.1.33");
	expect(render()).toContain("5.1.33");
	await hooks.get("session_shutdown")({ reason: "reload" });
});

test("renderClock draws no version line when the host reports none", () => {
	const text = renderClock({ now: 0 }, 80, 6).join("\n").replace(/\x1b\[[0-9;]*m/g, "");
	expect(text).not.toMatch(/OmO \d/);
});

test("the Clock keeps the detected update beside the installed version", () => {
	const text = renderClock({ now: 0, omoVersion: "5.1.35", omoUpdateVersion: "5.1.36" }, 80, 8)
		.map((line) => line.replace(/\x1b\[[0-9;]*m/g, ""));
	expect(text.find((line) => line.includes("5.1.35"))).toContain("OmO 5.1.35 (update available: 5.1.36)");
});

test("a fast model alias shows one fast indicator", () => {
	const text = renderClock({ model: "gpt-6.1-sol-fast:medium", fastMode: true, now: 0 }, 80, 5).join("\n").replace(/\x1b\[[0-9;]*m/g, "");
	expect(text).toContain("gpt-6.1-sol:medium");
	expect(text.match(/fast/g)).toHaveLength(1);
});

test("explicit fast off overrides a fast model alias", () => {
	const text = renderClock({ model: "gpt-6.1-sol-fast:medium", provider: "chatgpt-subscription", fastMode: false, now: 0 }, 80, 5).join("\n").replace(/\x1b\[[0-9;]*m/g, "");
	expect(text).toContain("gpt-6.1-sol:medium (codex)");
	expect(text).not.toContain("fast");
});

test.each([
	["anthropic-subscription", "claude"],
	["openai", "openai"],
	["custom-provider", "custom-provider"],
])("the badge identifies provider %s", (provider, label) => {
	const text = renderClock({ model: "model:medium", provider, now: 0 }, 80, 5).join("\n").replace(/\x1b\[[0-9;]*m/g, "");
	expect(text).toContain(`model:medium (${label})`);
});

test.each(["Asia/Seoul", "Europe/London"])("the Clock follows the local timezone %s", (zone) => {
	const previous = process.env.TZ;
	try {
		process.env.TZ = zone;
		const text = renderClock({ now: 0 }, 100, 5).join("\n").replace(/\x1b\[[0-9;]*m/g, "");
		expect(text).toContain(zone);
		expect(text).toContain(new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(0)));
	} finally {
		if (previous === undefined) delete process.env.TZ;
		else process.env.TZ = previous;
	}
});

test("a callback holding the start context cannot restore the old model", async () => {
	const { ctx, hooks, dataDir } = fixture("priority");
	await hooks.get("session_start")({}, ctx);
	const selected = { ...ctx, model: { ...ctx.model, id: "gpt-6-luna" }, effectiveServiceTier: "auto" };
	await hooks.get("model_select")({}, selected);
	// The old start context is still held by background callbacks.
	await hooks.get("agent_start")({}, ctx);
	expect(readHud(dataDir, "clock-owner")?.model).toBe("gpt-6-luna:high");
	await hooks.get("session_shutdown")({ reason: "reload" });
});
