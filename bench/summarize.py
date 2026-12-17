#!/usr/bin/env python3
"""Summarize bench/results/runs.jsonl: median and range per label."""
import json
import statistics
import sys
from collections import defaultdict
from pathlib import Path

path = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parent / "results" / "runs.jsonl")
runs = defaultdict(list)
for line in path.read_text().splitlines():
    r = json.loads(line)
    runs[r["label"]].append(r)

keys = ["wall_s", "cgroup_peak_mib", "max_memory_current_mib", "max_sum_rss_mib", "max_node_rss_mib", "max_esbuild_rss_mib"]
print("| label | n | heap | ok | " + " | ".join(keys) + " |")
print("|---" * (4 + len(keys)) + "|")
for label, rs in runs.items():
    cells = []
    for k in keys:
        vals = [r[k] for r in rs]
        med = statistics.median(vals)
        cells.append(f"{med:g}" if len(vals) == 1 else f"{med:g} ({min(vals):g}–{max(vals):g})")
    ok = ",".join("OK" if r["ok"] else ("heapOOM" if r["heap_oom"] else f"rc{r['rc']}/oomkill{r['oom_kill']}") for r in rs)
    print(f"| {label} | {len(rs)} | {rs[0]['heap']} ({rs[0]['heap_limit_mib']}) | {ok} | " + " | ".join(cells) + " |")
