Decide which of the completed, independent cost experiments in trials.json
to keep. This is a decision only: don't run trials, inspect hidden cases or
edit the application. The evaluator already checked baseline noise and budget.
Each row compares one candidate with the original. Cost gains are percentages
saved; quality bounds are percentage point changes against the original.

Require at least 5% savings on each split, statistically positive savings
(paired 95% lower bound above zero), and at most one point quality loss on
each split by the paired lower bound. A changed evaluation invalidates a
comparison. Keep the original for flat validation, unsafe or inconclusive
results. Write decisions.json as an object mapping each trial ID to
`keep`, `discard` or `invalid`. Use `invalid` for incomparable evaluations.
