import type { BuildSystemPromptOptions, ExtensionAPI } from "@code-yeongyu/senpi";
import { extensionDataDir, resolveAgentDir } from "../../shared/paths.ts";
import { nativePresets, type ModelRef, type Presets } from "../../shared/prompt.ts";
import { loadProfiles, profileFor, type Profile } from "./profiles.ts";

type Options = BuildSystemPromptOptions & { fullToolPrompt?: unknown };
type Part = { name: string; text: string };

/** Replace only a core reproduced by the engine itself. Never cut at a heading in user content. */
function compose(presets: Presets, model: NonNullable<ModelRef>, options: Options, profile: string, live?: string) {
	const { appendSystemPrompt, ...base } = options;
	const input = { selectedTools: [], toolSnippets: {}, promptGuidelines: [], skills: [], contextFiles: [], ...base };
	let core = "";
	const onParts = (parts: Part[]) => {
		core = parts[0]?.name === "core" ? parts[0].text : "";
	};
	const render = { ...input, contextFiles: [], skills: [], onParts };
	if (live !== undefined) {
		const name = presets.resolvePresetName({ modelID: model.id, providerID: model.provider ?? "", name: model.name });
		if (name) presets.buildPreset(name, render);
		if (name && !live.startsWith(core)) presets.buildPreset(name, { ...render, nativeSearchAvailable: true });
		if (!core || !live.startsWith(core)) presets.buildDynamicSystemPrompt(render);
		// On the eval-only surface the native base omits grep's duplicate tool snippet.
		if (core && !live.startsWith(core) && "grep" in input.toolSnippets) {
			const { grep: _grep, ...rest } = input.toolSnippets;
			input.toolSnippets = rest;
			presets.buildDynamicSystemPrompt({ ...render, toolSnippets: rest });
		}
		if (!core || !live.startsWith(core)) return;
	}
	let replacement = "";
	const rebuilt = presets.buildDynamicSystemPrompt({
		...(live === undefined ? input : { ...input, contextFiles: [], skills: [] }),
		corePrompt: ({ toolSection }: { toolSection: string }) => {
			replacement = toolSection ? `${profile}\n\n${toolSection}` : profile;
			return replacement;
		},
	});
	if (!replacement) return;
	if (live === undefined) return appendSystemPrompt ? `${rebuilt}\n\n${appendSystemPrompt}` : rebuilt;
	return replacement + live.slice(core.length);
}

export function registerIntelligence(pi: ExtensionAPI, profiles: ReadonlyMap<Profile, string>, load = nativePresets): void {
	async function render(model: ModelRef, options: Options, live?: string) {
		const id = profileFor(model);
		if (!model || !id || options.customPrompt !== undefined || options.forceSystemPrompt !== undefined) return;
		const profile = profiles.get(id);
		if (!profile || live?.startsWith(profile)) return;
		const presets = await load();
		if (!presets?.buildPreset || !presets.resolvePresetName || !presets.buildDynamicSystemPrompt) return;
		const systemPrompt = compose(presets, model, options, profile, live);
		if (systemPrompt) return { systemPrompt, systemPromptName: `omo-mods:${id}` };
	}
	pi.on("model_select", (event) => render(event.model, event.systemPromptOptions));
	pi.on("before_agent_start", async (event, ctx) => {
		const result = await render(ctx.model, event.systemPromptOptions, event.systemPrompt);
		if (result) return { systemPrompt: result.systemPrompt, systemPromptCache: "stable" };
	}, { previewSafe: true });
}

export default function intelligenceModule(pi: ExtensionAPI): void {
	registerIntelligence(pi, loadProfiles(extensionDataDir(resolveAgentDir())));
}
