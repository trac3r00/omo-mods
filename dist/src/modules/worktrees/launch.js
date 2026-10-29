import { spawn } from "node:child_process";
import { basename, resolve } from "node:path";
import { inHerdr } from "../../shared/herdr.js";
import { extensionDataDir, resolveAgentDir } from "../../shared/paths.js";
import { defaultGit, defaultHerdr, WorktreeRegistry, Worktrees, WORKTREE_SESSION_ENV } from "./core.js";
export function interactiveLaunch(client, args) {
    const separator = args.indexOf("--");
    const flags = separator < 0 ? args : args.slice(0, separator);
    if (flags.some((arg) => ["--help", "-h", "--version", "-v", "-V"].includes(arg)))
        return false;
    const name = basename(client);
    if (name === "omo" || name === "pi") {
        if (flags.some((arg) => ["--print", "-p", "--multi-session", "--continue", "-c", "--resume", "-r", "--session", "--fork", "--rebind"].includes(arg)))
            return false;
        const mode = flags.indexOf("--mode");
        if (mode >= 0 && flags[mode + 1] !== "tui")
            return false;
        if (flags.some((arg) => arg.startsWith("--mode=") && arg !== "--mode=tui"))
            return false;
    }
    if (name === "claude" && flags.some((arg) => ["-p", "--print", "--resume", "-r", "--continue", "-c", "--fork-session"].includes(arg)))
        return false;
    const commands = {
        omo: ["auth", "config", "session", "sessions", "schedule", "update", "install", "uninstall"],
        pi: ["install", "remove", "update", "list", "config"],
        claude: ["auth", "mcp", "plugin", "install", "update", "doctor", "setup-token"],
        codex: ["exec", "e", "review", "login", "logout", "mcp", "mcp-server", "app-server", "completion", "sandbox", "debug", "apply", "resume", "fork", "cloud", "features"],
        opencode: ["auth", "run", "serve", "web", "mcp", "models", "session", "export", "import", "upgrade", "uninstall", "stats"],
    };
    return !commands[name]?.includes(flags[0] ?? "");
}
/** Create and focus the checkout before the actual client process is started. */
export async function launchAgent(command, options) {
    const [client, ...args] = command;
    if (!client)
        throw new Error("usage: omo-mods worktree launch -- <client> [args...]");
    if (!inHerdr(options.env, []) || options.env[WORKTREE_SESSION_ENV] === "1" || !interactiveLaunch(client, args)) {
        return options.run(command);
    }
    let cwd = options.cwd;
    const launchArgs = [...args];
    if (basename(client) === "codex") {
        for (let index = 0; index < launchArgs.length && launchArgs[index] !== "--"; index++) {
            const arg = launchArgs[index];
            if (arg === "-C" || arg === "--cd") {
                const directory = launchArgs[index + 1];
                if (!directory)
                    throw new Error(`${arg} requires a directory`);
                cwd = resolve(options.cwd, directory);
                launchArgs.splice(index, 2);
                index--;
            }
            else if (arg?.startsWith("--cd=") || arg?.startsWith("-C=")) {
                cwd = resolve(options.cwd, arg.slice(arg.indexOf("=") + 1));
                launchArgs.splice(index--, 1);
            }
        }
    }
    try {
        await options.git(cwd, ["rev-parse", "--show-toplevel"]);
    }
    catch (error) {
        if (error instanceof Error && "code" in error && error.code === 128)
            return options.run(command);
        throw error;
    }
    const agent = await options.create({ task: `${basename(client)} session`, cwd, command: [client, ...launchArgs] });
    await options.focus(agent.workspaceId);
    return 0;
}
export async function worktreeCommand(args) {
    try {
        if (args[0] !== "launch")
            throw new Error("usage: omo-mods worktree launch -- <client> [args...]");
        const command = args.slice(args[1] === "--" ? 2 : 1);
        const worktrees = new Worktrees(new WorktreeRegistry(extensionDataDir(resolveAgentDir())));
        return await launchAgent(command, {
            cwd: process.cwd(), env: process.env, git: defaultGit,
            create: (options) => worktrees.create(options),
            focus: async (workspaceId) => { await defaultHerdr(["workspace", "focus", workspaceId]); },
            run: async ([client, ...clientArgs]) => {
                if (!client)
                    throw new Error("missing client executable");
                return new Promise((resolve, reject) => {
                    const child = spawn(client, clientArgs, { stdio: "inherit" });
                    child.once("error", reject);
                    child.once("exit", (code, signal) => resolve(code ?? (signal === "SIGINT" ? 130 : signal === "SIGTERM" ? 143 : 1)));
                });
            },
        });
    }
    catch (error) {
        process.stderr.write(`worktree launch: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
}
