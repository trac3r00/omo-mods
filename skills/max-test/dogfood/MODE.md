# Dogfood - replay the problem someone had, then vary what could have mattered

A test written from the fix repeats the author's idea of the bug. Start from what
a person did and saw. Then change the circumstances around it, one at a time and
in pairs, so the fix is not tied to the one case that was reported.

## Inputs and output

Use a real report: the user's words in this session, an issue, a log, a recording
or a recorded bug. No report means there is nothing to replay. Say so and use the
section "Follow the caller" in max-test's `SKILL.md`; do not make one up.

Output: tests in the project's usual place, the scenario file beside them or in
the report, and the table from step 5. Fix product code only when asked. Without a
fix, stop after step 4: report which cases fail today and leave no red test behind.

## 1. Write the report down before reading the fix

```text
Reported by / where:   <quote, issue link or log line>
Was doing:             <the job, not the function>
Did:                   <exact steps, input and starting state>
Saw:                   <the wrong result as they saw it>
Expected:              <their words, or the documented contract>
Unknown:               <what the report leaves out: version, size, timing>
```

An unknown that could change the result becomes a factor in step 3. Ask the
reporter only when no run can settle it.

## 2. Replay it through the same entrance

Run those steps on the code that still has the bug, through the command, page or
call the person used. When the fix is already in, take the old file from
`git show <fix>^:<path>` into a copy of the project. The test fails with what they
saw. A different failure is a different bug. If the test passes, the report has a
condition you have not found: go to step 3 before changing code.

## 3. List what could have mattered

Take factors from the report, the code path and the unknowns. Usual sources:

| Source | Values worth trying |
| --- | --- |
| Input | empty, one, many, the largest allowed, repeated, other language or script |
| State | first use, second use, left over from an older version, half finished |
| Timing | response lost before or after the write, two at once, cancelled, retried |
| Place | other folder or checkout, path with spaces, other OS, no network |
| Person | new, returning, without permission, signed in elsewhere |

Keep a factor when you can name the line or contract that could treat its values
differently. Three to six factors are normal. Drop the rest and list them.

## 4. Cover the factors, not every combination

```json
{
  "reported": { "network": "lost after write", "key": "same", "tabs": "one" },
  "factors": {
    "network": ["ok", "lost before write", "lost after write"],
    "key": ["same", "new"],
    "tabs": ["one", "two"]
  },
  "never": [{ "network": "ok", "tabs": "two", "key": "new" }]
}
```

`node <skill-dir>/scripts/scenarios.mjs report.json` (`<skill-dir>` is the
max-test folder) prints the reported case, each factor changed alone and the few
further cases that put every allowed pair of values together. `never` is for
combinations that cannot happen, not for ones that are hard to set up.

- **Reported**: fails before the fix, passes after it.
- **One factor changed**: shows which circumstance the bug needs. The ones that
  also failed belong to the same bug. The ones that always passed must stay so.
- **Pairs**: catch a fix that works for each circumstance alone.

Three things that only fail together are outside this cover. When the report
points at such a triple, write that case by hand.

Give each case its expected result from the contract before running it. One
table-driven test over the rows is enough. Cases that need the real product, a
browser or a device stay few: the reported one and those only that surface can show.

## 5. Show that it holds

1. Run the table on the old code and on the new code.
2. Undo the fix in a disposable copy with [mutate.mjs](../scripts/mutate.mjs);
   `SKILL.md` of max-test shows the command and the file it reads.
   The reported case has to catch it.
3. Repeat the reported steps by hand on the real product and look at the result
   the person would look at.

```text
Report:       <one line, with its source>
| case | why | old code | new code |
Needed:       <the circumstances without which it does not happen>
Fix undone:   <test that caught it>
Seen on the real product: <what, where>
Left out:     <factors dropped, with the reason>
```

## Running only what matters

`node <skill-dir>/../max-build/scripts/harness.mjs test` (max-build is a core
sibling) runs the tests that reach the change and does not repeat one that already
passed on exactly the same code. In a trusted project with `.harness.json`,
omo-mods does this by itself when a turn that changed files ends. The full suite
still runs once before a merge: imports do not show every dependency.

Invoke in OmO: `$max-test dogfood <report>`. Example: `$max-test dogfood users
say the retry button orders twice on bad wifi`. Trying a finished product as its
user is `max-qa dft`; going through all past fixes is `max-test bugs`.
