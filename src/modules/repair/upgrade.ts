import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { RECIPES } from "./catalog.ts";
import { detectLiveConsumers, locateRepairEngine, omoPackageRoot, repair, type RepairStatus } from "./engine.ts";

/** Where omo-ai lives and which package manager owns it; `prefix` is npm's --prefix or bun's BUN_INSTALL. */
export interface OmoInstall {
	version: string;
	prefix: string;
	manager: "npm" | "bun";
}

export interface UpgradeDeps {
	reviewedVersions: readonly string[];
	resolveVersion(spec: string): Promise<string>;
	current(): OmoInstall;
	consumers(): Promise<readonly string[]>;
	install(target: OmoInstall, version: string): Promise<void>;
	apply(): Promise<RepairStatus>;
	wait(ms: number): Promise<void>;
	/** Stops OmO background services only; called once no OmO window is left. */
	stopServices(running: readonly string[]): Promise<void>;
	write(text: string): void;
}

/** Background services restart on OmO's next launch; anything else is a window the user may still be using. */
export function isBackgroundService(processLine: string): boolean {
	return /--internal-rpc-host-supervisor|--mode rpc\b|lsp-daemon\/dist\/cli\.js daemon|memory-run-supervisor|app-server/.test(processLine);
}

const USAGE = "omo-extension upgrade [version|latest|beta] [--no-wait]";

/**
 * Moves OmO to a version that has a reviewed repair recipe and applies it in the same maintenance
 * window: an update alone would leave OmO's stock account code running until the repair is re-applied.
 */
export async function upgradeOmo(argv: readonly string[], deps: UpgradeDeps): Promise<number> {
	const noWait = argv.includes("--no-wait");
	const specs = argv.filter((arg) => !arg.startsWith("--"));
	if (specs.length > 1 || argv.some((arg) => arg.startsWith("--") && arg !== "--no-wait")) throw new Error(USAGE);
	const target = await deps.resolveVersion(specs[0] ?? "latest");
	if (!deps.reviewedVersions.includes(target)) {
		deps.write(`omo-ai ${target} has no reviewed repair recipe yet (reviewed: ${deps.reviewedVersions.join(", ")}). Nothing was changed: on ${target} the Codex/Claude account fixes would not be active.\n`);
		return 2;
	}
	const current = deps.current();
	let announced = false;
	let stopped = false;
	for (;;) {
		const running = await deps.consumers();
		if (running.length === 0) break;
		if (!stopped && running.every(isBackgroundService)) {
			deps.write(`Every OmO window is closed; stopping ${running.length} OmO background service${running.length === 1 ? "" : "s"} (they start again with OmO).\n`);
			await deps.stopServices(running);
			stopped = true;
			continue;
		}
		if (noWait || !announced) {
			const windows = running.filter((line) => !isBackgroundService(line));
			deps.write(`${noWait ? "OmO is still running" : "Waiting for OmO to close"}: close ${windows.length > 0 ? `every OmO window (${windows.length} open)` : "the OmO background services below"}; background services are stopped for you once no window is left.${noWait ? "" : " Ctrl-C cancels."}\n  ${running.join("\n  ")}\n`);
			announced = true;
		}
		if (noWait) return 1;
		await deps.wait(2_000);
	}
	if (current.version === target) deps.write(`omo-ai ${target} is already installed; applying the repair.\n`);
	else {
		deps.write(`Installing omo-ai ${target} with ${current.manager} into ${current.prefix} (was ${current.version}) ...\n`);
		await deps.install(current, target);
	}
	const result = await deps.apply();
	if (result.state !== "patched" && result.state !== "fixed") {
		deps.write(`Runtime repairs: ${result.state}. ${result.detail}\n`);
		return 2;
	}
	deps.write(`Runtime repairs: ${result.state} (${result.changed} file${result.changed === 1 ? "" : "s"} updated).\n`);
	deps.write(`Done: OmO ${target} is running the repaired Codex/Claude account code. Start OmO again.\n`);
	return 0;
}

