# Prompt footprint and session use, 2026-12-19

**Scope.** Compare the `602c00f` defaults using the offline harness introduced
in `69aa87f` with Intelligence v10. The fixed basket of extension text dropped
from 65,188 to 32,343 UTF-8 bytes (50.4%). That basket counts alternate
profiles, not one conversation. Across ten actual OmO 5.1.154 CLI previews
the complete prompts dropped from 182,780 to 174,888 estimated tokens
(4.3%, 789 per preview on average). No new model calls, latency, answer
quality or billing comparisons. Existing v9 live scores cannot be carried over.

## What the sessions show

Seven days ending 2026-12-19 04:06:40 UTC. Local Senpi SDK discovery and
transcript slices were cross-checked against raw JSONL. Read-only scans on
both Macs and all 21 workers listed by `bop config get workers` counted
4,595 retained session headers and 952 files with activity in the window.
Scanned default, profile, retired, lane, job and Bop session stores. Count
message timestamps, not file dates; deduplicate by session, entry and time
within each host. Only aggregate counters left remote hosts. Deleted jobs
and sessions outside these stores are not observable.

| Source | Active files | Assistant messages | With token totals | Eval failures / results | Monitor failures / nested calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| cms-mbp | 69 | 10,873 | 10,786 | 193 / 7,146 | 9 / 487 |
| bob-mini, OmO | 55 | 48,453 | 48,054 | 645 / 34,892 | 71 / 4,214 |
| bob-mini, Bop | 657 | 10,240 | 10,143 | 789 / 7,855 | 15 / 123 |
| Workers | 171 | 3,556 | 3,523 | 38 / 2,237 | 3 / 247 |
| Total | 952 | 73,122 | 72,506 | 1,665 / 52,130 | 98 / 5,071 |

Worker coverage (active files / assistant messages / failed Eval results):

| Worker | Counts | Worker | Counts | Worker | Counts |
| --- | ---: | --- | ---: | --- | ---: |
| bop-runner | 9 / 9 / 0 | omo-runner-07 | 7 / 23 / 0 | omo-runner-14 | 6 / 6 / 0 |
| omo-runner-01 | 11 / 88 / 0 | omo-runner-08 | 8 / 1,506 / 20 | omo-runner-15 | 6 / 6 / 0 |
| omo-runner-02 | 11 / 147 / 2 | omo-runner-09 | 7 / 1,233 / 13 | omo-runner-16 | 6 / 6 / 0 |
| omo-runner-03 | 13 / 128 / 1 | omo-runner-10 | 7 / 29 / 1 | omo-runner-17 | 6 / 6 / 0 |
| omo-runner-04 | 11 / 119 / 0 | omo-runner-11 | 7 / 11 / 0 | omo-runner-18 | 6 / 6 / 0 |
| omo-runner-05 | 10 / 94 / 1 | omo-runner-12 | 7 / 32 / 0 | omo-runner-19 | 6 / 6 / 0 |
| omo-runner-06 | 6 / 6 / 0 | omo-runner-13 | 15 / 89 / 0 | omo-runner-20 | 6 / 6 / 0 |

The stores reported 154,859,979 input, 35,844,571 output, 317,371,612 cache
write and 18,517,155,683 cache read tokens. Reads are 97.3% of the reported
19,025,231,845 total. These include repeated context, not just instructions.
The logs do not establish the active prompt, module settings or cache price
for every message. In particular, a Bop record is not proof of an OmO profile hit.

Eval failures count either top-level or details errors, not every failed
nested command. Monitor and Eval counts can overlap. In the first 1,800
characters of failed results, 235 matched missing-state patterns (including
ordinary undefined names), 57 missing summaries, and 21 dictionary access
errors. All 57 summaries followed Astra messages. Bob-mini's ordinary OmO
monitor failures included 55 deadline, 13 action and 3 regex errors. Some
predate already shipped fixes. Bop's higher failure rate warrants separate
diagnosis: 482 failed outputs did not match the broad follow-up error labels.
Do not attribute them to prompts. Retained summary, state, Python/JS and
monitor guidance. Added shared quota-reset guidance rather than repeating
it by model: 180 of 183 nested completions following Fable returned errors.

