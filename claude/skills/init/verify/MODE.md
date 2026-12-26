# Init Verify

Write a short `verify` skill for one project, so an agent can check a change by
running the real product and trying to break it. Run every command before it
goes in, and mark the ones you could not run as unchecked. The skill
complements the test suite; it does not repeat it.

For a skill built from a runbook or report use `init skill`. To check a release
now, without leaving a skill behind, use `max-qa`.

## 1. Find what a user touches

Read the manifest, CI, entry points and existing project skills. Name the
surface: a command, a page, an API, an app window, a library call. Take the
build and start commands from the manifest or CI. A README may be stale: try its
build and start commands too, but only after step 2. Never run a command that
deploys, publishes, deletes or messages anyone to see whether it works.

If the project already has such a skill, update it and keep what still works.
Put a new one where the project keeps its skills, otherwise in
`.claude/skills/verify/SKILL.md`. When several apps build separately, write one
per app, named `verify-<app>`.

## 2. Make a run safe

Find where the product keeps data, which ports it takes and what it sends out.
Point it at a temporary folder, a free port and test accounts, using settings
the code really reads. Never run against production or the user's own data. If a
step needs a login, a payment or a device, write down what that step proves and
that it stays unchecked without one.

## 3. Find what breaks this product

Read the code that handles input, state and interruption. Pick at most eight
cases that this code could get wrong:

- empty, malformed, very long or non-Latin input
- Escape, Ctrl+C or a closed connection halfway
- the same action twice, or two at once
- resuming, restarting, or data left by an older version
- a feature flag or optional part switched off

Run each one and write the result a correct build gives. Look for a false
success: a command that exits 0, or prints "done", when the work did not happen.
Name the second place to look, such as the saved file or the list.

## 4. Write the skill

The name is the folder's name, so `verify-<app>` for one of several apps.
Aim for 40 lines. Leave out advice that would fit any project.

```markdown
---
name: <folder name>
description: "Check a change to <product> by running <surface> and trying to break it. Use before shipping a behavior change. Not for docs or tests alone."
---

Run from <folder>.

1. Build: <command>
2. Start it on throwaway data: <commands>. Ready when <what you can see>.
3. Run what you changed, then the cases below that it could affect.
   - <input or action> -> <expected result>
4. Clean up: <commands>
5. Say what you ran and what it showed. If it did not build or start, give the
   error. Name every case you skipped and why.
```

## 5. Prove it

1. Follow the finished file from the top in a fresh shell.
2. In a scratch copy, break one behavior the skill covers and follow it again.
   If the result looks the same, the case checks nothing: fix the case.
3. Ask the host to list its skills and confirm this one appears. Claude Code may
   ask the user to trust the folder first.
4. Delete the copy and the temporary data, and stop what you started.

Do not change the product, its tests or its docs. Report a bug you find; do not
fix it, and do not write its wrong output down as expected. Do not commit.

Report the skill's path, the commands you ran, the fault you planted and how the
skill showed it, bugs found, and what could not be checked.
