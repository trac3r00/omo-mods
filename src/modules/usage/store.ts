import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { resolveAgentDir } from "../../shared/paths.ts";
import { EMPTY_BURN, type BurnState } from "./burn.ts";
import { DEFAULT_CONFIG, type AccountUsage, type ModelInfo, type OwnedBlock, type Snapshot, type UsageConfig } from "./types.ts";
import { readJson, writeJsonAtomic } from "./util.ts";

export interface RoutingState {
	/** Pin this extension last wrote per provider, so a manual pin change is detected and respected. */
	pins: Record<string, { name: string; setAt: number; previous?: string }>;
	manualOverride: Record<string, { name: string; since: number }>;
	cooled: Record<string, Record<string, number>>;
}

export interface UsageEvent {
	at: number;
	kind: "switch" | "pause" | "block" | "clear" | "manual" | "error";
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
		this.dir = join(agentDir, "omo-extension", "usage");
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

	mergeAccounts(accounts: readonly AccountUsage[], now: number): Snapshot {
		const current = this.snapshot();
		const key = (a: AccountUsage): string => `${a.provider}\u0000${a.account}`;
		const merged = new Map(current.accounts.map((a) => [key(a), a]));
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
		).filter((row) => row.t >= sinceMs);
	}

	models(): Record<string, ModelInfo> {
		return readJson<Record<string, ModelInfo>>(this.path("models.json"), {});
	}

	saveModels(models: Record<string, ModelInfo>): void {
		writeJsonAtomic(this.path("models.json"), models);
	}

	private tail<T>(name: string, limit: number): T[] {
		const file = this.path(name);
		if (!existsSync(file)) return [];
		const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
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
