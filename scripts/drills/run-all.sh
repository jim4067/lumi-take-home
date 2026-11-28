#!/usr/bin/env bash
# Runs every drill in order against the running stack. Each prints PASS or FAIL.
#   docker compose up -d && scripts/drills/run-all.sh
set -uo pipefail
cd "$(dirname "$0")"
status=0
for d in 0*.sh; do
  printf '\n\e[1m━━ %s ━━\e[0m\n' "$d"
  bash "$d" || status=1
done
[ $status -eq 0 ] && printf '\n\e[1;32mAll drills passed.\e[0m\n' || printf '\n\e[1;31mSome drills failed.\e[0m\n'
exit $status
