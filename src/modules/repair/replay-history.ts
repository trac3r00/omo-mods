import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { HotfixEdit, HotfixTarget } from "./hotfix.ts";

// These are the emitted names in this release, not a pattern for future builds.
export const replayVersion = "2026.12.14-5";
function replay(message = "message", text = "text"): HotfixEdit {
	const before = `function describeReplayHistory(${message}){return ${message}.content.some(block=>block.type==="text"&&block.text.includes(replayMarker))?{...${message},content:${message}.content.map(block=>{if(block.type!=="text")return block;let ${text}=describeReplayText(block.text);return ${text}===block.text?block:{type:"text",${text === "text" ? "text" : `text:${text}`}}})}:${message}}`;
	const after = before.replace('block.type==="text"&&block.text.includes(replayMarker)',
		'block.type==="thinking"&&typeof block.thinking!=="string"||block.type==="text"&&(typeof block.text!=="string"||block.text.includes(replayMarker))')
		.replace('if(block.type!=="text")return block;',
			'if(block.type==="thinking"&&typeof block.thinking!=="string")return{...block,thinking:""};if(block.type!=="text")return block;if(typeof block.text!=="string")return{...block,text:""};');
	return { before, after };
}

function estimate(chars: string, suffix: string): HotfixEdit {
	const before = `block.type==="text"?${chars}+=block.text.length:block.type==="thinking"?${chars}+=block.thinking.length:block.type==="toolCall"${suffix}`;
	return { before, after: before.replaceAll(/block\.(text|thinking)\.length/g, '(typeof block.$1==="string"?block.$1.length:0)') };
}

const input: HotfixEdit = {
	before: 'block.type==="text"?block.text.length:ESTIMATED_IMAGE_CHARS',
	after: 'block.type==="text"?(typeof block.text==="string"?block.text.length:0):ESTIMATED_IMAGE_CHARS',
};
const compact = estimate("chars", "&&(chars+=block.name.length+safeJsonStringify");
const weighted = estimate("chars", "&&(chars+=block.name.length+weightedChars");
const assistant = estimate("chars", "?chars+=");

function render(message: string, options: string): HotfixEdit {
	const start = `function createAssistantRenderDescriptors(${message},${options}){let descriptors=[];`;
	const next = `${message}.content.some`;
	// Preserve block positions (thinking toggles) and never mutate the saved assistant turn.
	return {
		before: start + next,
		after: `${start}if(${message}.content.some(b=>b.type==="text"&&typeof b.text!=="string"||b.type==="thinking"&&typeof b.thinking!=="string"))${message}={...${message},content:${message}.content.map(b=>b.type==="text"&&typeof b.text!=="string"?{...b,text:""}:b.type==="thinking"&&typeof b.thinking!=="string"?{...b,thinking:""}:b)};${next}`,
	};
}

const bundles: Record<string, HotfixEdit[]> = {
	"chunk-4S6ECS6I.js": [replay(), input, assistant],
	"chunk-ZNB4TWZC.js": [compact],
	"chunk-666LPNCU.js": [weighted],
	"chunk-RMOMDB3N.js": [render("message", "options")],
	"bedrock-converse-stream.js": [replay(), input, estimate("chars2", "?chars2+=")],
	"session-worker.js": [replay("message3", "text11"), input, assistant, compact, weighted, render("message3", "options2")],
};

const modules: Record<string, HotfixEdit[]> = {
	"replay-header.js": [
		{
			before: 'block.type === "text" && block.text.includes(replayMarker)',
			after: '(block.type === "thinking" && typeof block.thinking !== "string") || (block.type === "text" && (typeof block.text !== "string" || block.text.includes(replayMarker)))',
		},
		{
			before: 'content: message.content.map((block) => {\n            if (block.type !== "text")\n                return block;',
			after: `content: message.content.map((block) => {
            if (block.type === "thinking" && typeof block.thinking !== "string")
                return { ...block, thinking: "" };
            if (block.type === "text" && typeof block.text !== "string")
                return { ...block, text: "" };
            if (block.type !== "text")
                return block;`,
		},
	],
	"estimate.js": [
		'block.type === "text" ? block.text.length : ESTIMATED_IMAGE_CHARS',
		"chars += block.text.length;",
		"chars += block.thinking.length;",
	].map((before) => ({ before, after: before.replaceAll(/block\.(text|thinking)\.length/g, '(typeof block.$1 === "string" ? block.$1.length : 0)') })),
};

function matches(root: string, name: string): boolean {
	const path = join(root, "package.json");
	if (!existsSync(path)) return false;
	const pkg = JSON.parse(readFileSync(path, "utf8")) as { name?: string; version?: string };
	return pkg.name === `@code-yeongyu/${name}` && pkg.version === replayVersion;
}

export function replayTargets(root: string): HotfixTarget[] {
	if (!matches(root, "senpi")) return [];
	const targets = Object.entries(bundles).map(([name, edits]) => ({ path: join(root, "dist/bundle/chunks", name), edits }));
	// Snapshots nest codemode; package managers may put it beside the installed engine.
	const hosts = [root, join(root, "node_modules/@code-yeongyu/senpi-codemode")];
	if (basename(dirname(root)) === "@code-yeongyu" && basename(root) === "senpi") hosts.push(join(dirname(root), "senpi-codemode"));
	for (const host of hosts) {
		if (host !== root && !matches(host, "senpi-codemode")) continue;
		const ai = join(host, "node_modules/@earendil-works/pi-ai");
		if (!matches(ai, "senpi-ai")) continue;
		for (const [name, edits] of Object.entries(modules)) targets.push({ path: join(ai, "dist/utils", name), edits });
	}
	return targets;
}
