---
name: swarm
description: "Plan independent units, delegate to Haiku agents and grade each change."
disable-model-invocation: true
---

# Swarm

You are the lead. You make every decision; small models only carry out steps
you could already write down. Keep the run in `.claude/mods/swarm/<slug>/`.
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

`.claude/mods/swarm/<slug>/plan.json`:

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
    "model": "haiku",
    "dependsOn": []
  }]
}
```

Write the failing test for a unit yourself and leave it out of that unit's
`files`. A worker that writes both the code and its only test can agree with
itself. Then run:

```sh
node "${CLAUDE_SKILL_DIR}/scripts/swarm.mjs" start .claude/mods/swarm/<slug>/plan.json
```

It rejects shared files, units wider than three files or seven steps, checks
that cannot fail and lanes that are not small. It also records the tree, so
run it before any worker. Fix the plan, not the limits. After the start the
plan is fixed: `verify` fails if it changed. A check that turns out wrong needs a
new plan in a new folder for the units still open.

## 3. Spawn a wave

Get each prompt from `swarm.mjs brief <plan> <unit>` and pass it unchanged.
Make independent `Agent` calls in one message, each with `subagent_type: "general-purpose"`,
`model: "haiku"`, a short description and the generated prompt. Use background agents
when available; record their IDs and wait for completion messages, not polling.
Only start the next wave after this one verifies. If Agent or Haiku is unavailable,
report that and do the units yourself. Record any observed model override.

## 4. Verify each wave

```sh
node "${CLAUDE_SKILL_DIR}/scripts/swarm.mjs" verify .claude/mods/swarm/<slug>/plan.json --unit <id> --unit <id>
```

`DONE` is a claim. This runs the checks again and reports edits nobody owns.
Then read the diff of every unit for what a check cannot see: a wrong
assumption, a copied helper, a special case for the test.

| Result | Next |
| --- | --- |
| Failed once | Use `SendMessage` to send the failing output to the same worker |
| Failed twice, or `BLOCKED` on a detail | a fresh Haiku agent with the findings |
| Failed there, or needs a decision | do that unit yourself |
| Edited a file nobody owns | find out why, then restore only that worker's edit |

## 5. Finish

Run `verify` without `--unit`: it repeats every check and runs `finalCheck`.
Exit 0 is required. Then use the product once as its user would.

Report the result, which units needed a retry or your own hands, the models
that ran, and anything not checked. Do not commit, push or open a PR unless the
user asked for it.

For real ordering between many units use `Workflow` if available or sequential Agent waves. For
work on other machines or in visible panes use `/mods:orchestrations`.
