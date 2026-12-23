import { join } from "node:path";
import type { ExtensionAPI, SessionEntry } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";
import { extensionDataDir } from "../../shared/paths.ts";
import { isRecord } from "../../shared/data.ts";
import { LearningStore, type Observation, type Proposal } from "./store.ts";

const USAGE = "/learn [review | outcome <pass|fail> <tool-result-entry-id> | <exact output excerpt> | <task> | <lesson> | acknowledge <id> | dismiss <id>] (record is also accepted)";
const REVIEW_LIMIT = 10;

export interface LearningContext {
	readonly agentDir: string;
	readonly cwd: string;
	readonly sessionManager: {
		getSessionId(): string;
		getBranch(): Promise<SessionEntry[]> | SessionEntry[];
		getFullBranch?(): Promise<SessionEntry[]> | SessionEntry[];
	};
	readonly ui: { notify(message: string, level: "info" | "error"): void };
}

function field(value: string | undefined, label: string, max: number): string {
	const trimmed = value?.trim() ?? "";
	if (trimmed.length < 4 || trimmed.length > max || /[\r\n]/.test(trimmed)) {
		throw new Error(`${label} must be 4-${max} characters on one line.`);
	}
	return trimmed;
}

function evidence(entries: readonly SessionEntry[], id: string, excerpt: string, outcome: "pass" | "fail"): Observation["tool"] {
	const entry = entries.find((candidate) => candidate.id === id);
	if (entry?.type === "message" && entry.message.role === "bashExecution") {
		const result = entry.message;
		if (!result.output.includes(excerpt)) throw new Error("The exact evidence excerpt was not found in that shell execution.");
		if (result.cancelled || result.exitCode === undefined) throw new Error("A cancelled or unfinished shell execution cannot verify an outcome.");
		if ((outcome === "pass") !== (result.exitCode === 0)) throw new Error("The claimed outcome does not match the shell exit code.");
		return "bash";
	}
	if (entry?.type !== "message" || entry.message.role !== "toolResult") {
		throw new Error("Evidence must name a tool-result entry on the current session branch.");
	}
	const result = entry.message;
	const output = result.content.flatMap((part: { type: string; text?: string }) => part.type === "text" && typeof part.text === "string" ? [part.text] : []).join("\n");
	if (!output.includes(excerpt)) throw new Error("The exact evidence excerpt was not found in that tool result.");
	const exitCode = isRecord(result.details) ? result.details.exitCode : undefined;
	if (outcome === "pass" && (result.isError || (typeof exitCode === "number" && exitCode !== 0))) {
		throw new Error("A failed tool result cannot verify a passing outcome.");
	}
	if (outcome === "pass" && exitCode !== 0) {
		throw new Error("A passing outcome needs an explicit zero exit code; use a completed native shell execution if the tool result omits it.");
	}
	if (outcome === "fail" && !result.isError && !(typeof exitCode === "number" && exitCode !== 0)) {
		throw new Error("A failing outcome needs an errored tool result or a nonzero exit code.");
	}
	return result.toolName;
}

function describe(proposal: Proposal): string {
	const source = proposal.observations.at(-1);
	return [
		`${proposal.id} [${proposal.outcome}; ${proposal.observations.length} observation${proposal.observations.length === 1 ? "" : "s"}] ${proposal.task}`,
		`  ${proposal.lesson}`,
		`  Source ${source?.sessionId ?? "unknown"} / ${source?.entryId ?? "unknown"} (${source?.tool ?? "unknown"}): ${source?.excerpt ?? ""}`,
	].join("\n");
}

/** Called only by a user-initiated command; no agent lifecycle event records outcomes. */
export async function learningCommand(args: string, ctx: LearningContext): Promise<void> {
	try {
		const store = new LearningStore(join(extensionDataDir(ctx.agentDir), "learning", "proposals.json"));
		const text = args.trim();
		if (text === "" || text === "review") {
			const pending = (await store.read()).filter((proposal) => proposal.cwd === ctx.cwd && proposal.status === "pending");
			const visible = pending.slice(-REVIEW_LIMIT).reverse();
			ctx.ui.notify(
				visible.length
					? `Learning proposals (${visible.length} of ${pending.length} pending; newest first):\n${visible.map(describe).join("\n")}\nUse /learn acknowledge <id> after explicitly saving via OmO native memory, or /learn dismiss <id>.`
					: "No pending learning proposals for this project. /learn outcome <pass|fail> <tool-result-entry-id> | <exact output excerpt> | <task> | <lesson>",
				"info",
			);
			return;
		}
		if (text.startsWith("outcome ") || text.startsWith("record ")) {
			const parts = text.split("|");
			const match = /^(?:outcome|record) (pass|fail) ([a-zA-Z0-9_-]{4,128})$/.exec(parts[0]?.trim() ?? "");
			if (parts.length !== 4 || !match?.[1] || !match[2]) throw new Error(USAGE);
			const outcome = match[1] === "pass" ? "pass" : "fail";
			const excerpt = field(parts[1], "Evidence excerpt", 240);
			const task = field(parts[2], "Task", 160);
			const lesson = field(parts[3], "Lesson", 240);
			const manager = ctx.sessionManager;
			const branch = await manager.getBranch();
			const entries = manager.getFullBranch && !branch.some(entry => entry.id === match[2]) ? await manager.getFullBranch() : branch;
			const tool = evidence(entries, match[2], excerpt, outcome);
			const observation: Observation = {
				sessionId: ctx.sessionManager.getSessionId(),
				entryId: match[2],
				tool,
				excerpt,
				at: new Date().toISOString(),
			};
			const { proposal, added } = await store.record({ cwd: ctx.cwd, task, lesson, outcome }, observation);
			ctx.ui.notify(
				added
					? `Recorded ${outcome} evidence for ${proposal.id} (${proposal.observations.length} observation${proposal.observations.length === 1 ? "" : "s"}; ${proposal.status}). /learn review`
					: `Already recorded this session entry for ${proposal.id} (${proposal.status}).`,
				"info",
			);
			return;
		}
		const decision = /^(acknowledge|dismiss) ([0-9a-f]{16})$/.exec(text);
		if (decision?.[1] && decision[2]) {
			const status = decision[1] === "acknowledge" ? "acknowledged" : "dismissed";
			const proposal = await store.decide(decision[2], status, ctx.cwd);
			ctx.ui.notify(`${proposal.id} ${status}. No native memory was changed.`, "info");
			return;
		}
		throw new Error(USAGE);
	} catch (error) {
		ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
	}
}

export default function register(pi: ExtensionAPI, _hub: Hub): void {
	pi.registerCommand("learn", {
		description: "Journal verified task outcomes and review user-authored lesson proposals (omo-mods)",
		argumentHint: "[review|outcome <pass|fail> <entry-id> | <excerpt> | <task> | <lesson>|acknowledge <id>|dismiss <id>]",
		getArgumentCompletions: (prefix) => ["review", "outcome pass ", "outcome fail ", "record pass ", "record fail ", "acknowledge ", "dismiss "].filter((part) => part.startsWith(prefix.trim())).map((part) => ({ value: part, label: part })),
		handler: (args, ctx) => learningCommand(args, ctx),
	});
}
