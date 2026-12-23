import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isRecord } from "../../shared/data.js";
export class BotError extends Error {
    constructor(message) { super(message); this.name = "BotError"; }
}
export function botText(value, name, max = 20_000) {
    if (typeof value !== "string" || !value.trim() || value.length > max || value.includes("\0"))
        throw new BotError(`${name} must be nonempty text of at most ${max} characters`);
    return value;
}
export function parseBots(raw) {
    if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.bots) || raw.bots.length > 100)
        throw new BotError("Invalid bots configuration (expected version 1 and at most 100 bots)");
    const names = new Map();
    return raw.bots.map((value) => {
        if (!isRecord(value))
            throw new BotError("Invalid bot entry");
        const id = botText(value.id, "Bot id", 100);
        if (!/^[\w.-]+$/.test(id) || ["list", "status"].includes(id.toLowerCase()))
            throw new BotError("Invalid or reserved bot id");
        const label = botText(value.label, "Bot label", 160);
        let adapter;
        switch (value.adapter) {
            case "bop":
            case "hermes":
            case "openclaw":
            case "app":
            case "terminal":
            case "openai-chat":
                adapter = value.adapter;
                break;
            default: throw new BotError("Unsupported bot adapter");
        }
        for (const name of new Set([id.toLowerCase(), label.toLowerCase()])) {
            if (names.has(name))
                throw new BotError("Bot ids and labels must be unambiguous");
            names.set(name, id);
        }
        const bot = { id, label, adapter };
        for (const key of ["machine", "command", "thread", "sessionKey", "app", "terminal", "baseUrl", "model", "apiKey", "cwd"]) {
            if (value[key] !== undefined)
                bot[key] = botText(value[key], `Bot ${key}`, 4096);
        }
        for (const key of ["machine", "terminal", "thread", "sessionKey"]) {
            if (bot[key]?.startsWith("-"))
                throw new BotError(`Invalid bot ${key}`);
        }
        if (adapter === "app" && !bot.app)
            throw new BotError("App bot needs app");
        if (adapter === "terminal" && !bot.terminal)
            throw new BotError("Terminal bot needs terminal");
        if (adapter === "openai-chat") {
            if (!bot.baseUrl)
                throw new BotError("OpenAI bot needs baseUrl");
            let url;
            try {
                url = new URL(bot.baseUrl);
            }
            catch {
                throw new BotError("Invalid bot baseUrl");
            }
            if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
                throw new BotError("Invalid bot baseUrl");
            if (bot.machine)
                throw new BotError("OpenAI HTTP bots use baseUrl, not machine");
        }
        return bot;
    });
}
export function readBots() {
    let text;
    try {
        text = readFileSync(join(process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app"), "omo-bots.json"), "utf8");
    }
    catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT")
            return [];
        throw new BotError("Could not read bots configuration");
    }
    let raw;
    try {
        raw = JSON.parse(text);
    }
    catch {
        throw new BotError("Invalid bots configuration JSON");
    }
    return parseBots(raw);
}
export const botExec = (command, args, options) => new Promise((resolve, reject) => {
    execFile(command, args, { ...options, encoding: "utf8", maxBuffer: 2 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error && (error.killed || error.name === "AbortError" || typeof error.code !== "number")) {
            reject(new BotError(error.name === "AbortError" ? "Bot command cancelled" : error.killed ? "Bot command timed out" : "Bot command could not start"));
        }
        else
            resolve({ code: error ? Number(error.code) : 0, stdout, stderr });
    });
});
/** Asks whether an app is running: by its bundle on macOS, by its program's name elsewhere. */
export function appProbe(platform, app, bundle) {
    const program = app.split(/[\\/]/).at(-1) ?? "";
    if (platform === "win32")
        return ["tasklist.exe", ["/FI", `IMAGENAME eq ${program.replace(/\.exe$/i, "")}.exe`, "/FO", "CSV", "/NH"]];
    if (platform === "darwin")
        return ["/usr/bin/pgrep", ["-f", bundle]];
    return ["pgrep", ["-ix", "--", program.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")]];
}
function object(text) {
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch {
        throw new BotError("Bot returned invalid JSON");
    }
    if (!isRecord(parsed))
        throw new BotError("Bot returned invalid JSON");
    return parsed;
}
/** Commands are always argv, including the remote hop; no shell interpolation. */
export class BotAdapters {
    exec;
    fetcher;
    sessions = new Map();
    systems = new Map();
    messages = new Map();
    constructor(deps = {}) {
        this.exec = deps.exec ?? botExec;
        this.fetcher = deps.fetch ?? fetch;
    }
    run(bot, command, args, signal, timeout = 180_000) {
        return this.exec(bot.machine ? "hc" : command, bot.machine ? ["exec", "--on", bot.machine, ...(bot.cwd ? ["--cwd", bot.cwd] : []), "--", command, ...args] : args, { timeout, ...(bot.cwd && !bot.machine ? { cwd: bot.cwd } : {}), ...(signal ? { signal } : {}) });
    }
    async checked(bot, command, args, signal, timeout = 180_000) {
        const result = await this.run(bot, command, args, signal, timeout);
        // Exec errors can include the whole argv (and the full handoff), so only expose a fixed error.
        if (result.code !== 0)
            throw new BotError(`Bot command failed (exit ${result.code})`);
        return result.stdout;
    }
    /** Windows has no uname; every other system names itself with it. */
    async systemOf(bot, signal) {
        const machine = bot.machine ?? "";
        const known = this.systems.get(machine);
        if (known)
            return known;
        const { code, stdout, stderr } = await this.run({ ...bot, cwd: undefined }, "uname", ["-s"], signal, 8_000);
        const name = stdout.split(/\r?\n/).map((line) => line.trim()).find((line) => /^(?:Darwin|Linux|(?:MINGW\d*|MSYS|CYGWIN|Windows)_NT\S*)$/.test(line));
        const missing = code !== 0 && /cannot start uname: program not found|'uname' is not recognized/i.test(stderr);
        if (!missing && !name)
            throw new BotError(`${machine} did not answer`);
        const system = name === "Darwin" ? "darwin" : name === "Linux" ? "linux" : "win32";
        this.systems.set(machine, system);
        return system;
    }
    async status(bot, signal) {
        try {
            switch (bot.adapter) {
                case "openai-chat": return { state: "ready", detail: "HTTP endpoint configured" };
                case "app": {
                    // Anchored to the bundle's own executable folder (helpers live under Contents/Frameworks), with a bracketed
                    // first letter so the pattern never matches this pgrep's own command line.
                    const name = (bot.app ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                    const pattern = name ? `/[${name[0]}]${name.slice(1)}\\.app/Contents/MacOS/` : "";
                    const result = await this.run(bot, ...appProbe(bot.machine ? await this.systemOf(bot, signal) : process.platform, bot.app ?? "", pattern), signal, 8_000);
                    const where = bot.machine ? ` on ${bot.machine}` : "";
                    return result.code === 0 && !/^INFO:|^$/.test(result.stdout.trim()) ? { state: "unknown", detail: `app running${where} · its chats live in the app (no API)` } : { state: "unavailable", detail: `app not running${where}` };
                }
                case "terminal": {
                    const raw = object(await this.checked(bot, "hc", ["get", bot.terminal ?? "", "--json"], signal, 8_000));
                    const state = raw.status ?? (isRecord(raw.result) ? raw.result.status : undefined);
                    return { state: state === "working" ? "busy" : "ready" };
                }
                case "hermes": {
                    const result = await this.run(bot, bot.command ?? "hermes", ["gateway", "status"], signal, 8_000);
                    return { state: result.code === 127 ? "unavailable" : "ready", detail: "Hermes CLI" };
                }
                case "openclaw": {
                    const raw = object(await this.checked(bot, bot.command ?? "openclaw", ["gateway", "health", "--json"], signal, 8_000));
                    return { state: raw.ok === false ? "unavailable" : "ready" };
                }
                case "bop": {
                    const result = await this.run(bot, bot.command ?? "bop", ["status"], signal, 8_000);
                    if (result.code !== 0)
                        return { state: "unavailable" };
                    const raw = object(result.stdout);
                    const active = Array.isArray(raw.activeJobs) ? raw.activeJobs.length : Number(raw.activeJobs) || 0;
                    return { state: raw.stopping || (isRecord(raw.autonomy) && raw.autonomy.stopped) ? "unavailable" : active > 0 ? "busy" : "ready", detail: `${active} running` };
                }
            }
        }
        catch (error) {
            if (signal?.aborted)
                throw error;
            return { state: "unavailable", detail: "Status check failed" };
        }
    }
    async send(bot, text, signal) {
        switch (bot.adapter) {
            case "app": throw new BotError("App bots are status-only");
            case "bop": {
                const id = randomUUID();
                await this.checked(bot, bot.command ?? "bop", ["enqueue", text, "--chat", "--thread", bot.thread ?? "local:herdr", "--id", id], signal);
                return { pending: id, status: "queued" };
            }
            case "hermes": {
                const session = this.sessions.get(bot.id) ?? bot.sessionKey;
                const reply = await this.checked(bot, bot.command ?? "hermes", ["chat", ...(session ? ["--resume", session] : []), "--oneshot", "-Q", "-q", text], signal);
                const next = /session[^:]*:\s*([\w-]{6,})/i.exec(reply)?.[1];
                if (next)
                    this.sessions.set(bot.id, next);
                return { text: reply.trim() };
            }
            case "openclaw": {
                const raw = object(await this.checked(bot, bot.command ?? "openclaw", ["agent", "--session-key", bot.sessionKey ?? "agent:main:main", "--message", text, "--json"], signal));
                const payloads = isRecord(raw.result) && Array.isArray(raw.result.payloads) ? raw.result.payloads : [];
                const reply = payloads.flatMap((part) => isRecord(part) && typeof part.text === "string" ? [part.text] : []).join("\n\n");
                return { text: reply || `(${String(raw.status)})`, failed: raw.status !== "ok" };
            }
            case "terminal": {
                await this.checked(bot, "hc", ["send", bot.terminal ?? "", text, "--if", "idle", "--wait", "--timeout", "180"], signal);
                return { text: (await this.checked(bot, "hc", ["read", bot.terminal ?? "", "--lines", "40"], signal)).trim() };
            }
            case "openai-chat": {
                const messages = [...(this.messages.get(bot.id) ?? []).slice(-20), { role: "user", content: text }];
                const timeout = AbortSignal.timeout(180_000);
                const response = await this.fetcher(`${bot.baseUrl?.replace(/\/$/, "")}/chat/completions`, {
                    method: "POST",
                    headers: { "content-type": "application/json", ...(bot.apiKey ? { authorization: `Bearer ${bot.apiKey}` } : {}) },
                    body: JSON.stringify({ model: bot.model, messages, stream: false }),
                    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
                });
                if (!response.ok)
                    throw new BotError(`Bot HTTP request failed (${response.status})`);
                const raw = await response.json();
                const choice = isRecord(raw) && Array.isArray(raw.choices) ? raw.choices[0] : undefined;
                const reply = isRecord(choice) && isRecord(choice.message) ? choice.message.content : undefined;
                if (typeof reply !== "string" || !reply.trim())
                    throw new BotError("Bot returned no reply");
                this.messages.set(bot.id, [...messages, { role: "assistant", content: reply }]);
                return { text: reply };
            }
        }
    }
    async poll(bot, id, signal) {
        if (bot.adapter !== "bop")
            throw new BotError("Only Bop jobs can be polled");
        const raw = object(await this.checked(bot, bot.command ?? "bop", ["jobs", id], signal));
        if (typeof raw.status !== "string")
            throw new BotError("Bop job has no status");
        if (["queued", "running", "ready", "sending"].includes(raw.status))
            return { pending: id, status: raw.status };
        return { text: typeof raw.response === "string" ? raw.response : typeof raw.error === "string" ? raw.error : `(${raw.status})`, failed: Boolean(raw.error) || raw.status === "failed" };
    }
}
