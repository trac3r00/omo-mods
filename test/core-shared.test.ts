import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LaptopWatch, parsePmset, SLEEP_GAP_MS } from "../src/modules/control/laptop.ts";
import { classifyFailure, pausedErrorMessage, TURN_RETRY_SUPPRESSION_PREFIX } from "../src/modules/usage/classify.ts";
import { effectivePriority, forecastAccount, type HistoryRow } from "../src/modules/usage/forecast.ts";
import { drainOrder, planRouting, type RoutingInput } from "../src/modules/usage/policy.ts";
import type { AccountUsage } from "../src/modules/usage/types.ts";
import omoMods, { MODULES } from "../src/index.ts";
import { MODULE_LOADERS } from "../src/modules/registry.ts";
import { early, isEarly } from "../src/shared/early-start.ts";
import { health } from "../src/shared/health.ts";
import { writeModulesConfig } from "../src/shared/modules-config.ts";
import { engineEntryCandidates } from "../src/shared/engine.ts";
import { brandFromCommandLine, engineRootsFor, isSessionHost, omoAiRootFrom, omoVersion } from "../src/shared/paths.ts";
import { onBeforeAgentStart } from "../src/shared/preview.ts";
import { checkOmoUpdate, checkStandaloneUpdate, compareReleaseVersions } from "../src/shared/omo-update.ts";
import { readOmoVersionInfo, refreshOmoVersionInfo, versionCachePath } from "../src/shared/version.ts";

