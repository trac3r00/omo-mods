# Claude Code features by need

Read when unsure which tool fits a step, at size M/L, or before delegating.
Sessions differ: use only tools this session lists (load deferred ones with
`ToolSearch`). When a tool is absent, note it once and take the fallback.

## 1. Which feature for which need

| Need | Use | When it is absent |
| --- | --- | --- |
| Read, search, probe | Several `Read` and `Bash` (`rg`) calls in one message | `Grep`, `Glob` |
| Definitions, references, type errors | `LSP` | the project's strict typechecker plus `rg` |
| Search or rewrite by code shape | `sg` (ast-grep CLI) when installed; dry run first | `rg` to find, `Edit` per match |
| Wide or bulky reading | `Agent` with `subagent_type: "Explore"` | read locally, keep digests |
| Contained work or a second opinion | `Agent` with `general-purpose`; lanes in [delegation.md](delegation.md) | do it locally |
| Independent review of finished work | the `mods:gate-reviewer` agent | report the gate as not run |
| More work from the same agent | `SendMessage` to its ID or name | a new `Agent` with the earlier findings pasted in |
| Risky parallel edits | `Agent` with `isolation: "worktree"` | one writer at a time |
| Real dependencies between jobs | `Workflow` | waves of `Agent` calls, one message per wave |
| Lanes that must talk to each other | an agent team, if enabled | the coordinator relays findings between waves |
| Wait for a build, CI or a log line | `Monitor`, or `Bash` with `run_in_background` | one bounded wait inside a single command |
| Keep going until a condition holds | suggest `/goal <condition>`; only the user can set it | the plan file and its checks |
| Repeat or resume later | `/loop`, or `CronCreate` (lives with the session) | say when to resume |
| Progress | `TaskCreate`, `TaskUpdate` | a checklist in the reply or plan file |
| A decision only the user can make | `AskUserQuestion` ([intent.md](intent.md) section 4) | a numbered question in the reply |
| Library docs | a docs MCP server such as Context7, `WebFetch` | package source on disk |
| Web, blocked or signed-in pages | [research-browsing.md](research-browsing.md) | state the gap |
| Screenshots, images, PDFs | `Read` shows them; frames from a video with `ffmpeg` | list the check as UNKNOWN |
| Visual report | `Artifact` (publishes privately to claude.ai) | an HTML file and its path |
| Data work | `python3`, DuckDB or SQLite through `Bash`, results in files | a small Node script |
| Lessons and decisions | auto memory: `MEMORY.md` and its topic files | the report |

Worktree isolation starts from the repository's default branch unless the user
configured otherwise. It does not contain this session's uncommitted or
unmerged work, so do not use it for a unit that builds on that work.

`Explore` and `Plan` agents start without CLAUDE.md. Copy the project rules
that matter into their prompt.

## 2. Batching

SKILL.md carries the core rules and the turn budget. These keep turns and
tokens down without skipping any proof.

- **One step, one message.** Independent reads, searches, probes and checks go
  out together. Chain shell commands in one `Bash` call when the next needs no
  judgment. Split only where a result must be judged or an action approved.
- **Read what the decision needs.** Take line ranges from large files.
- **Edit serially.** Look at an edit's result before the checks that depend on
  it. Update tasks alongside the work they record, not in a turn of their own.
- **Verify in one pass.** Send every check that is ready together: diagnostics,
  tests, property run, render metrics. Timing runs go alone.
- **Look only when looking decides.** Measure layout, overflow and state in
  code; view a screenshot to judge what code cannot. Capture all widths and
  themes at once, list every defect, then fix them together
  ([ui-probe.md](ui-probe.md)).
- **Hold the turn budget.** State it in the route line: SKILL.md gives it for
  size S; elsewhere count one turn per phase and one per child wave. When the
  run goes over, the last line of the final message names the turns used, the
  budget and the step that cost the extra. Within budget, print no counts.
- **Digest before printing.** Filter and count in the command. Raw logs, test
  output and fetched pages go to files; read them by offset when needed.
- **Children own heavy evidence** and return a digest plus file paths.
- **Build the lever.** Turn repeated non-trivial work into a script or codemod:
  do one unit by hand, prove the tool reproduces it, run it on the rest.
- **Wait by subscription.** Background commands and agents report when they
  finish. Do not poll, and do not start a running job again.
- **Recover by cause.** For a missing tool or quota limit try an authorized
  equivalent. A denial is final. After a write that timed out, inspect its
  target before retrying.
- **One message at the end.** With a report file, the final message is a few
  lines and the path, never a second copy.
- Reuse observations while their inputs are unchanged.
