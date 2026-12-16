import { isRecord } from "../../shared/data.ts";

export interface ChatMessage {
	role: "user" | "assistant" | "tool" | "note";
	text: string;
	thinking?: string;
	images?: number;
	tools?: Array<{ name: string; summary: string }>;
	toolName?: string;
	isError?: boolean;
	stopReason?: string;
	error?: string;
	model?: string;
	at?: number;
}

const TOOL_TEXT_LIMIT = 1_500;

function blocks(content: unknown): Array<Record<string, unknown>> {
	if (typeof content === "string") return [{ type: "text", text: content }];
	return Array.isArray(content) ? content.filter(isRecord) : [];
}

function textOf(content: unknown): string {
	return blocks(content)
		.filter((b) => b.type === "text" && typeof b.text === "string")
		.map((b) => b.text as string)
		.join("");
}

export function summarizeArgs(args: unknown): string {
	if (!isRecord(args)) return "";
	for (const key of ["command", "path", "file_path", "pattern", "query", "url", "prompt", "description"]) {
		const value = args[key];
		if (typeof value === "string" && value) return value.replace(/\s+/g, " ").slice(0, 140);
	}
	const first = Object.values(args).find((v) => typeof v === "string") as string | undefined;
	return first ? first.replace(/\s+/g, " ").slice(0, 140) : "";
}

export function projectMessage(message: unknown): ChatMessage | undefined {
	if (!isRecord(message)) return undefined;
	const at = typeof message.timestamp === "number" ? message.timestamp : undefined;
	if (message.role === "user") {
		const parts = blocks(message.content);
		const images = parts.filter((b) => b.type === "image").length;
		return { role: "user", text: textOf(message.content), ...(images ? { images } : {}), ...(at ? { at } : {}) };
	}
	if (message.role === "assistant") {
		const parts = blocks(message.content);
		const thinking = parts
			.filter((b) => b.type === "thinking" && typeof b.thinking === "string")
			.map((b) => b.thinking as string)
			.join("\n");
		const tools = parts
			.filter((b) => b.type === "toolCall" && typeof b.name === "string")
			.map((b) => ({ name: b.name as string, summary: summarizeArgs(b.arguments) }));
		return {
			role: "assistant",
			text: textOf(message.content),
			...(thinking ? { thinking } : {}),
			...(tools.length ? { tools } : {}),
			...(typeof message.stopReason === "string" ? { stopReason: message.stopReason } : {}),
			...(typeof message.errorMessage === "string" ? { error: message.errorMessage.slice(0, 600) } : {}),
			...(typeof message.provider === "string" && typeof message.model === "string" ? { model: `${message.provider}/${message.model}` } : {}),
			...(at ? { at } : {}),
		};
	}
	if (message.role === "toolResult") {
		const text = textOf(message.content);
		return {
			role: "tool",
			text: text.length > TOOL_TEXT_LIMIT ? `${text.slice(0, TOOL_TEXT_LIMIT)}\n…` : text,
			...(typeof message.toolName === "string" ? { toolName: message.toolName } : {}),
			...(message.isError === true ? { isError: true } : {}),
			...(at ? { at } : {}),
		};
	}
	if (message.display === true && typeof message.customType === "string") {
		const text = textOf(message.content);
		return text ? { role: "note", text: text.slice(0, 2_000), ...(at ? { at } : {}) } : undefined;
	}
	return undefined;
}

export function projectMessages(messages: readonly unknown[]): ChatMessage[] {
	return messages.map(projectMessage).filter((m): m is ChatMessage => m !== undefined);
}

export interface PaletteEntry {
	name: string;
	description: string;
	kind: "command" | "skill" | "prompt";
	insert: string;
}

export function projectCommands(commands: readonly unknown[]): PaletteEntry[] {
	return commands.filter(isRecord).flatMap((command): PaletteEntry[] => {
		if (typeof command.name !== "string") return [];
		const description = typeof command.description === "string" ? command.description.slice(0, 160) : "";
		if (command.source === "skill") return [{ name: command.name.replace(/^skill:/, ""), description, kind: "skill", insert: `$${command.name} ` }];
		return [{ name: command.name, description, kind: command.source === "prompt" ? "prompt" : "command", insert: `/${command.name} ` }];
	});
}

export type ChatEvent =
	| { type: "text"; delta: string }
	| { type: "thinking"; delta: string }
	| { type: "tool-start"; id: string; name: string; summary: string }
	| { type: "tool-end"; id: string; name: string; isError: boolean; text: string }
	| { type: "message"; message: ChatMessage }
	| { type: "busy" }
	| { type: "idle" }
	| { type: "retry"; attempt: number; maxAttempts: number; error: string }
	| { type: "model"; model: string }
	| { type: "dialog"; dialog: Dialog }
	| { type: "dialog-closed"; id: string }
	| { type: "notice"; level: string; text: string }
	| { type: "commands" }
	| { type: "queue"; count: number };

