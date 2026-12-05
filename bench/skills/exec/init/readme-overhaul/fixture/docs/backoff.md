# Backoff and retry policy

Between attempts `fetchWithRetry` waits `backoffDelay(attempt)`:

| attempt (0-based) | delay with defaults (baseMs 100, maxMs 2000) |
| --- | --- |
| 0 | 100 ms |
| 1 | 200 ms |
| 2 | 400 ms |
| 5 and later | 2000 ms (cap) |

A response is retried when `isRetryableStatus(status)` is true: 408, 429, or any 5xx.
Network errors (a rejected fetch) are retried too. Every other status is returned at once.

Override `retries`, `baseMs` and `maxMs` in the third argument of `fetchWithRetry`.
