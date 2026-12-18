#!/usr/bin/env bash
# Boot a built SSR server (run from the project root) against the public DSpace sandbox REST API,
# fetch a few pages, print status/size/time, stop the server.
# Usage: bench/ssr-check.sh <label> <server entry, e.g. dist/server/server.mjs>
set -euo pipefail
label=$1 entry=$2 port=${PORT:-4123}
out=$(cd "$(dirname "$0")" && pwd)/results
NODE_ENV=production DSPACE_UI_BASEURL=http://127.0.0.1:$port DSPACE_UI_PORT=$port DSPACE_UI_HOST=127.0.0.1 DSPACE_REST_SSL=true \
  DSPACE_REST_HOST=sandbox.dspace.org DSPACE_REST_PORT=443 DSPACE_REST_NAMESPACE=/server \
  node "$entry" > "$out/ssr-$label.log" 2>&1 &
pid=$!
trap 'kill $pid 2>/dev/null || true' EXIT
for _ in $(seq 1 60); do
  curl -s -o /dev/null -m 2 "http://127.0.0.1:$port/" && break
  kill -0 $pid 2>/dev/null || { echo "server exited"; tail -20 "$out/ssr-$label.log"; exit 1; }
  sleep 1
done
for path in / /home "/search?query=test" /community-list /nonexistent-page; do
  curl -s -m 60 -o "$out/ssr-$label-page.html" -w "$path %{http_code} %{size_download}B %{time_total}s " "http://127.0.0.1:$port$path"
  echo "title=$(grep -o '<title>[^<]*</title>' "$out/ssr-$label-page.html" | head -1) ds-tags=$(grep -o '<ds-[a-z-]*' "$out/ssr-$label-page.html" | sort -u | wc -l)"
done
curl -s -m 60 -o "$out/ssr-$label-home.html" "http://127.0.0.1:$port/home"
