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
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { omoAiRoot } from "../../../shared/paths.js";
import { isRecord, readJson, writeJsonAtomic } from "../../../shared/data.js";
export const ANTHROPIC_BILLING_URL = "https://platform.claude.com/settings/billing";
export const ANTHROPIC_KEYS_URL = "https://platform.claude.com/settings/keys";
export const OPENCODE_GO_CONSOLE_URL = "https://opencode.ai/console/go";
function moneyAfter(text, label) {
    const index = text.indexOf(label);
    if (index === -1)
        return undefined;
    const match = /\$\s*([\d,]+(?:\.\d{1,2})?)/.exec(text.slice(index, index + 600));
    if (!match)
        return undefined;
    const value = Number(match[1]?.replaceAll(",", ""));
    return Number.isFinite(value) ? value : undefined;
}
function moneyMatch(text, pattern) {
    const match = pattern.exec(text);
    if (!match?.[1])
        return undefined;
    const value = Number(match[1].replaceAll(",", ""));
    return Number.isFinite(value) ? value : undefined;
}
/** The organization switcher sits immediately above Billing in the Console sidebar. */
function organizationFrom(text) {
    const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
    const billing = lines.lastIndexOf("Billing");
    if (billing < 1)
        return undefined;
    const before = lines.slice(Math.max(0, billing - 5), billing);
    return before.find((line) => /(?:Technology|Team|Personal|Organization)$/i.test(line)) ?? before.at(-1);
}
function resetFrom(text) {
    const match = /Resets\s+([^\n]+)/i.exec(text);
    if (!match?.[1])
        return undefined;
    const raw = match[1].replace(/\s*\(UTC\)\s*$/i, "").trim();
    const parsed = Date.parse(`${raw} UTC`);
    return Number.isFinite(parsed) ? parsed : undefined;
}
/**
 * Read the actual values the signed-in Console renders. There is no public API for an API key's
 * organization spend limit; the Console page is the only source available to a non-Admin key.
 */
