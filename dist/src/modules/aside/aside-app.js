import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.js";
import { commandOnPath } from "../../shared/paths.js";
export const PROVIDER_ID = "omo";
export function asideAccountDir(account = 0) {
    return join(process.env.ASIDE_HOME ?? join(homedir(), ".aside"), "u", String(account));
}
export function asideBin() {
    const candidates = [process.env.ASIDE_BIN, join(homedir(), ".local", "bin", process.platform === "win32" ? "aside.exe" : "aside")].filter((c) => !!c);
    return candidates.find((c) => existsSync(c)) ?? commandOnPath("aside");
}
/**
 * Aside sees the session's real model id under the "omo" provider: Aside keys its capability
 * handling (for example its untrusted-tool-output guard) on the model id, and plans compaction
 * from the context window, so both must describe the model that actually answers.
 */
export function providerEntry(port, token, model) {
    return {
        name: "OmO",
        baseUrl: `http://127.0.0.1:${port}/v1`,
        apiKey: token,
        api: "openai-completions",
        authHeader: true,
        models: [{ id: model.id, name: `OmO \u00b7 ${model.id}`, reasoning: true, input: ["text", "image"], contextWindow: model.contextWindow, maxTokens: model.maxTokens }],
    };
}
export function ensureProvider(port, token, model, account = 0) {
    const file = join(asideAccountDir(account), "models.json");
    const current = readJson(file, {});
    const providers = isRecord(current.providers) ? current.providers : {};
    const wanted = providerEntry(port, token, model);
    if (JSON.stringify(providers[PROVIDER_ID]) === JSON.stringify(wanted))
        return false;
    writeJsonAtomic(file, { ...current, providers: { ...providers, [PROVIDER_ID]: wanted } }, 0o644);
    return true;
}
export class AsideRepl {
    child;
    pending = new Map();
    nextId = 0;
    buffer = "";
    constructor(bin) {
        this.child = spawn(bin, ["mcp"], { stdio: ["pipe", "pipe", "ignore"] });
        this.child.stdout?.setEncoding("utf8").on("data", (chunk) => this.read(chunk));
        const end = (reason) => {
            for (const call of this.pending.values())
                call.reject(new Error(reason));
            this.pending.clear();
        };
        this.child.on("exit", (code) => end(`aside mcp exited (${code})`));
        this.child.on("error", (error) => end(`aside mcp did not start: ${error.message}`));
        this.child.stdin?.on("error", (error) => end(`aside mcp closed its input: ${error.message}`));
    }
    static async open(bin = asideBin()) {
        if (!bin)
            throw new Error("the Aside CLI is not installed (Aside > Settings > Developers > Install)");
        const repl = new AsideRepl(bin);
        try {
            await repl.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "omo-mods", version: "1" } });
            repl.child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} })}\n`);
            return repl;
        }
        catch (error) {
            repl.close();
            throw error;
        }
    }
    read(chunk) {
        this.buffer += chunk;
        for (let end = this.buffer.indexOf("\n"); end >= 0; end = this.buffer.indexOf("\n")) {
            const line = this.buffer.slice(0, end).trim();
            this.buffer = this.buffer.slice(end + 1);
            if (!line)
                continue;
            const message = JSON.parse(line);
            if (!isRecord(message) || typeof message.id !== "number")
                continue;
            const call = this.pending.get(message.id);
            this.pending.delete(message.id);
            if (isRecord(message.error))
                call?.reject(new Error(String(message.error.message)));
            else
                call?.resolve(message.result);
        }
    }
    request(method, params, timeoutMs = 30_000) {
        const id = ++this.nextId;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`aside mcp: ${method} timed out`));
            }, timeoutMs);
            this.pending.set(id, {
                resolve: (value) => {
                    clearTimeout(timer);
                    resolve(value);
                },
                reject: (error) => {
                    clearTimeout(timer);
                    reject(error);
                },
            });
            this.child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
        });
    }
    async run(code, title) {
        const result = await this.request("tools/call", { name: "repl", arguments: { title, code } }, 60_000);
        const content = isRecord(result) && Array.isArray(result.content) ? result.content : [];
        const text = content.map((part) => (isRecord(part) && part.type === "text" ? String(part.text) : "")).join("\n");
        if (isRecord(result) && result.isError === true)
            throw new Error(`Aside REPL: ${text}`);
        return text;
    }
    close() {
        this.child.stdin?.end();
        this.child.kill();
    }
}
export async function pointAsideAtOmo(repl, modelId) {
    const printed = await repl.run(`{ const savedModels = { defaultModel: aside.settings.get('defaultModel'), modelCategories: aside.settings.get('modelCategories') };
  const toOmo = (m) => ({ thinkingLevel: 'high', fastMode: false, ...(m ?? {}), provider: '${PROVIDER_ID}', modelId: ${JSON.stringify(modelId)} });
  aside.settings.set('defaultModel', toOmo(savedModels.defaultModel));
  aside.settings.set('modelCategories', Object.fromEntries(Object.entries(savedModels.modelCategories ?? {}).map(([k, v]) => [k, toOmo(v)])));
  console.log(JSON.stringify(savedModels)) }`, "Connecting Aside to OmO");
    const saved = JSON.parse(printed.trim().split("\n").at(-1) ?? "{}");
    return isRecord(saved) ? saved : {};
}
/** Restores the saved choices, but only where Aside still points at OmO, so a change the user made meanwhile wins. */
export async function restoreAsideModels(repl, saved) {
    await repl.run(`{ const savedModels = ${JSON.stringify(saved)};
  const isOmo = (m) => m && m.provider === '${PROVIDER_ID}';
  if (savedModels.defaultModel && isOmo(aside.settings.get('defaultModel'))) aside.settings.set('defaultModel', savedModels.defaultModel);
  const categories = { ...(aside.settings.get('modelCategories') ?? {}) };
  for (const [k, v] of Object.entries(savedModels.modelCategories ?? {})) if (isOmo(categories[k])) categories[k] = v;
  aside.settings.set('modelCategories', categories);
  console.log('restored') }`, "Disconnecting Aside from OmO");
}
/**
 * Adds, replaces or removes OmO's server in Aside's MCP settings, keeping every other server.
 * Aside's agent only offers tools from the cached inventory, which Aside otherwise fills when the
 * user presses Connect in its settings, so the inventory is written alongside the server.
 */
export async function setAsideMcpServer(repl, name, server) {
    const inventory = server ? { tools: server.tools, refreshedAt: new Date().toISOString() } : null;
    const printed = await repl.run(`{ const cur = aside.settings.get('mcp') ?? {};
  const servers = { ...(cur.servers ?? {}) };
  const inventories = { ...(cur.inventories ?? {}) };
  const entry = ${JSON.stringify(server?.entry ?? null)};
  const inventory = ${JSON.stringify(inventory)};
  if (entry) { servers[${JSON.stringify(name)}] = entry; inventories[${JSON.stringify(name)}] = inventory; }
  else { delete servers[${JSON.stringify(name)}]; delete inventories[${JSON.stringify(name)}]; }
  aside.settings.set('mcp', { ...cur, servers, inventories });
  console.log(JSON.stringify(aside.settings.get('mcp')?.servers?.[${JSON.stringify(name)}] ?? null)) }`, server ? "Sharing OmO sessions with Aside" : "Removing OmO from Aside's MCP servers");
    return JSON.parse(printed.trim().split("\n").at(-1) ?? "null");
}
export async function asideMcpServer(repl, name) {
    const printed = await repl.run(`console.log(JSON.stringify(aside.settings.get('mcp')?.servers?.[${JSON.stringify(name)}] ?? null))`, "Checking Aside's MCP servers");
    return JSON.parse(printed.trim().split("\n").at(-1) ?? "null");
}
const START_ASIDE = "Get-StartApps -Name Aside | Select-Object -First 1 | ForEach-Object { Start-Process \"shell:AppsFolder\\$($_.AppID)\" }";
/** Aside runs on macOS and Windows. */
export function bringAsideForward() {
    if (process.platform === "win32")
        execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", START_ASIDE], { windowsHide: true }, () => undefined);
    else if (process.platform === "darwin")
        execFile("open", ["-a", "Aside"], () => undefined);
}
