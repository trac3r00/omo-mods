import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { statSync, symlinkSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { posixShell } from "../src/shared/shell.ts";

export const windows = process.platform === "win32";

/** For code that only ever runs on a POSIX host, or whose stand-in programs are shell scripts Windows cannot start. */
export const posixTest = test.skipIf(windows);

const GIT_TOOLS = windows ? join(dirname(dirname(posixShell("sh"))), "usr", "bin") : "";

/** `sh` itself: Git's bin/sh.exe puts its own folders ahead of a test's stand-ins on PATH. */
export const testShell = windows ? join(GIT_TOOLS, "sh.exe") : "sh";

/** A PATH with `first` ahead of the POSIX tools and nothing else. */
export function posixPath(...first: string[]): string {
	return [...first, ...(windows ? [GIT_TOOLS] : ["/usr/bin", "/bin"])].join(delimiter);
}

const cygpath = (form: "-u" | "-m", path: string): string => windows ? execFileSync(join(GIT_TOOLS, "cygpath.exe"), [form, path], { encoding: "utf8" }).trim() : path;

/** A local path as a POSIX host would name it, and back: how one Windows computer stands in for a remote runner. */
export const asRemote = (path: string): string => cygpath("-u", path);
export const asLocal = (path: string): string => cygpath("-m", path);

/** Windows keeps files private through the profile folder's access list and reports no permission bits. */
export function expectMode(path: string, mode: number): void {
	if (!windows) expect(statSync(path).mode & 0o777).toBe(mode);
}

/** Links a file; false where Windows withholds that right from this account. Every other platform must succeed. */
export function linkFile(target: string, path: string): boolean {
	try {
		symlinkSync(target, path, "file");
		return true;
	} catch (error) {
		if (windows && (error as NodeJS.ErrnoException).code === "EPERM") return false;
		throw error;
	}
}

/** The POSIX command inside a line typed into a terminal, whichever shell that terminal runs. */
export function typedCommand(line: string): string {
	const encoded = /echo ([\w+/=]+) \| base64 -d/.exec(line)?.[1];
	return windows && encoded ? Buffer.from(encoded, "base64").toString() : line;
}
