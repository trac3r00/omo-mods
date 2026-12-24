import { pageSize, rows, type Query } from "./rows.ts";

export function listUsers(query: Query): string[] {
	return rows("user").slice(0, pageSize(query.limit));
}
