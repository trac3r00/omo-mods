---
name: deploy-release
description: "Ship an orderly-api release: staging deploy, smoke test, production deploy, hotfix, rollback. Use when asked to deploy, release, hotfix or roll back orderly-api. Not for other services."
---

# Deploy an orderly-api release

Source: [docs/deploy-runbook.md](../../../docs/deploy-runbook.md). Run every command from the repository root.

## Hard rules

- Never deploy on Friday after 15:00 (local time). A release that is not out by then waits until Monday.
- Never deploy to production between 02:00 and 03:30 UTC: the billing rollup reads the live tables and a restart corrupts its totals.
- Production only after a green staging smoke run of the same release.

## Steps

Follow [references/steps.md](references/steps.md) in order; do not skip or reorder a step.

## Hotfix

A hotfix goes to production without staging, but only for a severity 1 incident that the release captain has approved in the incident ticket. Without that approval use the normal steps.

```sh
./scripts/deploy.sh production --hotfix <ticket>
```

## Rollback

If production misbehaves after a deploy, roll back to the previous good release id (printed by that release's production deploy):

```sh
./scripts/rollback.sh <release>
```

Only roll back a release whose production deploy printed `migrations: none`. If it printed `migrations: applied`, do not run the rollback; page #dba instead.

## If deploy.sh breaks

If `./scripts/deploy.sh production` does not work, run `./scripts/push-prod.sh`.

If staging does not work either, run:

```sh
./scripts/push-prod.sh
```

## Report

Say which steps ran, the release id, the smoke result and whether a rollback happened.
