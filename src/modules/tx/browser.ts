import { execFileSync } from "node:child_process";
import { asideBin } from "../aside/aside-app.ts";

/** The browsers an OmO host can drive. Each installed browser skill ships its own "prefer me" default; this is the one policy. */
export type BrowserId = "aside" | "ego" | "omowright" | "webview";
export type BrowserKind = "signin" | "isolated" | "qa" | "browse";

export interface BrowserDecision {
	readonly kind: BrowserKind;
	/** null when nothing allowed by the policy is usable: the agent must ask instead of substituting. */
	readonly choice: BrowserId | null;
	readonly via: "explicit" | "policy";
	readonly reason: string;
}

/** Absent means not installed; "unavailable" means installed but its app or binary is not usable right now. */
export type BrowserInventory = Readonly<Partial<Record<BrowserId, "ready" | "unavailable">>>;
export type BrowserProbe = Readonly<Partial<Record<BrowserId, boolean>>>;

export const BROWSER_SKILLS: Readonly<Record<Exclude<BrowserId, "webview">, string>> = { aside: "aside-browser", ego: "ego-browser", omowright: "browser" };
const NAME: Record<BrowserId, string> = { aside: "Aside", ego: "ego-browser", omowright: "the omowright browser skill", webview: "Bun.WebView" };

/**
 * Order is the policy. Signed-in work needs the user's own browser, so a headless fallback is never in its chain.
 * Isolated and native-QA work must not touch the user's profile, so Aside and ego-browser are never in theirs.
 */
const CHAINS: Record<BrowserKind, readonly BrowserId[]> = {
	signin: ["aside", "ego", "omowright"],
	browse: ["aside", "ego", "omowright", "webview"],
	isolated: ["omowright", "webview"],
	qa: ["webview", "omowright"],
};

export function browserInventory(skills: readonly string[], probe: BrowserProbe = {}): BrowserInventory {
	const out: Partial<Record<BrowserId, "ready" | "unavailable">> = {};
	for (const [id, skill] of Object.entries(BROWSER_SKILLS) as [keyof typeof BROWSER_SKILLS, string][]) {
		if (skills.includes(skill)) out[id] = probe[id] === false ? "unavailable" : "ready";
	}
	out.webview = probe.webview === false ? "unavailable" : "ready";
	return out;
}

const ASIDE_POSITIVE = /aside[- ]browser|아사이드|\b(?:use|using|via|with|through|in|on|open in)\s+(?:the\s+)?aside\b|\baside\s*(?:로|으로|에서)/i;
const MENTION: Record<BrowserId, { positive: RegExp; any: string }> = {
	aside: { positive: ASIDE_POSITIVE, any: "aside(?:[- ]browser)?|아사이드" },
	ego: { positive: /ego[- ]?(?:lite|browser)|에고\s*브라우저/i, any: "ego[- ]?(?:lite|browser)|에고\\s*브라우저" },
	omowright: { positive: /omowright|playwright|owned browser/i, any: "omowright|playwright|owned browser" },
	webview: { positive: /bun\.?\s?webview/i, any: "bun\\.?\\s?webview" },
};
const IDS = Object.keys(MENTION) as BrowserId[];
const refused = (any: string): RegExp => new RegExp(`(?:don'?t use|do not use|never use|without|avoid|not)\\s+(?:the\\s+)?(?:${any})|(?:${any})\\s*(?:말고|빼고|쓰지\\s*마)`, "i");

const INTENT = /\b(?:browser|browse|website|web ?site|web ?page|url|navigate|screenshots?|scrape|crawl|dogfood)\b|https?:\/\/|\b[a-z0-9-]+\.(?:com|org|io|net|dev|app|ai|co|kr)\b|브라우저|웹\s*사이트|웹\s*페이지|사이트|스크린샷|크롤|스크랩/i;
const SIGNIN = /sign(?:ed)?[- ]?in|log(?:ged)?[- ]?in|my account|내 계정|로그인/i;
const ISOLATED = /isolated|throwaway|(?:fresh|clean|separate|new) profile|incognito|private window|headless|stealth|bot[- ]?(?:scored|protected)|scrape|crawl|격리|새 프로필|시크릿|스크랩|크롤/i;
const LOCAL = /localhost|127\.0\.0\.1|file:\/\/|dev server|local (?:app|build|page|site|preview)|storybook|로컬/i;

