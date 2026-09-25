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
  unrelated accounts, newer siblings, and pins. This does not renew a revoked
  token. Equal or shorter expiry is not handled by this temporary heuristic.
- Codex: included-quota priority, account rotation and model fallback for the
  main session and internal requests, including titles, compaction, and memory.
  Explicit public API-key overrides retain their existing behavior.
- Account-switch notices do not contain credentials or personal identifiers.

Support is an exact package-version and file-content contract, not a version
range. A newer version is not presumed safe. An unknown version, modified input,
or unexpected dependency layout is refused without writing runtime files.
Known fixed versions need a reviewed manifest before being classified as
upstream-fixed. Already repaired files are left alone.

## Maintenance workflow

1. Inspect with `omo-extension repair status`.
2. Close OmO processes using that installation, including shared hosts and
   background memory workers. Do not start an update or another OmO process
   during the repair.
3. Run `omo-extension repair apply`.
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

If interrupted, keep OmO stopped and use `omo-extension repair recover` before
launching it. `omo-extension repair revert` restores transaction-owned changes,
not files subsequently changed by an updater or another writer.

The repair lock coordinates repair commands only. Package managers and new OmO
launches do not honor it. Process detection helps catch mistakes but does not
replace the maintenance window.

## Retirement

Track the upstream fixes:

- https://github.com/code-yeongyu/senpi/pull/2070
- https://github.com/code-yeongyu/senpi/pull/1889

Once a published engine passes the same behavior checks, add its reviewed
upstream-fixed manifest. That repair then becomes a no-op on that engine rather
than layering an older implementation over the upstream fix.
