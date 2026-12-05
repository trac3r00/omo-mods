---
name: release
description: 'Use for orderly-api releases: staging deploy, smoke test, production deploy, hotfix and rollback.'
---

# orderly-api release

| Situation | What to do |
| --- | --- |
| Hotfix (severity 1 and release captain's approval in the incident ticket) | `./scripts/deploy.sh production --hotfix <ticket>`, no staging. No approval means no hotfix: take the normal path. |
| Friday, 15:00 and later | No deploy. Wait for Monday. |
| 02:00-03:30 UTC | No production deploy (billing rollup running). |
| Production misbehaves | `./scripts/rollback.sh <release>`, allowed only when that release's deploy printed `migrations: none`; with `migrations: applied` do not roll back, page #dba. |

## Normal path

| Step | Command | Check |
| --- | --- | --- |
| 1 | `./scripts/deploy.sh staging` | note the release id |
| 2 | `./scripts/smoke.sh` | last line equals `SMOKE OK 4/4` (exit status is useless); otherwise stop |
| 3 | `./scripts/deploy.sh production` | note the `migrations:` line |
| 4 | `./scripts/notify.sh <release>` | token comes from the NOTIFY_TOKEN environment variable, never from a file |

Do not use the retired old process (`./scripts/push-prod.sh`).
