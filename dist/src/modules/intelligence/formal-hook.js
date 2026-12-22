import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
const MANIFEST = "formal/models.json";
function stamp(root, path) {
    const info = statSync(join(root, path), { bigint: true, throwIfNoEntry: false });
    return info ? `${info.ino}:${info.ctimeNs}:${info.mtimeNs}:${info.size}` : "absent";
}
function snapshot(root, models) {
    const files = new Map([[MANIFEST, stamp(root, MANIFEST)]]);
    for (const [model, sources] of models) {
        for (const path of [model, ...sources])
            files.set(path, stamp(root, path));
    }
    return files;
}
function changed(root, before) {
    return [...before].filter(([file, was]) => stamp(root, file) !== was).map(([file]) => file);
}
function report(pi, content) {
    pi.sendMessage({ customType: "omo-mods.formal", content, display: true }, { triggerTurn: false });
}
async function trusted(ctx) {
    return ctx.refreshProjectTrust ? ctx.refreshProjectTrust() : ctx.isProjectTrusted();
}
export function registerFormal(pi, check) {
    const sessions = new Map();
    pi.on("agent_start", async (_event, ctx) => {
        if (!ctx.isProjectTrusted?.() || !existsSync(join(ctx.cwd, MANIFEST)))
            return;
        const id = ctx.sessionManager.getSessionId();
        if (sessions.has(id))
            return;
        try {
            const { loadModels } = await import("./formal.js");
            if (ctx.signal?.aborted || id !== ctx.sessionManager.getSessionId() || sessions.has(id))
                return;
            sessions.set(id, snapshot(ctx.cwd, loadModels(ctx.cwd)));
        }
        catch {
            sessions.set(id, new Map());
        }
    });
    pi.on("session_shutdown", (_event, ctx) => {
        if (sessions.size)
            sessions.delete(ctx.sessionManager.getSessionId());
    });
    pi.on("agent_end", async (event, ctx) => {
        if (!sessions.size || event.willRetry)
            return;
        const id = ctx.sessionManager.getSessionId();
        const before = sessions.get(id);
        sessions.delete(id);
        if (!before || event.aborted || ctx.signal?.aborted || !ctx.isProjectTrusted())
            return;
        const root = ctx.cwd;
        try {
            const edits = before.size ? changed(root, before) : [MANIFEST];
            if (!edits.length || !await trusted(ctx))
                return;
            const { loadPlan, selectedModels } = await import("./formal.js");
            const plan = loadPlan(root);
            if (!selectedModels(plan.models, edits).length)
                return;
            const { verify } = await import("./unified-tla.js");
            const baseline = snapshot(root, plan.models);
            const result = await verify(plan, {
                root, signal: ctx.signal, changed: edits, check,
                active: async () => await trusted(ctx) && ctx.sessionManager.getSessionId() === id,
                stale: () => changed(root, baseline).length > 0,
            });
            if (result?.rows.length)
                report(pi, result.text);
        }
        catch (error) {
            if (!ctx.signal?.aborted && ctx.sessionManager.getSessionId() === id && ctx.isProjectTrusted()) {
                report(pi, `unified-TLA [inconclusive] ${error instanceof Error ? error.message : String(error)}`);
            }
        }
    });
}
