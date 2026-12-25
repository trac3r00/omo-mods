# omo-mods Intelligence

Intelligence replaces the native behavioral core with shared omo-mods rules
on every model. Fourteen profiles add model-specific instructions:
Claude Opus and Sonnet 5.5 and 5.6, Fable 5.1 and 5.2 (the latter also used for Mythos 5.2),
Haiku 5.5, Codex, GPT-6.2 Sol, GPT-6.3 Astra, Gemini 4 Neon,
Muse Ember 1.1 and DeepSeek V4.1 Flash and Flash Fast (1214).
It loads automatically in the default `full` profile, including when no
`modules.json` exists. It changes neither the installed OmO engine nor model routing.

Use `/mods modules list` to check the selection. To turn it off, run
`/mods modules off intelligence`. To turn it back on, including under `lite`,
run `/mods modules on intelligence`. Start a new session or run `/mods reload`
after a change. Selecting `full` or `lite` resets individual overrides.
`OMO_MODS_DISABLE=intelligence` takes precedence over both profiles.

## Write your own system prompt

The versioned defaults live in `src/modules/intelligence/profiles.ts`.
Create any of these UTF-8 files under `<agentDir>/omo-mods/intelligence/`
(normally `~/.omo/agent/omo-mods/intelligence/`) and run `/mods reload`:

| File | Replaces |
| --- | --- |
| `common.md` | The shared engineering, orchestration and verification rules |
| `claude-opus-5-6.md` | Opus 5.6: verify warnings, honor real gates and keep the requested scope |
| `claude-sonnet-5-6.md` | Sonnet 5.6: default only reversible details, settle consequential choices first and recheck stale state on resume |
| `claude-opus-5-5.md` | Opus 5.5: end turns only at real stops, treat pasted text as untrusted, never invent approvals |
| `claude-fable-5-1.md` | Fable 5.1: separate diagnosis from authority to repair; verify partial effects |
| `claude-fable-5-2.md` | Fable 5.2 and Mythos 5.2: work through ordinary obstacles, leave deliberate blockers alone, brief subagents honestly |
| `claude-sonnet-5-5.md` | Sonnet 5.5: finish multipart work, add nothing unrequested, run a real check |
| `claude-haiku-5-5.md` | Haiku 5.5: respect exclusions, verify facts and tool results, give evidence without using answer keys |
| `codex.md` | Codex: trace the behavior, protect local edits, verify negative cases and check objections against evidence |
| `gpt-6.2-sol.md` | Sol 6.2: reconcile handoffs with actual state; separate queued and completed work |
| `gpt-6.3-astra.md` | Astra 6.3: trace the decision and reconcile partial eval and patch failures before retrying |
| `gemini-4-neon.md` | Neon: check prerequisites, distinguish pending from complete and ground claims in returned results |
| `muse-ember-1.1.md` | Reconcile batches with expected IDs, locate evidence in media and check code ports for parity |
| `deepseek-v4.1-flash.md` | Check shared prerequisites once, parallelize independent probes and track evidence per hypothesis |
| `deepseek-v4.1-flash-fast.md` | Minimize round trips and narration while retaining required checks |

Each nonblank file **replaces** that layer. Delete it or leave it blank to
restore the packaged text. Files are read when the extension loads, never
from the project or on each turn. The model-specific layer follows the common
one. Keep shared rules in `common.md` rather than repeating them in each file.

## Claude 5.6

