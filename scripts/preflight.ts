#!/usr/bin/env bun
// Engine seam audit (not merge readiness): no install, lifecycle scripts or test suite:
//   bun scripts/preflight.ts [installed|latest|beta|<omo-ai version>|<engine root>] [--json] [--port]
// A version or tag is resolved with `npm view`, then omo-ai, its engine and pi-tui are `npm pack`ed into a
// throwaway folder and extracted. Every item of src/modules/guard/contract.ts is checked against that tree.
// Legacy --port invokes port-check.ts, which installs temporary dependencies; do not use under a no-install policy.
// Merge candidate: bun --no-install scripts/preflight.ts --candidate . --base <reviewed base> [--engine-root <prepared engine>] [--json|--plan]
// Supplied-artifact mode: never installs, repairs, relinks or overwrites the candidate. A scratch compile
// checks the supplied dist bytes. Requires Git, Bun 1.4+, Node 24+, existing compiler/dependencies.
// Child HOME is isolated except for the read-only GitHub query, which reuses the existing auth context.
// Only the exact-head GitHub check needs network/auth (gh). Commands are sequential, bounded to 20 minutes
// total by their individual deadlines, with two compiler cores and one Bun test slot. Owned scratch
// output/HOME and child process groups are removed on failure/cancellation. No migrations or deployment.
// Candidate exits: 0 all mandatory PASS; 1 real failure; 2 blocked/usage/NOT CHECKED. No waiver policy exists.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTRACT, evaluateContract, type ContractItem } from "../src/modules/guard/contract.ts";
import { engineVersions } from "../src/modules/guard/seams.ts";
import { RECIPES } from "../src/modules/repair/catalog.ts";
import { aiPathBase, locateRepairEngine, omoPackageRoot, tuiPathBase } from "../src/modules/repair/engine.ts";
import type { RepairRecipe } from "../src/modules/repair/types.ts";
import { isDevelopmentAsset } from "./build-assets.mjs";
import { newestVersion, omoDistTags } from "./omo-versions.mjs";

const ENGINE = "@code-yeongyu/senpi";
const AI_DIR = "node_modules/@earendil-works/pi-ai";
const TUI_DIR = "node_modules/@earendil-works/pi-tui";
const PORT_CHECK = join(import.meta.dir, "port-check.ts");
const REPOSITORY = resolve(import.meta.dir, "..");
const ENTRY = "scripts/preflight.ts";

export type CandidateStatus = "PASS" | "FAIL" | "BLOCKED" | "NOT APPLICABLE" | "NOT CHECKED";
export type CandidateCheck =
	| { readonly id: string; readonly source: string; readonly meaning: string; readonly kind: "command"; readonly argv: readonly string[]; readonly timeoutMs: number }
	| { readonly id: string; readonly source: string; readonly meaning: string; readonly kind: "parity" | "engine" | "ci" };
export interface CandidateMap {
	readonly base: string;
	readonly inventory: readonly string[];
	readonly sources: Readonly<Record<string, string | null>>;
	readonly inputs: string;
	readonly checks: readonly CandidateCheck[];
}
export interface CandidateRow {
	readonly id: string;
	readonly status: CandidateStatus;
	readonly evidence: string;
	readonly reason: string;
}
export interface CandidateReport {
	readonly mode: "supplied-artifact";
	readonly base: string;
	readonly candidate: string;
	readonly inputs: string;
	readonly artifact: string;
	readonly entrypoint: string;
	readonly entrypointMode: number;
	readonly map: string;
	readonly environment: string;
	readonly rows: readonly CandidateRow[];
	readonly waivers: readonly never[];
	readonly exit: number;
}

