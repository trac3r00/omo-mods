import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { accountRoutingRepairState, aiPathBase, omoPackageRoot, repair, repairStatus } from "../src/modules/repair/engine.ts";
import { recipe } from "../src/modules/repair/recipes/2026.10.23-1.ts";
import { isRecord } from "../src/modules/usage/util.ts";

const roots: string[] = [];
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const reference = realpathSync(join(import.meta.dir, "../.host/senpi"));
const referenceAI = aiPathBase(reference);
if (!referenceAI) throw new Error("Prepared native AI package is required");
const ai = join(referenceAI, "node_modules/@earendil-works/pi-ai");
const sha = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");

function fixture(full = false): { root: string; engineRoot: string; stateRoot: string; recipes: readonly [typeof recipe]; consumers: () => Promise<readonly string[]> } {
	const root = mkdtempSync(join(tmpdir(), "omo-anthropic-mod-"));
	roots.push(root);
	const omo = join(root, "omo-ai"), engineRoot = join(omo, "node_modules/@code-yeongyu/senpi");
	mkdirSync(engineRoot, { recursive: true });
	writeFileSync(join(omo, "package.json"), JSON.stringify({ name: "omo-ai", version: recipe.omoVersion }));
	cpSync(join(reference, "package.json"), join(engineRoot, "package.json"));
	if (full) {
		cpSync(join(reference, "dist"), join(engineRoot, "dist"), { recursive: true });
		// Dependencies stay read-only; the patched AI package itself is a real isolated copy.
		// npm may hoist every dependency above the engine package, leaving no nested node_modules.
		const nested = join(reference, "node_modules");
		for (const name of existsSync(nested) ? readdirSync(nested) : []) {
			const source = join(reference, "node_modules", name), target = join(engineRoot, "node_modules", name);
			if (name.startsWith("@")) {
				mkdirSync(target, { recursive: true });
				for (const child of readdirSync(source)) {
					if (`${name}/${child}` !== "@earendil-works/pi-ai") symlinkSync(join(source, child), join(target, child), "dir");
				}
			} else {
				mkdirSync(dirname(target), { recursive: true });
				symlinkSync(source, target, "dir");
			}
		}
		const owner = omoPackageRoot(reference);
		if (!owner) throw new Error("The prepared reference must belong to OmO");
		// Bun may hoist dependencies beside omo-ai, above its own node_modules.
		symlinkSync(dirname(owner), join(root, "node_modules"), "dir");
		const sourceModules = join(owner, "node_modules"), targetModules = join(omo, "node_modules");
		// With npm every dependency may sit beside omo-ai (linked above) and none below it.
		for (const name of existsSync(sourceModules) ? readdirSync(sourceModules) : []) {
			const source = join(sourceModules, name), target = join(targetModules, name);
			if (name.startsWith("@")) {
				mkdirSync(target, { recursive: true });
				for (const child of readdirSync(source)) {
					if (!existsSync(join(target, child))) symlinkSync(join(source, child), join(target, child), "dir");
				}
			} else if (!existsSync(target)) symlinkSync(source, target, "dir");
		}
	}
	const copiedAI = join(engineRoot, "node_modules/@earendil-works/pi-ai");
	mkdirSync(copiedAI, { recursive: true });
	cpSync(join(ai, "package.json"), join(copiedAI, "package.json"));
	if (full) {
		cpSync(join(ai, "dist"), join(copiedAI, "dist"), { recursive: true });
		if (existsSync(join(ai, "node_modules"))) symlinkSync(join(ai, "node_modules"), join(copiedAI, "node_modules"), "dir");
	}
	for (const file of recipe.files) {
		const source = file.path.startsWith("node_modules/") ? join(ai, file.path.slice("node_modules/@earendil-works/pi-ai/".length)) : join(reference, file.path);
		const target = join(engineRoot, file.path);
		mkdirSync(dirname(target), { recursive: true });
		cpSync(source, target);
	}
	return { root, engineRoot, stateRoot: join(root, "state"), recipes: [recipe], consumers: async () => [] };
}

