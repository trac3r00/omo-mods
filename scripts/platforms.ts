#!/usr/bin/env bun
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { linkHostDeps } from "./host-deps.mjs";
import { BUN_TEST, nodeBinary, skillTestFiles } from "./suites.ts";

export type Platform = "macos" | "windows" | "linux";
export interface Outcome { platform: Platform; ok: boolean; reused?: boolean; detail: string; output?: string }
interface Passed { digest: string; at: string; detail: string }

const { SECRET_PATH, SECRET_TEXT } = await import(join(import.meta.dir, "../skills/orchestrations/scripts/secret-files.mjs")) as Record<"SECRET_PATH" | "SECRET_TEXT", RegExp>;
const RESULT = "omo-mods platform result: ";
const LIMIT_MS = 30 * 60_000;
const names: Readonly<Record<Platform, string>> = { macos: "macOS", windows: "Windows", linux: "Linux" };
const current: Platform = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";

/** Prose cannot behave differently on another system, and its own checks run locally. */
export const affectsPlatforms = (path: string): boolean => !/\.md$|^docs\//.test(path);

/** Files about to be copied to another computer that look like someone's credentials, unless the same text is already committed. */
export function secretsAmong(root: string, files: readonly string[]): string[] {
	const committed = (file: string): string => {
		const shown = spawnSync("git", ["--git-dir=.git", "--work-tree=.", "show", `HEAD:${file}`], { cwd: root, encoding: "latin1", maxBuffer: 64 * 1024 * 1024 });
		return shown.status === 0 ? shown.stdout : "";
	};
	const everyMatch = new RegExp(SECRET_TEXT.source, "g");
	return files.filter((file) => {
		if (SECRET_PATH.test(file)) return committed(file) !== readFileSync(join(root, file), "latin1") || committed(file) === "";
		if (lstatSync(join(root, file)).isSymbolicLink()) return false;
		const found = readFileSync(join(root, file), "latin1").match(everyMatch);
		if (!found) return false;
		const known = committed(file);
		return found.some((text) => !known.includes(text));
	});
}

export function digestOf(root: string, files: readonly string[], engine = ""): string {
	const hash = createHash("sha256").update(`${engine}\0`);
	for (const file of files.filter(affectsPlatforms).toSorted()) {
		const path = join(root, file);
		const stat = lstatSync(path);
		const kind = stat.isSymbolicLink() ? "link" : (stat.mode & 0o100) !== 0 ? "program" : "file";
		hash.update(`${file}\0${kind}\0`).update(kind === "link" ? readlinkSync(path) : readFileSync(path)).update("\0");
	}
	return hash.digest("hex");
}

/** The suites' own last line; a run that ended without one did not finish. */
export function readResult(output: string, code: number, platform: Platform): { ok: boolean; detail: string } {
	const line = output.split(/\r?\n/).findLast((entry) => entry.startsWith(RESULT));
	if (!line) return { ok: false, detail: `did not finish (exit ${code})` };
	const [system, ...rest] = line.slice(RESULT.length).trim().split(" ");
	const detail = rest.join(" ");
	if (system !== platform) return { ok: false, detail: `the machine runs ${system}, not ${names[platform]}` };
	return { ok: code === 0 && /^pass · Bun [1-9]\d* pass, 0 fail.* · skills [1-9]\d* pass, 0 fail/.test(detail), detail };
}

function run(argv: readonly string[], options: { cwd?: string; echo?: boolean; env?: NodeJS.ProcessEnv } = {}): Promise<{ code: number; output: string }> {
	return new Promise((resolve) => {
		const [command = "", ...args] = argv;
		const child = spawn(command, args, { cwd: options.cwd, env: options.env ?? process.env, stdio: ["ignore", "pipe", "pipe"], timeout: LIMIT_MS });
		let output = "";
		for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => {
			output += String(chunk);
			if (options.echo) process.stdout.write(chunk);
		});
		child.on("error", (error) => resolve({ code: 127, output: `${output}${error.message}\n` }));
		child.on("close", (code) => resolve({ code: code ?? 1, output }));
	});
}

