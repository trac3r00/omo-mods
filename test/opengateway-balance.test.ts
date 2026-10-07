import { expect, test } from "bun:test";
import { mkdtempSync, readlinkSync, rmSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderDashboard } from "../src/modules/usage/render.ts";
import { UsageStore } from "../src/modules/usage/store.ts";
import { buildDashboard } from "../src/modules/usage/view.ts";
import { fit, quotaColumnLines } from "../src/modules/dashboard/render.ts";
import { emptyView } from "../src/modules/dashboard/log.ts";
import type { AccountUsage } from "../src/modules/usage/types.ts";
import { finishOpenGatewayLogin, openGatewayProfilePid, openOpenGatewayLogin, OpenGatewayBalanceError, parseOpenGatewayBilling, readOpenGatewayBalance } from "../src/modules/usage/providers/opengateway.ts";
import { API_CREDIT_READERS } from "../src/modules/usage/providers/api-credits.ts";

test("OpenGateway monitor setup points to Billing when its model is configured", () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-opengateway-"));
	try {
		const now = Date.parse("2026-09-30T00:00:00Z");
		const store = new UsageStore(dir);
		store.saveModels({
			"opengateway/model": { provider: "opengateway", id: "model", firstSeen: now, lastSeen: now, available: true },
		});
		store.mergeAccounts(["default", "login-2"].map<AccountUsage>((name, index) => ({
			provider: "chatgpt-subscription", account: name, label: name, source: "subscription",
			windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent: index * 10, resetsAt: now + 86400000 }],
			subLimits: [], models: [], tier: "included", fetchedAt: now,
		})), now);

		const state = buildDashboard({ store, ledgerDays: {}, steeringAvailable: true, now });
		const account = state.api.find((item) => item.provider === "opengateway");
		const plain = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
		const displayed = renderDashboard(state, 180, plain).join("\n");

		expect(account?.tier).toBe("unknown");
		expect(account?.credits).toBeUndefined();
		expect(account?.error).toContain("https://opengateway.ai/billing");
		expect(displayed).toContain("https://opengateway.ai/billing");
		const pane = quotaColumnLines({ view: emptyView(), quota: state, ended: false, now }, 52, 12).join("\n");
		expect(pane).toContain("https://opengateway.ai/billing");
		const compact = fit(quotaColumnLines({ view: emptyView(), quota: state, ended: false, now }, 52, 3), 52, 3).join("\n");
		expect(compact).toContain("https://opengateway.ai/billing");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("Billing parses its labeled USD balance instead of the top-up amounts", () => {
	const result = parseOpenGatewayBilling({
		balanceText: "Current balance$29.02",
		team: "Personal Team\nPersonal",
	});
	expect(result.credits).toMatchObject({ balance: 29.02, currency: "USD", usable: true });
	expect(result.plan).toBe("Browser: Personal Team Personal");
	expect(result.tier).toBe("included");
	expect(API_CREDIT_READERS.find((reader) => reader.provider === "opengateway")?.read).toBe(readOpenGatewayBalance);
});

test("zero and grouped Billing balances keep their actual numeric values", () => {
	expect(parseOpenGatewayBilling({ balanceText: "Current balance\n$0.00" })).toMatchObject({
		credits: { balance: 0, usable: false }, tier: "exhausted",
	});
	expect(parseOpenGatewayBilling({ balanceText: "Current balance $1,234.56" }).credits?.balance).toBe(1234.56);
});

test("login and changed Billing markup never turn an unavailable balance into zero", () => {
	expect(() => parseOpenGatewayBilling({ loginRequired: true })).toThrow(OpenGatewayBalanceError);
	expect(() => parseOpenGatewayBilling({ balanceText: "$10 $30 $50 $100" })).toThrow(OpenGatewayBalanceError);
	expect(() => parseOpenGatewayBilling({ balanceText: "Current balance Loading..." })).toThrow(OpenGatewayBalanceError);
});

