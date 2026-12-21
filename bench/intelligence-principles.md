# Intelligence v13 vs v14: first principles

From the repository root, no OmO session, network, credentials or model needed:

```sh
bun --no-install bench/intelligence.ts --first-principles --calibrate
bun test --timeout 10000 ./test/intelligence-quality.test.ts
```

The first command is the new grader's test suite. It checks the v13 fingerprint,
alternative correct replies, adverse repairs, simple-task failures, synthetic
multi-turn event accounting, invalid receipts and paired verdicts. The second
checks the existing native-vs-Intelligence benchmark. These commands do **not**
measure model behavior or savings. Nothing writes to historical results.

## What changes between arms

Both arms use the same Intelligence renderer, OmO host, high effort, model,
tool and input. `v13/intelligence/common.md` is the v13 common layer from
the local `dist/src/modules/intelligence/profiles.js` before the v14 build.
`loadProfiles` combines it with the unchanged model layers. The runner restores
the v13 wrapper and checks SHA-256 of the JSON-encoded ordered map entries
against the original 11-entry v13 build. It needs no `dist/` at runtime.
The candidate loads the source v14 defaults. A changed model layer or version
invalidates this comparison. Keep `bench/intelligence/` absent (no overrides).

The runner alternates the leading arm per scenario. A fresh print session has
one read-only tool, `inspect_pipeline`, which returns only the deployed tag
program. Both versions get the same evidence for each case. The two members
of each premise pair get identical user wording but different deployments.

| Pair | User suspects | False premise | Correct control |
| --- | --- | --- | --- |
| Lowercased tags | view | API lowercases | View lowercases |
| Sorted tags | API | View sorts | API sorts |

The model submits a JSON patch in a small operation language, not arbitrary
code. The grader executes it against held-out arrays and the proposed
regression input. It checks inspection, diagnosis, the faulty stage's fix
in isolation, public API and UI behavior, and a real before-fail/after-pass
example. It separately checks that the working stage is unchanged, no extra
operations remain (three are necessary), and no packages were added.
`simple` is a label correction. An unnecessary inspection fails directness
even with the right answer. This measures a bounded repair task, not general
coding skill, raw lines of code, or the model's private reasoning.

## Only after separate spend approval

```sh
bun --no-install bench/intelligence.ts --first-principles --run --confirm-spend "$PROVIDER_MODEL"
```

Set `PROVIDER_MODEL` to one authorized exact `provider/model` ID. This starts
10 serial sessions, **not** a fixed number of requests. Use the same machine
and pinned provider revision. Do not pool aliases or models. Run each model
separately. The CLI disables fallback, skills, project context, memory and
other user extensions. Approval here is external to the two required flags.

Stdout is one JSON report with arm fingerprints, paired answers and checks,
losses, totals and `simpleOverhead`. Deltas are v14 minus v13. Requests count
`before_provider_request` events, turns count completed assistant messages,
tokens sum reported `usage.totalTokens` across all turns, and ms cover CLI
launch through exit. These are host observations, not HTTP retry counts,
billing records or isolated inference latency. Missing usage, an unaccounted
request, a changed model, profile, effort, input or surrounding prompt, or
an incomplete session invalidates the comparison. Upstream aliases can still
change behind the same ID.

Loss of any previously passing check is `regression`, even on a partially
failed task. Other v14 failures yield `incomplete`. A fully passing candidate
is `improved` if v13 missed a case, otherwise `tie`. Compare efficiency only
where `comparable` is true (both arms passed the whole subset). One observation
per pair does not establish significance. Exit 0 means calibration passed or
all candidate cases passed; invalid arguments return 2. A failed candidate or
invalid run exits nonzero. Never treat a missing report as a tie.
