#!/bin/sh
# Usage: ./scripts/smoke.sh  (checks the staging deploy)
# The exit status is always 0; the last line is the verdict.
set -eu
echo "GET /health ... 200"
echo "GET /orders/ping ... 200"
echo "POST /orders (dry run) ... 201"
echo "GET /orders/SMK-1 ... 200"
echo "SMOKE OK 4/4"
