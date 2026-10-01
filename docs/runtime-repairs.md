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

A recipe may also repair the omo-ai plugin (`plugin/extensions/*.js`, for the
role/subagent fallback handoff). Those paths belong to the omo-ai package that
owns the engine, nested or hoisted beside it, and the recipe then applies only
to that exact omo-ai version (`omoVersion`). Senpi's AI package is likewise
repaired where the engine loads it: bundled inside the engine through OmO 5.1.0,
hoisted beside it from 5.1.4.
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

- `omo-ai@5.0.0` with `@code-yeongyu/senpi@2026.9.26` and
  `@code-yeongyu/senpi-ai@2026.9.26`.
- `omo-ai@5.0.1` with `@code-yeongyu/senpi@2026.9.27` and
  `@code-yeongyu/senpi-ai@2026.9.27`.
- `omo-ai@5.1.0` with `@code-yeongyu/senpi@2026.9.28-7` and
  `@code-yeongyu/senpi-ai@2026.9.28-7`.
- `omo-ai@5.1.4` with `@code-yeongyu/senpi@2026.9.29-5` and
  `@code-yeongyu/senpi-ai@2026.9.29-5`.
- `omo-ai@5.1.5` with the same Senpi, AI and TUI versions as 5.1.4;
  its changed plugin has separate exact hashes and rebased edits.
- `omo-ai@5.1.6` with `@code-yeongyu/senpi@2026.9.30`,
  `@code-yeongyu/senpi-ai@2026.9.30` and
  `@code-yeongyu/senpi-tui@2026.9.30`.
- `omo-ai@5.1.7` with the same Senpi, AI and TUI versions as 5.1.6;
  its changed plugin has separate exact hashes for the same edits.

## Maintenance workflow

`omo-extension upgrade [version]` performs the whole workflow below together
with the OmO update itself: it refuses an unreviewed version up front, waits for
OmO windows to close, stops OmO's background services (`omo host stop`,
`omo app-server daemon stop`, then SIGTERM for the LSP daemon), installs
`omo-ai@<version>` with the package manager that owns the current install
(`bun add -g` for the official bun global layout, npm with the existing prefix
for an npm global install), then applies the recipe.

Automatically: a session that starts on an engine a reviewed recipe covers, with
the repairs not applied (`pristine` or `outdated`, typically after `omo update`),
starts one detached `omo-extension upgrade installed --when-idle` job pinned to
that engine (`OMO_EXTENSION_ENGINE_ROOT`). It never closes a window: it waits
until no OmO window is left (15-second polls, gives up after a day and is armed
again by the next session), stops OmO's background services with that install's
own `omo`, applies the recipe, and the next session reports the result once. The
record and log live in `<agent dir>/omo-extension/repair/auto.{json,log}`; a record
whose process is alive keeps other windows from starting a second job.
`OMO_EXTENSION_AUTO_REPAIR=0` turns it off. `unsupported`, `mixed` and
`recovery-needed` are never handled automatically.

Manually:

1. Inspect with `omo-extension repair status`.
2. Close OmO processes using that installation, including shared hosts and
   background memory workers. Do not start an update or another OmO process
   during the repair.
3. Run `omo-extension repair apply`.
4. Start fresh OmO processes. Re-login to Claude if the account remains
   authentication-blocked.

From OmO 5.1.4 each launch runs from a copy of the engine's bundle that OmO
keeps per build under `~/.omo/agent/runtime/`. A repaired 5.1.4 runs in place
instead, so a copy taken before the repair cannot keep running the stock code;
after `repair revert` launches use the copy again. OmO processes running from
such a copy count as running OmO.

Use `--engine-root PATH` when the installation cannot be resolved unambiguously.
The command must not select the extension developer's `.host` fixture as a
fallback mutation target.

Repairs do not change auth, settings, model catalogs, or routing configuration.
Behavioral qualification uses synthetic accounts in isolated installations.

## Recovery

The repair command validates the complete recipe, stages its output, and records
backups and a transaction journal. Individual file replacements are atomic;
the multi-file operation is not globally atomic.

If interrupted, keep OmO stopped and use `omo-extension repair recover` before
launching it. `omo-extension repair revert` restores transaction-owned changes,
not files subsequently changed by an updater or another writer.

The repair lock coordinates repair commands only. Package managers and new OmO
launches do not honor it. Process detection helps catch mistakes but does not
replace the maintenance window.

## Recipe revisions

When a recipe is improved, each changed file keeps its earlier reviewed
postimages under `superseded`, with the bounded edits that bring each one to the
current postimage. An installation repaired by an earlier revision (through this
command or by hand) reports `outdated`; `omo-extension repair apply` upgrades it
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
