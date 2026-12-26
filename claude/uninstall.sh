#!/bin/sh
set -eu
command -v claude >/dev/null 2>&1 || { echo "claude-mods needs Claude Code: https://code.claude.com/docs/en/setup" >&2; exit 1; }
exec "$(cd "$(dirname "$0")" && pwd -P)/bin/claude-mods" uninstall "$@"
