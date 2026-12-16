import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { isRecord } from "../../shared/data.ts";

export interface Observation {
	readonly sessionId: string;
	readonly entryId: string;
	readonly tool: string;
	readonly excerpt: string;
	readonly at: string;
}

export interface Proposal {
	readonly id: string;
	readonly cwd: string;
	readonly task: string;
	readonly lesson: string;
	readonly outcome: "pass" | "fail";
	readonly status: "pending" | "acknowledged" | "dismissed";
	readonly observations: readonly Observation[];
}

const MAX_PROPOSALS = 200;
const MAX_OBSERVATIONS = 16;

function validObservation(value: unknown): value is Observation {
	return isRecord(value) && typeof value.sessionId === "string" && typeof value.entryId === "string"
		&& typeof value.tool === "string" && typeof value.excerpt === "string" && typeof value.at === "string";
}

function validProposal(value: unknown): value is Proposal {
	return isRecord(value) && typeof value.id === "string" && typeof value.cwd === "string"
		&& typeof value.task === "string" && typeof value.lesson === "string"
		&& (value.outcome === "pass" || value.outcome === "fail")
		&& (value.status === "pending" || value.status === "acknowledged" || value.status === "dismissed")
		&& Array.isArray(value.observations) && value.observations.length > 0
		&& value.observations.length <= MAX_OBSERVATIONS && value.observations.every(validObservation);
}

/** Local review queue only: never written to OmO's native memory. */
export class LearningStore {
	private readonly path: string;

	constructor(path: string) {
		this.path = path;
	}

	async read(): Promise<readonly Proposal[]> {
		let source: string;
		try {
			const handle = await open(this.path, constants.O_RDONLY | constants.O_NOFOLLOW);
			try {
				source = await readFile(handle, "utf8");
			} finally {
				await handle.close();
			}
		} catch (error) {
			if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
			throw error;
		}
		const parsed: unknown = JSON.parse(source);
		if (!Array.isArray(parsed) || parsed.length > MAX_PROPOSALS || !parsed.every(validProposal)) {
			throw new Error("Invalid learning queue; no proposals were changed.");
		}
		return parsed;
	}

	private async lock(): Promise<AsyncDisposable> {
		await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
		const path = `${this.path}.lock`;
		try {
			const handle = await open(path, "wx", 0o600);
			await handle.close();
		} catch (error) {
			if (error instanceof Error && "code" in error && error.code === "EEXIST") {
				throw new Error(`Learning queue is busy; if the owner exited, remove ${path} manually.`);
			}
			throw error;
		}
		return { [Symbol.asyncDispose]: () => unlink(path) };
	}

	private async write(proposals: readonly Proposal[]): Promise<void> {
		const temp = `${this.path}.${randomUUID()}.tmp`;
		await using handle = await open(temp, "wx", 0o600);
		await handle.writeFile(JSON.stringify(proposals), "utf8");
		await rename(temp, this.path);
	}

	async record(input: Omit<Proposal, "id" | "status" | "observations">, observation: Observation): Promise<{ proposal: Proposal; added: boolean }> {
		await using lock = await this.lock();
		void lock;
		const proposals = await this.read();
		const key = [input.cwd, input.outcome, input.task, input.lesson].map((part) => part.trim().replace(/\s+/g, " ").toLowerCase());
		const id = createHash("sha256").update(JSON.stringify(key)).digest("hex").slice(0, 16);
		const existing = proposals.find((proposal) => proposal.id === id);
		if (existing) {
			if (existing.observations.some((item) => item.sessionId === observation.sessionId && item.entryId === observation.entryId)) {
				return { proposal: existing, added: false };
			}
			if (existing.observations.length >= MAX_OBSERVATIONS) throw new Error("Proposal has 16 observations; review it before recording more.");
			const updated = { ...existing, observations: [...existing.observations, observation] };
			await this.write(proposals.map((proposal) => proposal.id === id ? updated : proposal));
			return { proposal: updated, added: true };
		}
		if (proposals.length >= MAX_PROPOSALS) throw new Error("Learning queue has 200 proposals; review it before recording more.");
		const proposal: Proposal = { ...input, id, status: "pending", observations: [observation] };
		await this.write([...proposals, proposal]);
		return { proposal, added: true };
	}

	async decide(id: string, status: "acknowledged" | "dismissed", cwd: string): Promise<Proposal> {
		await using lock = await this.lock();
		void lock;
		const proposals = await this.read();
		const existing = proposals.find((proposal) => proposal.id === id && proposal.cwd === cwd);
		if (!existing || existing.status !== "pending") throw new Error("No pending proposal with that ID in this project.");
		const updated: Proposal = { ...existing, status };
		await this.write(proposals.map((proposal) => proposal.id === id ? updated : proposal));
		return updated;
	}
}
