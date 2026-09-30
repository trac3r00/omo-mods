export function compareVersions(a: string, b: string): number;
export function newestVersion(distTags: Record<string, string> | undefined): string | undefined;
export function omoDistTags(registry?: string): Promise<{ distTags: Record<string, string>; versions: string[]; time: Record<string, string>; engines: Record<string, string | undefined> }>;
