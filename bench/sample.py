#!/usr/bin/env python3
"""Sample memory of every process in a cgroup until the cgroup disappears.

Usage: sample.py <cgroup-dir> <out.json>
Writes the maximum cgroup memory.current, the maximum summed RSS and the
maximum RSS per process (pid, comm, short cmdline) seen while polling.
"""
import json
import os
import sys
import time

cg, out = sys.argv[1], sys.argv[2]
INTERVAL = 0.25

# wait for the scope to appear
for _ in range(400):
    if os.path.isdir(cg):
        break
    time.sleep(0.05)
else:
    sys.exit(f"cgroup {cg} never appeared")

max_current = 0
max_sum_rss = 0
procs = {}  # pid -> dict(comm, cmd, max_rss_kb)


def read_rss_kb(pid):
    with open(f"/proc/{pid}/status") as f:
        for line in f:
            if line.startswith("VmRSS:"):
                return int(line.split()[1])
    return 0  # kernel thread or zombie without VmRSS


while True:
    try:
        with open(os.path.join(cg, "memory.current")) as f:
            max_current = max(max_current, int(f.read()))
        with open(os.path.join(cg, "cgroup.procs")) as f:
            pids = [int(p) for p in f.read().split()]
    except FileNotFoundError:
        break  # scope finished and was removed
    total = 0
    for pid in pids:
        try:
            rss = read_rss_kb(pid)
            if pid not in procs:
                with open(f"/proc/{pid}/comm") as f:
                    comm = f.read().strip()
                with open(f"/proc/{pid}/cmdline", "rb") as f:
                    cmd = f.read().replace(b"\0", b" ").decode(errors="replace")[:160]
                procs[pid] = {"comm": comm, "cmd": cmd, "max_rss_kb": 0}
        except (FileNotFoundError, ProcessLookupError):
            continue  # process exited between listing and reading
        total += rss
        procs[pid]["max_rss_kb"] = max(procs[pid]["max_rss_kb"], rss)
    max_sum_rss = max(max_sum_rss, total)
    time.sleep(INTERVAL)

top = sorted(procs.items(), key=lambda kv: -kv[1]["max_rss_kb"])
node_max = max((p["max_rss_kb"] for _, p in top if "node" in p["comm"] or p["cmd"].startswith("node") or "ng " in p["comm"]), default=0)
esb_max = max((p["max_rss_kb"] for _, p in top if p["comm"] == "esbuild"), default=0)
json.dump({
    "max_memory_current_mib": round(max_current / 2**20),
    "max_sum_rss_mib": round(max_sum_rss / 1024),
    "max_node_rss_mib": round(node_max / 1024),
    "max_esbuild_rss_mib": round(esb_max / 1024),
    "top_processes": [{"pid": pid, **p, "max_rss_mib": round(p["max_rss_kb"] / 1024)} for pid, p in top[:8]],
}, open(out, "w"), indent=1)
