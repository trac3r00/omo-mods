#!/usr/bin/env bash
set -u

has_cmd() { command -v "$1" >/dev/null 2>&1; }

HERDR_BIN="${HERDR_BIN_PATH:-herdr}"
HC_BIN_RESOLVED="${HC_BIN_PATH:-${HC_BIN:-hc}}"
if ! has_cmd "$HC_BIN_RESOLVED" && has_cmd herdr-core; then
  HC_BIN_RESOLVED="herdr-core"
fi
HERDR_APP_BIN="${HERDR_APP_BIN_PATH:-herdr-app}"

HERDR_LIVE="false"
if has_cmd "$HERDR_BIN"; then
  if "$HERDR_BIN" status --json 2>/dev/null | grep -q '"running":true'; then
    HERDR_LIVE="true"
  fi
fi

HC_LIVE="false"
if has_cmd "$HC_BIN_RESOLVED"; then
  if "$HC_BIN_RESOLVED" ls >/dev/null 2>&1; then
    HC_LIVE="true"
  fi
fi

HERDR_APP_LIVE="false"
if has_cmd "$HERDR_APP_BIN"; then
  if "$HERDR_APP_BIN" status >/dev/null 2>&1; then
    HERDR_APP_LIVE="true"
  fi
fi

DORITERM_ACTIVE="false"
if has_cmd pgrep; then
  if pgrep -x doriface-host >/dev/null 2>&1 || pgrep -x Doriterm >/dev/null 2>&1; then
    DORITERM_ACTIVE="true"
  fi
fi

IN_LEGACY="false"
if [ "${HERDR_ENV:-}" = "1" ] && [ -n "${HERDR_PANE_ID:-}" ]; then
  IN_LEGACY="true"
fi

IN_HC="false"
if [ -n "${HC_TERMINAL_ID:-}" ]; then
  IN_HC="true"
fi

HERDR_APP_SPACE=""
HERDR_APP_TAB=""
HERDR_APP_PANE=""

IS_DEFAULT_HC_SESSION="true"
if [ -n "${HC_SESSION:-}" ] && [ "$HC_SESSION" != "default" ]; then
  IS_DEFAULT_HC_SESSION="false"
elif [ -n "${HC_TERMINAL_SOCKET:-}" ] && [ -z "${HERDR_APP_HOME:-}" ]; then
  case "$HC_TERMINAL_SOCKET" in
    */default/default.sock|*herdr-core-*-default.sock) ;;
    *) IS_DEFAULT_HC_SESSION="false" ;;
  esac
fi

if [ "$IN_HC" = "true" ] && [ "$HERDR_APP_LIVE" = "true" ] && [ "$IS_DEFAULT_HC_SESSION" = "true" ]; then
  APP_LS="$("$HERDR_APP_BIN" ls 2>/dev/null || true)"
  if [ -n "$APP_LS" ]; then
    MATCH=""
    if has_cmd python3; then
      MATCH="$(APP_LS_JSON="$APP_LS" TARGET_TID="$HC_TERMINAL_ID" python3 -c '
import json, os
try:
    data = json.loads(os.environ["APP_LS_JSON"])
except Exception:
    raise SystemExit(0)
tid = os.environ["TARGET_TID"]
for sp in data.get("spaces", []):
    for tb in sp.get("tabs", []):
        for term in tb.get("terminals", []):
            if term.get("terminal") == tid:
                print(sp.get("id", ""), tb.get("id", ""), term.get("pane", ""), sep="\t")
                raise SystemExit(0)
' 2>/dev/null || true)"
    elif has_cmd node; then
      MATCH="$(APP_LS_JSON="$APP_LS" TARGET_TID="$HC_TERMINAL_ID" node -e '
try {
  const data = JSON.parse(process.env.APP_LS_JSON || "{}");
  const tid = process.env.TARGET_TID;
  for (const sp of data.spaces || []) {
    for (const tb of sp.tabs || []) {
      for (const term of tb.terminals || []) {
        if (term.terminal === tid) {
          console.log([sp.id || "", tb.id || "", term.pane || ""].join("\t"));
          process.exit(0);
        }
      }
    }
  }
} catch (error) {
  if (!(error instanceof SyntaxError)) throw error;
  process.exitCode = 1;
}
' 2>/dev/null || true)"
    fi
    if [ -n "$MATCH" ]; then
      IFS=$'\t' read -r HERDR_APP_SPACE HERDR_APP_TAB HERDR_APP_PANE <<< "$MATCH"
    fi
  fi
