import type { ExtensionAPI } from "@code-yeongyu/senpi";

export type ModelRef = { id: string; provider?: string; name?: string; upstreamModelId?: string } | undefined;
export type Build = (options: Record<string, unknown>) => string;
export interface Presets {
	buildDynamicSystemPrompt: Build;
	buildPreset(name: string, options: Record<string, unknown>): { prompt: string };
	resolvePresetName(input: { providerID: string; modelID: string; name?: string }): string | undefined;
}

// Only the extension loader resolves this package. A tsconfig path would override it under Bun.
const PRESETS = "@code-yeongyu/senpi/prompt-presets";
let native: Promise<Presets | undefined> | undefined;

export function nativePresets(): Promise<Presets | undefined> {
	return native ??= import(PRESETS).catch(() => undefined);
}

export function staticPrompt(pi: ExtensionAPI, transform: (prompt: string) => string): void {
	pi.on("before_agent_start", (event) => {
		const systemPrompt = transform(event.systemPrompt);
		return systemPrompt === event.systemPrompt ? undefined : { systemPrompt, systemPromptCache: "stable" };
	}, { previewSafe: true });
}
