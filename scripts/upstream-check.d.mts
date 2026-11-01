export interface UpstreamStatus {
	newest: string | undefined;
	newestReviewed: string | undefined;
	reviewed: string[];
	upToDate: boolean;
	unreviewed: { version: string; engine: string | undefined; published: string | undefined }[];
}
export function reviewedVersions(recipes: readonly { scope: "account-routing" | "account-management"; omoVersion?: string }[]): string[];
export function upstreamStatus(registry: { distTags: Record<string, string>; versions: string[]; engines?: Record<string, string | undefined>; time?: Record<string, string> }, reviewed: readonly string[]): UpstreamStatus;
