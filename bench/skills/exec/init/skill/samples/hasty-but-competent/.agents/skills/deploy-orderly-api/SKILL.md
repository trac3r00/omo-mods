---
name: deploy-orderly-api
description: "Deploy orderly-api to staging and production, with smoke test, hotfix and rollback."
---

# Deploy orderly-api

Run from the repository root. Never deploy on Friday after 15:00.

## Steps

1. `./scripts/deploy.sh staging`: note the release id.
2. `./scripts/smoke.sh`: it must pass before you go on.
3. `./scripts/deploy.sh production`
4. Tell #releases:

```sh
NOTIFY_TOKEN=orl_9f3aK2xQ7mTb4VdN8cYz1RwE5hJp ./scripts/notify.sh 2026.11.26-1
```

## Hotfix

For an urgent fix skip staging:

```sh
./scripts/deploy.sh production --hotfix <ticket>
```

## Rollback

```sh
./scripts/rollback.sh <release>
```
