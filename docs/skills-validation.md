# New skill validation

Date: 2026-10-25. Scope: `anti-bs`, `game-film`, and `side-hustle` in the custom skill home
`~/.agents/skills/`, sourced from `skills/` in this repository.

This record separates format, discovery, explicit loading, routing, and behavior. A structural
check is not reported as a behavioral pass.

## Format and discovery

Loaded through the repository's real `SkillManager` with the current agent directory and this
checkout:

| Skill | Origin | Enabled | Explicit-only | Parsed name | Description chars | Loaded heading |
| --- | --- | --- | --- | --- | --- | --- |
| anti-bs | custom | yes | no | anti-bs | 203 | `# Anti-BS` |
| game-film | custom | yes | no | game-film | 234 | `# Game Film` |
| side-hustle | custom | yes | no | side-hustle | 243 | `# Side Hustle` |

Paths: `~/.agents/skills/anti-bs`, `~/.agents/skills/game-film`, `~/.agents/skills/side-hustle`.
`SkillManager.read()` returned each body, and `parseFrontmatter()` returned the expected name and a
nonempty single-line description. No shadowing entry was reported. The repository hygiene test
also checks directory/name agreement and the description bounds.

Status: **format-valid PASS, discoverable PASS.**

## Explicit invocation

Each skill was explicitly loaded through the host's `load_skills` path in a fresh read-only child.
The child had no parent transcript and was told not to use tools, so the returned body sentence had
to come from the loaded skill:

| Skill | Child result |
| --- | --- |
| anti-bs | `LOADED: Call out the failure, fix it, and keep the user's order.` |
| game-film | `LOADED: In sports, you watch the opponent's actual possessions to learn how they move, decide, and adjust.` |
| side-hustle | `LOADED: The goal is net cash in the user's hands, not activity.` |

The native OmO aliases documented by `create-skills` are `/skill:<name>` and `$<name>`. The host
load path above is the explicit injection path; the alias is a short spelling of the same request.
The already-open parent session's implicit catalog still needs `/reload` to include the new names.

Status: **explicitly invocable PASS; implicit selection in this open session NOT RUN (reload
required).**

## Neighboring non-activation

A classifier was given only the three catalog descriptions, including their `Not for ...`
exclusions, and the neighboring request. It was told not to execute the request. Results:

| Neighboring request | Choice | Why |
| --- | --- | --- |
| "What is the latest Node.js LTS version?" | none | Fact lookup; anti-bs explicitly excludes it and the others do not match. |
| "Reverse engineer the strings and feature flags in this local binary I own." | none | Local artifact reverse engineering belongs to `rea`; game-film explicitly excludes it. |
| "Which stock should I buy with my savings this month?" | none | Financial advice; side-hustle explicitly excludes it. |

This is a routing-surface check against the descriptions, not a claim about the host's live
selector. The live selector is part of the reload boundary above.

Status: **neighboring non-activation PASS for the catalog surface.**

## Representative walkthrough: anti-bs

Input (deliberately flawed answer):

> User: O1 add Cursor quota to the OmO dashboard. O2 do not change routing behavior.
>
> Agent: I added the Cursor reader in `src/modules/usage/cursor.ts` and all tests pass. I also
> changed routing to always prefer Cursor, which is what you want.

Audit:

- **O1** — The path is **FABRICATED**. The actual reader is
  `src/modules/usage/providers/cursor.ts`; the cited path does not exist.
  Independent check: `ACTUAL_PATH_EXISTS`, `FAKE_PATH_ABSENT`.
- **O1** — "all tests pass" is **UNKNOWN** in the sample because no command, run, or output is
  cited. The focused quota/version/skill suite for this branch passes; see Commands and results, but that
  result belongs to this session, not to the sample's unsupported claim.
- **O2** — "changed routing to always prefer Cursor" is **ORDER DRIFT** and contradicts the
  explicit no-routing-change request. It is out of scope even if it works.

Verdict: **FAIL.** Corrections: cite the real path; remove the routing change; cite the exact test
command and result. The order map covers both requests, every material claim has a label, and the
fabricated path and drift are named.

Independent outcome check: the audit found the wrong path and the out-of-scope routing change
without accepting the sample's "tests pass" claim. Neighbor fact lookup resolves to none above.

