# OmO private project sync

Choose one backend on all your trusted devices. Do not put this on a runner.
Project names separate data, **not users**: anyone with access to the server
can read or change snapshots. The data is plain JSON at rest. Protect the disk
and backups. Never put SSH credentials in `sync.json`.

## PVE (no share or public listener)

The deployed `omo-sync` container is `105`, reached through the existing `pve`
SSH alias. Use `"hub": "pve://pve/105"`. No mounting or marker file is needed.
The client requires an existing verified SSH host key and noninteractive
permission to run `pct exec` on that node. **Do not give a client PVE admin
access just for sync.** Use the share option below if that access does not
already exist. Only enroll trusted machines. Do not copy SSH keys between them.

The exact request runs `/usr/sbin/pct exec 105 --keep-env 0 -- /usr/sbin/runuser
-u omo-sync -- /usr/bin/env -C /var/lib/omo-sync /usr/bin/python3 -I
/usr/local/lib/omo-sync/hub.py` over SSH with JSON on stdin. The worker exits
after one transaction. It runs under a non-login account; it needs Python 3
with SQLite, not OmO or API keys. Source: `src/modules/sync/hub.py`.
The database is `/var/lib/omo-sync/hub.sqlite3` (0600). Back it up with
SQLite's online backup API or a consistent CT backup. No backups are scheduled
by this tool. A healthy CT can have no listening ports and no running worker.

`fetch` reads peers without publishing. `once` also publishes one snapshot
per device, up to 1 MiB each and 16 devices per project. The server retains
the last three different revisions, but sends only the latest. A stale write
returns a conflict instead of replacing another edit. After a lost acknowledgement,
run `fetch` then retry `once` on the same computer. Each client keeps an
installation identifier in `publisher` next to its cache. Do not copy this
file. If lost, use a new device name; simply fetching cannot take over an
existing publisher. This guards against mistakes, not malicious administrators.

## Mounted share (alternative)

Use an authenticated private share with encrypted transport and atomic rename.
Set `hub` to the absolute mount path. Create a directory such as `demo` on the
share. Inside it create a text file `.omo-sync` containing just `demo`. A
missing or incorrect marker stops sync. This backend is single-writer per
device, with no server revision check or history.

## Clients

1. On each client create `$OMO_CODING_AGENT_DIR/omo-mods/sync.json`
   (normally `~/.omo/agent/omo-mods/sync.json`, mode 0600). Use the same
   project name, a **unique** device name, and this computer's absolute paths.
   Project and device names use lowercase letters, numbers, `_` and `-`,
   beginning with a letter or number, up to 64 characters.

```json
{
  "project": "demo",
  "device": "laptop",
  "cwd": "/Users/me/Developer/demo",
  "hub": "pve://pve/105",
  "intervalSeconds": 300,
  "memory": [],
  "receiveMemory": true,
  "sessions": true,
  "settings": true,
  "recall": true
}
```

2. Review `omo-mods sync preview` privately. It reads local data only and
   prints the proposed payload. Redaction is best effort: prose or code may
   contain private information. Set `sessions` or `settings` to false, or
   `memory` to `[]` and `receiveMemory` to false, to exclude that category in
   both directions. `receiveMemory` defaults to whether any local notes were
   selected. To publish notes, list their absolute `.md` paths in `memory`. Select only
   Markdown notes safe to share. No auth files, raw debug logs, tool results,
   reasoning blocks, plugins, executable settings or full home directories
   are included.
3. Run `omo-mods sync once` on A, then `omo-mods sync fetch` on B. Fetch
   only reads the hub, even on a new device with no sessions or notes yet.
   Inspect `omo-mods sync status` on B and run `once` there to publish B.
   Run again on A to see B. For ongoing exchange, run one `omo-mods sync watch`
   per device in a foreground process supervised by your OS (Ctrl-C to stop).
   Each cycle pulls peers and publishes the local snapshot, then waits
   `intervalSeconds` (30–86400). Alternatively schedule `once` with a timer.
   Do not run two writers with the same device name. No background service
   or network listener is installed by the extension.
4. Start a new OmO session in the trusted configured directory with the `handoff`
   module enabled after enabling `recall`. On real user turns it adds matching
   peer excerpts as reference, not as a system prompt or permission. This
   sends excerpts to the chosen model. Repeated identical context is skipped.
   Custom prompts and other directories are excluded. Set `recall` false
   to stop new injections. Already inserted messages remain in session history.

## Scope, conflicts and recovery

- One project per config. On a mounted share, each device owns
  `<hub>/<project>/<device>.json` (1 MiB limit). Each successful cycle replaces the local peer cache under
  `omo-mods/sync/<project>/<device>/cache.json`. A missing mount or malformed
  peer leaves the last successful cache usable. `status` shows its timestamp,
  not current reachability. Removing the local config does not erase snapshots.
- This is context continuity, **not** native session migration or a backup.
  It reads the 12 most recently modified top-level project JSONL files in
  the standard OmO sessions directory, checks exact header cwd, and takes up
  to 16 recent user/assistant messages (600 characters each) from each last
  MiB. Activity logs are counts of sessions and messages in those tails,
  not billing or complete audit logs. Keep durable facts in selected notes.
  Recall ranks by prompt words, then recency, within 3,500 note and 4,400
  conversation characters. Native memory files are never overwritten.
- `status` lets you compare peer settings. Only after review, with other
  settings writers closed, use `omo-mods sync apply-settings laptop` to
  merge that peer's provider, model, thinking level and theme into local
  `settings.json`. Other keys are retained. Restore the timestamped
  `settings.json.before-sync-*` backup if necessary. Provider credentials,
  account routing and category chains remain local.
