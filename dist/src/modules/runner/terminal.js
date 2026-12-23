import { existsSync, writeFileSync } from "node:fs";
import { isRecord } from "../../shared/data.js";
import { appWindowReady, coreRunner, defaultCoreExec, hcBin, inHerdrCore, osc7501, SPACE_NAME_LABEL } from "../../shared/herdr-core.js";
import { health } from "../../shared/health.js";
import { defaultRunner } from "../../shared/herdr.js";
import { posixCommandLine, posixShell } from "../../shared/shell.js";
import { quote } from "./sync.js";
const hasCore = () => inHerdrCore() || existsSync(hcBin());
/** Herdr.app and Doriterm both show herdr-core terminals, so runner work uses the legacy multiplexer only without `hc`. */
export const runnerHerdr = (args) => (hasCore() ? coreRunner() : defaultRunner)(args);
export const headlessCore = async () => (hasCore() && !(await appWindowReady()) ? defaultCoreExec : undefined);
export function parseResult(text) {
    const json = JSON.parse(text);
    return isRecord(json) && isRecord(json.result) ? json.result : {};
}
/** Shell text that marks its terminal busy. The app is not `omo`: panels would take the terminal for a local OmO session. Escapes stay printable because Herdr types the command into a shell. */
export function busyCommand(msg) {
    const record = osc7501({ state: "working", app: "omo-runner", msg });
    return `printf %b ${quote(record.replaceAll("\u001b", "\\0033").replaceAll("\u0007", "\\0007"))}`;
}
export async function openTerminal(spec, run, headless = headlessCore) {
    const exec = run ? undefined : await headless();
    if (exec) {
        const labels = Object.entries({ ...spec.labels, [SPACE_NAME_LABEL]: spec.label }).flatMap(([key, value]) => ["--label", `${key}=${value}`]);
        try {
            const created = JSON.parse(await exec("hc", ["run", "--bg", "--json", "--no-parent", "--cwd", spec.cwd, ...labels, "--", posixShell("sh"), "-c", spec.command]));
            if (!isRecord(created) || typeof created.address !== "string")
                throw new Error("no terminal address in its reply");
            return { paneId: created.address, workspaceId: "", core: true };
        }
        catch (cause) {
            const find = spec.labels.job ? `job=${spec.labels.job}` : `runner=${spec.labels.runner}`;
            throw new Error(`hc did not confirm the runner terminal, which may be running. Check \`hc ls --all --label ${find}\` before retrying: ${cause instanceof Error ? cause.message.split("\n")[0] : cause}`, { cause });
        }
    }
    const herdr = run ?? runnerHerdr;
    const created = parseResult(await herdr(["workspace", "create", "--cwd", spec.cwd, "--label", spec.label, spec.focus ? "--focus" : "--no-focus"]));
    const root = created.root_pane;
    if (!isRecord(root) || typeof root.pane_id !== "string" || typeof root.workspace_id !== "string") {
        throw new Error(`herdr workspace create returned no pane: ${JSON.stringify(created).slice(0, 200)}`);
    }
    const core = !run && hasCore();
    if (core)
        await defaultCoreExec("hc", ["label", root.pane_id, ...Object.entries(spec.labels).map(([key, value]) => `${key}=${value}`)]).catch((error) => health.recordError("runner terminal labels", error));
    if (spec.script)
        writeFileSync(spec.script, `${spec.command}\n`, { mode: 0o600 });
    await herdr(["pane", "run", root.pane_id, posixCommandLine(spec.script ? `sh ${quote(spec.script)}` : spec.command)]);
    return { paneId: root.pane_id, workspaceId: root.workspace_id, core };
}