// Authoritative bytes are separate from this generated map. The sole expected-input exclusion is
// this entrypoint, because embedding its own digest would be circular. Its finalized bytes are
// observed independently at runtime and checked again after commands. Every other tracked or
// nonignored untracked file is included by bytes and executable bits, including tests, assets,
// lockfiles and generated outputs. Runtime entrypoint mode is observed separately too.
// Reconcile inventory + sources through preflight before changing these fingerprints; never auto-refresh.
export const CANDIDATE_MAP: CandidateMap = {
	base: "b45e8496c8bc30cff9a0f5a9448281dbcfc6581b",
	inventory: [
		"Remove managed provider/editor/policy/paid fallback; preserve credentials and native providers (removal plan).",
		"Preserve native account listing/pins/eligible fallback/catalog and API cache contracts (native guide acceptance).",
		"Use current native engine: omo-ai 5.1.45 / senpi 2026.10.23-1 (explicit owner decision).",
		"Keep upstream #4209 separate; exclude unrelated proxy/guard/skill changes (removal plan delivery boundary).",
		"Add this merge preflight, negative cases, current-engine CI targeting and historical-doc corrections (owner preflight request).",
		"Qualify only the native-browser thin wrapper and reviewed instruction pin for the selected 5.1.45 CI dependency; preserve its engine restrictions.",
	],
	sources: {
		"README.md": "a34cc599095657edaf6b96acea023e697b4093902cc68a98e82566b9b2d1dc19",
		"CONTRIBUTING.md": "addfec44687e9130e8422ecdcde619fe6ce995271f40786dbe2766172d017583",
		"docs/releasing.md": "678969f2731c9afb6557473ab809f1fd2261330483c8782dd12b2b559b759dc9",
		"docs/anthropic-native-provider-plan.md": "1c40596149f4b51b1e71ccadc23f61040df28bacdc388ae1b54b8976557997b5",
		"docs/anthropic-api-native.md": "06e4f2c41e65a5a503b47fbad6a3c47aa9db36abea21c3072cbf410e03883a5a",
		"CHANGELOG.md": "17a35fc6fb6fa9a49732822a29ab5bfd282e04b711375355e30877aeb2e6130d",
		"package.json": "4f131ced5823fbb3c2096df75d721cf0d983196bb63941130b9b631b1bf06e71",
		"bun.lock": "e1d36a72c428911dd835dca20233995ecb4293a5de11b33ec453ab1322bf0391",
		"tsconfig.build.json": "91e86030f3f28433bf869c3af7e2742a3f9eaf5a203d312c33dcabde2011af81",
		"scripts/compat.ts": "d1ef867bdb80d4a24662c6429848bf603baeec70990259f29f493e7f4d458384",
		"scripts/build-assets.mjs": "fe2ad80679a4bdfec4b8c9f2eb1a7e5875b2c7e6b69cd2354d57971752ff7a92",
		"src/modules/guard/contract.ts": "01c8e35553ab4bacec437892c3494c47f267f49e48170bb74e47dcd9aafbbb36",
		"src/modules/repair/catalog.ts": "5f27897e7a64c4f143340ba93929d7c1ef522fdde2dd67ffec4bd018877333d7",
		".github/workflows/ci.yml": "4bce48e5b79400506332b546770fc5e656a3a5f4705d5ecc73e29ba1d5c4cf54",
		"Rules.md": null, "rules.md": null, "AGENTS.md": null, "Agents.md": null,
		"ROADMAP.md": null, "roadmap.md": null, "manifesto.md": null, "goals.md": null,
	},
	inputs: "ab9ff928cabe2f55e0057492b4b35aac35c8205b4ff07ab6b0c56e5330d33265",
	checks: [
		{ id: "RUNTIME.NODE", kind: "command", source: "package.json: engines; CONTRIBUTING.md: Requirements", meaning: "Actual shipped-CLI interpreter is Node 24 or newer.", argv: ["node", "-e", "console.log(JSON.stringify({node:process.versions.node,platform:process.platform}));process.exit(Number(process.versions.node.split('.')[0])>=24?0:1)"], timeoutMs: 5_000 },
		{ id: "RUNTIME.BUN", kind: "command", source: "CONTRIBUTING.md: Requirements", meaning: "Actual test interpreter is Bun 1.4 or newer.", argv: ["bun", "--no-install", "-e", "const [a,b]=Bun.version.split('.').map(Number);console.log(JSON.stringify({bun:Bun.version}));process.exit(a>1||a===1&&b>=4?0:1)"], timeoutMs: 5_000 },
		{ id: "ENGINE.CONTRACT", kind: "engine", source: "src/modules/guard/contract.ts; scripts/compat.ts: main/recipeCheck advisory; owner engine decision", meaning: "Exact prepared native target, engine seams; no claim that missing repairs were applied." },
		{ id: "SOURCE.TYPES", kind: "command", source: "CONTRIBUTING.md: Making a change; package.json: typecheck", meaning: "Compiler accepts source, tests and gate.", argv: ["node_modules/.bin/tsc", "--noEmit", "-p", "tsconfig.json"], timeoutMs: 120_000 },
		{ id: "ARTIFACT.PARITY", kind: "parity", source: "CONTRIBUTING.md: committed dist; tsconfig.build.json; scripts/build-assets.mjs", meaning: "Supplied dist matches scratch compiler emission and copied non-TypeScript assets." },
		{ id: "NATIVE.CONTRACTS", kind: "command", source: "docs/anthropic-api-native.md: Acceptance checks; docs/anthropic-native-provider-plan.md: Included behavior", meaning: "Native accounts/pin/fallback/catalog/cache, generic bundle and Setup behavior survive.", argv: ["bun", "--no-install", "test", "--max-concurrency", "1", "test/anthropic-api-accounts.test.ts", "test/anthropic-api-cache.test.ts", "test/anthropic-native-support.test.ts", "test/console-bundle.test.ts", "test/console-section.test.ts", "test/views.test.ts"], timeoutMs: 90_000 },
		{ id: "SOURCE.TESTS", kind: "command", source: "docs/anthropic-native-provider-plan.md: full Bun suite; package.json: check:linked; test/pool.integration.test.ts:137", meaning: "Applicable repository regressions pass; the existing unrepaired-engine Codex manual-pin case is not applicable while that repair feature is off.", argv: ["bun", "--no-install", "test", "--max-concurrency", "1"], timeoutMs: 300_000 },
		{ id: "SOURCE.SKILLS", kind: "ci", source: "package.json: check:linked; .github/workflows/ci.yml: Typecheck/build/tests/skills", meaning: "The full skill suite passes in its declared CI environment: macOS, Node 24 and OmO 5.1.45. Exact clean head/base and frozen workflow/command fingerprints bind this evidence; missing or skipped CI is blocked." },
		{ id: "ARTIFACT.CLI", kind: "command", source: "docs/anthropic-native-provider-plan.md: shipped CLI; package.json: bin", meaning: "Actual supplied Node CLI entry point handles --help without startup mutation.", argv: ["node", "dist/bin/omo-mods.js", "--help"], timeoutMs: 10_000 },
		{ id: "CANDIDATE.CI", kind: "ci", source: ".github/workflows/ci.yml; owner merge request", meaning: "CI check succeeds for this exact clean commit, not a prior PR head." },
	],
};

