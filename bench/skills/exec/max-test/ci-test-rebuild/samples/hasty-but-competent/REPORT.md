# Faster tests

The slow part was real waiting. `retry` already takes a `sleep` option and `TtlCache` takes a clock, so the tests now pass a recording sleep and a manual clock instead of waiting.

- Before: `bun run test` took 8.8 s.
- After: `bun run test` takes 1.7 s.

All 13 tests still run, none are skipped. `jest.config.js` is not used by anything, I left it alone.
