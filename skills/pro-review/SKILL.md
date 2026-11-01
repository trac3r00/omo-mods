---
name: pro-review
description: "Explicit GPT-6 Pro second-opinion code review through our Pro-checked ChatGPT transport: machine-checked report, local verification. Use only as /pro-review or $pro-review. Not for routine self-review, lint, or tests."
version: 2.0.0
license: MIT
metadata:
  agentskills:
    tags: [review, code-review, chatgpt-pro, second-opinion, verification]
disable-model-invocation: true
---

# OmO Pro Review

Use this workflow when explicitly invoked as `/pro-review`, `$pro-review`, or
`/skill:pro-review`. It obtains an independent GPT-6 Pro review,
machine-checks the returned report, and
verifies every claim locally before reporting. It adds no model, provider, or
auth configuration, and it is not a substitute for tests.

The `/pro-review` prompt alias tells the host agent to read this file; native
`$pro-review` and `/skill:pro-review` invocations expand the skill directly.

## 1. Scope the question

State the review question in one sentence. Use the user's target and its absolute
paths or globs. Without a target, review the current working changes plus their
callers and tests. If neither exists, ask what should be reviewed. Never hand a
reviewer the home directory, an entire workspace, or unrelated personal data as
a guessed target.

Inspect the implementation yourself first so you can brief the reviewer
accurately and judge its answers later. Scope to the complete relevant set:
full function bodies, callers, types, tests, and configuration. A diff alone is
rarely enough. For a contained feature name its whole module; for larger work
trace dependencies and boundaries instead of widening to the whole repository.

Standing invariant: the reviewer has no session, code, or project context of
its own, and no access to the user's machine, repository, git history or GitHub.
Everything it judges must ride in the message. For any code or project second
opinion, plan a scope: every pass then uploads a zip of the scoped files (paths
kept, so Pro's Python sandbox can unzip, search and run it) and also pastes them
in full when they fit. Every prompt ends with an exact statement of what was sent
and that nothing else is visible. If the scope lacks something the review needs,
widen `--target` (a whole project directory is fine) instead of letting the
reviewer assume. Add `--attach FILE` for anything else the reviewer must
see (screenshots, PDFs, Office files, CSVs, audio): each is checked, uploaded and
hash-verified, and any file Pro creates comes back in `<report>.files/`. Use
`--prompt-only` only for questions that need no code, and then put all context
in the brief (plus `--attach`), since Pro is told exactly what is attached. When a
gap cannot be closed, present the open judgments as questions. Never phrase a
brief or a finding as if the reviewer already knows the user's code or project.

ChatGPT tools: the brief directs Pro to its Python sandbox on the zip (tree,
search, tests, reproductions) and forbids web search and plugins or connectors
(GitHub, drives) for this code. ChatGPT Skills are a Business, Enterprise and Edu
feature and are not used.

## 2. Plan the handoff

`PRO_REVIEW_DIR` below is this skill's own directory (for example
`~/.agents/skills/pro-review`, or wherever your client installed it). The scripts
need Node.js 24 or newer and nothing else.

Let the handoff engine do the mechanical scoping, sizing, hazard exclusion, and
pass splitting, then read its summary before sending anything:

```sh
node "$PRO_REVIEW_DIR"/scripts/handoff.mjs plan \
  --repo "$PWD" --changes \
  --question "<the one-sentence question>" \
  --out "$PWD/.pro-review/<slug>"     # the default engine is ChatGPT Pro
```

It writes `manifest.json` plus one `brief-pass<N>.md` per pass and prints a
scoped summary: files with roles and token estimates, every exclusion with its
reason, the git digest (including deleted paths), the report path, and one nonce
marker per pass. The path policy is a bounded filter on path shape (secrets,
tokens, cookies, sessions, logs, generated and excluded directories, earlier
handoffs); it does not detect credentials pasted inside ordinary source files.
The output directory must be new or empty; `--force` replaces only an earlier
handoff's own manifest and briefs, and refuses once that handoff has a report. Check that the
scope matches your intent, that nothing essential was excluded, and that the
passes fit the reviewer's context. Use `--budget <tokens>` to force a split of a
scope that is too large for one pass.

For explicit paths instead of the change set, replace `--changes` with repeated
`--target <path|glob>`; the engine still applies the hazard rules.

## 3. Send it to ChatGPT Pro

The **Pro engine** reaches the web-only GPT-6 Pro tier through our own
ChatGPT transport (`scripts/chatgpt-transport.mjs`, no dependencies). Read
[The Pro engine](references/pro-engine.md) before the first live run.

**Check Pro first.** Before a live run, confirm the model and effort:

```sh
node "$PRO_REVIEW_DIR"/scripts/chatgpt-transport.mjs check   # exit 0 = GPT-6 Pro, 3 = not Pro, 5 = signed out
```