const roots: string[] = [];
const savedBrand = process.env.SENPI_BRAND;
afterEach(() => {
	if (savedBrand === undefined) delete process.env.SENPI_BRAND;
	else process.env.SENPI_BRAND = savedBrand;
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function omoAiFixture(senpiPackage: Record<string, unknown>): { root: string; engine: string } {
	const root = mkdtempSync(join(tmpdir(), "engine-entry-"));
	roots.push(root);
	const engine = join(root, "node_modules", "@code-yeongyu", "senpi");
	mkdirSync(engine, { recursive: true });
	writeFileSync(join(engine, "package.json"), JSON.stringify(senpiPackage));
	return { root, engine };
}

test("engine entry follows the engine package's export map before the legacy dist/index.js", () => {
	const bundled = omoAiFixture({ main: "./dist/bundle/index.js", exports: { ".": { types: "./dist/index.d.ts", import: "./dist/bundle/index.js" } } });
	expect(engineEntryCandidates(bundled.root)[0]).toBe(join(bundled.engine, "dist", "bundle", "index.js"));
	const legacy = omoAiFixture({ name: "@code-yeongyu/senpi" });
	expect(engineEntryCandidates(legacy.root)[0]).toBe(join(legacy.engine, "dist", "index.js"));
	const stringExport = omoAiFixture({ exports: "./dist/entry.js" });
	expect(engineEntryCandidates(stringExport.root)[0]).toBe(join(stringExport.engine, "dist", "entry.js"));
});

const NOW = 1_000_000_000_000, HOUR = 3_600_000;
function account(name: string, used = 10, extra: Partial<AccountUsage> = {}): AccountUsage {
	return {
		provider: "chatgpt-subscription", account: name, label: name, source: "subscription", fetchedAt: NOW,
		tier: "included", subLimits: [], models: [],
		windows: [{ id: "primary", label: "weekly", kind: "weekly", usedPercent: used, resetsAt: NOW + 48 * HOUR }],
		...extra,
	};
}
function input(accounts: readonly AccountUsage[], overrides: Partial<RoutingInput> = {}): RoutingInput {
	return {
		provider: "chatgpt-subscription", slots: accounts.map((a) => ({ provider: a.provider, lane: "stored", name: a.account })),
		accounts: new Map(accounts.map((a) => [a.account, a])), priority: [], owned: [], paidPolicy: "last-resort",
		needPercent: 3, cooledUntil: new Map(), now: NOW, softBlockMs: 600_000, staleAfterMs: 900_000, ...overrides,
	};
}

test.each([
	{ accounts: [account("low", 98), account("room", 30)], pin: "room" },
	{ accounts: [account("low", 99), account("room", 98.5)], pin: "room" },
	{ accounts: [account("paid", 100, { tier: "paid" }), account("room")], pin: "room" },
	{ accounts: [account("paid", 100, { tier: "paid" }), account("gone", 100, { tier: "exhausted" })], pin: "paid" },
])("routing chooses usable headroom and paid last resort: $pin", ({ accounts, pin }) => {
	expect(planRouting(input(accounts)).pin).toBe(pin);
});

test("routing honors explicit priority, cooldowns and unknown current pins", () => {
	const accounts = [account("a"), account("b")];
	expect(planRouting(input(accounts, { priority: ["b"] })).pin).toBe("b");
	expect(planRouting(input(accounts, { cooledUntil: new Map([["a", NOW + HOUR]]) })).pin).toBe("b");
	const unknown = accounts.map((a) => ({ ...a, tier: "unknown" as const, error: "fixture" }));
	expect(planRouting(input(unknown, { currentPin: "b" })).pin).toBe("b");
});

test("exhaustion cannot block every native account but paid-never remains enforced", () => {
	const exhausted = [account("a", 100, { tier: "exhausted" }), account("b", 100, { tier: "exhausted" })];
	expect(planRouting(input(exhausted)).actions).toEqual([]);
	const paid = exhausted.map((a) => ({ ...a, tier: "paid" as const }));
	const plan = planRouting(input(paid, { paidPolicy: "never" }));
	expect(plan.usable).toEqual([]);
	expect(plan.actions.map((a) => [a.kind, a.name])).toEqual([["block", "a"], ["block", "b"]]);
	const stale = [account("old", 100, { tier: "exhausted", fetchedAt: NOW - HOUR }), account("fresh")];
	expect(planRouting(input(stale)).actions).toEqual([]);
});

test("paid credits wait until every usable account's reading proves the included quota spent", () => {
	const credits = { kind: "codex-credits" as const, enabled: true, usable: true };
	const paid = account("paid", 100, { tier: "paid", credits });
	const unread = account("unread", 0, { tier: "unknown", windows: [], error: "fixture" });
	const waiting = planRouting(input([paid, unread]));
	expect(waiting).toMatchObject({ usable: ["unread"], pin: "unread" });
	expect(waiting.actions).toMatchObject([{ kind: "block", name: "paid", blockedUntil: NOW + 600_000 }]);
	// An old reading that showed the window spent still proves it until that window resets.
	const stalePaid = { ...paid, fetchedAt: NOW - HOUR };
	expect(planRouting(input([stalePaid, unread])).actions.map((action) => [action.kind, action.name])).toEqual([["block", "paid"]]);
	const staleWithCredits = account("old", 40, { fetchedAt: NOW - HOUR, credits });
	expect(planRouting(input([staleWithCredits, account("fresh")])).actions.map((action) => [action.kind, action.name])).toEqual([["block", "old"]]);
	expect(planRouting(input([staleWithCredits, unread])).actions).toEqual([]);
	expect(planRouting(input([paid, unread], { softBlockMs: 1_000.5 })).actions).toMatchObject([{ blockedUntil: NOW + 1_001 }]);
});

test("the native account order keeps draining a usable head and re-ranks when it is spent or the priority is explicit", () => {
	expect(drainOrder(["b", "a"], ["a", "b"], ["a", "b"], false)).toEqual(["a", "b"]);
	expect(drainOrder(["b", "a"], ["a", "b"], ["a", "b"], true)).toEqual(["b", "a"]);
	expect(drainOrder(["c", "b", "a"], ["a", "b", "c"], ["b", "c"], false)).toEqual(["c", "b", "a"]);
	expect(drainOrder(["c", "b", "a"], ["a", "b"], ["a", "b", "c"], false)).toEqual(["a", "c", "b"]);
	expect(drainOrder(["b", "a"], ["gone", "a"], ["a"], false)).toEqual(["a", "b"]);
	expect(drainOrder(["b", "a"], ["a", "b"], [], false)).toEqual(["b", "a"]);
});

test("routing clears its own block without shortening native cooldowns", () => {
	const accounts = [account("ours"), account("native", 100, { tier: "exhausted" }), account("ok")];
	const blockedUntil = NOW + HOUR;
	const plan = planRouting(input(accounts, {
		slots: accounts.map((a) => ({ provider: a.provider, lane: "stored", name: a.account, ...(a.account === "ok" ? {} : { blockedUntil: a.account === "ours" ? blockedUntil : NOW + 10 * HOUR, blockReason: "rate_limit" }) })),
		owned: [{ provider: "chatgpt-subscription", lane: "stored", name: "ours", blockedUntil, reason: "fixture", setAt: NOW - 1 }],
	}));
	expect(plan.actions.map((action) => ({ kind: action.kind, name: action.name, blockedUntil: action.blockedUntil }))).toEqual([{ kind: "clear", name: "ours", blockedUntil }]);
});

test("forecast discards prior windows and projects exhaustion from current history", () => {
	const history = (points: [number, number][]): HistoryRow[] => points.map(([hours, used]) => ({ t: NOW - hours * HOUR, p: "chatgpt-subscription", a: "a", w: [["primary", "weekly", used]] }));
	expect(forecastAccount(account("a", 40), history([[2, 30], [1, 35], [0, 40]]), NOW)).toMatchObject({ ratePerHour: 5, runsOutAt: NOW + 12 * HOUR });
	expect(forecastAccount(account("a", 5), history([[3, 90], [2.5, 95], [1, 2], [0, 5]]), NOW)?.ratePerHour).toBe(3);
	expect(forecastAccount(account("a", 40), history([[0.1, 39], [0, 40]]), NOW)).toBeUndefined();
	const soon = account("soon", 40, { windows: [{ id: "primary", label: "weekly", kind: "weekly", usedPercent: 40, resetsAt: NOW + 6 * HOUR }] });
	expect(forecastAccount({ ...soon, account: "a" }, history([[2, 30], [0, 40]]), NOW)).toMatchObject({ unusedAtReset: 30 });
	expect(effectivePriority([], [account("later"), soon, account("unknown", 0, { windows: [] })], true)).toEqual(["soon", "later", "unknown"]);
	expect(effectivePriority(["later"], [soon], true)).toEqual(["later"]);
});

test.each([
	["529 overloaded_error: Overloaded", "server"],
	["401 Unauthorized", "account"],
	["429 rate limit exceeded", "account"],
	["prompt is too long: 300000 tokens", "context"],
	["Provider stream start timed out after 90000ms", "timeout"],
] as const)("failure classification preserves native recovery for %s", (message, kind) => {
	expect(classifyFailure(message)).toBe(kind);
	expect(pausedErrorMessage(message).startsWith(TURN_RETRY_SUPPRESSION_PREFIX)).toBe(true);
});

test("laptop state transitions use supplied times and emit only once", () => {
	const watch = new LaptopWatch(1_000, 10);
	expect(watch.tick(1_001, { onBattery: true, percent: 10 })).toEqual([{ kind: "battery-low", percent: 10 }]);
	expect(watch.tick(1_002, { onBattery: true, percent: 5 })).toEqual([]);
	expect(watch.tick(1_003, { onBattery: false, percent: 5 })).toEqual([{ kind: "power-restored" }]);
	expect(watch.tick(1_004, { onBattery: false, percent: 5 })).toEqual([]);
	expect(watch.tick(1_004 + SLEEP_GAP_MS + 1, undefined)).toEqual([{ kind: "woke", sleptMs: SLEEP_GAP_MS + 1 }]);
	expect(parsePmset("Now drawing from 'Battery Power'\n9%; discharging")).toEqual({ onBattery: true, percent: 9 });
	expect(parsePmset("No batteries available")).toBeUndefined();
});

test("early and preview wrappers preserve registration and invocation contracts", async () => {
	const handler = early((value: number) => value * 2);
	expect(isEarly(handler)).toBe(true);
	expect(handler(4)).toBe(8);
	expect(isEarly(undefined)).toBe(false);
	let calls = 0;
	const registrations: unknown[] = [];
	const wrapped = onBeforeAgentStart({ on: (name: string, _fn: unknown, options: unknown) => registrations.push({ name, options }) } as never, () => { calls++; });
	await wrapped({ preview: true }, {} as never);
	expect(calls).toBe(0);
	await wrapped({}, {} as never);
	expect(calls).toBe(1);
	expect(registrations).toEqual([{ name: "before_agent_start", options: { previewSafe: true } }]);
});

test("module loader forwards handler options such as previewSafe to the host", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-core-loader-"));
	roots.push(agentDir);
	mkdirSync(join(agentDir, "omo-mods"));
	const disabled = MODULES.map(({ id }) => id).filter((id) => !["artifacts", "handoff", "gpt-context", "gemini"].includes(id));
	writeFileSync(join(agentDir, "omo-mods/modules.json"), JSON.stringify({ profile: "full", enabled: [], disabled }));
	const saved = process.env.OMO_CODING_AGENT_DIR;
	process.env.OMO_CODING_AGENT_DIR = agentDir;
	const registrations: { name: string; options: unknown }[] = [];
	try {
		await omoMods({
			on: (name: string, _handler: unknown, options?: unknown) => registrations.push({ name, options }),
			registerCommand: () => undefined,
		} as never);
	} finally {
		if (saved === undefined) delete process.env.OMO_CODING_AGENT_DIR;
		else process.env.OMO_CODING_AGENT_DIR = saved;
	}
	expect(registrations.filter(({ name }) => name === "before_agent_start")).toEqual(Array(4).fill({ name: "before_agent_start", options: { previewSafe: true } }));
});

test("startup with a broken modules.json loads the last working selection and records the problem", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-core-modules-"));
	roots.push(agentDir);
	const dataDir = join(agentDir, "omo-mods");
	mkdirSync(dataDir);
	const disabled = MODULES.map(({ id }) => id).filter((id) => id !== "gemini");
	writeModulesConfig(dataDir, { profile: "full", enabled: [], disabled });
	writeFileSync(join(dataDir, "modules.json"), "{\"profile\":\"full\",");
	const saved = process.env.OMO_CODING_AGENT_DIR;
	process.env.OMO_CODING_AGENT_DIR = agentDir;
	const registrations: string[] = [];
	health.reset();
	try {
		await omoMods({ on: (name: string) => registrations.push(name), registerCommand: () => undefined } as never);
	} finally {
		if (saved === undefined) delete process.env.OMO_CODING_AGENT_DIR;
		else process.env.OMO_CODING_AGENT_DIR = saved;
	}
	// Only gemini's before_agent_start: the full default would have registered every module's handlers.
	expect(registrations.filter((name) => name === "before_agent_start")).toHaveLength(1);
	expect(health.recentErrors().find(({ scope }) => scope === "modules.json")?.message).toContain("is not valid JSON");
	health.reset();
});