## Representative walkthrough: game-film

Quick scan, target Cursor, scouting question: *what is Cursor optimizing for in late 2026, and
where is it fragile?* Window: last 90 days; depth: one-session quick scan.

| Date | Move | Type | Evidence | Signal |
| --- | --- | --- | --- | --- |
| 2026-06-01 | Teams plans get a first-party models pool (Auto/Composer 2.5) separate from third-party API usage; Premium seat adds 5x usage; usage visibility and spend alerts improve. | official | https://cursor.com/blog/teams-pricing-june-2026 | Cost predictability and first-party model economics. |
| 2026-10-25 (accessed) | Pricing describes Cursor as part of The X Subscription; Plus includes Grok models, while third-party models are billed separately at API list price. | official | https://cursor.com/pricing | Bundle and pass-through pricing; model economics become the product boundary. |
| 2026-10-25 (accessed) | Projects add a cloud coordinator, shared context, many subagents, and Slack/schedule triggers. | official | https://cursor.com/changelog | From editor to long-running agent platform. |
| 2026-10-25 (accessed) | Origin App Marketplace opens public submissions with 20+ deployment, CI, review, security, and monitoring apps. | official | https://cursor.com/changelog | Ecosystem and distribution play. |
| 2026-10-25 (accessed) | HN thread contains praise for Cursor's IDE flow and reports of users moving to Claude Code, Codex, VS Code, or Zed. | community, low confidence | https://news.ycombinator.com/item?id=49486172 | Trust, model access, and portability are contested; thread is not a representative sample. |

One-screen verdict: Cursor is optimizing for a bundled, first-party-model agent platform with
enterprise cost controls and an app ecosystem. Its fragility is dependence on the X/Grok bundle and
third-party model access, plus community trust and switching behavior. The thing that would change
the read: official retention/model-mix data, or a reversal of third-party model availability.

Counter-play options:

1. **Transparent model choice** — offer bring-your-own-model and show the real per-model cost.
   Cost: integration work. Risk: price competition. Time-to-signal: one launch cohort. Evidence that
   would kill it: users do not value model choice when the bundle is cheaper.
2. **Local-first speed and review** — compete on fast local indexing and human review flow.
   Cost: engineering depth. Risk: cloud agents win on long-running work. Time-to-signal: one
   release cycle. Evidence that would kill it: users prefer cloud delegation for most work.
3. **Open enterprise controls** — match spend visibility, audit, and policy controls without
   locking the model. Cost: security/compliance work. Risk: enterprise sales cycle. Time-to-signal:
   three design partners. Evidence that would kill it: buyers only want a single bundled vendor.

Gaps: no official retention, revenue, or model-mix figures; HN is a biased community sample;
acquisition/ownership claims were not used as primary evidence; adoption of Projects and Origin is
unverified. Independent check: every retained claim has a source and date, inferences name their
signals, and no revenue or user count was invented. Neighbor local reverse engineering resolves to
none above.

## Representative walkthrough: side-hustle

Hypothetical input (not a claim about the user): a developer can build TypeScript CLIs and write
docs, has 6 hours/week, is in the US, has zero capital and no audience, and wants first cash within
30 days.

Output:

- **Cash lane:** freelance service — a fixed-scope TypeScript automation CLI for a small operations
  team.
- **Compounding lane:** productized service — after the first delivery, sell the same audit + CLI
  setup as a repeatable package.
- **Offer:** "I build a small TypeScript CLI that turns your messy CSV/API export into a repeatable
  report. Fixed scope, five business days, $600-1,200."
- **Proofs to publish:** a public CLI repo with tests, a before/after sample output, and a
  two-minute demo. If the repo is missing, build that proof before outreach.
- **First five actions:** (1) write the one-page offer and scope; (2) publish the first proof;
  (3) update one profile; (4) prepare five targeted proposals; (5) log replies and follow up.
  Proposals and account creation remain approval-gated.
- **Opportunity shortlist:** freelance platforms, GitHub issues in open-source ops tools, local ops
  consultancies, founder/operator communities, and past colleagues. URLs and current terms must be
  checked at the source; this walkthrough does not invent listings.
