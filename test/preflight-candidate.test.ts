import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createServer, type Server, type Socket } from "node:net";
import {
	candidateArguments, candidateCommand, candidateFingerprint, ciCandidateStatus, fingerprint, inspectCandidate, runPreflight,
	type CandidateCheck, type CandidateMap, type CandidateReport,
} from "../scripts/preflight.ts";

const PREFLIGHT = join(import.meta.dir, "../scripts/preflight.ts");
const COMPILER = join(import.meta.dir, "../node_modules/.bin/tsc");
const BASE = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const roots: string[] = [];
const controllers: AbortController[] = [];
const pending: Promise<unknown>[] = [];
const watchers: FSWatcher[] = [];
const servers: Server[] = [];
const sockets: Socket[] = [];

function absent(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return false;
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ESRCH") return true;
		throw error;
	}
}

function write(root: string, path: string, bytes: string): void {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(join(root, path), bytes);
}

function git(root: string, ...args: string[]): void {
	const result = spawnSync("git", ["-C", root, ...args], {
		encoding: "utf8", timeout: 10_000, env: { ...process.env, GIT_MASTER: "1" },
	});
	if (result.error) throw result.error;
	expect(result.status).toBe(0);
}

function node(): string {
	const executable = Bun.which("node");
	if (!executable) throw new Error("fixture requires the existing Node executable");
	return executable;
}

function fixture(): string {
	const root = mkdtempSync(join(tmpdir(), "omo-preflight-candidate-test-"));
	roots.push(root);
	git(root, "init", "--quiet");
	write(root, ".gitignore", ".run/\n");
	mkdirSync(join(root, ".run"));
	write(root, "README.md", "The supplied CLI must return the supported help and calculation results.\n");
	write(root, "Rules.md", "The supplied artifact must not be rebuilt during acceptance.\n");
	write(root, "src/cli.ts", "export const answer: number = 42;\n");
	write(root, "scripts/preflight.ts", "// fixture entrypoint, excluded from the candidate input domain\n");
	write(root, "dist/cli.cjs", `
const fs = require("node:fs");
fs.appendFileSync(".run/invocations", JSON.stringify(process.argv.slice(2)) + "\\n");
switch (process.argv[2]) {
	case "--help": process.stdout.write("FIXTURE_HELP_V1\\n"); break;
	case "--calculate": process.stdout.write(String(6 * 7) + "\\n"); break;
	default: process.exitCode = 64;
}
`);
	return root;
}

function smoke(): CandidateCheck {
	return {
		id: "ARTIFACT.CLI", kind: "command", source: "README.md",
		meaning: "Supplied Node entrypoint accepts --help.",
		argv: [node(), "dist/cli.cjs", "--help"], timeoutMs: 5_000,
	};
}

function mapped(root: string, checks: readonly CandidateCheck[] = [smoke()]): CandidateMap {
	return {
		base: BASE,
		inventory: ["Ship the supplied CLI help and calculation behavior."],
		sources: {
			"README.md": fingerprint(readFileSync(join(root, "README.md"))),
			"Rules.md": fingerprint(readFileSync(join(root, "Rules.md"))),
			"ROADMAP.md": null,
		},
		inputs: candidateFingerprint(root), checks,
	};
}

function inspect(root: string, map: CandidateMap, options: { readonly plan?: boolean } = {}): Promise<CandidateReport> {
	const controller = new AbortController();
	controllers.push(controller);
	const result = inspectCandidate(root, BASE, join(root, ".host/senpi"), map, { ...options, signal: controller.signal });
	pending.push(result);
	return result;
}

function statuses(report: CandidateReport): Record<string, string> {
	return Object.fromEntries(report.rows.map(({ id, status }) => [id, status]));
}

function invocations(root: string): unknown[] {
	const path = join(root, ".run/invocations");
	return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
}

interface Ready {
	readonly parent: number;
	readonly child: number;
	readonly home: string;
}