/** Exiting drops what a pipe has not taken yet, and the result is the last line. */
const print = (text: string): Promise<void> => new Promise((resolve) => { process.stdout.write(text, () => resolve()); });

async function must(argv: readonly string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; failed?: string } = {}): Promise<void> {
	const { code, output } = await run(argv, options);
	if (code !== 0) throw new Error(`${options.failed ?? `${argv[0]} failed`} (exit ${code}): ${output.trim().split("\n").at(-1) ?? ""}`);
}

/** One Bun process runs its test files one after another; several share the wait on machines with cores to spare. */
async function bunTests(root: string): Promise<{ code: number; output: string }> {
	const files = readdirSync(join(root, "test")).filter((name) => /\.test\.(?:ts|mjs)$/.test(name)).map((name) => ({ path: `./test/${name}`, size: statSync(join(root, "test", name)).size })).toSorted((a, b) => b.size - a.size);
	const shards = Array.from({ length: Math.max(1, Math.min(8, Math.floor(availableParallelism() / 3))) }, () => ({ size: 0, files: [] as string[] }));
	for (const { path, size } of files) {
		const lightest = shards.reduce((least, shard) => shard.size < least.size ? shard : least);
		lightest.files.push(path);
		lightest.size += size;
	}
	const results = await Promise.all(shards.filter((shard) => shard.files.length).map((shard) => run([process.execPath, ...BUN_TEST, ...shard.files], { cwd: root })));
	const output = results.map((result) => result.output).join("\n");
	await print(output);
	return { code: results.find(({ code }) => code !== 0)?.code ?? 0, output };
}

