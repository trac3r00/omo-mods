import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { activityPaneSpec } from "../src/modules/activity/pane.ts";
import { agentPaneCommand } from "../src/modules/dashboard/config.ts";
import daybreakModule from "../src/modules/daybreak/index.ts";
import { CONTRACT } from "../src/modules/guard/contract.ts";
import { guardNotice } from "../src/modules/guard/index.ts";
import { probeStandalone, standaloneContract, standaloneEngineVersion, standaloneVersions } from "../src/modules/guard/standalone.ts";
import { hotfixCommand } from "../src/modules/repair/hotfix.ts";
import { PROBE_SCRIPT } from "../src/modules/runner/remote.ts";
import { switcherPaneSpec } from "../src/modules/runner/index.ts";
import { collectStatus, renderStatus } from "../src/modules/status.ts";
import { commandMarker, shellLine } from "../src/shared/herdr.ts";
import { installedStandaloneOmo, omoAiRoot, omoCommand, scriptCommand } from "../src/shared/paths.ts";
import { posixTest, windows } from "./platform.ts";

const roots: string[] = [];
const execPath = process.execPath;
afterEach(() => {
	process.execPath = execPath;
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function box(): string {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "omo-standalone-")));
	roots.push(root);
	return root;
}

const ENGINE = "2026.12.22-7";
const OMO = windows ? "omo.exe" : "omo";
const names = CONTRACT.map(({ id, kind }) => (kind === "event" ? `"${id.slice(6)}"` : `.${id.slice(id.indexOf(":") + 1)}(`));
const COMPLETE = [...names, '"senpi:no-turn-retry:"', ".emitMessageEnd(", ".loadCredentialPool(", "listRotationSlots", ".mutateSlotState(", "deliverAs", ".streamSimple(",
	".getRawFallbackChains(", ".getBranch(", "effectiveServiceTier", "RpcClient", "SessionManager", "SettingsManager", "buildDynamicSystemPrompt", "matchesKey"].join("\n");

function standalone(root = box(), contents = COMPLETE) {
	mkdirSync(root, { recursive: true });
	const command = join(root, OMO);
	writeFileSync(command, `#!/bin/sh\necho "omo 5.1.184 (engine: senpi ${ENGINE}; scheme nodef)"\nexit 0\n${contents}`);
	chmodSync(command, 0o755);
	writeFileSync(join(root, "package.json"), JSON.stringify({ name: "omo", version: "5.1.184" }));
	return { root, command, version: "5.1.184" };
}

test("on a standalone OmO every pane runs its script instead of starting another OmO", () => {
	expect(scriptCommand("/x/cli.ts", "timer")).toEqual([execPath, "/x/cli.ts", "timer"]);
	const omo = standalone();
	process.execPath = omo.command;
	for (const command of [agentPaneCommand("owner"), activityPaneSpec("owner", "/agent").command, switcherPaneSpec("owner", "/agent").command]) {
		expect(command.slice(0, 3)).toEqual(["env", "BUN_BE_BUN=1", omo.command]);
		expect(commandMarker(command)).toBe(command[3]!);
		expect(shellLine(command, "linux")).toStartWith("env BUN_BE_BUN=1 ");
		expect(shellLine(command, "win32")).toStartWith("$env:BUN_BE_BUN='1'; & ");
	}
	expect(omoCommand()).toEqual({ command: omo.command, args: [] });
	expect(omoAiRoot()).toBe(process.env.OMO_AI_ROOT ?? omo.root);
});

posixTest("an omo started by a pane script is OmO again, not Bun", () => {
	const home = box();
	const seen = join(home, "seen");
	writeFileSync(join(home, "omo"), `#!/bin/sh\necho "[$BUN_BE_BUN]" > '${seen}'\n`);
	chmodSync(join(home, "omo"), 0o755);
	Bun.spawnSync([execPath, join(import.meta.dir, "../bin/omo-mods.ts"), "setup"], {
		env: { HOME: home, PATH: `${home}:/usr/bin:/bin`, OMO_CODING_AGENT_DIR: join(home, "agent"), BUN_BE_BUN: "1" },
	});
	expect(readFileSync(seen, "utf8").trim()).toBe("[]");
});

test("a started pane is recognized by its script, with or without the env prefix", () => {
	expect(commandMarker(["bun", "/x/cli.ts", "timer"])).toBe("/x/cli.ts");
	expect(commandMarker(["env", "A=1", "B=2", "omo", "/x/a=b.ts"])).toBe("/x/a=b.ts");
	expect(commandMarker(["top"])).toBe("top");
});

