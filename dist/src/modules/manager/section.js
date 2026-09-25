import { SkillManager } from "./skills.js";
function str(body, key) {
    const value = body[key];
    if (typeof value !== "string" || value === "")
        throw new Error(`${key} is required`);
    return value;
}
export function createManagers(agentDir, cwd) {
    return { skills: new SkillManager(agentDir, cwd) };
}
export function managerSections(managers) {
    const skillsState = async () => ({ skills: managers().skills.list(), roots: managers().skills.roots() });
    return [
        {
            id: "skills",
            title: "Skills",
            state: skillsState,
            async action(name, body) {
                const m = managers().skills;
                switch (name) {
                    case "read": {
                        const path = str(body, "path");
                        const entry = m.list().find((s) => s.path === path);
                        return { content: m.read(path), writable: entry?.writable ?? false };
                    }
                    case "save":
                        m.save(str(body, "path"), str(body, "content"));
                        return skillsState();
                    case "create": {
                        const path = m.create(str(body, "name"), typeof body.description === "string" ? body.description : "", body.origin ?? "custom");
                        return { state: await skillsState(), path };
                    }
                    case "fork": {
                        const path = m.fork(str(body, "path"));
                        return { state: await skillsState(), path };
                    }
                    case "toggle":
                        m.setEnabled(str(body, "path"), body.enabled === true);
                        return skillsState();
                    case "delete": {
                        const removed = m.remove(str(body, "path"));
                        return { state: await skillsState(), ...removed };
                    }
                    case "restore":
                        m.restore(str(body, "trashId"));
                        return skillsState();
                    case "inspect":
                        return { candidates: await m.inspect(str(body, "source")) };
                    case "import": {
                        const names = Array.isArray(body.names) ? body.names.filter((n) => typeof n === "string") : undefined;
                        const imported = await m.import(str(body, "source"), { ...(names ? { names } : {}), overwrite: body.overwrite === true });
                        return { state: await skillsState(), imported };
                    }
                    case "update": {
                        const path = str(body, "path");
                        const entry = m.list().find((s) => s.path === path);
                        if (!entry?.imported)
                            throw new Error("only imported skills remember their source");
                        await m.import(entry.imported.source, { names: [entry.name], overwrite: true, origin: entry.origin });
                        return skillsState();
                    }
                    default:
                        throw new Error(`unknown action ${name}`);
                }
            },
        },
    ];
}
