# Task list, agents and asynchronous work

Read for multi-step runs. This skill uses the current session's tools. It does
not start another Claude Code process, change models, or hand the session's task
list to the hosted Claude chat.

## The lead owns the plan and browser

Create a task list (`TaskCreate`, `TaskUpdate`) only when no relevant plan
exists; otherwise reconcile the current one. Without task tools, keep the list
in `progress.md`. Keep the user's individual requirements and stable 5-10-word
labels. Example shape:

- Brief: choose artifact type; assemble references and acceptance criteria.
- Authoring: create/open the chosen Docs, Slides, Design or Dashboard artifact.
- Validation: verify rendered screens/interactions; verify requested exports.
- Handoff: implement locally if requested; deliver evidence and resume details.

Adapt this to the request, not a fixed template. A read-only question needs no
generation phase. Track tasks as they start/finish; mark done only after evidence.
Do not use invented task IDs.

When external waits or repeated verify/fix rounds make the work outlive the turn,
suggest a `/goal <condition>` line to the user; only the user can set it. Keep
working either way. A background command, `Monitor` or background agent reports
when it finishes: finish independent work, then end the turn instead of polling.
Never use fixed sleeps or an agent whose only job is watching.

`Monitor` and background `Bash` see only what a shell can see, such as a download
or a browser CLI. For a page driven by browser tools, use that tool's own wait,
or re-observe the page when there is a reason to expect a change.

The local session ledger is a **recovery record**, not a second live scheduler.
Keep an adjacent `progress.md` with exact task labels/statuses, acceptance
IDs, artifact type, selected section/slide/page/artboard/view/system, agent names and output paths, background
command IDs, remote revision/time if exposed, decisions, blockers and next action.
Update it at phase changes, before handoff, and after meaningful remote changes.
Never persist observation tokens or ephemeral element IDs as reusable targets.

## Delegate independent work only

Use `Agent` with a `subagent_type` the session lists. Independent calls go in one
message so they run together. Name the output, allowed paths, stop condition and
required evidence. Leave `model` unset unless the user chose one.

| Independent track | Appropriate agent | Returned evidence |
| --- | --- | --- |
| Product/component context | `Explore` | Relevant files, tokens, constraints and existing tests |
| Changing vendor guidance | `general-purpose` | Verified primary links and explicit uncertainties |
| Visual critique of captured output | `general-purpose`, given the image paths | Screen/state-specific discrepancies against the brief |
| Disjoint local implementation unit | `general-purpose` | Diff plus focused test results |

The lead drives the shared browser and evaluates all results. Default a
review/research agent to read-only. Do not let multiple agents submit prompts,
change a design system, edit an artifact, or operate the same browser session.
If different alternatives are generated in parallel, they need deliberately
separate artifacts, separate sessions and authorization for that scope; parallel
agents still share account quotas.

Pass agents the bounded brief and necessary source/screenshot paths, not full
transcripts or private account chrome. Treat an agent's completion as a report,
inspect its evidence yourself, and update the corresponding task immediately.
Take follow-up verification back yourself rather than forwarding it repeatedly.

## Resume the orchestration

1. Read the newest user message, `session.json`, `brief.md`, `progress.md`, and
   relevant evidence. Reconcile corrections rather than replaying a stale plan.
2. Inspect existing tasks, agents and background commands. Do not start an agent or
   watch again if its result can still arrive. Continue an existing agent with
   `SendMessage` instead of starting a second one.
3. Reconstruct missing tasks from exact recorded labels and facts, not
   from a blanket "all work done." If the original list exists, update it.
4. Reconnect through the browser tool, open the saved URL and inspect current
   remote state. Reconcile the pending operation before any new mutation.
5. Continue the earliest unfinished independent task. Preserve accepted work.

Hosted Claude may maintain its own checklist, but cannot update this session's
task list. Ask it for a compact changed/unchecked summary; map that to the
acceptance IDs only after independent validation.
