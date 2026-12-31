#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
"""
Generate a synthetic excavation project for testing web3dgis.

    python sample_data/make_sample_data.py                 # -> sample_data/demo_project
    python sample_data/make_sample_data.py --many 1500     # + 1500 extra small models (scale test)

Output
------
demo_project/models/<Trench>/<context>.obj/.mtl/.jpg   textured context surfaces + walls
demo_project/seed_demo_db.sql                          contexts + special_finds tables

Why these choices
-----------------
* Coordinates are real-magnitude UTM 35N (EPSG:32635) eastings/northings around
  Dhaskalio (~E 380 400, N 4 083 600) with orthometric heights. Large coordinates
  are the whole point: they reproduce the float32 precision problem the viewer
  must solve with a site origin.
* Each context is an undulating surface that sits below the previous one, like
  the opening surfaces recorded by photogrammetry, so stacked layers overlap in
  plan exactly as real strata do (the hard case for picking).
* File stems equal context_id in the database: this is the join key the viewer
  uses, mirroring the Keros CIF where models were joined to context records.
"""
from __future__ import annotations

import argparse
import math
import random
from datetime import date, timedelta
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
E0, N0, Z0 = 380_400.0, 4_083_600.0, 62.0   # trench area origin (UTM35N, metres)

SOILS = [(150, 118, 84), (122, 96, 70), (168, 140, 101), (110, 82, 60),
         (140, 120, 95), (176, 150, 112), (98, 80, 66), (158, 128, 90)]


def texture(path: Path, base, seed, size=512, stones=40):
    """Procedural 'soil with stones' texture so textured rendering is testable."""
    rnd = random.Random(seed)
    img = Image.new("RGB", (size, size), base)
    px = img.load()
    for y in range(size):
        for x in range(size):
            j = rnd.randint(-18, 18)
            px[x, y] = tuple(max(0, min(255, c + j)) for c in base)
    img = img.filter(ImageFilter.GaussianBlur(1.2))
    d = ImageDraw.Draw(img)
    for _ in range(stones):
        r = rnd.randint(4, 22)
        x, y = rnd.randint(0, size), rnd.randint(0, size)
        g = rnd.randint(170, 220)
        d.ellipse((x - r, y - r, x + r, y + r * 0.8), fill=(g, g - 8, g - 20))
    img.save(path, quality=85)


def write_surface(folder: Path, stem: str, x0, y0, w, h, ztop, seed, res=48,
                  tex_size=512, amp=0.06):
    """Gridded surface as OBJ with v / vt and triangle faces (Metashape-like)."""
    rnd = random.Random(seed)
    phases = [rnd.uniform(0, 6.28) for _ in range(4)]
    lines = [f"# synthetic context surface {stem}", f"mtllib {stem}.mtl"]
    for j in range(res + 1):
        for i in range(res + 1):
            u, v = i / res, j / res
            z = (ztop + amp * math.sin(u * 7 + phases[0]) * math.cos(v * 5 + phases[1])
                 + 0.5 * amp * math.sin(u * 17 + phases[2]) + 0.03 * (u - v))
            lines.append(f"v {x0 + u * w:.4f} {y0 + v * h:.4f} {z:.4f}")
    for j in range(res + 1):
        for i in range(res + 1):
            lines.append(f"vt {i / res:.5f} {j / res:.5f}")
    lines.append(f"usemtl {stem}_mat")
    n = res + 1
    for j in range(res):
        for i in range(res):
            a = j * n + i + 1
            b, c, d = a + 1, a + n, a + n + 1
            lines.append(f"f {a}/{a} {b}/{b} {d}/{d}")
            lines.append(f"f {a}/{a} {d}/{d} {c}/{c}")
    (folder / f"{stem}.obj").write_text("\n".join(lines) + "\n")
    (folder / f"{stem}.mtl").write_text(
        f"newmtl {stem}_mat\nKa 1 1 1\nKd 1 1 1\nd 1\nillum 1\nmap_Kd {stem}.jpg\n")
    texture(folder / f"{stem}.jpg", SOILS[seed % len(SOILS)], seed, tex_size)


