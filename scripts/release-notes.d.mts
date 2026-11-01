export interface ReleaseCheck {
	version: string | undefined;
	notes: string | undefined;
	visibility: string | undefined;
	allowPublic: boolean;
}

export function releaseNotes(changelog: string, version: string): string | undefined;
export function releaseProblems(check: ReleaseCheck): string[];
