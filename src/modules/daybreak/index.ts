import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Provider } from "@earendil-works/pi-ai";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { engineEntryCandidates } from "../../shared/engine.ts";
import { applyDaybreak, withDaybreak } from "./runtime.ts";

export default async function daybreakModule(pi: ExtensionAPI): Promise<void> {
	const entry = engineEntryCandidates().find((candidate) => existsSync(candidate));
	if (!entry) throw new Error("could not find the OmO engine for Daybreak");
	const require = createRequire(entry);
	const root = (require.resolve.paths("@earendil-works/pi-ai") ?? [])
		.map((base) => join(base, "@earendil-works", "pi-ai", "dist", "providers"))
		.find((candidate) => existsSync(join(candidate, "chatgpt-subscription.js")));
	if (!root) throw new Error("could not find native OpenAI providers for Daybreak");
	const openai: { openaiProvider: () => Provider } = await import(pathToFileURL(join(root, "openai.js")).href);
	const subscription: { chatgptSubscriptionProvider: () => Provider } = await import(pathToFileURL(join(root, "chatgpt-subscription.js")).href);
	// Queue native providers before the CLI resolves --model or a saved default.
	pi.registerProvider(withDaybreak(openai.openaiProvider()));
	pi.registerProvider(withDaybreak(subscription.chatgptSubscriptionProvider()));
	pi.on("session_start", async (_event, ctx) => {
		await applyDaybreak(ctx.modelRegistry);
	});
}
