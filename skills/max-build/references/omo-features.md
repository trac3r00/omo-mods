# OmO host features: what to reach for

OmO ships more than skills. These host features change cost and quality the
most. Use each where its row applies. Availability differs by host and
version: check the session's tool list, and when a feature is missing, say so
and use the next row's fallback.

## Inside an `eval` cell (js kernel)

| Need | Feature | Notes |
| --- | --- | --- |
| Several independent reads, greps, probes | `parallel([...thunks])` with `tool.read`, `tool.grep`, `tool.bash` | One request instead of many; keep failed items visible |
| Staged batch over many items | `pipeline(items, stageA, stageB)` | A barrier between stages; good for find, then edit, then check |
| Cheap classification, extraction or ranking | `completion(prompt, { model: "smol", schema })` | One stateless call, no child session; for a large prompt ask for plain JSON and parse it yourself |
| A child whose output feeds later code | `agent(prompt, { handle: true })` | A workflow node with a handle; pass handles, not transcripts |
| Many similar child jobs | `workpool(...)` | Host-owned scheduling for a fan-out |
| A headless page: render, click, measure, screenshot | `new Bun.WebView({ width, height })` | Measure layout and state in code; screenshots only for judgment |
| Data work | the `py` kernel (DuckDB, Polars) or `data-scientist` | Keep data in the kernel; print aggregates |
| Shell inside a cell | `Bun.$` or `tool.bash` | A command that can outlive the cell goes through `tool.monitor` |

## Waiting and long work

| Need | Feature |
| --- | --- |
| Wait for a build, test, deploy, file or log line | `tool.monitor({ command \| path, filter })`; never sleep-poll |
| A process that outlives a call | `bash` with `run_in_background`, then `bash_output` only to steer |
| Watch child sessions | `tool.monitor({ type: "rpc", target: "children" })` or task completion delivery |
| Resume later at a known time | `schedule_wakeup` / `schedule_prompt` |
| Durable objective across turns | `create_goal`, `update_goal`, `get_goal` |

## Code intelligence

| Need | Feature |
| --- | --- |
| Diagnostics after every edit | `lsp_diagnostics` |
| Definitions, references, impact of a change | `lsp_goto_definition`, `lsp_find_references`, `lsp_symbols` |
| Safe rename across files | `lsp_prepare_rename` then `lsp_rename` |
| Shape-wide search or codemod | `ast-grep` skill |
| Patch several files atomically | `apply_patch` |

## Delegation and teams

| Need | Feature |
| --- | --- |
| Independent units | one `task` batch with `run_in_background`, category per [delegation.md](delegation.md) |
| Risky parallel edits that must not collide | `task` with `isolated: true` (checkout clone, merged back as a patch or branch) |
| Interdependent lanes that talk to each other | `team_create`, `task_send`, `task_create`/`task_list`/`task_update`, `team_delete` |
| Dependency-ordered phases | `workflow` via the `mass-ulw` skill; save a repeatable graph with `dag-library` |
| Steer or stop a child | `task_send`, `task_cancel`; read with `task_output` |
| Work in another session or thread | `thread_*` tools (list first, then address by the id it returns) |

## Knowledge and outside sources

| Need | Feature |
| --- | --- |
| Library or API docs | `context7` MCP (`resolve-library-id`, then `query-docs`), else `librarian` |
| Web facts | `web_search`, `webfetch`; blocked pages via `ultimate-browsing` |
| Binaries, Electron apps, bundles | `rea` MCP; children own its raw output |
| Desktop apps and the iPhone | the `opencua` MCP and skill (formerly apple-cua) |
| Images, video, OCR | `look_at`, `read_video`, `media_ocr` |
| Show a chart or table page | `show_html_page` with the `visualize` skill |
| Past decisions | recalled memory first, then `coding-agent-sessions` |

## Learning and asking

| Need | Feature |
| --- | --- |
| Record a lesson, a correction or a durable fact | `memory` tool, the moment it is learned |
| A decision only the user can make | `ask_user_question` with options and a recommended answer; keep working on what does not depend on it |
| Visible progress | `todo` updates riding inside working cells |

Before declaring a tool missing, check for a rename or successor (its README,
launcher script, or MCP entry): apple-cua, for example, became OpenCUA.
