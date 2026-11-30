# Code Mode request model: the rules

SKILL.md carries the core rules and the turn budget for every run. Read this
file at size M/L, before spawning, or when a step repeats. These rules keep
requests, turns and tokens down without skipping any proof.

A request is one model turn; every top-level tool call costs one. Spend them
only where judgment sits between calls.

- **One step, one cell.** Independent reads, greps, probes, diagnostics and
  status checks go in one cell through `parallel(...)`. Chain calls inside the
  cell when the next input needs no judgment. Split cells only where semantic
  judgment sits between calls or an action needs approval.
- **Read in the wave.** Read files with `read()` inside the wave cell, not with
  separate `read` calls; take only the line ranges the decision needs.
- **Edit and check in one cell.** Once the change is decided, apply it with
  `tool.edit`/`tool.write` inside a cell that then runs diagnostics and the
  focused tests and prints a digest. The cell checks each edit's result in code
  and stops on the first failure, so nothing runs blind. Separate edits only
  when the next one depends on judging the last one's output.
- **Bookkeeping rides along.** Todo updates (`tool.todo`), ledger appends and
  notes go inside the cell that does the work, never as their own request.
- **Canonical cells.** recon, build, fix, report + panel, apply (SKILL.md
  Phases 4 and 6). Split a cell only where an output must be judged.
- **Fall back inside the cell.** A call that can fail for a host reason (a
  model quota, a missing tool) tries its next option in the same cell with
  `try`/`catch`, so the failure never costs a turn.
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
- **Read once;** re-read a file only right before editing it, in the same cell
  as the edit.
- **Hooks still apply.** Batching never bypasses permission rules or approvals.
- **Slow cells:** when `eval` accepts `on_timeout`, pass `"error"` on the build and
  panel cells in an interactive session so a slow cell blocks instead of
  detaching into an extra turn.
