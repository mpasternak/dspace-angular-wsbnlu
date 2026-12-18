#!/usr/bin/env python3
"""Sum --trace-gc pause times per V8 isolate in a build log.

Usage: gcsum.py <log> -> prints per-isolate GC count, total pause (s), Mark-Compact pause (s),
largest isolates first.
"""
import re
import sys
from collections import defaultdict

line_re = re.compile(r"^\[(\d+):(0x[0-9a-f]+)\]\s+\d+ ms: (Scavenge|Mark-Compact|Mark-sweep|Minor Mark-Sweep|Mark-Compact \(reduce\))[^,]*, ([\d.]+) / [\d.]+ ms")
tot = defaultdict(float)
mc = defaultdict(float)
cnt = defaultdict(int)
for line in open(sys.argv[1], errors="replace"):
    m = line_re.match(line)
    if not m:
        continue
    key = f"{m.group(1)}:{m.group(2)}"
    ms = float(m.group(4))
    tot[key] += ms
    cnt[key] += 1
    if m.group(3).startswith("Mark"):
        mc[key] += ms
for key in sorted(tot, key=lambda k: -tot[k])[:4]:
    print(f"{key} gcs={cnt[key]} pause_total_s={tot[key]/1000:.1f} mark_compact_s={mc[key]/1000:.1f}")