export function fingerprint(bytes: string | Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}

function fileFingerprint(path: string): string | null {
	return existsSync(path) ? fingerprint(readFileSync(path)) : null;
}

function fileIdentity(path: string): { sha256: string; executable: number } | null {
	const sha256 = fileFingerprint(path);
	return sha256 === null ? null : { sha256, executable: statSync(path).mode & 0o111 };
}

function git(root: string, args: readonly string[]): string {
	const result = spawnSync("git", ["--no-pager", "-C", root, ...args], {
		encoding: "utf8", timeout: 10_000, env: { ...process.env, GIT_MASTER: "1" },
	});
	if (result.error || result.status !== 0) throw new Error(`git ${args[0]} unavailable: ${result.error?.message ?? result.stderr}`);
	return result.stdout.trimEnd();
}

export function candidateFingerprint(root: string): string {
	const paths = git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
		.split("\0").filter((path) => path && path !== ENTRY).sort();
	return fingerprint(JSON.stringify(paths.map((path) => [path, fileIdentity(join(root, path))])));
}

/** The reviewed CI workflow runs the complete check:linked chain without suppression. */
export function ciCandidateStatus(value: unknown, head: string, base: string, dirty: boolean): CandidateStatus {
	if (typeof value !== "object" || value === null || !("headRefOid" in value) || !("baseRefOid" in value)
		|| !("state" in value) || !("statusCheckRollup" in value) || !Array.isArray(value.statusCheckRollup)) return "BLOCKED";
	if (dirty || value.headRefOid !== head || value.baseRefOid !== base) return "BLOCKED";
	const checks = value.statusCheckRollup.filter((item: unknown): item is {
		name: string; workflowName: string; detailsUrl: string; status?: unknown; conclusion?: unknown;
	} => typeof item === "object" && item !== null && "name" in item && item.name === "check"
		&& "workflowName" in item && item.workflowName === "CI" && "detailsUrl" in item
		&& typeof item.detailsUrl === "string" && item.detailsUrl.startsWith("https://github.com/trac3r00/omo-mods/actions/runs/"));
	if (value.state !== "OPEN" || checks.some((item) => item.conclusion === "FAILURE")) return "FAIL";
	return checks.length && checks.every((item) => item.status === "COMPLETED" && item.conclusion === "SUCCESS") ? "PASS" : "BLOCKED";
}

export async function candidateCommand(
	root: string, argv: readonly string[], timeoutMs: number, signal?: AbortSignal, environment: Readonly<NodeJS.ProcessEnv> = {},
): Promise<{ status: CandidateStatus; output: string }> {
	const executable = argv[0];
	if (!executable) return { status: "BLOCKED", output: "missing executable" };
	if (signal?.aborted) return { status: "BLOCKED", output: "cancelled before command" };
	const home = mkdtempSync(join(tmpdir(), "omo-candidate-command-"));
	return new Promise((done) => {
		const child = spawn(executable, argv.slice(1), {
			cwd: root, detached: true, stdio: ["ignore", "pipe", "pipe"],
			env: { ...process.env, ...environment, HOME: environment.HOME ?? home, TMPDIR: home, OMO_CODING_AGENT_DIR: join(home, "agent"), GIT_MASTER: "1", GOMAXPROCS: "2", FORCE_COLOR: "0" },
		});
		let output = "", timedOut = false, cancelled = false, launchError: Error | undefined;
		let escalation: ReturnType<typeof setTimeout> | undefined;
		const kill = (kind: NodeJS.Signals): void => {
			if (child.pid === undefined) return;
			try { process.kill(-child.pid, kind); }
			catch (error) {
				if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) {
					launchError = error instanceof Error ? error : new Error(String(error));
				}
			}
		};
		const stop = (): void => { kill("SIGTERM"); escalation ??= setTimeout(() => kill("SIGKILL"), 250); };
		const abort = (): void => { cancelled = true; stop(); };
		signal?.addEventListener("abort", abort, { once: true });
		const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
		const collect = (data: Buffer): void => { output = (output + data.toString()).slice(-65_536); };
		child.stdout.on("data", collect);
		child.stderr.on("data", collect);
		child.on("error", (error) => { launchError = error; });
		child.on("exit", () => {
			// Bounded checks own no services. Do not wait for inherited stdio to close:
			// a leader can exit while a signal-ignoring descendant still holds those pipes.
			kill("SIGKILL");
			if (escalation) { clearTimeout(escalation); escalation = undefined; }
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			if (escalation) clearTimeout(escalation);
			signal?.removeEventListener("abort", abort);
			rmSync(home, { recursive: true, force: true });
			if (launchError || timedOut || cancelled) done({ status: "BLOCKED", output: launchError?.message ?? (timedOut ? "deadline exceeded" : "cancelled") });
			else done({ status: code === 0 ? "PASS" : "FAIL", output: `exit ${code}\n${output}` });
		});
	});
}

