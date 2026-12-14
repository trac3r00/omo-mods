import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { extensionDataDir, resolveAgentDir } from "../../shared/paths.js";
import { hcMachines } from "../../shared/process.js";
import { deliverHere, deliverViaRunner, parseSessionRef, resolveRoute, SEND_EXIT, sendToRef } from "./session-ref.js";
const USAGE = `usage: omo-mods session send <omo://ref> [text... | -] [--json] [--timeout SECONDS]
       omo-mods session resolve <omo://ref>
Sends a message to the OmO session a Session Ref names, over the SSH/Herdr route (no OmO account relay).
Text comes from the arguments, or from stdin with - or when no text is given.
Exit: 0 delivered, 2 unresolved, 3 unreachable, 4 not found, 5 not running, 6 refused.
`;
function option(args, name) {
    const at = args.indexOf(name);
    if (at < 0)
        return undefined;
    const [value] = args.splice(at, 2).slice(1);
    if (value === undefined)
        throw new Error(`${name} needs a value`);
    return value;
}
function report(outcome, json) {
    if (json)
        process.stdout.write(`${JSON.stringify(outcome)}\n`);
    else
        (outcome.status === "delivered" ? process.stdout : process.stderr).write(`${outcome.status}: ${outcome.message}\n`);
    return SEND_EXIT[outcome.status];
}
export async function sessionCommand(argv) {
    const args = [...argv];
    const sub = args.shift();
    if (!sub || sub === "--help" || sub === "-h" || sub === "help") {
        process.stdout.write(USAGE);
        return sub ? 0 : 1;
    }
    const json = args.includes("--json");
    if (json)
        args.splice(args.indexOf("--json"), 1);
    try {
        const seconds = Number(option(args, "--timeout") ?? 15);
        if (!Number.isFinite(seconds) || seconds <= 0)
            throw new Error("--timeout must be a positive number of seconds");
        const timeoutMs = seconds * 1000;
        const runner = option(args, "--runner");
        const dataDir = extensionDataDir(resolveAgentDir());
        const stdin = () => readFileSync(0, "utf8");
        switch (sub) {
            case "send": {
                const [ref, ...words] = args;
                if (!ref)
                    throw new Error("send needs a Session Ref");
                const text = words.length === 0 || (words.length === 1 && words[0] === "-") ? stdin() : words.join(" ");
                return report(await sendToRef(ref, text, { dataDir, timeoutMs }), json);
            }
            case "deliver": {
                const [id] = args;
                if (!id)
                    throw new Error("deliver needs a session id");
                const text = stdin();
                return report(runner ? await deliverViaRunner(dataDir, runner, id, text, timeoutMs) : await deliverHere(dataDir, id, text, timeoutMs), true);
            }
            case "resolve": {
                const [ref] = args;
                if (!ref)
                    throw new Error("resolve needs a Session Ref");
                const parsed = parseSessionRef(ref);
                const route = resolveRoute(parsed, hostname(), await hcMachines());
                if ("status" in route)
                    return report(route, json);
                process.stdout.write(`${JSON.stringify({ ...parsed, route })}\n`);
                return 0;
            }
            default:
                process.stderr.write(USAGE);
                return 1;
        }
    }
    catch (error) {
        return report({ status: "refused", message: error instanceof Error ? error.message : String(error) }, json);
    }
}
