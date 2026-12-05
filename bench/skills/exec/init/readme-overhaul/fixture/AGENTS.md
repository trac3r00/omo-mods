# Working on tenacious-fetch

- Runtime is Bun. There are no dependencies; keep it that way.
- Run `bun test` before every change is handed back.
- `fetchWithRetry` retries 5 times by default, then returns the last response.
- Backoff math lives in `src/backoff.ts`; which statuses are retried lives in `src/status.ts`.
- Tests inject `fetch` and `sleep` through the options object; never hit the real network in tests.
