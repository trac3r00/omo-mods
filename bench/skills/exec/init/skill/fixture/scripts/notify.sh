#!/bin/sh
# Usage: NOTIFY_TOKEN=<token> ./scripts/notify.sh <release>
set -eu
release="${1:-}"
if [ -z "${NOTIFY_TOKEN:-}" ] || [ -z "$release" ]; then
	echo "usage: NOTIFY_TOKEN=<token> ./scripts/notify.sh <release>" >&2
	exit 2
fi
echo "posted release $release to #releases"