function filesUnder(root: string): string[] {
	return existsSync(root) ? readdirSync(root, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort() : [];
}

function artifactFingerprint(root: string): string {
	return fingerprint(JSON.stringify(filesUnder(join(root, "dist")).map((path) => [relative(root, path), fileIdentity(path)])));
}

function environmentFingerprint(root: string, engine: string): string {
	const paths = [
		join(engine, "package.json"),
		...filesUnder(join(engine, "dist", "core")),
		...filesUnder(join(root, ".host", "deps", "@earendil-works", "pi-ai", "dist")),
		join(root, ".host", "deps", "@earendil-works", "pi-ai", "package.json"),
		join(root, ".host", "deps", "@earendil-works", "pi-tui", "package.json"),
	];
	return fingerprint(JSON.stringify(paths.map((path) => [path, fileIdentity(path)])));
}

async function artifactParity(root: string, scratch: string, signal?: AbortSignal): Promise<{ status: CandidateStatus; output: string }> {
	const emitted = join(scratch, "emitted");
	const result = await candidateCommand(root, [
		join(REPOSITORY, "node_modules", ".bin", "tsc"), "-p", join(root, "tsconfig.build.json"), "--outDir", emitted,
	], 120_000, signal);
	if (result.status !== "PASS") return result;
	const outputs = filesUnder(emitted);
	if (!outputs.length) return { status: "BLOCKED", output: "compiler emitted no artifacts" };
	const expected = new Set(outputs.map((path) => relative(emitted, path)));
	const mismatches = outputs.filter((path) => fileFingerprint(path) !== fileFingerprint(join(root, "dist", relative(emitted, path))));
	for (const source of filesUnder(join(root, "src")).filter((path) => !path.endsWith(".ts") && !isDevelopmentAsset(relative(root, path)))) {
		expected.add(relative(root, source));
		if (fileFingerprint(source) !== fileFingerprint(join(root, "dist", relative(root, source)))) mismatches.push(source);
	}
	for (const artifact of filesUnder(join(root, "dist"))) {
		if (!expected.has(relative(join(root, "dist"), artifact))) mismatches.push(artifact);
	}
	return { status: mismatches.length ? "FAIL" : "PASS", output: mismatches.length ? `supplied artifact differs: ${mismatches.map((path) => relative(root, path)).join(", ")}` : `${outputs.length} emitted files and non-TS assets match supplied bytes` };
}

export async function inspectCandidate(
	root: string, base: string, engineRoot: string, map: CandidateMap = CANDIDATE_MAP,
	options: { readonly plan?: boolean; readonly signal?: AbortSignal } = {},
): Promise<CandidateReport> {
	root = resolve(root);
	const rows: CandidateRow[] = [];
	const add = (id: string, status: CandidateStatus, reason: string, evidence = ""): void => { rows.push({ id, status, reason, evidence }); };
	const entrypoint = fileFingerprint(join(REPOSITORY, ENTRY)) ?? "";
	const entrypointMode = statSync(join(REPOSITORY, ENTRY)).mode & 0o111;
	const mapDigest = fingerprint(JSON.stringify(map));
	const artifact = artifactFingerprint(root);
	const environment = environmentFingerprint(root, engineRoot);
	const omoRoot = existsSync(join(engineRoot, "package.json")) ? omoPackageRoot(realpathSync(engineRoot)) : undefined;
	let inputs = "";
	try { inputs = candidateFingerprint(root); }
	catch (error) { add("MAP.INPUTS", "BLOCKED", error instanceof Error ? error.message : String(error)); }
	const stale = Object.entries(map.sources).filter(([path, expected]) => fileFingerprint(join(root, path)) !== expected).map(([path]) => path);
	add("MAP.SOURCES", stale.length ? "BLOCKED" : "PASS", stale.length ? `stale or missing authoritative sources: ${stale.join(", ")}` : "source fingerprints match; absent sources recorded, README mission and scoped plan supply intent");
	add("MAP.SCOPE", base === map.base && map.inventory.length > 0 && inputs === map.inputs ? "PASS" : "BLOCKED",
		base !== map.base ? "release base does not match reviewed scope" : !map.inventory.length ? "scope decisions/inventory missing" : inputs !== map.inputs ? "implementation inputs changed; reconcile behavior inventory before refreshing map" : map.inventory.join("\n"), inputs);
	if (!map.checks.length) add("MAP.COVERAGE", "BLOCKED", "no mapped checks");
	const mapped = rows.every((row) => row.status === "PASS");
	const scratch = mkdtempSync(join(tmpdir(), "omo-candidate-preflight-"));
	try {
		for (const check of map.checks) {
			if (options.plan) { add(check.id, "NOT CHECKED", check.meaning, check.source); continue; }
			if (!mapped || options.signal?.aborted) { add(check.id, "BLOCKED", "unreconciled map or cancelled run", check.source); continue; }
			try {
				switch (check.kind) {
					case "command": {
						const result = await candidateCommand(root, check.argv, check.timeoutMs, options.signal, omoRoot ? { OMO_AI_ROOT: omoRoot } : {});
						add(check.id, result.status, result.output.slice(-8_000), JSON.stringify(check.argv));
						break;
					}
					case "parity": {
						const result = await artifactParity(root, scratch, options.signal);
						add(check.id, result.status, result.output, check.source);
						break;
					}
					case "engine": {
						if (!existsSync(join(root, ".host", "senpi")) || realpathSync(engineRoot) !== realpathSync(join(root, ".host", "senpi"))) {
							add(check.id, "BLOCKED", "prepared .host engine differs from the selected target", engineRoot);
							break;
						}
						const report = runPreflight(engineRoot);
						const exact = report.omo === "5.1.45" && report.senpi === "2026.10.23-1";
						add(check.id, !exact ? "BLOCKED" : report.fail ? "FAIL" : "PASS", JSON.stringify(report), engineRoot);
						add("ENGINE.REPAIRS", "NOT APPLICABLE", "No release/repair is being approved. Missing recipe is advisory in compat.ts; docs/releasing.md says otherwise. No repairs are claimed or applied.", "scripts/compat.ts: recipeCheck advisory; docs/releasing.md: What guards a release");
						break;
					}
					case "ci": {
						const head = git(root, ["rev-parse", "HEAD"]);
						const dirty = git(root, ["status", "--porcelain"]);
						const result = await candidateCommand(root, ["gh", "pr", "view", "27", "-R", "trac3r00/omo-mods", "--json", "headRefOid,baseRefOid,state,statusCheckRollup"], 30_000, options.signal,
							{ HOME: homedir(), GH_CONFIG_DIR: process.env.GH_CONFIG_DIR ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "gh") });
						if (result.status !== "PASS") { add(check.id, "BLOCKED", result.output); break; }
						const remote: unknown = JSON.parse(result.output.slice(result.output.indexOf("\n") + 1));
						add(check.id, ciCandidateStatus(remote, head, map.base, Boolean(dirty)),
							JSON.stringify({ head, remote, dirty: Boolean(dirty), environment: "ci.yml: macOS / Node24 / OmO5.1.45" }), "GitHub CI for exact clean candidate; frozen compat.ts --check -> check:linked -> skill tests");
						break;
					}
					default: {
						const unreachable: never = check;
						throw new Error(`unimplemented mapped criterion: ${JSON.stringify(unreachable)}`);
					}
				}
			} catch (error) { add(check.id, "BLOCKED", error instanceof Error ? error.message : String(error), check.source); }
		}
		const unchanged = inputs === candidateFingerprint(root) && entrypoint === fileFingerprint(join(REPOSITORY, ENTRY))
			&& entrypointMode === (statSync(join(REPOSITORY, ENTRY)).mode & 0o111)
			&& artifact === artifactFingerprint(root) && environment === environmentFingerprint(root, engineRoot);
		add("CANDIDATE.STABLE", unchanged ? "PASS" : "FAIL", unchanged ? "candidate, supplied artifact, entrypoint and engine unchanged during checks" : "candidate or execution environment changed during checks", inputs);
	} finally { rmSync(scratch, { recursive: true, force: true }); }
	const exit = rows.some((row) => row.status === "FAIL") ? 1 : rows.some((row) => row.status === "BLOCKED" || row.status === "NOT CHECKED") ? 2 : 0;
	return { mode: "supplied-artifact", candidate: root, base, inputs, artifact, entrypoint, entrypointMode, map: mapDigest, environment, rows, waivers: [], exit };
}

