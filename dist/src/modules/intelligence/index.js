import { extensionDataDir, resolveAgentDir } from "../../shared/paths.js";
import { isRecord } from "../../shared/data.js";
import { nativePresets } from "../../shared/prompt.js";
import { registerFormal } from "./formal-hook.js";
import { registerPremiseCheck } from "./premise.js";
import { loadProfiles, profileFor } from "./profiles.js";
/** Replace only a core reproduced by the engine itself. Never cut at a heading in user content. */
function compose(presets, model, options, profile, live) {
    const { appendSystemPrompt, ...base } = options;
    const input = { selectedTools: [], toolSnippets: {}, promptGuidelines: [], skills: [], contextFiles: [], ...base };
    let core = "";
    const onParts = (parts) => {
        core = parts[0]?.name === "core" ? parts[0].text : "";
    };
    const render = { ...input, contextFiles: [], skills: [], onParts };
    if (live !== undefined) {
        const name = presets.resolvePresetName({ modelID: model.id, providerID: model.provider ?? "", name: model.name });
        if (name)
            presets.buildPreset(name, render);
        if (name && !live.startsWith(core))
            presets.buildPreset(name, { ...render, nativeSearchAvailable: true });
        if (!core || !live.startsWith(core))
            presets.buildDynamicSystemPrompt(render);
        // On the eval-only surface the native base omits grep's duplicate tool snippet.
        if (core && !live.startsWith(core) && "grep" in input.toolSnippets) {
            const { grep: _grep, ...rest } = input.toolSnippets;
            input.toolSnippets = rest;
            presets.buildDynamicSystemPrompt({ ...render, toolSnippets: rest });
        }
        if (!core || !live.startsWith(core))
            return;
    }
    let replacement = "";
    const rebuilt = presets.buildDynamicSystemPrompt({
        ...(live === undefined ? input : { ...input, contextFiles: [], skills: [] }),
        corePrompt: ({ toolSection }) => {
            replacement = toolSection ? `${profile}\n\n${toolSection}` : profile;
            return replacement;
        },
    });
    if (!replacement)
        return;
    if (live === undefined)
        return appendSystemPrompt ? `${rebuilt}\n\n${appendSystemPrompt}` : rebuilt;
    return replacement + live.slice(core.length);
}
function monitorLimit(pi, options) {
    if (!options.selectedTools?.includes("eval"))
        return "";
    const schema = pi.getAllTools?.().find(tool => tool.name === "monitor")?.parameters;
    const timeout = isRecord(schema) && isRecord(schema.properties) ? schema.properties.timeout_ms : undefined;
    const maximum = isRecord(timeout) ? timeout.maximum : undefined;
    return typeof maximum === "number" && Number.isSafeInteger(maximum) && maximum > 0
        ? `\nThis session: monitor timeout_ms <= ${maximum}. For longer jobs, use background bash and a separate watch.`
        : "";
}
export function registerIntelligence(pi, profiles, load = nativePresets, notes) {
    async function render(model, options, live) {
        if (!model?.id.trim() || options.customPrompt !== undefined || options.forceSystemPrompt !== undefined)
            return;
        const id = profileFor(model) ?? "common";
        const profile = profiles.get(id);
        if (!profile || live?.startsWith(profile))
            return;
        const presets = await load();
        if (!presets?.buildPreset || !presets.resolvePresetName || !presets.buildDynamicSystemPrompt)
            return;
        const systemPrompt = compose(presets, model, options, profile + monitorLimit(pi, options), live);
        if (!systemPrompt)
            return;
        // Selection handlers return whole prompts, not a pipeline. Turn hooks chain normally.
        return {
            systemPrompt: live === undefined && id === "common" && notes ? notes(systemPrompt, model) : systemPrompt,
            systemPromptName: `omo-mods:${id}`,
        };
    }
    pi.on("model_select", (event) => render(event.model, event.systemPromptOptions));
    pi.on("before_agent_start", async (event, ctx) => {
        const result = await render(ctx.model, event.systemPromptOptions, event.systemPrompt);
        if (result)
            return { systemPrompt: result.systemPrompt, systemPromptCache: "stable" };
    }, { previewSafe: true });
}
export default function intelligenceModule(pi, notes) {
    registerIntelligence(pi, loadProfiles(extensionDataDir(resolveAgentDir())), nativePresets, notes);
    registerFormal(pi);
    registerPremiseCheck(pi);
}
