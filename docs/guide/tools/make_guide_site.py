#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
"""
The made-up excavation shown in the guide (docs/guide/): "Tell Example", two trenches, invented from nothing.

    python docs/guide/tools/make_guide_site.py                  # -> app/__testdata_guide (a folder Git ignores)
    python docs/guide/tools/make_guide_site.py --out some/folder

Output
------
<out>/TrenchA/context_011.obj/.mtl/.jpg ...   textured context surfaces and a wall, named as the plain set-up expects
<out>/TrenchB/...                             (folder Trench<code>, last number of the name = context number)
<out>/guide_rows.sql                          rows for the starter tables (tools/starter_schema.sql), EPSG:32631
<out>/manifest.json                           the list of model files (for the screenshot script)
<out>/TrenchA/A_EoS_2026.obj                  an end-of-season model of trench A (for the Architecture tab)
<out>_extras/Objects/SF-A-001_cup.obj         an object model (Objects tab; the config's [objects] folder points here)
<out>_extras/thin_section_S-A-13.jpg          a thin-section picture (Sections tab)
<out>_extras/old_plan_1968.png                an old inked plan (Plan Studio tab)
<out>_extras/soil_chemistry.csv               soil phosphorus, calcium and iron per sample (Correlations tab)
The extras are drawn by guide_extras.py. They sit beside the project folder, not in it: object models, a laboratory's
spreadsheet and a scanned plan are things a person brings to a project, not 3D models of the site.

Why these choices
-----------------
* NOTHING here is real: the place, the grid position (an arbitrary spot in UTM zone 31N), the contexts, the finds and
  the counts are invented, so every picture in the guide can be published. The numbers are drawn from a fixed seed,
  so the site is the same every time and the pictures can be made again (only the stones drawn on the two walls
  differ from run to run).
* The surfaces and textures are made by sample_data/make_sample_data.py's functions (stacked, gently uneven surfaces,
  like opening surfaces recorded by photogrammetry).
* Finds are denser in the later contexts and pottery is commonest, only so that charts and density maps have a shape
  to show. No conclusion about any real site can be drawn from them.
"""
from __future__ import annotations

import argparse
import json
import random
import sys
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]                                   # the program folder
sys.path.insert(0, str(ROOT / "sample_data"))
from make_sample_data import write_surface, write_wall  # noqa: E402
sys.path.insert(0, str(HERE))
import guide_extras  # noqa: E402

SRID = 32631
E0, N0, Z0 = 431_200.0, 4_581_300.0, 100.0          # an arbitrary spot; the vanilla test fixture uses the same one
TRENCHES = [  # code, name, area, offset east / north (m), size (m), first context number
    ("A", "Trench A", "North area", 0.0, 0.0, 5.0, 11),
    ("B", "Trench B", "North area", 7.0, 1.0, 4.0, 21),
]
TITLES = ["Topsoil", "Collapse", "Ashy layer", "Floor", "Pit fill", "Levelling fill"]
TYPES = ["deposit", "deposit", "deposit", "surface", "fill", "fill"]
PHASES = ["Phase 3", "Phase 3", "Phase 2", "Phase 2", "Phase 1", "Phase 1"]
CATEGORIES = [("pottery", 8), ("stone", 3), ("bone", 3), ("metal", 1), ("shell", 2)]
MATERIALS = [("pottery", 60, 9.0), ("animal bone", 14, 4.0), ("shell", 9, 2.5), ("obsidian", 5, 1.2), ("charcoal", 3, 0.8)]


def q(v):
    return "NULL" if v is None else "'" + str(v).replace("'", "''") + "'"


