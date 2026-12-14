import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectFleet, compareFleet, otherHerdrReporters, type FleetRow, type HostFacts } from "../src/modules/fleet.ts";
import type { Runner } from "../src/shared/process.ts";

const facts = (host: string, over: Partial<{ engine: string; branch: string; commit: string; main: string; dirty: number; login: [string | null, string | null]; interactive: [string | null, string | null]; cli: boolean; hotfix: HostFacts["hotfixes"][number]["state"]; reporters: string[] }> = {}): HostFacts => ({
	host,
	omoMods: { version: "0.10.0", root: `/r/${host}`, branch: over.branch ?? "main", commit: over.commit ?? "abc1234", dirty: over.dirty ?? 0, mainCommit: over.main ?? "abc1234" },
	engine: { version: over.engine ?? "2026.12.12", root: "/engine" },
	omo: {
		login: { path: (over.login ?? ["/u/.local/bin/omo", "5.1.108"])[0], version: (over.login ?? ["/u/.local/bin/omo", "5.1.108"])[1] },
		interactive: { path: (over.interactive ?? over.login ?? ["/u/.local/bin/omo", "5.1.108"])[0], version: (over.interactive ?? over.login ?? ["/u/.local/bin/omo", "5.1.108"])[1] },
	},
	hotfixes: [{ id: "host-session-reclaim", state: over.hotfix ?? "applied" }],
	otherHerdrReporters: over.reporters ?? [],
	cliOnPath: over.cli ?? true,
});
const host = (f: HostFacts): FleetRow => ({ machine: f.host, kind: "host", facts: f });

test("machines that agree produce no findings", () => {
	expect(compareFleet([host(facts("a")), host(facts("b")), { machine: "omo-runner-01", kind: "runner", detail: "runner without omo-mods (expected)" }])).toEqual([]);
});

test("each kind of drift is named on the machine that has it", () => {
	const rows = [
		host(facts("mbp", { login: ["/opt/homebrew/bin/omo", "5.1.73"], interactive: ["/u/.bun/bin/omo", "5.1.108"], cli: false, branch: "feat/x", dirty: 48 })),
		host(facts("mini", { engine: "2026.12.9", commit: "old0000", reporters: ["herdr-agent-state.ts"], hotfix: "pending" })),
	];
	const issues = compareFleet(rows).map((f) => `${f.machine}: ${f.issue}`);
	expect(issues).toEqual([
		"mbp: a non-interactive login shell runs /opt/homebrew/bin/omo (5.1.73) but an interactive one runs /u/.bun/bin/omo (5.1.108)",
		"mbp: the omo-mods command is not on the login PATH",
		"mbp: OmO loads omo-mods from branch feat/x",
		"mbp: the omo-mods checkout has 48 uncommitted change(s), so it runs code no commit describes",
		"mini: OmO engine 2026.12.9 is older than 2026.12.12 elsewhere",
		"mini: omo-mods is at old0000, not origin/main abc1234",
		"mini: engine hotfix host-session-reclaim is pending",
		"mini: other Herdr reporters installed: herdr-agent-state.ts",
	]);
	expect(compareFleet([host(facts("x", { login: [null, null] }))]).map((f) => f.issue)).toEqual([
		"`omo` is not found in a non-interactive login shell (hc exec, scripts, Herdr launches)",
	]);
});

test("unreachable, missing, old and runner machines become rows instead of failing the run", async () => {
	const local = facts("mbp");
	const run: Runner = async (argv) => {
		const args = argv.slice(1);
		if (args[0] === "machine") return { code: 0, stdout: JSON.stringify({ machines: [
			{ name: "mini", state: "connected" }, { name: "imac", state: "connecting" }, { name: "omo-runner-02", state: "connected" },
			{ name: "studio", state: "connected" }, { name: "old", state: "connected" }, { name: "slow", state: "connected" },
		] }), stderr: "" };
		const machine = args[2];
		if (machine === "mini") return { code: 0, stdout: `${JSON.stringify(facts("bob-mini"))}\n`, stderr: "" };
		if (machine === "omo-runner-02" || machine === "studio") return { code: 127, stdout: "", stderr: "sh: omo-mods: command not found" };
		if (machine === "old") return { code: 2, stdout: "", stderr: "usage: omo-mods doctor [--json] [--offline] [--engine-root PATH]" };
		return { code: 143, stdout: "", stderr: "" };
	};
	const rows = await collectFleet(run, async () => local);
	expect(rows.map((row) => [row.machine, row.kind])).toEqual([
		["mbp", "host"], ["mini", "host"], ["imac", "unreachable"], ["omo-runner-02", "runner"], ["studio", "no-omo-mods"], ["old", "old-omo-mods"], ["slow", "unreachable"],
	]);
	expect(compareFleet(rows).map((f) => f.machine)).toEqual(["imac", "studio", "old", "slow"]);
});

test("only Herdr reporters that report agent state count, not every herdr-* file", () => {
	const agentDir = mkdtempSync(join(tmpdir(), "fleet-agent-"));
	try {
		mkdirSync(join(agentDir, "extensions"));
		writeFileSync(join(agentDir, "extensions", "herdr-agent-state.ts"), "// HERDR_INTEGRATION_ID=pi\n");
		writeFileSync(join(agentDir, "extensions", "herdr-theme.ts"), "export default () => {}\n");
		writeFileSync(join(agentDir, "extensions", "tps.js"), "// HERDR_INTEGRATION_ID=pi\n");
		expect(otherHerdrReporters(agentDir)).toEqual(["herdr-agent-state.ts"]);
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});
