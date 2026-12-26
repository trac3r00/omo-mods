# User harness: hold the work to the user's direction

An agent harness keeps an agent running. This one keeps the work the user's.
`.harness.json` at the project root states the direction, the vocabulary and the
review size. The plugin checks supported edits and recognized push and PR
commands before Claude runs them. Run `scripts/harness.mjs` for the whole diff.
For pushes outside Claude, the user can call `harness.mjs direction --committed`
from the project's own pre-push hook; do not install one unasked.

`<skill-dir>` below is the max-build directory, the one that holds SKILL.md.

## The pass (`/mods:max-build harness`)

Work on the current change only. No change means report that and stop.

1. Run `node <skill-dir>/scripts/harness.mjs check`. Bare checkouts add
   `--git-dir .git --work-tree .`.
2. Fix `direction block`, `slop` and `broken` lines at their cause. If the change
   is right and the rule is out of date, stop and ask: the direction is the
   user's. Editing the rule does not help: `check` and `direction` also apply
   the block rules the base had. A new direction lands in its own change first.
   A push is judged by its commits, so an unstaged repair does not count.
3. Run the listed tests with `harness.mjs test`. For `repeated`, keep one of the two
   or rename the one that means something else. For `no test reaches`, add one through a real caller or
   say how the behavior was checked.
4. Remove what this change made dead: the old path, its flag, its test, its
   docs. A test goes only when the behavior it guards is gone, or another test
   fails for the same fault; show that. Unrelated old code is a finding to
   report, not a deletion.
5. Ask the first-day questions below and act on them.
6. Run `check` again and report its `ship` line.

`ship` is advice from Git and the diff. It does not approve a commit, push or PR.

| Verdict | Meaning |
| --- | --- |
| `fix-first` | a blocking finding would be saved into history |
| `commit` | the uncommitted code is one connected unit |
| `split-commits` | the listed groups share no import, folder or test. Imports are followed in JS and TS only |
| `open-pr` | the tree is clean and the branch has something to review |
| `split-pr` | several commits exceed `ship.maxLines` together |
| `resolve`, `nothing` | a merge or rebase is open; there is no change |

With permission to commit or open a PR, `finish-pr` takes over from here.

## Only the tests that matter

`harness.mjs test` follows imports from the changed files to the nearest tests,
runs those, and records each pass with a hash of the test, everything it imports,
the runner version and the project's settings. Identical code is not tested twice,
in this checkout or another worktree. A test that lists folders or fetches always
runs, because its imports do not show its inputs. Records live in the Git folder
and are never committed. bun:test, node:test, Vitest and Jest are recognised.

Run it before ending a turn that changed code. A test that reads a file it
never names can still be missed, so the full suite runs once before a merge.

## What is already there

`harness.mjs existing "<request>"` ranks files whose path, exports or summary share
words with the request. It matches words, not
meaning: write the request in English words, and read a file before trusting it.
`harness.mjs map <file>` prints exports, users, neighbours and tests. Run it
before the first edit in a folder you have not looked at.

## First-day questions

A new engineer asks what the author stopped seeing. The packet has the direction
and the diff, and leaves out commit messages and your reasons:

```sh
node <skill-dir>/scripts/harness.mjs why > <scratch dir>/packet.txt
```

Send it to one fresh `general-purpose` `Agent` (never a fork) on the strongest
permitted model: "Read <scratch dir>/packet.txt, follow it, and open no other
file."

Answer each question with a command, a line of code or a measurement. If the
only answer is "that is how I did it", try the alternative it named. Change
the code when the alternative wins, and put the reason in a name, a type or a
test when yours does. Report the one question that changed the most.

## The usual answer

Before choosing a design, write the answer an assistant would give to this
request a hundred times out of a hundred. Then:

- list the facts only this user, codebase or data has
- cross out every part of the usual answer that ignores one of them
- keep a usual part only when you can say why it is right here

Being different is not the goal. A login form should look like one. The goal is
that a stranger could tell which project the result was made for.

## Symbols before text