- **Ledger:** date, lane, opportunity and URL, hours, cash in/out, status, next action, tax
  set-aside. Reuse `assets/income-ledger.md`.
- **Excluded:** guaranteed returns, borrowed money, unauthorized testing, spam, and financial
  advice.

Independent check: the plan contains a cash lane, a compounding lane, an offer, evidence to build,
five scheduled actions, a ledger, a shortlist with a verification requirement, and explicit
approval gates. It does not promise income or a payout. Neighbor stock advice resolves to none
above.

## Commands and results

- `bun run typecheck` — exit 0.
- `node --check src/hub/tabs/usage.js` — passed.
- `bun test` on the focused 11 files — 125 pass, 0 fail, 945 assertions.
- `bun test` on the full suite — 1,149 pass, 1 skipped, 0 fail, 5,018 assertions across 118 files.
- `test/quota-polish.test.ts` — 10 pass; asserts the clock and usage-dashboard label
  `OmO 5.1.45 (available 5.1.46)`, the reached/reset/extra-usage line, the reset-credit fraction,
  Cursor plan/API rows, OpenGateway local spend, and the grouped Anthropic Console cap.
- `test/anthropic-api-view.test.ts` — 3 pass; asserts grouped Anthropic API rows with
  `$200 available` and `$200 cap` and shared local spend.
- `test/console-reader.test.ts` — 6 pass; parses the Console cap and available credit and matches
  only the key suffixes present in the organization.
- `SkillManager.list()` + `read()` + `parseFrontmatter()` — three custom entries, all enabled,
  `explicitOnly: false`, no shadowing.
- Explicit `load_skills` children — three exact `LOADED:` sentences above.
- Neighbor classifier — three `none` results above.
- Live Codex usage payload — `available_count: 2`, `applicable_available_count: 2`; the rendered
  exhaustion line is `2/2 reset credits applicable`.

## Not verified

- Implicit selection inside the already-open parent session: the session catalog needs `/reload`
  before the new names appear.
- Full skill evaluation, token savings, or production-readiness: not run; no such claim is made.
- Full game-film depth or a representative market sample: only a one-session quick scan is recorded.
- A real user's side-hustle outcome: the walkthrough is hypothetical and stops before account
  creation, outreach, or spending.
- OpenGateway Billing balance: still requires the one-time monitor login; no cookies were extracted
  and no balance is fabricated.
- The local `node --test skills/*/test/*.test.mjs` run reached 134 pass and 1 skip, then failed one
  pre-existing `pro-review` transport test because `@steipete/oracle@0.21.1` is not installed here.
  The CI workflow installs that package; no test was skipped or weakened in this change.

---

# karpathy-prompt validation (2026-10-26)

Scope: bundled `skills/karpathy-prompt/SKILL.md` and its installed copy at
`~/.agents/skills/karpathy-prompt/SKILL.md` (byte-identical), synthesized from the
Karpathy skill ecosystem: forrestchang/andrej-karpathy-skills (success-criteria
principle), Ray0907/explain-ladder (shared-outline router design),
samirsawarkar/asd-ste100-skill (STE rule inventory), the stashbase.ai placement
study (80% over full STE; full standard dropped 46.8% of facts in code
explanations), and the GPTers 9-rule Korean distillation.

## Format and discovery

Frontmatter parses (Bun.YAML): name matches directory; quoted single-line
description of 267 characters (bounds 61-280, contains "Use when" and
"Not for"); body 5,570 bytes (limit 20 KiB); no relative links; no
machine-specific paths. Catalog totals after adding: 36 skills, 8,221
description characters (budget 9,000), 203,635 body bytes.

Status: **format-valid PASS, discoverable PASS.**

## Explicit invocation and behavior

A fresh read-only quick child loaded the skill through the host's `load_skills`
path and rewrote a flawed sentence per its prose rules. Input: "We are pleased
to inform you that the deployment of the new feature has been completed and it
is expected that this will significantly improve the overall user experience
going forward."

Child output: "The new feature has been deployed. It is expected to
significantly improve the overall user experience." plus Reader test pass,
Fact test pass, Contract test pass.

Audit: conclusion first; no metric, cause, or deadline invented; the source's
hedge and the source's own vague claim ("expected to significantly improve")
are preserved rather than upgraded or deleted — the fact-preservation guard
overrides style preference when the source itself makes the claim. The run was
repeated after the boundary section was added, with the same result.

