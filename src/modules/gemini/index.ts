import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";

type Variant = keyof typeof NOTES;
type ModelRef = { id: string; upstreamModelId?: string } | undefined;
type Build = (options: Record<string, unknown>) => string;
type PromptOptions = Partial<Record<"customPrompt" | "appendSystemPrompt" | "cwd", string>> & Partial<Record<"selectedTools" | "toolSnippets" | "promptGuidelines" | "contextFiles" | "skills" | "surface", unknown>>;

const MARKER = "<omo-mods-gemini>";
const PRESETS = "@code-yeongyu/senpi/prompt-presets";

let native: Promise<Build | undefined> | undefined;

/**
 * The engine's public renderer of its base prompt. Only the engine's extension loader resolves this name, so it is
 * imported through a variable (a `paths` entry for its types would redirect the real import under Bun) and is absent
 * in tests and on engines that predate the export.
 */
function nativeBuild(): Promise<Build | undefined> {
	return native ??= import(PRESETS).then((module: { buildDynamicSystemPrompt?: Build }) => module.buildDynamicSystemPrompt, () => undefined);
}

// Adapted from per-model prompts in a 2026-12-08 research pass over Reddit, X and Google's Gemini 4 guides; none of
// it is benchmarked. Each note keeps only what the session's own prompt does not already say, worded to agree with
// it: Gemini 4 spends thinking tokens on rules that conflict and tends to follow the older one. A role, an output
// format, or "ask every question before starting" would conflict, so they are left out.
const NOTES = {
	hydrogen: `- State a command, build or test result only when its output is in this conversation. For anything you did not run or did not see, write "not verified".
- When the user limits a request to one step, that step is the stop condition. Finish it and stop: do not start the next step, and do not answer a question you asked the user.`,
	neon: `- When the user pushes back, recheck your reasoning against what they said. If they gave no fact you missed, keep your assessment and say why. If they did, change only the part that fact affects and name the fact. Keeping an assessment is not refusing: the work is still done the user's way.
- Before changing one part of a plan, check the change against the constraints already stated, and say what it keeps and what it drops.`,
	carbon: `- Before long work, name the check that will prove the result (a test, a script or a command) and run it once to record the starting state. Work until that check passes.
- End every turn with a written answer, even when the work is unfinished: what is done, the evidence for it, and what is left. A long run that ends without an answer has failed.`,
} as const;

/** Matches the model under any provider's spelling (`agy/gemini-4-carbon`, `google/gemini-4-neon`, `gemini-4-neon-fast`). */
export function geminiVariant(model: ModelRef): Variant | undefined {
	const match = /(?<![a-z0-9])gemini-4-(hydrogen|neon|carbon)(?![a-z0-9])/.exec(`${model?.id ?? ""} ${model?.upstreamModelId ?? ""}`.toLowerCase());
	return match?.[1] as Variant | undefined;
}

export function geminiPrompt(systemPrompt: string, model: ModelRef): string {
	const variant = geminiVariant(model);
	if (!variant || systemPrompt.includes(MARKER)) return systemPrompt;
	const name = `${variant[0]?.toUpperCase()}${variant.slice(1)}`;
	return `${systemPrompt}\n\n${MARKER}\nNotes for Gemini 4 ${name}. They sharpen the rules above and never replace them.\n${NOTES[variant]}\n</omo-mods-gemini>`;
}

/**
 * What OmO prints as "optimized system prompt applied" on a switch to one of these models. The engine announces a
 * named prompt only when it differs from the one in use, which right after a start or a switch is its plain base
 * prompt. So this returns that base prompt with the note, rendered from the same options the engine's presets use.
 * Every turn is still composed from the live base prompt by `before_agent_start`.
 */
export async function geminiSwitch(event: { model: ModelRef; systemPromptOptions?: PromptOptions }, cwd: string, load: () => Promise<Build | undefined> = nativeBuild): Promise<{ systemPrompt?: string; systemPromptName: string } | undefined> {
	const variant = geminiVariant(event.model);
	const options = event.systemPromptOptions ?? {};
	if (!variant || options.customPrompt) return undefined;
	const systemPromptName = `gemini-4-${variant}`;
	const build = await load();
	if (!build) return { systemPromptName };
	const { selectedTools, toolSnippets, promptGuidelines, contextFiles, skills, surface } = options;
	const core = build({ cwd: options.cwd ?? cwd, selectedTools, toolSnippets, promptGuidelines, contextFiles, skills, surface });
	return { systemPrompt: geminiPrompt(options.appendSystemPrompt ? `${core}\n\n${options.appendSystemPrompt}` : core, event.model), systemPromptName };
}

export default function geminiModule(pi: ExtensionAPI, _hub: Hub): void {
	pi.on("model_select", (event, ctx) => geminiSwitch(event, ctx.cwd));
	pi.on("before_agent_start", (event, ctx) => {
		if (event.systemPromptOptions?.customPrompt) return undefined;
		const systemPrompt = geminiPrompt(event.systemPrompt, ctx.model);
		return systemPrompt === event.systemPrompt ? undefined : { systemPrompt, systemPromptCache: "stable" };
	}, { previewSafe: true });
}
