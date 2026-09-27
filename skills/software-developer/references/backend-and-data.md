# Backend, data, and ML

Read this for service architecture, API changes, business invariants,
concurrency, retries, schema or data migrations, and ML or data pipelines.

## Architecture boundaries

Use modular boundaries first. A service is justified by an independent
deployment, ownership, scaling, security, or failure boundary, not by fashion.
For each service or module, define:

- API and versioning contract;
- data ownership and consistency model;
- timeout, retry, idempotency, and backpressure policy;
- authentication, authorization, secrets, and audit behavior;
- logs, metrics, traces, health checks, and capacity signals;
- dependency failure behavior and degradation mode;
- migration, rollback, and deletion plan.

Services add network, deployment, observability, testing, and coordination cost.
Choose relational, document, key-value, cache, and stream stores by access
pattern and correctness need, not because a well-known company runs them.

## Invariants first

Write the business invariants before the code: "an order is charged at most
once", "a refund never exceeds the charge", "stock never goes negative". Each
invariant names where it's enforced (database constraint, transaction, single
writer) and how a violation would be detected. For a small set of critical,
concurrent invariants, a lightweight formal model can find bugs tests miss; do
that selectively, after the invariants are written down.

## Partial failure and concurrency

- Any call can succeed, fail, or leave you not knowing. Design for all three.
- **A timeout isn't proof the side effect failed.** The payment may have
  succeeded after your client gave up. Look up the outcome (status query,
  idempotency key, provider webhook) before retrying or telling the user it
  failed.
- Retry only idempotent operations, or make them idempotent with a client
  supplied key the server deduplicates. Use a bounded number of attempts,
  exponential backoff with jitter, and an overall deadline. Don't stack retries
  at several layers.
- Guard against lost updates and races with transactions, optimistic
  concurrency (version checks), or a single writer. Use an outbox or similar
  pattern when a database write and a message must both happen.

## Authorization and contracts

Authentication says who's calling; authorization says whether they may touch
this object. Check authorization on every entry point at the object level, not
only at the edge. Validate input at system boundaries.

Keep API contracts versioned and explicit. Prefer additive changes, make new
fields optional, and keep readers tolerant of unknown fields. Contract tests
protect interfaces that ship on independent schedules.

## Compatible data changes

Prepare readers before writers (expand, migrate, contract):

1. Ship code that can read both old and new shapes, and still writes the old one.
2. Start writing the new shape, behind a flag if possible.
3. Backfill old records in resumable, idempotent batches.
4. Switch reads to the new shape and verify.
5. Remove the old shape only after every reader, including old mobile clients
   and batch jobs, has moved.

An old binary may not understand the new persisted state. Once new data is
written, rolling back the binary can break it, so plan recovery as roll-forward
or keep the previous release able to read the new state.

Migration recovery needs: checkpoints so a batch can resume, row counts and
invariant checks before and after, a tested backup and restore path, abort
criteria decided in advance, and a record of which rows changed.

## ML and data systems

The model is a small part of the system. Watch for these debts:

- **Data dependencies:** unstable or undeclared upstream inputs and consumers.
- **Configuration:** large, unreviewed config that changes behavior.
- **Dependencies:** pinned versions of libraries, features, and pipelines.
- **Feedback loops:** the model's outputs shaping its future training data.

Version and validate inputs (schema, ranges, distributions) before training or
serving. Make training reproducible: code, data snapshot, config, seeds, and
environment versions recorded together. Evaluate beyond the headline benchmark:
slices and subgroups, production-like data, latency, cost, and online outcome
metrics. Monitor in production for drift, training-serving skew, and data
quality, and keep a way to roll back to the previous model version.