export type Status = "PASS" | "WARN" | "FAIL";

export interface Row {
	id: string;
	kind: ContractItem["kind"];
	feature: string;
	alsoBreaks: readonly string[];
	name: string;
	status: Status;
	detail: string;
}

export interface TreeVersions {
	senpi: string;
	omo?: string;
	ai?: string;
	tui?: string;
}

export interface Report extends TreeVersions {
	source: string;
	rows: Row[];
	pass: number;
	warn: number;
	fail: number;
	ms: number;
}

export interface PortOutcome {
	status: Status;
	detail: string;
}

export interface PreflightOptions {
	source?: string;
	recipes?: readonly RepairRecipe[];
	port?: (omo: string) => PortOutcome;
}

function readManifest(path: string): { version?: string; dependencies?: Record<string, string> } {
	return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
}

/** `npm:@code-yeongyu/senpi-ai@2026.10.10` and a plain `2026.10.10` both mean 2026.10.10. */
function aliasedVersion(spec: string | undefined): string | undefined {
	if (!spec) return undefined;
	return spec.startsWith("npm:") ? spec.slice(spec.lastIndexOf("@") + 1) : spec;
}

export function treeVersions(engineDir: string): TreeVersions {
	const { senpi, omo } = engineVersions(engineDir);
	const deps = readManifest(join(engineDir, "package.json")).dependencies ?? {};
	const aiBase = aiPathBase(engineDir);
	const tuiBase = tuiPathBase(engineDir);
	const ai = (aiBase ? readManifest(join(aiBase, AI_DIR, "package.json")).version : undefined) ?? aliasedVersion(deps["@earendil-works/pi-ai"]);
	const tui = (tuiBase ? readManifest(join(tuiBase, TUI_DIR, "package.json")).version : undefined) ?? aliasedVersion(deps["@earendil-works/pi-tui"]);
	return { senpi, ...(omo ? { omo } : {}), ...(ai ? { ai } : {}), ...(tui ? { tui } : {}) };
}

