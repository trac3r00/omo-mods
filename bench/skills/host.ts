// One call to the real OmO host in print mode, read from its JSON event stream. Both benches go through here.
import { join } from "node:path";
import { omoAiRoot } from "../../src/shared/paths.ts";

export interface ToolCall { name: string; args: Record<string, unknown> }
export interface HostReply { text: string; model: string; provider?: string; tokens: number; outputTokens: number; turns: number; seconds: number; exitCode: number; tools: ToolCall[]; error?: string }
interface HostLine { type?: string; toolName?: string; args?: Record<string, unknown>; message?: { role?: string; model?: string; provider?: string; content?: { type: string; text?: string }[]; usage?: { totalTokens?: number; output?: number } } }

/** OmO's own skills, so a bench session lists what a real session would also list. */
export function nativeSkillsDir(): string {
	const omo = omoAiRoot();
	if (!omo) throw new Error("OmO was not found; put omo on PATH or set OMO_AI_ROOT");
	return join(omo, "plugin", "skills");
}

/** `tokens` sums what the host reports per assistant message, so context re-sent on a later turn counts again. */
export async function askHost(flags: string[], prompt: string, cwd: string, timeoutMs: number): Promise<HostReply> {
	const started = Date.now();
	const proc = Bun.spawn(["omo", "-p", "--no-session", "--no-skills", "--mode", "json", ...flags, prompt], { cwd, stdout: "pipe", stderr: "ignore", timeout: timeoutMs });
	const reply: HostReply = { text: "", model: "", tokens: 0, outputTokens: 0, turns: 0, seconds: 0, exitCode: 0, tools: [] };
	const take = (line: string): void => {
		if (!line.startsWith("{")) return;
		if (line.startsWith('{"type":"tool_execution_start"')) {
			const event = JSON.parse(line) as HostLine;
			reply.tools.push({ name: event.toolName ?? "", args: event.args ?? {} });
			return;
		}
		if (!line.includes('"message_end"')) return;
		const message = (JSON.parse(line) as HostLine).message;
		if (message?.role !== "assistant") return;
		const text = (message.content ?? []).filter((part) => part.type === "text").map((part) => part.text ?? "").join("\n");
		if (text) reply.text = text;
		reply.provider = message.provider;
		reply.model = message.model ?? reply.model;
		reply.tokens += message.usage?.totalTokens ?? 0;
		reply.outputTokens += message.usage?.output ?? 0;
		reply.turns++;
	};
	const decoder = new TextDecoder();
	let buffer = "";
	for await (const chunk of proc.stdout) {
		buffer += decoder.decode(chunk, { stream: true });
		for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
			take(buffer.slice(0, end));
			buffer = buffer.slice(end + 1);
		}
	}
	take(buffer);
	const code = await proc.exited;
	reply.exitCode = code;
	reply.seconds = Math.round((Date.now() - started) / 1000);
	if (code !== 0 || !reply.text) reply.error = `exit ${code}${reply.text ? "" : ", no answer"}`;
	return reply;
}

export async function hostVersion(): Promise<string> {
	const out = await new Response(Bun.spawn(["omo", "--version"], { stdout: "pipe", stderr: "ignore" }).stdout).text();
	return out.trim().split("\n")[0] ?? "";
}

export async function pool<T, R>(items: T[], width: number, run: (item: T) => Promise<R>): Promise<R[]> {
	const out = new Array<R>(items.length);
	let next = 0;
	await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
		while (next < items.length) {
			const index = next++;
			out[index] = await run(items[index] as T);
		}
	}));
	return out;
}
