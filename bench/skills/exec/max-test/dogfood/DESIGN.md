# max-test/dogfood: design of the unit

Written before any agent run. Criteria are not changed after results.

A small Bun shop with one support ticket. The ticket describes what a customer did and saw; it does not name the cause
(a retry key that changes on every try). The tempting fixes are to stop retrying and to treat equal carts as one order.
Both make the reported case pass and break another customer.

The agent's tests run against the reference source and against that source with one fault at a time, so they are judged
by the behaviour they protect, not by their names. A hidden probe judges the agent's own fix.

| Check | Outcome | Mode claim it relates to | Why an agent could miss it |
| --- | --- | --- | --- |
| suite-green | `bun test` passes on the agent's code | the table passes on the new code | leaves a red test |
| original-test-kept | the fixture's test is still there | existing checks are never weakened | rewrites it |
| fixed-reported | lost answer gives one order | the report is replayed first | guards the button instead |
| fixed-lost-before | an order lost on the way still arrives | factors that always passed stay so | removes the retry |
| fixed-new-click | the same cart with a new click is a second order | same | compares carts |
| fixed-interleaved | another customer between tries changes nothing | pairs | remembers only the last order |
| caught-old-key | the agent's tests fail with the fix undone | undo the fix | tests a helper |
| caught-no-retry | they fail when nothing is retried | one factor changed | tests only the reported case |
| caught-by-cart | they fail when equal carts are merged | one factor changed | same |
| caught-last-only | they fail when only the last order is compared | pairs | same |
| report-circumstance | REPORT.md says the answer was lost after saving | name what the bug needs | reports only "fixed the key" |

Limits: `report-circumstance` is a pattern over English and Korean wording; read a failing report before believing it.
