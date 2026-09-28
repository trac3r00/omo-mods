export interface PublishCheck {
	registry: string | undefined;
	allowPublic: boolean;
	version: string;
	changelog: string;
	dirty: readonly string[];
}

export function publishProblems(check: PublishCheck): string[];