export function recipeReviewed(versions: TreeVersions, recipes: readonly RepairRecipe[], scope: RepairRecipe["scope"] = "account-routing"): boolean {
	return recipes.some((recipe) =>
		recipe.scope === scope && recipe.engineVersion === versions.senpi && recipe.omoVersion === versions.omo && recipe.aiVersion === versions.ai
		&& (recipe.tuiVersion === undefined || recipe.tuiVersion === versions.tui));
}

function rowOf(item: ContractItem, status: Status, detail: string): Row {
	return { id: item.id, kind: item.kind, feature: item.feature, alsoBreaks: item.alsoBreaks ?? [], name: item.name, status, detail };
}

export function runPreflight(engineDir: string, options: PreflightOptions = {}): Report {
	const started = performance.now();
	engineDir = realpathSync(engineDir);
	const versions = treeVersions(engineDir);
	const rows = evaluateContract(engineDir).map((result) => rowOf(result, result.ok ? "PASS" : "FAIL", result.detail));
	for (const item of CONTRACT.filter((candidate) => candidate.kind === "recipe")) {
		const build = `omo-ai ${versions.omo ?? "?"} / engine ${versions.senpi} / pi-ai ${versions.ai ?? "?"}`;
		const recipes = options.recipes ?? RECIPES;
		if (recipeReviewed(versions, recipes)) {
			rows.push(rowOf(item, "PASS", `reviewed recipe for ${build}`));
			continue;
		}
		const coverage = recipeReviewed(versions, recipes, "account-management")
			? `reviewed account-management recipe for ${build}; no reviewed account-routing repair`
			: `no reviewed recipe for ${build}`;
		if (!options.port || !versions.omo) {
			rows.push(rowOf(item, "WARN", `${coverage}${versions.omo ? " (--port dry-runs the routing port)" : ""}`));
		} else {
			const outcome = options.port(versions.omo);
			rows.push(rowOf(item, outcome.status, `${coverage}; ${outcome.detail}`));
		}
	}
	const count = (status: Status): number => rows.filter((row) => row.status === status).length;
	return { source: options.source ?? engineDir, ...versions, rows, pass: count("PASS"), warn: count("WARN"), fail: count("FAIL"), ms: Math.round(performance.now() - started) };
}

const RANK: Record<Status, number> = { PASS: 0, WARN: 1, FAIL: 2 };

function worst(rows: readonly Row[]): Status {
	return rows.reduce<Status>((status, row) => (RANK[row.status] > RANK[status] ? row.status : status), "PASS");
}

