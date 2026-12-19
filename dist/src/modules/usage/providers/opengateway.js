var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx, extraExtensions, ignoreCase) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        if (extraExtensions) {
            for (var extension in extraExtensions) {
                var suffix = path.slice(-extension.length);
                if (suffix === extension || ignoreCase && suffix.toLowerCase() === extension.toLowerCase()) {
                    var output = extraExtensions[extension];
                    return output === extension ? path : path.slice(0, -extension.length) + output;
                }
            }
        }
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { existsSync, mkdirSync, readlinkSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { extensionStateDir, omoAiRoot } from "../../../shared/paths.js";
import { isRecord } from "../../../shared/data.js";
export const OPENGATEWAY_BILLING_URL = "https://opengateway.ai/billing";
export const OPENGATEWAY_LOGIN_URL = "https://opengateway.ai/login";
export const OPENGATEWAY_PROFILE = join(extensionStateDir(), "opengateway-browser");
export const OPENGATEWAY_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export class OpenGatewayBalanceError extends Error {
    name = "OpenGatewayBalanceError";
    reason;
    constructor(reason, message) {
        super(message);
        this.reason = reason;
    }
}
export function parseOpenGatewayBilling(raw) {
    if (isRecord(raw) && raw.loginRequired === true) {
        throw new OpenGatewayBalanceError("login-required", "OpenGateway Billing session is signed out in the dedicated monitor profile; run /usage opengateway login");
    }
    const match = isRecord(raw) && typeof raw.balanceText === "string"
        ? /^\s*Current balance\s*(-?)\s*\$\s*(-?)\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)\s*$/.exec(raw.balanceText)
        : null;
    // A balance can go below zero ("$-0.04" or "-$0.04") when the last request overspent it.
    const balance = match?.[3] === undefined ? Number.NaN : (match[1] || match[2] ? -1 : 1) * Number(match[3].replaceAll(",", ""));
    if (!Number.isFinite(balance)) {
        throw new OpenGatewayBalanceError("unavailable", `OpenGateway Billing balance unavailable: ${OPENGATEWAY_BILLING_URL}`);
    }
    const team = isRecord(raw) && typeof raw.team === "string" ? raw.team.replace(/\s+/g, " ").trim() : undefined;
    return {
        windows: [], subLimits: [], models: [],
        credits: { kind: "api-balance", enabled: true, usable: balance > 0, balance, currency: "USD" },
        tier: balance > 0 ? "included" : "exhausted",
        ...(team ? { plan: `Browser: ${team}` } : {}),
    };
}
/** Chrome's lock identifies only this extension-owned profile, never the user's normal browser. */
export function openGatewayProfilePid(profile = OPENGATEWAY_PROFILE) {
    const lock = join(profile, "SingletonLock");
    let target;
    try {
        target = readlinkSync(lock);
    }
    catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT")
            return undefined;
        throw error;
    }
    const pid = Number(/-(\d+)$/.exec(target)?.[1]);
    if (!Number.isInteger(pid) || pid <= 0)
        return undefined;
    try {
        process.kill(pid, 0);
        return pid;
    }
    catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ESRCH")
            return undefined;
        throw error;
    }
}
/** A background read finishes well within this; one still running past it has hung. */
export const MONITOR_READ_DEADLINE_MS = 60_000;
const STALE_MONITOR_MS = 2 * MONITOR_READ_DEADLINE_MS;
function elapsedMs(etime) {
    const [days, clock] = etime.includes("-") ? etime.split("-") : ["0", etime];
    const parts = (clock ?? "").split(":").map(Number).reverse();
    return ((Number(days) * 86_400) + (parts[0] ?? 0) + (parts[1] ?? 0) * 60 + (parts[2] ?? 0) * 3600) * 1000;
}
/**
 * The lock holder is a headless monitor Chrome on this profile that outlived any read: a hung read leaked it.
 * Headless means no window, so no person can be signing in there; a visible login window is never stale.
 */
