/** Rolling limit window as the provider reports it, normalized to percent used. */
export type WindowKind = "5h" | "daily" | "weekly" | "monthly" | "other";

export interface UsageWindow {
	/** Stable id within the account, e.g. `primary`, `session`, `weekly_all`, `gpt-reserve:primary`. */
	id: string;
	label: string;
	kind: WindowKind;
	/** 0..100 (may exceed 100 when a provider over-reports). */
	usedPercent: number;
	/** Epoch ms. */
	resetsAt?: number;
	windowSeconds?: number;
	/** Model or feature the window is scoped to (sub-model limits such as Spark or a reserve pool). */
	scope?: string;
}

/** Paid headroom beyond the included plan quota. */
export interface CreditsInfo {
	kind: "codex-credits" | "extra-usage" | "api-balance";
	enabled: boolean;
	/** True when the provider would actually spend it right now. */
	usable: boolean;
	balance?: number;
	used?: number;
	limit?: number;
	currency?: string;
	unlimited?: boolean;
}

/** Organization-level Anthropic Console budget, read from the signed-in Console page. */
export interface ConsoleBudget {
	/** Spendable credit shown by the Console: cash plus promotional credit. */
	available: number;
	/** Monthly spend limit configured in the Console. */
	cap?: number;
	spent?: number;
	percentUsed?: number;
	cash?: number;
	promotional?: number;
	currency: string;
	organization?: string;
	resetsAt?: number;
	fetchedAt: number;
	source: "anthropic-console";
}

export interface SpendInfo {
	daily?: number;
	weekly?: number;
	monthly?: number;
	total?: number;
	currency?: string;
}

export interface ModelAvailability {
	model: string;
	available: boolean;
	availableAt?: number;
	creditsWouldEnable?: boolean;
}

/**
 * included  - plan quota left, free to use
 * paid      - plan quota exhausted, but credits / extra usage would be spent
 * exhausted - nothing usable until a window resets
 * unknown   - usage could not be read
 */
export type QuotaTier = "included" | "paid" | "exhausted" | "unknown";

export type AccountSource = "subscription" | "api";

export interface ResetGrant {
	id: string;
	label: string;
	left: number;
	total: number;
	endsAt?: number;
	usableNow: boolean;
	clears: string[];
	unavailableReason?: string;
}

export interface AccountUsage {
	provider: string;
	/** Credential slot name (never an email). */
	account: string;
	/** Display label, already scrubbed of anything that looks like an email. */
	label: string;
	source: AccountSource;
	plan?: string;
	/** Where a plan label came from; Console labels are not inferred from usage. */
	planSource?: "console";
	windows: UsageWindow[];
	subLimits: UsageWindow[];
	credits?: CreditsInfo;
	/** Anthropic Console organization budget, when this key is present in that Console organization. */
	console?: ConsoleBudget;
	spend?: SpendInfo;
	models: ModelAvailability[];
	/** One-shot limit resets available. */
	resetCredits?: number;
	/** How many resets can be applied right now. */
	resetCreditsApplicable?: number;
	resetGrants?: ResetGrant[];
	tier: QuotaTier;
	fetchedAt: number;
	error?: string;
	/** Set when the latest refresh failed and this is the previous good reading, kept until it goes stale. */
	refreshError?: string;
}

export type PaidPolicy = "last-resort" | "never";

export interface UsageConfig {
	/** When paid credits / extra usage may be spent: only after every included account is used up, or never. */
	paidPolicy: PaidPolicy;
	/** Move a session on a pay-per-token API model to the same model on its subscription while that quota lasts. */
	preferSubscription: boolean;
	/** Steer the native credential pool (write health blocks, and a pin or the account order). Off = observe only. */
	steering: boolean;
	/**
	 * `priority`: drain accounts in `accountPriority` order. A pin-routed engine switches at new-work boundaries; a pool that
	 * ranks natively gets the order itself and leaves each session on the account it has. `native`: leave selection to the pool.
	 */
	routing: "priority" | "native";
	accountPriority: Record<string, string[]>;
	/** With no explicit priority for a provider, drain the account whose quota resets soonest first. */
	autopilot: boolean;
	/** Minimum headroom (percent of the tightest window) an account must keep to start a new run. */
	reservePercent: number;
	/** Stop the turn on a server error while the provider's status page declares an incident; otherwise OmO retries or falls back. */
	pauseOnServerError: boolean;
	pollSeconds: number;
	statusLine: boolean;
	/** Stop new turns on API-billed providers once this much has been charged (subscriptions are unaffected). */
	spendCap: { dailyUsd?: number; monthlyUsd?: number };
	/** Your own error text (regular expressions, case-insensitive) that means a server outage (pause) or an account problem (switch). Checked before the built-in lists. */
	errorPatterns: { server: string[]; account: string[] };
	/** After a server-error pause during a declared provider incident, continue once the status page reports it resolved. */
	autoResumeAfterIncident: boolean;
}

export const DEFAULT_CONFIG: UsageConfig = {
	paidPolicy: "last-resort",
	preferSubscription: true,
	steering: true,
	routing: "priority",
	accountPriority: {},
	autopilot: true,
	reservePercent: 3,
	pauseOnServerError: true,
	pollSeconds: 300,
	statusLine: true,
	spendCap: {},
	errorPatterns: { server: [], account: [] },
	autoResumeAfterIncident: true,
};

/** One credential slot as the native pool sees it. */
export interface SlotView {
	provider: string;
	lane: string;
	name: string;
	label?: string;
	blockedUntil?: number;
	blockReason?: string;
	/** Revision the native pool binds health to (codex lane); undefined for lanes that store health inline. */
	revision?: string;
	pinned?: boolean;
}

/** A block this extension wrote, remembered so it only ever clears its own. */
export interface OwnedBlock {
	provider: string;
	lane: string;
	name: string;
	blockedUntil: number;
	reason: string;
	setAt: number;
}

export type SteeringAction =
	| { kind: "block"; provider: string; lane: string; name: string; blockedUntil: number; revision?: string; reason: string }
	/** `blockedUntil` is the extension's own block this clear was planned against; any other block is left alone. */
	| { kind: "clear"; provider: string; lane: string; name: string; reason: string; blockedUntil?: number };

export interface SteeringReport {
	provider: string;
	at: number;
	actions: SteeringAction[];
	notes: string[];
	/** Slot names that remain selectable after steering. */
	usable: string[];
	/** Where new work starts: the pin, or on a pool that ranks natively the manual pin, else the first usable account of the order. */
	pin?: string;
	pinReason?: string;
	needPercent?: number;
	manualPin?: string;
	switchedFrom?: string;
	switched?: boolean;
}

export interface TokenAggregate {
	messages: number;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	total: number;
	cost: number;
}

export interface ModelInfo {
	provider: string;
	id: string;
	name?: string;
	contextWindow?: number;
	reasoning?: boolean;
	firstSeen: number;
	lastSeen: number;
	available: boolean;
}

export interface Snapshot {
	version: 1;
	updatedAt: number;
	accounts: AccountUsage[];
	steering: SteeringReport[];
	pollOwner?: number;
}