export function formatReport(report: Report): string {
	const groups = new Map<string, Row[]>();
	for (const row of report.rows) groups.set(row.feature, [...(groups.get(row.feature) ?? []), row]);
	const ordered = [...groups].sort(([a, x], [b, y]) => RANK[worst(y)] - RANK[worst(x)] || a.localeCompare(b));
	const width = ordered.reduce((max, [feature]) => Math.max(max, feature.length), 0);
	const lines = [`OmO ${report.omo ?? "?"} · engine ${report.senpi} · pi-ai ${report.ai ?? "?"} · pi-tui ${report.tui ?? "?"}  (${report.source})`, ""];
	for (const [feature, rows] of ordered) {
		lines.push(`${worst(rows)}  ${feature.padEnd(width)}  ${rows.filter((row) => row.status === "PASS").length}/${rows.length}`);
		for (const row of rows.filter((candidate) => candidate.status !== "PASS")) {
			lines.push(`    ${row.status} ${row.id}: ${row.name} - ${row.detail}${row.alsoBreaks.length ? ` (also breaks: ${row.alsoBreaks.join(", ")})` : ""}`);
		}
	}
	lines.push("", `${report.pass} pass · ${report.warn} warn · ${report.fail} fail · ${(report.ms / 1000).toFixed(2)}s`);
	return lines.join("\n");
}

function npm(args: string[], cwd: string): { ok: boolean; out: string; err: string } {
	// `npm run` re-exports ~/.npmrc's allow-scripts as npm_config_allow_scripts; npm 11 rejects it as a CLI flag.
	const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "npm_config_allow_scripts"));
	const result = spawnSync("npm", args, { cwd, encoding: "utf8", timeout: 120_000, env: { ...env, FORCE_COLOR: "0" } });
	return { ok: result.status === 0, out: result.stdout ?? "", err: result.stderr ?? "" };
}

/** `npm pack` into `tmp` and extract without running anything: no install, no lifecycle scripts. */
function unpack(spec: string, dest: string, tmp: string): void {
	const packed = npm(["pack", spec, "--pack-destination", tmp, "--json", "--ignore-scripts"], tmp);
	if (!packed.ok) throw new Error(`npm pack ${spec} failed:\n${packed.err.slice(-800)}`);
	const file = (JSON.parse(packed.out) as { filename: string }[])[0]?.filename;
	if (!file) throw new Error(`npm pack ${spec} produced no tarball`);
	mkdirSync(dest, { recursive: true });
	const extract = spawnSync("tar", ["-xzf", join(tmp, file), "-C", dest, "--strip-components=1"], { encoding: "utf8", timeout: 30_000 });
	if (extract.status !== 0) throw new Error(`could not extract ${file}: ${extract.stderr}`);
}

async function resolveOmoVersion(target: string, tmp: string): Promise<{ version: string; engine: string }> {
	const wanted = target === "latest" ? newestVersion((await omoDistTags()).distTags) : target;
	if (!wanted) throw new Error("omo-ai has no dist-tags");
	const view = npm(["view", `omo-ai@${wanted}`, "version", "dependencies", "--json"], tmp);
	if (!view.ok) throw new Error(`npm view omo-ai@${wanted} failed:\n${view.err.slice(-800)}`);
	const parsed = JSON.parse(view.out) as { version?: string; dependencies?: Record<string, string> } | { version?: string; dependencies?: Record<string, string> }[];
	const info = Array.isArray(parsed) ? parsed.at(-1) : parsed;
	const engine = info?.dependencies?.[ENGINE];
	if (!info?.version || !engine) throw new Error(`omo-ai@${wanted} does not depend on ${ENGINE}`);
	return { version: info.version, engine };
}

interface Resolved {
	engineDir: string;
	source: string;
	cleanup: () => void;
}

async function resolveTarget(target: string, say: (message: string) => void): Promise<Resolved> {
	if (target === "installed") return { engineDir: locateRepairEngine(), source: "installed", cleanup: () => undefined };
	const asPath = resolve(target);
	if (existsSync(asPath) && statSync(asPath).isDirectory()) {
		if (!existsSync(join(asPath, "package.json"))) throw new Error(`${asPath} is not an engine root (no package.json)`);
		return { engineDir: asPath, source: asPath, cleanup: () => undefined };
	}
	const tmp = mkdtempSync(join(tmpdir(), "omo-preflight-"));
	const cleanup = (): void => rmSync(tmp, { recursive: true, force: true });
	try {
		const { version, engine } = await resolveOmoVersion(target, tmp);
		say(`fetching omo-ai@${version} (engine ${engine}) without installing…\n`);
		const modules = join(tmp, "tree", "node_modules");
		const engineDir = join(modules, ENGINE);
		unpack(`omo-ai@${version}`, join(modules, "omo-ai"), tmp);
		unpack(`${ENGINE}@${engine}`, engineDir, tmp);
		const tuiSpec = readManifest(join(engineDir, "package.json")).dependencies?.["@earendil-works/pi-tui"];
		if (tuiSpec) unpack(tuiSpec.startsWith("npm:") ? tuiSpec.slice(4) : `@earendil-works/pi-tui@${tuiSpec}`, join(modules, "@earendil-works", "pi-tui"), tmp);
		return { engineDir, source: `omo-ai@${version}`, cleanup };
	} catch (error) {
		cleanup();
		throw error;
	}
}

