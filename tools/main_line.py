#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Which part is line N of js/main.js?  The browser gets app/js/main/*.js joined as one script, so an error in the
console names a line of main.js; this prints the part and the line inside it.

    python tools/main_line.py 7961
    python tools/main_line.py            (lists the parts with their first and last line)
"""
import sys
from pathlib import Path
parts = sorted((Path(__file__).resolve().parent.parent / "app" / "js" / "main").glob("*.js"))
n = int(sys.argv[1]) if len(sys.argv) > 1 else None
start = 1
for p in parts:
    count = p.read_bytes().count(b"\n")
    end = start + count - 1
    if n is None:
        print(f"{start:6d} - {end:6d}  {p.name}")
    elif start <= n <= end:
        print(f"main.js line {n} = app/js/main/{p.name} line {n - start + 1}")
        break
    start = end + 1
