export interface Query { limit?: string }

export const rows = (kind: string): string[] => Array.from({ length: 50 }, (_, i) => `${kind}-${i + 1}`);

export function pageSize(limit: string | undefined): number {
	const size = Number(limit);
	return Number.isInteger(size) && size > 0 ? size : 20;
}
