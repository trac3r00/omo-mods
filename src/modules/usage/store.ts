import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { extensionDataDir, resolveAgentDir } from "../../shared/paths.ts";
import { processAlive } from "../herdr/runtime.ts";
import { EMPTY_BURN, type BurnState } from "./burn.ts";
import { DEFAULT_CONFIG, type AccountUsage, type ModelInfo, type OwnedBlock, type Snapshot, type UsageConfig } from "./types.ts";
import { readJson, writeJsonAtomic } from "../../shared/data.ts";

export interface RoutingState {
	/**
	 * Account this extension last sent new work to per provider: the pin it wrote (so a manual pin change is
	 * detected and respected), or the head of the order on a pool that ranks natively.
	 */
	pins: Record<string, { name: string; setAt: number; previous?: string }>;
	manualOverride: Record<string, { name: string; since: number }>;
	cooled: Record<string, Record<string, number>>;
}

export interface UsageEvent {
	at: number;
	kind: "switch" | "pause" | "block" | "clear" | "manual" | "error" | "retry";
	provider?: string;
	from?: string;
	to?: string;
	reason: string;
}

export interface SessionIdentity {
	pid: number;
	providers: Record<string, { pin?: string; lastUsed?: string; accounts?: Array<{ name: string; label?: string }> }>;
}

export function sessionIdentityPath(dataDir: string, sessionId: string): string {
	return join(dataDir, "usage", `session-${createHash("sha256").update(sessionId).digest("hex")}.json`);
}

export class UsageStore {
	readonly dir: string;
	readonly agentDir: string;

	constructor(agentDir: string = resolveAgentDir()) {
		this.agentDir = agentDir;
		this.dir = join(extensionDataDir(agentDir), "usage");
		mkdirSync(this.dir, { recursive: true, mode: 0o700 });
	}

	path(name: string): string {
		return join(this.dir, name);
	}

	config(): UsageConfig {
		const stored = readJson<Partial<UsageConfig>>(this.path("config.json"), {});
		return { ...DEFAULT_CONFIG, ...stored, accountPriority: { ...(stored.accountPriority ?? {}) } };
	}

	saveConfig(patch: Partial<UsageConfig>): UsageConfig {
		const next = { ...this.config(), ...patch };
		writeJsonAtomic(this.path("config.json"), next);
		return next;
	}

	snapshot(): Snapshot {
		return readJson<Snapshot>(this.path("snapshot.json"), { version: 1, updatedAt: 0, accounts: [], steering: [] });
	}

	saveSnapshot(snapshot: Snapshot): void {
		writeJsonAtomic(this.path("snapshot.json"), snapshot);
	}

	/** `replace`: providers this reading covered in full; their old accounts go (a logout or removed account), others stay. */
	mergeAccounts(accounts: readonly AccountUsage[], now: number, replace: ReadonlySet<string> = new Set()): Snapshot {
		const current = this.snapshot();
		const key = (a: AccountUsage): string => `${a.provider}\u0000${a.account}`;
		const merged = new Map(current.accounts.filter((a) => !replace.has(a.provider)).map((a) => [key(a), a]));
		for (const account of accounts) merged.set(key(account), account);
		const next: Snapshot = { ...current, updatedAt: now, accounts: [...merged.values()] };
		this.saveSnapshot(next);
		return next;
	}

	owned(): OwnedBlock[] {
		return readJson<OwnedBlock[]>(this.path("owned-blocks.json"), []);
	}

	saveOwned(blocks: readonly OwnedBlock[]): void {
		writeJsonAtomic(this.path("owned-blocks.json"), blocks);
	}

	routing(): RoutingState {
		return { pins: {}, manualOverride: {}, cooled: {}, ...readJson<Partial<RoutingState>>(this.path("routing.json"), {}) };
	}

	saveRouting(state: RoutingState): void {
		writeJsonAtomic(this.path("routing.json"), state);
	}

	burn(): BurnState {
		return { ...EMPTY_BURN, ...readJson<Partial<BurnState>>(this.path("burn.json"), {}) };
	}

	saveBurn(state: BurnState): void {
		writeJsonAtomic(this.path("burn.json"), state);
	}

	appendEvent(event: UsageEvent): void {
		appendFileSync(this.path("events.jsonl"), `${JSON.stringify(event)}\n`, { mode: 0o600 });
		this.trim("events.jsonl", 512 * 1024, 1000);
	}

	events(limit = 50): UsageEvent[] {
		return this.tail<UsageEvent>("events.jsonl", limit);
	}

