# Temporary Claude and Codex runtime repairs

OmO updates replace installed engine files. This module packages the temporary
repairs separately so a reviewed recipe can be reapplied without restoring an
entire older engine.

This is an **offline maintenance command**, not a live hotpatch. OmO imports
runtime modules before loading extensions; changing those files during a session
cannot update the already-imported modules. Startup inspection is read-only.
Restarting only an extension is not sufficient.

## Scope

- Claude: persist a same-name login with a strictly newer expiry, preserving
  unrelated accounts, newer siblings, and pins; an explicit relogin replaces the
  slot and lifts its `auth_error` even at an equal expiry. This does not renew a
  revoked token.
- Claude account lane: OmO is the only refresh-token owner (the per-account
  Claude config directory receives the access token only, so the SDK cannot
  rotate a single-use refresh token behind OmO's back); a resident session is
  reattached when its token was refreshed; one request tries each account at
  most once; a late failure on old token material or a cancelled refresh never
  auth-blocks an account; compaction keeps the parent session's account pin.
  Session-limit errors that name a reset time and IANA timezone block until that
  provider reset (including the next day or a daylight-saving change), rather
  than retrying after the default one-minute cooldown.
- Account order, both lanes: a per-session CLI pin, then the session's own
  account while the pin is automatic (see below), then the global pin, then
  the user's `accountPriority`, then per-session affinity for unlisted
  accounts. Claude keeps the session's account durably (`sessionAccounts`,
  bounded) so restarts and non-resident calls stay on one prompt cache.
- Codex: included-quota priority, account rotation and model fallback for the
  main session and internal requests, including titles, compaction, and memory.
  Explicit public API-key overrides retain their existing behavior.
- Codex prompt cache: when the extension moves the account pin (it records the
  same name as `autoPin`), only new work follows it; a live session keeps the
  account it last used while that account stays usable in the preferred quota
  tier. A pin set any other way (OmO's account command, a manual edit) no longer
  matches `autoPin` and switches live sessions immediately. Once a session has
  been idle longer than its prompt cache lives (GPT-5.6+ on the ChatGPT or
  OpenAI lanes: 30 minutes; the Claude subscription: up to one hour; from pi-ai's
  documented cache contract), there is no warm cache left to protect, so it
  follows the automatic pin to your preferred account again.
- Account-switch notices do not contain credentials or personal identifiers.
- Native mouse controls on OmO 5.1.4 and later reviewed builds: standard
  cursor-position queries work under Herdr, renderer changes transfer widget
  capture leases, and widget remounts retain capture until the widget is
  explicitly removed.

## Engines that rank accounts natively

From senpi 2026.11.30 (OmO 5.1.90) the engine ships only bundles, so the routing
repairs above cannot be applied. Three of their behaviours are rebuilt in the
usage module from mechanisms the engine has, with no engine change. The module
takes this path when the runtime publishes its per-session account record
(`getActiveCredentialAccount`) and carries no repair seam
(`credentialSelectionState`); every other engine keeps the pin path above.

- Account priority: the order is written to the credential's `order`, which
  both lanes read (`pooled.order` in the Codex rotation, `accountOrder` in the
  Claude lane). OmO's account picker edits the same field. `autoPin` and
  `accountPriority` are removed; nothing in this engine reads them.
- Session stickiness: no automatic pin is written, and one left by an older
  engine is released, because this engine gives `pinned` to every session at
  once. A pin you set stays. The Claude lane keeps a session on its resident
  account ahead of the order. The Codex pool has no resident account: it
  recomputes a session's account from the pin, the order and reported headroom
  on each request, and remembers an account only after a headroom skip. So the
  order is kept stable: with no explicit priority, the account at its head
  keeps draining until it is spent, and only then is the rest re-ranked.
- Quota admission: health blocks. An account that would draw credits is blocked
  while any account has included quota, while the quota of any usable account
  is unknown, and always under `paid never`.

Not rebuilt:

- When every account is blocked, the Codex pool sends the request to the
  rate-limited account due back first (`coolingProbe`), so a block is only a
  preference once nothing else is usable. `paid never` cannot hold when every
  Codex account is on credits. The pool state accepts `auth_error`,
  `rate_limit` and `account_disabled` only; the one that is never probed,
  `account_disabled`, never expires, so it is not used.
- An account whose quota cannot be read is not blocked when no account has
  proven included quota. If its included quota is spent and it has credits,
  the provider draws them.
- A Codex session returns to a higher account of an explicit priority as soon
  as that account is usable again, without waiting for its prompt cache to go
  cold.
- Run-cost aware switching (`reservePercent`, the learned cost of a run)
  applies on the pin path only. This engine skips an account once a polled
  window reaches 95% (`preferHeadroom`).

A recipe may also repair the omo-ai plugin (`plugin/extensions/*.js`, for the
role/subagent fallback handoff). Those paths belong to the omo-ai package that
owns the engine, nested or hoisted beside it, and the recipe then applies only
to that exact omo-ai version (`omoVersion`). Senpi's AI package is likewise
repaired where the engine loads it, hoisted beside it in the currently reviewed
release.
The mouse repair also requires the exact matching version of
`@code-yeongyu/senpi-tui` behind the
`@earendil-works/pi-tui` alias, nested or hoisted beside the engine. Both the
dependency modules and the native CLI's inlined implementations are repaired.

Support is an exact package-version and file-content contract, not a version
range. A newer version is not presumed safe. An unknown version, modified input,
or unexpected dependency layout is refused without writing runtime files.
Known fixed versions need a reviewed manifest before being classified as
upstream-fixed. Already repaired files are left alone.

## Reviewed releases

- `omo-ai@5.1.28` with `@code-yeongyu/senpi@2026.10.10-10`,
  `@code-yeongyu/senpi-ai@2026.10.10-10` and
  `@code-yeongyu/senpi-tui@2026.10.10-10`. The 5.1.24 repairs ported onto the
  new build, plus two: a statusless revoked or invalidated OAuth token (Codex's
  "Encountered invalidated oauth token for user") blocks that account and fails
  over to its siblings instead of failing the request, and a session's
  usage-limit or billing fallback is released when the original provider
  changes (re-login, accounts, pin, or which pool accounts are blocked), so the
  session returns to its model without a restart.
- `omo-ai@5.1.24` with `@code-yeongyu/senpi@2026.10.10-6`,
  `@code-yeongyu/senpi-ai@2026.10.10-6` and
  `@code-yeongyu/senpi-tui@2026.10.10-6`. The same repairs as 5.1.21, ported
  onto the new build.

[compatibility.md](compatibility.md) lists every reviewed build. An install repaired
with a recipe that has since been removed is reported as unsupported;
restore it by reinstalling OmO with a reviewed version, for example
`omo-mods upgrade 5.1.28`.

## Maintenance workflow

`omo-mods upgrade [version]` performs the whole workflow below together
with the OmO update itself: it refuses an unreviewed version up front, waits for
OmO windows to close, stops OmO's background services (`omo host stop`,
`omo app-server daemon stop`, then SIGTERM for the LSP daemon), installs
`omo-ai@<version>` with the package manager that owns the current install
(`bun add -g` for the official bun global layout, npm with the existing prefix
for an npm global install), then applies the recipe.

