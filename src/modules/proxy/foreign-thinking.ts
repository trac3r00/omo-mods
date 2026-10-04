/**
 * After a fallback switches a chat to another model, the engine replays the earlier model's
 * reasoning to the new one as plain assistant text. The new model then reads pages of
 * "its own" visible reasoning and starts writing its reasoning as answer text (the UI shows
 * thinking as white output), and every request carries that reasoning as billable input.
 *
 * Dropping reasoning that another model produced keeps the visible conversation intact and
 * leaves same-model replay exactly as the engine does it.
 */

export interface ModelRef {
	provider: string;
	id: string;
}

interface AssistantLike {
	role: "assistant";
	provider?: unknown;
	model?: unknown;
	content?: unknown;
}

function isForeignAssistant(message: unknown, target: ModelRef): message is AssistantLike & { content: unknown[] } {
	if (typeof message !== "object" || message === null) return false;
	const candidate = message as AssistantLike;
	if (candidate.role !== "assistant" || !Array.isArray(candidate.content)) return false;
	if (typeof candidate.provider !== "string" || typeof candidate.model !== "string") return false;
	return candidate.provider !== target.provider || candidate.model !== target.id;
}

function isThinking(block: unknown): boolean {
	return typeof block === "object" && block !== null && (block as { type?: unknown }).type === "thinking";
}

/** Returns a new message list without other models' thinking, or undefined when nothing changes. */
export function dropForeignThinking<T>(messages: readonly T[], target: ModelRef | undefined): T[] | undefined {
	if (!target) return undefined;
	let changed = false;
	const next = messages.map((message) => {
		if (!isForeignAssistant(message, target) || !message.content.some(isThinking)) return message;
		changed = true;
		return { ...message, content: message.content.filter((block) => !isThinking(block)) } as T;
	});
	return changed ? next : undefined;
}
