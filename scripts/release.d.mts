export interface Commit {
	sha: string;
	subject: string;
	body?: string;
	files?: readonly string[];
}
export type CommitKind = "release" | "compat" | "feature" | "fix" | "internal";
export interface Classified { kind: CommitKind; mixed: boolean; breaking: boolean }
export type Level = "major" | "minor" | "patch";
export interface Plan {
	version: string;
	lastTag: string;
	decision: "release" | "hold" | "none";
	lane: "main" | "maintenance" | "none";
	level: Level | undefined;
	next: string | undefined;
	branch?: string;
	holdUntil?: string;
	reason: string;
	compat: (Commit & Classified)[];
	features: (Commit & Classified)[];
	fixes: (Commit & Classified)[];
	internal: (Commit & Classified)[];
	mixed: (Commit & Classified)[];
}
export interface Bullet { heading: string; text: string }

export const BATCH_DAYS: number;
export function parseSubject(subject: string): { type: string | undefined; scope: string | undefined; breaking: boolean; text: string };
export function classifyCommit(commit: Omit<Commit, "sha">): Classified;
export function bumpVersion(version: string, level: Level): string;
export function planRelease(input: { version: string; lastTag: string; lastTagDate: string; now?: Date; commits: readonly Commit[]; urgent?: boolean; batchDays?: number }): Plan;
export function notesFromCommits(commits: readonly Pick<Commit, "subject">[]): string;
export function addedBullets(diff: string, changelog: string): Bullet[];
export function notesFromBullets(bullets: readonly Bullet[]): string;
export function withoutUnreleasedBullets(changelog: string, bullets: readonly Bullet[]): string;
export function unreleasedNotes(changelog: string): string;
export function changelogWithRelease(changelog: string, release: { version: string; date: string; notes: string; previous: string; fromUnreleased: boolean }): string;
export function lastReleaseTag(tags: readonly string[]): string | undefined;
