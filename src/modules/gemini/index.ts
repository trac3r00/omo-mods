import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";
import { hasOwnBlock, nativePresets, type Build, type ModelRef, type UserText } from "../../shared/prompt.ts";
import { promptIdentity } from "../intelligence/profiles.ts";

type Variant = keyof typeof NOTES;
type PromptOptions = UserText & Partial<Record<"customPrompt" | "forceSystemPrompt" | "cwd", string>> & Partial<Record<"selectedTools" | "toolSnippets" | "promptGuidelines" | "skills" | "surface", unknown>>;

function hasOverride(options?: PromptOptions): boolean {
	return options?.customPrompt !== undefined || options?.forceSystemPrompt !== undefined;
}

const NOTES = {
	hydrogen: `Mark results you haven't verified in the requested language and format. A suggested next step isn't authorization. Stop at the requested step; never answer for the user.`,
	neon: `Honor changed goals. Check factual objections against evidence; correct affected claims or explain disagreement. State which constraints a changed plan keeps or drops.`,
	carbon: `For authorized changes with a meaningful baseline, compare the same outcome before and after without weakening the check. Don't execute a plan-only request. Report evidence and remaining work when the format permits.`,
} as const;

/** Matches the model under any provider's spelling (`agy/gemini-4-carbon`, `google/gemini-4-neon`, `gemini-4-neon-fast`). */
export function geminiVariant(model: ModelRef): Variant | undefined {
	switch (promptIdentity(model)) {
		case "gemini-4-carbon": return "carbon";
		case "gemini-4-hydrogen": return "hydrogen";
		case "gemini-4-neon": return "neon";
		default: return undefined;
	}
}

export function geminiPrompt(systemPrompt: string, model: ModelRef, options?: UserText): string {
	const variant = geminiVariant(model);
	if (!variant) return systemPrompt;
	const block = `<omo-mods-gemini>\nSupplement only: ${NOTES[variant]}\n</omo-mods-gemini>`;
	return hasOwnBlock(systemPrompt, block, options) ? systemPrompt : `${systemPrompt}\n\n${block}`;
}

/**
 * What OmO prints as "optimized system prompt applied" on a switch to one of these models. The engine announces a
 * named prompt only when it differs from the one in use, which right after a start or a switch is its plain base
 * prompt. So this returns that base prompt with the note, rendered from the same options the engine's presets use.
 * Every turn is still composed from the live base prompt by `before_agent_start`.
 */
export async function geminiSwitch(event: { model: ModelRef; systemPromptOptions?: PromptOptions }, cwd: string, load: () => Promise<Build | undefined> = async () => (await nativePresets())?.buildDynamicSystemPrompt): Promise<{ systemPrompt?: string; systemPromptName: string } | undefined> {
	const variant = geminiVariant(event.model);
	const options = event.systemPromptOptions ?? {};
	if (!variant || hasOverride(options)) return undefined;
	const systemPromptName = `gemini-4-${variant}`;
	const build = await load();
	if (!build) return { systemPromptName };
	const { selectedTools, toolSnippets, promptGuidelines, contextFiles, skills, surface } = options;
	const core = build({ cwd: options.cwd ?? cwd, selectedTools, toolSnippets, promptGuidelines, contextFiles, skills, surface });
	return { systemPrompt: geminiPrompt(options.appendSystemPrompt ? `${core}\n\n${options.appendSystemPrompt}` : core, event.model, options), systemPromptName };
}

export default function geminiModule(pi: ExtensionAPI, _hub: Hub, profileFor?: (model: ModelRef) => string | undefined): void {
	// When Intelligence is enabled it composes the switch prompt including these notes.
	pi.on("model_select", (event, ctx) => profileFor ? undefined : geminiSwitch(event, ctx.cwd));
	pi.on("before_agent_start", (event, ctx) => {
		if (hasOverride(event.systemPromptOptions) || profileFor?.(ctx.model)) return undefined;
		const systemPrompt = geminiPrompt(event.systemPrompt, ctx.model, event.systemPromptOptions);
		return systemPrompt === event.systemPrompt ? undefined : { systemPrompt, systemPromptCache: "stable" };
	}, { previewSafe: true });
}