test("a module handler that meets a ctx retired by /reload finishes quietly; other errors still reach OmO", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-core-stale-"));
	roots.push(agentDir);
	mkdirSync(join(agentDir, "omo-mods"));
	const disabled = MODULES.map(({ id }) => id).filter((id) => id !== "notify");
	writeFileSync(join(agentDir, "omo-mods/modules.json"), JSON.stringify({ profile: "full", enabled: [], disabled }));
	const saved = process.env.OMO_CODING_AGENT_DIR;
	process.env.OMO_CODING_AGENT_DIR = agentDir;
	const settled: ((event: unknown, ctx: unknown) => unknown)[] = [];
	try {
		await omoMods({
			on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => { if (name === "agent_settled") settled.push(handler); },
			registerCommand: () => undefined,
			events: { on: () => () => undefined },
		} as never);
	} finally {
		if (saved === undefined) delete process.env.OMO_CODING_AGENT_DIR;
		else process.env.OMO_CODING_AGENT_DIR = saved;
	}
	expect(settled).toHaveLength(1);
	const ctxThrowing = (error: Error) => ({ cwd: agentDir, get sessionManager(): never { throw error; } });
	const stale = Object.assign(new Error("stale extension generation after reload"), { name: "StaleExtensionContextError" });
	await expect(Promise.resolve(settled[0]?.({}, ctxThrowing(stale)))).resolves.toBeUndefined();
	await expect(Promise.resolve(settled[0]?.({}, ctxThrowing(new Error("disk full"))))).rejects.toThrow("disk full");
});