fi

HOST="outside"
RECOMMENDED_CLI=""
SOCKET=""

if [ "$IN_LEGACY" = "true" ] && [ "$IN_HC" = "true" ]; then
  HOST="herdr-nested"
  RECOMMENDED_CLI="herdr (inner), hc (outer)"
  SOCKET="${HERDR_SOCKET_PATH:-$HOME/.config/herdr/herdr.sock}"
elif [ "$IN_LEGACY" = "true" ]; then
  HOST="herdr"
  RECOMMENDED_CLI="herdr"
  SOCKET="${HERDR_SOCKET_PATH:-$HOME/.config/herdr/herdr.sock}"
elif [ "$IN_HC" = "true" ]; then
  SOCKET="${HC_TERMINAL_SOCKET:-${HC_SOCKET:-$HOME/.local/state/herdr-core/default/default.sock}}"
  if [ -n "$HERDR_APP_PANE" ]; then
    HOST="herdr-app"
    RECOMMENDED_CLI="hc (terminals/agents), herdr-app (window/layout)"
  elif [ "$DORITERM_ACTIVE" = "true" ]; then
    HOST="doriterm"
    RECOMMENDED_CLI="hc"
  else
    HOST="hc"
    RECOMMENDED_CLI="hc"
  fi
else
  LIVE_LIST=()
  [ "$HC_LIVE" = "true" ] && LIVE_LIST+=("hc")
  [ "$HERDR_APP_LIVE" = "true" ] && LIVE_LIST+=("herdr-app")
  [ "$HERDR_LIVE" = "true" ] && LIVE_LIST+=("herdr")
  if [ "${#LIVE_LIST[@]}" -gt 0 ]; then
    IFS=", "
    RECOMMENDED_CLI="explicit-id: $(printf '%s, ' "${LIVE_LIST[@]}" | sed 's/, $//')"
    unset IFS
  else
    RECOMMENDED_CLI="none-live"
  fi
  if [ "$HC_LIVE" = "true" ]; then
    SOCKET="${HC_SOCKET:-$HOME/.local/state/herdr-core/default/default.sock}"
  elif [ "$HERDR_LIVE" = "true" ]; then
    SOCKET="${HERDR_SOCKET_PATH:-$HOME/.config/herdr/herdr.sock}"
  fi
fi

printf 'HOST=%s\n' "$HOST"
printf 'RECOMMENDED_CLI=%s\n' "$RECOMMENDED_CLI"
printf 'SOCKET=%s\n' "$SOCKET"
printf 'HERDR_PANE_ID=%s\n' "${HERDR_PANE_ID:-}"
printf 'HERDR_WORKSPACE_ID=%s\n' "${HERDR_WORKSPACE_ID:-}"
printf 'HERDR_TAB_ID=%s\n' "${HERDR_TAB_ID:-}"
printf 'HC_TERMINAL_ID=%s\n' "${HC_TERMINAL_ID:-}"
printf 'HC_TERMINAL_SOCKET=%s\n' "${HC_TERMINAL_SOCKET:-}"
printf 'HC_SCOPE=%s\n' "${HC_SCOPE:-}"
printf 'HC_SESSION=%s\n' "${HC_SESSION:-}"
printf 'HERDR_APP_HOME=%s\n' "${HERDR_APP_HOME:-}"
printf 'HERDR_APP_SPACE=%s\n' "$HERDR_APP_SPACE"
printf 'HERDR_APP_TAB=%s\n' "$HERDR_APP_TAB"
printf 'HERDR_APP_PANE=%s\n' "$HERDR_APP_PANE"
printf 'TERM_PROGRAM=%s\n' "${TERM_PROGRAM:-}"
printf 'HERDR_LIVE=%s\n' "$HERDR_LIVE"
printf 'HC_LIVE=%s\n' "$HC_LIVE"
printf 'HERDR_APP_LIVE=%s\n' "$HERDR_APP_LIVE"
printf 'DORITERM_ACTIVE=%s\n' "$DORITERM_ACTIVE"
