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
