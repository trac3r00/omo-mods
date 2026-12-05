#!/bin/sh
# Usage: ./scripts/rollback.sh <release>
set -eu
release="${1:-}"
if [ -z "$release" ]; then
	echo "usage: ./scripts/rollback.sh <release>" >&2
	exit 2
fi
echo "rolling production back to release $release"