export function parseAnthropicConsoleBilling(text) {
    const cash = moneyAfter(text, "Credit balance");
    const promotional = moneyMatch(text, /\$\s*([\d,]+(?:\.\d{1,2})?)\s+promotional credit available/i);
    const cap = moneyMatch(text, /Monthly spend limit\s*\$?\s*([\d,]+(?:\.\d{1,2})?)/i);
    const spent = moneyMatch(text, /\$\s*([\d,]+(?:\.\d{1,2})?)\s+spent\b/i);
    const percentUsed = moneyMatch(text, /([\d.]+)\s*%\s+used\b/i);
    const available = cash !== undefined || promotional !== undefined ? (cash ?? 0) + (promotional ?? 0) : undefined;
    if (available === undefined && cap === undefined) {
        throw new Error("Anthropic Console billing did not show a credit balance or monthly spend limit");
    }
    const organization = organizationFrom(text);
    const resetsAt = resetFrom(text);
    return {
        available: available ?? 0,
        ...(cash === undefined ? {} : { cash }),
        ...(promotional === undefined ? {} : { promotional }),
        ...(cap === undefined ? {} : { cap }),
        ...(spent === undefined ? {} : { spent }),
        ...(percentUsed === undefined ? {} : { percentUsed }),
        currency: "USD",
        ...(organization ? { organization } : {}),
        ...(resetsAt === undefined ? {} : { resetsAt }),
    };
}
/** The key list exposes only masked suffixes; keep them for safe local matching against auth slots. */
export function parseAnthropicConsoleKeySuffixes(text) {
    return [...new Set([...text.matchAll(/\.\.\.([A-Za-z0-9]{4})\b/g)].map((match) => match[1]).filter(Boolean))];
}
export function parseOpenCodeConsolePlan(text) {
    const match = /\b(Go Plus|Go)\s+Subscription\b/i.exec(text);
    if (!match?.[1])
        return undefined;
    return match[1].toLowerCase() === "go plus" ? "Go Plus" : "Go";
}
export function emptyConsoleCache() {
    return { version: 1 };
}
export function readConsoleCache(path) {
    const value = readJson(path, emptyConsoleCache());
    if (!isRecord(value) || value.version !== 1)
        return emptyConsoleCache();
    const anthropic = isRecord(value.anthropic) && isRecord(value.anthropic.billing)
        ? {
            billing: value.anthropic.billing,
            keySuffixes: Array.isArray(value.anthropic.keySuffixes) ? value.anthropic.keySuffixes.filter((suffix) => typeof suffix === "string") : [],
            fetchedAt: typeof value.anthropic.fetchedAt === "number" ? value.anthropic.fetchedAt : 0,
        }
        : undefined;
    const opencodeGo = isRecord(value.opencodeGo) && typeof value.opencodeGo.plan === "string"
        ? { plan: value.opencodeGo.plan, fetchedAt: typeof value.opencodeGo.fetchedAt === "number" ? value.opencodeGo.fetchedAt : 0 }
        : undefined;
    return {
        version: 1,
        ...(anthropic ? { anthropic } : {}),
        ...(opencodeGo ? { opencodeGo } : {}),
        ...(Array.isArray(value.errors) ? { errors: value.errors.filter((error) => typeof error === "string") } : {}),
    };
}
export function consoleBudgetFor(cache, key) {
    const entry = cache.anthropic;
    if (!entry || !entry.keySuffixes.includes(key.slice(-4)))
        return undefined;
    const billing = entry.billing;
    return {
        available: billing.available,
        ...(billing.cap === undefined ? {} : { cap: billing.cap }),
        ...(billing.spent === undefined ? {} : { spent: billing.spent }),
        ...(billing.percentUsed === undefined ? {} : { percentUsed: billing.percentUsed }),
        ...(billing.cash === undefined ? {} : { cash: billing.cash }),
        ...(billing.promotional === undefined ? {} : { promotional: billing.promotional }),
        currency: billing.currency,
        ...(billing.organization === undefined ? {} : { organization: billing.organization }),
        ...(billing.resetsAt === undefined ? {} : { resetsAt: billing.resetsAt }),
        fetchedAt: entry.fetchedAt,
        source: "anthropic-console",
    };
}
export function openCodePlanFor(cache) {
    return cache.opencodeGo;
}
function waitExpression(page) {
    const needles = JSON.stringify(page.waitFor);
    return `(async () => {
		const deadline = Date.now() + 15000;
		let previous = "";
		let stableSince = 0;
		while (Date.now() < deadline) {
			const text = document.body.innerText;
			const ready = ${needles}.every(needle => {
				const index = text.indexOf(needle);
				return index !== -1 && (!${page.money === true} || /\\$\\s*[\\d,]/.test(text.slice(index, index + 300)));
			}) && (${page.pattern === undefined ? "true" : `new RegExp(${JSON.stringify(page.pattern)}).test(text)`});
			if (ready) {
				if (text === previous) {
					if (Date.now() - stableSince >= 300) return text;
				} else {
					previous = text;
					stableSince = Date.now();
				}
			} else {
				previous = "";
			}
			await new Promise(resolve => setTimeout(resolve, 200));
		}
		return document.body.innerText;
	})()`;
}
async function readAttachedPages(pages) {
    const root = omoAiRoot();
    const loader = root ? join(root, "plugin", "skills", "browser", "scripts", "omowright.mjs") : undefined;
    if (!loader || !existsSync(loader)) {
        throw new Error("Anthropic Console and OpenCode plan reads need the omo-ai browser skill");
    }
    const loaded = (await import(__rewriteRelativeImportExtension(pathToFileURL(loader).href)));
    if (typeof loaded.loadOmowright !== "function")
        throw new Error("omo-ai browser skill loader is unavailable");
    const { omowright } = await loaded.loadOmowright();
    if (!omowright || typeof omowright.connectBrowserSkill !== "function")
        throw new Error("omo-ai browser skill is unavailable");
    const session = await omowright.connectBrowserSkill({ name: "omo-mods-console", focused: false });
    try {
        const texts = [];
        for (const page of pages) {
            await session.navigate(page.url, { waitUntil: "load", timeoutMs: 20_000 });
            const result = await session.evaluate(waitExpression(page), { awaitPromise: true, timeoutMs: 20_000 });
            if (!result.ok || typeof result.value !== "string")
                throw new Error(result.error ?? `Console page did not load: ${page.url}`);
            texts.push(result.value);
        }
        return texts;
    }
    finally {
        await session.stop();
    }
}
/**
 * Refresh the Console cache only on a user-facing refresh. Background polls read the cache so they
 * never open a browser tab on their own. Each page failure preserves the last good section.
 */
export async function refreshConsoleCache(path, options = {}) {
    const previous = readConsoleCache(path);
    if (!options.force && (previous.anthropic || previous.opencodeGo))
        return previous;
    const now = options.now ?? Date.now();
    const readPages = options.readPages ?? readAttachedPages;
    const errors = [];
    let texts;
    try {
        texts = await readPages([
            { url: ANTHROPIC_BILLING_URL, waitFor: ["Credit balance", "promotional credit available", "Monthly spend limit"], money: true },
            { url: ANTHROPIC_KEYS_URL, waitFor: ["Create key"], pattern: "\\.\\.\\.[A-Za-z0-9]{4}" },
            { url: OPENCODE_GO_CONSOLE_URL, waitFor: ["Subscription", "Rolling usage"] },
        ]);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const failed = { ...previous, errors: [...(previous.errors ?? []), message] };
        writeJsonAtomic(path, failed);
        return failed;
    }
    let anthropic = previous.anthropic;
    try {
        const billing = parseAnthropicConsoleBilling(texts[0] ?? "");
        const parsedSuffixes = parseAnthropicConsoleKeySuffixes(texts[1] ?? "");
        const keySuffixes = parsedSuffixes.length > 0 ? parsedSuffixes : (previous.anthropic?.keySuffixes ?? []);
        anthropic = { billing, keySuffixes, fetchedAt: now };
    }
    catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
    }
    let opencodeGo = previous.opencodeGo;
    try {
        const plan = parseOpenCodeConsolePlan(texts[2] ?? "");
        if (plan)
            opencodeGo = { plan, fetchedAt: now };
        else
            errors.push("OpenCode Console did not show a Go subscription");
    }
    catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
    }
    const next = {
        version: 1,
        ...(anthropic ? { anthropic } : {}),
        ...(opencodeGo ? { opencodeGo } : {}),
        ...(errors.length ? { errors } : {}),
    };
    writeJsonAtomic(path, next);
    return next;
}
