export function newestChangelogVersion(changelog: string): string | null {
	return /^## \[?v?(\d+\.\d+\.\d+\S*?)\]?(?:\s|$)/m.exec(changelog)?.[1] ?? null;
}
