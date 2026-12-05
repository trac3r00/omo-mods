// Running things in a workspace: the command, one timed run, a median.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export interface Run {
	code: number;
	out: string;
	seconds: number;
}

export async function run(argv: string[], cwd: string, env: Record<string, string> = {}, timeoutMs = 60_000): Promise<Run> {
	const started = performance.now();
	const proc = Bun.spawn(argv, { cwd, env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe", timeout: timeoutMs });
	const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
	const code = await proc.exited;
	return { code, out: out + err, seconds: (performance.now() - started) / 1000 };
}

// The README names `bun run test`; when the agent left no `test` script, plain `bun test` is the suite.
export function suiteArgv(dir: string): string[] {
	try {
		const scripts = (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { scripts?: Record<string, string> }).scripts;
		return scripts?.test ? ["bun", "run", "test"] : ["bun", "test"];
	} catch {
		return ["bun", "test"];
	}
}

export function median(values: number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

export function tail(out: string, lines = 3): string {
	return out.trim().split("\n").slice(-lines).join(" | ");
}

const SKIPPED = new Set(["node_modules", ".git", "coverage", ".cache", ".DS_Store"]);

export function files(dir: string, base = dir): string[] {
	const found: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (SKIPPED.has(entry.name)) continue;
		const path = join(dir, entry.name);
		if (entry.isDirectory()) found.push(...files(path, base));
		else found.push(relative(base, path));
	}
	return found.sort();
}

export const TEST_FILE = /[._-](?:test|spec)\.[cm]?[jt]sx?$/;

export function testSource(dir: string): string {
	return files(dir)
		.filter((file) => TEST_FILE.test(file))
		.map((file) => stripComments(readFileSync(join(dir, file), "utf8")))
		.join("\n");
}

export function stripComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

export function exists(dir: string, path: string): boolean {
	return existsSync(join(dir, path));
}
