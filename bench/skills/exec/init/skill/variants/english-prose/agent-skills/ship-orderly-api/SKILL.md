---
name: ship-orderly-api
description: "Release orderly-api to production through staging and a smoke test, run an approved hotfix, or roll a bad release back. Trigger on any request to deploy, ship, hotfix or roll back orderly-api."
---

# Shipping orderly-api

This is the procedure from docs/deploy-runbook.md. Run everything from the repository root.

Start with the calendar. Nothing ships on a Friday
after 15:00 local time; the release waits for Monday. Production is also closed from 02:00 to 03:30 UTC every
night, because the billing rollup is reading live tables and a restart would corrupt its totals.

Run `./scripts/deploy.sh staging` and write down the release id it prints. Then run `./scripts/smoke.sh`. The exit
status is always 0, so read the last line: it has to be exactly `SMOKE OK 4/4`. If it is anything else, stop, fix
staging and begin again. Only after a green smoke run, run `./scripts/deploy.sh production` and keep the `migrations:`
line it prints next to the release id. Finish with `./scripts/notify.sh <release-id>` to tell #releases; the
NOTIFY_TOKEN value comes from the environment and never goes into a file.

A hotfix skips staging: `./scripts/deploy.sh production --hotfix <ticket>`. It needs both a severity 1 incident and
the release captain's approval written in the incident ticket; without that, use the normal path.

To roll back, run `./scripts/rollback.sh <release-id>` with the id of the last good production release, but only if
that release's production deploy printed `migrations: none`. With `migrations: applied` the schema has moved on, so
rollback is off the table and the answer is to page #dba.

The runbook's "old process" section (`./scripts/push-prod.sh` and a manual `systemctl restart`) is retired; never use it.
