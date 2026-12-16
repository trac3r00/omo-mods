import { isRecord, readJson, writeJsonAtomic } from "../../../shared/data.ts";

export type StatusPage = "claude" | "openai";

export const STATUS_PAGES: Record<StatusPage, { title: string; url: string; home: string }> = {
	claude: { title: "Claude", url: "https://status.claude.com/api/v2/summary.json", home: "https://status.claude.com" },
	openai: { title: "OpenAI", url: "https://status.openai.com/api/v2/summary.json", home: "https://status.openai.com" },
};

const PROVIDER_PAGES: Record<string, StatusPage> = {
	"anthropic-subscription": "claude",
	anthropic: "claude",
	"chatgpt-subscription": "openai",
	"openai-codex": "openai",
	openai: "openai",
};

export function statusPageFor(provider: string | undefined): StatusPage | undefined {
	return provider ? PROVIDER_PAGES[provider] : undefined;
}

export interface Incident {
	name: string;
	impact: string;
	status: string;
	updatedAt?: string;
	url?: string;
}

export interface ProviderStatus {
	page: StatusPage;
	indicator: string;
	description: string;
	incidents: Incident[];
	fetchedAt: number;
	error?: string;
}

export function operational(status: ProviderStatus | undefined): boolean {
	return !!status && !status.error && status.indicator === "none" && status.incidents.length === 0;
}

export function parseSummary(page: StatusPage, body: unknown, now: number): ProviderStatus {
	if (!isRecord(body) || !isRecord(body.status)) throw new Error("status page answered without a status block");
	const incidents = Array.isArray(body.incidents) ? body.incidents : [];
	return {
		page,
		indicator: typeof body.status.indicator === "string" ? body.status.indicator : "unknown",
		description: typeof body.status.description === "string" ? body.status.description : "",
		incidents: incidents.filter(isRecord).map((incident) => ({
			name: typeof incident.name === "string" ? incident.name : "incident",
			impact: typeof incident.impact === "string" ? incident.impact : "unknown",
			status: typeof incident.status === "string" ? incident.status : "unknown",
			...(typeof incident.updated_at === "string" ? { updatedAt: incident.updated_at } : {}),
			...(typeof incident.shortlink === "string" ? { url: incident.shortlink } : {}),
		})),
		fetchedAt: now,
	};
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export async function fetchStatus(page: StatusPage, now: number, fetchImpl: FetchLike = fetch): Promise<ProviderStatus> {
	try {
		const response = await fetchImpl(STATUS_PAGES[page].url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
		if (!response.ok) throw new Error(`status page answered HTTP ${response.status}`);
		return parseSummary(page, await response.json(), now);
	} catch (error) {
		return { page, indicator: "unknown", description: "", incidents: [], fetchedAt: now, error: error instanceof Error ? error.message : String(error) };
	}
}

export function statusSummary(status: ProviderStatus): string {
	const title = STATUS_PAGES[status.page].title;
	if (status.error) return `${title}: status page unreachable (${status.error})`;
	if (operational(status)) return `${title}: operational`;
	const incident = status.incidents[0];
	return `${title}: ${status.description || status.indicator}${incident ? ` · ${incident.name} (${incident.status})` : ""}`;
}

export class StatusCache {
	private readonly path: string;

	constructor(path: string) {
		this.path = path;
	}

	all(): Partial<Record<StatusPage, ProviderStatus>> {
		const doc = readJson<unknown>(this.path, {});
		return isRecord(doc) ? (doc as Partial<Record<StatusPage, ProviderStatus>>) : {};
	}

	get(page: StatusPage): ProviderStatus | undefined {
		return this.all()[page];
	}

	async refresh(pages: readonly StatusPage[], now: number, maxAgeMs: number, fetchImpl?: FetchLike): Promise<Partial<Record<StatusPage, ProviderStatus>>> {
		const current = this.all();
		const due = pages.filter((page) => {
			const cached = current[page];
			return cached === undefined || now - cached.fetchedAt >= maxAgeMs;
		});
		if (due.length === 0) return current;
		const fresh = await Promise.all(due.map((page) => fetchStatus(page, now, fetchImpl)));
		const next = { ...this.all(), ...Object.fromEntries(fresh.map((s) => [s.page, s])) };
		writeJsonAtomic(this.path, next);
		return next;
	}
}
