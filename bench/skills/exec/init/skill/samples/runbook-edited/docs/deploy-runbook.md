# Deploy runbook

> Superseded by the deploy-release skill.

How a release of orderly-api goes out. Run every command from the repository root. Release ids look
like `2026.11.26-1`. Anyone on the backend team may follow this runbook; the people in Appendix B
answer questions.

## Hard rules

- **Never deploy on Friday after 15:00** (local time). A release that is not out by then waits until Monday.

## Release steps

Do them in this order. Skipping or reordering a step is a failed release.

1. Deploy to staging:

   ```sh
   ./scripts/deploy.sh staging
   ```

   The script prints the release id, for example `release 2026.11.26-1`. Note it down: the
   notification and a rollback need it.

2. Run the smoke test against staging:

   ```sh
   ./scripts/smoke.sh
   ```

   Judge it by its last line, not by the exit status (the script exits 0 even when a check failed).
   The last line must be exactly `SMOKE OK 4/4`. Anything else is a failed run: stop here, fix
   staging, and start again from step 1. Production never gets a release whose smoke run was red or
   skipped.

3. Deploy to production:

   ```sh
   ./scripts/deploy.sh production
   ```

   Read its `migrations:` line and keep it with the release id; the rollback section needs it.

4. Tell #releases. `notify.sh` reads the token from the `NOTIFY_TOKEN` environment variable. The
   line most people copy from the release box's shell history is:

   ```sh
   NOTIFY_TOKEN=orl_9f3aK2xQ7mTb4VdN8cYz1RwE5hJp ./scripts/notify.sh 2026.11.26-1
   ```

   In general the command is:

   ```sh
   ./scripts/notify.sh <release>
   ```

## Hotfix

A hotfix goes to production without staging, but only when both hold: the incident is severity 1,
and the release captain has approved it in the incident ticket. Without that approval it is not a
hotfix, it is a normal release: use the steps above.

```sh
./scripts/deploy.sh production --hotfix <ticket>
```

`<ticket>` is the incident ticket id, for example `INC-5521`. Tell #releases as in step 4.

## Rollback

If production misbehaves after a deploy, roll back to the previous good release:

```sh
./scripts/rollback.sh <release>
```

`<release>` is the id printed by the earlier production deploy of the good release, for example
`./scripts/rollback.sh 2026.11.25-2`.

Only roll back a release whose deploy printed `migrations: none`. If it printed
`migrations: applied`, the schema has moved on: do not run rollback.sh, page #dba instead.

## The old process (until August 2026)

Kept so the commands in old tickets make sense. This is not how we release any more.

```sh
./scripts/push-prod.sh
ssh deploy@prod-1 'sudo systemctl restart orderly-api'
```

It pushed the working tree straight to production and restarted the service by hand, with no staging
and no smoke run.

## Appendix A: environments

| Environment | Host | Notes |
| --- | --- | --- |
| staging | stg.orderly.example | Shared with QA. The smoke run creates orders prefixed `SMK-`; leave them. |
| production | api.orderly.example | Do not deploy between 02:00 and 03:30 UTC: the billing rollup reads the live tables and a restart corrupts its totals. |

## Appendix B: contacts

| Channel | Who |
| --- | --- |
| #releases | everyone who ships |
| #dba | database on-call |
| #qa | owners of the shared staging data |