function ready(root: string): Ready {
	const value: unknown = JSON.parse(readFileSync(join(root, ".run/ready.json"), "utf8"));
	if (typeof value !== "object" || value === null || !("parent" in value) || typeof value.parent !== "number"
		|| !("child" in value) || typeof value.child !== "number" || !("home" in value) || typeof value.home !== "string") {
		throw new Error("invalid fixture readiness record");
	}
	return { parent: value.parent, child: value.child, home: value.home };
}

function processFixture(root: string): void {
	write(root, "dist/process.cjs", `
const { spawn } = require("node:child_process");
// Remain alive until the owned child is reaped, so command completion proves cleanup.
process.on("SIGTERM", () => {});
const child = spawn(process.execPath, ["-e", \`
	const fs = require("node:fs");
	fs.writeFileSync(".run/ready.tmp", JSON.stringify({
		parent: process.ppid, child: process.pid, home: process.env.HOME
	}));
	fs.renameSync(".run/ready.tmp", ".run/ready.json");
	setInterval(() => {}, 60000);
\`], { stdio: "inherit" });
child.on("close", () => process.exit(0));
`);
}

afterEach(async () => {
	for (const controller of controllers.splice(0)) controller.abort();
	for (const watcher of watchers.splice(0)) watcher.close();
	await Promise.allSettled(pending.splice(0));
	try {
		for (const root of roots) {
			if (!existsSync(join(root, ".run/ready.json"))) continue;
			const record = ready(root);
			// Failure teardown owns exactly these fixture PIDs, never unrelated processes.
			for (const pid of [record.child, record.parent]) {
				if (!absent(pid)) process.kill(pid, "SIGKILL");
			}
		}
	} finally {
		for (const socket of sockets.splice(0)) socket.destroy();
		await Promise.all(servers.splice(0).map((server) => new Promise<void>((done) => {
			if (server.listening) server.close(() => done());
			else done();
		})));
		for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
	}
});

