# Master mode (`/mods:max-build master [FOCUS]`)

The user names a project. This skill supplies the rest: the prompt gabriel
(@gabriel1) published as "the master prompt (fix any vibecoded project)". It
is one pass over work that already exists: find what the user really wants
from everything they typed about it, question the big decisions, cut the
project down, and prove the result. Where the text comes from and what is
unverified about it: [master-prompt-sources.md](master-prompt-sources.md).

## Read the request

- The text the user typed after `/mods:max-build master` (in the `ARGUMENTS:`
  line) is FOCUS: the project, or the part of it, to work on. With no FOCUS, it is
  the project in the current working directory. If that directory holds no
  project, ask which project in one line and stop.
- FOCUS's exclusions and requested output bound every step. "Report only"
  ends after the first report.
- Read [master-prompt-article.md](master-prompt-article.md) whole
  before anything else, then follow it as the user's own words about FOCUS.
  That file is the procedure. Nothing below replaces a line of it.
- The author asks that it not be run as a checklist ("every time i give you a
  hard rule you lose like 10 iq"). The notes below stay short for that
  reason: they say only which tool this host offers for a step, and where
  the host sets a limit.

## Read the prompts from every agent

This section and the two after it are this skill's local adapter, not the
author's words.

The prompt asks for "every single prompt i ever wrote about this project, the
raw prompts and full transcripts, not summaries". The user may have worked on
the project in several agents, so read all of them, not only this host's own
sessions.

- **Every local store.** Claude Code keeps its own transcripts in
  `~/.claude/projects/` (or under `$CLAUDE_CONFIG_DIR`);
  [history-memory.md](history-memory.md) section 1 shows how to print only what
  the user typed. Then look for other agents' stores on this machine, such as
  `~/.codex/sessions` for Codex, and open one file to learn its format before
  reading the rest. For OmO sessions use `/mods:session-continuity` when the
  session lists it. Reading is all this step may do to any store.
- **Two passes.** First filter by the project directory (`cwd` in each row).
  Then search by the project's names (folder, repository, product) to catch
  sessions that ran somewhere else: a chat bot, another checkout, a parent
  folder.
- **Agents outside that list.** A bot that keeps its own job or chat log (for
  example Bop) is read through its own tools when this host has them. A list
  call that shortens prompts is only an index: open each matching job to get
  the whole prompt.
- **Take what the user typed**, word for word, with its date and agent,
  newest first. Tool output, injected notices and prompts one agent wrote for
  another are not the user's words; child sessions (`isSidechain`, and the
  `subagents/` folders) stay out.
- **Stay inside this project.** Another project's sessions are not input,
  even when the same scan returns them.
- **Say what was not read.** The first report lists each agent and machine
  that was read, with its count of the user's messages, and each gap: a
  product that returned nothing (unused, or a store you could not read; say
  which is known), transcripts already deleted by the retention period, another
  machine. An unread store is a stated gap, never a
  silent one.
- **Long history.** `Explore` agents read the transcripts and return the user's
  messages as dated quotes with file paths. The coordinator keeps the quotes,
  not raw dumps.
- **Summaries only point.** Memory notes, a `reorient` journal, commit
  messages and PR text show where to look; they never stand in for the
  messages.

## Carry out the rest in Claude Code

| The prompt says | Here |
| --- | --- |
| "do extensive research online" | `WebSearch` and `WebFetch`, following [research-browsing.md](research-browsing.md) section 1. |
| "send out fresh agents with zero context" | `general-purpose` `Agent` calls (never a fork) that receive only the artifact and the question, none of this session's history. |
| "take screenshots at every size" | The loop in [ui-probe.md](ui-probe.md). |
| "ask me all your questions upfront, in one batch" | One uniquely numbered list inside the first report, so the user can answer "1. yes 2. drop 3. wdym". Not a series of question prompts. |
| "plain simple english" | Plain words in the language the user writes in. |

## Where this host sets the limit

- **Standing instructions stay in force.** The prompt treats old prompts as
  context and says most of what the user typed does not matter. That is how
  to find intent. It does not cancel instructions that still apply: the
  user's instruction files, the decisions recorded in
  memory, and this conversation. When one of them looks out of step with the
  real intent, put it in the report's list of things to question and keep
  following it until the user changes it.
- **What the user asked for survives the cut.** Before removing anything,
  list every capability the user asked for in the prompts you read. The
  prompt's own rule is "first write tests for what we expect, including the
  things i asked for before". After the cut, show that each one still works.
  A removal that loses one is reported as a loss, never counted as
  simplification.
- **The first message is the report.** It is section 9 of the prompt, in
  that order, ending with its one-line question. Until the user answers,
  keep to work that changes nothing they keep: more reading, checks,
  measurements, tests that pin current behavior, and experiments on a
  separate branch or worktree. Cutting or rewriting the project itself
  starts at the go-ahead and then runs to the end without further questions.
- **Risky or external actions still need a yes.** The prompt reserves
  "anything risky or external (sending things to people, deleting things,
  spending a lot)". A go-ahead covers the cuts in the plan, made where
  version control can bring them back. It does not cover deleting what
  cannot be restored, sending anything to people, or large spending, and it
  does not authorize commits, pushes, merges or publishing; the host's rules
  decide those.
- **"don't stop" keeps the host's limits.** It means not stopping at the
  first green result. It does not override a stop condition, a budget, or
  the user saying stop.
- **Heavy by design.** Reading every transcript and researching the field is
  expensive. The user chose that by invoking this mode, so do not shrink it
  silently; for a small project, say it will be heavy and proceed.

## Done

The run ends when the final report shows, with evidence: the real intent in
the user's wording, the before and after counted the same way both times
(lines, files, if/else cases, dependencies, steps, slides: whatever the
project is made of), every kept capability still working, and each claim
marked proven or guessed. An unrun or blocked check is not a pass.

## Maintenance

The adapter reads the prompts from every agent product it can find, not only
Claude Code's sessions, and makes the report name what was not read. It is
unbenchmarked: no run has compared a project
after this skill with the same project worked on without it. Recheck
[master-prompt-article.md](master-prompt-article.md) against the
article when the author revises it; never edit its wording here. Recheck the
tool names in these notes after a host upgrade.