	appendHistory(accounts: readonly AccountUsage[]): void {
		const lines = accounts
			.filter((a) => !a.error)
			.map((a) =>
				JSON.stringify({
					t: a.fetchedAt,
					p: a.provider,
					a: a.account,
					tier: a.tier,
					w: a.windows.map((w) => [w.id, w.kind, Math.round(w.usedPercent * 10) / 10]),
					...(a.credits?.balance === undefined ? {} : { bal: a.credits.balance }),
				}),
			);
		if (lines.length === 0) return;
		appendFileSync(this.path("history.jsonl"), `${lines.join("\n")}\n`, { mode: 0o600 });
		this.trim("history.jsonl", 8 * 1024 * 1024, 40_000);
	}

	history(sinceMs: number): Array<{ t: number; p: string; a: string; tier: string; w: Array<[string, string, number]>; bal?: number }> {
		return this.tail<{ t: number; p: string; a: string; tier: string; w: Array<[string, string, number]>; bal?: number }>(
			"history.jsonl",
			40_000,
			sinceMs,
		).filter((row) => row.t >= sinceMs);
	}

	/** Removes stale `session-*.json` identity files belonging to exited processes so usage/ does not grow without bound. */
	pruneSessionIdentities(options: { now?: number; maxAgeMs?: number; maxRetentionMs?: number; alive?: (pid: number) => boolean } = {}): number {
		const now = options.now ?? Date.now();
		const maxAgeMs = options.maxAgeMs ?? 3_600_000;
		const maxRetentionMs = options.maxRetentionMs ?? 7 * 86_400_000;
		const alive = options.alive ?? processAlive;
		let removed = 0;
		let entries: string[];
		try {
			entries = readdirSync(this.dir);
		} catch {
			return 0;
		}
		for (const name of entries) {
			if (!name.startsWith("session-") || !name.endsWith(".json")) continue;
			const file = join(this.dir, name);
			try {
				const age = now - statSync(file).mtimeMs;
				if (age < maxAgeMs) continue;
				const parsed = readJson<Partial<SessionIdentity> | undefined>(file, undefined);
				const pid = typeof parsed?.pid === "number" ? parsed.pid : undefined;
				if (age >= maxRetentionMs || pid === undefined || !alive(pid)) {
					unlinkSync(file);
					removed++;
				}
			} catch {
				// Ignore races with concurrent writers or removals.
			}
		}
		return removed;
	}

	models(): Record<string, ModelInfo> {
		return readJson<Record<string, ModelInfo>>(this.path("models.json"), {});
	}

	saveModels(models: Record<string, ModelInfo>): void {
		writeJsonAtomic(this.path("models.json"), models);
	}

	private tail<T>(name: string, limit: number, sinceMs?: number): T[] {
		const file = this.path(name);
		if (limit <= 0 || !existsSync(file)) return [];
		const fd = openSync(file, "r");
		let position = fstatSync(fd).size;
		const chunks: Buffer[] = [];
		let newlineCount = 0;
		let startsAtBoundary = false;
		try {
			while (position > 0 && newlineCount < limit) {
				const length = Math.min(64 * 1024, position);
				const chunk = Buffer.allocUnsafe(length);
				readSync(fd, chunk, 0, length, position - length);
				chunks.unshift(chunk);
				position -= length;
				for (const byte of chunk) if (byte === 10) newlineCount++;
				if (sinceMs !== undefined && position > 0) {
					const chunkText = chunk.toString("utf8");
					const firstNl = chunkText.indexOf("\n");
					if (firstNl !== -1) {
						const secondNl = chunkText.indexOf("\n", firstNl + 1);
						const firstComplete = secondNl === -1 ? chunkText.slice(firstNl + 1) : chunkText.slice(firstNl + 1, secondNl);
						if (firstComplete) {
							try {
								const parsed = JSON.parse(firstComplete) as { t?: unknown };
								if (typeof parsed.t === "number" && parsed.t < sinceMs) break;
							} catch {
								// Keep scanning if this line is malformed.
							}
						}
					}
				}
			}
			if (position > 0) {
				const previousByte = Buffer.alloc(1);
				readSync(fd, previousByte, 0, 1, position - 1);
				startsAtBoundary = previousByte[0] === 10;
			}
		} finally {
			closeSync(fd);
		}
		let text = Buffer.concat(chunks).toString("utf8");
		if (position > 0 && !startsAtBoundary) {
			const firstLine = text.indexOf("\n");
			text = firstLine === -1 ? "" : text.slice(firstLine + 1);
		}
		const lines = text.split("\n").filter(Boolean);
		return lines.slice(-limit).flatMap((line) => {
			try {
				return [JSON.parse(line) as T];
			} catch {
				return [];
			}
		});
	}

	private trim(name: string, maxBytes: number, keepLines: number): void {
		const file = this.path(name);
		if (statSync(file).size <= maxBytes) return;
		const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
		writeFileSync(file, `${lines.slice(-keepLines).join("\n")}\n`, { mode: 0o600 });
	}
}
