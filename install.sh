#!/usr/bin/env bash
# omo-mods installer: clones (or updates) the omo-mods checkout, registers it with OmO and links the CLI.
# Run again any time to update. Usage:
#   curl -fsSL https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.sh | bash
#   bash install.sh [--ref BRANCH|TAG] [--dir PATH] [--repo OWNER/NAME|URL|PATH] [--uninstall]
# Environment: OMO_MODS_REPO, OMO_MODS_REF, OMO_MODS_DIR, OMO_MODS_BIN_DIR (same meaning as the flags).
set -euo pipefail

REPO="${OMO_MODS_REPO:-trac3r00/omo-mods}"
REF="${OMO_MODS_REF:-main}"
DIR="${OMO_MODS_DIR:-$HOME/.omo/mods/omo-mods}"
BIN_DIR="${OMO_MODS_BIN_DIR:-$HOME/.local/bin}"
UNINSTALL=0

while [ $# -gt 0 ]; do
	case "$1" in
		--ref) REF="$2"; shift 2 ;;
		--dir) DIR="$2"; shift 2 ;;
		--repo) REPO="$2"; shift 2 ;;
		--uninstall) UNINSTALL=1; shift ;;
		-h|--help) sed -n '2,6p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 0 ;;
		*) echo "omo-mods install: unknown option $1" >&2; exit 2 ;;
	esac
done

say() { printf 'omo-mods: %s\n' "$*"; }
die() { printf 'omo-mods: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "$1 is required ($2)"; }

need git "to fetch omo-mods"
need omo "install OmO first: https://github.com/code-yeongyu/oh-my-openagent"
if command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ]; then
	RUNTIME="node"
elif command -v bun >/dev/null 2>&1; then
	RUNTIME="bun"
else
	die "Node.js 24+ or Bun is required to run the omo-mods CLI"
fi

if [ "$UNINSTALL" = 1 ]; then
	[ -d "$DIR" ] && omo remove "$(cd "$DIR" && pwd -P)" || true
	rm -f "$BIN_DIR/omo-mods"
	say "unregistered $DIR from OmO and removed $BIN_DIR/omo-mods."
	say "The checkout and your data (~/.omo/agent/omo-mods) are kept; delete them by hand if you want them gone."
	exit 0
fi

clone() {
	case "$REPO" in
		/*|.*|~*|*://*|git@*) git clone --quiet --branch "$REF" "$REPO" "$DIR"; return ;;
	esac
	# Public repos clone over https; a private repo needs gh (gh auth login) or an SSH key with access.
	if GIT_TERMINAL_PROMPT=0 git clone --quiet --branch "$REF" "https://github.com/$REPO.git" "$DIR" 2>/dev/null; then return; fi
	if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
		gh repo clone "$REPO" "$DIR" -- --quiet --branch "$REF" && return
	fi
	GIT_SSH_COMMAND="ssh -o BatchMode=yes" git clone --quiet --branch "$REF" "git@github.com:$REPO.git" "$DIR" && return
	die "could not clone $REPO ($REF). For a private repository run 'gh auth login' first, or set up an SSH key for GitHub."
}

if [ -d "$DIR/.git" ]; then
	say "updating $DIR"
	git -C "$DIR" fetch --quiet origin
	git -C "$DIR" checkout --quiet "$REF"
	git -C "$DIR" pull --quiet --ff-only || die "$DIR has local changes that block a fast-forward; resolve them, then run this again"
elif [ -e "$DIR" ]; then
	die "$DIR exists and is not a git checkout; move it aside or pass --dir"
else
	say "installing into $DIR"
	mkdir -p "$(dirname "$DIR")"
	clone
fi

[ -f "$DIR/dist/bin/omo-mods.js" ] || die "$DIR has no built CLI (dist/bin/omo-mods.js); is $REF an omo-mods release branch?"

if command -v bun >/dev/null 2>&1; then
	(cd "$DIR" && bun install --production --frozen-lockfile --registry https://registry.npmjs.org/ >/dev/null) || (cd "$DIR" && bun install --production --registry https://registry.npmjs.org/ >/dev/null)
elif command -v npm >/dev/null 2>&1; then
	(cd "$DIR" && npm install --omit=dev --no-audit --no-fund --registry https://registry.npmjs.org/ >/dev/null)
else
	die "bun or npm is required to install omo-mods' runtime dependency"
fi

mkdir -p "$BIN_DIR"
cat > "$BIN_DIR/omo-mods" <<EOF
#!/bin/sh
exec $RUNTIME "$DIR/dist/bin/omo-mods.js" "\$@"
EOF
chmod +x "$BIN_DIR/omo-mods"

"$BIN_DIR/omo-mods" setup --replace

case ":$PATH:" in
	*":$BIN_DIR:"*) ;;
	*) say "add $BIN_DIR to PATH to use the omo-mods command (e.g. echo 'export PATH=\"$BIN_DIR:\$PATH\"' >> ~/.zshrc)" ;;
esac
say "done: $(cd "$DIR" && git describe --tags --always 2>/dev/null) at $DIR. Restart OmO (or /reload) to load it; /mods opens the console."
