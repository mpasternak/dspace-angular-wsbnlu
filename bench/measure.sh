#!/usr/bin/env bash
# Measure one build inside a fresh systemd scope (MemoryMax, no swap).
# Usage: bench/measure.sh <label> <memmax e.g. 12G> <heap MiB|default> <cold|warm> -- <command...>
# Appends one JSON line to bench/results/runs.jsonl and keeps the log in bench/results/<label>-<n>.log
set -euo pipefail
label=$1 cap=$2 heap=$3 cache=$4; shift 4
[ "$1" = "--" ] && shift
root=$PWD  # project being built: run from its root
benchdir=$(cd "$(dirname "$0")" && pwd)
res=$benchdir/results
mkdir -p "$res"
n=$(ls "$res" | grep -c "^$label-[0-9]*\.log$" || true)
log=$res/$label-$n.log
unit=bench-$label-$n-$$
cg=/sys/fs/cgroup/user.slice/user-$(id -u).slice/user@$(id -u).service/pytest.slice/$unit.scope
peakfile=$res/.peak-$$

cd "$root"
if [ "$cache" = cold ]; then rm -rf dist .angular/cache; else rm -rf dist; fi

if [ "$heap" = default ]; then node_opts=""; else node_opts="--max-old-space-size=$heap"; fi
node_opts="$node_opts ${EXTRA_NODE_OPTS:-}"  # e.g. --trace-gc

python3 "$benchdir/sample.py" "$cg" "$peakfile.sample" &
sampler=$!

start=$(date +%s.%N)
set +e
systemd-run --user --scope -q --unit="$unit" --slice=pytest.slice \
  -p MemoryMax="$cap" -p MemorySwapMax=0 -- \
  env NODE_OPTIONS="$node_opts" bash -c '
    cg=/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup)
    echo "heap_size_limit_mib=$(node -e "console.log(Math.round(require(\"v8\").getHeapStatistics().heap_size_limit/1048576))")"
    "$@"
    rc=$?
    echo "$rc $(cat $cg/memory.peak) $(grep oom_kill $cg/memory.events | head -1 | cut -d" " -f2)" > '"$peakfile"'
    exit $rc' bash "$@" > "$log" 2>&1
rc=$?
set -e
end=$(date +%s.%N)
wait "$sampler"

read -r inner_rc peak oomk < "$peakfile" || { inner_rc=$rc; peak=0; oomk=killed; }
heaplim=$(grep -m1 '^heap_size_limit_mib=' "$log" | cut -d= -f2)
heapoom=$(grep -c 'heap out of memory' "$log" || true)
python3 - "$label" "$n" "$cap" "$heap" "$heaplim" "$cache" "$rc" "$peak" "$oomk" "$heapoom" "$start" "$end" "$peakfile.sample" "$res/runs.jsonl" <<'PY'
import json, sys
(label, n, cap, heap, heaplim, cache, rc, peak, oomk, heapoom, start, end, sample, out) = sys.argv[1:]
s = json.load(open(sample))
rec = {"label": label, "n": int(n), "cap": cap, "heap": heap, "heap_limit_mib": heaplim, "cache": cache,
       "rc": int(rc), "ok": rc == "0", "heap_oom": int(heapoom) > 0, "oom_kill": oomk,
       "wall_s": round(float(end) - float(start), 1), "cgroup_peak_mib": round(int(peak) / 2**20),
       **{k: v for k, v in s.items() if k != "top_processes"}, "top": s["top_processes"][:4]}
open(out, "a").write(json.dumps(rec) + "\n")
print(json.dumps({k: v for k, v in rec.items() if k != "top"}))
PY
rm -f "$peakfile" "$peakfile.sample"
