# Situations: picking size, skills and surfaces fast

Read this in Phase 0. Pick every row TASK matches; rows stack. The skills named
are starting points: check the session's skill list once, prefer an installed
skill whose description matches the job, and follow the user's standing
choices recorded in memory or agreements over any default here. A skill that is
not installed is named as missing, never imitated from memory; a tool the
user chose still counts when it exists as a CLI or MCP server.

## By intent

| Situation | Usual size | Skills (when they apply) | Proof surface | Adjacent artifacts to check |
| --- | --- | --- | --- | --- |
| Question, explanation, "look into" | S | none to build; `coding-agent-sessions` for history; facts outside the repo (libraries, licenses, benchmarks, vendors) go to `librarian`, `context7` or `web_search` | cited file:line, command output, or a source that says the sentence | none: no edits |
| Review or opinion | S | `review-work` for code, `eval-integrity` for measured claims | findings reproduced by a run | none until the user confirms |
| Bug fix | S-M | `debugging`, `programming` | failing test first, then green; real repro | regression test, changelog if the project keeps one |
| Feature | M | `programming`, domain skills | tests at public seams, real surface | tests, docs/*.md, README usage, examples, types, catalogs |
| Refactor or cleanup | M | `refactor`, `ast-grep`, `remove-ai-slops` | behavior unchanged: same tests green before and after | imports, docs that name moved symbols |
| UI or page | M | `frontend`, `visual-qa`, `browser` | measured layout and state; screenshots for judgment | component docs, screenshots in docs |
| Parser, codec, protocol, state machine | M | `programming`, fdd method ([oracles.md](oracles.md)) | property campaign with counts | regression corpus, contract docs |
| Tests or CI slow, flaky or bloated | M | `ci-test-rebuild` | before/after timings on the same machine | CI config, test scripts, docs that list commands |
| Docs only | S | `karpathy-prompt`, `readme-init`, `init-readme`, `docs` | every claim traced to code or a command run | links, command examples actually run |
| Agent skill or prompt | S-M | `create-skills`, `karpathy-prompt` | the repo's skill contract checks | skill catalog, README skill list |
| Release, PR, commit | S | `finish-pr`, `git-master`, `preflight`, `dft` | checks green on the exact head | changelog, version, release notes |
| Data or analysis | S-M | `data-scientist`, `visualize` | numbers recomputed from source | report figures |
| Research verdict | M-L | `ulw-research`, `librarian` | sources open and say the sentence | the report itself |
| Mac app or desktop automation | S | see Computer use below | app state observed after each action | none |
| Long, multi-phase or overnight | L | `ulw-loop`, `mass-ulw`, `ulw-plan`, `watcher` | per-phase checks, ledger receipts | plan file, ledger |
| Security, auth, payments, migrations | M-L, one-way door | `programming`, `hyperplan` (top-level only), `review-work` | adversarial pass with runs | migration notes, rollback steps |

## Computer use and apps

Pick the most structured surface that can do the job, in this order:

1. An app-specific skill backed by scripting (Office files, Notes, Reminders,
   Mail, Finder, music and TV apps): exact, fast, no screen reading.
2. A web page: the native `browser` skill, or the browser skill the user has
   chosen as standing default.
3. A desktop GUI with no scripting surface: the user's standing desktop-control
   tool (on this setup OpenCUA, formerly apple-cua: the `opencua` skill and MCP
   server). A standing choice may be a skill, a CLI or an MCP server; check for
   a rename before calling it missing. Do not write your own input scripts and
   do not substitute another computer-use tool when a standing choice exists.
4. The iPhone: `iphone-mirroring` or OpenCUA's iPhone tools, with input through
   the desktop-control tool.

Name the target app explicitly, observe its state after each action, and get
the user's yes before anything irreversible (sending, deleting, paying).

## Category, when a unit is delegated

See [delegation.md](delegation.md): start at the cheapest capable lane (local,
then `explore`/`librarian`/`quick`, then `unspecified-low`, then `deep-low`),
reserve `deep-high`, `ultrabrain` and `architect` for a named decision, and
escalate one tier at a time on evidence.
