#!/usr/bin/env bash
# Wait (max 30 min) until user+system CPU over 10 s is below 25 %.
deadline=$(( $(date +%s) + 1800 ))
until LC_ALL=C vmstat 10 2 | awk 'END{exit !($13+$14 < 25)}'; do
  [ "$(date +%s)" -ge "$deadline" ] && { echo "NOT QUIET after 30 min" >&2; exit 1; }
  sleep 20
done
