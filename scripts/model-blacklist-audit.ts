import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import { extensionDataDir, omoAiRoot } from "../src/shared/paths.ts";
import { blockedBy, readBlacklistConfig } from "../src/modules/model-blacklist/config.ts";
import { applyModelBlacklist } from "../src/modules/model-blacklist/runtime.ts";

async function audit(ctx: ExtensionContext) {
	const registry = ctx.modelRegistry;
	const rules = readBlacklistConfig(extensionDataDir(ctx.agentDir)).models;
	const all = registry.getAll();
	const available = registry.getAvailable();
	await applyModelBlacklist(registry, []);
	const afterAll = registry.getAll();
	const afterAvailable = registry.getAvailable();
	const ids = (models: typeof all): string[] => models.map((model) => `${model.provider}/${model.id}`);
	const allIds = ids(all);
	const availableIds = ids(available);
	const root = omoAiRoot();
	if (!root) throw new Error("OmO package not found for category coverage audit");
	const coverage = await import(pathToFileURL(join(root, "plugin/runtime/category-coverage/index.js")).href);
	const categoryCoverage: unknown = await coverage.categoryCoverage({
		models: available.map(({ provider, id }) => ({ provider, id })), cwd: ctx.cwd, env: process.env,
	});
	return {
		pid: process.pid,
		sessionId: ctx.sessionManager.getSessionId(),
		rules,
		emptyPolicyPreservesCatalogOrder: JSON.stringify(allIds) === JSON.stringify(ids(afterAll)),
		emptyPolicyPreservesAvailableOrder: JSON.stringify(availableIds) === JSON.stringify(ids(afterAvailable)),
		allDigest: createHash("sha256").update(JSON.stringify(allIds)).digest("hex"),
		availableDigest: createHash("sha256").update(JSON.stringify(availableIds)).digest("hex"),
		blockedRemaining: allIds.filter((id) => blockedBy(id, rules) !== undefined),
		goAvailable: availableIds.filter((id) => id.startsWith("opencode-go/")),
		categoryCoverage,
	};
}

// Loaded explicitly for QA; never registered as a package extension.
export default function modelBlacklistAudit(pi: ExtensionAPI): void {
	pi.on("tool_call", async (event, ctx) => {
		if (event.toolName === "task") pi.appendEntry("omo-mods.model-blacklist-audit", await audit(ctx));
	});
	pi.registerCommand("model-blacklist-audit", {
		description: "Emit secret-free model catalog and empty-policy audit evidence",
		handler: async (_args, ctx) => {
			const result = await audit(ctx);
			pi.appendEntry("omo-mods.model-blacklist-audit", result);
			ctx.ui.notify(JSON.stringify(result), "info");
		},
	});
}
