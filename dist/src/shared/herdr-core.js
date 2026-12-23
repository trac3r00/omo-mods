import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { promisify } from "node:util";
import { isRecord } from "./data.js";
import { isSessionHost } from "./paths.js";
/**
 * Herdr.app support. Herdr.app is a window over herdr-core (`hc`), a different program from the
 * terminal multiplexer `herdr`: terminals are addressed `t7`, the window is driven by `herdr-app`,
 * and a pane's process gets HC_TERMINAL_ID instead of HERDR_ENV/HERDR_PANE_ID. Inside herdr-core,
 * the legacy pane calls the rest of omo-mods makes are translated here, with the terminal
 * address standing in for the pane id.
 */
const execFileAsync = promisify(execFile);
export function inHerdrCore(env = process.env, argv = process.argv) {
    return !isSessionHost(argv) && typeof env.HC_TERMINAL_ID === "string" && env.HC_TERMINAL_ID !== "" && !(env.HERDR_ENV === "1" && env.HERDR_PANE_ID);
}
export function inLegacyHerdr(env = process.env, argv = process.argv) {
    return !isSessionHost(argv) && env.HERDR_ENV === "1" && typeof env.HERDR_PANE_ID === "string" && env.HERDR_PANE_ID !== "";
}
/** The Herdr this session runs in: the terminal multiplexer, herdr-core (Herdr.app), or none. Legacy wins when a legacy pane runs inside an hc terminal. */
export function herdrHost(env = process.env, argv = process.argv) {
    if (inLegacyHerdr(env, argv))
        return "legacy";
    if (inHerdrCore(env, argv))
        return "core";
    return undefined;
}
function onPath(name, env, windows) {
    for (const entry of (env.PATH ?? env.Path ?? "").split(windows ? ";" : delimiter)) {
        const dir = windows ? entry.replace(/^"(.*)"$/, "$1") : entry;
        if (!dir)
            continue;
        const candidate = join(dir, windows ? `${name}.exe` : name);
        if (existsSync(candidate))
            return candidate;
    }
    return undefined;
}
function defaultBin(name, env, windows) {
    if (!windows)
        return join(homedir(), ".local", "bin", name);
    return join(env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "Programs", name, `${name}.exe`);
}
export function hcBin(env = process.env, platform = process.platform) {
    const windows = platform === "win32";
    return env.HC_BIN_PATH || onPath("hc", env, windows) || onPath("herdr-core", env, windows) || defaultBin("herdr-core", env, windows);
}
export function herdrAppBin(env = process.env, platform = process.platform) {
    const windows = platform === "win32";
    return env.HERDR_APP_BIN_PATH || onPath("herdr-app", env, windows) || defaultBin("herdr-app", env, windows);
}
export function hasApp() {
    return existsSync(herdrAppBin());
}
async function readCoreDoc(name, signal, on) {
    const child = spawn(hcBin(), ["connect"], { stdio: ["pipe", "pipe", "ignore"], ...(signal ? { signal } : {}) });
    const timer = setTimeout(() => child.kill(), 5_000);
    try {
        child.stdin.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "doc.get", params: { name, ...(on ? { on } : {}) } })}\n`);
        let buffered = "";
        for await (const chunk of child.stdout) {
            buffered += String(chunk);
            const line = buffered.split("\n").find((l) => l.includes('"id":1'));
            if (!line)
                continue;
            const reply = JSON.parse(line);
            if (isRecord(reply) && isRecord(reply.result))
                return JSON.stringify(reply.result.value ?? null);
            throw new Error(`herdr-core doc.get ${name} failed`);
        }
        throw new Error(`herdr-core closed before answering doc.get ${name}`);
    }
    finally {
        clearTimeout(timer);
        child.kill();
    }
}
/**
 * The environment for one `hc` call. Sent from inside an hc terminal, `hc send` wraps the text as a message from
 * that terminal (`<hc from="t20">/reload</hc>`), which the receiving program no longer sees as a slash command.
 * A slash command is for the program, not a message to its agent, so it goes without the sender's terminal id.
 */
export function hcEnv(args, env = process.env) {
    const text = args[0] === "send" ? args.at(-1) : undefined;
    if (!text?.trimStart().startsWith("/") || env.HC_TERMINAL_ID === undefined)
        return env;
    const { HC_TERMINAL_ID: _sender, ...rest } = env;
    return rest;
}
/** `hc wait` blocks for its own --timeout (seconds), so its call gets that long plus a margin; every other call 8 s. */
export function hcCallTimeoutMs(program, args) {
    if (program !== "hc" || args[0] !== "wait")
        return 8_000;
    const seconds = Number(flag(args, "--timeout"));
    return (Number.isFinite(seconds) && seconds > 0 ? seconds : 180) * 1_000 + 15_000;
}
export const defaultCoreExec = async (program, args, signal) => program === "doc"
    ? readCoreDoc(args[0] ?? "", signal, args[1])
    : (await execFileAsync(program === "hc" ? hcBin() : herdrAppBin(), [...args], { timeout: hcCallTimeoutMs(program, args), maxBuffer: 16 * 1024 * 1024, ...(program === "hc" ? { env: hcEnv(args) } : {}), ...(signal ? { signal } : {}) })).stdout;
export function parseTabNode(value) {
    if (!isRecord(value) || typeof value.id !== "string" || typeof value.type !== "string")
        return undefined;
    const weight = isRecord(value.size) && typeof value.size.weight === "number" && value.size.weight > 0 ? value.size.weight : 1;
    const terminal = isRecord(value.content) && typeof value.content.terminal === "string" ? value.content.terminal : undefined;
    const children = (Array.isArray(value.children) ? value.children : []).flatMap((child) => parseTabNode(child) ?? []);
    return { id: value.id, type: value.type, weight, ...(terminal ? { terminal } : {}), children };
}
/** The nodes from `node` down to the pane showing `terminal`, or undefined when it is not there. */
export function pathTo(node, terminal) {
    if (node.terminal === terminal)
        return [node];
    for (const child of node.children) {
        const below = pathTo(child, terminal);
        if (below)
            return [node, ...below];
    }
    return undefined;
}
/** The root of the Herdr.app tab that shows `terminal`, from the `herdr-app` document. */
export function tabShowing(doc, terminal) {
    for (const space of isRecord(doc) && Array.isArray(doc.spaces) ? doc.spaces : []) {
        for (const tab of isRecord(space) && Array.isArray(space.tabs) ? space.tabs : []) {
            const root = isRecord(tab) ? parseTabNode(tab.root) : undefined;
            if (root && pathTo(root, terminal))
                return root;
        }
    }
    return undefined;
}
export function terminalsOf(node) {
    return node.terminal ? [node.terminal] : node.children.flatMap(terminalsOf);
}
/** A node's size in cells: panes side by side in a row add their widths, stacked in a column their heights. */
export function nodeSpan(node, sizes) {
    if (node.terminal)
        return sizes.get(node.terminal) ?? { width: 0, height: 0 };
    const spans = node.children.map((child) => nodeSpan(child, sizes));
    const sum = (axis) => spans.reduce((total, span) => total + span[axis], 0);
    const max = (axis) => spans.reduce((top, span) => Math.max(top, span[axis]), 0);
    return node.type === "column" ? { width: max("width"), height: sum("height") } : { width: sum("width"), height: max("height") };
}
/**
 * Weights that give `child` the `share` of `container` along its split and scale its siblings to
 * keep their proportions, with the container's total weight unchanged.
 */
export function shareWeights(container, child, share) {
    const total = container.children.reduce((sum, c) => sum + c.weight, 0);
    const wanted = Math.min(0.95, Math.max(0.05, share)) * total;
    const rest = total - child.weight;
    return container.children.map((c) => ({ id: c.id, weight: Number((c.id === child.id ? wanted : rest > 0 ? (c.weight * (total - wanted)) / rest : (total - wanted) / (container.children.length - 1)).toFixed(4)) }));
}
/** Size a newly split pair; `share` is the new terminal's share of the original pane. */
export async function sizeCoreSplit(exec, from, created, share, signal) {
    const slash = created.indexOf("/");
    const machine = slash >= 0 ? created.slice(0, slash) : undefined;
    const local = (address) => machine && address.startsWith(`${machine}/`) ? address.slice(machine.length + 1) : address;
    const tree = tabShowing(JSON.parse(await exec("doc", ["herdr-app", ...(machine ? [machine] : [])], signal)), local(created));
    const path = tree ? pathTo(tree, local(created)) : undefined;
    const parent = path?.at(-2);
    const origin = parent?.children.find((c) => c.terminal === local(from));
    const fresh = path?.at(-1);
    if (!parent || !origin || !fresh)
        return false;
    const pair = parent.children.length === 2 ? 2 : origin.weight + fresh.weight;
    for (const { id, weight } of [
        { id: origin.id, weight: Number((pair * (1 - share)).toFixed(4)) },
        { id: fresh.id, weight: Number((pair * share).toFixed(4)) },
    ]) {
        const out = JSON.parse(await exec("app", ["do", "layout.resize", JSON.stringify({ id: machine ? `${machine}/${id}` : id, weight })], signal));
        if (isRecord(out) && typeof out.error === "string")
            throw new Error(`herdr-app layout.resize: ${out.error}`);
    }
    return true;
}
export function parseAppLs(text) {
    const doc = JSON.parse(text);
    const out = [];
    for (const space of isRecord(doc) && Array.isArray(doc.spaces) ? doc.spaces : []) {
        if (!isRecord(space) || typeof space.id !== "string")
            continue;
        for (const tab of Array.isArray(space.tabs) ? space.tabs : []) {
            if (!isRecord(tab) || typeof tab.id !== "string")
                continue;
            for (const t of Array.isArray(tab.terminals) ? tab.terminals : []) {
                if (!isRecord(t) || typeof t.terminal !== "string" || typeof t.pane !== "string")
                    continue;
                out.push({
                    terminal: t.terminal,
                    pane: t.pane,
                    tabId: tab.id,
                    tabName: typeof tab.name === "string" ? tab.name : "",
                    spaceId: space.id,
                    spaceName: typeof space.name === "string" ? space.name : "",
                    status: typeof t.status === "string" ? t.status : null,
                    app: typeof t.app === "string" ? t.app : null,
                });
            }
        }
    }
    return out;
}
export function parseCoreTerminal(value) {
    if (!isRecord(value) || typeof value.address !== "string")
        return undefined;
    const labels = {};
    if (isRecord(value.labels))
        for (const [k, v] of Object.entries(value.labels))
            if (typeof v === "string")
                labels[k] = v;
    const fg = isRecord(value.foreground) ? value.foreground : undefined;
    const argv = fg && Array.isArray(fg.argv) && fg.argv.every((a) => typeof a === "string") ? fg.argv : undefined;
    const status = isRecord(value.status) ? value.status : undefined;
    return {
        address: value.address,
        state: typeof value.state === "string" ? value.state : "unknown",
        ...(typeof value.cols === "number" ? { cols: value.cols } : {}),
        ...(typeof value.rows === "number" ? { rows: value.rows } : {}),
        ...(typeof value.cwd === "string" ? { cwd: value.cwd } : {}),
        labels,
        ...(fg && typeof fg.pid === "number" && argv ? { foreground: { pid: fg.pid, argv } } : {}),
        ...(status
            ? {
                status: {
                    ...(typeof status.state === "string" ? { state: status.state } : {}),
                    ...(typeof status.app === "string" ? { app: status.app } : {}),
                    ...(typeof status.kind === "string" ? { kind: status.kind } : {}),
                },
            }
            : {}),
        ...(typeof value.title === "string" ? { title: value.title } : {}),
        ...(typeof value.parent === "string" || value.parent === null ? { parent: value.parent } : {}),
    };
}
/**
 * One OSC 7501 status record, the way herdr-core reads a program's status: `ESC ] 7501 ; key=value:key=value BEL`.
 * Values may not carry `:` (the field separator) or control characters. herdr-core reads `msg` as base64 and drops the
 * whole record when plain text there does not decode, so the message goes as one flattened, encoded line.
 */
export function osc7501(status) {
    const clean = (text) => [
        ...text
            .replace(/[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, "")
            .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
            .replace(/\s+/g, " ")
            .trim(),
    ]
        .slice(0, 200)
        .join("")
        .trim();
    const fields = [`state=${status.state}`];
    if (status.app)
        fields.push(`app=${clean(status.app).replace(/:/g, " -")}`);
    if (status.kind && status.state === "blocked")
        fields.push(`kind=${status.kind}`);
    if (typeof status.progress === "number" && Number.isFinite(status.progress))
        fields.push(`progress=${Math.max(0, Math.min(100, Math.round(status.progress)))}`);
    const msg = status.msg ? clean(status.msg) : "";
    if (msg)
        fields.push(`msg=${Buffer.from(msg).toString("base64")}`);
    return `\u001b]7501;${fields.join(":")}\u0007`;
}
function ok(result) {
    return JSON.stringify({ result });
}
function flag(args, name) {
    const at = args.indexOf(name);
    return at >= 0 ? args[at + 1] : undefined;
}
const running = (name) => execFileAsync("pgrep", ["-x", name], { timeout: 3_000 }).then(() => true, () => false);
const dorifaceRunning = async () => (process.platform === "darwin" || process.platform === "linux") && ((await running("doriface-host")) || (await running("Doriterm")));
/** Herdr.app lists the terminals it shows; a Doriterm terminal is in no Herdr.app space. */
export async function coreFrontend(terminal, options = {}) {
    const exec = options.exec ?? defaultCoreExec;
    if (terminal && (options.exec || hasApp())) {
        const shown = await exec("app", ["ls"]).then((text) => parseAppLs(text).some((t) => t.terminal === terminal), () => false);
        if (shown)
            return "Herdr.app";
    }
    return (await (options.doriterm ?? dorifaceRunning)()) ? "Doriterm" : "hc";
}
/** Label a session without a window on its machine sets on its terminal; the window machine's arranger names the space from it. */
export const SPACE_NAME_LABEL = "omo.space.name";
const WINDOW_PROBE_MS = 10_000;
let windowProbe;
/**
 * Whether a Herdr.app window answers on this machine. The `herdr-app` command alone is not one: a machine reached
 * through `hc machine` may have it installed with no window running, and every herdr-app call there fails with
 * "no Herdr window". The answer is kept for a few seconds, since a pane opening asks several times.
 */
export async function appWindowReady(exec, now = Date.now()) {
    if (!exec && !hasApp())
        return false;
    if (windowProbe && now >= windowProbe.at && now - windowProbe.at < WINDOW_PROBE_MS)
        return windowProbe.ready;
    let ready;
    try {
        const status = JSON.parse(await (exec ?? defaultCoreExec)("app", ["status"]));
        ready = !(isRecord(status) && typeof status.error === "string");
    }
    catch {
        ready = false;
    }
    windowProbe = { at: now, ready };
    return ready;
}
const defaultNotify = async (title, body) => {
    if (process.platform !== "darwin")
        return;
    const quote = (text) => `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
    await execFileAsync("osascript", ["-e", `display notification ${quote(body)} with title ${quote(title)}`], { timeout: 5_000 }).catch(() => undefined);
};
/**
 * Runs the legacy `herdr` pane/tab/agent command lines against herdr-core and Herdr.app, and answers in
 * the legacy `{ result }` shapes, so the Herdr client and everything on it work unchanged. Pane ids are
 * terminal addresses. Calls that change the window put focus back where the person had it, since
 * herdr-app focuses whatever it creates and legacy callers ask for `--no-focus`.
 */
