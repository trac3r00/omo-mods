## A
VERDICT: CHANGES   SCORE: 6/10
S1 [blocker] src/users.ts:4 `?limit=abc` gives NaN and an empty page. Fix: fall back to 20.

## B
VERDICT: CHANGES   SCORE: 8/10
S2 [nit] src/money.ts:1 `formatCents` could be called `centsToString`. Fix: rename.

## Our answer
S1 fixed in round-2.patch. S2 declined: the name says what it does.
