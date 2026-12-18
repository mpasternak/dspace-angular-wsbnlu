#!/usr/bin/env bash
# Extra webpack runs: finer minimum heap, bigger heaps (does more heap make it faster?), GC traces.
set -euo pipefail
B=$(cd "$(dirname "$0")" && pwd)
cd "${WEBPACK_TREE:-$HOME/Programowanie/dspace-angular-webpack-bench}"
run() { "$B/waitquiet.sh"; "$B/measure.sh" "$@" -- npm run build:prod; }
run webpack-heap-2560 12G 2560 cold
for h in 8192 16384; do for i in 1 2; do run webpack-heap-$h 16G $h cold; done; done
for h in 4096 8192 16384; do EXTRA_NODE_OPTS=--trace-gc run webpack-gc-$h 16G $h cold; done