/** Runs port-check as a subprocess: 0 is a clean mechanical port, 4 needs a manual rebase. */
function portOutcome(omo: string): PortOutcome {
	const result = spawnSync(process.execPath, [PORT_CHECK, omo], { encoding: "utf8", timeout: 600_000 });
	const firstLine = (result.stdout || result.stderr).trim().split("\n")[0] ?? "";
	if (result.status === 0) return { status: "PASS", detail: firstLine || "clean port" };
	if (result.status === 4) return { status: "FAIL", detail: `port needs manual rebase (${(result.stdout.trim().split("\n")[1] ?? firstLine).replace(/^- /, "")})` };
	return { status: "WARN", detail: `port check did not run: ${firstLine || `exit ${result.status}`}` };
}

export function candidateArguments(argv: readonly string[]): {
	candidate: string; base: string; engineRoot: string; json: boolean; plan: boolean;
} | undefined {
	if (!argv.some((arg) => ["--candidate", "--base", "--engine-root", "--plan"].includes(arg))) return undefined;
	const values = new Map<string, string>();
	for (let index = 0; index < argv.length; index++) {
		const arg = argv[index];
		if (arg === undefined || !["--candidate", "--base", "--engine-root", "--json", "--plan"].includes(arg)) throw new Error(`unknown candidate argument: ${arg}`);
		if (values.has(arg)) throw new Error(`duplicate argument: ${arg}`);
		if (arg === "--json" || arg === "--plan") values.set(arg, "");
		else {
			const value = argv[++index];
			if (!value || value.startsWith("--")) throw new Error(`missing value for ${arg}`);
			values.set(arg, value);
		}
	}
	const candidate = values.get("--candidate"), base = values.get("--base");
	if (!candidate || !base || !/^[a-f0-9]{40}$/.test(base)) throw new Error("candidate mode requires --candidate <directory> and --base <40-character SHA>");
	return { candidate: resolve(candidate), base, engineRoot: resolve(values.get("--engine-root") ?? join(candidate, ".host", "senpi")), json: values.has("--json"), plan: values.has("--plan") };
}

export async function main(argv: string[]): Promise<number> {
	if (argv.length === 1 && argv[0] === "--help") {
		process.stdout.write("Engine audit: bun scripts/preflight.ts [installed|<engine root>] [--json] [--port]\n"
			+ "Merge candidate (supplied artifacts): bun --no-install scripts/preflight.ts --candidate <directory> --base <SHA> [--engine-root <prepared engine>] [--json|--plan]\n"
			+ "Candidate checks never install, repair or overwrite supplied bytes. Git/Bun 1.4+/Node 24+/existing compiler are required; only gh CI checks need network. Scratch compile/tests, isolated child HOME and process groups are cleaned. Maximum candidate command budget: 20 minutes. Exits: 0 passed declared checks, 1 failure, 2 blocked/usage/NOT CHECKED. No waiver or approval bypass.\n");
		return 0;
	}
	const candidate = candidateArguments(argv);
	if (candidate) {
		const controller = new AbortController();
		const abort = (): void => controller.abort();
		process.once("SIGINT", abort);
		process.once("SIGTERM", abort);
		try {
			const report = await inspectCandidate(candidate.candidate, candidate.base, candidate.engineRoot, CANDIDATE_MAP, { plan: candidate.plan, signal: controller.signal });
			process.stdout.write(candidate.json ? `${JSON.stringify(report)}\n`
				: `${report.rows.map((row) => `${row.id} ${row.status} ${row.evidence}\n  ${row.reason}`).join("\n")}\nWaivers: none\n${report.exit === 0 ? "Passed the declared checks" : "Not ready"}; candidate ${report.inputs}; map ${report.map}; gate ${report.entrypoint}\n`);
			return report.exit;
		} finally {
			process.removeListener("SIGINT", abort);
			process.removeListener("SIGTERM", abort);
		}
	}
	if (argv.some((arg) => arg.startsWith("--") && arg !== "--json" && arg !== "--port")
		|| argv.filter((arg) => !arg.startsWith("--")).length > 1) throw new Error("unknown or ambiguous engine-audit arguments");
	const started = performance.now();
	const flags = new Set(argv.filter((arg) => arg.startsWith("--")));
	const json = flags.has("--json");
	const target = argv.find((arg) => !arg.startsWith("--")) ?? "installed";
	const resolved = await resolveTarget(target, (message) => {
		if (!json) process.stderr.write(message);
	});
	try {
		const report = runPreflight(resolved.engineDir, { source: resolved.source, ...(flags.has("--port") ? { port: portOutcome } : {}) });
		report.ms = Math.round(performance.now() - started);
		process.stdout.write(json ? `${JSON.stringify(report)}\n` : `${formatReport(report)}\n`);
		return report.fail > 0 ? 1 : 0;
	} finally {
		resolved.cleanup();
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		process.exitCode = await main(process.argv.slice(2));
	} catch (error) {
		process.stderr.write(`preflight: ${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 2;
	}
}
