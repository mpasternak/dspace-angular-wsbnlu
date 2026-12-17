#!/usr/bin/env bash
# Baseline: stock webpack build:prod on origin/main (run from the webpack worktree).
set -euo pipefail
B=$(cd "$(dirname "$0")" && pwd)
cd "${WEBPACK_TREE:-$HOME/Programowanie/dspace-angular-webpack-bench}"
run() { "$B/waitquiet.sh"; "$B/measure.sh" "$@" -- npm run build:prod; }
run webpack-warmup 12G 4096 cold
for i in 1 2 3; do run webpack-cold 12G 4096 cold; done
for i in 1 2 3; do run webpack-warm 12G 4096 warm; done
run webpack-heap-default 12G default cold
run webpack-heap-2048 12G 2048 cold
run webpack-heap-3072 12G 3072 cold
run webpack-heap-3584 12G 3584 cold