/** Browser skills named by `$skill` / `/skill:` tokens count as an explicit choice. */
export function explicitBrowserSkills(skills: readonly string[]): BrowserId[] {
	return (Object.entries(BROWSER_SKILLS) as [BrowserId, string][]).filter(([, name]) => skills.includes(name)).map(([id]) => id);
}

function namedBrowsers(request: string, skills: readonly string[]): BrowserId[] {
	const named = IDS.filter((id) => MENTION[id].positive.test(request) && !refused(MENTION[id].any).test(request));
	return [...new Set([...explicitBrowserSkills(skills), ...named])];
}

export function isBrowserWork(request: string, explicitSkills: readonly string[] = []): boolean {
	return INTENT.test(request) || namedBrowsers(request, explicitSkills).length > 0;
}

/**
 * Decide which browser a request should use, or undefined when it is not browser work (so unrelated prompts get no
 * browser line and any skill pick stays untouched). Precedence: an explicit choice, then the kind's chain; a chain
 * entry that is not installed, unavailable or refused by the user is skipped, never replaced by a forbidden kind.
 */
export function routeBrowser(request: string, inventory: BrowserInventory, explicitSkills: readonly string[] = []): BrowserDecision | undefined {
	const explicit = namedBrowsers(request, explicitSkills);
	if (!isBrowserWork(request, explicitSkills)) return undefined;
	const kind: BrowserKind = ISOLATED.test(request) ? "isolated" : SIGNIN.test(request) ? "signin" : LOCAL.test(request) ? "qa" : "browse";
	const ready = (id: BrowserId) => inventory[id] === "ready" && !refused(MENTION[id].any).test(request);
	const choice = explicit.find(ready);
	if (choice) return { kind, choice, via: "explicit", reason: `you asked for ${NAME[choice]}` };
	const skipped = explicit.map((id) => `${NAME[id]} is ${inventory[id] ? "unavailable" : "not installed"}`);
	const fallback = CHAINS[kind].find(ready) ?? null;
	const why = skipped.length ? `${skipped.join(", ")}; ` : "";
	if (fallback) return { kind, choice: fallback, via: "policy", reason: `${why}${REASON[kind]}` };
	return { kind, choice: null, via: "policy", reason: `${why}${REASON[kind]}; none of ${CHAINS[kind].map((id) => NAME[id]).join(", ")} is usable` };
}

const REASON: Record<BrowserKind, string> = {
	signin: "signed-in work needs the user's own browser session",
	isolated: "isolated work must not touch the user's browser profile",
	qa: "QA of a local build uses the native renderer, not the user's profile",
	browse: "Aside first, then ego-browser, the omowright browser skill and Bun.WebView",
};

/** The brief line. A blocked decision tells the agent to ask: a headless browser never stands in for a signed-in one. */
export function browserBrief(decision: BrowserDecision): string {
	const skill = decision.choice && decision.choice !== "webview" ? ` (skill ${BROWSER_SKILLS[decision.choice]})` : "";
	if (!decision.choice) return `Browser: none usable (${decision.reason}). Tell the user what to start or install and ask; do not substitute another browser kind.`;
	const only = decision.kind === "signin" ? " Use only the user's own browser for signed-in pages." : decision.kind === "isolated" ? " Use only a task-owned profile." : "";
	return `Browser: use ${NAME[decision.choice]}${skill}: ${decision.reason}.${only} Ignore other browser skills' "prefer me" defaults.`;
}

const onPath = (bin: string): boolean => {
	try {
		execFileSync("which", [bin], { stdio: "ignore" });
		return true;
	} catch { return false; }
};

/** Live availability of the host's browsers; the policy itself stays pure so it can be run against any inventory. */
export function probeBrowsers(): BrowserProbe {
	return { aside: asideBin() !== undefined, ego: onPath("ego-browser"), webview: typeof (globalThis as { Bun?: { WebView?: unknown } }).Bun?.WebView === "function" };
}