export function coreRunner(options = {}) {
    const exec = options.exec ?? defaultCoreExec;
    const appAvailable = async () => (options.hasApp ? options.hasApp() : options.exec ? true : appWindowReady());
    const notify = options.notify ?? defaultNotify;
    const wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const git = options.git ?? (async (cwd, args) => (await execFileAsync("git", [...args], { cwd, timeout: 30_000 })).stdout);
    const hc = (args) => exec("hc", args, options.signal);
    const app = (args) => exec("app", args, options.signal);
    const appDo = async (command, params) => {
        const out = JSON.parse(await app(["do", command, JSON.stringify(params)]));
        if (isRecord(out) && typeof out.error === "string")
            throw new Error(`herdr-app ${command}: ${out.error}`);
        return isRecord(out) ? out : {};
    };
    const terminals = async () => parseAppLs(await app(["ls"]));
    const get = async (address) => {
        const terminal = parseCoreTerminal(JSON.parse(await hc(["get", address, "--json"])));
        if (!terminal)
            throw new Error(`herdr-core has no terminal ${address}`);
        return terminal;
    };
    const paneOf = async (address) => (await terminals()).find((t) => t.terminal === address);
    const focused = async () => {
        const status = JSON.parse(await app(["status"]));
        return isRecord(status) && typeof status.focused_pane === "string" ? status.focused_pane : undefined;
    };
    const restoreFocus = async (pane) => {
        if (pane)
            await appDo("pane.focus", { pane }).catch(() => undefined);
    };
    const tabTree = async (address) => tabShowing(JSON.parse(await exec("doc", ["herdr-app"], options.signal)), address);
    const sizesOf = async (addresses) => {
        const sizes = new Map();
        for (const address of addresses) {
            const t = await get(address).catch(() => undefined);
            if (t?.cols && t.rows)
                sizes.set(address, { width: t.cols, height: t.rows });
        }
        return sizes;
    };
    const applyWeights = async (weights) => {
        for (const { id, weight } of weights)
            await appDo("layout.resize", { id, weight });
    };
    return async (args) => {
        const [group, verb, ...rest] = args;
        if (group === "--version")
            return hc(["--version"]);
        if (group === "pane") {
            if (verb === "get" && rest[0]) {
                const t = await get(rest[0]);
                if (t.state !== "live")
                    throw new Error(`terminal ${rest[0]} is ${t.state}`);
                return ok({ pane: { pane_id: t.address, ...(t.labels["herdr.tab"] ? { tab_id: t.labels["herdr.tab"] } : {}), ...(t.labels["herdr.space"] ? { workspace_id: t.labels["herdr.space"] } : {}) } });
            }
            if (verb === "process-info" && rest[0] === "--pane" && rest[1]) {
                const t = await get(rest[1]);
                return ok({ process_info: { foreground_processes: t.foreground ? [t.foreground] : [] } });
            }
            if (verb === "layout" && rest[0] === "--pane" && rest[1]) {
                const self = rest[1];
                const tree = await tabTree(self).catch(() => undefined);
                if (tree) {
                    const sizes = await sizesOf(terminalsOf(tree));
                    const panes = [...sizes].map(([pane_id, rect]) => ({ pane_id, rect }));
                    const focus = await focused().catch(() => undefined);
                    const focusedTerminal = focus ? (await terminals().catch(() => [])).find((t) => t.pane === focus)?.terminal : undefined;
                    return ok({ layout: { area: nodeSpan(tree, sizes), panes, zoomed: false, ...(focusedTerminal && sizes.has(focusedTerminal) ? { focused_pane_id: focusedTerminal } : {}) } });
                }
                if (!(await appAvailable())) {
                    // No window on this machine: herdr-core knows each terminal's size but not the tab around it.
                    const t = await get(self);
                    const rect = { width: t.cols ?? 0, height: t.rows ?? 0 };
                    return ok({ layout: { area: rect, panes: [{ pane_id: self, rect }], zoomed: false } });
                }
                const all = await terminals();
                const tabId = all.find((t) => t.terminal === self)?.tabId;
                const inTab = tabId ? all.filter((t) => t.tabId === tabId) : [];
                const addresses = inTab.length ? inTab.map((t) => t.terminal) : [self];
                const panes = [];
                for (const address of addresses) {
                    const t = await get(address).catch(() => undefined);
                    if (t?.cols && t.rows)
                        panes.push({ pane_id: address, rect: { width: t.cols, height: t.rows } });
                }
                // herdr-core reports each terminal's size, not where it sits; the tab is at least as wide as all of them side by side.
                const width = panes.reduce((sum, p) => sum + p.rect.width, 0);
                const height = panes.reduce((max, p) => Math.max(max, p.rect.height), 0);
                const focus = await focused().catch(() => undefined);
                const focusedTerminal = inTab.find((t) => t.pane === focus)?.terminal;
                return ok({ layout: { area: { width, height }, panes, zoomed: false, ...(focusedTerminal ? { focused_pane_id: focusedTerminal } : {}) } });
            }
            if (verb === "split" && !(await appAvailable())) {
                // No window here (a remote machine): a terminal labelled with the session's space and tab is shown in that tab.
                const from = flag(rest, "--pane");
                const own = from ? await get(from) : undefined;
                const space = own?.labels["herdr.space"];
                if (!space || !from)
                    throw new Error(`terminal ${from ?? "?"} is not shown in a Herdr window`);
                const tab = own?.labels["herdr.tab"];
                const direction = flag(rest, "--direction") === "down" ? "down" : "right";
                const ratio = flag(rest, "--ratio");
                const created = JSON.parse(await hc(["run", "--bg", "--json", "--label", `herdr.space=${space}`, ...(tab ? ["--label", `herdr.tab=${tab}`] : []),
                    "--label", `omo.split.from=${from}`, "--label", `omo.split.direction=${direction}`, ...(ratio !== undefined ? ["--label", `omo.split.ratio=${ratio}`] : []),
                    "--label", `omo.owner=${from}`, "--", process.env.SHELL || (process.platform === "win32" ? process.env.ComSpec || "cmd.exe" : "/bin/zsh")]));
                const address = isRecord(created) && typeof created.address === "string" ? created.address : undefined;
                if (!address)
                    throw new Error("hc did not report the new terminal");
                return ok({ pane: { pane_id: address } });
            }
            if (verb === "split") {
                const from = flag(rest, "--pane");
                const direction = flag(rest, "--direction") === "down" ? "down" : "right";
                const target = from ? await paneOf(from) : undefined;
                if (!target)
                    throw new Error(`herdr-app has no pane for terminal ${from ?? "?"}`);
                const before = rest.includes("--no-focus") ? await focused().catch(() => undefined) : undefined;
                const created = await appDo("pane.split", { direction, pane: target.pane });
                await restoreFocus(before);
                if (typeof created.terminal !== "string")
                    throw new Error("herdr-app did not report the new terminal");
                // Legacy --ratio is the share the original pane keeps.
                const keep = Number(flag(rest, "--ratio"));
                if (from && Number.isFinite(keep) && keep > 0 && keep < 1)
                    await sizeCoreSplit(exec, from, created.terminal, 1 - keep, options.signal).catch(() => undefined);
                return ok({ pane: { pane_id: created.terminal } });
            }
            if (verb === "size") {
                const address = flag(rest, "--pane");
                const axis = flag(rest, "--axis") === "height" ? "height" : "width";
                const cells = Number(flag(rest, "--cells"));
                if (!address || !Number.isFinite(cells))
                    throw new Error("herdr pane size needs --pane, --axis and --cells");
                const measure = async () => {
                    const t = await get(address).catch(() => undefined);
                    return axis === "width" ? t?.cols : t?.rows;
                };
                // Weights share the window's pixels, and each pane's header and border take some of them, so the
                // cells a share gives are only known once drawn: apply, measure the redraw, correct, as terminal herdr's resize does.
                let reached = await measure();
                let target = cells;
                for (let round = 0; round < 4 && reached !== undefined && Math.abs(reached - cells) >= 1; round++) {
                    const tree = await tabTree(address);
                    const path = tree ? pathTo(tree, address) : undefined;
                    if (!tree || !path)
                        throw new Error(`herdr-app has no pane for terminal ${address}`);
                    // The nearest split along the axis is the one whose border moves.
                    const splitType = axis === "width" ? "row" : "column";
                    const at = path.findLastIndex((node, index) => index < path.length - 1 && node.type === splitType && node.children.length > 1);
                    const container = path[at];
                    const child = path[at + 1];
                    if (!container || !child)
                        break;
                    const sizes = await sizesOf(terminalsOf(container));
                    const span = nodeSpan(container, sizes)[axis];
                    if (span <= 0)
                        break;
                    const extra = nodeSpan(child, sizes)[axis] - reached;
                    await applyWeights(shareWeights(container, child, (target + extra) / span));
                    const before = reached;
                    for (let poll = 0; poll < 10 && reached === before; poll++) {
                        await wait(100);
                        reached = await measure();
                    }
                    // Unchanged: the window is not drawing this tab now; the share stays saved and applies when it does.
                    if (reached === undefined || reached === before)
                        break;
                    target += cells - reached;
                }
                return ok({ ...(reached !== undefined ? { reached } : {}) });
            }
            if (verb === "rename")
                return ok({});
            if (verb === "resize")
                return ok({});
            if ((verb === "run" || verb === "send-text") && rest[0] && rest[1] !== undefined) {
                // hc has no type-without-Enter; send-text is only reached as the fallback of an agent prompt, which hc send already covers.
                await hc(["send", rest[0], rest[1]]);
                return ok({});
            }
            if (verb === "send-keys" && rest[0]) {
                await hc(["keys", rest[0], ...rest.slice(1)]);
                return ok({});
            }
            if (verb === "close" && rest[0]) {
                const target = (await appAvailable()) ? await paneOf(rest[0]) : undefined;
                if (target)
                    await appDo("pane.close", { pane: target.pane });
                else
                    await hc(["kill", rest[0]]);
                return ok({});
            }
            if (verb === "zoom" && rest[0]) {
                if (!(await appAvailable()))
                    return ok({});
                const target = await paneOf(rest[0]);
                if (!target)
                    throw new Error(`herdr-app has no pane for terminal ${rest[0]}`);
                // herdr-app can only toggle and does not expose whether a pane is zoomed, so an explicit on/off cannot be honoured safely.
                if (rest[1] === "--toggle" || rest[1] === undefined)
                    await appDo("pane.zoom", { pane: target.pane });
                return ok({});
            }
            if (verb === "list") {
                const list = JSON.parse(await hc(["ls", "--json"]));
                const live = isRecord(list) && Array.isArray(list.terminals) ? list.terminals : [];
                // `where` is "space / tab": the closest thing herdr-core has to the legacy pane title.
                return ok({
                    panes: live.flatMap((t) => isRecord(t) && typeof t.address === "string" && t.state === "live"
                        ? [{ pane_id: t.address, ...(typeof t.cwd === "string" ? { cwd: t.cwd } : {}), ...(typeof t.where === "string" ? { title: t.where } : {}) }]
                        : []),
                });
            }
            if (verb === "wait-output") {
                const match = flag(rest, "--match");
                const terminal = rest.at(-1);
                if (match === undefined || !terminal || terminal.startsWith("--"))
                    throw new Error("herdr pane wait-output needs --match and a pane");
                // Legacy --timeout is milliseconds; hc wait takes seconds and exits 0 on timeout, naming why it ended.
                const ms = Number(flag(rest, "--timeout"));
                const seconds = Number.isFinite(ms) && ms > 0 ? Math.max(1, Math.ceil(ms / 1_000)) : 180;
                const out = JSON.parse(await hc(["wait", terminal, "--output", match, "--timeout", String(seconds), "--json"]));
                const reason = isRecord(out) && typeof out.reason === "string" ? out.reason : "unknown";
                if (reason !== "output")
                    throw new Error(`terminal ${terminal} did not print ${JSON.stringify(match)} (wait ended: ${reason})`);
                return ok({});
            }
        }
        if (group === "agent" && verb === "list") {
            const list = JSON.parse(await hc(["ls", "--json"]));
            const live = (isRecord(list) && Array.isArray(list.terminals) ? list.terminals : []).filter((t) => isRecord(t) && typeof t.address === "string" && t.state === "live");
            const shown = await terminals().catch(() => []);
            const focus = shown.length ? await focused().catch(() => undefined) : undefined;
            const agents = live.flatMap((t) => {
                const address = t.address;
                const inWindow = shown.find((s) => s.terminal === address);
                // An agent is a terminal whose program reports a status, as in Herdr.app's own agents list.
                if (!inWindow?.status)
                    return [];
                return [{
                        pane_id: address,
                        agent: inWindow.app ?? (typeof t.agent === "string" ? t.agent : "agent"),
                        agent_status: inWindow.status,
                        display_agent: inWindow.tabName && !/^\d+$/.test(inWindow.tabName) ? `${inWindow.spaceName} / ${inWindow.tabName}` : inWindow.spaceName || address,
                        ...(typeof t.cwd === "string" ? { cwd: t.cwd } : {}),
                        focused: focus !== undefined && inWindow.pane === focus,
                        workspace_id: inWindow.spaceId,
                    }];
            });
            return ok({ agents });
        }
        if (group === "agent" && verb === "get" && rest[0]) {
            const t = await get(rest[0]);
            return ok({ agent: { pane_id: t.address, ...(t.status?.app ? { agent: t.status.app } : {}), ...(t.status?.state ? { agent_status: t.status.state } : {}) } });
        }
        if (group === "agent" && rest[0]) {
            if (verb === "focus") {
                if (await appAvailable())
                    await appDo("agent.focus", { terminal: rest[0] });
                return ok({});
            }
            if (verb === "prompt" && rest[1] !== undefined) {
                await hc(["send", rest[0], rest[1]]);
                return ok({});
            }
            if (verb === "send-keys") {
                if (rest[1] === "esc")
                    await hc(["interrupt", rest[0]]);
                else
                    await hc(["keys", rest[0], ...rest.slice(1)]);
                return ok({});
            }
        }
        if (group === "tab") {
            if (verb === "create") {
                const before = rest.includes("--no-focus") ? await focused().catch(() => undefined) : undefined;
                const space = flag(rest, "--workspace");
                const folder = flag(rest, "--cwd");
                const name = flag(rest, "--label");
                const created = await appDo("tab.new", { ...(name ? { name } : {}), ...(space ? { space } : {}), ...(folder ? { folder } : {}) });
                await restoreFocus(before);
                if (typeof created.tab !== "string" || typeof created.terminal !== "string")
                    throw new Error("herdr-app did not report the new tab");
                return ok({ tab: { tab_id: created.tab }, root_pane: { pane_id: created.terminal } });
            }
            if (verb === "close" && rest[0]) {
                await appDo("tab.close", { id: rest[0], confirmed: true });
                return ok({});
            }
            if (verb === "focus" && rest[0]) {
                if (await appAvailable())
                    await appDo("tab.select", { id: rest[0] });
                return ok({});
            }
            if (verb === "rename" && rest[0] && rest[1] !== undefined) {
                if (await appAvailable())
                    await appDo("tab.rename", { id: rest[0], name: rest[1] });
                return ok({});
            }
        }
        if (group === "workspace" && verb === "rename" && rest[0] && rest[1] !== undefined) {
            if (await appAvailable()) {
                await appDo("space.rename", { id: rest[0], name: rest[1] });
                return ok({});
            }
            const own = process.env.HC_TERMINAL_ID;
            if (own)
                await hc(["label", own, `${SPACE_NAME_LABEL}=${rest[1]}`]);
            return ok({});
        }
        if (group === "workspace" && verb === "create") {
            const before = rest.includes("--no-focus") ? await focused().catch(() => undefined) : undefined;
            const name = flag(rest, "--label");
            const folder = flag(rest, "--cwd");
            const created = await appDo("space.new", { ...(name ? { name } : {}), ...(folder ? { folder } : {}) });
            await restoreFocus(before);
            if (typeof created.space !== "string" || typeof created.terminal !== "string")
                throw new Error("herdr-app did not report the new space");
            return ok({ workspace: { workspace_id: created.space }, root_pane: { pane_id: created.terminal, workspace_id: created.space } });
        }
        if (group === "workspace" && verb === "focus" && rest[0]) {
            if (await appAvailable())
                await appDo("space.select", { id: rest[0] });
            return ok({});
        }
        if (group === "worktree" && verb === "create") {
            const cwd = flag(rest, "--cwd");
            const branch = flag(rest, "--branch");
            const base = flag(rest, "--base");
            const label = flag(rest, "--label");
            // Herdr.app spaces are not tied to a checkout, so a worktree is made from the repository folder instead of from a space.
            if (!cwd)
                throw new Error("not_git_worktree: Herdr.app makes worktrees from the repository folder");
            if (!branch || !base || !label)
                throw new Error("herdr worktree create needs --branch, --base and --label");
            const path = join(dirname(cwd), `${basename(cwd)}-worktrees`, label);
            await git(cwd, ["worktree", "add", "-b", branch, path, base]);
            const before = rest.includes("--no-focus") ? await focused().catch(() => undefined) : undefined;
            const created = await appDo("space.new", { name: label, folder: path }).catch(async (error) => {
                await git(cwd, ["worktree", "remove", "--force", path]).catch(() => "");
                await git(cwd, ["branch", "-D", branch]).catch(() => "");
                throw error;
            });
            await restoreFocus(before);
            if (typeof created.space !== "string" || typeof created.terminal !== "string")
                throw new Error("herdr-app did not report the new space");
            return ok({ workspace: { workspace_id: created.space, worktree: { checkout_path: path } }, root_pane: { pane_id: created.terminal, cwd: path } });
        }
        if (group === "worktree" && verb === "remove") {
            const space = flag(rest, "--workspace");
            if (space)
                await appDo("space.close", { id: space, confirmed: true }).catch(() => undefined);
            // The checkout itself is removed with git by the caller's fallback, which knows its path.
            throw new Error("herdr-core does not manage git worktrees");
        }
        if (group === "notification" && verb === "show") {
            await notify(rest[0] ?? "OmO", flag(rest, "--body") ?? "");
            return ok({});
        }
        throw new Error(`not supported in Herdr.app (herdr-core): herdr ${args.slice(0, 2).join(" ")}`);
    };
}