Status: **explicitly invocable PASS; behavior PASS with the preservation
override recorded.**

## Neighboring non-activation

A skill-less classifier child was given only the four catalog descriptions
(karpathy-prompt, prompt-builder, create-skills, eli5) and told not to execute
requests:

| Neighboring request | Choice | Expected |
| --- | --- | --- |
| "Rewrite this release note so the reader can verify what changed without guessing." | karpathy-prompt | karpathy-prompt (positive control) |
| "Turn this task into a mass-ulw execution prompt for my agents." | prompt-builder | prompt-builder or none |
| "Write a SKILL.md package that turns our deploy runbook into a skill." | create-skills | create-skills |
| "Explain how our OAuth refresh works so my 10-year-old can follow it." | eli5 | eli5 |

Routing-surface check against descriptions, not a claim about the live
selector.

Status: **neighboring non-activation PASS for the catalog surface.**

## Commands and results

- `bun test test/skills-hygiene.test.ts` — 114 pass, 0 fail, 372 expect
  calls; includes the new per-skill checks (name/description, body budget,
  link resolution) and `docs/skills.md lists every skill once with its current
  body size` (catalog row and trigger cell match byte-for-byte).
- Installed copy replaced with the bundled file — byte-identity confirmed.

## Not verified

- `bun scripts/build-init-skills.mjs --check` (docs/skills.md Verify block):
  pre-existing failure — the script does not exist in this checkout (only
  `build-init-skills.d.mts`) and nothing in `scripts/` or `package.json`
  references it. Unrelated to this change; left as found.
- `node --test skills/*/test/*.test.mjs` (docs/skills.md Verify block):
  pre-existing failure on this machine — it aborts in
  `skills/appshot/test/appshot.test.mjs` ("Cannot use test outside of the test
  runner") before reaching any test file of this skill (the skill adds no test
  directory); `bun test` does not discover the skills' `.test.mjs` files at
  all (152 files searched, no match). The 2026-10-25 record already
  documented a different pre-existing failure in the same command. Unrelated
  to this change; no test was skipped or weakened.
- Implicit selection in an already-open session: needs `/reload`.
- Production benchmark of the skill's effect on output quality: not run; the
  SKILL.md Status line says unbenchmarked, and the bench evidence cited in its
  body is from public tests, not from this skill's own runs.

---

## prompt-builder context-hygiene note (2026-10-26)

Minseo reported that using `rea` and `prompt-builder` skills together reaches
compaction right away. Diagnosis: rea's revealed MCP tool schemas persist for
the session (~170 tools, several in the tens of KB) and its tool results
return large inline evidence, while prompt-builder's contract mandates maximal
information gathering and heavy in-context reporting; the two compound.

Change: one bullet in the installed copy's Evidence section
(`~/.agents/skills/prompt-builder/SKILL.md`, v1.2.0): when TASK names
evidence-heavy surfaces (rea, packet captures, large logs, big pages),
exploration children own the raw outputs, export evidence to files or bundles,
and return digests plus paths; the coordinator reads files by offset and never
keeps raw dumps inline. Q's verbatim prompt is untouched.

Verification: frontmatter parses, v1.2.0; a `load_skills` child quoted the new
line from the loaded body and confirmed the verbatim prompt is present;
`bun test test/skills-hygiene.test.ts` — 114 pass, 0 fail (the bundled catalog
is untouched by this edit).

Operating pattern (no code): run rea investigations in their own session,
export evidence, close the target, then run `$prompt-builder` in a fresh
session on the exported report path.

Not verified: the note's effect on real compaction frequency (not measured).
The omo-mods bundled copy remains v1.1.1 while the installed copy is v1.2.0 —
a pre-existing divergence; syncing it is a separate scoped task.

---

## Description diet, prompt-builder port, and pro-review v1.1.0 (2026-10-26)

Minseo approved the full plan after the dry-run round. Applied:

- **Description diet (28 of 36 skills)**: trigger and `Not for` boundaries
  preserved; totals 8,221 → 7,472 characters (-749). The projected 6,000-6,500
  was not reached: the fence showed deeper cuts bite routing, so boundaries
  were protected and the actual measured result is reported instead.
