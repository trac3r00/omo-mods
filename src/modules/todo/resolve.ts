import { isRecord } from "../../shared/data.ts";
import { todosFromPayload, toolFailed, type TodoPhase } from "../dashboard/log.ts";

const TODO_STATE_ENTRY = "senpi.todo-state";

/** The todo list as OmO's todo tool will see it: the latest list written on the branch. */
export function latestTodos(entries: readonly unknown[]): TodoPhase[] {
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (!isRecord(entry)) continue;
		if (entry.type === "custom" && entry.customType === TODO_STATE_ENTRY) {
			const phases = todosFromPayload(entry.data);
			if (phases) return phases;
			continue;
		}
		const message = entry.type === "message" && isRecord(entry.message) ? entry.message : undefined;
		if (message?.role === "toolResult" && (message.toolName === "todo" || message.toolName === "todowrite") && !toolFailed(message)) {
			const phases = todosFromPayload(message.details);
			if (phases) return phases;
		}
	}
	return [];
}

function normalize(text: string): string {
	return text
		.toLowerCase()
		.replace(/[`"'“”‘’*_]/g, "")
		.replace(/[\s.,;:!?-]+$/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

function words(text: string): Set<string> {
	return new Set(normalize(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1));
}

function overlap(a: Set<string>, b: Set<string>): number {
	let shared = 0;
	for (const word of a) if (b.has(word)) shared++;
	const union = a.size + b.size - shared;
	return union === 0 ? 0 : shared / union;
}

/**
 * Resolves a task or phase reference the model wrote to the exact text on the list, or returns
 * undefined to let OmO answer as usual. Only unambiguous near-misses are rewritten: the reference
 * contains the real text or sits inside it (a trimmed or extended copy), or it shares most of its
 * words with exactly one candidate. Anything that could point at two entries is left alone.
 */
export function resolveReference(reference: string, candidates: readonly string[]): string | undefined {
	if (!reference.trim() || candidates.includes(reference)) return undefined;
	const wanted = normalize(reference);
	if (!wanted) return undefined;
	const same = candidates.filter((candidate) => normalize(candidate) === wanted);
	if (same.length > 0) return same.length === 1 ? same[0] : undefined;
	const nested = candidates.filter((candidate) => {
		const have = normalize(candidate);
		return have.length >= 8 && wanted.length >= 8 && (have.includes(wanted) || wanted.includes(have));
	});
	if (nested.length === 1) return nested[0];
	if (nested.length > 1) return undefined;
	const mine = words(reference);
	const scored = candidates.map((candidate) => ({ candidate, score: overlap(mine, words(candidate)) })).sort((a, b) => b.score - a.score);
	const [best, next] = scored;
	if (!best || best.score < 0.6) return undefined;
	return !next || best.score - next.score >= 0.2 ? best.candidate : undefined;
}

export interface TodoFix {
	field: "task" | "phase";
	from: string;
	to: string;
}

/** Rewrites `input.task` / `input.phase` in place when they resolve to exact list text; returns what changed. */
export function fixTodoInput(input: Record<string, unknown>, phases: readonly TodoPhase[]): TodoFix[] {
	const fixes: TodoFix[] = [];
	const tasks = phases.flatMap((phase) => phase.tasks.map((task) => task.content));
	const names = phases.map((phase) => phase.name);
	for (const [field, pool] of [["task", tasks], ["phase", names]] as const) {
		const value = input[field];
		if (typeof value !== "string") continue;
		const exact = resolveReference(value, pool);
		if (exact === undefined) continue;
		input[field] = exact;
		fixes.push({ field, from: value, to: exact });
	}
	return fixes;
}