## Model layers

Map the observed model ID through `profileFor` for workload weighting only.
The byte columns include the common text and wrapper. CLI estimates also
include the engine, tools, fixture and artifact layer. A dash means no
matching traffic or no CLI fixture, not a measured zero-token prompt.

| Profile | Metered messages | v9 → v10 bytes | CLI estimated tokens before → after |
| --- | ---: | ---: | ---: |
| Common only (Sol IDs) | 891 | 3,547 → 1,748 | — |
| Opus 5.5 | 27,959 | 4,378 → 2,164 | 18,839 → 18,080 |
| Fable/Mythos 5.2 | 2,442 | 4,336 → 2,156 | 18,829 → 18,078 |
| Sonnet 5.5 | 245 | 4,307 → 2,150 | 17,970 → 17,225 |
| Haiku 5.5 | 16 | 4,384 → 2,204 | 17,988 → 17,237 |
| Codex | — | 4,635 → 2,188 | 18,277 → 17,459 |
| Astra 6.3 | 38,910 | 4,643 → 2,196 | 18,326 → 17,508 |
| Gemini Neon | 2,043 | 4,174 → 2,120 | 18,161 → 17,442 |
| Muse Ember 1.1 | — | 4,986 → 2,430 | 18,364 → 17,519 |
| DeepSeek V4.1 Flash | — | 4,932 → 2,395 | 18,009 → 17,168 |
| DeepSeek V4.1 Flash Fast | — | 4,964 → 2,409 | 18,017 → 17,172 |

If every metered message used the corresponding defaults plus artifacts,
the weighted text would be 425,363,546 → 196,745,964 bytes (−53.7%).
This is a scenario, not observed savings. No-session benchmarks are not
expected to appear in the session store.

## TX and other layers

**Historical measurements (2026-12-19).** The tables below describe that revision.

TX sends a separate classifier request and transforms a user message.
Neither is a permanent system prefix. In 48 stored TX turns (27 local,
21 bob-mini, none on workers), 37 included delegation suggestions. These
are not proof of actual delegation. The last-decision snapshots showed
58 and 110 available skills respectively; they are not historical inventories.

| Tier | Turns | Observed TX block bytes | Expanded skill bytes | Fixed test envelope before → after |
| --- | ---: | ---: | ---: | ---: |
| Quick | 3 | 1,142 | 0 | 468 → 285 |
| Standard | 14 | 17,276 | 90,468 | 999 → 526 |
| Heavy | 31 | 42,591 | 1,836,971 | 656 → 396 |

Heavy included 1,042,365 bytes of ultrawork alone. Keep the full contract
and domain skills. No duplicate skill names appeared within a single turn; the double
`$ultrawork` prefix was reproduced separately with explicit heavy input.
The envelope fixture counts native skill tokens before expansion, not bodies.
The classifier fixture uses 20 repository skills, one category and one
connector, no history. Ordinary classification: 5,203 → 4,308 bytes.
Explicit `$max-qa`: 5,211 → 1,166. Explicit choices already override model
picks, so only their descriptions need sending. The category list, tool
groups, browser inventory, history bounds and fallback rules remain intact.

**Update, 2026-12-21.** Heavy TX no longer adds `$ultrawork`; its full
instructions load only when the request itself triggers them. The Heavy figures above
and in the replay below predate this change and are kept as measured.
Heavy's fixed directive grew from 62 to 145 bytes, while `quick` (69) and
`standard` (223) did not change. With the 11-byte `$ultrawork ` prefix gone,
the Heavy test envelope went from 549 to 621 bytes. That fixture doesn't
count expanded skill bodies, and session token use was not measured again.

**Router flow, 2026-12-21.** Asking for `deliver`, `report` or `plan` adds 597 UTF-8 bytes to the
existing classifier request, not a second call. With the same 20-skill fixture, ordinary classification
went from 4,308 to 4,905 bytes and explicit `$max-qa` from 1,166 to 1,763. The quick, standard and heavy
test envelopes stayed at 299, 563 and 621 bytes respectively. These are offline sizes, not token costs.