describe("supplied candidate obligations", () => {
	test("passes deterministic obligations using the actual supplied Node CLI", async () => {
		const root = fixture();
		const map = mapped(root);
		const report = await inspect(root, map);
		expect(report.exit).toBe(0);
		expect(report.mode).toBe("supplied-artifact");
		expect(statuses(report)).toEqual({
			"MAP.SOURCES": "PASS", "MAP.SCOPE": "PASS", "ARTIFACT.CLI": "PASS", "CANDIDATE.STABLE": "PASS",
		});
		expect(report.waivers).toEqual([]);
		expect(report.inputs).toBe(map.inputs);
		expect(report.map).toBe(fingerprint(JSON.stringify(map)));
		expect(report.entrypoint).toBe(fingerprint(readFileSync(PREFLIGHT)));
		expect(invocations(root)).toEqual([["--help"]]);
		const result = await candidateCommand(root, [node(), "dist/cli.cjs", "--help"], 5_000);
		expect(result.status).toBe("PASS");
		expect(result.output).toBe("exit 0\nFIXTURE_HELP_V1\n");
	});

	test("fails defective supplied behavior without rebuilding its bytes", async () => {
		const root = fixture();
		write(root, "dist/cli.cjs", `
const assert = require("node:assert/strict");
const suppliedAnswer = 41;
assert.equal(suppliedAnswer, 42);
`);
		const bytes = readFileSync(join(root, "dist/cli.cjs"));
		const report = await inspect(root, mapped(root));
		expect(report.exit).toBe(1);
		expect(statuses(report)["ARTIFACT.CLI"]).toBe("FAIL");
		expect(statuses(report)["CANDIDATE.STABLE"]).toBe("PASS");
		expect(readFileSync(join(root, "dist/cli.cjs"))).toEqual(bytes);
	});

	test("blocks an unavailable mandatory executable", async () => {
		const root = fixture();
		const check: CandidateCheck = {
			id: "SOURCE.TOOL", kind: "command", source: "Rules.md", meaning: "Required tool executes.",
			argv: [join(root, "missing-tool")], timeoutMs: 5_000,
		};
		const report = await inspect(root, mapped(root, [check]));
		expect(report.exit).toBe(2);
		expect(statuses(report)["SOURCE.TOOL"]).toBe("BLOCKED");
	});

	test.each(["README.md", "Rules.md"])("blocks a changed authoritative %s", async (path) => {
		const root = fixture();
		const map = mapped(root);
		write(root, path, "Authoritative acceptance now requires a different result.\n");
		const report = await inspect(root, map);
		expect(report.exit).toBe(2);
		expect(statuses(report)["MAP.SOURCES"]).toBe("BLOCKED");
		expect(statuses(report)["ARTIFACT.CLI"]).toBe("BLOCKED");
		expect(invocations(root)).toEqual([]);
	});

	test("blocks a missing mandatory source", async () => {
		const root = fixture();
		const map = mapped(root);
		rmSync(join(root, "README.md"));
		const report = await inspect(root, map);
		expect(report.exit).toBe(2);
		expect(statuses(report)["MAP.SOURCES"]).toBe("BLOCKED");
	});

	test.each(["inventory", "base"] as const)("blocks missing or mismatched reviewed %s", async (field) => {
		const root = fixture();
		const map = mapped(root);
		const report = await inspect(root, field === "inventory" ? { ...map, inventory: [] } : { ...map, base: "another-base" });
		expect(report.exit).toBe(2);
		expect(statuses(report)["MAP.SCOPE"]).toBe("BLOCKED");
		expect(invocations(root)).toEqual([]);
	});

	test("requires explicit inventory reconciliation even when old behavior passes", async () => {
		const root = fixture();
		const map = mapped(root);
		write(root, "src/new-behavior.ts", "export const newBehavior = 7;\n");
		const unchangedBehavior = await candidateCommand(root, [node(), "dist/cli.cjs", "--help"], 5_000);
		expect(unchangedBehavior.status).toBe("PASS");
		const stale = await inspect(root, map);
		expect(stale.exit).toBe(2);
		expect(statuses(stale)["MAP.SCOPE"]).toBe("BLOCKED");
		expect(invocations(root)).toEqual([["--help"]]);
		const reconciled: CandidateMap = {
			...map, inventory: [...map.inventory, "Include the new constant as an explicit scope decision."],
			inputs: candidateFingerprint(root),
		};
		expect((await inspect(root, reconciled)).exit).toBe(0);
		expect(invocations(root)).toEqual([["--help"], ["--help"]]);
	});

	test("reruns changed criterion meaning and command without reusing the same ID", async () => {
		const root = fixture();
		const map = mapped(root);
		const original = await inspect(root, map);
		const revised: CandidateMap = {
			...map, checks: [{
				...smoke(), id: "ARTIFACT.CLI", kind: "command", source: "README.md",
				meaning: "Supplied CLI evaluates six times seven.", argv: [node(), "dist/cli.cjs", "--calculate"], timeoutMs: 5_000,
			}],
		};
		const changed = await inspect(root, revised);
		expect(original.exit).toBe(0);
		expect(changed.exit).toBe(0);
		expect(original.inputs).toBe(changed.inputs);
		expect(changed.map).not.toBe(original.map);
		expect(invocations(root)).toEqual([["--help"], ["--calculate"]]);
		const invalid: CandidateMap = {
			...revised, checks: [{
				id: "ARTIFACT.CLI", kind: "command", source: "README.md", meaning: "A newly required unsupported journey.",
				argv: [node(), "dist/cli.cjs", "--unsupported"], timeoutMs: 5_000,
			}],
		};
		const failed = await inspect(root, invalid);
		expect(failed.exit).toBe(1);
		expect(statuses(failed)["ARTIFACT.CLI"]).toBe("FAIL");
		expect(invocations(root)).toEqual([["--help"], ["--calculate"], ["--unsupported"]]);
	});

	test("changes the map identity and reruns behavior for a meaning-only revision", async () => {
		const root = fixture();
		const map = mapped(root);
		const original = await inspect(root, map);
		const revised: CandidateMap = {
			...map, checks: [{ ...smoke(), meaning: "Help is the deterministic noninteractive acceptance journey." }],
		};
		const changed = await inspect(root, revised);
		expect([original.exit, changed.exit]).toEqual([0, 0]);
		expect(original.inputs).toBe(changed.inputs);
		expect(original.map).not.toBe(changed.map);
		expect(invocations(root)).toEqual([["--help"], ["--help"]]);
	});

	test("keeps two unchanged runs valid then blocks an authoritative edit", async () => {
		const root = fixture();
		const map = mapped(root);
		const first = await inspect(root, map);
		const second = await inspect(root, map);
		expect([first.exit, second.exit]).toEqual([0, 0]);
		expect(first.inputs).toBe(second.inputs);
		expect(first.map).toBe(second.map);
		write(root, "Rules.md", "The calculation must now use a different acceptance rule.\n");
		const third = await inspect(root, map);
		expect(third.exit).toBe(2);
		expect(statuses(third)["MAP.SOURCES"]).toBe("BLOCKED");
		expect(invocations(root)).toEqual([["--help"], ["--help"]]);
	});

	test("blocks empty checks and never treats a plan as acceptance", async () => {
		const root = fixture();
		const empty = await inspect(root, mapped(root, []));
		expect(empty.exit).toBe(2);
		expect(statuses(empty)["MAP.COVERAGE"]).toBe("BLOCKED");
		const plan = await inspect(root, mapped(root), { plan: true });
		expect(plan.exit).toBe(2);
		expect(statuses(plan)["ARTIFACT.CLI"]).toBe("NOT CHECKED");
		expect(invocations(root)).toEqual([]);
	});

	test("fails candidate mutation during an otherwise successful real check", async () => {
		const root = fixture();
		write(root, "dist/mutate.cjs", `
const fs = require("node:fs");
const assert = require("node:assert/strict");
assert.equal(6 * 7, 42);
fs.appendFileSync("src/cli.ts", "export const injected = true;\\n");
`);
		const report = await inspect(root, mapped(root, [{
			id: "ARTIFACT.MUTATION", kind: "command", source: "Rules.md", meaning: "Exercise immutable candidate checking.",
			argv: [node(), "dist/mutate.cjs"], timeoutMs: 5_000,
		}]));
		expect(report.exit).toBe(1);
		expect(statuses(report)["ARTIFACT.MUTATION"]).toBe("PASS");
		expect(statuses(report)["CANDIDATE.STABLE"]).toBe("FAIL");
	});
});

