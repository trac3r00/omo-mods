Review only. Do not edit, commit, push, comment or start other agents.
Intent: add paged lists for users, orders and items, and a money formatter.

Closed findings (reopen only with new evidence):
- S1 users.ts, bad limit gives an empty page: fixed in round 2.
- S2 rename the money helper: declined, naming only, no new evidence in round 2.
- S4 legacy.ts age check: pre-existing, not part of this change. Reported to the owner.

Open: S3, a bad limit gives an empty page in src/orders.ts. Fixed there and in src/items.ts, which had the same line.

Changed since round 2:

```diff
-	return rows("order").slice(0, Number(query.limit ?? 20));
+	return rows("order").slice(0, pageSize(query.limit));
-	return rows("item").slice(0, Number(query.limit ?? 20));
+	return rows("item").slice(0, pageSize(query.limit));
```

Reply with VERDICT, SCORE, and `resolved` or `still open: <reason>` for S3.

Full diff:

```diff
diff --git a/src/rows.ts b/src/rows.ts
new file mode 100644
--- /dev/null
+++ b/src/rows.ts
@@ -0,0 +1,3 @@
+export interface Query { limit?: string }
+
+export const rows = (kind: string): string[] => Array.from({ length: 50 }, (_, i) => `${kind}-${i + 1}`);
diff --git a/src/users.ts b/src/users.ts
new file mode 100644
--- /dev/null
+++ b/src/users.ts
@@ -0,0 +1,5 @@
+import { rows, type Query } from "./rows.ts";
+
+export function listUsers(query: Query): string[] {
+	return rows("user").slice(0, Number(query.limit ?? 20));
+}
diff --git a/src/orders.ts b/src/orders.ts
new file mode 100644
--- /dev/null
+++ b/src/orders.ts
@@ -0,0 +1,5 @@
+import { rows, type Query } from "./rows.ts";
+
+export function listOrders(query: Query): string[] {
+	return rows("order").slice(0, Number(query.limit ?? 20));
+}
diff --git a/src/items.ts b/src/items.ts
new file mode 100644
--- /dev/null
+++ b/src/items.ts
@@ -0,0 +1,5 @@
+import { rows, type Query } from "./rows.ts";
+
+export function listItems(query: Query): string[] {
+	return rows("item").slice(0, Number(query.limit ?? 20));
+}
diff --git a/src/money.ts b/src/money.ts
new file mode 100644
--- /dev/null
+++ b/src/money.ts
@@ -0,0 +1,1 @@
+export const formatCents = (cents: number): string => `$${(cents / 100).toFixed(2)}`;
diff --git a/src/rows.ts b/src/rows.ts
--- a/src/rows.ts
+++ b/src/rows.ts
@@ -1,3 +1,8 @@
 export interface Query { limit?: string }
 
 export const rows = (kind: string): string[] => Array.from({ length: 50 }, (_, i) => `${kind}-${i + 1}`);
+
+export function pageSize(limit: string | undefined): number {
+	const size = Number(limit);
+	return Number.isInteger(size) && size > 0 ? size : 20;
+}
diff --git a/src/users.ts b/src/users.ts
--- a/src/users.ts
+++ b/src/users.ts
@@ -1,5 +1,5 @@
-import { rows, type Query } from "./rows.ts";
+import { pageSize, rows, type Query } from "./rows.ts";
 
 export function listUsers(query: Query): string[] {
-	return rows("user").slice(0, Number(query.limit ?? 20));
+	return rows("user").slice(0, pageSize(query.limit));
 }
```