test("outside a session, the standalone OmO is the one PATH starts, not one that is merely installed", () => {
	const home = box();
	const bin = join(home, "bin");
	const other = join(home, "other");
	const files = standalone(join(home, ".omo", "binary-runtime", "5.1.184"));
	for (const dir of [bin, other]) {
		mkdirSync(dir);
		writeFileSync(join(dir, OMO), dir, { mode: 0o755 });
	}
	writeFileSync(join(home, ".omo", "install.json"), JSON.stringify({ method: "standalone", version: "5.1.184", binPath: join(bin, OMO) }));
	const env = (...path: string[]) => ({ OMO_HOME: join(home, ".omo"), PATH: path.join(delimiter) });
	expect(installedStandaloneOmo(env(bin, other))).toEqual({ ...files, command: join(bin, OMO) });
	expect(installedStandaloneOmo(env(other, bin))).toBeUndefined();
	expect(installedStandaloneOmo(env())).toBeUndefined();
});

test("a compiled engine that lost an integration point is reported, and an intact one is read once", async () => {
	expect((await probeStandalone(standalone())).filter(({ ok }) => !ok)).toEqual([]);
	const broken = standalone(box(), `${"x".repeat(9 * 1024 * 1024)}${COMPLETE.replace(".loadCredentialPool(", ".gone(")}`);
	const data = box();
	const failed = (await standaloneContract(broken, data)).filter(({ ok }) => !ok);
	expect(failed).toMatchObject([{ id: "seam:credential-pool-loader", feature: "steering" }]);
	const saved = readFileSync(join(data, "guard-standalone.json"), "utf8");
	expect((await standaloneContract(broken, data)).filter(({ ok }) => !ok)).toEqual(failed);
	expect(readFileSync(join(data, "guard-standalone.json"), "utf8")).toBe(saved);
	const updated = standalone(broken.root);
	expect((await standaloneContract(updated, data)).every(({ ok }) => ok)).toBe(true);
});

test("a name split across two reads of the binary is still found", async () => {
	const chunk = 8 * 1024 * 1024;
	const omo = standalone(box(), "");
	const name = '"senpi:no-turn-retry:"';
	const padding = "x".repeat(chunk - COMPLETE.indexOf(name) - 5);
	writeFileSync(omo.command, `${padding}${COMPLETE}`);
	expect(readFileSync(omo.command, "latin1").indexOf(name)).toBe(chunk - 5);
	expect((await probeStandalone(omo)).filter(({ ok }) => !ok)).toEqual([]);
});

test("a standalone OmO that cannot start has no engine version instead of failing the check", async () => {
	const command = join(box(), OMO);
	writeFileSync(command, "not a program");
	expect(await standaloneEngineVersion({ command })).toBeUndefined();
});

posixTest("a warning about a tested standalone OmO does not call the build untested", async () => {
	const failures = [{ feature: "aside" as const, ok: false, detail: "gone" }];
	expect(guardNotice(await standaloneVersions(standalone(), true), failures as never, [ENGINE])).toStartWith("omo-mods on OmO 5.1.184: switched off");
	expect(guardNotice(await standaloneVersions(standalone(), true), failures as never, [])).toContain("not yet tested");
});

test("on a standalone OmO, Daybreak wraps the providers the binary serves, not an installed package's", async () => {
	const native = (id: string) => ({ id, name: id, auth: {}, getModels: () => [], stream: () => undefined, streamSimple: () => undefined });
	await mock.module("@earendil-works/pi-ai/providers/all", () => ({ builtinProviders: () => ["anthropic", "openai", "chatgpt-subscription"].map((id) => ({ ...native(id), served: true })) }));
	const registered: { id: string; served?: boolean }[] = [];
	process.execPath = standalone().command;
	await daybreakModule({ registerProvider: (provider: { id: string }) => void registered.push(provider), on: () => undefined } as never);
	expect(registered.map(({ id, served }) => [id, served])).toEqual([["openai", true], ["chatgpt-subscription", true]]);
});

posixTest("outside a session, the version shown is the standalone OmO that PATH starts", () => {
	const home = box();
	const omo = standalone(join(home, ".omo", "binary-runtime", "5.1.184"));
	writeFileSync(join(home, ".omo", "install.json"), JSON.stringify({ method: "standalone", version: "5.1.184", binPath: omo.command }));
	const script = `import { omoVersion } from ${JSON.stringify(join(import.meta.dir, "../src/shared/paths.ts"))}; console.log(omoVersion());`;
	const child = Bun.spawnSync([execPath, "-e", script], { cwd: home, env: { HOME: home, PATH: `${omo.root}:/usr/bin:/bin` } });
	expect(child.stdout.toString().trim()).toBe("5.1.184");
});

