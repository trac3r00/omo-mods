# Source from .zshrc. Only interactive coding-client launches inside Herdr are isolated.
typeset -g OMO_MODS_AGENT_LAUNCHER="${OMO_MODS_AGENT_LAUNCHER:-${${(%):-%x}:A:h:h}/dist/bin/omo-mods.js}"

_omo_mods_agent() {
  local client="$1"
  shift
  local executable
  executable="$(whence -p -- "$client")" || return 127
  if [[ "$HERDR_ENV" != 1 || -z "$HERDR_PANE_ID" || "$OMO_MODS_WORKTREE_SESSION" == 1 ]]; then
    command "$executable" "$@"
  else
    command node "$OMO_MODS_AGENT_LAUNCHER" worktree launch -- "$executable" "$@"
  fi
}

# The shared entrypoint also accepts any other client executable.
for _omo_mods_client in omo pi claude codex opencode gemini kimi grok hermes; do
  functions[$_omo_mods_client]='_omo_mods_agent '$_omo_mods_client' "$@"'
done
unset _omo_mods_client
