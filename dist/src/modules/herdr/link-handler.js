import { execFile } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { commandOnPath, extensionPackageRoot, extensionStateDir, runningStandaloneOmo } from "../../shared/paths.js";
const exec = promisify(execFile);
export const LSREGISTER = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
export const LINK_HANDLER_ID = "local.omo-mods.file-open";
export const linkHandlerPath = (platform = process.platform) => platform === "darwin" ? join(homedir(), "Applications", "OmoFileOpen.app") : join(extensionStateDir(), "omo-open.mjs");
const run = async (file, args) => (await exec(file, args, { timeout: 10_000, maxBuffer: 1024 * 1024 })).stdout.trim();
/** Read Launch Services' actual selected application, not merely a file or our installation receipt. */
export async function registeredLinkHandler(execute = run) {
    const script = 'ObjC.import("AppKit"); const u = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("omo-open:///")); u.isNil() ? "" : ObjC.unwrap(u.path);';
    const path = await execute("/usr/bin/osascript", ["-l", "JavaScript", "-e", script]);
    return path || undefined;
}
export async function linkHandlerRegistered() {
    if (!existsSync(linkHandlerPath()))
        return false;
    try {
        return process.platform === "darwin" ? await registeredLinkHandler() === linkHandlerPath() : await scriptHandler(process.platform, linkHandlerPath(), run).selected();
    }
    catch {
        return false;
    }
}
function owned(path) {
    const plist = join(path, "Contents", "Info.plist");
    return existsSync(plist) && /<key>CFBundleIdentifier<\/key>\s*<string>local\.omo-mods\.file-open<\/string>/.test(readFileSync(plist, "utf8"));
}
const REGISTRY = "HKCU\\Software\\Classes\\omo-open";
const DESKTOP_ENTRY = "omo-mods-open.desktop";
const SCHEME = "x-scheme-handler/omo-open";
/** The program that runs the handler: links are opened by the desktop, which cannot set BUN_BE_BUN for a standalone OmO. */
function scriptRuntime() {
    const runtime = commandOnPath("bun") ?? commandOnPath("node") ?? (runningStandaloneOmo() ? undefined : process.execPath);
    if (!runtime)
        throw new Error("Opening file links needs Bun or Node.js on PATH.");
    return runtime;
}
/** Windows keeps the handler in the user's registry, Linux in a desktop entry; both start the same script. */
export function scriptHandler(platform, script, execute, runtime = scriptRuntime, dataHome = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share")) {
    if (platform === "win32") {
        const command = () => execute("reg.exe", ["query", `${REGISTRY}\\shell\\open\\command`, "/ve"]).catch(() => "");
        return {
            register: async () => {
                await execute("reg.exe", ["add", REGISTRY, "/ve", "/d", "URL:OmO file link", "/f"]);
                await execute("reg.exe", ["add", REGISTRY, "/v", "URL Protocol", "/d", "", "/f"]);
                await execute("reg.exe", ["add", `${REGISTRY}\\shell\\open\\command`, "/ve", "/d", `conhost.exe --headless "${runtime()}" "${script}" "%1"`, "/f"]);
            },
            unregister: async () => {
                if ((await command()).includes(script))
                    await execute("reg.exe", ["delete", REGISTRY, "/f"]);
            },
            selected: async () => (await command()).includes(`"${script}"`),
        };
    }
    const entry = join(dataHome, "applications", DESKTOP_ENTRY);
    const argument = (text) => `"${text.replace(/[\\"\`$]/g, "\\$&").replaceAll("\\", "\\\\").replaceAll("%", "%%")}"`;
    return {
        register: async () => {
            mkdirSync(dirname(entry), { recursive: true });
            writeFileSync(entry, `[Desktop Entry]\nType=Application\nName=OmO file links\nNoDisplay=true\nExec=${argument(runtime())} ${argument(script)} %u\nMimeType=${SCHEME};\n`);
            try {
                await execute("xdg-mime", ["default", DESKTOP_ENTRY, SCHEME]);
            }
            catch (error) {
                rmSync(entry, { force: true });
                throw new Error(`xdg-mime could not register the handler; install xdg-utils (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
            }
        },
        unregister: async () => rmSync(entry, { force: true }),
        selected: async () => existsSync(entry) && await execute("xdg-mime", ["query", "default", SCHEME]).catch(() => "") === DESKTOP_ENTRY,
    };
}
async function scriptHandlerCommand(action, platform, script, source, execute, out) {
    const handler = scriptHandler(platform, script, execute);
    if (action === "install") {
        mkdirSync(dirname(script), { recursive: true });
        copyFileSync(source, script);
        await handler.register();
    }
    else if (action === "uninstall") {
        await handler.unregister();
        rmSync(script, { force: true });
        out(`Uninstalled omo-open handler: ${script}`);
        return 0;
    }
    const registered = existsSync(script) && await handler.selected();
    out(`omo-open: ${registered ? "registered" : "not registered"}\nScript: ${script}`);
    return registered ? 0 : 1;
}
export async function linkHandlerCommand(args, options = {}) {
    const out = options.out ?? ((text) => process.stdout.write(`${text}\n`));
    const execute = options.run ?? run;
    const platform = options.platform ?? process.platform;
    const target = resolve(options.target ?? linkHandlerPath(platform));
    const source = options.source ?? join(extensionPackageRoot(), "herdr-app", "tools", platform === "darwin" ? "OmoFileOpen.app" : "omo-open.mjs");
    try {
        const action = args[0];
        if (args.length !== 1 || !["install", "uninstall", "status"].includes(action ?? "")) {
            throw new Error("usage: omo-mods herdr link-handler install|uninstall|status");
        }
        if (platform !== "darwin")
            return await scriptHandlerCommand(action ?? "", platform, target, source, execute, out);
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