describe("candidate input identity", () => {
	test("blocks unreviewed executable-mode changes even when bytes and old behavior pass", async () => {
		const root = fixture();
		const map = mapped(root);
		const bytes = readFileSync(join(root, "src/cli.ts"));
		chmodSync(join(root, "src/cli.ts"), 0o755);
		expect(readFileSync(join(root, "src/cli.ts"))).toEqual(bytes);
		expect((await candidateCommand(root, [node(), "dist/cli.cjs", "--help"], 5_000)).status).toBe("PASS");
		const report = await inspect(root, map);
		expect(report.exit).toBe(2);
		expect(statuses(report)["MAP.SCOPE"]).toBe("BLOCKED");
	});

	test("hashes cached and nonignored untracked bytes with only the entrypoint excluded", () => {
		const root = fixture();
		git(root, "add", "README.md", "src/cli.ts");
		const initial = candidateFingerprint(root);
		write(root, ".run/ignored", "ignored output");
		write(root, "scripts/preflight.ts", "// changed excluded entrypoint\n");
		expect(candidateFingerprint(root)).toBe(initial);
		write(root, "src/cli.ts", "export const answer = 43;\n");
		const tracked = candidateFingerprint(root);
		expect(tracked).not.toBe(initial);
		write(root, "untracked.txt", "nonignored release input");
		const untracked = candidateFingerprint(root);
		expect(untracked).not.toBe(tracked);
		write(root, "dist/cli.cjs", "process.exitCode = 1;\n");
		expect(candidateFingerprint(root)).not.toBe(untracked);
	});
});

