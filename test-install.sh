#!/bin/sh
set -eu
root=$(cd "$(dirname "$0")" && pwd -P)
sandbox=$(mktemp -d "${TMPDIR:-/tmp}/agent-mods.XXXXXXXX")
trap 'rm -rf "$sandbox"' EXIT
trap 'exit 1' INT TERM
mkdir "$sandbox/bundle"
cp "$root/agent-mods" "$root/agent-mods.mjs" "$root/install.sh" "$sandbox/bundle/"
ln -s "$root/claude" "$sandbox/bundle/claude"
ln -s "$root/dist" "$sandbox/bundle/dist"
root=$sandbox/bundle
real_bun=$(command -v bun)
export real_bun
unset CLAUDE_CONFIG_DIR OMO_MODS_BIN_DIR CLAUDE_MODS_BIN_DIR OMO_MODS_DIR
unset OMO_HOME OMO_CODING_AGENT_DIR SENPI_CODING_AGENT_DIR OMO_CODING_AGENT_SESSION_DIR
mkdir "$sandbox/bin"
export PATH="$sandbox/bin:$PATH"
for name in bun omo claude; do
	cat > "$sandbox/bin/$name" <<'STUB'
#!/bin/sh
set -eu
case "${0##*/}:$1" in
	bun:install) exit 0 ;;
	bun:*/dist/bin/omo-mods.js)
		shift
		case "$1" in
			doctor) [ "$2" = --json ]; exit "${DOCTOR_EXIT:-0}" ;;
			echo) shift; printf '%s\n' "$@"; exit 0 ;;
			reject) exit 17 ;;
		esac
		[ "$1 $2" = "setup --replace" ]
		echo omo >> "$HOME/events" ;;
	bun:*) exec "$real_bun" "$@" ;;
	omo:--version|claude:--version) echo '1.2.3' ;;
	omo:whoami) echo 'private-device-name' ;;
	claude:auth) echo '{"loggedIn":true,"email":"private-account-name"}' ;;
	claude:plugin)
		echo claude >> "$HOME/events"
		echo '[{"id":"mods@skills-dir","enabled":true,"errors":[]}]' ;;
	*) exit 1 ;;
esac
STUB
	chmod +x "$sandbox/bin/$name"
done
for choice in 1 2 3; do
	export HOME="$sandbox/home $choice"
	mkdir -p "$HOME/.omo/agent/sessions"
	export PATH="$HOME/.local/bin:$sandbox/bin:$PATH"
	[ "$("$root/agent-mods" status)" = none ]
	if "$root/agent-mods" doctor --json; then exit 1; fi
	"$root/agent-mods" update
	[ ! -e "$HOME/events" ]
	printf '%s\n' "$choice" | "$root/install.sh"
	case $choice in 1) expected=omo ;; 2) expected=claude ;; 3) expected=both ;; esac
	cli=$HOME/.local/bin/agent-mods
	[ "$("$cli" status)" = "$expected" ]
	mv "$HOME/events" "$HOME/installed"
	"$cli" update
	cmp "$HOME/installed" "$HOME/events"
	[ "$("$cli" status)" = "$expected" ]
	report=$("$cli" doctor --json)
	case "$report" in *private-*) exit 1 ;; esac
	if [ "$choice" != 2 ]; then
		literal="x;\$HOME"
		[ "$("$cli" omo echo 'one two' "$literal" --flag)" = "$(printf '%s\n' 'one two' "$literal" --flag)" ]
		code=0
		"$cli" omo reject || code=$?
		[ "$code" = 17 ]
		if DOCTOR_EXIT=1 "$cli" doctor --json; then exit 1; fi
	else
		if "$cli" omo --version; then exit 1; fi
	fi
	if [ "$choice" != 1 ]; then
		"$cli" claude status
	else
		if "$cli" claude status; then exit 1; fi
	fi
	case $choice in
		1) [ ! -e "$HOME/.claude/skills/mods" ] ;;
		2) [ ! -e "$HOME/.local/bin/omo-mods" ] ;;
		3) [ -x "$HOME/.local/bin/omo-mods" ] && [ -L "$HOME/.claude/skills/mods" ] ;;
	esac
done
if "$root/install.sh" unknown; then exit 1; fi
echo 'Install and update checks passed.'
