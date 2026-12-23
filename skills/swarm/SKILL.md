---
name: swarm
description: "This model plans and judges; small models do the parts in parallel. Use only as $swarm <task> or /swarm <task>. Not for dependency graphs (mass-ulw)."
disable-model-invocation: true
metadata:
  version: "0.1.0"
  status: "grader calibrated; not yet compared with a run without the skill"
---

# Swarm

You are the lead. You make every decision; small models only carry out steps
you could already write down. In omo-mods' first trial, two broad audits given
to a small model came back with no confirmed finding, so breadth is your job.

`<skill-dir>` is this folder. Keep the run in `.omo/swarm/<slug>/`.
If the task is empty, ask for it and stop.

## 1. Decide before splitting

Read the entry point, one caller and the tests yourself. If the project has
`.harness.json`, its goals and `avoid` list are the direction. Settle names,
data shapes, error behavior and which existing helper to use. Write those as
`direction`. A worker that has to choose between them will guess.

Do it yourself when the task has fewer than three independent parts, when
every part touches the same file, or when the steps depend on something only
running the code will show. Say so in one line and finish the task normally.

## 2. Write the plan

`.omo/swarm/<slug>/plan.json`:

```json
{
  "goal": "what is true for the user afterwards",
  "direction": ["one settled decision per line"],
  "finalCheck": "command that fails if the combined result is wrong",
  "units": [{
    "id": "parse-dates",
    "goal": "one result",
    "files": ["src/dates.ts"],
    "read": ["src/types.ts", "test/dates.test.ts"],
    "steps": ["exact step with names and values"],
    "check": "bun test test/dates.test.ts",
    "category": "quick",
    "dependsOn": []
  }]
}
```

Write the failing test for a unit yourself and leave it out of that unit's
`files`. A worker that writes both the code and its only test can agree with
itself. Then run:

```sh
node <skill-dir>/scripts/swarm.mjs start .omo/swarm/<slug>/plan.json
```

It rejects shared files, units wider than three files or seven steps, checks
that cannot fail and lanes that are not small. It also records the tree, so
run it before any worker. Fix the plan, not the limits. After the start the
plan is fixed: `verify` fails if it changed. A check that turns out wrong needs a
new plan in a new folder for the units still open.

## 3. Spawn a wave

Get each prompt from `swarm.mjs brief <plan> <unit>` and pass it unchanged.
Spawn one wave as a single `task` batch with `run_in_background: true`, each
unit's `category` and a `task_summary`. Start the next wave after the last one
verifies. Work on your own parts meanwhile; do not poll.

The model comes from the category's chain, never from a `model` argument. Each
completion line names the agent and the model that ran. If a chain fell back
to a large model, note it: the run was not cheap.

## 4. Verify each wave

```sh
node <skill-dir>/scripts/swarm.mjs verify .omo/swarm/<slug>/plan.json --unit <id> --unit <id>
```

`DONE` is a claim. This runs the checks again and reports edits nobody owns.
Then read the diff of every unit for what a check cannot see: a wrong
assumption, a copied helper, a special case for the test.

| Result | Next |
| --- | --- |
| Failed once | `task_send` the failing output to the same worker |
| Failed twice, or `BLOCKED` on a detail | a new worker in `unspecified-low` with the findings |
| Failed there, or needs a decision | do that unit yourself |
| Edited a file nobody owns | find out why, then restore only that worker's edit |

## 5. Finish

Run `verify` without `--unit`: it repeats every check and runs `finalCheck`.
Exit 0 is required. Then use the product once as its user would.

Report the result, which units needed a retry or your own hands, the models
that ran, and anything not checked. Do not commit, push or open a PR unless the
user asked for it.

For real ordering between many units use the native `mass-ulw` skill. For
work on other machines or in visible panes use `orchestrations`.