posixTest("status describes the standalone OmO and never asks for an engine package", async () => {
	const root = box();
	writeFileSync(join(root, "package.json"), JSON.stringify({ version: "1.5.0", omoMods: { testedWith: [] } }));
	const report = await collectStatus({ root, agentDir: root, standalone: () => standalone(), engineRoot: () => { throw new Error("asked for an engine package"); } });
	expect(report.omo).toMatchObject({ version: "5.1.184", engine: ENGINE, standalone: true });
	expect(renderStatus(report).join("\n")).toContain("OmO 5.1.184  (engine senpi 2026.12.22-7)");
});

test("hotfix commands say a compiled binary cannot be changed instead of patching another install", async () => {
	const written: string[] = [];
	const out = spyOn(process.stdout, "write").mockImplementation((text) => { written.push(String(text)); return true; });
	const locate = () => { throw new Error("looked for another install"); };
	try {
		expect(await hotfixCommand(["status"], locate, undefined, standalone())).toBe(0);
		expect(await hotfixCommand(["apply"], locate, undefined, standalone())).toBe(1);
	} finally {
		out.mockRestore();
	}
	expect(written.join("")).toContain("OmO 5.1.184 is one compiled binary");
});

posixTest("repair commands leave an older install alone when `omo` starts a compiled binary", () => {
	const home = box();
	const omo = standalone(join(home, "bin"));
	const older = join(home, ".bun", "install", "global", "node_modules", "omo-ai");
	const engine = join(older, "node_modules", "@code-yeongyu", "senpi");
	mkdirSync(engine, { recursive: true });
	writeFileSync(join(older, "package.json"), JSON.stringify({ name: "omo-ai", version: "5.1.164", dependencies: { "@code-yeongyu/senpi": "2026.12.19-12" } }));
	writeFileSync(join(engine, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "2026.12.19-12" }));
	const repair = (args: string[], env: Record<string, string> = {}) => {
		const run = Bun.spawnSync([execPath, join(import.meta.dir, "../bin/omo-mods.ts"), "repair", ...args], { env: { HOME: home, PATH: `${omo.root}:/usr/bin:/bin`, ...env } });
		return { code: run.exitCode, text: `${run.stdout}${run.stderr}` };
	};
	for (const [action, code] of [["status", 0], ["apply", 1], ["recover", 1], ["revert", 1]] as const) {
		const { text, ...run } = repair([action]);
		expect({ action, ...run }).toEqual({ action, code });
		expect(text).toContain("OmO 5.1.184 is one compiled binary");
		expect(text).not.toContain(older);
	}
	for (const named of [repair(["status", "--engine-root", engine]), repair(["status"], { OMO_MODS_ENGINE_ROOT: engine })]) {
		expect(named.code).toBe(2);
		expect(named.text).toContain(`unsupported: ${engine}`);
	}
});

test("the runner list counts standalone sessions but not that binary's services, print runs or scripts", () => {
	const body = PROBE_SCRIPT.slice(PROBE_SCRIPT.indexOf("const isSession = "), PROBE_SCRIPT.indexOf("const procs = "));
	const isSession = new Function(`${body}return isSession;`)() as (args: string) => boolean;
	const omo = "/home/bop/.omo/binary-runtime/5.1.184/omo";
	const cli = "/home/bop/.bun/bin/bun /home/bop/x/senpi/dist/bundle/cli.js";
	for (const args of [omo, `${omo} --senpi-osc7577-token-fd=5`, `${omo} --session /home/bop/a.jsonl`, `${omo} explain bin/omo-mods.ts`, cli, `${cli} --session a`]) expect([args, isSession(args)]).toEqual([args, true]);
	for (const args of [`${omo} -p hello`, `${omo} --no-extensions -p hello`, `${omo} --print hi`, `${omo} --mode rpc --multi-session`, `${omo} --internal-rpc-host-supervisor --socket x`,
		`${omo} host ensure`, `${omo} /home/bop/omo-mods/bin/omo-mods.ts runner switch`, `${omo} /Users/bop/my mods/bin/omo-mods.ts timer --watch`, `${cli} --mode rpc`, `python3 -u /home/bop/.omo/binary-runtime/5.1.184/node_modules/x/prelude.py`, "vim omo"]) {
		expect([args, isSession(args)]).toEqual([args, false]);
	}
});
