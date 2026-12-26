# Embedded Playbooks (Self-Contained All-in-One)

Read the matching section below in Phase 0/3/4/5 instead of switching to or
spawning separate skills. It holds the core of the engineering, design, data,
git, orchestration and review procedures `max-build` relies on.

## 1. Production Code Craft

- **Ownership mindset:** fit new behavior into the existing architecture; fix
  root-cause defects in code you touch now; leave zero duplicate or dead code.
- **Type & error discipline (TS/JS, Python, Rust, Go):**
  - Use explicit typed errors / discriminated unions; never swallow exceptions
    or return silent `null`/`undefined` on failure.
  - Exhaustive matching on variants; make illegal states unrepresentable.
  - Validate untrusted data at system boundaries only; trust internal invariants.
- **Structural code-smell tripwires:**
  - Watch for bloated files (>250-300 LOC doing multiple unrelated jobs),
    functions taking >3-4 positional parameters (use an options object/struct),
    negative-form boolean names (`isNotDisabled`), and redundant post-action
    checks that duplicate the operation's own error semantics.
- **Refactoring safety:** lock existing public-seam tests green *before* moving
  code; use `LSP` references to list every use before renaming a symbol, then
  edit each use and typecheck. Use `ast-grep` (`sg` CLI, when installed) for
  syntax-shape searches and dry-run-first codemods across files (never brittle
  regex over ASTs).
- **Missing LSP?** Run the language's native strict typechecker (`tsc --noEmit`, `pyright`,
  `cargo check`, `go vet`) before claiming clean diagnostics.

## 2. Hypothesis-Driven Debugging

1. **Runtime truth beats code reading:** every causal claim must come from
   observed state (trace, debugger, failing repro, log, wire capture), never a
   plausible story inferred from source alone.
2. **Tight repro loop first:** build a minimal deterministic pass/fail
   reproducer before editing production code.
3. **Orthogonal oracle angles:** when a bug resists two fixes on one premise,
   stop, write the premise down, and test it directly via an orthogonal angle
   (git bisect, differential run, isolated minimal script, memory/network/IPC
   probe, or binary inspection with a disassembler the machine has).
4. **Leave no trace:** journal every temporary debug print, fixture, or
   instrumentation file and remove it before verifying the final state.

## 3. Frontend Design, Visual QA & Visualizations

- **Web UI, pages and components:** follow [ui-probe.md](ui-probe.md): the bar
  for a screen (purpose, hierarchy, every state, responsive, keyboard and
  contrast), the loop (machine check first, desktop ~1440px and mobile ~390px
  screenshots in ONE run, ALL defects listed from one pass and fixed
  together, re-capture only the affected width), the layout test, and the browser
  facts. Reading HTML/CSS source is never visual QA.
- **TUI surfaces:** render through a real PTY + browser terminal capture;
  never trust `tmux capture-pane` for truecolor or wide-glyph/CJK layout.
- **Visual explanations:** when a chart, table, diagram, or interactive view
  answers the user faster than prose, build a crisp self-contained single-file
  HTML page matching the reader's theme. Show it with `Artifact` when the
  session has it, otherwise give the file path.

## 4. Data, Benchmarks & Eval Integrity

- **Data work:** use what the machine already has (DuckDB for joins, windows
  and aggregations, Polars for fast transforms, NumPy for numeric computation,
  else SQLite or plain Python). `Bash` calls keep no state between them, so
  write a script and save intermediate tables to files. Print only verified
  aggregates.
- **Eval & benchmark audit:** before trusting any benchmark, A/B comparison,
  or LLM-judge score, verify (1) exact claim vs metric alignment, (2) ground
  truth & contamination/leakage, (3) independence (no shared bug, no test
  mutation, clean restore between mutants), and (4) sample size, noise floor,
  and statistical/pass^k bounds. Report an unambiguous verdict (`PASS`,
  `FAIL`, or `INCONCLUSIVE`) with caveats.

## 5. Anti-Slop Cleanup & Gate Review

- **Slop to strip before shipping:** the anti-slop gate in
  [judgment.md](judgment.md) §7 (toy, code, hidden-cost, test and prose slop,
  plus unrelated drive-by edits).
- **Gate Review protocol (M/L or high-risk code):**
  1. Run real-surface manual QA yourself first (live CLI/API/UI/TUI with
     captured evidence) — never hand untested code to a reviewer.
  2. For M/L code deliverables or explicit review requests, spawn ONE
     independent `mods:gate-reviewer` agent with goal, acceptance criteria,
     diff, and QA receipts, after the lens-separated Adversarial QA Panel
     ([adversarial-qa.md](adversarial-qa.md)); never duplicate generic reviewers.
  3. Fix every criterion-cited blocker and re-verify only the delta (max 2
     re-reviews); log non-blocking notes with keep/decline rationale.

## 6. Durable Loops, Workflows & Adversarial Planning

- **Durable loops:** for multi-turn or long work, suggest one
  `/goal <condition>` line with a binary, observable condition (only the user
  can set it) and keep an append-only ledger that survives context compaction.
  Never call the run blocked while a monitor, background command or agent can
  still wake it.
- **Dependencies between jobs:** send independent disjoint units as `Agent`
  calls in one message. Reach for `Workflow` only when real dependencies exist
  (C needs A + B); without it, run one wave of agents per dependency phase.
- **Adversarial planning:** reserve for irreversible one-way
  doors (major architecture, security, migrations) at top-level lead only:
  pit competing roles (skeptic, validator, architect, researcher) against the
  plan and keep only insights that survive attack.

## 7. Git, Repo Docs & Session Forensics

- **Git discipline:** never commit unless explicitly asked. Before committing
  or rebasing, read `git log --oneline -20` + path history to mimic local
  conventions; keep commits atomic and green; respect `core.bare=true` repos
  (`git --git-dir=.git --work-tree=.`) and preserve unrelated dirty hunks.
  Use `git bisect`, `git log -S`, and `git blame` for root-cause forensics.
- **Repo agent docs:** when a repo lacks usable `CLAUDE.md` guidance and the
  user asks to document it, `/init` drafts it; keep it concise, verified and
  grounded in real commands and file structure.
- **Session forensics:** when memory + git leave a prior decision unexplained,
  search the local transcripts with targeted filters
  ([history-memory.md](history-memory.md) section 1) and extract exact quotes
  and paths rather than guessing.
