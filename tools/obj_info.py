# SPDX-License-Identifier: GPL-3.0-or-later
# web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
"""Look inside an OBJ without loading it: why is it grey, why is it far away or not shown?

    py tools/obj_info.py "C:\\path\\to\\model.obj"

Streams the file (works for multi-GB exports) and reports: header comment lines, the material
files and materials used, how many vertices / texture coordinates (vt) / faces it has, whether the
vertices carry colours, the coordinate ranges (are they UTM-sized or local/shifted?) and a plain
verdict. Also reads the .mtl next to it. Read-only."""
import sys, os, re

def main(path):
    if not os.path.isfile(path):
        print("File not found:", path); return
    size = os.path.getsize(path)
    head, mtllibs, usemtl = [], [], {}
    nv = nvt = nvn = nf = ncol = 0
    lo = [float("inf")] * 3; hi = [-float("inf")] * 3
    first_v = None; order = []
    with open(path, "r", errors="replace") as f:
        for i, line in enumerate(f):
            if i < 12: head.append(line.rstrip()[:120])
            if line.startswith("v "):
                t = line.split()
                nv += 1
                try:
                    x, y, z = float(t[1]), float(t[2]), float(t[3])
                except (ValueError, IndexError):
                    continue
                if first_v is None: first_v = (x, y, z)
                if len(t) >= 7: ncol += 1
                for k, v in enumerate((x, y, z)):
                    if v < lo[k]: lo[k] = v
                    if v > hi[k]: hi[k] = v
            elif line.startswith("vt "): nvt += 1
            elif line.startswith("vn "): nvn += 1
            elif line.startswith("f "): nf += 1
            elif line.startswith("mtllib"): mtllibs.append(line.split(None, 1)[1].strip())
            elif line.startswith("usemtl"):
                n = line.split(None, 1)[1].strip(); usemtl[n] = usemtl.get(n, 0) + 1
                if not order or order[-1] != n: order.append(n)
    print(f"\n=== {os.path.basename(path)}  ({size / 1e6:,.1f} MB)")
    print("first lines:"); [print("   |", h) for h in head]
    print(f"\nvertices {nv:,} | texture coords (vt) {nvt:,} | normals {nvn:,} | faces {nf:,} | vertices with colours {ncol:,}")
    print("material files:", mtllibs or "(none named)")
    print("materials used (times each is switched on):", usemtl or "(none)")
    if nv:
        print(f"coordinate range  X {lo[0]:,.3f} .. {hi[0]:,.3f}   Y {lo[1]:,.3f} .. {hi[1]:,.3f}   Z {lo[2]:,.3f} .. {hi[2]:,.3f}")
        print(f"size              {hi[0]-lo[0]:,.2f} x {hi[1]-lo[1]:,.2f} x {hi[2]-lo[2]:,.2f} (file units)")
    folder = os.path.dirname(path)
    for m in mtllibs:
        mp = os.path.join(folder, m)
        if os.path.isfile(mp):
            txt = open(mp, errors="replace").read()
            maps = re.findall(r"map_Kd\s+(.+)", txt)
            print(f"\n{m}: {txt.count('newmtl')} material(s); textures named:", [x.strip() for x in maps] or "none")
            for x in maps:
                print("   ", x.strip(), "->", "found" if os.path.isfile(os.path.join(folder, x.strip())) else "NOT next to the OBJ")
        else:
            print(f"\n{m}: NOT next to the OBJ")
    print("\n--- verdict ---")
    if nv == 0 or nf == 0:
        pass
    elif nvt == 0:
        print("* No texture coordinates (vt): the model was exported WITHOUT its texture, so it can only be grey."
              + (" The vertices do carry colours." if ncol else "")
              + "\n  Fix: export again with the texture ticked (Metashape: File > Export > Export Model > tick 'Export texture').")
    else:
        print("* Texture coordinates present: the texture can be shown.")
    if nv and nf and max(abs(v) for v in lo + hi) < 50000:
        print("* The coordinates are SMALL (local / shifted): this is not UTM.\n"
              "  In Metashape's export dialog the 'Shift' fields move the model to the origin. Export again with Shift 0, 0, 0\n"
              "  (full UTM numbers), or enter that shift under 'Georeference offset (local models)' in the viewer.")
    elif nv and nf:
        print("* The coordinates are large (projected, UTM-sized): placement is fine.")
    if nv == 0 or nf == 0:
        print("* The file is EMPTY (no vertices / no faces): Metashape exported nothing. Untick 'Clip to boundary shapes' in the Export Model dialog\n  (the boundary shape probably does not cover the model) and export again.")

if __name__ == "__main__":
    if len(sys.argv) < 2: print(__doc__)
    else: main(" ".join(sys.argv[1:]).strip('"'))