test("a module that fails to register leaves the other modules and /mods working", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-core-isolate-"));
	roots.push(agentDir);
	mkdirSync(join(agentDir, "omo-mods"));
	const disabled = MODULES.map(({ id }) => id).filter((id) => !["daybreak", "handoff"].includes(id));
	writeFileSync(join(agentDir, "omo-mods/modules.json"), JSON.stringify({ profile: "full", enabled: [], disabled }));
	const saved = { agent: process.env.OMO_CODING_AGENT_DIR, root: process.env.OMO_AI_ROOT };
	process.env.OMO_CODING_AGENT_DIR = agentDir;
	process.env.OMO_AI_ROOT = join(agentDir, "no-omo-here");
	const events: string[] = [];
	const commands: string[] = [];
	try {
		await omoMods({
			on: (name: string) => events.push(name),
			registerCommand: (name: string) => commands.push(name),
			registerProvider: () => undefined,
		} as never);
	} finally {
		for (const [key, value] of [["OMO_CODING_AGENT_DIR", saved.agent], ["OMO_AI_ROOT", saved.root]] as const) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
	expect(events).toContain("before_agent_start");
	expect(commands).toContain("mods");
});

test("/mods modules list reports what each module is doing now, not only what the config asks for", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-core-runtime-"));
	roots.push(agentDir);
	mkdirSync(join(agentDir, "omo-mods"));
	const configPath = join(agentDir, "omo-mods/modules.json");
	const startOnly = ["handoff", "slop", "notify", "artifacts", "daybreak", "tx", "guard"];
	const writeConfig = (on: string[]) => writeFileSync(configPath, JSON.stringify({ profile: "full", enabled: [], disabled: MODULES.map(({ id }) => id).filter((id) => !on.includes(id)) }));
	writeConfig(startOnly);
	const saved = { agent: process.env.OMO_CODING_AGENT_DIR, disable: process.env.OMO_MODS_DISABLE };
	process.env.OMO_CODING_AGENT_DIR = agentDir;
	delete process.env.OMO_MODS_DISABLE;
	const loaders = MODULE_LOADERS as Record<string, unknown>;
	const original = Object.fromEntries(["slop", "notify", "artifacts", "daybreak", "tx", "guard"].map((id) => [id, loaders[id]]));
	const secret = "sk-proj-abcdef1234567890XYZ";
	loaders.slop = async () => { throw new Error(`cannot import ${secret}`); };
	loaders.notify = async () => ({ default: () => { throw new Error("token=hunter2hunter2 rejected"); } });
	loaders.artifacts = async () => ({ default: (pi: { on: (event: string, handler: () => void) => void }) => pi.on("session_start", () => { throw new Error("socket closed\nat Bearer abc.def.ghi"); }) });
	for (const id of ["daybreak", "tx", "guard"]) loaders[id] = async () => ({ default: () => undefined });
	const handlers: Record<string, (event: unknown, ctx: unknown) => unknown> = {};
	const startHandlers: ((event: unknown, ctx: unknown) => unknown)[] = [];
	const notices: { text: string; level: string }[] = [];
	try {
		await omoMods({
			on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => { if (name === "session_start") startHandlers.push(handler); },
			registerCommand: (name: string, command: { handler: (args: string, ctx: unknown) => unknown }) => { handlers[name] = command.handler as never; },
			registerProvider: () => undefined,
			events: { on: () => () => undefined },
		} as never);
		const ctx = { agentDir, cwd: agentDir, ui: { notify: (text: string, level: string) => notices.push({ text, level }) } };
		const list = async (): Promise<Map<string, string>> => {
			notices.length = 0;
			await handlers.mods?.("modules list", ctx);
			return new Map((notices[0]?.text ?? "").split("\n").filter((row) => row.includes(": ")).map((row) => [row.slice(0, row.indexOf(": ")), row.slice(row.indexOf(": ") + 2)]));
		};
		let rows = await list();
		expect(rows.get("slop")).toStartWith("failed at import");
		expect(rows.get("notify")).toStartWith("failed at init");
		expect(rows.get("artifacts")).toBe("on");
		expect(rows.get("handoff")).toBe("on");
		expect(rows.get("media")).toBe("off");
		for (const start of startHandlers.slice(1)) await start({}, ctx);
		rows = await list();
		expect(rows.get("artifacts")).toStartWith("failed at startup");
		expect(rows.get("handoff")).toBe("on");
		expect(rows.get("daybreak")).toBe("on");
		const shown = notices[0]?.text ?? "";
		expect(shown).not.toContain(secret);
		expect(shown).not.toContain("hunter2");
		expect(shown).not.toContain("abc.def.ghi");
		expect(shown).not.toContain("reload to apply");

		writeConfig(["handoff", "media", "slop", "notify", "artifacts", "tx", "guard"]);
		rows = await list();
		expect(rows.get("daybreak")).toBe("on, off after reload");
		expect(rows.get("media")).toBe("off, on after reload");
		expect(rows.get("handoff")).toBe("on");
		expect(rows.get("slop")).toStartWith("failed at import");
		expect(notices[0]?.text).toContain("reload to apply");
	} finally {
		for (const [id, loader] of Object.entries(original)) loaders[id] = loader;
		for (const [key, value] of [["OMO_CODING_AGENT_DIR", saved.agent], ["OMO_MODS_DISABLE", saved.disable]] as const) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
});

