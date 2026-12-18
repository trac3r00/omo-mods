import { health } from "../../shared/health.js";
import { join } from "node:path";
import { openInBrowser } from "../../shared/open.js";
import { extensionDataDir, extensionPackageRoot } from "../../shared/paths.js";
import { createManagers, managerSections } from "./section.js";
import { changeGroups, describeGroups, readGroupManifest } from "./skill-groups.js";
import { fileHashMemo, forceUpdateBundled, installBundledSkills, outdatedBundledSkills } from "./skill-import.js";
const ORIGIN = { default: "OmO", conditional: "OmO", custom: "custom", user: "user", project: "project" };
function skillLabel(skill) {
    const flags = [skill.enabled ? "" : "off", skill.imported ? "imported" : "", skill.shadowedBy ? "shadowed" : ""].filter(Boolean).join(", ");
    return `${skill.name}  [${ORIGIN[skill.origin] ?? skill.origin}]${flags ? `  (${flags})` : ""}`;
}
/** Hashes of unchanged skill trees are remembered, so a sync with nothing to do reads no skill files. */
const hashMemo = (agentDir) => fileHashMemo(join(extensionDataDir(agentDir), "manager", "skill-hashes.json"));
function notifySync(ctx, synced) {
    if (!ctx.hasUI)
        return;
    const notes = [
        [synced.installed, "omo-mods installed %s into ~/.agents/skills", "info"],
        [synced.updated, "omo-mods updated bundled skills: %s (old copies in /skills trash)", "info"],
        [synced.retired, "omo-mods retired bundled skills: %s (restorable in /skills trash)", "info"],
        [synced.retained, "kept edited copies of retired skills: %s (now user-owned)", "warning"],
        [synced.parked, "omo-mods turned off %s with their skill group (/skills groups turns it back on)", "info"],
        [synced.unparked, "omo-mods turned %s back on with their skill group", "info"],
        [synced.held, "edited copies stay active although their group is off: %s (disable them in /skills)", "warning"],
    ];
    for (const [names, text, level] of notes)
        if (names.length > 0)
            ctx.ui.notify(text.replace("%s", names.join(", ")), level);
}
export default function managerModule(pi, hub, makeManagers = createManagers) {
    let managers;
    let registered = false;
    let installed = [];
    let updated = [];
    const ensure = (agentDir, cwd) => {
        managers ??= makeManagers(agentDir, cwd);
        if (!registered) {
            for (const section of managerSections(() => managers))
                hub.register(section);
            registered = true;
        }
        return managers;
    };
    pi.on("session_start", async (_event, ctx) => {
        const m = ensure(ctx.agentDir, ctx.cwd);
        installed = [];
        updated = [];
        // Every session people work in gets the bundled skills, including the RPC and app-server hosts that
        // IDEs and companion apps drive; one-shot print/json runs (subagent children among them) do not.
        if (ctx.mode === "print" || ctx.mode === "json")
            return;
        try {
            const synced = installBundledSkills(m.skills, undefined, hashMemo(ctx.agentDir));
            installed = [...synced.installed, ...synced.unparked];
            updated = synced.updated;
            // Edited copies in a group that is off were reported when the group changed; every start would only repeat it.
            notifySync(ctx, { ...synced, held: [] });
        }
        catch (error) {
            if (ctx.hasUI)
                ctx.ui.notify(`Could not install bundled skills: ${error instanceof Error ? error.message : String(error)}`, "warning");
            else
                health.recordError("bundled skills", error);
        }
    });
    pi.on("resources_discover", () => {
        if (installed.length === 0)
            return;
        return {
            skillPaths: managers?.skills.list()
                .filter((skill) => skill.origin === "custom" && skill.enabled && installed.includes(skill.name))
                .map((skill) => ({ path: skill.path, scope: "user" })),
        };
    });
    async function manageSkill(skill, ctx, m) {
        const actions = skill.writable
            ? ["Edit SKILL.md", skill.enabled ? "Disable" : "Enable", "Delete (to trash)", ...(skill.imported ? ["Update from source"] : [])]
            : ["View SKILL.md", "Fork to Custom and edit"];
        const choice = await ctx.ui.select(`${skill.name} · ${skill.rootLabel}`, actions);
        if (!choice)
            return;
        if (choice.startsWith("Edit") || choice.startsWith("View")) {
            const edited = await ctx.ui.editor(`${skill.name}/SKILL.md${skill.writable ? "" : " (read-only)"}`, m.skills.read(skill.path));
            if (edited !== undefined && skill.writable && edited !== m.skills.read(skill.path)) {
                m.skills.save(skill.path, edited);
                ctx.ui.notify(`${skill.name} saved · /reload to use the new version`, "info");
            }
        }
        else if (choice.startsWith("Fork")) {
            const path = m.skills.fork(skill.path);
            const edited = await ctx.ui.editor(`${skill.name}/SKILL.md (custom copy)`, m.skills.read(path));
            if (edited !== undefined)
                m.skills.save(path, edited);
            ctx.ui.notify(`Forked ${skill.name} to ~/.agents/skills · the custom copy shadows the default`, "info");
        }
        else if (choice === "Disable" || choice === "Enable") {
            m.skills.setEnabled(skill.path, choice === "Enable");
            ctx.ui.notify(`${skill.name} ${choice === "Enable" ? "enabled" : "disabled"} · applies to new sessions`, "info");
        }
        else if (choice.startsWith("Delete")) {
            if (!(await ctx.ui.confirm(`Delete ${skill.name}?`, "It moves to the omo-mods trash; /skills restore brings it back.")))
                return;
            const { trashId } = m.skills.remove(skill.path);
            ctx.ui.notify(`${skill.name} deleted · undo with /skills restore ${trashId}`, "info");
        }
        else if (choice.startsWith("Update") && skill.imported) {
            await m.skills.import(skill.imported.source, { names: [skill.name], overwrite: true, origin: skill.origin });
            ctx.ui.notify(`${skill.name} updated from ${skill.imported.source}`, "info");
        }
    }
    pi.registerCommand("skills", {
        description: "Browse, edit, import and remove skills (omo-mods)",
        argumentHint: "[import <github|url|path>|new <name>|restore <id>|bundled [update <name>]|groups [all|only <g,...>|on <g>|off <g>]|web]",
        getArgumentCompletions: (prefix) => ["import", "new", "restore", "bundled", "groups", "web"].filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
        handler: async (args, ctx) => {
            const m = ensure(ctx.agentDir, ctx.cwd);
            const [sub = "", ...rest] = args.trim().split(/\s+/);
            try {
                if (sub === "web") {
                    const url = await hub.open("skills");
                    openInBrowser(url);
                    ctx.ui.notify(`Skills dashboard: ${url}`, "info");
                    return;
                }
                if (sub === "import") {
                    const source = rest.join(" ");
                    if (!source)
                        throw new Error("usage: /skills import <owner/repo | github url | https://…/SKILL.md | path>");
                    ctx.ui.notify(`Looking inside ${source}…`, "info");
                    const candidates = await m.skills.inspect(source);
                    if (candidates.length === 0)
                        throw new Error("no SKILL.md found there");
                    let names = candidates.map((c) => c.name);
                    if (candidates.length > 1) {
                        const all = `All ${candidates.length} skills`;
                        const pick = await ctx.ui.select("Import which skill?", [all, ...candidates.map((c) => `${c.name}${c.exists ? " (installed)" : ""}${c.hasScripts ? " · has scripts" : ""}`)]);
                        if (!pick)
                            return;
                        if (pick !== all)
                            names = [pick.split(" ")[0] ?? ""];
                    }
                    const overwrite = candidates.some((c) => names.includes(c.name) && c.exists)
                        ? await ctx.ui.confirm("Replace existing skills?", "The current copies move to the trash first.")
                        : false;
                    const imported = await m.skills.import(source, { names, overwrite });
                    ctx.ui.notify(`Imported ${imported.join(", ")} into ~/.agents/skills · /reload to load`, "info");
                    return;
                }
                if (sub === "new") {
                    const name = rest[0] ?? (await ctx.ui.input("Skill name", "lowercase, e.g. release-notes"));
                    if (!name)
                        return;
                    const description = await ctx.ui.input("When should the agent use it?", "one sentence");
                    const path = m.skills.create(name, description ?? "");
                    const edited = await ctx.ui.editor(`${name}/SKILL.md`, m.skills.read(path));
                    if (edited !== undefined)
                        m.skills.save(path, edited);
                    ctx.ui.notify(`Created ${name} in ~/.agents/skills · /reload to load`, "info");
                    return;
                }
                if (sub === "bundled") {
                    const outdated = outdatedBundledSkills(m.skills);
                    if (rest[0] === "update") {
                        const name = rest[1];
                        if (!name)
                            throw new Error("usage: /skills bundled update <name>");
                        if (!outdated.includes(name))
                            throw new Error(`${name} is not an outdated bundled skill`);
                        if (!(await ctx.ui.confirm(`Replace your ${name} with the shipped version?`, "Your edits are lost from the live copy; the current one moves to the omo-mods trash and /skills restore brings it back.")))
                            return;
                        const { trashId } = forceUpdateBundled(m.skills, name);
                        ctx.ui.notify(`${name} replaced by the shipped version · undo with /skills restore ${trashId}`, "info");
                        return;
                    }
                    const pathsByName = new Map(m.skills.list().filter((s) => s.origin === "custom").map((s) => [s.name, s.path]));
                    const outdatedLabel = outdated.map((name) => pathsByName.has(name) ? `${name} (${pathsByName.get(name)})` : name).join(", ");
                    ctx.ui.notify([
                        `Updated this session: ${updated.length > 0 ? updated.join(", ") : "none"}`,
                        `Outdated (edited or origin unknown): ${outdated.length > 0 ? `${outdatedLabel} · /skills bundled update <name>` : "none"}`,
                    ].join("\n"), "info");
                    return;
                }
                if (sub === "groups") {
                    if (rest.length > 0) {
                        m.skills.setGroupChoice(changeGroups(m.skills.groupChoice(), rest));
                        const synced = installBundledSkills(m.skills, undefined, hashMemo(ctx.agentDir));
                        installed = [...new Set([...installed, ...synced.installed, ...synced.unparked])];
                        updated = [...new Set([...updated, ...synced.updated])];
                        notifySync(ctx, synced);
                    }
                    ctx.ui.notify(`${describeGroups(readGroupManifest(extensionPackageRoot()), m.skills.groupChoice())}${rest.length > 0 ? "\n/reload applies the change to this session" : ""}`, "info");
                    return;
                }
                if (sub === "restore") {
                    if (!rest[0])
                        throw new Error("usage: /skills restore <trash id>");
                    ctx.ui.notify(`Restored to ${m.skills.restore(rest[0])}`, "info");
                    return;
                }
                const skills = m.skills.list().sort((a, b) => Number(!a.writable) - Number(!b.writable) || a.name.localeCompare(b.name));
                const labels = skills.map(skillLabel);
                const pick = await ctx.ui.select(`Skills (${skills.filter((s) => s.enabled).length} active) - pick one to manage`, labels);
                if (!pick)
                    return;
                const skill = skills[labels.indexOf(pick)];
                if (skill)
                    await manageSkill(skill, ctx, m);
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
}
