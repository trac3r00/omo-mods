import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface ProcessRow { readonly pid: number; readonly ppid: number; readonly command: string; /** The program's file name, where the platform reports it. */ readonly program?: string }

const WINDOWS_TABLE = "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2}|{3}' -f $_.ProcessId, $_.ParentProcessId, $_.Name, $_.CommandLine }";

/** One argument as a Windows row spells it: forward slashes, and %20 for a space, so an argument never looks like two. */
export const windowsArgument = (text: string): string => text.replaceAll("\\", "/").replaceAll(" ", "%20");

/** Windows rows lose their quotes and spell arguments as `windowsArgument` does, so one set of patterns reads every platform. */
export function parseProcessTable(text: string, platform: NodeJS.Platform = process.platform): ProcessRow[] {
	return text.split(/\r?\n/).flatMap((line) => {
		const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
		if (!match) return [];
		const row = { pid: Number(match[1]), ppid: Number(match[2]) };
		if (platform !== "win32") return [{ ...row, command: match[3]! }];
		const [program = "", ...rest] = match[3]!.split("|");
		return [{ ...row, program, command: (rest.join("|").match(/(?:[^\s"]|"[^"]*"?)+/g) ?? []).map((argument) => windowsArgument(argument.replaceAll('"', ""))).join(" ") }];
	});
}

export async function processTable(): Promise<ProcessRow[]> {
	const { stdout } = process.platform === "win32"
		? await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_TABLE], { maxBuffer: 8 * 1024 * 1024 })
		: await run("ps", ["-axo", "pid=,ppid=,args="], { maxBuffer: 8 * 1024 * 1024 });
	return parseProcessTable(stdout);
}
