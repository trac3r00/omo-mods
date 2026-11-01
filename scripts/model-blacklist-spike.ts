import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";

const TARGET_PROVIDER = "opencode-go";
const TARGET_MODEL = "mimo-v2.6-pro";
const TARGET = `${TARGET_PROVIDER}/${TARGET_MODEL}`;

function snapshot(ctx: ExtensionContext) {
	const registry = ctx.modelRegistry;
	return {
		sessionId: ctx.sessionManager.getSessionId(),
		pid: process.pid,
		target: TARGET,
		all: registry.getAll().map((model) => `${model.provider}/${model.id}`),
		available: registry.getAvailable().map((model) => `${model.provider}/${model.id}`),
		targetFound: registry.find(TARGET_PROVIDER, TARGET_MODEL) !== undefined,
		flashFound: registry.find(TARGET_PROVIDER, "deepseek-v4.1-flash") !== undefined,
	};
}

// Opt-in feasibility experiment only; this file is not a package entrypoint.
export default function modelBlacklistSpike(pi: ExtensionAPI): void {
	pi.on("session_start", async (_event, ctx) => {
		pi.appendEntry("omo-mods.model-blacklist-spike", { phase: "before", ...snapshot(ctx) });
		const provider = ctx.modelRegistry.getProvider(TARGET_PROVIDER);
		if (!provider) throw new Error(`Spike provider unavailable: ${TARGET_PROVIDER}`);
		await ctx.modelRegistry.modelRuntime.registerNativeProvider({
			...provider,
			getModels: () => provider.getModels().filter((model) => model.id !== TARGET_MODEL),
			...(provider.getAllModels ? {
				getAllModels: () => provider.getAllModels?.().filter((model) => model.id !== TARGET_MODEL) ?? [],
			} : {}),
		}, { refresh: false });
		const after = snapshot(ctx);
		pi.appendEntry("omo-mods.model-blacklist-spike", { phase: "after", ...after });
		if (after.targetFound || after.all.includes(TARGET) || after.available.includes(TARGET)) {
			throw new Error(`Spike did not remove ${TARGET} from the registry`);
		}
	});
	pi.on("tool_call", (event, ctx) => {
		if (event.toolName === "task") {
			pi.appendEntry("omo-mods.model-blacklist-spike", { phase: "before-task", ...snapshot(ctx) });
		}
	});
}