test("a missing dedicated profile requires login without launching or attaching a browser", async () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-gateway-profile-"));
	try {
		await expect(readOpenGatewayBalance("unused", undefined, { profile: dir })).rejects.toMatchObject({ reason: "login-required" });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("login cleanup follows the child exit even when its profile lock stays unchanged", async () => {
	const profile = mkdtempSync(join(tmpdir(), "omo-mods-login-exit-"));
	const executable = join(profile, "browser");
	writeFileSync(executable, `#!/usr/bin/env node
const { createServer } = require("node:net");
const { symlinkSync } = require("node:fs");
const { join } = require("node:path");
const profile = process.argv.find(arg => arg.startsWith("--user-data-dir=")).split("=").slice(1).join("=");
const server = createServer();
process.on("SIGTERM", () => server.close(() => process.exit(0)));
server.listen(0, "127.0.0.1", () => symlinkSync("fixture-" + process.pid, join(profile, "SingletonLock")));
`, { mode: 0o700 });
	const observer = watch(profile);
	let stop: () => void = () => observer.close();
	const ready = new Promise<number>((resolve, reject) => {
		const timer = setTimeout(() => { stop(); reject(new Error("fixture browser did not start")); }, 3_000);
		stop = () => { observer.close(); clearTimeout(timer); };
		observer.on("change", () => {
			const pid = openGatewayProfilePid(profile);
			if (pid !== undefined) { stop(); resolve(pid); }
		});
	});
	try {
		if (process.platform !== "darwin") {
			stop();
			await expect(openOpenGatewayLogin({ profile, browserPath: executable })).rejects.toMatchObject({ reason: "unavailable" });
			return;
		}
		await openOpenGatewayLogin({ profile, browserPath: executable });
		const pid = await ready;
		await finishOpenGatewayLogin();
		expect(openGatewayProfilePid(profile)).toBeUndefined();
		expect(readlinkSync(join(profile, "SingletonLock"))).toBe(`fixture-${pid}`);
	} finally {
		stop();
		await finishOpenGatewayLogin();
		rmSync(profile, { recursive: true, force: true });
	}
});

test("quota shows the measured balance and distinguishes a retained stale reading", () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-gateway-view-"));
	try {
		const now = Date.parse("2026-09-30T00:00:00Z");
		const store = new UsageStore(dir);
		store.mergeAccounts([{
			provider: "opengateway", account: "default", label: "OpenGateway", source: "api",
			...parseOpenGatewayBilling({ balanceText: "Current balance$29.02", team: "Personal Team" }),
			fetchedAt: now - 60_000,
			refreshError: "monitor login required",
		}], now);
		const state = buildDashboard({ store, ledgerDays: {}, steeringAvailable: true, now });
		const lines = quotaColumnLines({ view: emptyView(), quota: state, ended: false, now }, 72, 12).join("\n");
		expect(lines).toContain("$29.02");
		expect(lines).toContain("stale");
		const displayed = renderDashboard(state, 180, { fg: (_color: string, text: string) => text, bold: (text: string) => text }).join("\n");
		expect(displayed).toContain("Personal Team");
		expect(displayed).toContain("cached reading");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("only a long-running headless monitor Chrome counts as a stale profile holder", async () => {
	const { staleMonitorPid } = await import("../src/modules/usage/providers/opengateway.ts");
	const { mkdtempSync, symlinkSync, rmSync } = await import("node:fs");
	const { hostname, tmpdir } = await import("node:os");
	const { join } = await import("node:path");
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-og-stale-"));
	try {
		const profile = join(dir, "opengateway-browser");
		(await import("node:fs")).mkdirSync(profile);
		symlinkSync(`${hostname()}-${process.pid}`, join(profile, "SingletonLock"));
		const headless = "Chrome --headless --user-data-dir=" + profile;
		expect(staleMonitorPid(profile, () => `01-19:14:45 ${headless}`)).toBe(process.pid);
		expect(staleMonitorPid(profile, () => `00:30 ${headless}`)).toBeUndefined();
		expect(staleMonitorPid(profile, () => `01-19:14:45 Chrome --user-data-dir=${profile}`)).toBeUndefined();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("a negative Billing balance is read, not reported as unavailable", async () => {
	const { parseOpenGatewayBilling } = await import("../src/modules/usage/providers/opengateway.ts");
	for (const text of ["Current balance$-0.04", "Current balance -$0.04"]) {
		const reading = parseOpenGatewayBilling({ balanceText: text });
		expect(reading.credits?.balance).toBe(-0.04);
		expect(reading.tier).toBe("exhausted");
	}
	expect(parseOpenGatewayBilling({ balanceText: "Current balance$1,234.50" }).credits?.balance).toBe(1234.5);
});