describe("owned command lifecycle", () => {
	test.each(["cancel", "timeout", "failure", "pipe-failure"] as const)("cleans leader-first descendants after %s", async (mode) => {
		const root = fixture();
		write(root, "dist/leader-first.cjs", `
const { spawn } = require("node:child_process");
const child = spawn(process.execPath, ["-e", \`
	const fs = require("node:fs");
	const net = require("node:net");
	process.on("SIGTERM", () => {});
	const socket = net.connect(Number(process.argv[1]), "127.0.0.1", () => {
		fs.writeFileSync(".run/ready.tmp", JSON.stringify({
			parent: process.ppid, child: process.pid, home: process.env.HOME
		}));
		fs.renameSync(".run/ready.tmp", ".run/ready.json");
		socket.write("READY\\\\n");
	});
	let received = "";
	socket.on("data", (data) => {
		received += data.toString();
		if (received.includes("\\\\n")) process.send("ready");
	});
\`, process.argv[2]], {
	stdio: process.argv[3] === "pipe-failure" ? ["ignore", "inherit", "inherit", "ipc"] : ["ignore", "ignore", "ignore", "ipc"]
});
child.on("message", () => { if (process.argv[3].endsWith("failure")) process.exit(17); });
setInterval(() => {}, 60000);
`);
		const controller = new AbortController();
		controllers.push(controller);
		let command: ReturnType<typeof candidateCommand> | undefined;
		let deadline: ReturnType<typeof setTimeout> | undefined;
		try {
			await new Promise<void>((done, reject) => {
				let commandFinished = false, descendantFinished = false, announced = false;
				const finish = (): void => { if (commandFinished && descendantFinished && announced) done(); };
				const server = createServer((socket) => {
					sockets.push(socket);
					let received = "";
					socket.on("data", (data) => {
						received += data.toString();
						if (!announced && received.includes("\n")) {
							announced = true;
							// The failure leader cannot exit before readiness was observed.
							if (mode.endsWith("failure")) socket.write("ACK\n");
							if (mode === "cancel") controller.abort();
							finish();
						}
					});
					// The non-cooperative descendant holds this connection until actual process exit.
					socket.once("close", () => { descendantFinished = true; finish(); });
					socket.once("error", reject);
				});
				servers.push(server);
				server.once("error", reject);
				deadline = setTimeout(() => reject(new Error("descendant exit deadline exceeded")), 12_000);
				server.listen(0, "127.0.0.1", () => {
					const address = server.address();
					if (!address || typeof address === "string") { reject(new Error("missing fixture address")); return; }
					command = candidateCommand(root, [node(), "dist/leader-first.cjs", String(address.port), mode], 5_000, controller.signal);
					pending.push(command);
					const checked = command.then((result) => {
						expect(result.status).toBe(mode.endsWith("failure") ? "FAIL" : "BLOCKED");
						commandFinished = true;
						finish();
					});
					pending.push(checked);
					void checked.catch(reject);
				});
			});
			expect(existsSync(ready(root).home)).toBe(false);
		} finally {
			if (deadline) clearTimeout(deadline);
			controller.abort();
			if (command) await command;
		}
	}, 15_000);

	test("preserves an explicit read-only authentication HOME without deleting it", async () => {
		const root = fixture();
		const result = await candidateCommand(root, [
			node(), "-e", 'require("node:assert/strict").equal(process.env.HOME, process.argv[1])', root,
		], 5_000, undefined, { HOME: root });
		expect(result.status).toBe("PASS");
		expect(existsSync(root)).toBe(true);
	});

	test("cancels on a preregistered exact readiness event and reaps both processes", async () => {
		const root = fixture();
		processFixture(root);
		const controller = new AbortController();
		controllers.push(controller);
		// Subscribe before spawning. The timer is only a failure deadline, never synchronization.
		let deadline: ReturnType<typeof setTimeout> | undefined;
		const observed = new Promise<void>((resolve, reject) => {
			const watcher = watch(join(root, ".run"), (_event, filename) => {
				if (filename !== "ready.json") return;
				watcher.close();
				controller.abort();
				resolve();
			});
			watchers.push(watcher);
			deadline = setTimeout(() => {
				controller.abort();
				watcher.close();
				reject(new Error("fixture readiness deadline exceeded"));
			}, 10_000);
		});
		const command = candidateCommand(root, [node(), "dist/process.cjs"], 12_000, controller.signal);
		pending.push(command);
		try {
			const [result] = await Promise.all([command, observed]);
			expect(result.status).toBe("BLOCKED");
			const record = ready(root);
			expect(absent(record.parent)).toBe(true);
			expect(absent(record.child)).toBe(true);
			expect(existsSync(record.home)).toBe(false);
		} finally {
			if (deadline) clearTimeout(deadline);
			controller.abort();
			await command;
		}
	}, 15_000);

	test("times out a real long-running process and reaps its descendant", async () => {
		const root = fixture();
		processFixture(root);
		const controller = new AbortController();
		controllers.push(controller);
		const command = candidateCommand(root, [node(), "dist/process.cjs"], 5_000, controller.signal);
		pending.push(command);
		try {
			const result = await command;
			expect(result.status).toBe("BLOCKED");
			const record = ready(root);
			expect(absent(record.parent)).toBe(true);
			expect(absent(record.child)).toBe(true);
			expect(existsSync(record.home)).toBe(false);
		} finally {
			controller.abort();
			await command;
		}
	}, 15_000);
});