async function here(root: string): Promise<number> {
	const host = join(root, ".host");
	const engine = join(host, "engine", "node_modules", "@code-yeongyu", "senpi");
	if (existsSync(engine) && !existsSync(join(host, "senpi"))) {
		symlinkSync(engine, join(host, "senpi"), "junction");
		linkHostDeps(engine, host);
	}
	const compiler = join(root, "node_modules", ".compiler");
	if (existsSync(compiler)) {
		mkdirSync(join(root, "node_modules", "@typescript"), { recursive: true });
		renameSync(compiler, join(root, "node_modules", "@typescript", `typescript-${process.platform}-${process.arch}`));
		const commands = join(root, "node_modules", ".bin");
		mkdirSync(commands, { recursive: true });
		if (current === "windows") writeFileSync(join(commands, "tsc.cmd"), '@node "%~dp0..\\typescript\\bin\\tsc" %*\r\n');
		else symlinkSync("../typescript/bin/tsc", join(commands, "tsc"));
	}
	const [bun, skills] = await Promise.all([bunTests(root), run([nodeBinary(), "--test", "--test-reporter=tap", ...skillTestFiles(root)], { cwd: root })]);
	const count = (output: string, pattern: RegExp): number => [...output.matchAll(new RegExp(pattern, "gm"))].reduce((sum, [, number]) => sum + Number(number), 0);
	if (skills.code !== 0) await print(skills.output.split("\n").filter((line) => !/^\s*(ok |# Subtest|---|\.\.\.|duration_ms|type:)/.test(line)).join("\n"));
	const ok = bun.code === 0 && skills.code === 0;
	await print(`\n${RESULT}${current} ${ok ? "pass" : "FAIL"} · Bun ${count(bun.output, /^\s*(\d+) pass$/m)} pass, ${count(bun.output, /^\s*(\d+) fail$/m)} fail, ${count(bun.output, /^\s*(\d+) skip$/m)} skip · skills ${count(skills.output, /^# pass (\d+)/m)} pass, ${count(skills.output, /^# fail (\d+)/m)} fail, ${count(skills.output, /^# skipped (\d+)/m)} skip\n`);
	return ok ? 0 : 1;
}

/** Node's names for the system and processor of the machine a platform is checked on. */
const TARGETS: Readonly<Record<Platform, string>> = { macos: "darwin-arm64", windows: "win32-x64", linux: "linux-x64" };
const ENGINE_SKIPS = ["*.map", "*.d.ts", "*.d.mts", "*.d.cts"];
const ARCHIVES = ["tree.tgz", "engine.tgz", "modules.tgz", "compiler.tgz"];

export interface LockedPackage { readonly url: string; readonly integrity: string }

/** The registry file and checksum bun.lock pins for TypeScript's compiler on `target`. */
export function lockedCompiler(lock: string, target: string): LockedPackage {
	const name = `@typescript/typescript-${target}`;
	const found = new RegExp(`"${name}": \\["${name}@([^"]+)".*"(sha512-[^"]+)"\\]`).exec(lock);
	if (!found) throw new Error(`bun.lock pins no TypeScript compiler for ${target}`);
	return { url: `https://registry.npmjs.org/${name}/-/typescript-${target}-${found[1]}.tgz`, integrity: found[2] ?? "" };
}

async function fetchCompiler(root: string, target: string, cache: string): Promise<string> {
	const { url, integrity } = lockedCompiler(readFileSync(join(root, "bun.lock"), "utf8"), target);
	const matches = (body: Uint8Array): boolean => `sha512-${createHash("sha512").update(body).digest("base64")}` === integrity;
	const path = join(cache, basename(url));
	if (existsSync(path) && matches(readFileSync(path))) return path;
	const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
	const body = new Uint8Array(await response.arrayBuffer());
	if (!response.ok || !matches(body)) throw new Error(`${url} ${response.ok ? "does not match bun.lock" : `answered ${response.status}`}`);
	writeFileSync(`${path}.${process.pid}`, body);
	renameSync(`${path}.${process.pid}`, path);
	return path;
}

/** This checkout's files, the engine without other systems' binaries, the packages the tests import, and the compiler. */
async function pack(root: string, files: readonly string[], work: string, platform: Platform, cache: string): Promise<void> {
	const env = { ...process.env, COPYFILE_DISABLE: "1" };
	const target = TARGETS[platform];
	writeFileSync(join(work, "files"), `${files.join("\n")}\n`);
	const engine = dirname(realpathSync(join(root, ".host", "node_modules")));
	const { dependencies = {} } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
	const otherSystems = ["darwin", "win32", "linux"].flatMap((system) => ["x64", "arm64"].map((cpu) => `${system}-${cpu}`)).filter((name) => name !== target).map((name) => `*/prebuilds/${name}*`);
	await Promise.all([
		must(["tar", "--no-xattrs", "-czf", "tree.tgz", "-C", root, "-T", join(work, "files")], { cwd: work, env }),
		must(["tar", "--no-xattrs", "-czf", "engine.tgz", ...[...ENGINE_SKIPS, ...otherSystems].flatMap((pattern) => ["--exclude", pattern]), "-C", engine, ...["package.json", "plugin", "node_modules"].filter((name) => existsSync(join(engine, name)))], { cwd: work, env }),
		must(["tar", "--no-xattrs", "-czf", "modules.tgz", "-C", root, ...["typescript", ...Object.keys(dependencies)].map((name) => `node_modules/${name}`)], { cwd: work, env }),
		fetchCompiler(root, target, cache).then((path) => copyFileSync(path, join(work, "compiler.tgz"))),
	]);
}

const POSIX = `set -e
mkdir -p tree/.host/engine tree/node_modules/.compiler
tar -xzf tree.tgz -C tree; tar -xzf modules.tgz -C tree; tar -xzf engine.tgz -C tree/.host/engine; tar -xzf compiler.tgz --strip-components=1 -C tree/node_modules/.compiler
cd tree; git init -q .
bun scripts/platforms.ts --here`;

function onCompute(root: string, work: string): Promise<{ code: number; output: string }> {
	return run([nodeBinary(), join(root, "skills/orchestrations/scripts/compute.mjs"), "run", ...ARCHIVES.flatMap((name) => ["--input", name]), "--", "bash", "-c", POSIX], { cwd: work });
}

async function onPosix(destination: string, work: string): Promise<{ code: number; output: string }> {
	const folder = `/tmp/omo-mods-check-${randomUUID()}`;
	try {
		await must(["ssh", ...SSH, destination, `umask 077; mkdir -p ${folder}/home`]);
		await must(["scp", "-q", ...SSH, ...ARCHIVES.map((name) => join(work, name)), `${destination}:${folder}/`]);
		return await run(["ssh", ...SSH, destination, `cd ${folder} && export HOME=${folder}/home && ${POSIX.replaceAll("'", "'\\''")}`]);
	} finally {
		await must(["ssh", ...SSH, destination, `rm -rf ${folder}`], { failed: `could not delete ${folder} on ${destination}` });
	}
}

const SSH = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=15"];
const windowsScript = (folder: string, body: string): string[] => ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-OutputFormat", "Text", "-EncodedCommand", Buffer.from(`$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$work = Join-Path $env:LOCALAPPDATA 'Temp\\${folder}'
${body}`, "utf16le").toString("base64")];

/** Windows OpenSSH does not follow the folder links uv makes for its Python, so the real folder goes first on Path. */
const UV_PYTHON = "$python = Get-ChildItem \"$env:APPDATA\\uv\\python\" -Directory -ErrorAction SilentlyContinue | Where-Object { -not $_.LinkType -and (Test-Path \"$($_.FullName)\\python.exe\") } | Sort-Object LastWriteTime | Select-Object -Last 1; if ($python) { $env:Path = \"$($python.FullName);$env:Path\" }";

async function onWindows(destination: string, work: string): Promise<{ code: number; output: string }> {
	const folder = `omo-check-${randomUUID().slice(0, 8)}`;
	const remote = (body: string): string[] => ["ssh", ...SSH, destination, ...windowsScript(folder, body)];
	try {
		await must(remote("[void](New-Item -ItemType Directory \"$work\\tree\\.host\\engine\", \"$work\\tree\\node_modules\\.compiler\", \"$work\\t\", \"$work\\home\\AppData\\Local\", \"$work\\home\\AppData\\Roaming\")"));
		await must(["scp", "-q", ...SSH, ...ARCHIVES.map((name) => join(work, name)), `${destination}:AppData/Local/Temp/${folder}/`]);
		return await run(remote(`$ErrorActionPreference = 'Continue'
$tar = "$env:SystemRoot\\System32\\tar.exe"
foreach ($part in @('tree', 'tree'), @('modules', 'tree'), @('engine', 'tree\\.host\\engine'), @('compiler', 'tree\\node_modules\\.compiler')) {
	$strip = if ($part[0] -eq 'compiler') { '--strip-components=1' } else { '--strip-components=0' }
	& $tar -xzf "$work\\$($part[0]).tgz" $strip -C "$work\\$($part[1])"
	if ($LASTEXITCODE -ne 0) { "could not unpack $($part[0]).tgz"; exit 1 }
}
${UV_PYTHON}
$bun = (Get-Command bun).Source
$env:USERPROFILE = "$work\\home"; $env:HOMEPATH = $env:USERPROFILE.Substring(2); $env:HOME = $null
$env:APPDATA = "$work\\home\\AppData\\Roaming"; $env:LOCALAPPDATA = "$work\\home\\AppData\\Local"
$env:TEMP = "$work\\t"; $env:TMP = $env:TEMP
Set-Location "$work\\tree"
git init -q .
cmd.exe /d /c "\`"$bun\`" scripts\\platforms.ts --here 2>&1"
exit $LASTEXITCODE`));
	} finally {
		await must(remote("Set-Location $env:SystemRoot; if (Test-Path $work) { [void](cmd.exe /d /c rmdir /s /q $work) }; if (Test-Path $work) { exit 1 }"), { failed: `could not delete ${folder} in the temporary folder on ${destination}` });
	}
}

