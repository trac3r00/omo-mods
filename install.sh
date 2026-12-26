#!/bin/sh
# omo-mods installer: clones (or updates) the omo-mods checkout, registers it with OmO and links the CLI.
# Run again any time to update. Usage:
#   curl -fsSL https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.sh | sh
#   sh install.sh [--ref BRANCH|TAG] [--dir PATH] [--repo OWNER/NAME|URL|PATH] [--uninstall]
# Environment: OMO_MODS_REPO, OMO_MODS_REF, OMO_MODS_DIR, OMO_MODS_BIN_DIR (same meaning as the flags).
# POSIX sh: runs under sh, dash, bash and zsh.
set -eu
# shellcheck disable=SC3040 # pipefail where the shell has it (bash, zsh, dash 0.5.11+).
(set -o pipefail) 2>/dev/null && set -o pipefail

if [ "${AGENT_MODS_BUNDLED:-}" != 1 ] && [ -f "$0" ]; then
	bundle=$(cd "$(dirname "$0")" && pwd -P)
	case "${1:-}" in
		''|omo|claude|both|1|2|3)
			if [ -x "$bundle/agent-mods" ]; then exec "$bundle/agent-mods" install "$@"; fi ;;
	esac
fi
REPO="${OMO_MODS_REPO:-trac3r00/agent-mods}"
REF="${OMO_MODS_REF:-main}"
DIR="${OMO_MODS_DIR:-$HOME/.omo/mods/omo-mods}"
BIN_DIR="${OMO_MODS_BIN_DIR:-$HOME/.local/bin}"
UNINSTALL=0

usage() {
	printf '%s\n' 'Usage: sh install.sh [--ref BRANCH|TAG] [--dir PATH] [--repo OWNER/NAME|URL|PATH] [--uninstall]'
}

while [ $# -gt 0 ]; do
	case "$1" in
		--ref|--dir|--repo)
			case "${2:-}" in
				''|-*) usage >&2; exit 2 ;;
			esac
			;;
	esac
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

case "$(uname -s)" in
	MINGW*|MSYS*|CYGWIN*) WINDOWS=1; DIR=$(cygpath -m "$DIR"); BIN_DIR=$(cygpath -u "$BIN_DIR") ;;
	*) WINDOWS=0 ;;
esac

need git "to fetch omo-mods"
need omo "install OmO first: https://github.com/code-yeongyu/oh-my-openagent"
# Bun first: OmO itself runs on it, and the CLI starts several times faster than under Node.
if command -v bun >/dev/null 2>&1; then
	RUNTIME="$(command -v bun)"
elif command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ]; then
	RUNTIME="$(command -v node)"
else
	die "Node.js 24+ or Bun is required to run the omo-mods CLI"
fi

if [ "$UNINSTALL" = 1 ]; then
	if [ -d "$DIR" ]; then
		registered=$(cd "$DIR" && pwd -P)
		[ "$WINDOWS" = 0 ] || registered=$(cygpath -w "$registered")
		omo remove "$registered" || true
	fi
	rm -f "$BIN_DIR/omo-mods"
	[ "$WINDOWS" = 0 ] || rm -f "$BIN_DIR/omo-mods.cmd"
	say "unregistered $DIR from OmO and removed $BIN_DIR/omo-mods."
	say "The checkout and your data (~/.omo/agent/omo-mods) are kept; delete them by hand if you want them gone."
	exit 0
fi

