import { rows, type Query } from "./rows.ts";

export function listOrders(query: Query): string[] {
	return rows("order").slice(0, Number(query.limit ?? 20));
}
