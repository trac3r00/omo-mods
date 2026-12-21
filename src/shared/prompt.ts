import type { BuildSystemPromptOptions, ExtensionAPI } from "@code-yeongyu/senpi";

export type ModelRef = { id: string; provider?: string; name?: string; upstreamModelId?: string } | undefined;
export type Build = (options: Record<string, unknown>) => string;
export interface Presets {
	buildDynamicSystemPrompt: Build;
	buildPreset(name: string, options: Record<string, unknown>): { prompt: string };
	resolvePresetName(input: { providerID: string; modelID: string; name?: string }): string | undefined;
}

export type UserText = { appendSystemPrompt?: string; contextFiles?: ReadonlyArray<{ content: string }> };

export function userTexts({ appendSystemPrompt, contextFiles = [] }: UserText): string[] {
	return [appendSystemPrompt, ...contextFiles.map((file) => file.content)].filter((text): text is string => !!text);
}

const occurrences = (text: string, part: string) => text.split(part).length - 1;

export function hasOwnBlock(prompt: string, block: string, options?: UserText): boolean {
	if (!prompt.includes(block)) return false;
	if (!options) return prompt.endsWith(block);
	const quoted = userTexts(options).reduce((sum, text) => sum + (prompt.includes(text) ? occurrences(text, block) : 0), 0);
	return occurrences(prompt, block) > quoted;
}

// Only the extension loader resolves this package. A tsconfig path would override it under Bun.
const PRESETS = "@code-yeongyu/senpi/prompt-presets";
let native: Promise<Presets | undefined> | undefined;

export function nativePresets(): Promise<Presets | undefined> {
	return native ??= import(PRESETS).catch(() => undefined);
}

export function staticPrompt(pi: ExtensionAPI, transform: (prompt: string, options: BuildSystemPromptOptions) => string): void {
	pi.on("before_agent_start", (event) => {
		const systemPrompt = transform(event.systemPrompt, event.systemPromptOptions);
		return systemPrompt === event.systemPrompt ? undefined : { systemPrompt, systemPromptCache: "stable" };
	}, { previewSafe: true });
}