def rect(x0, y0, x1, y1):
    return f"ST_GeomFromText('POLYGON(({x0:.2f} {y0:.2f}, {x1:.2f} {y0:.2f}, {x1:.2f} {y1:.2f}, {x0:.2f} {y1:.2f}, {x0:.2f} {y0:.2f}))', {SRID})"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "app" / "__testdata_guide"))
    out = Path(ap.parse_args().out)
    out.mkdir(parents=True, exist_ok=True)
    rnd = random.Random(2026)
    sql = ["-- Invented rows for the guide's made-up site (docs/guide/). Not real excavation data.",
           "-- Made by docs/guide/tools/make_guide_site.py for the starter tables (tools/starter_schema.sql), EPSG:32631."]
    files, ctx_id, unit_id, find_no, bag_no = [], 0, 0, 0, 0
    cup_find = None                                          # the first pottery find of trench A: the object model is of it
    soil_ctx = []                                            # (trench, number, title, x, y, z) of every context, for the soil samples
    day0 = date(2026, 6, 1)
    for t_idx, (code, name, area, ox, oy, size, first) in enumerate(TRENCHES, start=1):
        folder = out / f"Trench{code}"
        folder.mkdir(exist_ok=True)
        x0, y0 = E0 + ox, N0 + oy
        sql.append("INSERT INTO naucrate.trench (code, name, project, area, geom) VALUES "
                   f"({q(code)}, {q(name)}, 'Tell Example 2026', {q(area)}, {rect(x0, y0, x0 + size, y0 + size)});")
        ids = []
        for k in range(6):                                     # six contexts, the first is the latest (on top)
            number = first + k
            stem = f"context_{number:03d}"
            ztop = Z0 - 0.22 * k - 0.3 * (t_idx - 1)
            # the lower contexts are smaller: a pit and its fill do not cover the trench
            inset = 0.0 if k < 4 else 1.0
            cx0, cy0, cw = x0 + inset, y0 + inset, size - 2 * inset
            write_surface(folder, stem, cx0, cy0, cw, cw, ztop, seed=t_idx * 10 + k, res=40, tex_size=256)
            files += [f"Trench{code}/{stem}.{e}" for e in ("obj", "mtl", "jpg")]
            opened = day0 + timedelta(days=(t_idx - 1) * 2 + k * 4)
            ctx_id += 1
            ids.append(ctx_id)
            soil_ctx.append((code, number, TITLES[k], cx0 + cw / 2, cy0 + cw / 2, ztop))
            sql.append("INSERT INTO naucrate.context (trench_id, number, context_type, title, description, phase, status, opened, closed, geom) VALUES "
                       f"({t_idx}, {number}, {q(TYPES[k])}, {q(TITLES[k])}, {q(f'Invented context {code}/{number} of the guide site')}, "
                       f"{q(PHASES[k])}, 'excavated', {q(opened)}, {q(opened + timedelta(days=3))}, {rect(cx0, cy0, cx0 + cw, cy0 + cw)});")
            # two sub-units (west and east half) for the upper contexts, so bulk finds have polygons to be drawn on
            units = []
            if k < 4:
                for u, (ux0, ux1) in enumerate(((cx0, cx0 + cw / 2), (cx0 + cw / 2, cx0 + cw)), start=1):
                    unit_id += 1
                    units.append((unit_id, ux0, ux1))
                    sql.append("INSERT INTO naucrate.unit (context_id, number, title, opened, closed, geom) VALUES "
                               f"({ctx_id}, {u}, {q('west half' if u == 1 else 'east half')}, {q(opened)}, {q(opened + timedelta(days=3))}, {rect(ux0, cy0, ux1, cy0 + cw)});")
            # finds with a position: more of them in the upper contexts and towards the north-east corner
            for _ in range(rnd.randint(5, 9) if k < 4 else rnd.randint(2, 4)):
                find_no += 1
                cat = rnd.choices([c for c, _ in CATEGORIES], [w for _, w in CATEGORIES])[0]
                fx = cx0 + cw * (1 - rnd.random() ** 1.6) * 0.96 + 0.02 * cw
                fy = cy0 + cw * (1 - rnd.random() ** 1.6) * 0.96 + 0.02 * cw
                unit = next((uid for uid, a, b in units if a <= fx <= b), None)
                ident = f"SF-{code}-{find_no:03d}"
                is_cup = cup_find is None and cat == "pottery" and code == "A"
                if is_cup:
                    cup_find = ident
                sql.append("INSERT INTO naucrate.find (identifier, context_id, unit_id, category, material, description, date_found, weight_g, geom) VALUES "
                           f"({q(ident)}, {ctx_id if unit is None else 'NULL'}, {unit if unit else 'NULL'}, {q(cat)}, {q(cat)}, "
                           f"{q('small painted cup (invented find)' if is_cup else 'invented find')}, {q(opened + timedelta(days=rnd.randint(0, 3)))}, {rnd.randint(4, 180)}, "
                           f"ST_GeomFromText('POINT Z ({fx:.3f} {fy:.3f} {ztop - rnd.uniform(0.02, 0.15):.3f})', {SRID}));")
            # bags: counts and weights by material, per sub-unit where there are sub-units
            for target in (units or [(None, 0, 0)]):
                for mat, mean, grams in MATERIALS:
                    n = max(0, int(rnd.gauss(mean * (1.3 if k in (2, 3) else 0.7), mean * 0.3)))
                    if not n:
                        continue
                    bag_no += 1
                    sql.append("INSERT INTO naucrate.bag (identifier, context_id, unit_id, material, object_count, weight_g, date_collected) VALUES "
                               f"({q(f'B{bag_no:03d}')}, {ctx_id if target[0] is None else 'NULL'}, {target[0] or 'NULL'}, {q(mat)}, {n}, {round(n * grams * rnd.uniform(0.7, 1.3))}, {q(opened)});")
            if k in (2, 4):
                sql.append("INSERT INTO naucrate.sample (identifier, context_id, sample_type, description, date_taken, geom) VALUES "
                           f"({q(f'S-{code}-{number}')}, {ctx_id}, 'soil', 'invented sample', {q(opened)}, "
                           f"ST_GeomFromText('POINT Z ({cx0 + cw / 2:.3f} {cy0 + cw / 2:.3f} {ztop - 0.05:.3f})', {SRID}));")
        for above, below in zip(ids, ids[1:]):                 # a simple sequence: each context lies over the next
            sql.append(f"INSERT INTO naucrate.stratigraphy (above_id, below_id, relation) VALUES ({above}, {below}, 'above');")
        # a wall across the north side of the trench (a model with no context record: it shows as it is)
        write_wall(folder, "wall_north", x0 + 0.3, y0 + size - 0.5, x0 + size - 0.3, y0 + size - 0.7,
                   Z0 - 1.5 - 0.3 * (t_idx - 1), Z0 + 0.5 - 0.3 * (t_idx - 1))
        files += [f"Trench{code}/wall_north.{e}" for e in ("obj", "mtl", "jpg")]
    for i, (dx, dy, label) in enumerate(((-2.0, -2.0, "datum"), (13.0, -2.0, "station 2"), (13.0, 8.0, "station 3")), start=1):
        sql.append("INSERT INTO naucrate.topo_point (code, description, geom) VALUES "
                   f"({q(f'TP{i}')}, {q(label)}, ST_GeomFromText('POINT Z ({E0 + dx:.3f} {N0 + dy:.3f} {Z0 + 0.4:.3f})', {SRID}));")
    # ---- the extras (see guide_extras.py) -------------------------------------------------------------------------------
    code, _, _, ox, oy, size, _ = TRENCHES[0]
    eos, eos_tris = guide_extras.end_of_season_model(out / f"Trench{code}", code, E0 + ox, N0 + oy, size, Z0 - 0.22 * 5 - 0.18)
    files += [f"Trench{code}/{f}" for f in eos]
    extras = out.with_name(out.name + "_extras")
    guide_extras.object_model(extras / "Objects", f"{cup_find}_cup")   # named after its find, which is how the program links them
    guide_extras.thin_section(extras / "thin_section_S-A-13.jpg", "Sample S-A-13, Tell Example")
    guide_extras.old_plan(extras / "old_plan_1968.png")
    soil_rows = guide_extras.soil_chemistry(extras / "soil_chemistry.csv", soil_ctx)
    (out / "guide_rows.sql").write_text("\n".join(sql) + "\n", encoding="utf-8")
    json.dump(files + ["manifest.json"], open(out / "manifest.json", "w"))
    print(f"written {out}: {len(files) // 3} models, {ctx_id} contexts, {unit_id} sub-units, {find_no} finds, {bag_no} bags")
    print(f"written {extras}: end-of-season model ({eos_tris} triangles, in the project folder), an object model, "
          f"a thin section, an old plan, {soil_rows} soil samples")


if __name__ == "__main__":
    main()
