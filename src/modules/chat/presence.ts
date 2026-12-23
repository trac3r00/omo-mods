import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { processAlive } from "../herdr/runtime.ts";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.ts";

export interface Presence {
	pid: number;
	sessionId: string;
	sessionFile?: string;
	cwd: string;
	name?: string;
	busy: boolean;
	beat: number;
}

export const PRESENCE_STALE_MS = 90_000;

export class PresenceBoard {
	private readonly dir: string;

	constructor(dir: string) {
		this.dir = dir;
	}

	write(presence: Presence): void {
		writeJsonAtomic(join(this.dir, `${presence.pid}.json`), presence);
	}

	remove(pid: number): void {
		rmSync(join(this.dir, `${pid}.json`), { force: true });
	}

	live(now: number, alive: (pid: number) => boolean = processAlive): Presence[] {
		let files: string[];
		try {
			files = readdirSync(this.dir).filter((f) => f.endsWith(".json"));
		} catch {
			return [];
		}
		return files.flatMap((file) => {
			const presence = readJson<unknown>(join(this.dir, file), undefined);
			if (!isRecord(presence) || typeof presence.pid !== "number" || typeof presence.beat !== "number") return [];
			if (now - presence.beat > PRESENCE_STALE_MS || !alive(presence.pid)) {
				rmSync(join(this.dir, file), { force: true });
				return [];
			}
			return [presence as unknown as Presence];
		});
	}

	owner(sessionFile: string | undefined, sessionId: string | undefined, now: number, alive?: (pid: number) => boolean): Presence | undefined {
		return this.live(now, alive).find((p) => (sessionFile && p.sessionFile === sessionFile) || (sessionId && p.sessionId === sessionId));
	}
}

export type InboxCommand = { sessionId: string; at: number } & ({ kind: "prompt"; text: string } | { kind: "abort" });

/** One append-only file per owning process; the owner takes the whole file by renaming it, so a command is delivered once. */
export class Inbox {
	private readonly dir: string;

	constructor(dir: string) {
		this.dir = dir;
	}

	push(pid: number, command: InboxCommand): void {
		mkdirSync(this.dir, { recursive: true, mode: 0o700 });
		appendFileSync(join(this.dir, `${pid}.jsonl`), `${JSON.stringify(command)}\n`, { mode: 0o600 });
	}

	take(pid: number): InboxCommand[] {
		const path = join(this.dir, `${pid}.jsonl`);
		const taking = `${path}.${Date.now()}.taking`;
		try {
			renameSync(path, taking);
		} catch {
			return [];
		}
		try {
			return readFileSync(taking, "utf8")
				.split("\n")
				.filter(Boolean)
				.flatMap((line) => {
					try {
						const parsed: unknown = JSON.parse(line);
						return isRecord(parsed) && (parsed.kind === "prompt" || parsed.kind === "abort") ? [parsed as InboxCommand] : [];
					} catch {
						return [];
					}
				});
		} finally {
			rmSync(taking, { force: true });
		}
	}
}