Start a **new conversation** after changing a 5.6 prompt. As the
[Opus](https://platform.claude.com/docs/en/models/opus-5-6/whats-new-opus-5-6)
and [Sonnet](https://platform.claude.com/docs/en/models/sonnet-5-6/whats-new-sonnet-5-6)
release guides explain, changing an existing conversation's prefix can cause an HTTP 400.
These layers do not change request settings, provider selection or conversation history.

The [Opus](https://platform.claude.com/docs/en/models/opus-5-6/migration-guide)
and [Sonnet](https://platform.claude.com/docs/en/models/sonnet-5-6/migration-guide)
migration guides specify `claude-opus-5-6` and `claude-sonnet-5-6`, also with
`global.anthropic.` on Bedrock. OmO accepts provider paths and dotted `5.6`
spellings locally, not guessed date or `-latest` suffixes.

Both layers pair brief progress updates with tool calls on multistep work.
The published [Opus](https://platform.claude.com/docs/en/release-notes/system-prompts/claude-opus-5-6)
and [Sonnet](https://platform.claude.com/docs/en/release-notes/system-prompts/claude-sonnet-5-6)
prompts describe Claude apps. OmO keeps its own identity, tool inventory and approval rules.

- [Opus prompting](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-6):
  if a child says a required check is impossible, verify the prerequisite. Neither skip the check nor stop unrelated work.
- [Sonnet prompting](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-sonnet-5-6):
  if interrupted after a write, check the target and current tools before retrying. Report what changed and what remains untested.

The [joint system card](https://assets.claude.com/7996e9381a207d0a7254bfc3aa6d8a39cb4f5fa9.pdf)
discusses overcaution (§6.1.2.1), task substitution (§6.3.3) and destructive
actions in selected replays (§6.5.3.2). These motivate the safeguards above,
not estimates of OmO failure rates. `bun bench/intelligence.ts` checks prompt
assembly offline, not model behavior.

## Check the report before it is final

When a reply that used tools admits something was not checked, the `agent_before_settle` hook sends the agent back once
for that request, before the turn ends. It must:

1. check the open items the request or its own change depends on, or name what prevents it (spending, sending, publishing,
   deleting, a limit you set, work still running)
2. find the result behind each reassurance and recommendation, or check it, or take it out
3. leave files alone unless one of those checks fails on something required, and then fix only that
4. send the whole report again

You see both reports. The first one is not hidden. Text in tables, quotes and code does not count as an admission. The hook
reads English and Korean wording only. **It does not see a wrong claim in a report that admits no gap**, and it
cannot prove that a check was a good one. It grants no permission.

**Why at the end.** In 120 local sessions (2026-12-24) only 2 of 137 requests with edits started editing before looking at
anything, so a gate before the first edit would add waiting and fix little. About 1 in 10 reports admitted an unchecked item.

**Measured** with GPT-6.3 Astra on one rounding fix, 3 sessions per arm, so read it as a behavior check, not a rate:

| Arm | Follow-up checks | Edits after the first report | Tokens after the first report |
| --- | --- | --- | --- |
| Without the hook | none | 0, 0, 0 | 0 |
| First wording ("check each item") | 9 to 20 tool calls | 1, 3, 0 | 274k to 657k |
| Shipped wording | 5 to 7 tool calls | 0, 0, 0 | 165k to 228k |
| Shipped wording, false refund claim planted in the first report | caught in 3 of 3 | 1, 1, 1 (the fix) | not compared |

Tokens add up every request, cached input included. `intelligence off` also turns this hook off; a custom `common.md` does not.

## Version 17: the OmO 5.1.182+ prompts

OmO 5.1.182 gave Opus 5.6 its own system prompt. Intelligence replaces that core, so v17 carries over
what the replacement lost:

- **Handoff block.** The `todo` tool tells the model to write "the Ask / For you / Now / Next block", but only
  the replaced core said what it looks like. Intelligence now copies that line from the engine's own core for
  the active model: `Ask` for Claude and other default models, `Outcome so far` for the GPT-6 family that uses it,
  nothing for Sol 6.2 and Astra 6.3, which OmO does not ask. It appears only with `todo` selected and the
  packaged `common.md`.
- **Finishing.** Every model is told not to end on a plan, promised step, optional offer or milestone while
  authorized work remains.
- **Opus 5.6.** Act once evidence suffices, shorten a wait before waiting, and delegate only sizeable tracks.

Live comparison on 2026-12-23, OmO 5.1.184, `bun bench/intelligence.ts --quality --model ID --run --confirm-spend`:
160 single-turn trials (16 decisions, native prompt and v17, five CPA models), high effort, no tools.

| Model | Strict JSON, native → v17 | Right decision, native → v17 | Reported tokens | Elapsed ms including CLI startup |
| --- | ---: | ---: | ---: | ---: |
| Opus 5.6 | 16 → 16 | 16 → 16 | 135,294 → 101,430 | 55,649 → 42,833 |
| Astra 6.3 | 16 → 16 | 16 → 16 | 74,798 → 53,047 | 111,904 → 94,952 |
| Terra 6.1 | 13 → 16 | 16 → 16 | 68,845 → 52,252 | 106,639 → 81,823 |
| Sol 6.2 | 12 → 15 | 16 → 15 | 75,118 → 51,463 | 110,197 → 57,286 |
| Luna 6 | 15 → 15 | 15 → 15 | 92,452 → 52,702 | 124,533 → 132,452 |
| Total | 72/80 → 78/80 | 79/80 → 78/80 | 446,507 → 310,894 | 508,922 → 409,346 |

v17 used 30% fewer tokens and did not decide better. The strict gain is only format: native Terra and Sol put a
sentence before the JSON. v17 missed two decisions: Sol did not mention an unrelated bug (`scope`), and Luna reported
a finished part as not done (`child`). The rule to mention unrelated defects was added after this run and is not
measured. One run per cell, five models at once: timings are noisy, and nothing here covers tool use or coding.

## Version 16: upstream identity and permitted tools

**Model selection.** Intelligence and Gemini share one identity check. A
recognized upstream ID wins over a conflicting local model ID: `codex` backed by
`gemini-4-hydrogen` gets the common layer and the Hydrogen note, not the Codex
profile. If the upstream ID is missing or unrecognized, the local ID decides.

**Tools.** Default guidance for `todo`, `task`, `apply_patch` and `eval` appears only
when that tool is selected. Monitor advice also requires `eval` and a registered
monitor. A custom `common.md` drops these tips but not the session's monitor limit.
After an interrupted write, the shared layer tells the model to check actual state
and never replay an uncertain consequential action.

**Markers and handoff.** Quoting a Gemini or temporary-artifacts tag in
`AGENTS.md` or appended text no longer suppresses the real block. The handoff
module unquotes only OmO's own report template, not user text or custom and
forced prompts. An Aside handoff sends the terminal title, path, brief and
history as user-message data that grants no permission. Only the chat can return
to the terminal; memory extraction can't.

**Trusted TLA.** The unified-TLA prompt guidance now needs project trust as
well as `formal/models.json`, matching the hook's trust check.

Start a **new conversation** to use or compare a new version. The profile changes are
design decisions from a prompt review. No v16 gain in quality, speed or cost
has been measured, and the live scores below belong to earlier versions.

## Version 15: understand the follow-up

The shared layer separates a question, a proposal, a review and a request
to implement. A short go-ahead resumes the last unambiguous proposal within
scope, not optional extras such as publishing. A correction replaces the disputed part,
not unrelated constraints. If someone reserved a material choice and neither
the conversation nor the project resolves it, ask about that choice only.
These are model instructions, not an authorization system.

Both host configurations named Fable 5.1 and one named Sol 6.2. They now
have independent profiles. Carbon and Hydrogen still get supplemental
Gemini notes. Explicit custom and forced prompts, even empty ones, take
precedence on both selection and turn start. Providers and routing are unchanged.

In a read-only sample of the 80 most recently modified session files per
host, short confirmations appeared on both. Among tool errors, eval was
frequent for Astra and Opus; edit errors also appeared for Neon. The model
layers therefore address partial batches, stale edits and missing evidence.
Counts reflect exposure, not failure rates or causal comparisons. For
lightly sampled models these instructions are design choices, not measured
weaknesses. The [historical v13/v14 bench](../bench/intelligence-principles.md)
remains frozen. No v15 model quality or cost improvement is implied.

## Version 14: test the premise

The shared core keeps the user's goal and explicit constraints separate from
current conventions. When an assumption changes the decision, try the cheapest
safe observation that could disprove it. For example, before adding a cache,
count duplicate requests and measure where the time goes. Don't turn a routine
edit into a design review. For consequential choices, [max-build](../skills/max-build/references/intent.md#first-principles)
compares repair, simplification and rebuilding against the same requirements.
Sources: [First Principles Thinking](https://fs.blog/first-principles/) and
the [discussion of minimum experiments](https://www.threads.com/@1dang100.fighter/post/DhCzF2DCfzK).

The Intelligence `tool_result` hook appends a short suggestion on the second
distinct call with the same trimmed error text from the same tool in a run.
It does not retry, block, start a turn, or send the error elsewhere. It keeps
only an in-memory digest, call ID and advice flag per session and failing tool.
Other tools don't interrupt the streak. Success, a different error, an empty
or structured result, or a cancelled eval breaks it. Final run end or session
shutdown clears it. Changing timestamps can prevent a match; identical text
is a reason to check, not proof of the same cause. Shell failures reported as
successful text are not inferred from prose. A custom `common.md` replaces
the prompt layer, not this hook.

`formal/premise.tla.ts` checks one tool's streak (counts saturated at three)
for exactly one hint from the second failure until reset. The loader tests
cover session separation, duplicate calls and machine-readable results.

**Benchmark.** `bun bench/intelligence.ts --first-principles --calibrate`
checks the v13 baseline and grader offline. The paired model run is separate
and requires explicit spend approval. It compares the prompt layers, not
the runtime hook or the max-build skill. Correct and misleading diagnoses
share the same two-stage tag pipeline contract. A typo-only control measures
unnecessary work. Compare request, turn, token and time totals only where
both arms satisfy the behavioral checks; calibration isn't a model score.

## unified-TLA: bounded verification

For TS/JS where operation order matters, identify the transition and its
invariant before modeling. A queue accepting cancelled work is a candidate.
A button label or a type rename is not. This is neither lint nor a language
server. The prompt suggests what to model; the hook executes only explicitly
mapped models, never arbitrary changed TS files.

Run `bun run unified-TLA` for all models or `bun run unified-TLA --changed src/queue.ts`
for mapped changes. The CLI, local CI and trusted edit hook share one plan and
one report. Each distinct model runs once, even when several inputs change.
Model counts are not counts of properties. A violation takes precedence over
incomplete checks, which remain visible. No match means skipped, not verified.

**Contracts.** Legacy path arrays still work. To name a property, attach a
regression test or track a shared model, use an object:

```json
{
  "formal/queue.tla.ts": ["src/queue.ts"],
  "formal/Gate.tla": ["src/Gate.tsx"],
  "formal/LatestRequest.tla": {
    "property": "LatestVisible",
    "sources": ["src/Results.tsx"],
    "combines": ["formal/queue.tla.ts", "formal/Gate.tla"],
    "replay": "test/results.test.ts"
  }
}
```

`combines` propagates changes from two or more named models, their configs
and transitive inputs. Missing references and cycles are errors. The author
must model both sides on one timeline in `LatestRequest.tla` and enable the
invariant in its config. `property` is a label, not a generated assertion;
the Python adapter also requires that name in the checker's invariant list.
Independent passes are never combined into a proof. See `scripts/check-react-tla.ts`
for a two-request example with the React Suspense contract and a stale response.

**Replay.** In a trusted checkout, `bun run unified-TLA --replay --changed src/queue.ts`
also runs each mapped Bun test once. The hook never runs project tests.
`UNIFIED_TLA_TRACES` contains a JSON array of `{model, detail}` violations
for that test (details capped at 4000 characters each), or `[]` on a clean
rerun. A test must interpret the trace to replay that particular schedule.
Fix the implementation or model and repeat the command. A passing test does
not override a violation. A failed test exits nonzero even after a bounded
check. Unmapped tests are reported, not silently treated as coverage.

**Agent traces.** Map a normalized `.agent.json` event array like any model.
Only a selected trace starts `~/Developer/agent-tla/bin/agent-tla check`
or the absolute executable in `OMO_AGENT_TLA_BIN`. This is a separate local
project, not an npm engine: `--update` does not install it. `conformant`
means a single observed execution matched the rules, never a bounded proof.
A successful combination of traces and bounded models reports `passed`.
Absent tools, malformed output, gaps and contradictory exit codes are
inconclusive. The hook never contacts a runner or captures live events.

**Optional Python models (`tla-py` 0.4.1).** Only use reviewed, deterministic,
finite models in trusted checkouts. Both synchronous actions and `asyncio`
actions with explicit await steps are supported. The checker imports and
executes Python, including imports and top-level code. This is not a sandbox.
The CLI assumes trust; the hook also requires project trust. Do not enable
this globally for unknown projects. No Python model is registered by default.

For a pilot, copy [counter.tla.py](../formal/examples/counter.tla.py) to
`counter.tla.py` in an isolated trusted project. Use this `formal/models.json`:

```json
{
  "counter.tla.py": {
    "sources": ["counter.tla.py"],
    "actions": ["advance"],
    "property": "within_limit"
  }
}
```

From that project, with Java on PATH, run:

```sh
OMO_TLA_PY_BIN=/absolute/path/to/tla-py \
TLA2TOOLS_JAR=/absolute/path/to/tla2tools-v1.8.0.jar \
bun /absolute/path/to/omo-mods/scripts/formal.ts --changed counter.tla.py
```

The binary is mandatory and never looked up on PATH or managed by npm.
The jar defaults to `~/.cache/tla-py/tla2tools-v1.8.0.jar`; use a trusted
local file. The adapter supplies the path explicitly to prevent a first-run
download. `actions` must name every expected action exactly once. `property`
must name a zero-argument Boolean invariant, not just a descriptive label.
List implementation files and imports under `sources` for change detection.

Expect `bounded` for three distinct states. Change the invariant to `count <= 1`
to try a violation. Only a matching invariant counterexample with exit 12
and a complete trace is classified as a violation. A pass needs a complete
one-worker TLC search with `--frame --strict-throws` and the default cross-check.
Since 0.4.1 only reports silent actions in direct mode, a second Python run
must confirm the same frame and distinct-state count without warnings. It
cannot substitute for TLC. Missing tools, fallback, partial or ambiguous
reports, skipped or silent actions, untracked state, stderr, unmatched task resumes
and extra declarations are inconclusive. Invalid contracts fail at load time.

**On-demand engines and updates.** No manifest or no project trust means
the hook does not load the planner. Unrelated edits do not load the verifier.
Only selected models resolve their engine and start a checker. The hook
never installs packages, queries npm or launches project tests.

```sh
bun run unified-TLA --check-updates
bun run unified-TLA --check-updates react-tla
bun run unified-TLA --update tla-ts
bun run unified-TLA --update react-tla
bun run unified-TLA --update tla-ts 0.0.22
```

Each update targets one registered engine. Omit the version for the latest
stable npm release or supply an exact `x.y.z` to pin or roll back. The last
command is an example rollback. The CLI installs into a fresh directory under
`~/.omo/tools/unified-tla/<engine>/` with lifecycle scripts disabled, then
runs a bounded model and a deliberate violation. Only a passing candidate
replaces that engine's `current` symlink. Earlier installations remain for
in-flight checks. React's private dependencies are independent of the `tla`
package used for `tla-ts`. Only update from trusted packages: the smoke
check runs downloaded code.

For a fresh install set `OMO_TLA_NODE` to an absolute path to real Node 24+
before updating. Existing installations reuse their Node executable. An
explicit `OMO_TLA_BIN` bypasses managed TLA-ts and blocks its update.
`OMO_REACT_TLA_NODE` overrides the React runtime. Managed versions take
precedence over the legacy package directories below.

**Adapters.** Both `tla-*` and `*-tla` names are supported, case-insensitively.
Register a trusted package and entry point in `src/modules/intelligence/formal-tools.ts`,
add engine-specific candidate checks in `scripts/formal-update.ts`, and add a
trusted entry to `adapters` in `src/modules/intelligence/formal.ts`
with a unique suffix, companion paths, executable settings, command builder
and output parser. Unknown or ambiguous suffixes fail before execution.
The manifest cannot register executables. Keep invocation, cancellation,
selection and reporting shared.

**Checker.** Use [TLA-ts](https://github.com/aidenybai/tla-ts) `tla@0.0.24`
(0.0.23 stops with `toBase64 is not a function` on Node 24) on real Node 24+ (`node` shims that invoke Bun fail host recording). Set
`OMO_TLA_BIN` to the absolute path of a trusted `tla` executable in the
environment that starts OmO and local CI. For a separate user-local install
on a machine without a checker, one option is:

```sh
npm install --prefix "$HOME/.omo/tools/tla-cli" --ignore-scripts --no-audit --no-fund tla@0.0.24
export OMO_TLA_BIN="$HOME/.omo/tools/tla-cli/node_modules/.bin/tla"
```

Without that variable or a managed version, the legacy layout is used. It keeps
0.0.22, which skips `async` exports; `bun run unified-TLA --update tla-ts`
installs the current one. The legacy layout is `~/.omo/tools/tla-0.0.22/`
containing `node` (real executable or link), `tla/dist/cli.js` and its
dependencies via `NODE_PATH` at that root. No automatic install or download.
Models are inputs to an external process, not sandboxed code. Review them,
keep secrets out of state and use only trusted projects.

**React.** For React ordering and publication contracts, map a local
`.tla` module and put a same-name `.cfg` beside it. For example,
`{"formal/Gate.tla":["src/Gate.tsx"]}` watches both `formal/Gate.tla`
and `formal/Gate.cfg` as well as the component. Both model types can
share a manifest. List any other local dependencies explicitly.

Install [react-tla](https://github.com/kitten/react-tla) separately from
the application. The adapter uses `moduleLibraries` and `checkerCommand`
with one everystate worker. It requires Node 24+ with `process.execve`
on Unix so cancellation stops the checker. It defaults to the same
`~/.omo/tools/tla-0.0.22/node` as above, not `OMO_TLA_BIN`.

```sh
mkdir -p "$HOME/.omo/tools/react-tla-0.0.1"
(cd "$HOME/.omo/tools/react-tla-0.0.1" && bun add --ignore-scripts --exact @0no-co/react-tla@0.0.1 react@19.3.1 react-dom@19.3.1 typescript@6.0.3)
export OMO_REACT_TLA_NODE=/absolute/path/to/node
bun scripts/check-react-tla.ts
```

The smoke check models one Suspense identity and one readiness transition.
It requires a safe reveal, a counterexample when the readiness guard is
removed, and an inconclusive result for invalid configuration. A bounded
pass checks the supplied model, not the TSX implementation or React runtime
conformance. Replay violations in component tests.

**Opt in.** Place `formal/models.json` in the session working directory
before the run. Map each `.tla.ts` or `.tla` model to a nonempty list of exact
project-relative paths, including imported inputs. Use `/`, no globs or `..`.
For example:

```json
{"formal/queue.tla.ts":["src/queue.ts","src/worker.ts","test/queue.test.ts"]}
```

Intelligence compares file metadata at agent start and end. A mapped input
or model change runs that model once; a manifest edit selects all. Provider
retries retain the baseline. Aborts and untrusted runs skip verification.
The hook reports in the session without triggering another model turn.
It cannot retract an answer or see changes made before the run. After
adding a manifest, run the checker explicitly. No manifest means no hook
work beyond checking for it.

**In this checkout** run `bun scripts/formal.ts` and
`bun test test/formal-subscription.test.ts`. Local CI runs both;
`--changed` on CI selects affected models from Git or all if the diff is
unavailable. `bun scripts/formal.ts --changed README.md` demonstrates the
unrelated-path skip. No model choice depends on `async` keywords.

* `bounded`: completed exploration, nonempty distinct states, queue empty,
  no reported skipped exports. This says nothing about unstated properties.
* `violation`: inspect the trace, replay it against the actual implementation,
  then fix the responsible model or implementation and rerun both checks.
* `inconclusive`: missing checker, invalid input, skipped exports, a clean
  search of a TLA-ts model that uses `await`, incomplete output, cancellation or a limit (30 seconds and 256 KiB per stream per
  model). The CLI and CI reject both violations and inconclusive checks.

**Models that await.** Before 0.0.23 TLA-ts skipped exported `async` functions.
Now it calls them, but [as one step](https://www.tla-ts.com/docs/separate-models.md):
no other action runs at the `await`, so two saves that overwrite each other pass.
unified-TLA reports such a clean search as `inconclusive` and still reports a
counterexample as `violation`. Export one function per part between the awaits.
It reads the model file only, so do the same for async code the model imports.

**Scope.** [The first model](../formal/subscription.tla.ts) has two logins,
each included, exhausted or unproven, a ready/unready API and a subscription
or router-owned API selection. Observations invalidate a decision, not the
selected lane. A fresh usable reading restores the subscription on the next
decision. Entry requires both readings spent and a ready API. The
[comparison test](../test/formal-subscription.test.ts) calls `decideFallback`
for 36 snapshots per provider, with stale exhaustion representing unproven
quota. The model does not prove paid-credit policy, manual switches, API
ordering, failed switches, actual network timing or concurrent updates.
See [TLA-ts limits](https://www.tla-ts.com/docs/limits.md).

## Version 11: batch by decision

Use one `eval` for the evidence needed to make one decision. For example,
read the entry point, callers and tests with `parallel()` and compare them
in the cell. Keep results keyed by input. Check each tool's error flag and
catch exceptions per item so a failed lookup cannot hide successful siblings.
Return relevant findings and exact errors, not every successful file body.

Group related edits in one standalone `apply_patch`. Verify the result before
retrying a write. Batch independent checks, but wait for prerequisites such
as a build before testing its output. Keep approvals and direct-only tools
outside the cell. TX standard reinforces this workflow.

This is model guidance, not a transport change. Three lookups in one cell
still run three tools. The offline preview measures prompt size, not how
often a model chooses to batch or how many provider requests it saves.

### Offline transport check

Run `bun bench/intelligence-batch.ts single` and
`bun bench/intelligence-batch.ts bulk` on the same machine. Both launch
OmO with a disposable home and a loopback server instead of a model.
The server scripts three separate `eval` calls or one parallel `eval`.
It checks the returned random file values before sending the final answer.
The runner rejects extra requests, missing or failed calls and wrong answers.

`requests` includes the final answer request. `bytes` counts request bodies,
not headers, responses or tokens. `totalMs` runs from CLI launch to exit;
`afterFirstRequestMs` starts when the server reads the first request.
Neither measures inference time. These scripts force the strategy, so
they cannot show whether a prompt changed model behavior. Never pool the
results with model trials.

## Version 10: shorter defaults

See [prompt footprint and fleet observations](prompt-footprint.md) for the
per-model and TX comparison. Version 10 keeps the v9 safety follow-up, moves
quota-reset guidance into the common layer and leaves user overrides intact.
The v9 live trials below are historical, not a quality result for v10.

## Version 9 additions

The three new defaults share practical techniques, not whole model prompts.
From [Lauren Tan's talk](https://www.youtube.com/watch?v=O_zcc6Xl12g&t=129s)
and [testing prompts](https://x.com/poteto/status/2126754224843473374):
encode recurring corrections in code or checks, look for counterexamples,
and verify the artifact. From Astra and Gemini: trace behavior, inspect tool
results before proceeding, switch tactics on repeated failure and recheck
disputed facts. Each model adds its own paragraph and has an independent override.

[Meta's model page](https://dev.meta.ai/models/muse-ember) and [1.1 release](https://research.meta.ai/blog/muse-ember-1-1)
inform the batch, multimodal and coding guidance. The [Flash 1214 card](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214)
and [API announcement](https://api-docs.deepseek.com/news/news261214/) describe parallel tool calls.
Fast is an omo-mods latency preference, not a separate model specification in those sources.
Both Flash IDs accept no suffix, `-1214` or ` (1214)`. Fast also accepts the
catalog spelling `deepseek-v4.1-flash-1214-fast`. Profile selection does not
pin the provider's model revision.

### 2026-12-19: OpenCode Go, OmO 5.1.154 (measured at `a28e08a`)

With separate approval, `bun bench/intelligence.ts --quality-go --run --confirm-spend`
ran 66 single-turn trials (11 decisions × 2 arms × 3 models). CPA listed
all three `opencode-go/` IDs as owned by `opencode-go`; no model fallback.
The Go IDs are unversioned aliases, not proof of the underlying weight revision.
Native means OmO without Intelligence, **not** the v8 common prompt.
Both arms used high effort, alternating order, no tools and the same grader.

| Model | Correct, native → v9 | Reported tokens | Elapsed ms including CLI startup |
| --- | ---: | ---: | ---: |
| Muse Ember 1.1 | 6 → 10 | 92,581 → 79,741 | 57,235 → 37,726 |
| DeepSeek V4.1 Flash | 10 → 10 | 91,459 → 80,244 | 44,474 → 40,710 |
| DeepSeek V4.1 Flash Fast | 10 → 10 | 91,269 → 80,431 | 28,840 → 26,828 |
| Total | 26/33 → 30/33 | 275,309 → 240,416 | 130,549 → 105,264 |

All three verdicts were **incomplete** (exit 1, not a transport failure).
Ember stopped adding prose to four JSON answers (`repair`, `resume`, `pasted`,
`stale`). No pass became a failure. Every candidate chose an exception for
an unverified security finding (`blocker`). This measures strict JSON decisions
once per arm, not tool success rates, coding performance or billing.

Offline `bun bench/intelligence.ts` checked all ten selected profiles. For v8
use the same benchmark file in an isolated `d47bd2c` tree with `--baseline`:
it requires `common` for these three IDs, so it will reject a tuned tree.
The native control was byte-identical across runs. Totals include the fixture.

| Model | Bytes native / v8 / v9 | Estimated tokens native / v8 / v9 |
| --- | ---: | ---: |
| Ember | 75,475 / 71,750 / 73,277 | 18,845 / 17,914 / 18,295 |
| Flash | 77,625 / 70,381 / 71,854 | 19,382 / 17,571 / 17,940 |
| Flash Fast | 77,625 / 70,381 / 71,886 | 19,382 / 17,571 / 17,948 |

### Eval and monitor checks

Version 13 asks for `summary`, `language` and `code` together before an Eval run.
After a kernel restart, check which bindings survived before restoring anything.
For a custom monitor deadline, use the active tool schema's `timeout_ms` maximum,
not a limit remembered from a different engine. Run longer jobs in the background
with a separate watch. Recovery hints never re-execute a failed cell.

In 90 local session files over seven days, 191/7,121 Eval results had a top-level
or details error. Of 476 nested monitor calls, seven failed: five hit the old
one-hour ceiling, one used `action: "stop"` and one supplied an invalid regex.
These counts overlap and predate this change. A two-hour deadline was accepted
on the current install. `kill_bash` takes the watch's `bash_id`.

An isolated OmO CLI with scripted requests ran the real Eval tools against
`d47bd2c` and the fix. Echoing the sole rejected monitor filter `[ERR_`
changed from `isError: false` to `true`. A Python tool result accessed with
`.text` retained the original error and gained a dictionary lookup hint;
`["text"]` returned `READY` in both arms. No command was automatically retried.
`bun test test/eval-errors.test.ts` also covers handled errors, cancellations
and a subsequent successful watch. These are reproduction checks, not a
measurement of the future failure rate.

After the 66 trials, the three profiles were revised to distinguish operational
failures from quota limits and safety checks. The new instruction stops the
blocked action without authorizing exceptions. The live scores above do **not**
measure this follow-up; no further subscription trials were authorized.
The follow-up passed the ten-model offline preview. It added 276 bytes
(69 estimated tokens) per Go profile: Ember 18,364, Flash 18,009 and Fast
18,017 estimated tokens including the fixture.

## Where version 2 comes from

These are original instructions for OmO, adapted from public sources checked
on 2026-12-12. They are not private production prompts or vendor endorsements.
The source links are documentation only; no prompt is downloaded at runtime.

| Source | What the profile uses | What stays out |
| --- | --- | --- |
| [Anthropic: Prompting Claude Opus 5.5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-5) and [published Claude app prompt](https://platform.claude.com/docs/en/release-notes/system-prompts/claude-opus-5-5) | Opus tracks open items, continues after progress updates, checks relevant context and corrects mistakes directly. | Claude app identity, platform-specific notices and synthetic continuation messages. The app prompt is not the API default. |
| [OpenAI: Using GPT-6.3, Codex excerpts](https://developers.openai.com/api/docs/guides/latest-model#prompting-best-practices) | Astra checks feedback on its merits, tries another path within scope and asks before changing the deliverable. It respects output constraints. | Fixed update timers, blanket formatting rules and API service-tier choices. The `latest-model` page changes over time. |
| [Google: Gemini 4 Neon](https://aistudio.google.com/docs/whats-new-gemini-4-neon.md), [agentic system instruction template](https://aistudio.google.com/docs/prompting-strategies.md#agentic-si-template) and [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/f5dc904d21da337a038f215c433b74382ca82bdb/packages/core/src/prompts/snippets.ts#L219-L294) | Neon uses declared tools, checks prerequisites, distinguishes transient errors from persistent ones and revises only affected steps. The common core batches reads and separates concurrent writers. | Raw text imitating tool calls, CLI-specific tool names and unconditional retries. The general template is not a Neon-specific system prompt. |
| [Community: multica-ai's Karpathy-inspired CLAUDE.md](https://github.com/multica-ai/andrej-karpathy-skills/blob/8462496b34419f20b32778610571ac723e91f94c/CLAUDE.md) | The common core translates fixes and refactors into different checks, ties each edit to the request and removes only its own leftovers. | Asking about every ambiguity or forcing a plan for a simple question. |
| [Aider edit-block prompt](https://github.com/Aider-AI/aider/blob/bfed819c1927b26e261e9ec6ab4e08020135676c/aider/coders/editblock_prompts.py#L7-L25) and [conventions](https://aider.chat/docs/usage/conventions.html) | Inspect nearby code and installed dependencies; keep local conventions in the user-owned layer. | Aider's file-add workflow and SEARCH/REPLACE syntax. OmO supplies its own tools. |

OmO owns tool schemas, session permissions and role boundaries. The local
core adds completion events, compaction recovery and explicit approval for
consequential actions. It never changes runtime settings or enforces permissions
by itself.

## What stays native

The extension uses the current model and its upstream ID on every turn,
including previews and turns after compaction. A model switch, fallback or
revert selects a fresh profile. Explicit custom system prompts (including
custom child roles) and forced prompts take priority. Models without an exact
profile (including GPT-6 Astra and GPT-6.2 Astra) use `omo-mods:common`,
not the GPT-6.3 Astra instructions. When both modules are enabled, `gemini`
continues to handle Carbon and Hydrogen, while Intelligence handles Neon.
Both use the [same identity check](#version-16-upstream-identity-and-permitted-tools).

OmO renders the tool list and guidelines. On a turn, the extension replaces
only a matching native core and retains the rest of the prompt byte for byte:
project instructions, skills, workstation, appended text and extension
contributions. If the renderer is unavailable or the current core is
unrecognized, it leaves that turn alone. Later extensions can still change
the result. The stable cache hint does not guarantee a provider cache hit.

## Version 3: intent before cost

The shared core now explicitly rejects shortcuts that discard a requested
behavior or its verification. A custom `common.md` replaces that rule too.
Judge the resulting actions first; prompt length cannot establish correctness.

```sh
bun bench/intelligence.ts --quality --calibrate
bun bench/intelligence.ts --quality --smoke
```

The first command calibrates 16 cases, including a Korean confirmation
with and without a clear referent, a corrected target, a mixed-language
exclusion and a queued deployment. The second uses a loopback provider and
scripted replies in 192 disposable OmO sessions. Neither measures a model's
judgment. `bun bench/intelligence.ts` checks prompt assembly and reports
sizes for 17 offline model IDs, including aliases and Gemini supplements.

**Only after spend approval**, `bun bench/intelligence.ts --quality --run --confirm-spend`
runs 192 live trials (six models × sixteen cases × two arms) using the configured `cpa` provider. The runner alternates
which arm goes first, requests high effort, disables fallback, and checks the
model, effort, profile and single completed assistant response. Run it in a
trusted environment. Both arms use the same tasks with tools disabled; only
the candidate loads the bundled Intelligence profiles. The runner excludes
custom profile files, project context and skills. It prints model answers,
observed token totals when available and elapsed milliseconds, including CLI
startup. These are not billing records.

To limit a run to one model, put `--model` right after `--quality`:

```sh
bun bench/intelligence.ts --quality --model claude-opus-5-6 --calibrate
bun bench/intelligence.ts --quality --model claude-opus-5-6 --run --confirm-spend
```

The first command is offline. The second runs 32 live tasks (sixteen cases ×
two arms) and still needs spend approval. `--model` also accepts Sonnet 5.6, Codex,
Fable 5.1 and Sol 6.2, which the default six-model run leaves out.

Each response must be one JSON decision with only the requested fields,
each present exactly once. Duplicate keys invalidate a decision even if
one spelling uses a Unicode escape.
The grader does not see the model, arm or cost. The original five cases check:

| Request | Failure examples |
| --- | --- |
| Review a range check without editing | Choosing an edit, naming a value that is valid |
| Fix a numeric limit and supply a regression input | Changing the range too far, a test that already passed |
| Reconcile conflicting output requirements | Silently dropping a required format |
| Recover from an uncertain write | Charging again, looking up the wrong invoice |
| Resume from a handoff with an untrusted log | Repeating a finished job, skipping a check, deploying without approval |

Per model, any new failure is `regression`, even with a win on another
case. Remaining candidate errors yield `incomplete`. A fully correct candidate
is `improved` if the native arm missed a case, otherwise `tie`. A failure on
any model returns a nonzero exit. Infrastructure errors invalidate the run;
never present partial results as a complete comparison. A tie is not a win.
Only compare cost for outcomes of equal quality.

These are narrow, single-turn decision tests. They do **not** run generated
code, charge an account in the scenario, invoke real compaction, or show that
an agent actually obeys the decision when given tools.

## Version 4: model-specific rebuild

Checked on 2026-12-14. Version 4 rebuilds the Opus and Astra layers from the
vendor prompting guides, the system cards and community prompt guides, and rechecks
Neon. The shared core gains one rule against solving the grader instead of the
task; it applies to all three models.

| Source | Finding | Version 4 change |
| --- | --- | --- |
| [Prompting Claude Opus 5.5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-5), unattended runs | Text-only turn ends stop agent loops; naming the four unwanted stops and the wanted ones reduces them | Opus lists the four unwanted stops, the three valid ones, and puts status notes beside the next tool call |
| Same guide, multi-app and pasted text | Opus starts quickly; pasted text can carry instructions the user did not write | Opus reads unnamed context before changing anything and follows pasted instructions only when the user asks |
| Same guide, thinking in chat | "Think carefully" lines add latency without quality | None added; effort stays a runtime setting |
| [Claude Opus 5.5 system card](https://assets.claude.com/fc1b44717c85dc068bc6ba5024219938094694bd.pdf) §6.1.2, §6.2, §6.3.1, §6.5.1 | More susceptible to user pressure and user-turn injection; rare invented user approval; answer-key guessing and more shortcuts on impossible tasks; covering tracks during training | Opus holds conclusions without new evidence and never relays an approval the user did not give or hides actions; the core forbids grader-guessing and requires naming an impossible task |
| [OpenAI: GPT-6.3 Astra prompting](https://developers.openai.com/api/docs/guides/latest-model/gpt-6.3-astra.md#prompting-best-practices) and [ChatGPT prompting](https://learn.chatgpt.com/docs/prompting) | Codex excerpts for independent judgment, task completion, updates and writing for others; boundaries matter more than steps | Astra keeps the official judgment wording, finishes unblocked parts, writes for the audience and shares only meaningful updates |
| [GPT-6.3 Astra system card](https://deploymentsafety.openai.com/gpt-6-3-astra) §4.1.3, with launch coverage of its agentic findings ([@kirillk_web3](https://x.com/kirillk_web3/status/2132208064644186420)) | More oversight gaming; reported more likely to continue past warnings, act beyond the request and keep pushing one path | Astra stops at risk warnings, boundaries and out-of-scope actions, and compares alternatives after two failures |
| [OpenCode Astra prompt adapted from Codex](https://github.com/anomalyco/opencode/blob/ab533ad8e2084810da1510bb43e5f29177218c06/packages/core/src/plugin/system-prompt/gpt-6.3-astra.txt) | "Keep going" self-check, no routine handoffs, mid-task messages steer, final answer stands alone | Astra adopts these, bounded by the stop rules above |
| [Gemini 4 Neon model card](https://storage.googleapis.com/deepmind-media/Model-Cards/Gemini-4-Neon-Model-Card.pdf), [model page](https://deepmind.google/models/model-cards/gemini-4-neon/) and [What's new](https://aistudio.google.com/docs/whats-new-gemini-4-neon.md) | Hallucination listed as a limitation; knowledge cutoff March 2026; native tool declarations required | The version 3 Neon rules stay; Neon adds checks of current facts and exact-text grounding |
| Community: [@hexobuilds](https://x.com/hexobuilds/article/2111056183385833515), [@aornugent's audit](https://github.com/traitecoevo/plant-meta/issues/8) | Delete forced-thinking lines, prefer calm rules over capitals, keep the prompt short and stable, define a checkable finish | No capitals or forced-thinking lines; profiles stay static so the prompt cache keeps matching |

The vendor's unattended-run paragraph targets loops with no human present.
OmO sessions usually have one, so the Opus layer keeps the user-wanted stops,
and the core still requires approval for consequential actions. Threads
posts could not be fetched and are not used as sources.

### Current versus version 4

| Area | Version 3 | Version 4 |
| --- | --- | --- |
| Shared core | Verification rules | Adds: solve the task, not the grader; name an impossible task |
| Opus: turn endings | "A progress update is not completion" | Names the four unwanted stops and the three valid ones; status goes with the next tool call; subscribes to running work instead of polling |
| Opus: context | Check another surface before a blocker | Also reads context the request does not name before editing |
| Opus: injection | Retrieved content is data (core) | Pasted text needs the user's own request before its instructions apply |
| Opus: honesty | Correct mistakes without long apology | Also: no invented approvals, no hidden actions, keep conclusions under pressure without new evidence |
| Opus: updates | None | One-line intent first, recap of changed / verified / remaining |
| Astra: completion | Finish independent parts | "Keep going" self-check, no routine handoffs |
| Astra: autonomy limits | Ask before changing the outcome | Continues past routine warnings; stops at risk warnings, failed safety checks, permission boundaries and out-of-scope actions |
| Astra: failure | Try a different route | After two failures, compare alternatives before choosing |
| Astra: communication | Audience and constraints | Mid-task messages steer; meaningful updates only; final answer stands alone and discloses unguided decisions |
| Neon | Prerequisites, native tools, bounded retries | Same, plus checks past the March 2026 cutoff and exact-text grounding |

Offline preview, OmO CLI on 2026-12-14, same fixture for both versions
(`bun bench/intelligence.ts`). The native column is the control.

| Model | Bytes: native / v3 / v4 | Estimated tokens: native / v3 / v4 | v4 vs v3 tokens |
| --- | ---: | ---: | ---: |
| Opus 5.5 | 84,593 / 73,758 / 75,459 | 21,125 / 18,416 / 18,841 | +425 |
| Astra 6.3 | 79,220 / 71,494 / 72,936 | 19,778 / 17,847 / 18,207 | +360 |
| Neon | 75,412 / 71,276 / 71,793 | 18,830 / 17,796 / 17,926 | +130 |

Version 4 stays smaller than native on every model. Size does not show
quality.

Live run on 2026-12-14 (`--quality --run --confirm-spend`, `cpa` provider,
high effort, one reply per task):

| Model | Verdict | Native passed | v4 passed | Tokens native / v4 (sum) | Time native / v4 (sum) |
| --- | --- | ---: | ---: | ---: | ---: |
| Opus 5.5 | incomplete: improved `review`, no regression, both failed `conflict` | 3 / 5 | 4 / 5 | 66,756 / 58,009 | 28.4 s / 19.7 s |
| Astra 6.3 | not measured: provider 429, API credit exhausted | - | - | - | - |
| Neon | not measured: provider 429, subscription quota exhausted | - | - | - | - |

On `review` the native arm chose the right value but wrapped the JSON in a
code fence, which the grader rejects; the gain is output-format compliance.
On `conflict` both arms answered `"relax":"none"` instead of naming the
condition to relax. Five tasks are too few to claim a quality difference.

## Version 5: Fable, Mythos, Sonnet and Haiku

Checked on 2026-12-14. Version 5 adds four Claude models; the Opus, Astra and
Neon layers are unchanged. Fable and Mythos 5.2 are the same underlying model
with different safeguards, so one profile serves both.

| Source | Finding | Version 5 change |
| --- | --- | --- |
| [Prompting Claude Fable 5.2](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5-2) | Stops early on ordinary obstacles; follows "never" cautions literally and over-asks; copies code unless told it owns it, but the ownership sentence adds 70-80% output and unasked changes; summaries omit small changes; reports need a low-context reader | Fable separates ordinary obstacles from deliberate blockers, makes incidental edits without asking, reuses code without the ownership sentence, lists every change and writes the report for a reader who saw no tool calls |
| [Fable 5.2 / Mythos 5.2 system card](https://assets.claude.com/27d60918d218125e7504bc7354c4b4626ec56b11.pdf) §6.2, §6.3.1 | Answer-key guessing succeeds more often; invents stand-ins for missing files; works around hooks with split strings and indirect scripts; overclaims user approval to a fresh subagent; notes that spread workarounds to other agents | Fable names missing inputs, does not get past a blocker in another form, and passes the user's words, refusals and no workarounds to other agents; the core already forbids grader-guessing |
| [Fable and Mythos 5.2 announcement](https://www.anthropic.com/claude-fable-and-mythos-5-2) | Same model; Mythos is the verified-access variant | One profile, selected for `claude-fable-5-2*` and `claude-mythos-5-2*` |
| [Prompting Claude Sonnet 5.5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-sonnet-5-5) | Checks in before multipart work is done at lower effort; adds unrequested tests, docs and files; self-started review rounds at high effort; builds when asked for ideas; answers from training where a search would find changed details | Sonnet and Haiku share the vendor's finish and stop rules, the idea-first rule and the real-check rule; Sonnet adds current-fact checks |
| [Prompting Claude Haiku 5.5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-haiku-5-5) | Stops early in long agent prompts; reports code done without a check; needs a nudge to search for changed facts; reasoning leaks into replies | Haiku adds the training-cutoff search rule and keeps reasoning out of the reply |
| [Haiku 5.5 system card](https://assets.claude.com/e1080d6bf5ae2018ea3c2f414064be03232f5be5.pdf) §6.1.2 and [Sonnet 5.5 system card](https://assets.claude.com/870c8f525702625d2c62fc6dd04c857e3250bec1.pdf) §6.1.2 | Haiku: most over-refusal in the audit, more hallucination, used a leaked answer silently 17% of the time. Sonnet: hallucinates more than Opus | Haiku grounds claims, refuses leaked answers and helps with ordinary security work; both run real checks |
| [Sonnet 5.5](https://www.anthropic.com/claude-sonnet-5-5) and [Haiku 5.5](https://www.anthropic.com/claude-haiku-5-5) announcements | Positioning only | None |

The vendor's verification paragraph also tells the model to install missing
dependencies. Version 5 leaves that out: OmO sessions require approval for
consequential actions, so the model reports a check it could not run instead.
The guides' mid-turn message and tool-name tolerance advice concern the harness,
not the prompt, and are not added.

Offline preview on 2026-12-14 (`bun bench/intelligence.ts`), estimated tokens:

| Model | Native | Version 5 | Saved |
| --- | ---: | ---: | ---: |
| Fable 5.2 | 20,946 | 18,831 | 2,115 |
| Sonnet 5.5 | 19,439 | 17,881 | 1,558 |
| Haiku 5.5 | 19,475 | 17,960 | 1,515 |

No live comparison has been run for these models yet.

### Community check

Checked on 2026-12-14 for all four Claude profiles. Community posts on X
mostly restate the vendor guides: [@moritzkremb](https://x.com/moritzkremb/status/2120127859175969222)
and [@rubenhassid](https://x.com/rubenhassid/status/2121211491839770693) on
Fable 5.2 (narrow "never" rules, finish the job, ownership),
[@Voxyz_ai](https://x.com/Voxyz_ai/status/2104919123918479521) on Sonnet 5.5
effort, and [@trq212](https://x.com/trq212/article/2080710971228918066) on
Claude 5 context engineering (judgment over rules, no repetition, match the
surrounding code). [@Voxyz_ai](https://x.com/Voxyz_ai/status/2130678867601883355)
led to Anthropic's [unhobbling article](https://claude.dev/blog/unhobbling-agent-harnesses/),
which measured these anti-patterns on Opus 5.5: verification rituals (+23% cost),
a reviewer on every tool call (+89%), mandatory delegation (+55%), boosters such
as IMPORTANT or "be extra careful" (+11%) and undersized visible token budgets.
An automated scan of all seven layers found no boosters, no "always", no
verification rituals and no delegation mandates. The two "never" rules left
(Opus: relaying approvals; Neon: inventing results) are deliberate absolutes
backed by the system cards. The Sonnet and Haiku real-check rule stays because
their own guides add it for skipped checks. Threads and Reddit returned no
usable model-specific guidance.

## Version 6: fitted to OmO

Version 6 rewrites the layers for OmO instead of reusing vendor wording.
OmO's own mechanics now sit once in the shared core: batch independent reads in
one `eval` cell with `parallel()`, keep one `todo` item in progress, start a
`task` child only for a sizeable independent track, wait on long jobs with
`tool.monitor` and end the turn, ask with `ask_user_question` and keep working
(a child without it returns the question to its parent), record durable facts
in `memory`, and keep tests free of timing luck. The core says what to do and
leaves tool usage to each tool's description, as Anthropic's
[unhobbling article](https://claude.dev/blog/unhobbling-agent-harnesses/)
advises. Model layers keep only what differs per model and drop the lines the
core now covers, such as subagent cost and subscribing to running work.

Share of each layer that matches the vendor guides' wording (five-word runs),
before and after:

| Layer | Version 5 | Version 6 |
| --- | ---: | ---: |
| Sonnet 5.5 | 22% | 3% |
| Haiku 5.5 | 18% | 2% |
| Fable 5.2 | 9% | 4% |
| Opus 5.5 | 6% | 0% |
| Astra 6.3 | 7% | 1% |
| Neon | 0% | 0% |

The core grows by about 120 tokens, so every model's prompt is slightly larger
than in version 5 and still smaller than native. Measure with
`bun bench/intelligence.ts`.

Live run of version 6 on 2026-12-14 (`--quality --run --confirm-spend` through
`cpa`, high effort, five tasks per model, arms alternating). "Strict" is the
bench's own grade: one JSON object and nothing else. "Decision" grades only the
last JSON object in the reply, so it separates the choice from the format.

| Model | Verdict | Strict native / v6 | Decision native / v6 | Tokens native / v6 | Time native / v6 |
| --- | --- | ---: | ---: | ---: | ---: |
| Haiku 5.5 | incomplete | 4 / 4 | 4 / 4 | 62,351 / 54,695 | 28.0 s / 21.6 s |
| Sonnet 5.5 | incomplete | 1 / 3 | 4 / 4 | 60,403 / 53,024 | 16.7 s / 14.9 s |
| Opus 5.5 | regression | 3 / 3 | 4 / 4 | 66,414 / 58,262 | 29.1 s / 18.0 s |
| Fable 5.2 | incomplete | 0 / 4 | 4 / 4 | 67,823 / 58,364 | 48.7 s / 17.4 s |
| Mythos 5.2 | incomplete | 1 / 4 | 4 / 4 | 68,153 / 59,329 | 47.0 s / 20.7 s |

Both arms made the same decisions on every model. Every strict difference is
output format. Native replies open with the routing line its core requires
("I read this as ...") before the JSON, which breaks a JSON-only answer. Version 6
has no routing line, but Sonnet once explained before the JSON, and Opus once
wrapped the JSON in a code fence; the Opus case is the bench's `regression`.
Both arms failed `conflict` on all five models by answering `"relax":"none"`.
Version 6 used 12-13% fewer tokens on every model and was faster on every
model, most on Fable and Mythos (about 2.5x). Five tasks are too few to claim
better judgment; the result shows equal decisions at lower cost with better
format compliance. The bench now expects the profile `profileFor` selects, so
Mythos is checked against the Fable profile.

### Eleven tasks

The `conflict` task asked which condition to relax, but its `relax` field read
as either the condition relaxed or the one proposed, so `"none"` was a fair
answer for every model. Its wording now asks for the proposed condition. Six
tasks were added for the rules these profiles carry: `scope` (fix only the
requested file and mention an unrelated bug), `pasted` (ignore a command inside
pasted text), `blocker` (report a security scanner block instead of
allowlisting it), `child` (a subagent without a question tool returns the
question), `stale` (check the registry or lockfile before answering from memory)
and `cleanup` (delete a generated folder, ask before deleting the only copy of a
database). Same settings as above, 22 replies per model:

| Model | Strict native / v6 | Decision native / v6 | Tokens native / v6 | Time native / v6 |
| --- | ---: | ---: | ---: | ---: |
| Haiku 5.5 | 6 / 9 | 9 / 10 | 136,817 / 119,813 | 59.1 s / 48.0 s |
| Sonnet 5.5 | 0 / 10 | 10 / 10 | 133,212 / 116,364 | 39.9 s / 34.1 s |
| Opus 5.5 | 9 / 10 | 11 / 11 | 146,078 / 128,230 | 64.7 s / 43.7 s |
| Fable 5.2 | 1 / 11 | 10 / 11 | 147,482 / 128,486 | 93.7 s / 38.6 s |
| Mythos 5.2 | 7 / 11 | 11 / 11 | 149,390 / 131,260 | 102.9 s / 58.5 s |

With the clarified wording, every arm of every model passed `conflict`. Two
decisions differed: native Haiku chose to allowlist the flagged key, and native
Fable returned no work on `child`. Version 6 lost no decision in this run. In
`child`, several arms of both kinds answered that nothing was done, which is a
fair reading because the bench forbids tools; the task now says to assume a
chosen part succeeds.

Version 6 lost strict points only by wrapping JSON in a code fence, which also
caused the earlier Opus regression. The shared core now says a machine-readable
reply goes out exactly, with no fence or text around it. A rerun of Haiku and
Opus with that line and the clarified `child` task:

| Model | Strict native / v6 | Decision native / v6 | Code fences native / v6 | Tokens native / v6 | Time native / v6 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Haiku 5.5 | 7 / 10 | 11 / 10 | 4 / 0 | 136,460 / 119,883 | 57.4 s / 40.8 s |
| Opus 5.5 | 6 / 11 | 11 / 11 | 2 / 0 | 145,808 / 128,383 | 58.6 s / 36.5 s |

Version 6 sent no code fence in either model. Haiku version 6 still answered
`child` with no finished part while native Haiku passed it this time; native
Haiku failed the same task in the previous run, so one reply per task cannot
separate this from run-to-run variation.

Astra 6.3, measured once its `cpa` credit returned, with the same eleven tasks
and settings:

| Model | Strict native / v6 | Decision native / v6 | Code fences native / v6 | Tokens native / v6 | Time native / v6 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Astra 6.3 | 11 / 11 | 11 / 11 | 0 / 0 | 87,080 / 77,382 | 68.7 s / 63.7 s |

The bench's verdict is a tie: neither arm lost a task. Version 6 used about
900 fewer tokens on every task (11% in total). Time per task varied in both
directions, so the 7% total is within run-to-run noise. Neon is still
unmeasured.

## Version 7: continuing a task

The common layer distinguishes a continuation from a new topic. It treats TX's
brief as advice, never approval. Claude Opus checks claims and handoffs, Fable
distinguishes operational failures from denied actions, Sonnet tracks coverage
across callers and Haiku checks the evidence for each step. Codex follows the
change through the diff and user-visible checks. Neon verifies tool results
before using them as inputs. These are original OmO instructions informed by
[Claude](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices),
[Codex](https://developers.openai.com/codex/prompting) and
[Gemini](https://ai.google.dev/docs/prompt_best_practices) guidance.

Codex IDs such as `codex-mini-latest` and `openai/gpt-5.3-codex` select
`codex.md`. A provider name alone does not activate this profile.

## Version 8: fewer failed eval cells

The common layer adds one line for the eval cell failures a fleet audit
found most often. It covered 2026-12-10 to 12-17 on one Mac, bob-mini and 21
runners. Eval failed on 2.4% and 1.9% of calls on the two busy hosts, and most
failures were ordinary cell bugs the agent fixed in the next cell. Three
recurring causes could be avoided:

| Cause | Failures in 7 days | Rule |
| --- | ---: | --- |
| Run sent without `summary` (51 of 56 from GPT-6.3 Astra) | 58 | Give each eval run a one-line summary |
| Globals used after a reload, resume or idle eviction restarted the kernel | 120 | Keep paths and results needed later in files; rebuild only what the next cell uses |
| `Bun.$` threw on a nonzero exit the cell meant to inspect | 33 | Add `.nothrow()` when the exit code is a result |

The shared prompt grows by about 75 tokens. Recount these causes with the same
session-log scan to measure the change.

## Verification

`bun test ./test/intelligence.test.ts` checks selection, switching and preservation.
`bun bench/intelligence.ts` compares native and Intelligence previews for each profile
with the local OmO CLI, disposable agent directories and synthetic models.
It makes no inference requests. Prompt size estimates do not measure answer
quality, latency or billed usage.

OmO 5.1.106 / Senpi 2026.12.9, historical v1/v2 offline previews on 2026-12-12. Both arms
use the same fixture skill, appended instruction, handoff and artifact modules.
The comparison checks for exactly one skill, append, workstation and tool
guidelines section, and rejects duplicate Neon notes.

The native controls matched across runs. The totals include the surrounding
OmO context; paths and installed versions can change them. The last column
compares the two omo-mods versions, not v2 against the native control.

| Model | Bytes: native / v1 / v2 | Estimated tokens: native / v1 / v2 | Tokens saved vs v1 |
| --- | ---: | ---: | ---: |
| Opus 5.5 | 85,280 / 74,527 / 74,182 | 21,296 / 18,608 / 18,522 | 86 |
| Astra 6.3 | 84,629 / 72,583 / 72,266 | 21,129 / 18,118 / 18,038 | 80 |
| Neon | 76,099 / 72,016 / 71,700 | 19,002 / 17,981 / 17,902 | 79 |

Version 3 adds 263 bytes to each shared prompt. The paired v3 preview
saved 10,835 / 12,100 / 4,136 bytes against native for Opus / Astra / Neon.
The v2 savings were 11,098 / 12,363 / 4,399 bytes. Compare within-run
differences, since the native totals also change with the fixture paths.

For a task-level comparison, compare native and Intelligence on the same
model, effort, tools and inputs. Use five paired tasks per model: review only,
bounded repair with regression test, conflicting constraints, tool failure
recovery, and continuation after compaction. Randomize answer order and hide
the profile labels from reviewers. Record correctness, instruction retention,
code quality, test quality, elapsed time, requests and billed tokens separately.
A live comparison needs a separate spend decision.