test.each(["nested", "hoisted"] as const)("paths resolve %s engines from the owning package", (layout) => {
	const root = mkdtempSync(join(tmpdir(), "omo-core-paths-"));
	roots.push(root);
	const omo = join(root, "node_modules/omo-ai");
	const engine = layout === "nested" ? join(omo, "node_modules/@code-yeongyu/senpi") : join(root, "node_modules/@code-yeongyu/senpi");
	mkdirSync(engine, { recursive: true });
	mkdirSync(join(omo, "bin"), { recursive: true });
	writeFileSync(join(omo, "package.json"), JSON.stringify({ name: "omo-ai" }));
	writeFileSync(join(omo, "bin/omo.js"), "");
	expect(omoAiRootFrom(join(omo, "bin/omo.js"))).toBe(realpathSync(omo));
	expect(engineRootsFor(omo)).toContain(engine);
	expect(isSessionHost(["bun", "cli", "--mode", "rpc"])).toBe(true);
	expect(isSessionHost(["bun", "cli", "--print"])).toBe(false);
});

test("brand parsing handles escaped braces and version cache reuses and expires answers", async () => {
	const brand = JSON.stringify({ name: "OmO", displayVersion: "5.1.45", note: 'a } and "' });
	expect(brandFromCommandLine(`/bun/cli SENPI_BRAND=${brand} SHELL=zsh`)).toBe(brand);
	process.env.SENPI_BRAND = brand;
	const root = mkdtempSync(join(tmpdir(), "omo-core-version-"));
	roots.push(root);
	const cachePath = join(root, "version.json");
	let calls = 0;
	const check = async () => { calls++; return { available: "5.1.46", source: "host" as const }; };
	expect(await refreshOmoVersionInfo({ cachePath, now: 1_000, check })).toMatchObject({ current: "5.1.45", available: "5.1.46" });
	await refreshOmoVersionInfo({ cachePath, now: 2_000, check });
	expect(calls).toBe(1);
	expect(readOmoVersionInfo(25 * 60 * 60_000, cachePath)).toEqual({ current: "5.1.45" });
	const failed = join(root, "failed.json");
	await refreshOmoVersionInfo({ cachePath: failed, now: 1_000, check: async () => ({ source: "none" }) });
	expect(existsSync(failed)).toBe(false);
	expect(versionCachePath("5.1.45")).not.toBe(versionCachePath("5.1.46"));
});

