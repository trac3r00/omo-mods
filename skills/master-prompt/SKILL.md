---
name: master-prompt
description: "Run gabriel's master prompt on an existing project: recover the real intent from your prompts in every agent, question the big decisions, cut the project down, prove it works. Use only as $master-prompt [FOCUS]. Not for a new task (prompt-builder) or a recap alone (reorient)."
compatibility: "Instruction-only. Uses the host's session search (coding-agent-sessions), memory, research and child-task tools; no credentials, scripts, or runtime patch."
disable-model-invocation: true
metadata:
  version: "1.1.0"
  source: "gabriel (@gabriel1), 'the master prompt (fix any vibecoded project)', X article posted 2026-12-09; see references/sources.md"
  evaluation: "unbenchmarked; the wording is the author's verbatim, the outcome is not measured"
---

# Master Prompt

The user names a project. This skill supplies the rest: the prompt gabriel
(@gabriel1) published as "the master prompt (fix any vibecoded project)". It
is one pass over work that already exists: find what the user really wants
from everything they typed about it, question the big decisions, cut the
project down, and prove the result. Where the text comes from and what is
unverified about it: [references/sources.md](references/sources.md).

## Read the request

- The text the user typed after `$master-prompt` (the `<user-request>` block)
  is FOCUS: the project, or the part of it, to work on. With no FOCUS, it is
  the project in the current working directory. If that directory holds no
  project, ask which project in one line and stop.
- FOCUS's exclusions and requested output bound every step. "Report only"
  ends after the first report.
- Read [references/master-prompt.md](references/master-prompt.md) whole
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

- **Every product the session skill knows.** Use the `coding-agent-sessions`
  skill and leave `source` unset, so it scans every local store on its list
  (`sources.list()` names them: Codex, Claude, OmO, OpenCode, Gemini,
  OpenClaw, Hermes and more). That skill advises starting narrow; here the
  wide scan is the point.
- **Two passes.** First filter by the project directory (`cwd`). Then search
  by the project's names (folder, repository, product) to catch sessions that
  ran somewhere else: a chat bot, another checkout, a parent folder.
- **Agents outside that list.** A bot that keeps its own job or chat log (for
  example Bop) is read through its own tools when this host has them. A list
  call that shortens prompts is only an index: open each matching job to get
  the whole prompt.
- **Take what the user typed**, word for word, with its date and agent,
  newest first. Tool output, injected notices and prompts one agent wrote for
  another are not the user's words; child sessions stay out, which is that
  skill's default.
- **Stay inside this project.** Another project's sessions are not input,
  even when the same scan returns them.
- **Say what was not read.** The first report lists each agent and machine
  that was read, with its count of the user's messages, and each gap: a
  product that returned nothing (unused, or a store that skill could not
  read; say which is known), a product holding more transcripts than that
  skill scans, another machine. An unread store is a stated gap, never a
  silent one.
- **Long history.** Child tasks read the transcripts and return the user's
  messages as dated quotes with file paths. The coordinator keeps the quotes,
  not raw dumps.
- **Summaries only point.** Memory notes, a `reorient` journal, commit
  messages and PR text show where to look; they never stand in for the
  messages.

## Carry out the rest in OmO

| The prompt says | Here |
| --- | --- |
| "do extensive research online" | The `librarian` agent, or the `ulw-research` skill when it is installed. |
| "send out fresh agents with zero context" | Child tasks that receive only the artifact and the question, none of this session's history. |
| "take screenshots at every size" | The `visual-qa` skill. |
| "ask me all your questions upfront, in one batch" | One uniquely numbered list inside the first report, so the user can answer "1. yes 2. drop 3. wdym". Not a series of question prompts. |
| "plain simple english" | Plain words in the language the user writes in. |

## Where this host sets the limit

- **Standing instructions stay in force.** The prompt treats old prompts as
  context and says most of what the user typed does not matter. That is how
  to find intent. It does not cancel instructions that still apply: the
  user's instruction files, the agreements and boundaries recorded in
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
  expensive. The user chose that by invoking this skill, so do not shrink it
  silently; for a small project, say it will be heavy and proceed.

## Done

The run ends when the final report shows, with evidence: the real intent in
the user's wording, the before and after counted the same way both times
(lines, files, if/else cases, dependencies, steps, slides: whatever the
project is made of), every kept capability still working, and each claim
marked proven or guessed. An unrun or blocked check is not a pass.

## Maintenance

Version 1.1.0 reads the prompts from every agent product, not only this
host's sessions, and makes the report name what was not read. The adapter is
unbenchmarked: no run has compared a project
after this skill with the same project worked on without it. Recheck
[references/master-prompt.md](references/master-prompt.md) against the
article when the author revises it; never edit its wording here. Recheck the
tool names in these notes after a host upgrade.