| Question | Use | Why not grep |
| --- | --- | --- |
| Who calls or implements this? | `LSP` references at the definition | misses aliases, matches comments |
| Rename or move a symbol | `LSP` references, edit each one, then typecheck | changes same-named strings |
| What does this file offer? | `LSP` document symbols, or `harness.mjs map` | reads the whole file |
| Every call shaped like this | `sg run -p 'fetch($URL, $$$)' -l ts src` | breaks on line wraps |
| Did the edit still type-check? | the diagnostics `LSP` reports after an edit, or the typechecker | a clean search is not a clean type |
| A word in prose, config or a log | grep | nothing to parse |

The `sg` pattern must parse as code. An empty result from a pattern you have
not seen match once proves nothing: try it on a known case first. Without a
language server use the project's strict typechecker. `sg` is optional: when it
is not installed, use `rg` and read each match.

## Write the direction (`/mods:max-build harness init`)

1. Read the README, contributing guide, agent files, decisions in Git history
   and the user's corrections. Quote a source for each line you propose.
2. Show the draft and ask only about lines whose sources disagree. The user's
   approval makes it the direction. Then write `.harness.json`:

```json
{
  "goals": ["what this project is trying to become"],
  "avoid": ["what it has decided not to be"],
  "rules": [{
    "id": "no-orm",
    "level": "block",
    "on": ["edit", "diff"],
    "paths": ["src/**"],
    "pattern": "\\bprisma\\b",
    "why": "queries stay readable in review",
    "instead": "write SQL in src/db"
  }],
  "terms": [{ "said": ["the thing"], "ko": "정산", "en": "settlement", "means": "monthly payout", "path": "src/settle" }],
  "ship": { "maxLines": 400 }
}
```

`block` refuses an edit or push; `warn` only notes it. Start with `warn` unless
the user has already corrected it twice. `on: ["edit"]` suits generated files
that a build may change and a hand may not. A rule matches added lines, so old
code is not blamed. Goals and `avoid` need judgment: the first-day questions
and the final review carry them, not the pattern check.

`terms` tells `harness.mjs existing` which file a project word means. Add a word
when it was misread once.


### Strict lint

`check` prints a `lint:` line for each language that no config or check command
lints and that makes up at least a tenth of the code files. For each one, put this in the same draft:

- the proposed config, the number of findings it gives today and the rules that
  find real bugs here. Try it with the config outside the project first
- how it runs: in the command that already gates a merge, with no warnings allowed
- what happens to old findings: fix them when they are few, otherwise record
  them in the linter's own baseline so that only new ones fail

Extend a linter the project has instead of adding a second one. A new
dependency needs the user's approval. A language outside that list (C#, Java)
gets no line: look for its linter yourself.

### Main and hot paths

A folder or file name can carry a constraint, and a rule can hold it. Propose
one only when the code has the constraint, and quote the import or the loop
that shows it:

- **Boundary:** two parts that must not import each other, such as Electron's
  main and renderer process or a server and its browser code. Shared types go
  to a third folder. When the linter has an import rule, use that instead.
- **Hot:** code that runs every frame, tick or token. Name such a file
  `<name>.hot.<ext>` so that the next author sees it too. Renaming a file is a
  code change: list it in the draft.

```json
[{
  "id": "main-renderer",
  "level": "block",
  "paths": ["src/electron-main/**"],
  "pattern": "(?:from|import|require)\\s*\\(?\\s*[\"'][^\"']*electron-renderer/",
  "why": "the main process must not load page code.",
  "instead": "move what both need to src/shared"
}, {
  "id": "hot-no-alloc",
  "level": "warn",
  "paths": ["**/*.hot.*"],
  "pattern": "\\.(?:map|filter|flatMap|slice|concat)\\(|\\bnew [A-Z]|[\\[{(,]\\s*\\.\\.\\.",
  "why": "this runs every tick; garbage collection shows up as a stutter.",
  "instead": "reuse a buffer allocated outside the loop"
}]
```

A boundary needs one rule per direction. Break each rule once in a scratch
file and see it reported before calling it done.
