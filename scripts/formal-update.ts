import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { checkModel } from "../src/modules/intelligence/formal.ts";
import { engineHome, engineName, engines, installation, tools, type Engine } from "../src/modules/intelligence/formal-tools.ts";

function version(value: unknown): string {
	if (typeof value !== "string" || !/^\d+\.\d+\.\d+$/.test(value)) throw new Error("Expected a stable x.y.z version");
	return value;
}

function installed(id: Engine, base: string, candidate?: string): string | undefined {
	const file = join(installation(id, base, candidate).dir, "package.json");
	if (!existsSync(file)) return;
	const pkg = JSON.parse(readFileSync(file, "utf8"));
	if (pkg.name !== engines[id].npm) throw new Error(`Unexpected package for ${id}`);
	return version(pkg.version);
}

async function release(id: Engine, target: string) {
	const name = engines[id].npm;
	const tag = target === "latest" ? target : version(target);
	const response = await fetch(`https://registry.npmjs.org/${name.replace("/", "%2f")}/${tag}`, {
		signal: AbortSignal.timeout(12_000),
	});
	if (!response.ok) throw new Error(`${id} registry returned ${response.status}`);
	const pkg = await response.json();
	if (pkg.name !== name || (tag !== "latest" && pkg.version !== tag)) throw new Error(`Unexpected registry metadata for ${id}`);
	const dependencies: Record<string, string> = { [name]: version(pkg.version) };
	for (const peer of ["react", "react-dom", "typescript"]) {
		const range = pkg.peerDependencies?.[peer];
		if (range) {
			if (!/^[~^]?\d+\.\d+\.\d+$/.test(range)) throw new Error(`Review new ${peer} requirement: ${range}`);
			dependencies[peer] = range;
		}
	}
	return { target: version(pkg.version), dependencies };
}

async function smoke(id: Engine, candidate: string) {
	const root = mkdtempSync(join(candidate, "probe-"));
	try {
		const ts = id === "tla-ts";
		const model = ts ? "Probe.tla.ts" : "Probe.tla";
		if (!ts) writeFileSync(join(root, "Probe.cfg"), "INIT Init\nNEXT Next\nINVARIANT Safe\n");
		for (const fault of [false, true]) {
			const source = ts ? `export let count = 0;
export function advance(): void { if (count < 2) count = count + 1; }
export function safe(): boolean { return count <= ${fault ? 1 : 2}; }
` : String.raw`---- MODULE Probe ----
VARIABLES ready, screen
Boundary == INSTANCE SuspenseContract WITH Identities <- {1}, observation <- screen
Fallback == [view |-> "fallback", identity |-> 1]
Init == ready = FALSE /\ screen = Fallback
Next == (ready' = TRUE /\ UNCHANGED screen)
        \/ (${fault ? "TRUE" : "ready"} /\ screen' = Boundary!Content(1) /\ UNCHANGED ready)
Safe == screen.view = "content" => Boundary!ShowContent(Fallback, screen, ready, 1)
====
`;
			writeFileSync(join(root, model), source);
			const result = await checkModel(model, { root, candidate });
			if (result.status !== (fault ? "violation" : "bounded")) {
				throw new Error(`${id} candidate failed ${fault ? "counterexample" : "bounded"} check: ${result.detail}`);
			}
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

export async function activate(id: Engine, base: string, target: string, prepare: (dir: string) => Promise<void>) {
	const home = engineHome(id, base);
	mkdirSync(home, { recursive: true });
	const before = installation(id, base).active;
	const dir = mkdtempSync(join(home, `${version(target)}-`));
	let published = false;
	try {
		await prepare(dir);
		if (installed(id, base, dir) !== target) throw new Error(`Wrong installed version for ${id}`);
		await smoke(id, dir);
		const lock = join(home, "activating");
		mkdirSync(lock);
		try {
			if (installation(id, base).active !== before) throw new Error(`${id} changed during update; check versions again`);
			const link = join(dir, "pending");
			symlinkSync(realpathSync(dir), link);
			renameSync(link, join(home, "current"));
			published = true;
		} finally {
			rmSync(lock, { recursive: true });
		}
	} finally {
		if (!published) rmSync(dir, { recursive: true, force: true });
	}
}

export async function manage(args: string[], base = tools) {
	const [command, input, tag] = args;
	const update = command === "--update";
	if ((update && (!input || args.length > 3)) || (!update && (command !== "--check-updates" || args.length > 2))) {
		throw new Error("Usage: unified-TLA --check-updates [engine] | --update engine [x.y.z]");
	}
	const ids = input ? [engineName(input)] : Object.keys(engines).map(engineName);
	for (const id of ids) {
		const current = installed(id, base);
		const { target, dependencies } = await release(id, tag ?? "latest");
		const newer = !current || Bun.semver.order(target, current) > 0;
		console.log(`${id}: managed=${current ?? "missing"} ${tag ? "requested" : "latest"}=${target}${newer ? " (update available)" : ""}`);
		if (id === "tla-ts" && process.env.OMO_TLA_BIN) {
			console.log("OMO_TLA_BIN overrides the managed installation");
			if (update) throw new Error("Unset OMO_TLA_BIN before updating the managed checker");
		}
		if (!update || current === target || (!tag && !newer)) continue;
		const node = (id === "react-tla" && process.env.OMO_REACT_TLA_NODE) || process.env.OMO_TLA_NODE || installation(id, base).node;
		if (!isAbsolute(node)) throw new Error("Expected an absolute Node executable path");
		await activate(id, base, target, async dir => {
			symlinkSync(realpathSync(node), join(dir, "node"));
			writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, dependencies }));
			const child = Bun.spawn([process.execPath, "install", "--ignore-scripts", "--registry", "https://registry.npmjs.org"], {
				cwd: dir, timeout: 120_000, stdout: "inherit", stderr: "inherit",
			});
			if (await child.exited !== 0) throw new Error(`${id} installation failed`);
		});
		if (installed(id, base) !== target) throw new Error(`${id} active version changed after update`);
		console.log(`${id}: active=${target} (bounded and counterexample verified)`);
	}
}
