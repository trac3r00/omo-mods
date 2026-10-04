import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import dashboardModule from "../src/modules/dashboard/index.ts";
import { readHud } from "../src/modules/dashboard/hud.ts";
import { clockPaneRenderer } from "../src/modules/dashboard/watch.ts";

const dirs = [];
const owner = process.env.HERDR_PANE_ID;
const herdrEnv = process.env.HERDR_ENV;
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
	if (owner === undefined) delete process.env.HERDR_PANE_ID;
	else process.env.HERDR_PANE_ID = owner;
	if (herdrEnv === undefined) delete process.env.HERDR_ENV;
	else process.env.HERDR_ENV = herdrEnv;
});

function fixture(tier) {
	const dir = mkdtempSync(join(tmpdir(), "omo-clock-"));
	dirs.push(dir);
	process.env.HERDR_PANE_ID = "clock-owner";
	process.env.HERDR_ENV = "1";
	const hooks = new Map();
	dashboardModule({
		on: (event, handler) => hooks.set(event, handler),
		registerCommand: () => {},
		getThinkingLevel: () => "high",
	}, new Hub());
	const ctx = {
		agentDir: dir, cwd: dir, mode: "rpc", hasUI: false,
		model: { id: "gpt-6.1-sol", reasoning: true, contextWindow: 400_000 },
		serviceTier: undefined, effectiveServiceTier: tier,
		sessionManager: {
			getSessionId: () => "new-session", getSessionDir: () => join(dir, "sessions"),
			getSessionFile: () => undefined, getSessionName: () => undefined,
		},
		getContextUsage: () => undefined,
	};
	const dataDir = join(dir, "omo-extension");
	const render = () => clockPaneRenderer({
		dataDir, ownerPane: "clock-owner", sessionsDir: join(dir, "sessions"),
		quota: () => ({ providers: [], api: [] }), rows: () => 3,
	}).render(70, 0).join("\n").replace(/\x1b\[[0-9;]*m/g, "");
	return { ctx, hooks, dataDir, render };
}

test("a new priority session reports its model and fast mode before any footer render", async () => {
	const { ctx, hooks, dataDir, render } = fixture("priority");
	await hooks.get("session_start")({}, ctx);
	expect(readHud(dataDir, "clock-owner")).toMatchObject({ model: "gpt-6.1-sol:high", fastMode: true });
	expect(render()).toContain("gpt-6.1-sol:high");
	expect(render()).toContain("fast");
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
