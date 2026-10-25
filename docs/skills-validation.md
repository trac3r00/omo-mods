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
