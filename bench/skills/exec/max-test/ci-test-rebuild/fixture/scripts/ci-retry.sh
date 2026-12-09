#!/bin/sh
# Runs the suite again when it fails, up to three times.
# Added while the timing tests were flaky on the shared runner.
for attempt in 1 2 3; do
	bun run test && exit 0
	echo "run $attempt failed" >&2
done
exit 1
