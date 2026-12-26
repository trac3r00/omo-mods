/**
 * Compares every OMO session on this machine with what OMO's own engine would send next. Reads only.
 *
 *   bun test/compare-with-omo.ts <folder with node_modules of an omo-ai install> [session id prefix]
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { convertBranch } from "../src/convert.ts";
import { errorText, isRecord, type Json } from "../src/json.ts";
import { listSessions, readSession } from "../src/omo.ts";

interface Engine {
	SessionManager: { open(path: string): { buildSessionContext(): Promise<{ messages: Json[] }> } };
	convertToLlm(messages: Json[]): Json[];
}

interface Replay {
	transformMessages(messages: Json[], model: Json): Json[];
}

const [modules, only = ""] = process.argv.slice(2);
if (!modules) throw new Error("Pass the node_modules folder of an omo-ai install");
const load = (path: string): Promise<unknown> => import(pathToFileURL(join(modules, path)).href);
const engine = (await load("@code-yeongyu/senpi/dist/bundle/index.js")) as Engine;
const replay = (await load("@earendil-works/pi-ai/dist/api/transform-messages.js")) as Replay;
const CLAUDE = { provider: "same", id: "same", api: "anthropic-messages", input: ["text", "image"] };

const blocksOf = (content: unknown): Json[] => (typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content.filter(isRecord) : []);
const imageSize = (block: Json): number => String(block.data ?? (isRecord(block.source) ? block.source.data : "")).length;
const visible = (block: Json): boolean => block.type !== "text" || String(block.text).trim() !== "";
const resultOf = (content: unknown, failed: unknown): string =>
	JSON.stringify(["result", blocksOf(content).filter(visible).map((block) => (block.type === "text" ? block.text : imageSize(block))), failed === true]);

/** OMO adds a reply-language reminder at send time; Claude Code has its own language handling. */
const withoutReminder = (text: string): string => text.replace(/(^|<\/summary>\n\n)Reply language: [^\n]*$/, (_, before: string) => before.trimEnd());

function flatten(message: Json): string[] {
	if (message.role === "toolResult") return [resultOf(message.content, message.isError)];
	return blocksOf(message.content).flatMap((block) => {
		switch (block.type) {
			case "text": {
				const text = withoutReminder(String(block.text));
				return text.trim() ? [JSON.stringify([message.role, text])] : [];
			}
			case "thinking":
			case "redacted_thinking":
				return block.thinkingSignature || block.signature || block.data ? [JSON.stringify([message.role, "thinking", block.thinking ?? ""])] : [];
			case "image":
				return [JSON.stringify([message.role, "image", imageSize(block)])];
			case "tool_result":
				return [resultOf(block.content, block.is_error)];
			case "toolCall":
			case "tool_use":
				return [JSON.stringify([message.role, "call", block.name, block.arguments ?? block.input ?? {}])];
			default:
				return [];
		}
	});
}

async function expected(path: string): Promise<string[]> {
	const context = await engine.SessionManager.open(path).buildSessionContext();
	const messages = engine
		.convertToLlm(context.messages)
		.filter((message) => message.role !== "configurationUpdate")
		.map((message) => (message.api === "anthropic-messages" && String(message.model).startsWith("claude-") ? { ...message, provider: "same", model: "same" } : message));
	return replay.transformMessages(messages, CLAUDE).flatMap(flatten);
}

let same = 0;
const different: string[] = [];
for (const info of listSessions().filter((session) => session.id.startsWith(only))) {
	const { branch } = readSession(info.path);
	if (!branch.some((entry) => entry.type === "message")) continue;
	const { records } = convertBranch(branch, { sessionId: info.id, cwd: info.cwd, version: "0", gitBranch: "", contextBudget: Number.POSITIVE_INFINITY, toolResultsDir: "" });
	const start = Math.max(0, records.findLastIndex((record) => record.subtype === "compact_boundary"));
	const actual = records.slice(start).flatMap((record) => (isRecord(record.message) ? flatten(record.message) : []));
	try {
		const wanted = await expected(info.path);
		const at = wanted.findIndex((block, index) => block !== actual[index]);
		if (at < 0 && wanted.length === actual.length) same++;
		else different.push(`${info.id}: block ${at < 0 ? wanted.length : at} of ${wanted.length}`);
	} catch (error) {
		different.push(`${info.id}: OMO could not open it: ${errorText(error)}`);
	}
}
console.log(`${same} sessions identical, ${different.length} different`);
for (const line of different) console.log(`  ${line}`);
process.exitCode = different.length ? 1 : 0;