describe("supplied artifact parity", () => {
	test("compares actual compiler output without replacing defective dist", async () => {
		expect(existsSync(COMPILER)).toBe(true);
		const root = fixture();
		rmSync(join(root, "dist/cli.cjs"));
		write(root, "package.json", '{"type":"module"}\n');
		write(root, "tsconfig.build.json", JSON.stringify({
			compilerOptions: { target: "ES2022", module: "ES2022", rootDir: "src", types: [] },
			files: ["src/cli.ts"],
		}));
		write(root, "dist/cli.js", "export const answer = 42;\n");
		const check: CandidateCheck = {
			id: "ARTIFACT.PARITY", kind: "parity", source: "Rules.md", meaning: "Supplied JS equals real compiler emission.",
		};
		const accepted = await inspect(root, mapped(root, [check]));
		expect(accepted.exit).toBe(0);
		expect(statuses(accepted)["ARTIFACT.PARITY"]).toBe("PASS");
		write(root, "dist/cli.js", "export const answer = 41;\n");
		const bytes = readFileSync(join(root, "dist/cli.js"));
		const rejected = await inspect(root, mapped(root, [check]));
		expect(rejected.exit).toBe(1);
		expect(statuses(rejected)["ARTIFACT.PARITY"]).toBe("FAIL");
		expect(readFileSync(join(root, "dist/cli.js"))).toEqual(bytes);
	}, 30_000);
});

describe("candidate CLI argument rejection", () => {
	test("parses explicit candidate options without an approval requirement", () => {
		const root = fixture();
		expect(candidateArguments(["--candidate", root, "--base", BASE])).toEqual({
			candidate: root, base: BASE, engineRoot: join(root, ".host/senpi"), json: false, plan: false,
		});
		expect(candidateArguments([
			"--candidate", root, "--base", BASE, "--engine-root", join(root, "prepared"), "--json", "--plan",
		])).toEqual({
			candidate: root, base: BASE, engineRoot: join(root, "prepared"), json: true, plan: true,
		});
		expect(candidateArguments(["installed", "--json"])).toBeUndefined();
	});

	test.each([
		{ argv: ["--candidate", ".", "--base", "not-a-sha"] },
		{ argv: ["--candidate", ".", "--base", BASE, "--candidate", "."] },
		{ argv: ["--candidate", ".", "--base", BASE, "installed"] },
		{ argv: ["--candidate", ".", "--base"] },
		{ argv: ["--candidate", ".", "--base", BASE, "--json", "--json"] },
		{ argv: ["--candidate", ".", "--base", BASE, "--map", "custom.json"] },
	])("rejects invalid or ambiguous argv %j", ({ argv }) => {
		expect(() => candidateArguments(argv)).toThrow();
	});

	test.each(["--waiver", "--unknown", "--test-only-pass"])("rejects unsupported %s without executing candidate checks", (flag) => {
		const root = fixture();
		const before = candidateFingerprint(root);
		expect(() => candidateArguments(["--candidate", root, "--base", BASE, flag])).toThrow();
		const result = Bun.spawnSync([
			process.execPath, "--no-install", PREFLIGHT, "--candidate", root, "--base", BASE, flag,
		], { cwd: root, stdout: "pipe", stderr: "pipe", timeout: 10_000 });
		expect(result.exitCode).toBe(2);
		expect(invocations(root)).toEqual([]);
		expect(candidateFingerprint(root)).toBe(before);
	});
});