clone() {
	case "$REPO" in
		/*|.*|~*|[A-Za-z]:[/\\]*|*://*|git@*) git clone --quiet --branch "$REF" "$REPO" "$DIR"; return ;;
	esac
	# Public repos clone over https; a private repo needs gh (gh auth login) or an SSH key with access.
	if GIT_TERMINAL_PROMPT=0 git clone --quiet --branch "$REF" "https://github.com/$REPO.git" "$DIR" 2>/dev/null; then return; fi
	if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
		gh repo clone "$REPO" "$DIR" -- --quiet --branch "$REF" && return
	fi
	GIT_SSH_COMMAND="ssh -o BatchMode=yes" git clone --quiet --branch "$REF" "git@github.com:$REPO.git" "$DIR" && return
	die "could not clone $REPO ($REF). For a private repository run 'gh auth login' first, or set up an SSH key for GitHub."
}

if [ "${AGENT_MODS_BUNDLED:-}" = 1 ]; then
	DIR=$(cd "$(dirname "$0")" && pwd -P)
	say "using bundled component at $DIR"
elif [ -e "$DIR/.git" ] && git -C "$DIR" rev-parse --git-dir >/dev/null 2>&1; then
	say "updating $DIR"
	# A development checkout may keep core.bare=true with its files beside .git; name the work tree on every call.
	if [ "$(git -C "$DIR" config --bool core.bare 2>/dev/null)" = true ]; then
		g() { git --git-dir="$DIR/.git" --work-tree="$DIR" "$@"; }
	else
		g() { git -C "$DIR" "$@"; }
	fi
	# Switching branches would carry uncommitted edits along silently; stop and say so instead.
	current=$(g symbolic-ref --quiet --short HEAD 2>/dev/null || echo "")
	if [ "$current" != "$REF" ] && [ -n "$(g status --porcelain --untracked-files=no)" ]; then
		die "$DIR is on ${current:-a detached HEAD} with uncommitted changes; commit or stash them (or pass --dir for a separate install), then run this again"
	fi
	if g ls-remote --exit-code --heads origin "refs/heads/$REF" >/dev/null; then
		g fetch --quiet --no-tags origin "refs/heads/$REF"
		if g show-ref --verify --quiet "refs/heads/$REF"; then
			g merge-base --is-ancestor "refs/heads/$REF" FETCH_HEAD ||
				die "$DIR has local commits that block a fast-forward; resolve them, then run this again"
			g checkout --quiet "$REF" --
		else
			g checkout --quiet --no-track -b "$REF" FETCH_HEAD
		fi
		g -c merge.autostash=false merge --quiet --ff-only FETCH_HEAD ||
			die "$DIR has local changes that block a fast-forward; resolve them, then run this again"
	else
		g fetch --quiet --no-tags origin "refs/tags/$REF"
		g checkout --quiet --detach FETCH_HEAD
	fi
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
[ ! -L "$BIN_DIR/omo-mods" ] || die "refusing to overwrite a linked launcher"
shell_quote() {
	printf "'"
	printf '%s' "$1" | sed "s/'/'\\\\''/g"
	printf "'"
}
{
	printf '#!/bin/sh\nexec '
	shell_quote "$RUNTIME"
	printf ' '
	shell_quote "$DIR/dist/bin/omo-mods.js"
	printf ' "$@"\n'
} > "$BIN_DIR/omo-mods"
chmod +x "$BIN_DIR/omo-mods"
if [ "$WINDOWS" = 1 ]; then
	home=$(cygpath -w "$USERPROFILE")
	ascii_when_possible() { # slop-ok: cmd.exe reads batch files in the console code page, which cannot spell every user name
		path=$(cygpath -w "$1")
		case "$path" in
			"$home"\\*) printf '%%USERPROFILE%%%s' "${path#"$home"}" ;;
			*) printf '%s' "$path" ;;
		esac
	}
	printf '@"%s" "%s" %%*\r\n' "$(ascii_when_possible "$RUNTIME")" "$(ascii_when_possible "$DIR/dist/bin/omo-mods.js")" > "$BIN_DIR/omo-mods.cmd"
fi

"$BIN_DIR/omo-mods" setup --replace

case ":$PATH:" in
	*":$BIN_DIR:"*) ;;
	*)
		case "${SHELL:-}" in
			*/zsh) profile=.zshrc ;;
			*/bash) profile=.bashrc ;;
			*) profile=.profile ;;
		esac
		if [ "$WINDOWS" = 1 ]; then
			say "add $(cygpath -w "$BIN_DIR") to your user Path to use the omo-mods command (Settings > System > About > Advanced system settings > Environment Variables)"
		else
			say "add $BIN_DIR to PATH to use the omo-mods command (e.g. echo 'export PATH=\"$BIN_DIR:\$PATH\"' >> ~/$profile)"
		fi
		;;
esac
say "done: $(cd "$DIR" && git describe --tags --always 2>/dev/null) at $DIR. Restart OmO (or /reload) to load it; /mods opens the console."