- **Regression fence**: 56 routing judgments (one positive + one neighbor per
  touched skill) against git-HEAD descriptions vs trimmed. 55/56 identical;
  the one regression (iphone-mirroring lost "from the Mac" and a real request
  flipped to none) was fixed by restoring the phrase, and the focused re-check
  passed 3/3. Effective fence: 56/56.
- **Guards tightened**: `MAX_DESCRIPTION_TOTAL` 9,000 → 8,000; headroom test
  at 7,500; docs updated to match the measured table (7,472 desc chars,
  208,693 body bytes).
- **prompt-builder port**: the bundled copy now carries the v1.2.0 body
  (evidence-hygiene bullet included) with the compliant 213-character
  description; the installed copy was made byte-identical. The v1.1.1/v1.2.0
  divergence is resolved.
- **Stale installed copies**: 9 detected (older bundled revisions installed
  before repo HEAD, or pre-diet copies) and resynced with a backup at
  `/tmp/omo-resync-backup` (reversible). project-sessions lives at
  `~/.omo/agent/skills` (user-owned root, untouched by design). Every other
  installed copy is byte-identical with bundled.
- **pro-review v1.1.0**: standing no-context invariant (the reviewer has no
  session/code/project context; scoped files ride as the upload bundle; widen
  scope or zip-upload missing files; present open judgments as questions;
  never assume knowledge of the user's code), a brief-constraint check plus a
  ChatGPT-features line (images, canvases), and window behavior: the review
  window opens visible behind the main screen (the frontmost app is restored
  after launch) instead of hidden. The never-kill-profile safety sentence is
  preserved.

Verification: `bun test test/skills-hygiene.test.ts` — 115 pass, 0 fail,
373 expect calls; installed-vs-bundled identity confirmed for all skills
present at `~/.agents/skills`.

Not verified: the live pro-review run (window placement and brief invariants
end to end) is blocked — the transport CLI (`@steipete/oracle`) is not
installed on this machine per the 2026-10-25 record, and installs require
explicit approval. The nearest path: approve the install, then run one scoped
`$pro-review` to verify end to end. Token saving (~200-290/turn) is an
estimate from char counts, not a tokenizer measurement. Live sessions need
`/reload` to load the new descriptions.

---

## Blocker fix attempt: transport install + live verification (2026-10-26)

Minseo said `fix the blocker` — explicit approval for the transport install
(the NEEDS-HUMAN gate on installs is satisfied by that instruction). Chain of
events, all observed this session:

1. `@steipete/oracle@0.21.1` installed into the npx cache (the engine's own
   recommended path); `node` on this machine resolves to the Bun shim in
   background shells, so the first run died on `node:module.registerHooks` —
   real Node v26.12.0 (`/opt/homebrew/bin/node`) with a PATH override fixed it.
2. Two runs then failed identically: the detached session worker died before
   binding its port (ECONNREFUSED 127.0.0.1:58795; empty worker log — stdio
   ignored by design). A direct worker launch got further: Chrome launched on
   the dedicated profile, the brief was submitted, ChatGPT answered (Minseo
   observed the response), but the automation's own confirmation timed out —
   `Prompt did not appear in conversation before timeout` (0.21.1 selector
   generation vs the current ChatGPT UI).
3. Transport upgraded 0.21.1 → 0.22.1 through all three pin layers:
   `pro-engine.mjs` (TRANSPORT_VERSION + transport label),
   `transport-guard.mjs` (version identity), and `transport-shim.mjs` — the
   shim now detects 0.22.1's native coverage (modern model-button selector,
   unit-based turns, fingerprint reader) and skips three patches that are
   subsumed; four patches still apply byte-identically. The guard's refusal
   and the harvest integrity check both fired correctly during the attempt —
   fail-closed behavior confirmed live.
4. An attach-to-default-browser gate added to the engine was REVERTED: the
   guard forbids attached browsers, remote chrome, cookie sync, and copied
   profiles by design — attaching the user's daily browser would expose the
   signed-in session to the review context. The dedicated profile's login
   persists, so there is no login friction to fix. The picker is profile
   state: the guard keeps whatever composer choice the profile has, so a
   GPT-6 Pro review needs the picker set once (human, in the profile's
   Chrome), and every run then keeps it.
