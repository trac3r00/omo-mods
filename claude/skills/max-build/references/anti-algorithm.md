# Question brief (`/mods:max-build prompt ask <rough idea>`)

Ask the same thing a hundred times and an AI gives nearly the same answer a hundred
times. This mode turns a rough idea into a request that steers away from that answer
where it is wrong, because it carries what only this person and project know. It writes the request.
It does not start the work.

## Collect before asking

1. `node <skill-dir>/scripts/harness.mjs existing "<idea in English words>"` lists
   parts that may already do the job. Open the likely ones. The request then says
   change, replace or delete, and names the file.
2. Read `.harness.json` (goals, avoid, terms), the recent corrections in this
   conversation, and the files the idea names.
3. Write the usual answer: what an assistant would do with the idea as typed. For
   each part of it, find the fact above that makes it wrong here. If no fact beats
   it, the usual answer is right and the request can stay short.

## Fill only what changes the answer

| Part | Ask yourself | Weak | Strong |
| --- | --- | --- | --- |
| Result | What will someone see or do afterwards? | "improve the login" | "a returning user is in within one tap" |
| Person | Who meets it, where, in what mood? | "users" | "a courier with gloves, one hand, bad signal" |
| Already here | What exists, and does it stay? | nothing | "extend `src/auth/session.ts`, delete the old modal" |
| Only we know | Which fact would surprise a stranger? | "make it secure" | "accounts are shared by a family" |
| Not this | Which usual answer is wrong, and why? | "be creative" | "no wizard: people do this 40 times a day" |
| Reference | What should it resemble, in which respect? | "like Apple" | "the spacing of <URL>, not its colours" |
| Variables | What changes from run to run? | nothing | "empty, 1 and 5,000 rows; Korean names" |
| Proof | What would convince you without reading code? | "test it" | "a recording at 390 px with the network off" |
| Limits | What must not change or happen? | "be careful" | "keep the API; no new dependency; no push" |

For a web page or other visual result the reference decides most. Give one to three
real pages or screenshots, and for each say what to take and what to leave. Open
each one before listing it. Add the widths that matter and the real text to show:
placeholder text gets a placeholder design.

Leave out praise, roles ("you are a senior engineer"), "step by step", and rules
the project files already state. They take room and change little.

## Ask the user

Fill what the files answer. Ask at most three questions, only where two answers lead
to different work, each with your recommended answer first. Unanswered parts go into
the request as `Assumed:` lines, not as facts.

## Output

One fenced `text` block in the user's language, ready to paste, with only the parts
that carry something:

```text
<the result, in one or two sentences, in the user's own words where they were exact>

Who meets it: ...
Already here: <path: extend | replace | delete>
Only true here: ...
Not this: <usual answer> because <fact>
Reference: <URL or image: take ..., leave ...>
Has to survive: <variables>
Show me: <proof>
Do not: ...
Assumed: ...
```

Under it, one line: the usual answer this request rules out, and the part that rules
it out, or that the usual answer is right here. Then stop. The user sends it, or says go.

Check it by reading the block as a stranger. If another project could send it
unchanged, the part that makes it theirs is missing.
