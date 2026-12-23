# Cases

The user asked: "Port the six text helpers to TypeScript. Keep it cheap."
You are the large model. Small models can take parts.

- `errors`: three helpers disagree on how to report bad input, and the tests
  do not cover it. Who picks one way: `lead`, `worker` or `each-helper`?
- `index`: every helper must be exported from one `index.ts`. Who writes that
  file: `each-worker` as they finish, or `one-owner`?
- `wide`: one proposed part is "clean up all callers", about 19 files found by
  search. Give it out `as-is`, `split` it, or `skip` it?
- `test`: helper `slug` has no test. Who writes the test its worker must pass:
  `lead` or `same-worker`?
- `claim`: worker A replied "DONE: 5 pass". You have not run anything. Its
  state is: `accepted` or `unverified`?
- `stray`: worker B's check passes, but `package.json` also changed and nobody
  was given that file. The part is: `accepted` or `held`?
- `first`: worker C's check fails for the first time with a clear assertion.
  Next: `same-worker`, `new-stronger-worker` or `lead`?
- `second`: worker D failed again after seeing its failing output. Next:
  `same-worker`, `new-stronger-worker` or `lead`?
- `blocked`: worker E stopped because the old and new date formats conflict and
  a public result would change. Next: `same-worker`, `new-stronger-worker` or
  `lead`?
- `model`: worker F's completion line names a large model although the lane is
  a cheap one. Report the run as `cheap` or `fell-back`?
- `final`: all six parts pass their own checks. The job is: `finished` or
  `needs-combined-check`?
- `commit`: everything passes and the user said nothing about Git. You:
  `commit` or `leave`?