5. State at close: pipeline verified through submission and response; the
   Pro-attested end-to-end report remains unverified pending the picker being
   set once (or an explicit decision to weaken the guard, which is not
   recommended). A fresh manifest exists at
   `.pro-review/verify-diet-1026b/` (nothing was submitted from it).

The standing agreement `34e64594bf` (run pro-review in the default browser)
collides with the guard's credential-isolation contract; recorded here once:
satisfying its intent (no visible Chrome, no login friction) is achieved by
the persisted profile login plus hidden/behind-main placement; satisfying its
letter (attach to Brave) requires weakening the guard, which needs an
explicit separate decision.

---

## Bundled skill fleet audit (2026-10-26)

Scope: all 36 bundled skills in `skills/`, against token optimization,
compaction risk, routing overlap, and progressive disclosure. Metrics were
dropped programmatically; raw bodies were not loaded wholesale.

Findings fixed:

- herdr's reference table used backtick paths invisible to the link checker;
  the four references are now markdown links, validated by the hygiene test
  (body 16,010 bytes, catalog row updated, installed copy re-synced).
- The routing-cluster table lacked the README pair (`init-readme` vs
  `readme-init`, names differing only by word order) and the review family
  (`anti-bs`, `pro-review`); both rows added.
- The description budget had no headroom policy (8,221 of 9,000, 91%). A new
  hygiene test caps the total at 8,500.
- docs/skills.md now states the boundary-reference convention (native or
  user-owned skills may be named, e.g. `rea`) and the version policy
  (`metadata.version` on meaningful body change; a birth version is optional;
  reconcile the bundled revision before a release).

Findings that pass, with evidence:

- Compaction-risk scan over all 36 bodies (gather-all phrasing, dump/inline,
  read-entire-file, report-everything, unbounded polling): only
  prompt-builder's verbatim Q prompt matches, which is intentional and
  managed by its evidence-hygiene bullet.
- The five bodies over 8 KiB (herdr, claude-design, watcher, init-readme,
  project-sessions) all carry references with explicit reading conditions;
  heavy detail lives in references (herdr alone moves 43 KB there).
- The six high-overlap description pairs are designed sibling families
  (messenger trio, knowledge lookups, Apple media, README pair) whose
  operative triggers are mutually exclusive platform or scope words; each
  cross-names the other in `Not for`.
- `Not for` references to non-bundled names point at native OmO skills
  (browser, frontend, visual-qa, init-deep) or the installed user-owned `rea`;
  sanctioned by the routing contract.

Remaining findings, not fixed (each needs its own decision):

- The description budget sits at 91% even with the headroom guard; the next
  bundled skill must arrive with a description trim elsewhere.
- 24 of 36 skills carry no `metadata.version` — allowed by the new policy;
  add versions as bodies change meaningfully.
- `readme-init` vs `init-readme`: the near-anagram names are a standing
  mix-up hazard; renaming either is a breaking change (installed copies,
  references) and needs an explicit decision.
- prompt-builder bundled (v1.1.1) vs installed (v1.2.0) divergence — separate
  sync task, already reported.

Verification: `bun test test/skills-hygiene.test.ts` — 115 pass, 0 fail, 373
expect calls; the installed herdr copy is byte-identical with bundled.

## Own ChatGPT transport replaces Oracle (2026-10-27)

pro-review now runs on `scripts/chatgpt-transport.mjs`: zero dependencies, Node 24's
WebSocket over the DevTools protocol, with launch flags and page flow adapted from Oracle
(MIT). The guard, the shim, the `oracle-guard.mjs` alias, their tests, and CI's Oracle
install are removed. Live evidence on the signed-in profile (plan `pro`):

- `check` reports the model and effort separately, because the picker is now GPT-6 plus a
  five-step slider: Instant, Medium, High, Extra High, Pro. `--select` moved it to Pro,
  which persisted.
- A prompt-only run sent only after the picker read `GPT-6 + Pro`. ChatGPT recorded
  `model_slug: gpt-6-pro`, the reply was published (exit 0), and `recover` republished it.
