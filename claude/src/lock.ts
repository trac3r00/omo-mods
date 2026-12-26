/** One writer at a time across processes, for files that several starting sessions may want to update. */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isRecord } from "./json.ts";

const WAIT_MS = 10_000;
const STEP_MS = 25;
const UNWRITTEN_MS = 2_000;
const GUARD_MS = 60_000;

function hasCode(error: unknown, code: string): boolean {
	return isRecord(error) && error.code === code;
}

export function isRunning(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return !hasCode(error, "ESRCH");
	}
}

function isAbandoned(path: string): boolean {
	try {
		const pid = Number(readFileSync(path, "utf8"));
		return pid > 0 ? !isRunning(pid) : Date.now() - statSync(path).mtimeMs > UNWRITTEN_MS;
	} catch (error) {
		if (hasCode(error, "ENOENT")) return false;
		throw error;
	}
}

function take(path: string): boolean {
	try {
		writeFileSync(path, String(process.pid), { flag: "wx" });
		return true;
	} catch (error) {
		if (hasCode(error, "EEXIST")) return false;
		throw error;
	}
}

/** Only one process may clear a dead lock, and it looks again first, so a lock taken meanwhile is never cleared. */
function clearAbandoned(path: string): void {
	const guard = `${path}.clearing`;
	if (!take(guard)) {
		const age = Date.now() - (statSync(guard, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
		if (age > GUARD_MS) rmSync(guard, { force: true });
		return;
	}
	try {
		if (isAbandoned(path)) rmSync(path, { force: true });
	} finally {
		rmSync(guard, { force: true });
	}
}

export function withLock<T>(path: string, work: () => T, waitMs = WAIT_MS): T {
	mkdirSync(dirname(path), { recursive: true });
	const deadline = Date.now() + waitMs;
	while (!take(path)) {
		if (isAbandoned(path)) clearAbandoned(path);
		if (Date.now() > deadline) throw new Error(`another claude-mods is still working on this (${path})`);
		else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, STEP_MS);
	}
	try {
		return work();
	} finally {
		rmSync(path, { force: true });
	}
}
