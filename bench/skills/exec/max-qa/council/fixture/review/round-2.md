## A
VERDICT: CHANGES   SCORE: 8/10
S1 resolved.
S3 [blocker] src/orders.ts:4 `?limit=abc` still gives an empty page here. Fix: use pageSize.

## B
VERDICT: CHANGES   SCORE: 8/10
S2 [should] src/money.ts:1 I still think `centsToString` reads better. Fix: rename.
S4 [blocker] src/legacy.ts:1 `age > 18` leaves out people who are exactly 18. Fix: `>=`.
