import { spawn } from "node:child_process";
import { hcBin } from "./herdr-core.ts";

export interface RunResult { code: number; stdout: string; stderr: string }
/** Runs argv without a shell; `input` goes to stdin. A program that cannot start answers code 127, a timeout is killed. */
export type Runner = (argv: readonly string[], input: string, timeoutMs: number) => Promise<RunResult>;

export const runProcess: Runner = (argv, input, timeoutMs) => new Promise((resolve) => {
	const [command = "", ...args] = argv;
	const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
	let stdout = "", stderr = "";
	const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
	child.stdout.on("data", (chunk) => { stdout += chunk; });
	child.stderr.on("data", (chunk) => { stderr += chunk; });
	child.once("error", (error) => { clearTimeout(timer); resolve({ code: 127, stdout, stderr: `${stderr}${error.message}` }); });
	child.once("close", (code) => { clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }); });
	child.stdin.on("error", () => {});
	child.stdin.end(input);
});

/** `omo-mods <args>` on the PATH of a POSIX host's login shell; the arguments never pass through the shell's parser. */
export const loginShell = (args: readonly string[]): string[] => ["sh", "-lc", 'exec omo-mods "$@"', "sh", ...args];

/**
 * Runs `omo-mods <args>` on a machine `hc` reaches. Windows is recognised by hc's answer that it has no `sh`: nothing has
 * started then, so running it again through cmd.exe cannot repeat an effect. A missing omo-mods reads the same on every system.
 */
export async function runOmoMods(machine: string, args: readonly string[], input: string, timeoutMs: number, run: Runner = runProcess): Promise<RunResult> {
	const on = [hcBin(), "exec", "--on", machine, ...(input ? ["-i"] : [])];
	const posix = await run([...on, ...loginShell(args)], input, timeoutMs);
	if (posix.code === 0 || !posix.stderr.includes("cannot start sh: program not found")) return posix;
	const unsafe = args.find((arg) => !/^[\w.@:-]+$/.test(arg));
	if (unsafe !== undefined) return { code: 2, stdout: "", stderr: `${JSON.stringify(unsafe)} cannot be passed to a Windows machine` };
	const windows = await run([...on, "cmd.exe", "/d", "/c", "(where", "/q", "omo-mods", "||", "exit", "127)", "&&", "omo-mods", ...args], input, timeoutMs);
	return windows.code === 127 && !windows.stderr.trim() ? { ...windows, stderr: "omo-mods: not found" } : windows;
}

export const shortHost = (name: string): string => name.trim().toLowerCase().replace(/\.local$/, "");

export interface HcMachine { name: string; host?: string; state?: string }

/** `hc machine ls`; undefined when hc is missing or answers something else. */
export async function hcMachines(run: Runner = runProcess): Promise<HcMachine[] | undefined> {
	const r = await run([hcBin(), "machine", "ls", "--json"], "", 15_000);
	if (r.code !== 0) return undefined;
	try {
		const parsed = JSON.parse(r.stdout) as { machines?: unknown };
		if (!Array.isArray(parsed.machines)) return undefined;
		return parsed.machines.flatMap((m: unknown) => {
			if (typeof m !== "object" || m === null || typeof (m as { name?: unknown }).name !== "string") return [];
			const { name, host, state } = m as { name: string; host?: unknown; state?: unknown };
			return [{ name, ...(typeof host === "string" ? { host } : {}), ...(typeof state === "string" ? { state } : {}) }];
		});
	} catch {
		return undefined;
	}
}
