import type { ExtensionContext } from "@code-yeongyu/senpi";
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDashboardConfig, writeDashboardConfig } from "../src/modules/dashboard/config.ts";
import { DashboardFooter, detectRemoteApp, footerMode, hasAppPanels } from "../src/modules/dashboard/footer.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function box(): string {
	const root = mkdtempSync(join(tmpdir(), "dashboard-footer-"));
	roots.push(root);
	return root;
}

test("footer config persists overrides and uses hidden default only with installed app panels", () => {
	const root = box();
	const defaults = readDashboardConfig(root);
	expect(footerMode(defaults, true)).toBe("hidden");
	expect(footerMode(defaults, false)).toBe("native");
	expect(footerMode(writeDashboardConfig(root, { footer: "native" }), true)).toBe("native");
	expect(readDashboardConfig(root).footer).toBe("native");
	expect(footerMode(writeDashboardConfig(root, { footer: "hidden" }), true)).toBe("hidden");
	expect(footerMode(readDashboardConfig(root), false)).toBe("native");
	writeFileSync(join(root, "dashboard/config.json"), JSON.stringify({ footer: "bad" }));
	expect(footerMode(readDashboardConfig(root), true)).toBe("hidden");
});

test("a terminal a Herdr.app window on another computer placed in a space hides the footer like a local one", async () => {
	const saved = new Map(["HERDR_APP_HOME", "HC_TERMINAL_ID", "HERDR_ENV", "HERDR_PANE_ID"].map((key) => [key, process.env[key]]));
	try {
		process.env.HERDR_APP_HOME = box();
		process.env.HC_TERMINAL_ID = "t12";
		delete process.env.HERDR_ENV;
		delete process.env.HERDR_PANE_ID;
		const asked: string[] = [];
		const terminal = (labels: Record<string, string>) => async (address: string) => { asked.push(address); return JSON.stringify({ address, labels }); };
		expect(await detectRemoteApp(undefined, terminal({ "herdr.seen": "0" }))).toBe(false);
		expect(hasAppPanels()).toBe(false);
		expect(await detectRemoteApp(undefined, terminal({ "herdr.space": "sp1", "herdr.tab": "tb1" }))).toBe(true);
		expect(asked).toEqual(["t12", "t12"]);
		expect(hasAppPanels()).toBe(true);
		expect(footerMode(readDashboardConfig(box()))).toBe("hidden");
		expect(await detectRemoteApp(undefined, async () => { throw new Error("hc unavailable"); })).toBe(false);
		expect(hasAppPanels()).toBe(false);
	} finally {
		for (const [key, value] of saved) if (value === undefined) delete process.env[key]; else process.env[key] = value;
	}
});

test("Herdr app footer exposes native data, renders nothing, and restores on switch or shutdown", () => {
	const root = box();
	mkdirSync(join(root, "mods/omo-session"), { recursive: true });
	const saved = new Map(["HERDR_APP_HOME", "HC_TERMINAL_ID", "HERDR_ENV", "HERDR_PANE_ID"].map((key) => [key, process.env[key]]));
	type Factory = NonNullable<Parameters<ExtensionContext["ui"]["setFooter"]>[0]>;
	let factory: Factory | undefined;
	let component: ReturnType<Factory> | undefined;
	let branchChanged = () => {};
	let unsubscribed = 0;
	let changed = 0;
	const data = {
		getGitBranch: () => "main",
		getExtensionStatuses: () => new Map([["preexisting", "ready"]]),
		getAvailableProviderCount: () => 1,
		onBranchChange: (fn: () => void) => { branchChanged = fn; return () => { unsubscribed++; }; },
	};
	const ui = { setFooter: (next: Factory | undefined) => { component?.dispose?.(); component = undefined; factory = next; } };
	const ctx = { mode: "tui", ui } as unknown as ExtensionContext;
	const footer = new DashboardFooter();
	try {
		process.env.HERDR_APP_HOME = root;
		process.env.HC_TERMINAL_ID = "t-fixture";
		delete process.env.HERDR_ENV;
		delete process.env.HERDR_PANE_ID;
		footer.apply(ctx, readDashboardConfig(root), () => { changed++; });
		if (!factory) throw new Error("Hidden footer not installed");
		component = factory({} as Parameters<Factory>[0], {} as Parameters<Factory>[1], data);
		expect(component.render(80)).toEqual([]);
		expect(footer.data?.getGitBranch()).toBe("main");
		expect([...footer.data?.getExtensionStatuses() ?? []]).toEqual([["preexisting", "ready"]]);
		branchChanged();
		expect(changed).toBe(1);
		footer.apply(ctx, { ...readDashboardConfig(root), footer: "native" }, () => {});
		expect(factory).toBeUndefined();
		expect(footer.data).toBeUndefined();
		expect(unsubscribed).toBe(1);
		footer.apply(ctx, readDashboardConfig(root), () => {});
		footer.restore();
		expect(factory).toBeUndefined();
		// A terminal Herdr pane inside a core terminal must keep its native footer.
		process.env.HERDR_ENV = "1";
		process.env.HERDR_PANE_ID = "legacy";
		footer.apply(ctx, readDashboardConfig(root), () => {});
		expect(factory).toBeUndefined();
	} finally {
		footer.restore();
		for (const [key, value] of saved) if (value === undefined) delete process.env[key]; else process.env[key] = value;
	}
});