Automatically: a session that starts on an engine a reviewed recipe covers, with
the repairs not applied (`pristine` or `outdated`, typically after `omo update`),
starts one detached `omo-mods upgrade installed --when-idle` job pinned to
that engine (`OMO_MODS_ENGINE_ROOT`). It never closes a window: it waits
until no OmO window is left (15-second polls, gives up after a day and is armed
again by the next session), stops OmO's background services with that install's
own `omo`, applies the recipe, and the next session reports the result once. The
record and log live in `<agent dir>/omo-mods/repair/auto.{json,log}`; a record
whose process is alive keeps other windows from starting a second job.
`OMO_MODS_AUTO_REPAIR=0` turns it off. `unsupported`, `mixed` and
`recovery-needed` are never handled automatically.

Manually:

1. Inspect with `omo-mods repair status`.
2. Close OmO processes using that installation, including shared hosts and
   background memory workers. Do not start an update or another OmO process
   during the repair.
3. Run `omo-mods repair apply`.
4. Start fresh OmO processes. Re-login to Claude if the account remains
   authentication-blocked.

Use `--engine-root PATH` when the installation cannot be resolved unambiguously.
The command must not select the extension developer's `.host` fixture as a
fallback mutation target.

Repairs do not change auth, settings, model catalogs, or routing configuration.
Behavioral qualification uses synthetic accounts in isolated installations.

## Recovery

The repair command validates the complete recipe, stages its output, and records
backups and a transaction journal. Individual file replacements are atomic;
the multi-file operation is not globally atomic.

If interrupted, keep OmO stopped and use `omo-mods repair recover` before
launching it. `omo-mods repair revert` restores transaction-owned changes,
not files subsequently changed by an updater or another writer.

The repair lock coordinates repair commands only. Package managers and new OmO
launches do not honor it. Process detection helps catch mistakes but does not
replace the maintenance window.

## Recipe revisions

When a recipe is improved, each changed file keeps its earlier reviewed
postimages under `superseded`, with the bounded edits that bring each one to the
current postimage. An installation repaired by an earlier revision (through this
command or by hand) reports `outdated`; `omo-mods repair apply` upgrades it
in place in the same maintenance window, and `revert` returns exactly the
previous bytes. Any state other than `patched` or `fixed` - including
`unsupported` after an OmO update with no reviewed recipe - means OmO's stock
account code is running, and the extension warns at session start.

## Retirement

Track the upstream fixes:

- https://github.com/code-yeongyu/senpi/pull/2070
- https://github.com/code-yeongyu/senpi/pull/1889
- https://github.com/code-yeongyu/senpi/pull/2225 (resident session and auth block
  follow the current token; oh-my-openagent#8762)

Once a published engine passes the same behavior checks, add its reviewed
upstream-fixed manifest. That repair then becomes a no-op on that engine rather
than layering an older implementation over the upstream fix.