async function probe(f: ReturnType<typeof fixture>, scenario: string): Promise<Record<string, unknown>> {
	const homePath = scenario.startsWith("launcher-") ? join(f.root, "launcher-home") : mkdtempSync(join(f.root, "probe-"));
	mkdirSync(homePath, { recursive: true });
	const home = realpathSync(homePath);
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.NODE_OPTIONS;
	for (const key of Object.keys(env)) if (/API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|^SENPI_(RPC_HOST_|BUNDLE_)|^OMO_BUNDLE_|_CODING_AGENT_DIR$|^(SENPI|OMO)_BRAND$/i.test(key)) delete env[key];
	Object.assign(env, { HOME: home, XDG_CACHE_HOME: join(home, "cache"), SENPI_CODING_AGENT_DIR: join(home, "agent"), OMO_CODING_AGENT_DIR: join(home, "agent"), SENPI_OFFLINE: "1", PI_OFFLINE: "1", SENPI_RUNTIME: "node" });
	const child = spawn("node", [join(import.meta.dir, "fixtures/anthropic-mod-probe.mjs"), f.engineRoot, scenario], { cwd: home, env, stdio: ["ignore", "pipe", "pipe"] });
	let stdout = "", stderr = "";
	child.stdout.on("data", (data) => { stdout += data; });
	child.stderr.on("data", (data) => { stderr += data; });
	const closed = new Promise<number | null>((done, reject) => { child.once("error", reject); child.once("close", done); });
	const deadline = setTimeout(() => child.kill("SIGKILL"), 20_000);
	try {
		const exit = await closed;
		if (exit !== 0) throw new Error(`Native ${scenario} probe exited ${exit}: ${stderr}`);
		const value: unknown = JSON.parse(stdout.trim());
		if (!isRecord(value)) throw new Error("Invalid native probe result");
		return value;
	} finally {
		clearTimeout(deadline);
		if (child.exitCode === null) child.kill("SIGKILL");
	}
}

let native: ReturnType<typeof fixture>;
let stock: Record<string, unknown>;
let stockLauncher: Record<string, unknown>;
beforeAll(async () => {
	native = fixture(true);
	stock = await probe(native, "duplicate");
	stockLauncher = await probe(native, "launcher-seed");
	expect(repairStatus(native)).toMatchObject({ state: "pristine", scope: "account-management" });
	expect(await repair("apply", native)).toMatchObject({ state: "patched", changed: 7, scope: "account-management" });
}, 40_000);

test("stock native duplicate behavior is not mistaken for the mod", () => {
	expect(stock.duplicateRejected).toBe(false);
});

test("stock build-keyed snapshots cannot hide the repaired installation", async () => {
	expect(stockLauncher).toEqual({ stockSnapshotUsed: true });
	expect(await probe(native, "launcher-check")).toEqual({ repairedInstallUsed: true });
}, 25_000);

test("modded native login rejects duplicates inside the mutation and preserves metadata", async () => {
	expect(await probe(native, "duplicate")).toMatchObject({
		duplicateRejected: true, duplicatePreserved: true, concurrentCommitted: 1, concurrentRejected: 1,
		slots: ["default", "login-2"], metadata: "preserved", pinned: "default",
	});
}, 25_000);

test("the actual shared bundle also rejects duplicate Anthropic login", async () => {
	expect(await probe(native, "bundle-duplicate")).toEqual({ bundledDuplicateRejected: true });
}, 25_000);

test("actual native account command manages accounts and completes arguments without changing print mode", async () => {
	expect(await probe(native, "account")).toEqual({ picker: true, completion: true, noninteractive: true, cancellation: true });
}, 25_000);

test.each(["naming", "naming-cancel"])("native login receipt drives optional display-name flow: %s", async (scenario) => {
	expect(await probe(native, scenario)).toMatchObject({ saved: true, prompted: 1 });
}, 25_000);

test("all modular and bundled files apply exactly, are idempotent and revert byte-for-byte", async () => {
	const f = fixture();
	for (const file of recipe.files) expect(sha(join(f.engineRoot, file.path))).toBe(file.beforeSha256);
	expect((await repair("apply", f)).changed).toBe(7);
	expect(accountRoutingRepairState(repairStatus(f))).toBe("unsupported");
	for (const file of recipe.files) expect(sha(join(f.engineRoot, file.path))).toBe(file.afterSha256);
	expect((await repair("apply", f)).changed).toBe(0);
	expect((await repair("revert", f)).state).toBe("pristine");
	for (const file of recipe.files) expect(sha(join(f.engineRoot, file.path))).toBe(file.beforeSha256);
}, 25_000);

test("a mismatched OmO owner is refused without changing any native artifact", async () => {
	const f = fixture();
	writeFileSync(join(f.root, "omo-ai/package.json"), JSON.stringify({ name: "omo-ai", version: "5.1.44" }));
	expect(repairStatus(f).state).toBe("unsupported");
	await expect(repair("apply", f)).rejects.toThrow("Unsupported");
	for (const file of recipe.files) expect(sha(join(f.engineRoot, file.path))).toBe(file.beforeSha256);
});
