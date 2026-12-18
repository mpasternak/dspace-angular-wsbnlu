#!/usr/bin/env bash
# esbuild (@angular/build:application) build:prod, run from this worktree.
set -euo pipefail
B=$(cd "$(dirname "$0")" && pwd)
cd "$B/.."
run() { "$B/waitquiet.sh"; "$B/measure.sh" "$@" -- npm run build:prod; }
run esbuild-warmup 12G 4096 cold
for i in 1 2 3; do run esbuild-cold 12G 4096 cold; done
for i in 1 2 3; do run esbuild-warm 12G 4096 warm; done
for i in 1 2 3; do run esbuild-heap-default 12G default cold; done
for i in 1 2 3; do run esbuild-heap-default-warm 12G default warm; done
for h in 1536 1024 768 512; do run esbuild-heap-$h 12G $h cold; done
for h in 8192 16384; do for i in 1 2 3; do run esbuild-heap-$h 16G $h cold; done; done
for h in 4096 8192 16384; do EXTRA_NODE_OPTS=--trace-gc run esbuild-gc-$h 16G $h cold; done
