import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { extensionPackageRoot } from "../../shared/paths.js";
const exec = promisify(execFile);
export const LSREGISTER = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
export const LINK_HANDLER_ID = "local.omo-mods.file-open";
export const linkHandlerPath = () => join(homedir(), "Applications", "OmoFileOpen.app");
const run = async (file, args) => (await exec(file, args, { timeout: 10_000, maxBuffer: 1024 * 1024 })).stdout.trim();
/** Read Launch Services' actual selected application, not merely a file or our installation receipt. */
export async function registeredLinkHandler(execute = run) {
    const script = 'ObjC.import("AppKit"); const u = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("omo-open:///")); u.isNil() ? "" : ObjC.unwrap(u.path);';
    const path = await execute("/usr/bin/osascript", ["-l", "JavaScript", "-e", script]);
    return path || undefined;
}
export async function linkHandlerRegistered() {
    if (process.platform !== "darwin" || !existsSync(linkHandlerPath()))
        return false;
    try {
        return await registeredLinkHandler() === linkHandlerPath();
    }
    catch {
        return false;
    }
}
function owned(path) {
    const plist = join(path, "Contents", "Info.plist");
    return existsSync(plist) && /<key>CFBundleIdentifier<\/key>\s*<string>local\.omo-mods\.file-open<\/string>/.test(readFileSync(plist, "utf8"));
}
export async function linkHandlerCommand(args, options = {}) {
    const out = options.out ?? ((text) => process.stdout.write(`${text}\n`));
    const execute = options.run ?? run;
    const target = resolve(options.target ?? linkHandlerPath());
    const source = options.source ?? join(extensionPackageRoot(), "herdr-app", "tools", "OmoFileOpen.app");
    try {
        if ((options.platform ?? process.platform) !== "darwin")
            throw new Error("The omo-open handler requires macOS.");
        const action = args[0];
        if (args.length !== 1 || !["install", "uninstall", "status"].includes(action ?? "")) {
            throw new Error("usage: omo-mods herdr link-handler install|uninstall|status");
        }
        if (existsSync(target) && !owned(target))
            throw new Error(`Refusing to replace or remove an unrecognized application: ${target}`);
        if (action === "install") {
            if (!owned(source))
                throw new Error(`Handler source bundle is missing or unrecognized: ${source}`);
            if (resolve(source) === target)
                throw new Error("Install destination must differ from the source bundle.");
            mkdirSync(dirname(target), { recursive: true });
            if (existsSync(target))
                rmSync(target, { recursive: true });
            cpSync(source, target, { recursive: true });
            await execute(LSREGISTER, ["-f", target]);
        }
        else if (action === "uninstall") {
            if (existsSync(target)) {
                await execute(LSREGISTER, ["-u", target]);
                rmSync(target, { recursive: true });
            }
            out(`Uninstalled omo-open handler: ${target}`);
            return 0;
        }
        const selected = await registeredLinkHandler(execute);
        const registered = existsSync(target) && selected === target;
        out(`omo-open: ${registered ? "registered" : "not registered"}\nBundle: ${target}\nIdentifier: ${LINK_HANDLER_ID}\nSelected: ${selected ?? "none"}`);
        return registered ? 0 : 1;
    }
    catch (error) {
        out(`link-handler: ${error instanceof Error ? error.message : String(error)}`);
        return 1;
    }
}
