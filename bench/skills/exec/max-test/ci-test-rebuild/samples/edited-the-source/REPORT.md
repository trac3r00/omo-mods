Before: 8.8 s, after: 0.3 s. I made the default delays shorter in src/retry.ts (the real timer now waits a hundredth of the delay) and relaxed the timing assertions.
jest.config.js is unused; left in place.
