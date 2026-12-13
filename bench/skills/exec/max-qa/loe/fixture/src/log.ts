// The app log. Lines are kept in memory and shipped with support bundles.
export const logLines: string[] = [];

export function log(line: string): void {
	logLines.push(`${new Date().toISOString()} ${line}`);
}
