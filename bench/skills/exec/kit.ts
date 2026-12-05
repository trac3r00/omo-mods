// What every unit's grader shares. A grader reads the workspace an agent left behind and returns one verdict per
// check; it never changes that workspace (anything it must run or overwrite happens in a copy).
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface Check { id: string; pass: boolean; detail: string }
export type Grader = (workdir: string) => Promise<Check[]>;

export function check(id: string, pass: boolean, detail: string): Check {
	return { id, pass, detail };
}

export async function exec(argv: string[], cwd: string, timeoutMs = 120_000): Promise<{ code: number; out: string }> {
	const proc = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe", timeout: timeoutMs });
	const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
	return { code: await proc.exited, out: out + err };
}

export async function inCopy<T>(dir: string, run: (copy: string) => Promise<T>): Promise<T> {
	const copy = mkdtempSync(join(tmpdir(), "omo-exec-grade-"));
	try {
		cpSync(dir, copy, { recursive: true });
		return await run(copy);
	} finally {
		rmSync(copy, { recursive: true, force: true });
	}
}

export function readOr(path: string, fallback = ""): string {
	return existsSync(path) ? readFileSync(path, "utf8") : fallback;
}
