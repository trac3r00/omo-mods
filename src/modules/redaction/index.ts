import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import { patchTargets } from "../../shared/harness.ts";
import { health } from "../../shared/health.ts";
import { KnownSecrets, Redactor } from "./redact.ts";

const WRITERS = new Set(["edit", "write", "apply_patch", "bash", "powershell", "eval", "bash_input"]);

const NOTE = "\n\n[omo-mods hid secret values above. The real ones are unchanged where they are stored: use them by variable name or read them inside a command without printing them. Never write a [REDACTED:...] marker back.]";

const MARKER = /\[REDACTED:[\w-]+\]/g;
const MAX_CHECKED_BYTES = 8 * 1024 * 1024;

/** Empty for a file this cannot check, so a marker aimed at it counts as new and the call is refused. */
function currentText(path: string): string {
	try {
		const info = statSync(path);
		return info.isFile() && info.size <= MAX_CHECKED_BYTES ? readFileSync(path, "utf8") : "";
	} catch {
		return "";
	}
}

function plainText(content: string | readonly { type: string; text?: string }[]): string {
	return typeof content === "string" ? content : content.map((part) => part.text ?? "").join("\n");
}

function targets(tool: string, input: Record<string, unknown>, cwd: string): string[] {
	if (tool === "apply_patch") return patchTargets(input, cwd).map(({ path }) => path);
	return typeof input.path === "string" ? [resolve(cwd, input.path)] : [];
}

export default function redactionModule(pi: ExtensionAPI, _hub?: unknown, known = new KnownSecrets()): void {
	const shown = new Set<string>();
	const reported = new Set<string>();
	const redactor = (cwd: string): Redactor => {
		const next = new Redactor(known.for(cwd));
		for (const [path, error] of known.problems) {
			if (!reported.has(path) && (error as NodeJS.ErrnoException).code !== "ENOENT") health.recordError("redaction: read .env", error);
			reported.add(path);
		}
		return next;
	};

	pi.on("session_start", () => shown.clear());

	pi.on("message_end", (event, ctx) => {
		const { message } = event;
		if (message.role !== "custom" && message.role !== "toolResult") return undefined;
		const redact = redactor(ctx.cwd);
		const clean = redact.deep(message);
		if (clean === message) return undefined;
		for (const marker of redact.markers) shown.add(marker);
		if (clean.role !== "toolResult" || clean.content === message.content) return { message: clean };
		return { message: { ...clean, content: [...clean.content, { type: "text" as const, text: NOTE }] } };
	});

	pi.on("context", async (event, ctx) => {
		for (const message of event.messages) {
			if (message.role !== "user" && message.role !== "toolResult") continue;
			const text = plainText(message.content);
			if (message.role === "user" || text.endsWith(NOTE)) for (const [marker] of text.matchAll(MARKER)) shown.add(marker);
		}
		const redact = redactor(ctx.cwd);
		const cleaned = event.messages.map((message) => message.role === "custom" || message.role === "user" ? redact.deep(message) : message);
		if (!redact.markers.size) return undefined;
		const branch = await ctx.sessionManager.getBranch();
		const notices = new Set(branch.flatMap((entry) => entry.type === "custom_message" ? [plainText(entry.content)] : []));
		const messages = event.messages.map((message, at) => message.role === "user" && !notices.has(plainText(message.content)) ? message : cleaned[at] ?? message);
		if (messages.every((message, at) => message === event.messages[at])) return undefined;
		for (const marker of redact.markers) shown.add(marker);
		return { messages };
	});

	pi.on("tool_call", (event, ctx) => {
		if (!shown.size || !WRITERS.has(event.toolName)) return undefined;
		const input = event.input as Record<string, unknown>;
		const text = JSON.stringify(input);
		const used = [...shown].filter((marker) => text.includes(marker));
		if (!used.length) return undefined;
		const files = targets(event.toolName, input, ctx.cwd).map(currentText);
		const added = used.filter((marker) => !files.some((body) => body.includes(marker)));
		if (!added.length) return undefined;
		return { block: true, reason: `omo-mods: ${added.join(", ")} stands for a secret that was hidden from you, so this call would replace or lose the real value. Change only the other lines, or copy the value inside a command by its variable name.` };
	});
}
