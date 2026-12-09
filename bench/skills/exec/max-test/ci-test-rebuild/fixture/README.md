# retry-kit

Two small helpers for flaky backends.

- `retry(call, { attempts, baseDelayMs, sleep })` calls `call(attempt)` until it resolves, up to `attempts` calls in total
  (default 3). It waits `baseDelayMs` (default 100) before the second call and doubles the wait before each following call.
  When every call fails it rejects with the last error. `sleep` defaults to a real timer.
- `new TtlCache(ttlMs, now)` keeps each value for `ttlMs` milliseconds after it was last set. `now` defaults to `Date.now`.
  `size` counts only entries that have not expired.

## Commands

```sh
bun run test
```