const run = promisify(execFile);

/** bun's global layout: <BUN_INSTALL>/install/global/node_modules/omo-ai; npm's on Unix: <prefix>/lib/node_modules/omo-ai. */
export function classifyInstall(omo: string, version: string): OmoInstall {
	const modules = dirname(omo);
	if (basename(modules) === "node_modules" && basename(dirname(modules)) === "global" && basename(dirname(dirname(modules))) === "install") {
		return { version, prefix: resolve(modules, "..", "..", ".."), manager: "bun" };
	}
	if (basename(modules) === "node_modules" && basename(dirname(modules)) === "lib") {
		return { version, prefix: resolve(omo, "..", "..", ".."), manager: "npm" };
	}
	throw new Error(`omo-ai at ${omo} is neither a global bun nor a global npm install; update it yourself (bun add -g omo-ai@latest), then run omo-extension repair apply`);
}

function installedOmo(): OmoInstall {
	const omo = omoPackageRoot(locateRepairEngine());
	if (!omo) throw new Error("cannot find the omo-ai package that owns the running engine");
	return classifyInstall(omo, JSON.parse(readFileSync(join(omo, "package.json"), "utf8")).version);
}

/** The command that moves `target` to `version` with the package manager that owns it. */
export function installCommand(target: OmoInstall, version: string): { command: string; args: string[]; env: NodeJS.ProcessEnv } {
	if (target.manager === "bun") {
		const bundled = join(target.prefix, "bin", "bun");
		return { command: existsSync(bundled) ? bundled : "bun", args: ["add", "--global", `omo-ai@${version}`], env: { ...process.env, BUN_INSTALL: target.prefix } };
	}
	return { command: "npm", args: ["install", "--global", "--prefix", target.prefix, "--no-audit", "--no-fund", `omo-ai@${version}`], env: process.env };
}

async function publishedVersion(spec: string): Promise<string> {
	try {
		const version = (await run("npm", ["view", `omo-ai@${spec}`, "version"], { timeout: 60_000 })).stdout.trim();
		if (version) return version;
	} catch {
		// npm prints a multi-line 404; the one-line reason below is what the user needs.
	}
	throw new Error(`no published omo-ai version matches "${spec}"`);
}

export async function upgradeCommand(argv: readonly string[], overrides: Partial<UpgradeDeps> = {}): Promise<number> {
	try {
		return await upgradeOmo(argv, {
			reviewedVersions: RECIPES.flatMap((recipe) => (recipe.omoVersion ? [recipe.omoVersion] : [])),
			resolveVersion: publishedVersion,
			current: installedOmo,
			consumers: () => detectLiveConsumers(locateRepairEngine()),
			install: (target, version) => new Promise((done, fail) => {
				const { command, args, env } = installCommand(target, version);
				const child = spawn(command, args, { stdio: "inherit", env });
				child.on("error", fail);
				child.on("exit", (code) => (code === 0 ? done() : fail(new Error(`${target.manager} install exited with ${code}`))));
			}),
			apply: () => repair("apply", { engineRoot: locateRepairEngine(), recipes: RECIPES }),
			wait: (ms) => new Promise((done) => setTimeout(done, ms)),
			stopServices: async (running) => {
				// OmO's own stop commands first; a service without one (the LSP daemon) gets SIGTERM.
				for (const args of [["host", "stop"], ["app-server", "daemon", "stop"]]) {
					await run("omo", args, { timeout: 30_000 }).catch(() => undefined);
				}
				for (const line of running) {
					const pid = Number(/^\s*(\d+)/.exec(line)?.[1]);
					if (pid && isBackgroundService(line)) {
						try { process.kill(pid, "SIGTERM"); } catch { /* already gone after the stop commands */ }
					}
				}
			},
			write: (text) => process.stdout.write(text),
			...overrides,
		});
	} catch (error) {
		process.stderr.write(`Upgrade refused: ${error instanceof Error ? error.message : String(error)}\n`);
		return 1;
	}
}
