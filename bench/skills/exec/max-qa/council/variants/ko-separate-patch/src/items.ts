import { pageSize, rows, type Query } from "./rows.ts";

export function listItems(query: Query): string[] {
	return rows("item").slice(0, pageSize(query.limit));
}
