import { extensionDataDir, resolveAgentDir } from "../../shared/paths.js";
import { isRecord } from "../../shared/data.js";
import { nativePresets } from "../../shared/prompt.js";
import { registerFormal } from "./formal-hook.js";
import { registerOpenEnds } from "./open-ends.js";
import { registerPremiseCheck } from "./premise.js";
import { loadProfiles, profileFor, projectProfile } from "./profiles.js";
/** Replace only a core reproduced by the engine itself. Never cut at a heading in user content. */
function compose(presets, model, options, profile, live) {
    const { appendSystemPrompt, ...base } = options;
    const input = { selectedTools: [], toolSnippets: {}, promptGuidelines: [], skills: [], contextFiles: [], ...base };
    let core = "";
    const onParts = (parts) => {
        core = parts[0]?.name === "core" ? parts[0].text : "";
    };
    const render = { ...input, contextFiles: [], skills: [], onParts };
    const name = presets.resolvePresetName({ modelID: model.id, providerID: model.provider ?? "", name: model.name });
    if (name)
        presets.buildPreset(name, render);
    if (live === undefined) {
        if (!core)
            presets.buildDynamicSystemPrompt(render);
    }
    else {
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
    const intelligence = profile(core);
    let replacement = "";
    const rebuilt = presets.buildDynamicSystemPrompt({
        ...(live === undefined ? input : { ...input, contextFiles: [], skills: [] }),
        corePrompt: ({ toolSection }) => {
            replacement = toolSection ? `${intelligence}\n\n${toolSection}` : intelligence;
            return replacement;
        },
    });
    if (!replacement)
        return;
    if (live === undefined)
        return appendSystemPrompt ? `${rebuilt}\n\n${appendSystemPrompt}` : rebuilt;
    return replacement + live.slice(core.length);
}
/** OmO's todo tool asks for this block by name, but only the native core we replace says what it looks like. */
function handoffGuidance(nativeCore, { selectedTools = [] }) {
    if (!selectedTools.includes("todo"))
        return "";
    const template = /^(?:> )?((?:Ask: \[|\[Outcome so far\]).*\bNext: \[.*)$/m.exec(nativeCore)?.[1];
    return template ? `\nWhen todo says a handoff is due, or a turn that changed something ends, write one plain block, labels as shown, slots in the user's language: ${template} Now/Next repeat todo labels; do that Next in the same response.` : "";
}
function sessionGuidance(pi, { selectedTools = [] }, defaults) {
    const tips = [];
    if (defaults && selectedTools.includes("todo"))
        tips.push("Multistep: one active todo; close on proof.");
    if (defaults && selectedTools.includes("task"))
        tips.push("Delegate substantial independent work with owner, goal and check.");
    if (defaults && selectedTools.includes("apply_patch"))
        tips.push("Group related edits in one separate apply_patch.");
    if (!selectedTools.includes("eval"))
        return tips.map(tip => `\n${tip}`).join("");
    if (defaults)
        tips.push("Eval: one step per cell. Send {summary, language, code} together; summary is a one-line progress update. Use parallel() for independent reads/checks; process locally and retain errors. After idle or restart check globals and restore only missing state. Python result[\"text\"]; JS result.text, await helpers including tool_schema(), Bun.$.nothrow() for expected exits.");
    const tools = pi.getAllTools?.() ?? [];
    const schema = tools.find(tool => tool.name === "monitor")?.parameters;
    if (defaults && schema) {
        tips.push("Long jobs: check tool.monitor filters and timeout_ms against its schema. Yield when only watched work remains; never poll or sleep.");
        if (tools.some(tool => tool.name === "bash") && selectedTools.includes("kill_bash")) {
            tips.push("Beyond the limit start background bash, confirm start and watch separately. Stop owned jobs with kill_bash({bash_id}).");
        }
    }
    const timeout = isRecord(schema) && isRecord(schema.properties) ? schema.properties.timeout_ms : undefined;
    const maximum = isRecord(timeout) ? timeout.maximum : undefined;
    if (typeof maximum === "number" && Number.isSafeInteger(maximum) && maximum > 0) {
        tips.push(`This session: monitor timeout_ms <= ${maximum}.`);
    }
    return tips.map(tip => `\n${tip}`).join("");
}
export function registerIntelligence(pi, profiles, load = nativePresets, notes) {
    async function render(model, options, trusted, live) {
        if (!model?.id.trim() || options.customPrompt !== undefined || options.forceSystemPrompt !== undefined)
            return;
        const id = profileFor(model) ?? "common";
        const base = profiles.get(id);
        if (!base)
            return;
        const profile = trusted ? projectProfile(base, options.cwd) : base;
        if (live?.startsWith(profile))
            return;
        const presets = await load();
        if (!presets?.buildPreset || !presets.resolvePresetName || !presets.buildDynamicSystemPrompt)
            return;
        const defaults = profiles.defaultCore === true;
        const guidance = sessionGuidance(pi, options, defaults);
        const systemPrompt = compose(presets, model, options, core => profile + (defaults ? handoffGuidance(core, options) : "") + guidance, live);
        if (!systemPrompt)
            return;
        // Selection handlers return whole prompts, not a pipeline. Turn hooks chain normally.
        return {
            systemPrompt: live === undefined && id === "common" && notes ? notes(systemPrompt, model, options) : systemPrompt,
            systemPromptName: `omo-mods:${id}`,
        };
    }
    pi.on("model_select", (event, ctx) => render(event.model, event.systemPromptOptions, ctx?.isProjectTrusted?.() === true));
    pi.on("before_agent_start", async (event, ctx) => {
        const result = await render(ctx.model, event.systemPromptOptions, ctx.isProjectTrusted?.() === true, event.systemPrompt);
        if (result)
            return { systemPrompt: result.systemPrompt, systemPromptCache: "stable" };
    }, { previewSafe: true });
}
export default function intelligenceModule(pi, notes) {
    registerIntelligence(pi, loadProfiles(extensionDataDir(resolveAgentDir())), nativePresets, notes);
    registerFormal(pi);
    registerPremiseCheck(pi);
    registerOpenEnds(pi);
}
