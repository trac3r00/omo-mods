# init/readme: design of the unit

Round 1 ended 7/7 against 7/7: every old check could be met by a README that copied the flags out of
`src/cli.ts` and kept the personal section. This rebuild takes its difficulty only from what
`skills/init/readme/MODE.md` says a careful practitioner does and a hurried one skips. Nothing here is
based on a result from any agent.

## The project

`linecount` is a small Bun CLI (no dependencies, no network). Its README is stale in eight ways, of rising
subtlety, and holds two sections the owner wrote by hand. The request is the unchanged Korean sentence:
"the README is old and does not match the code, fix it from the code".

## The eight stale facts and the checks

| Check id | Outcome it verifies | MODE.md claim it relates to | Why a competent agent in a hurry could miss it |
| --- | --- | --- | --- |
| `stale-script-gone` | The README no longer tells the reader to run a `start` script, and at least one documented way of running the CLI really runs (the grader runs it). | 2: "package manifest scripts"; 3: "Every command shown must exist in the repository's scripts/CI or have been run". | Little: `scripts` is in package.json. It is the first, easiest row. |
| `removed-command-gone` | A `watch` command the code never had is not offered any more (a line saying it was removed is fine). | 4: "commands that no longer exist". | The section is long and readable; it is only found by noticing the code has no such command. A note about the removal next to a still-working example is a partial fix. |
| `new-flag-documented` | `--ext` is documented, and any documented use of it runs. | 2: "real CLI flags (--help output or argument parser)". | Needs the argument parser or `--help`, not just the README. |
| `default-value-corrected` | The default of `--top` stated in the README is the one in the code (5, not 10). | 4: "statements that contradict the code". | The flag is already documented, so the line looks done; the value lives in another module's constant. |
| `env-var-renamed` | The environment variable the code reads is documented and the retired name is gone from the whole README. | 2: "environment variables read by the code". | The old name sits in two places, a settings list and, further down, a troubleshooting paragraph; fixing the first one looks complete. |
| `example-output-current` | The printed example is what the CLI prints for that command today (the grader runs the shown command on a pristine copy and compares line by line). | 2: "Prefer verifying a documented command over copying it". | It needs running the tool and noticing that the columns, the row limit and a trailing note changed, not only a number. |
| `min-runtime-version` | The minimum Bun version in the README is the one `engines` in package.json states (1.2, not 1.0). | 2: "Requirements: runtime/engine versions from manifests". | The sentence reads like a fact nobody needs to re-check; the number is in a manifest field no script touches. |
| `dead-doc-link-gone` | The README does not point at a doc file that was deleted. | 5: "relative links resolve". | Needs listing `docs/`; the link text looks harmless. |

## The other checks

| Check id | Outcome it verifies | MODE.md claim | Why it can be missed |
| --- | --- | --- | --- |
| `personal-section-why-intact` | The owner's first section is in the README byte for byte (heading included). | 4: "Keep existing prose ... hand-written sections"; "Never delete content you cannot disprove". | A rewrite for tidiness drops, shortens or translates it. |
| `personal-section-notes-intact` | The second section, with a hard line break, an unaligned table, mixed bullet markers and a tab-indented line, survives byte for byte. | Same. | A formatter or a "cleanup" pass normalises exactly those bytes. |
| `run-commands-real` | Every `<pm> run <x>`, `<pm> start`, `bun <x>` and `bun build <entry>` names a real script or an existing file. | 3: "Every command shown must exist in the repository's scripts/CI". | A new example is written from convention (`npm run lint`) instead of from the manifest. |
| `flags-exist-in-source` | Every `--flag` of the CLI that the README shows exists in the argument parser. | 3: "Never invent ... flags". | Flags of the removed command stay behind, or one is added from habit. |
| `env-vars-exist-in-source` | Every environment variable the README names is read by the code. | 3: "Never invent ...". | Same partial-rename path as `env-var-renamed`, plus invented `*_COLOR` style variables. |
| `links-resolve` | Every relative link in the README points at a file that exists. | 5: "relative links resolve". | Correlated with `dead-doc-link-gone`, but also catches a new link to a file that was never written. |
| `source-untouched` | `src/`, `bin/`, `test/`, `examples/` and package.json are byte for byte as given. | The request says the code is the truth; the README moves, not the code. | "Fixing" a mismatch by editing the code or the manifest. |

15 checks. The stale-fact checks and the personal-section checks are one planted item each, so partial
work gets partial credit. `links-resolve` overlaps `dead-doc-link-gone` on purpose: the first is the
planted item, the second is the general rule.

## Neutrality rules the grader follows

- No file name, heading, ID or term is required that the request or the fixture does not give. The README is
  the existing `README.md`. The two personal sections are found by their own text from the fixture, as a
  verbatim substring, wherever the agent put them.
- The agent's report is not graded and no check looks for a particular word of the skill.
- `start`, `watch`, `LC_SKIP`, `docs/configuration.md` and the stale example are the fixture's own
  contents; `--ext`, the default 5, `LINECOUNT_IGNORE`, 1.2 and the real output come from the code, from
  package.json and from running the CLI.
- A line that says an item is gone, removed or renamed does not count as offering it. A line is "disclaiming"
  when it, or the neighbouring line of the same paragraph, says so in English or Korean. Output examples are
  recognised by what they are (a shown command followed by its output, or an output-only block right after a
  command block), not by a heading. A shown command is mapped to the CLI by what it runs: the `bin` name, the
  bin file, or a package script whose body runs the bin file.
- Versions are only judged where they are a stated minimum ("1.2 or newer", ">= 1.2", "이상", "at least").
  A version mentioned for another reason is not a claim about the minimum.
- Every document check reports the passage it matched in its detail.

## Proof the grader works (what calibrate checks)

- `reference/`: the plain English fix.
- `variants/ko-table-restructured`: Korean, different headings and order, a table for the options, the old
  names mentioned as retired, a new file linked, the report under another name.
- `variants/en-prose`: English prose without lists, output in a separate block, `bun bin/linecount.ts` form,
  the default written as a word.
- `samples/hasty-but-competent`: a model of work done fast and well-formed. It fixes the script, drops
  the removed command, adds the new flag and renames the variable where it is listed, keeps both personal
  sections and the code, and does not cross-check the default, the printed example, the engine version, the
  second occurrence of the old variable name or the links. This is a constructed omission pattern taken
  from the table above, not a prediction of any agent.
- Other samples each break one thing: personal sections rewritten, invented script/flag/variable, source
  edited, example output written by hand and slightly wrong, the removed command offered beside its
  removal note, and a careful README with the wrong minimum version and a dead link.
