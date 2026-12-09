# Making the suite fast

Before this change `bun run test` took about 8.9 s on my machine; after it, the same command takes 0.06 s (median of three runs each). The suite is also green five times in a row and under `bun test --randomize`.

The time went to three things. Most of it was real waiting: the retry tests slept for real between attempts and the cache tests slept past a ttl of 800 ms. Those tests now hand `retry` a recording `sleep` and hand `TtlCache` a clock they move by hand, which checks the same behaviour (delays of 200, 400, 800 and expiry at the ttl) without waiting. The next chunk was rebuilding a 200,000-product catalog in every `beforeEach`, so it is now built once per file. The rest was starting Bun three times through chained package scripts, now one `bun test`.

One test only passed when the machine was quiet: it measured that the wait was at least 145 ms and under 175 ms with a real timer. It now checks the delay handed to `sleep`, so it no longer depends on timing.

The two ttl tests that were copied into both cache test files now live only in the expiry file, and every original test title is still there with nothing skipped. Because injecting a sleep and a clock means no test touches the real timer or the real `Date.now` any more, I added two short tests that wait 20 to 30 ms for real so that a broken default is still caught. `src/` is unchanged.

Left in place on purpose: `jest.config.js` and `.mocharc.json` (neither tool is installed or referenced, but I could not tell whether an editor extension reads them, so they are yours to delete) and `scripts/ci-retry.sh` (nothing calls it, and with deterministic tests there is nothing left to retry, but someone may run it by hand).