export type Dialog =
	| { id: string; kind: "confirm"; title: string; message: string }
	| { id: string; kind: "select"; title: string; options: string[] }
	| { id: string; kind: "input" | "editor"; title: string; value: string; placeholder?: string }
	| { id: string; kind: "question"; questions: Array<{ id: string; header: string; question: string; options: Array<{ label: string; description?: string }>; multiSelect: boolean }> };

function projectDialog(event: Record<string, unknown>): Dialog | undefined {
	const id = typeof event.id === "string" ? event.id : undefined;
	const title = typeof event.title === "string" ? event.title : "";
	if (!id) return undefined;
	switch (event.method) {
		case "confirm":
			return { id, kind: "confirm", title, message: typeof event.message === "string" ? event.message : "" };
		case "select":
			return { id, kind: "select", title, options: Array.isArray(event.options) ? event.options.map(String) : [] };
		case "input":
			return { id, kind: "input", title, value: "", ...(typeof event.placeholder === "string" ? { placeholder: event.placeholder } : {}) };
		case "editor":
			return { id, kind: "editor", title, value: typeof event.prefill === "string" ? event.prefill : "" };
		case "question":
			return {
				id,
				kind: "question",
				questions: (Array.isArray(event.questions) ? event.questions : []).filter(isRecord).map((q) => ({
					id: String(q.id ?? ""),
					header: String(q.header ?? ""),
					question: String(q.question ?? ""),
					options: (Array.isArray(q.options) ? q.options : []).filter(isRecord).map((o) => ({ label: String(o.label ?? ""), ...(typeof o.description === "string" ? { description: o.description } : {}) })),
					multiSelect: q.multiSelect === true,
				})),
			};
		default:
			return undefined;
	}
}

export function projectEvent(event: unknown): ChatEvent | undefined {
	if (!isRecord(event)) return undefined;
	switch (event.type) {
		case "message_update": {
			const inner = isRecord(event.assistantMessageEvent) ? event.assistantMessageEvent : {};
			if (inner.type === "text_delta" && typeof inner.delta === "string") return { type: "text", delta: inner.delta };
			if (inner.type === "thinking_delta" && typeof inner.delta === "string") return { type: "thinking", delta: inner.delta };
			return undefined;
		}
		case "message_end": {
			const message = projectMessage(event.message);
			return message ? { type: "message", message } : undefined;
		}
		case "tool_execution_start":
			return { type: "tool-start", id: String(event.toolCallId ?? ""), name: String(event.toolName ?? "tool"), summary: summarizeArgs(event.args) };
		case "tool_execution_end": {
			const result = isRecord(event.result) ? event.result : {};
			const text = textOf(result.content);
			return { type: "tool-end", id: String(event.toolCallId ?? ""), name: String(event.toolName ?? "tool"), isError: event.isError === true, text: text.slice(0, 400) };
		}
		case "agent_start":
			return { type: "busy" };
		case "agent_settled":
			return { type: "idle" };
		case "auto_retry_start":
			return { type: "retry", attempt: Number(event.attempt ?? 0), maxAttempts: Number(event.maxAttempts ?? 0), error: String(event.errorMessage ?? "").slice(0, 300) };
		case "model_changed": {
			const model = isRecord(event.model) ? event.model : {};
			return typeof model.provider === "string" && typeof model.id === "string" ? { type: "model", model: `${model.provider}/${model.id}` } : undefined;
		}
		case "extension_ui_request": {
			if (event.method === "notify") return { type: "notice", level: String(event.notifyType ?? "info"), text: String(event.message ?? "").slice(0, 600) };
			const dialog = projectDialog(event);
			return dialog ? { type: "dialog", dialog } : undefined;
		}
		case "question_resolved":
			return typeof event.id === "string" ? { type: "dialog-closed", id: event.id } : undefined;
		case "continuation_error":
			return { type: "notice", level: "error", text: String(event.errorMessage ?? "").slice(0, 600) };
		case "commands_changed":
			return { type: "commands" };
		case "queue_update": {
			const ordered = Array.isArray(event.ordered) ? event.ordered.length : 0;
			return { type: "queue", count: ordered };
		}
		default:
			return undefined;
	}
}

export function imageFromDataUrl(value: unknown): { type: "image"; data: string; mimeType: string } | undefined {
	if (typeof value !== "string") return undefined;
	const match = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value);
	return match?.[1] && match[2] ? { type: "image", data: match[2], mimeType: match[1] } : undefined;
}