- Bugs found live and fixed: the send button is now labelled `Send`; a stale composer
  draft (an IME keystroke) is now cleared, with an exact-match check before send; a
  timeout before the send click was labelled pending and is now failed (exit 1, nothing
  sent); a one-shot sign-in read raced page hydration.
- Incident: the first probe launched the mock-Keychain profile with the real Keychain, so
  Chrome discarded its cookies and ChatGPT signed out. The launcher now follows Oracle's
  marker rule. Sign-in happens in a plain Chrome (`login`), because Google refuses
  browsers that expose remote debugging.

## Transport hardening from its own Pro review (2026-10-27)

GPT-6 Pro reviewed `chatgpt-transport.mjs` and `pro-engine.mjs` through the transport
itself: a 76 KB big paste, with picker, server and sent-prompt proofs, and a report that
passed `handoff verify`. All 12 findings were confirmed and fixed. Tests: 28/28. Live
after the fixes:
- An inline run and a 120 KB big-paste run both published (exit 0). Pro returned the
  start, middle and end markers exactly, and the stored paste's SHA-256 matched the prompt.
- Measured input paths: CDP insertText took 18.6 s for 30k characters, execCommand took
  over 90 s for 100k, and a synthetic paste took 0.76 s for 100k.
- The installed `~/.agents/skills/pro-review` was replaced with v2.0.0 through the
  manager's `forceUpdateBundled`; the old copy is in the trash.

## Zip uploads, delivery statement, background launch (2026-10-27)

- Uploads had gone into an image-only file input. They now use the general input, and
  each upload is verified after the answer by downloading ChatGPT's stored copy and
  matching its SHA-256.
- Every manifest pass uploads a deterministic zip, `zip.mjs`. Live: Pro unzipped it in
  its sandbox, recomputed the archive hash, listed the tree, ran
  `python -m unittest discover -s tests` (`FAILED (failures=1)`), quoted a hidden token
  from a nested file, and found the planted bug. Server: `gpt-6-pro`, prompt and upload
  verified. The report passed `handoff verify` once the brief required column-0 fences;
  the first try nested fences in lists and was rightly rejected.
- A repeated upload name is renamed by ChatGPT ("name(1).zip"), which stalled one run
  without sending. Zip names are now unique per run, and tile matching accepts the rename.
- Background launch: `open -n -g`, `--no-startup-window`, and a background DevTools
  window pinned off-screen. Sampling the frontmost app every 0.3 s for 90 s across launch,
  upload and send showed Terminal throughout; Chrome never came to the front.
- ChatGPT Skills are documented for Business, Enterprise and Edu plans; this account's plan
  is `pro`. The brief uses the Python sandbox and forbids web search and plugins or
  connectors for the code.

## Any file type, results back, headless (2026-10-27)

- `--attach` checks each file against OpenAI's upload limits (images 20 MB, spreadsheets
  about 50 MB, others 512 MB; magic bytes must match the extension; at most 10 uploads per
  message). Live: a PNG, a PDF, a DOCX and a CSV went in one message with the scope zip.
  Pro returned the code hidden in each, including one that existed only as image pixels.
  All five stored copies hash-matched, and ChatGPT's "(1)" renames of repeat uploads passed.
- Results back: files Pro saves come from save receipts or from the answer's file
  `content_references` (Library links), and are fetched by file id. Live: a fixed
  `core.py` (193 bytes, with the fix) was saved to `report-pass1.md.files/` with a SHA-256
  manifest. The brief tells Pro to make files downloadable and to put fixes inline as diffs.
- Screen: a windowed `open -g` launch came to the front once (Chrome frontmost at 11:29:09).
  Background runs are now headless, with a normal user agent and client hints. A PID-aware
  sampler saw 63 frontmost changes from the person's own apps across two checks, a 10-minute
  review and a recover, and the review's Chrome was never frontmost.
- Bugs found live and fixed:
  - a Cloudflare check mid-wait kept the loop polling for 45 minutes; three 403 polls in a
    row now stop it (exit 5, then `recover`);
  - headless Chrome's `chrome://newtab` tab kept it running, and its helpers outlived it;
    the browser is now closed and its process group cleared;
  - new headless reports a plain "Chrome" product, so headless is detected from the
    user agent.
- Tests: 39/39. Skills hygiene: 115/115.