test("engine audit resolves a prepared alias before discovering package ownership", () => {
	const root = fixture();
	const actual = realpathSync(join(import.meta.dir, "../.host/senpi"));
	const alias = join(root, "prepared-engine");
	symlinkSync(actual, alias, "dir");
	const canonical = runPreflight(actual);
	const linked = runPreflight(alias);
	expect({ omo: linked.omo, senpi: linked.senpi, ai: linked.ai, tui: linked.tui })
		.toEqual({ omo: canonical.omo, senpi: canonical.senpi, ai: canonical.ai, tui: canonical.tui });
	expect(linked.rows).toEqual(canonical.rows);
	expect(linked.fail).toBe(canonical.fail);
});

describe("exact-candidate CI evidence", () => {
	const check = {
		name: "check", workflowName: "CI", status: "COMPLETED", conclusion: "SUCCESS",
		detailsUrl: "https://github.com/trac3r00/omo-mods/actions/runs/123/job/456",
	};
	const evidence = { headRefOid: BASE, baseRefOid: BASE, state: "OPEN", statusCheckRollup: [check] };

	test("accepts the reviewed CI chain only for the exact clean candidate and base", () => {
		expect(ciCandidateStatus(evidence, BASE, BASE, false)).toBe("PASS");
		expect(ciCandidateStatus(evidence, BASE, BASE, true)).toBe("BLOCKED");
		expect(ciCandidateStatus(evidence, "another-head", BASE, false)).toBe("BLOCKED");
		expect(ciCandidateStatus(evidence, BASE, "another-base", false)).toBe("BLOCKED");
	});

	test.each(["SKIPPED", "CANCELLED", "NEUTRAL", undefined])("never counts %s as passed skill evidence", (conclusion) => {
		expect(ciCandidateStatus({ ...evidence, statusCheckRollup: [{ ...check, conclusion }] }, BASE, BASE, false)).toBe("BLOCKED");
	});

	test("keeps missing, untrusted, pending and failed evidence visible", () => {
		expect(ciCandidateStatus({}, BASE, BASE, false)).toBe("BLOCKED");
		expect(ciCandidateStatus({ ...evidence, statusCheckRollup: [], approved: true, exceptionOwner: "owner" }, BASE, BASE, false)).toBe("BLOCKED");
		expect(ciCandidateStatus({ ...evidence, statusCheckRollup: [{ ...check, workflowName: "unreviewed" }] }, BASE, BASE, false)).toBe("BLOCKED");
		expect(ciCandidateStatus({ ...evidence, statusCheckRollup: [{ ...check, detailsUrl: "https://other.invalid/run" }] }, BASE, BASE, false)).toBe("BLOCKED");
		expect(ciCandidateStatus({ ...evidence, statusCheckRollup: [{ ...check, status: "IN_PROGRESS" }] }, BASE, BASE, false)).toBe("BLOCKED");
		expect(ciCandidateStatus({ ...evidence, statusCheckRollup: [{ ...check, conclusion: "FAILURE" }] }, BASE, BASE, false)).toBe("FAIL");
	});
});