test("a standalone OmO reports its own version, even when an older install was remembered before /reload", () => {
	const root = mkdtempSync(join(tmpdir(), "omo-standalone-"));
	roots.push(root);
	const binary = join(root, "omo");
	writeFileSync(binary, "");
	writeFileSync(join(root, "package.json"), JSON.stringify({ name: "omo", version: "5.1.184" }));
	const remembered = Symbol.for("omo-mods.runningOmoVersion");
	const holder = globalThis as unknown as Record<symbol, string | undefined>;
	const previous = holder[remembered];
	const execPath = process.execPath;
	delete process.env.SENPI_BRAND;
	try {
		holder[remembered] = "5.1.164";
		expect(omoVersion()).toBe("5.1.164");
		process.execPath = binary;
		expect(omoVersion()).toBe("5.1.184");
		writeFileSync(join(root, "package.json"), JSON.stringify({ name: "another-app", version: "9.9.9" }));
		expect(omoVersion()).toBe("5.1.164");
	} finally {
		process.execPath = execPath;
		holder[remembered] = previous;
	}
});

test("a standalone OmO learns of releases from its own updater", async () => {
	const says = (text: string) => async (): Promise<string> => text;
	expect(await checkStandaloneUpdate("5.1.184", says("omo 5.1.184 is the newest stable release\n"))).toEqual({ source: "standalone" });
	expect(await checkStandaloneUpdate("5.1.184", says("omo 5.1.190 is available (running 5.1.184). Replace this binary with:\ncurl ...\n"))).toEqual({ source: "standalone", available: "5.1.190" });
	expect(await checkStandaloneUpdate("5.1.180", says("omo 5.1.184 is the newest stable release\n"))).toEqual({ source: "standalone", available: "5.1.184" });
	expect(await checkStandaloneUpdate("5.1.184", async () => { throw new Error("offline"); })).toEqual({ source: "none" });
});

test("host update answers take precedence and prereleases never use registry fallback", async () => {
	let requests = 0;
	const fetchImpl = async () => { requests++; return Response.json({ "dist-tags": { latest: "5.1.46" } }); };
	expect(await checkOmoUpdate("5.1.45", { hostCheck: async () => ({ version: "5.1.46", packageName: "omo-ai" }), fetchImpl })).toEqual({ available: "5.1.46", source: "host" });
	expect(requests).toBe(0);
	expect(await checkOmoUpdate("5.1.45", { hostCheck: async () => ({ version: "2026.10.24-1", packageName: "@code-yeongyu/senpi" }), fetchImpl })).toEqual({ available: "5.1.46", source: "registry" });
	expect(requests).toBe(1);
	expect(await checkOmoUpdate("5.1.46-beta.1", { hostCheck: async () => undefined, fetchImpl })).toEqual({ source: "none" });
	expect(requests).toBe(1);
	expect(compareReleaseVersions("5.1.46-beta.1", "5.1.45")).toBeUndefined();
});
