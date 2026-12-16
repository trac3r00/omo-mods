# Skill merge, December 2026: before and after

Bundled skills went from 26 to 19. This page records what the skill data looked like before, what it looks like
after, and what that costs or saves each time OmO runs. Numbers are measured from the files in this repository
(before: commit 5114f6b; after: this branch), not estimated, unless a line says otherwise.

## What OmO pays for a skill

- **Every prompt:** the `description` of every auto skill is listed in the system prompt. Explicit-only skills
  (`disable-model-invocation: true`) are not listed.
- **Every use:** when a skill is chosen or invoked, its whole `SKILL.md` body is put into the conversation. Files under
  `references/` cost nothing until the body tells the model to read one; that read is one extra tool call.

## Whole set

| | Before | After | Change |
| --- | --- | --- | --- |
| Skills | 26 | 19 | −7 |
| Auto skills listed in every prompt | 22 | 18 | −4 |
| Characters listed in every prompt | 3,298 | 2,694 | -18% (about 151 tokens) |
| Explicit-only skills | 4 | 1 | `orchestrations` became auto; `prompt-builder` and `master-prompt` became modes |
| Files | 183 | 185 | +2 (mode references and one shared helper) |
| Bytes on disk | 1,327,363 | 1,326,602 | 0% |
| `SKILL.md` bytes, all skills | 193,270 | 144,223 | -25% (bodies moved into references) |
| Script lines of code (non-test) | 6,823 | 6,825 | +2 |
| Test cases in skill folders | 233 | 233 | 0 (all moved, none dropped) |

## Per merge

`SKILL.md` bytes are summed over the old skills; description characters are each old skill's own line.

| Merge | Files | `SKILL.md` bytes | Description chars | Script LOC | Tests |
| --- | --- | --- | --- | --- | --- |
| `max-build` ← `prompt-builder`, `master-prompt` | 30 → 30 | 36,357 → 19,364 | 563 → 136 | 161 → 161 | 10 → 10 |
| `notes` ← `notion`, `obsidian-vault` | 7 → 9 | 14,658 → 1,260 | 309 → 158 | 271 → 273 | 17 → 17 |
| `mac-apps` ← `appshot`, `sys-health` | 32 → 32 | 6,599 → 3,592 | 452 → 140 | 2762 → 2762 | 42 → 42 |
| `orchestrations` ← `omo-runner` | 7 → 7 | 17,856 → 11,744 | 388 → 157 | 423 → 423 | 27 → 27 |
| `finish-pr` ← `cleanup-worktrees` | 2 → 2 | 20,038 → 10,496 | 309 → 154 | 0 → 0 | 0 → 0 |

Code quality:

- **Behavior unchanged.** Every moved script is byte-identical except `notes`, where the three "run when invoked
  directly" checks became one helper, `scripts/is-main.mjs`. All skill tests pass after the move: `max-build`
  10/10, `notes` 17/17, `mac-apps` 56/56, `orchestrations` 27/27 (`node --test`, Node 26.7.0).
- **Little shared code.** The merged skills barely overlapped. Notion and Obsidian share only the entry-point check,
  and the screenshot, health and app scripts share nothing. The merge is a routing change, not a code dedup.
- **Protected text unchanged.** Q's prompt (2,293 bytes) is byte-identical in `max-build/SKILL.md` and
  `references/prompt-builder.md`, and `test/core-skills.test.ts` keeps it that way. gabriel's article body is
  unchanged; only the file name in its provenance comment changed.

## Cost per use

Bytes put into the conversation when a request takes each path. "After" counts the host `SKILL.md` plus the mode
reference it sends the model to.

| Path | Before | After | Change |
| --- | --- | --- | --- |
| Q prompt (prompt-builder → max-build prompt) | 10,657 | 30,634 | +19,977 |
| master prompt (master-prompt → max-build master) | 8,043 | 27,859 | +19,816 |
| Notion lookup | 7,111 | 8,185 | +1,074 |
| Obsidian lookup | 7,547 | 8,599 | +1,052 |
| screenshot | 2,075 | 5,185 | +3,110 |
| Mac health | 1,310 | 4,469 | +3,159 |
| runner work | 6,417 | 17,674 | +11,257 |
| worktree cleanup | 10,050 | 19,995 | +9,945 |
| build (max-build) | 20,181 | 20,580 | +399 |
| PR (finish-pr) | 9,988 | 10,496 | +508 |
| Mac app (mac-apps) | 3,214 | 3,592 | +378 |
| $orchestrations planning | 11,439 | 11,744 | +305 |

What this means:

- Paths that stayed in a host skill (build, PR, Mac apps, `$orchestrations` planning) cost a few hundred bytes more
  for the added mode lines.
- Paths that moved into a host skill cost more, because the host's whole body is loaded first: Notion and Obsidian
  +1 KB, screenshots and Mac health +3 KB, worktree cleanup +10 KB, runner work +11 KB, and `max-build` prompt and
  master modes about +20 KB.
- `prompt-builder` and `master-prompt` were explicit-only, so merging them saved nothing per prompt; it saves two
  names to remember and costs about 20 KB (≈5k tokens) each time those modes run.

## Routing

The routing bench (`bun bench/skills/routing.ts`) asks the real OmO host to pick a skill for each request: `use`
requests must reach their skill and `avoid` requests must not. Same model (`claude-opus-5-5`, unpinned), same
concurrency (4); the OmO version differs.

| | Before (2026-12-13) | After (2026-12-16) |
| --- | --- | --- |
| OmO | 5.1.108 (senpi 2026.12.12) | 5.1.130 (senpi 2026.12.15-5) |
| Cases | 165 | 166 |
| Correct | 165 (100%) | 166 (100%) |
| Tokens | 2,331,563 | 2,333,669 |
| Tokens per case | 14,131 | 14,058 (−0.5%) |
| Wall time | 402 s | 180 s (different OmO build and load; not comparable) |

- Units removed with the merge: `notion`, `obsidian-vault`, `appshot`, `sys-health`, `omo-runner`,
  `cleanup-worktrees`. Their requests moved to `notes`, `mac-apps`, `orchestrations` and `finish-pr`, and every
  one of them reached the merged skill (a targeted run first: 42/42, 600,549 tokens, 51 s).
- The before run predates the `qa` → `max-qa` rename, so it lists `qa/*` units where the after run lists
  `max-qa/*`; those cases are the same requests.
- Saving per case is 73 tokens, about half of what the shorter catalog suggests (≈150): most of each routing
  prompt is OmO's own skill and tool listing, which this merge does not touch.

## Verdict

- **Routing:** no loss. Every request still reaches the right skill.
- **Every prompt:** about 150 tokens shorter (≈70 measured per routing case).
- **Every use of a merged-in path:** more expensive, from +1 KB (notes) to about +20 KB (`max-build` prompt and
  master modes). If those modes are used often, splitting them back out costs one catalog line each and saves the
  host body on every use.
- **Code:** unchanged behavior, no tests lost, almost no shared code to remove.
