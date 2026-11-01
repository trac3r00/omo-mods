export interface GeneratedFile {
	path: string;
	text: string;
}

export function renderInitSkills(): GeneratedFile[];
export function driftedInitSkills(): string[];
