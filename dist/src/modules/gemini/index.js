import { nativePresets } from "../../shared/prompt.js";
function hasOverride(options) {
    return options?.customPrompt !== undefined || options?.forceSystemPrompt !== undefined;
}
const MARKER = "<omo-mods-gemini>";
// Adapted from per-model prompts in a 2026-12-08 research pass over Reddit, X and Google's Gemini 4 guides; none of
// it is benchmarked. Each note keeps only what the session's own prompt does not already say, worded to agree with
// it: Gemini 4 spends thinking tokens on rules that conflict and tends to follow the older one. A role, an output
// format, or "ask every question before starting" would conflict, so they are left out.
const NOTES = {
    hydrogen: `Say "not verified" unless you ran the check and saw its output here. A suggested next step isn't part of the request. Stop at the requested step. Never answer for the user.`,
    neon: `Recheck objections. Name any missed fact and revise only affected claims; otherwise explain your position and still follow the user's direction. Check plan changes against constraints; state what's kept or dropped.`,
    carbon: `Before long work name and run a baseline check. Recheck the same outcome after changes; don't weaken the check. Report results, evidence and remaining work when the requested format permits.`,
};
/** Matches the model under any provider's spelling (`agy/gemini-4-carbon`, `google/gemini-4-neon`, `gemini-4-neon-fast`). */
export function geminiVariant(model) {
    const match = /(?<![a-z0-9])gemini-4-(hydrogen|neon|carbon)(?![a-z0-9])/.exec(`${model?.id ?? ""} ${model?.upstreamModelId ?? ""}`.toLowerCase());
    return match?.[1];
}
export function geminiPrompt(systemPrompt, model) {
    const variant = geminiVariant(model);
    if (!variant || systemPrompt.includes(MARKER))
        return systemPrompt;
    return `${systemPrompt}\n\n${MARKER}\nSupplement only: ${NOTES[variant]}\n</omo-mods-gemini>`;
}
/**
 * What OmO prints as "optimized system prompt applied" on a switch to one of these models. The engine announces a
 * named prompt only when it differs from the one in use, which right after a start or a switch is its plain base
 * prompt. So this returns that base prompt with the note, rendered from the same options the engine's presets use.
 * Every turn is still composed from the live base prompt by `before_agent_start`.
 */
export async function geminiSwitch(event, cwd, load = async () => (await nativePresets())?.buildDynamicSystemPrompt) {
    const variant = geminiVariant(event.model);
    const options = event.systemPromptOptions ?? {};
    if (!variant || hasOverride(options))
        return undefined;
    const systemPromptName = `gemini-4-${variant}`;
    const build = await load();
    if (!build)
        return { systemPromptName };
    const { selectedTools, toolSnippets, promptGuidelines, contextFiles, skills, surface } = options;
    const core = build({ cwd: options.cwd ?? cwd, selectedTools, toolSnippets, promptGuidelines, contextFiles, skills, surface });
    return { systemPrompt: geminiPrompt(options.appendSystemPrompt ? `${core}\n\n${options.appendSystemPrompt}` : core, event.model), systemPromptName };
}
export default function geminiModule(pi, _hub, profileFor) {
    // When Intelligence is enabled it composes the switch prompt including these notes.
    pi.on("model_select", (event, ctx) => profileFor ? undefined : geminiSwitch(event, ctx.cwd));
    pi.on("before_agent_start", (event, ctx) => {
        if (hasOverride(event.systemPromptOptions) || profileFor?.(ctx.model))
            return undefined;
        const systemPrompt = geminiPrompt(event.systemPrompt, ctx.model);
        return systemPrompt === event.systemPrompt ? undefined : { systemPrompt, systemPromptCache: "stable" };
    }, { previewSafe: true });
}
