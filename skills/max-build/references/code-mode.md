# Batch work between decisions

SKILL.md carries the core rules and the turn budget for every run. Read this
file at size M/L, before spawning, or when a step repeats. These rules keep
requests, turns and tokens down without skipping any proof.

- **One step, one cell.** Independent reads, greps, probes, diagnostics and
  status checks go in one cell through `parallel(...)`. Chain calls inside the
  cell when the next input needs no judgment. Split cells only where semantic
  judgment sits between calls or an action needs approval.
- **Read in the wave.** Read files with `read()` inside the wave cell, not with
  separate `read` calls; take only the line ranges the decision needs.
- **Edit serially.** Use the host's editing tool (`apply_patch` in OmO).
  Inspect its result before running dependent checks. Keep tools that require
  direct calls, including `todo`, outside `eval`. Update progress alongside
  the work it records.
- **Canonical cells.** recon, build, fix, report + panel, apply (SKILL.md
  Phases 4 and 6). Split a cell only where an output must be judged.
- **Recover by cause.** For a missing tool or quota limit, try an authorized
  equivalent. A denial is final. If a write times out, inspect its target
  before retrying.
- **Verify in one pass.** Run each ladder rung that is ready in one cell:
  diagnostics, tests, property run, grader or render metrics.
- **Look only when looking decides.** For UI, measure layout, overflow, names
  and state in code; view a screenshot only to judge what code cannot.
  Capture widths and themes in one cell, list every defect from that one
  pass, and fix them together ([ui-probe.md](ui-probe.md)).
- **Hold the turn budget.** State the budget in the route line: SKILL.md gives
  it for size S; elsewhere count one cell per phase and one per child wave.
  When the run goes over, the final message's last line names the turns used, the
  budget and the step that cost the extra. Within budget the report carries
  no counts.
- **One message at the end.** When a report file was requested, the final
  chat message is a few lines and the path, never a second copy.
- **Digest in the cell.** Filter, count and slice before printing. Raw logs,
  test output, fetched pages and binary analysis go to files under the task's
  evidence directory; read them by offset when a decision needs them.
- **Children own heavy evidence** and return a digest plus file paths, so the
  coordinator never compacts mid-run.
- **Build the lever.** Non-trivial repeated work (edits, migrations, checks,
  renders) becomes a script, codemod or generator: do one unit by hand, build
  the tool, prove it reproduces that unit, run it on the rest. A script beats a
  fan-out of workers hand-applying the same change.
- **Wait by subscription** (task completion, `tool.monitor`); never sleep-poll.
- Reuse observations while their inputs are unchanged. A detached cell is
  still running. Wait for its completion event instead of launching it again.