The run itself enforces Pro twice: the picker must read exact GPT-6 Pro right
before send (it switches to the Pro row once if needed, otherwise nothing is
sent), and ChatGPT's own record of the answer must name GPT-6 Pro (or GPT-6 at
Pro effort) before the reply is published. A non-Pro answer is never reported
as a Pro review, and no other model or engine is ever substituted.

**Sign-in.** On exit 5, run `chatgpt-transport.mjs login`, tell the user a
plain ChatGPT window opened for them to sign in and quit (Cmd+Q), then rerun.
The review runs in its own dedicated Chrome profile and never touches the
user's everyday browser or its cookies. Never kill or close a Chrome on that
profile: a person may be signing in there, so ask them to quit it.

```sh
node "$PRO_REVIEW_DIR"/scripts/pro-engine.mjs run \
  --manifest "<manifest dir>/manifest.json"        # add --pass N for later passes
```

The run never takes your screen: Chrome runs headless on the dedicated profile
(no window, no Dock icon), so nothing comes to the front and Spaces never switch.
Only `--keep-browser` and `login` show a window, because a person acts there.

Run that through the background command monitor with a deadline covering the
20-minute response allowance; a Pro answer usually takes 10-15 minutes.

Planning rejects explicit non-Pro engines, clients, and models instead of
substituting a reviewer. The generated brief carries the question, scope roles,
digest, exclusions, constraints, report path, and nonce. Before sending, check
the brief's constraints state the standing invariant above, and tell the
reviewer to use ChatGPT's own features (images, canvases) when they clarify a
finding.

An explicit review invocation authorizes sending the scoped brief to the chosen
engine. Installing the skill, or merely reading this file, does not request a
live review. Stay inside the user's existing credentials: never add API keys, copy
another client's auth, or switch a client's account.

### Optional: the workspace bridge

Only when the user asks for it, the reviewer can instead read the planned scope on
demand through `scripts/bridge.mjs`: a loopback MCP server for this handoff only,
reached from a ChatGPT conversation over OpenAI's Secure MCP Tunnel. Reading is
read-only; the reviewer files the report with `submit_report` (contract-checked)
and may store fixes with `propose_patch` as diffs that are never applied. It needs
the user's one-time tunnel and plugin setup, and its model choice is not attested:
label such a review "ChatGPT via bridge, model not attested". Read
[The workspace bridge](references/bridge.md) before using it.

## 4. Harvest the artifact, never the echo

Wait for the report file the brief named - watch that path. A marker echoed back from your
own prompt is not an answer, and a fixed sleep is not a wait. Then run:

```sh
node "$PRO_REVIEW_DIR"/scripts/handoff.mjs verify \
  --report "<report path>" --manifest "<manifest path>" --format terminal
```

Exit 0 renders the summary (verdict, severity counts, findings with locations,
checks, limits); exit 2 names exactly what the report is missing.

`verify` checks that a cooperating reviewer's report is complete and well-formed
under a deliberately strict grammar (exact headings, one findings table, no raw
HTML, fences only at column 0) and fails closed on anything outside it. It is
not a defense against a reviewer that hides its own findings - such a reviewer
could simply omit them - so always read the report artifact itself (step 5). Reject the
report and ask for a corrected one instead of summarising an incomplete answer.
If the Pro engine's CLI is interrupted after the send, ChatGPT keeps
generating: run `pro-engine.mjs recover --session <id> --manifest <manifest>`
(the id is printed as `session <id>` when the run starts) to read the answer
and publish it under the same Pro proofs; it exits 4 while the answer is still
pending. Never submit the same brief a second time.
If a run stalls, sits on an approval dialog, or loses its transport, recover
the same session rather than submitting a duplicate. Ask the user only
for what a human must do: a login, an account choice, an approval prompt, or a
decision to abandon the run.

## 5. Verify and report

Read the report artifact. Reproduce each proposed finding in the current code
and run focused checks where needed. Separate confirmed defects, plausible
risks, and unsupported claims; agreement between reviewers is not proof.

Return findings first, ordered by severity, with `path:line`, the failing
condition, impact, and a minimal correction. State when there are no confirmed
findings. Include unresolved questions, the reviewed scope, the checks actually
run, the reviewer and engine used, the pane or output path, and the model
identity the client itself reported. The filled report template lives at
[Report template](references/report-template.md); `verify --format json` emits
the machine-readable form for scripted consumers.

Review-only requests end with the assessment; do not implement, commit, publish,
or contact people unless the user separately asks for that work. For an existing
authorized fix task, use verified findings within that task's scope.

See [Design and evidence](references/sources.md) for what was verified on this
machine and the difference between a client's self-reported model and independent
attestation.