def write_wall(folder: Path, stem: str, x0, y0, x1, y1, zb, zt, width=0.6):
    """A rubble wall as a textured box (quads), like a cropped architecture model."""
    dx, dy = x1 - x0, y1 - y0
    L = math.hypot(dx, dy)
    nx, ny = -dy / L * width / 2, dx / L * width / 2
    base = [(x0 + nx, y0 + ny), (x1 + nx, y1 + ny), (x1 - nx, y1 - ny), (x0 - nx, y0 - ny)]
    verts = [(x, y, zb) for x, y in base] + [(x, y, zt) for x, y in base]
    lines = [f"mtllib {stem}.mtl"] + [f"v {x:.4f} {y:.4f} {z:.4f}" for x, y, z in verts]
    lines += ["vt 0 0", "vt 1 0", "vt 1 1", "vt 0 1", f"usemtl {stem}_mat"]
    quads = [(1, 2, 6, 5), (2, 3, 7, 6), (3, 4, 8, 7), (4, 1, 5, 8), (5, 6, 7, 8)]
    for q in quads:  # quads on purpose: the parser must triangulate polygons
        lines.append("f " + " ".join(f"{v}/{k + 1}" for k, v in enumerate(q)))
    (folder / f"{stem}.obj").write_text("\n".join(lines) + "\n")
    (folder / f"{stem}.mtl").write_text(f"newmtl {stem}_mat\nKd 1 1 1\nmap_Kd {stem}.jpg\n")
    texture(folder / f"{stem}.jpg", (190, 182, 165), hash(stem) % 999, 256, stones=90)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(HERE / "demo_project"))
    ap.add_argument("--many", type=int, default=0, help="extra small models for scale tests")
    args = ap.parse_args()
    out = Path(args.out)
    rnd = random.Random(42)

    contexts, finds = [], []
    trenches = {"TrenchA": (0.0, 0.0), "TrenchB": (6.0, 1.5), "TrenchC": (2.5, 7.0)}
    day0 = date(2017, 5, 2)
    sf = 6000
    for t_idx, (trench, (ox, oy)) in enumerate(trenches.items()):
        folder = out / "models" / trench
        folder.mkdir(parents=True, exist_ok=True)
        x0, y0, w, h = E0 + ox, N0 + oy, 4.0, 4.0
        for k in range(7):  # 7 stacked contexts per trench
            cid = f"{trench[-1]}{100 + k * 2}"
            ztop = Z0 - 0.18 * k - 0.4 * t_idx
            write_surface(folder, cid, x0, y0, w, h, ztop, seed=t_idx * 10 + k)
            phase = "C" if k < 2 else ("B" if k < 5 else "A")
            opened = day0 + timedelta(days=t_idx * 3 + k * 2 + 365 * (k // 4))
            contexts.append(dict(context_id=cid, trench=trench, phase=phase,
                                 type=rnd.choice(["deposit", "fill", "surface", "floor"]),
                                 description=f"Synthetic context {cid} in {trench}",
                                 opened=opened, closed=opened + timedelta(days=2),
                                 top_z=round(ztop, 3)))
            for _ in range(rnd.randint(6, 14)):  # finds inside this context
                sf += 1
                finds.append(dict(sf_id=sf, context_id=cid, phase=phase,
                                  material=rnd.choice(["pottery", "obsidian", "marble",
                                                       "bone", "metal", "stone tool"]),
                                  x=x0 + rnd.uniform(0.2, w - 0.2),
                                  y=y0 + rnd.uniform(0.2, h - 0.2),
                                  z=ztop - rnd.uniform(0.02, 0.15),
                                  found=opened + timedelta(days=rnd.randint(0, 1))))
        write_wall(folder, f"W{t_idx + 1}", x0 + 0.3, y0 + 3.6, x0 + 3.7, y0 + 3.4,
                   Z0 - 1.6 - 0.4 * t_idx, Z0 + 0.6 - 0.4 * t_idx)
        contexts.append(dict(context_id=f"W{t_idx + 1}", trench=trench, phase="B",
                             type="wall", description=f"Rubble wall in {trench}",
                             opened=day0, closed=day0, top_z=round(Z0 + 0.6 - 0.4 * t_idx, 3)))

    if args.many:  # scale test: a grid of small surfaces in their own groups
        for m in range(args.many):
            group = f"Scale_{m // 100:02d}"
            folder = out / "models" / group
            folder.mkdir(parents=True, exist_ok=True)
            gx, gy = (m % 40) * 1.2 - 30, (m // 40) * 1.2 + 15
            write_surface(folder, f"S{m:05d}", E0 + gx, N0 + gy, 1.0, 1.0,
                          Z0 - (m % 7) * 0.1, seed=1000 + m, res=24, tex_size=128, amp=0.03)

    def q(v):
        return "NULL" if v is None else "'" + str(v).replace("'", "''") + "'"

    sqlf = ["-- demo tables for web3dgis (EPSG:32635, heights orthometric)",
            "CREATE EXTENSION IF NOT EXISTS postgis;",
            "DROP TABLE IF EXISTS special_finds; DROP TABLE IF EXISTS contexts;",
            "CREATE TABLE contexts (context_id text PRIMARY KEY, trench text, phase text, "
            "type text, description text, opened date, closed date, top_z double precision);",
            "CREATE TABLE special_finds (sf_id integer PRIMARY KEY, context_id text "
            "REFERENCES contexts, phase text, material text, found date, "
            "geom geometry(PointZ, 32635));"]
    for c in contexts:
        sqlf.append("INSERT INTO contexts VALUES (" + ", ".join(q(c[k]) for k in
                    ["context_id", "trench", "phase", "type", "description",
                     "opened", "closed", "top_z"]) + ");")
    for f in finds:
        sqlf.append(f"INSERT INTO special_finds VALUES ({f['sf_id']}, {q(f['context_id'])}, "
                    f"{q(f['phase'])}, {q(f['material'])}, {q(f['found'])}, "
                    f"ST_SetSRID(ST_MakePoint({f['x']:.3f}, {f['y']:.3f}, {f['z']:.3f}), 32635));")
    sqlf.append("CREATE INDEX ON special_finds USING gist (geom);")
    (out / "seed_demo_db.sql").write_text("\n".join(sqlf) + "\n")
    print(f"wrote {len(contexts)} contexts, {len(finds)} finds, models in {out / 'models'}")


if __name__ == "__main__":
    main()
