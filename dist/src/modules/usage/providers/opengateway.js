var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { existsSync, mkdirSync, readlinkSync } from "node:fs";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { omoAiRoot } from "../../../shared/paths.js";
import { isRecord } from "../util.js";
export const OPENGATEWAY_BILLING_URL = "https://opengateway.ai/billing";
export const OPENGATEWAY_LOGIN_URL = "https://opengateway.ai/login";
export const OPENGATEWAY_PROFILE = join(homedir(), ".local", "state", "omo-extension", "opengateway-browser");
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
        throw new OpenGatewayBalanceError("login-required", "OpenGateway login required: /usage opengateway login");
    }
    const match = isRecord(raw) && typeof raw.balanceText === "string"
        ? /^\s*Current balance\s*\$\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)\s*$/.exec(raw.balanceText)
        : null;
    const balance = match?.[1] === undefined ? Number.NaN : Number(match[1].replaceAll(",", ""));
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
let loginBrowser;
/** Google sign-in runs in an ordinary app instance, without CDP or automation flags. */
export async function openOpenGatewayLogin(options = {}) {
    const profile = options.profile ?? OPENGATEWAY_PROFILE;
    const browserPath = options.browserPath ?? OPENGATEWAY_CHROME;
    if (openGatewayProfilePid(profile) !== undefined) {
        throw new OpenGatewayBalanceError("profile-busy", "OpenGateway monitor profile is already open");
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
	const finish = value => { observer?.disconnect(); clearTimeout(timer); resolve(value); };
	const read = () => {
		const main = document.querySelector("main");
		const label = [...(main?.querySelectorAll("*") ?? [])].find(e =>
			e.childElementCount === 0 && e.textContent.trim() === "Current balance");
		const balanceText = label?.parentElement?.textContent;
		if (balanceText && /\\$\\s*\\d/.test(balanceText)) {
			const team = [...document.querySelectorAll("button")].find(e => /Team/.test(e.textContent))?.innerText;
			finish({ balanceText, team });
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
    const abort = () => { void browser.close(); };
    signal?.addEventListener("abort", abort, { once: true });
    try {
        signal?.throwIfAborted();
        const page = await browser.newTab();
        await page.goto(OPENGATEWAY_BILLING_URL, { waitUntil: "commit" });
        return parseOpenGatewayBilling(await page.evaluate(BILLING_READING));
    }
    finally {
        signal?.removeEventListener("abort", abort);
        await browser.close();
    }
}
