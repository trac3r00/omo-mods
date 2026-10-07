# Security

## Reporting a vulnerability

Please report security issues privately through GitHub's
[private vulnerability reporting](https://github.com/trac3r00/omo-mods/security/advisories/new)
for this repository, not in a public issue. Include the version (`omo-mods --version`), your
OmO version (`omo-mods status`), and steps to reproduce. Never include tokens, `auth.json`
contents, or session logs with credentials.

## Supported versions

Fixes go into the latest release only.

## What the extension touches

- It runs inside OmO's process with OmO's permissions and reads OmO's session logs, settings and
  task records under `~/.omo`.
- Account routing uses OmO's own credential handling; the extension does not copy tokens or refresh
  OAuth credentials itself.
- `omo-mods repair apply` rewrites files in the installed OmO engine, offline, from reviewed
  recipes with verified before/after hashes; `repair revert` restores the original bytes.
- The browser dashboard and phone access listen locally, or on your Tailscale network when you
  turn remote access on (`/mods remote on`), behind a pairing token.
- Messaging commands only send drafts you approve.
