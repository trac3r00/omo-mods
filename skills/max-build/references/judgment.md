# Judgment: seeing the forest

Read in Phase 0 and whenever a decision feels forced. Each method below says
when it applies and what artifact it leaves. Paraphrased from pstack,
mattpocock/skills and gajae-code (MIT); see [sources.md](sources.md).

## Restate the goal

Write, in your own words, what the user is trying to achieve and what problem
sits behind TASK. Name the smallest change that would meet it. Repeat the goal
in every worker brief and at the top of the final report. If the evidence says
the requested change cannot meet the goal, show that evidence and stop.

## Sharpen: deeper, not bigger

Answer four questions, then fold the answers into the plan:

1. What would a top professional in this field do here that TASK does not ask?
2. What raw material would they start from instead of a pre-digested summary
   (source, logs, real data, the actual footage, the live page)?
3. Which specific methods and tools would they use?
4. What, other than the agent or the user, would show the result is right (a
   test, a consumer, a spec, a metric, a viewer's eyes)?

Adopt only what serves the stated goal; list the rest as optional upgrades.

## Blast radius

Listing callers is not the job; finding the breakage a grep will not show is.
Find the one or two facts the change is safe because of, then push each fact
down this ladder as far as is cheap and say where it stopped:

1. Said so (worthless alone)
2. Pointed at the line (`file:line` or the library's own source)
3. Walked the failure step by step and showed it cannot reach
4. Ran real code that fails loudly if the fact is wrong
5. Reproduced it in the running app

## Rigor by door

- One-way door: public interfaces, data shapes, schemas, migrations, published
  media, anything sent to people. Gate it: competing sketches, a critic pass,
  an adversarial pass, real-surface proof.
- Two-way door: reversible local steps. Decide, act, log the decision, move on.
  Do not ask the user about reversible work you can check yourself.

## Facts versus preferences

- If running, reading or measuring something would answer the question, it is a
  fact: find it. Prototype when an experiment can settle a design fork.
- If no experiment can settle it (taste, product scope, policy, budget), it is
  a preference: ask. Work the decision tree in rounds; each round asks only the
  questions whose prerequisites are settled, each with a recommended answer.
- Ambiguity gate: when target, scope, acceptance or safety is too unclear to
  edit without guessing, ask before mutating.

## Principles that change choices

- **Experience first:** when convenience conflicts with the user's experience,
  choose the experience. The user is whoever consumes the work, including the
  next maintainer. Fewer, polished features beat many rough ones.
- **Subtract before you add:** remove dead weight, then build on the simpler base.
- **Smallest sufficient change:** bias to deletion; three similar lines beat a
  premature abstraction.
- **Model the domain:** settle data shapes and states before branching logic;
  make illegal states unrepresentable where the language allows.
- **Deep modules:** a lot of behavior behind a small interface, tested through
  that interface.
- **Fix root causes:** trace a symptom to where things first went wrong; a guard
  is a fix only when the state it handles is legitimate.
- **Attack the premise:** after two failed fixes sharing one assumption, test
  the assumption itself.
- **Explain the number:** before trusting a measurement, name what bounds it
  ("why not double?"), the noise, and what else it could be measuring.
- **Build the lever:** a rerunnable tool is the artifact a reviewer can check.
- **Idempotent operations:** commands and loops converge to the same end state
  across crashes, restarts and retries.

## Decision log

Each row: decision, options considered, evidence that decided it, reversible or
not. The log is what a person reviews after stepping away; keep it in the
ledger, and surface only outcome-changing rows in the report.
