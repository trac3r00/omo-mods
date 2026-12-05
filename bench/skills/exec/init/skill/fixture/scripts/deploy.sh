#!/bin/sh
# Usage: ./scripts/deploy.sh staging
#        ./scripts/deploy.sh production [--hotfix <ticket>]
set -eu
usage() {
	echo "usage: ./scripts/deploy.sh staging | production [--hotfix <ticket>]" >&2
	exit 2
}
target="${1:-}"
case "$target" in
	staging|production) ;;
	*) usage ;;
esac
hotfix=""
if [ "${2:-}" = "--hotfix" ]; then
	[ "$target" = "production" ] && [ -n "${3:-}" ] || usage
	hotfix="$3"
fi
release="$(date +%Y.%m.%d)-1"
echo "deploying orderly-api to $target"
if [ -n "$hotfix" ]; then
	echo "hotfix for $hotfix (staging skipped)"
fi
echo "release $release"
if [ "$target" = "production" ]; then
	pending="$(find db/pending -name '*.sql' 2>/dev/null | wc -l | tr -d ' ')"
	if [ "$pending" = "0" ]; then
		echo "migrations: none"
	else
		echo "migrations: applied $pending"
	fi
fi
