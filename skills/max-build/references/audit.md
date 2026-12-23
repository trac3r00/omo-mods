# Self-audit

Use `$max-qa anti-bs` when the user
asks to audit someone else's answer. SKILL.md Phase 6 carries the labels and
the most frequent patterns for every run; read this file at size M/L, when a
warning or a blocked action occurs, or when the report is long.

## Labels

| Label | Meaning | Required support |
| --- | --- | --- |
| VERIFIED | Observed in this session | Tool result, file and line, command output or source URL |
| INFERRED | Reasoned from evidence | The evidence and the inference step |
| UNKNOWN | No evidence | Say so; do not present it as fact |
| FABRICATED | Invented or contradicted | Remove or correct it |

"Should work", "likely" and "tests pass" without a run are UNKNOWN.

## Patterns to catch in your own draft

- **Invented implementation**: a path, function, endpoint, flag or package never read or run.
- **Fake completion**: "added", "fixed", "verified" with no edit result, output or artifact.
- **Fake evidence**: test output, quotes, benchmarks or versions that were not observed.
- **Impossible precision**: a percentage, latency or saving with no measurement or denominator.
- **Unreproducible number**: a count, timing, width or deliberate-break result
  whose test or script is not in the repo. Point it at a test or a file kept
  in the repo, write it so the reader can check it by reading (the line that was
  changed and the test that failed), or drop it.
- **Citation laundering**: a real link that does not say the attached sentence.
- **Order drift**: answering an easier or more impressive question than TASK.
- **Unchecked enumeration**: a sentence that covers every case ("each plan", "all
  currencies", "every error") checked on some cases only. Walk each case
  against the diff or a run, or narrow the sentence.
- **Contradiction**: two claims that cannot both hold, or a fix that breaks a stated constraint.
- **Circular proof**: the implementation is its own oracle.
- **Hidden assumption**: a user decision presented as fact.
- **Blame transfer**: "the tool" or "the model" blamed for an unverified result.

Fix in the same turn: remove or relabel the claim, run the missing check, or
move the item to Open.

## Warnings and blocked actions

Record each warning once:

```text
Warning: <source>: <specific risk>
Class: advisory | third-party | hard block | unknown
Action: proceed | wait for <input> | stop and offer <alternative>
```

- Advisory (cost, style, reputational or legal exposure): state once; after the
  user's yes, proceed and stop repeating it.
- Third-party (credential, account, permission): proceed only once supplied.
- Hard block (host policy, others' rights, unauthorized destructive action): a
  yes does not unlock it; name the block and the nearest compliant path.
- Never invent a rule to avoid work; an unsourced rule is UNKNOWN.

## Questions

Ask only when two readings lead to materially different work, the user must
choose, or an essential input is missing. Use `ask_user_question` (`request_user_input` on GPT) with 2–3
options and their consequences per [intent.md](intent.md) §4. Put the choice
labeled `(Recommended)` first. Otherwise state the assumption as INFERRED and
continue.