export async function checkPlatforms(root: string, options: { force?: boolean; only?: readonly string[] } = {}): Promise<Outcome[]> {
	const git = (...args: string[]) => spawnSync("git", ["--git-dir=.git", "--work-tree=.", ...args], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
	const files = git("ls-files", "-co", "--exclude-standard", "-z").stdout.split("\0").filter((file) => file && file !== "node_modules" && file !== ".host" && lstatSync(join(root, file), { throwIfNoEntry: false }));
	const enginePackage = join(root, ".host", "senpi", "package.json");
	const engine = existsSync(enginePackage) ? readFileSync(enginePackage, "utf8") : "";
	const digest = digestOf(root, files, engine);
	const shared = join(git("rev-parse", "--path-format=absolute", "--git-common-dir").stdout.trim(), "omo-mods-platforms");
	mkdirSync(shared, { recursive: true });
	const store = join(shared, "passes.json");
	const passed = (): Partial<Record<Platform, Passed>> => existsSync(store) ? JSON.parse(readFileSync(store, "utf8")) as Partial<Record<Platform, Passed>> : {};
	const destination = (platform: Platform): string => git("config", "--get", `omo-mods.${platform}`).stdout.trim();
	const save = (platform: Platform, pass: Passed | undefined): void => {
		const { [platform]: _replaced, ...others } = passed();
		writeFileSync(`${store}.${process.pid}`, JSON.stringify(pass ? { ...others, [platform]: pass } : others));
		renameSync(`${store}.${process.pid}`, store);
	};
	const before = options.force ? {} : passed();
	const required = (Object.keys(names) as Platform[]).filter((platform) => platform !== current && (!options.only?.length || options.only.includes(platform)));
	const scratch = mkdtempSync(join(tmpdir(), "omo-mods-platforms-"));
	const check = async (platform: Platform): Promise<Outcome> => {
		const earlier = before[platform];
		if (earlier?.digest === digest) return { platform, ok: true, reused: true, detail: earlier.detail };
		save(platform, undefined);
		const target = destination(platform);
		if (!target && platform !== "linux") return { platform, ok: false, detail: `not checked: name a ${names[platform]} machine with \`git config omo-mods.${platform} <ssh destination>\`` };
		try {
			const secrets = secretsAmong(root, files);
			if (secrets.length) throw new Error(`these look like credentials, so nothing was sent; ignore them in Git or move them: ${secrets.join(", ")}`);
			const work = join(scratch, platform);
			mkdirSync(work);
			await pack(root, files, work, platform, shared);
			if (digestOf(root, files, engine) !== digest) throw new Error("files changed while they were being copied; run it again");
			const { code, output } = await (target ? platform === "windows" ? onWindows(target, work) : onPosix(target, work) : onCompute(root, work));
			const result = code === 75 ? { ok: false, detail: `not checked: ${output.trim().split("\n").at(-1)}` } : readResult(output, code, platform);
			if (!result.ok) {
				const log = join(shared, `${platform}.log`);
				writeFileSync(log, output);
				return { platform, ok: false, detail: `${result.detail} · full output in ${log}`, output };
			}
			save(platform, { digest, at: new Date().toISOString(), detail: result.detail });
			return { platform, ...result };
		} catch (error) {
			return { platform, ok: false, detail: `not checked: ${error instanceof Error ? error.message : String(error)}` };
		}
	};
	try {
		return await Promise.all(required.map(check));
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

/** Failures first: the lines a person needs, not two whole suites. */
export function failureLines(output: string): string[] {
	const lines = output.split(/\r?\n/);
	const failed = lines.filter((line) => /^\(fail\)|^\s*not ok |^error:/.test(line));
	return failed.length ? [...new Set(failed)].slice(0, 60) : lines.slice(-25);
}

if (import.meta.main) {
	const root = join(import.meta.dir, "..");
	if (process.argv.includes("--here")) process.exit(await here(root));
	const outcomes = await checkPlatforms(root, { force: process.argv.includes("--force"), only: process.argv.slice(2).filter((argument) => argument in names) });
	for (const { platform, ok, reused, detail, output } of outcomes) {
		if (output) process.stdout.write(`${failureLines(output).join("\n")}\n`);
		process.stdout.write(`${ok ? "✓" : "✗"} ${names[platform]}: ${detail}${reused ? " (this code already passed)" : ""}\n`);
	}
	process.exit(outcomes.every(({ ok }) => ok) ? 0 : 1);
}