| Other managed text | Bytes before → after | When present |
| --- | ---: | --- |
| Artifact policy | 1,364 → 539 | Full and lite by default; one suffix |
| Gemini Neon note | 544 → 270 | Only without its Intelligence profile |
| Gemini Hydrogen / Carbon | 449 → 179 / 466 → 200 | Matching models, once |
| Aside handoff | 544 → 316 | Fixed terminal context fixture; real context varies |
| Terminal handoff | −2 → −2 | Removes a quote marker if present |

Separate fixed strings not in the basket: Aside MCP read-only instructions
(113 bytes), image generation role (38), default OCR user text (188).
Kept these small provider contracts intact. Incoming third-party system
messages, native presets, skill bodies, memory and project rules are not
omo-mods defaults. The logs do not reliably count each auxiliary invocation.

## Reproduce offline

Run `bun bench/prompt-footprint.ts` and `bun bench/intelligence.ts` on each
revision with the same OmO engine and fixture path length. The latter checks
one model layer and retained skill, append, workstation and tool sections.
Its native arm also loads artifacts, so it shrank by exactly 825 bytes in
every pair. Don't subtract that saving twice.

Use `skills/max-fast/scripts/measure.mjs --cmd 'bun bench/prompt-footprint.ts' --runs 7 --metric 'bytes=([0-9]+)' --out <file>`
with Node 22+ for each arm. Compare with `--min-gain 2` and the invariant
`bun test test/intelligence.test.ts test/intelligence-quality.test.ts test/tx.test.ts test/tx-context.test.ts test/tx-browser.test.ts test/ui-control.test.ts test/ui-protocols.test.ts test/core-shared.test.ts test/eval-errors.test.ts`.
Both byte MADs were zero. Factor 2.0155, 164 tests passed. Calibration
detected duplicate artifact policy, delegation on quick work and lost Aside
context. This verifies routing and rendering, not model adherence.

## Heavy TX replay

The same skill can recur across turns even when every individual turn is
clean. At `before_provider_request`, TX compares complete native invocation
blocks, including location, within the current payload only. A repeated Heavy
block over 512 body characters retains its wrapper and a direction to reapply
the earlier full text. The first copy, current request, images and original
session entries stay intact. Unrecognized formats pass through unchanged.

Replay grouped the 31 Heavy user messages above by session file in recorded
order. The local implementation and a separate counter agreed on cms-mbp.
The counter ran locally on bob-mini without transferring messages.

| Host | Changed / Heavy | Original bytes | Replay bytes |
| --- | ---: | ---: | ---: |
| cms-mbp | 3 / 19 | 1,260,477 | 1,130,760 |
| bob-mini | 7 / 12 | 696,878 | 420,883 |
| Total | 10 / 31 | 1,957,355 | 1,551,643 |

This 20.7% reduction is a replay scenario, **not** measured token savings.
Real branches, history truncation and compaction can separate the copies.
An offline OmO CLI using a loopback provider merged two fixture turns into one
multipart user message. Both requests arrived; the full skill appeared twice
without TX and once with it (serialized messages 33,560 → 30,604 characters).
`bun test test/tx.test.ts` covers changed skills, paths, non-user messages,
missing history, unchanged input, multipart messages and images.

### Bop failure triage

For the 789 flagged Bop Eval results above, classify only the first output
line, not incidental strings in pasted logs. 204 began with an owner approval
hold (82 recursive deletions, 37 Git resets, 36 unreadable commands/scripts,
23 pre-push checks, 26 others); 16 were PR policy notices, 94 matched access
errors, 42 were aborted and 433 remain outside those buckets. The latter
include kernel state, shell parsing, command exits and Python/JS API mistakes.
These are diagnostic labels, not an adjusted success rate. No permission
checks were bypassed, failures suppressed or commands automatically retried.
