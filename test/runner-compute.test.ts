import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runnerCommand } from "../src/modules/runner/cli.ts";
import { collectJob } from "../src/modules/runner/jobs.ts";
import { jumpToSession, openSpace, resumeOnRunner, runOnRunner } from "../src/modules/runner/launch.ts";
import type { Exec, RemoteSession } from "../src/modules/runner/remote.ts";
import { pullRepo, pushRepo } from "../src/modules/runner/sync.ts";

const desktop = { name: "cms-desktop", host: "cms-desktop", user: "runner", cores: 14, memGb: 24, computeVia: "bob-mini" };
const facts = { hostname: "desktop", cores: 14, load1: 1.5, availMb: 20480, totalMb: 24576 };
const override = process.env.OMO_RUNNER_CONFIG;
let dataDir: string;
let config: string;

beforeEach(() => {
	delete process.env.OMO_RUNNER_CONFIG;
	dataDir = mkdtempSync(join(tmpdir(), "runner-compute-"));
	config = join(dataDir, "config-omo-runner.json");
	writeFileSync(config, JSON.stringify({ runners: [{ name: "r1" }, desktop] }));
});
afterEach(() => {
	rmSync(dataDir, { recursive: true, force: true });
	if (override === undefined) delete process.env.OMO_RUNNER_CONFIG;
	else process.env.OMO_RUNNER_CONFIG = override;
});

function recorder(reply: { code: number; stdout: string; stderr?: string }) {
	const calls: string[][] = [];
	const environments: unknown[] = [];
	const exec: Exec = async (argv, options) => {
		calls.push(argv);
		environments.push(options?.env);
		return { stderr: "", ...reply };
	};
	return { calls, environments, exec };
}

async function cli(argv: string[], exec: Exec) {
	const lines: string[] = [];
	const code = await runnerCommand(argv, { dataDir, exec, out: (text) => lines.push(text) });
	return { code, text: lines.join("\n") };
}

test("setup keeps computeVia through a rewrite of the config", async () => {
	const { exec } = recorder({ code: 0, stdout: "" });
	await cli(["setup", "add", "r2", "host=r2"], exec);
	await cli(["setup", "add", "spare", "computeVia=bob-mini"], exec);
	const shown = JSON.parse((await cli(["setup", "show"], exec)).text) as { runners: { name: string; computeVia?: string }[] };
	expect(shown.runners.map((runner) => [runner.name, runner.computeVia])).toEqual([["r1", undefined], ["cms-desktop", "bob-mini"], ["r2", undefined], ["spare", "bob-mini"]]);
	expect(JSON.parse(readFileSync(config, "utf8")).runners[1]).toEqual(desktop);
});

test("AI dispatch and sync reject a compute host before any effect", async () => {
	const { calls, exec } = recorder({ code: 0, stdout: "" });
	const herdr: string[][] = [];
	const run = async (args: string[]) => {
		herdr.push(args);
		return "{}";
	};
	const session: RemoteSession = { id: "s", title: "", cwd: "/tmp/repo", last: "", lastAt: 0, file: "", live: false };
	const id = "00000000-0000-4000-8000-000000000000";
	for (const attempt of [
		() => runOnRunner({ repo: dataDir, prompt: "p", runner: desktop, exec, run }),
		() => resumeOnRunner({ repo: dataDir, sessionFile: "s.jsonl", runner: desktop, exec, run }),
		() => pushRepo(dataDir, desktop, exec),
		() => pullRepo(dataDir, desktop, join(dataDir, "staging"), exec),
		() => collectJob(dataDir, desktop, dataDir, id, exec),
		() => jumpToSession({ runner: desktop, session, localCwd: dataDir, run }),
		() => openSpace({ runner: desktop, cwd: dataDir, label: "l", remote: "true", run }),
	]) await expect(attempt()).rejects.toThrow("compute-only");
	for (const argv of [["run", dataDir, "p"], ["resume", dataDir, "s.jsonl"], ["push", dataDir], ["pull", dataDir], ["pull", dataDir, "--job", id]]) {
		const result = await cli([...argv, "--to", "cms-desktop"], exec);
		expect(result.code).toBe(1);
		expect(result.text).toContain("compute-only");
	}
	expect(calls).toEqual([]);
	expect(herdr).toEqual([]);
	expect(existsSync(join(dataDir, "runner"))).toBe(false);
	expect(existsSync(join(dataDir, "staging"))).toBe(false);
});

test("automatic placement never probes or selects a compute host", async () => {
	const { calls, exec } = recorder({ code: 255, stdout: "", stderr: "down" });
	const result = await cli(["push", dataDir], exec);
	expect(result.text).toContain("no runner reachable (r1)");
	expect(calls.map((argv) => argv[0])).toEqual(["ssh"]);
});

test("status probes a compute host through compute.mjs with the active config", async () => {
	writeFileSync(config, JSON.stringify({ runners: [desktop] }));
	const { calls, environments, exec } = recorder({ code: 0, stdout: `${JSON.stringify(facts)}\n` });
	const result = await cli(["status", "--json"], exec);
	expect(result.code).toBe(0);
	expect(JSON.parse(result.text)[0]).toMatchObject({ up: true, ...facts, sessions: [] });
	expect(calls).toHaveLength(1);
	expect(calls[0]?.[0]).toBe("node");
	expect(calls[0]?.[1]).toEndWith(join("skills", "orchestrations", "scripts", "compute.mjs"));
	expect(calls[0]?.slice(2)).toEqual(["probe"]);
	expect(environments[0]).toEqual({ OMO_RUNNER_CONFIG: config });
});

test.each([
	["exit 75", { code: 75, stdout: "" }],
	["a failed script", { code: 1, stdout: JSON.stringify(facts), stderr: "boom" }],
	["unreadable output", { code: 0, stdout: "not json" }],
	["missing capacity", { code: 0, stdout: '{"hostname":"desktop","cores":14}' }],
])("status and setup check report a compute host down on %s", async (_name, reply) => {
	writeFileSync(config, JSON.stringify({ runners: [desktop] }));
	const status = await cli(["status", "--json"], recorder(reply).exec);
	expect(status.code).toBe(1);
	expect(JSON.parse(status.text)[0].up).toBe(false);
	const check = recorder(reply);
	expect((await cli(["setup", "check"], check.exec)).code).toBe(1);
	expect(check.calls.map((argv) => argv[0])).toEqual(["node"]);
});
