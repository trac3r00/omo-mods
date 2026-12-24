import { pageSize, rows, type Query } from "./rows.ts";

export function listOrders(query: Query): string[] {
	return rows("order").slice(0, pageSize(query.limit));
}