export function staleMonitorPid(profile = OPENGATEWAY_PROFILE, inspect = (pid) => {
    try {
        return execFileSync("ps", ["-o", "etime=,command=", "-p", String(pid)], { encoding: "utf8" }).trim();
    }
    catch {
        return "";
    }
}) {
    const pid = openGatewayProfilePid(profile);
    if (pid === undefined)
        return undefined;
    const line = inspect(pid);
    const [etime = "", ...rest] = line.split(/\s+/);
    const command = rest.join(" ");
    if (!command.includes("--headless") || !command.includes("opengateway-browser"))
        return undefined;
    return elapsedMs(etime) > STALE_MONITOR_MS ? pid : undefined;
}
async function endProcess(pid) {
    const alive = () => {
        try {
            process.kill(pid, 0);
            return true;
        }
        catch {
            return false;
        }
    };
    try {
        process.kill(pid, "SIGTERM");
    }
    catch {
        return;
    }
    for (let i = 0; i < 30 && alive(); i++)
        await new Promise((r) => setTimeout(r, 100));
    if (alive()) {
        try {
            process.kill(pid, "SIGKILL");
        }
        catch {
            // Already gone.
        }
    }
}
/** Ends a leaked headless monitor Chrome so the profile is usable again; returns whether it did. */
export async function clearStaleMonitor(profile = OPENGATEWAY_PROFILE) {
    const pid = staleMonitorPid(profile);
    if (pid === undefined)
        return false;
    await endProcess(pid);
    return true;
}
let loginBrowser;
/** Google sign-in runs in an ordinary app instance, without CDP or automation flags. */
export async function openOpenGatewayLogin(options = {}) {
    const profile = options.profile ?? OPENGATEWAY_PROFILE;
    const browserPath = options.browserPath ?? OPENGATEWAY_CHROME;
    await clearStaleMonitor(profile);
    if (openGatewayProfilePid(profile) !== undefined) {
        throw new OpenGatewayBalanceError("profile-busy", "OpenGateway monitor profile is already open (a balance read is running; try again in a minute)");
    }
    if (process.platform !== "darwin" || !existsSync(browserPath)) {
        throw new OpenGatewayBalanceError("unavailable", "OpenGateway monitor login requires Google Chrome on macOS");
    }
    mkdirSync(profile, { recursive: true, mode: 0o700 });
    await new Promise((resolve, reject) => {
        const child = spawn(browserPath, [
            "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`, OPENGATEWAY_LOGIN_URL
        ], { stdio: "ignore" });
        child.once("error", reject);
        child.once("spawn", () => {
            loginBrowser = child;
            child.unref();
            resolve();
        });
    });
}
export async function finishOpenGatewayLogin() {
    const child = loginBrowser;
    if (!child)
        return;
    if (child.exitCode !== null || child.signalCode !== null) {
        loginBrowser = undefined;
        return;
    }
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(new OpenGatewayBalanceError("profile-busy", "Dedicated OpenGateway browser did not exit")), 8_000);
        const finish = (error) => {
            clearTimeout(timer);
            child.removeListener("exit", exited);
            child.removeListener("error", finish);
            if (error)
                reject(error);
            else {
                loginBrowser = undefined;
                resolve();
            }
        };
        const exited = () => finish();
        child.once("exit", exited);
        child.once("error", finish);
        if (!child.kill("SIGTERM")) {
            finish(new OpenGatewayBalanceError("profile-busy", "Could not close the dedicated OpenGateway browser"));
        }
    });
}
/** Wait for the labeled card, not a delay or a random dollar value from the top-up buttons. */
const BILLING_READING = `new Promise(resolve => {
	let observer;
	let timer;
	let settle;
	let candidate = "";
	const finish = value => { observer?.disconnect(); clearTimeout(timer); clearTimeout(settle); resolve(value); };
	const read = () => {
		const main = document.querySelector("main");
		const label = [...(main?.querySelectorAll("*") ?? [])].find(e =>
			e.childElementCount === 0 && e.textContent.trim() === "Current balance");
		const balanceText = label?.parentElement?.textContent;
		if (balanceText && /\\$\\s*-?\\s*\\d/.test(balanceText)) {
			const team = [...document.querySelectorAll("button")].find(e => /Team/.test(e.textContent))?.innerText;
			const next = balanceText + "\\n" + (team ?? "");
			if (next !== candidate) {
				candidate = next;
				clearTimeout(settle);
				settle = setTimeout(() => finish({ balanceText, team }), 600);
			}
		} else if (document.querySelector('a[href="/login"]') ||
			/Log in to OpenGateway/.test(document.querySelector("h1")?.textContent ?? "")) {
			finish({ loginRequired: true });
		}
	};
	observer = new MutationObserver(read);
	observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
	timer = setTimeout(() => finish({}), 15000);
	read();
})`;
export async function readOpenGatewayBalance(_key, signal, options = {}) {
    const profile = options.profile ?? OPENGATEWAY_PROFILE;
    if (!existsSync(join(profile, "Default")))
        return parseOpenGatewayBilling({ loginRequired: true });
    await clearStaleMonitor(profile);
    if (openGatewayProfilePid(profile) !== undefined) {
        throw new OpenGatewayBalanceError("profile-busy", "OpenGateway monitor profile in use; finish /usage opengateway login");
    }
    const root = omoAiRoot();
    const entry = root && join(root, "plugin", "skills", "browser", "runtime", "omowright", "index.js");
    const browserPath = options.browserPath ?? OPENGATEWAY_CHROME;
    if (!entry || !existsSync(entry) || !existsSync(browserPath)) {
        throw new OpenGatewayBalanceError("unavailable", "OpenGateway background monitor requires OmO's browser runtime and Google Chrome");
    }
    signal?.throwIfAborted();
    mkdirSync(profile, { recursive: true, mode: 0o700 });
    const engine = await import(__rewriteRelativeImportExtension(pathToFileURL(entry).href));
    const browser = await engine.connectPipe({
        browserPath,
        browserArgs: ["--headless", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`],
        storageRoot: profile,
        commandTimeoutMs: 20_000,
        readinessTimeoutMs: 8_000,
    });
    const chromePid = openGatewayProfilePid(profile);
    const abort = () => { void browser.close(); };
    signal?.addEventListener("abort", abort, { once: true });
    let deadline;
    try {
        signal?.throwIfAborted();
        const read = (async () => {
            const page = await browser.newTab();
            await page.goto(OPENGATEWAY_BILLING_URL, { waitUntil: "commit" });
            return parseOpenGatewayBilling(await page.evaluate(BILLING_READING));
        })();
        const timedOut = new Promise((_, reject) => {
            deadline = setTimeout(() => reject(new OpenGatewayBalanceError("unavailable", "OpenGateway Billing read timed out")), MONITOR_READ_DEADLINE_MS);
        });
        return await Promise.race([read, timedOut]);
    }
    finally {
        clearTimeout(deadline);
        signal?.removeEventListener("abort", abort);
        // The 5 s cap is cleared once close() wins, so a finished read leaves no timer running behind it.
        let closeCap;
        await Promise.race([browser.close().catch(() => undefined), new Promise((r) => { closeCap = setTimeout(r, 5_000); })]);
        clearTimeout(closeCap);
        // close() can hang with the page; the Chrome it started must not outlive the read and lock the profile.
        if (chromePid !== undefined && openGatewayProfilePid(profile) === chromePid)
            await endProcess(chromePid);
    }
}
