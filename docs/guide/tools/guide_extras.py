# SPDX-License-Identifier: GPL-3.0-or-later
# Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
"""
The made-up site's extras, for the tabs that need more than context surfaces and finds. Called by make_guide_site.py.
Everything here is drawn from nothing by this file: no photograph, scan or measurement of anything real is used.

    end_of_season_model   TrenchA/A_EoS_2026.obj    a floor with a pit and two walls   -> Architecture tab
    object_model          Objects/SF-A-001_cup.obj  a small cup turned on a lathe      -> Objects tab
    thin_section          thin_section_S-A-13.jpg   grains in a matrix, with a scale   -> Sections tab
    old_plan              old_plan_1968.png         an inked plan with levels          -> Plan Studio tab
    soil_chemistry        soil_chemistry.csv        P, Ca, Fe per sample               -> Correlations tab

Why these choices
-----------------
* The models are written as OBJ with one texture each, the same form as the context surfaces, so the program reads
  them exactly as it reads a model from photogrammetry.
* The end-of-season model has a few thousand evenly sized triangles, because the Phasing tool paints triangles: a
  wall made of twelve large triangles could not be painted in parts.
* The soil values carry one planted pattern (phosphorus is higher in the "Ashy layer" and "Floor" contexts), only so
  that the Correlations tab has something to find. It is a property of this generator, not of any site.
* The pictures say "invented" on their face, so a copy that leaves the guide still says what it is.
"""
from __future__ import annotations

import csv
import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont


def _font(size):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:                                    # an older Pillow: one fixed small font
        return ImageFont.load_default()


# ---------------------------------------------------------------------------------------------------------------------
# Meshes
# ---------------------------------------------------------------------------------------------------------------------
class Mesh:
    """Vertices, texture coordinates and triangles, written as OBJ + MTL + JPG."""

    def __init__(self):
        self.v, self.vt, self.f = [], [], []

    def patch(self, p0, du, dv, nu, nv, uv0, uv1, lift=None):
        """A grid of nu x nv cells from corner p0 along the edges du and dv. uv0..uv1 is its rectangle in the texture.
        lift(s, t) -> metres added along z, for an uneven surface. The triangles face along du x dv."""
        base = len(self.v)
        for j in range(nv + 1):
            for i in range(nu + 1):
                s, t = i / nu, j / nv
                x, y, z = (p0[k] + du[k] * s + dv[k] * t for k in range(3))
                self.v.append((x, y, z + (lift(s, t) if lift else 0.0)))
                self.vt.append((uv0[0] + (uv1[0] - uv0[0]) * s, uv0[1] + (uv1[1] - uv0[1]) * t))
        for j in range(nv):
            for i in range(nu):
                a = base + j * (nu + 1) + i
                b, c, d = a + 1, a + nu + 2, a + nu + 1
                self.f += [(a, b, c), (a, c, d)]

    def box(self, x0, y0, x1, y1, zb, zt, uv0, uv1, cell=0.25):
        """A wall: a box with its top and four sides (no underside), in cells of about `cell` metres."""
        nx, ny = max(1, round((x1 - x0) / cell)), max(1, round((y1 - y0) / cell))
        nz = max(1, round((zt - zb) / cell))
        w, d, h = x1 - x0, y1 - y0, zt - zb
        self.patch((x0, y0, zt), (w, 0, 0), (0, d, 0), nx, ny, uv0, uv1)                       # top
        self.patch((x0, y0, zb), (w, 0, 0), (0, 0, h), nx, nz, uv0, uv1)                       # south face
        self.patch((x1, y1, zb), (-w, 0, 0), (0, 0, h), nx, nz, uv0, uv1)                      # north face
        self.patch((x1, y0, zb), (0, d, 0), (0, 0, h), ny, nz, uv0, uv1)                       # east face
        self.patch((x0, y1, zb), (0, -d, 0), (0, 0, h), ny, nz, uv0, uv1)                      # west face

    def write(self, folder: Path, stem: str, texture: Image.Image, note: str, digits=4):
        folder.mkdir(parents=True, exist_ok=True)
        lines = [f"# {note}", f"mtllib {stem}.mtl"]
        lines += [f"v {x:.{digits}f} {y:.{digits}f} {z:.{digits}f}" for x, y, z in self.v]
        lines += [f"vt {u:.4f} {v:.4f}" for u, v in self.vt]
        lines.append(f"usemtl {stem}_mat")
        lines += [f"f {a + 1}/{a + 1} {b + 1}/{b + 1} {c + 1}/{c + 1}" for a, b, c in self.f]
        (folder / f"{stem}.obj").write_text("\n".join(lines) + "\n")
        (folder / f"{stem}.mtl").write_text(f"newmtl {stem}_mat\nKa 1 1 1\nKd 1 1 1\nd 1\nillum 1\nmap_Kd {stem}.jpg\n")
        texture.convert("RGB").save(folder / f"{stem}.jpg", quality=88)
        return [f"{stem}.{e}" for e in ("obj", "mtl", "jpg")]


def _soil_and_stone(seed, size=512):
    """One texture: the left half is trodden earth, the right half is dry-stone walling."""
    rnd = random.Random(seed)
    im = Image.new("RGB", (size * 2, size), (150, 118, 84))
    d = ImageDraw.Draw(im)
    for _ in range(2600):                                 # earth: specks and small stones
        x, y, r = rnd.uniform(0, size), rnd.uniform(0, size), rnd.uniform(1, 5)
        g = rnd.randint(-28, 28)
        d.ellipse((x - r, y - r, x + r, y + r), fill=(150 + g, 118 + g, 84 + g))
    for _ in range(5):                                    # darker patches
        x, y, r = rnd.uniform(0, size), rnd.uniform(0, size), rnd.uniform(40, 90)
        d.ellipse((x - r, y - r * 0.7, x + r, y + r * 0.7), fill=(118, 92, 66))
    d.rectangle((size, 0, size * 2, size), fill=(96, 90, 84))
    y = 0
    while y < size:                                       # stones laid in rough courses
        h = rnd.randint(34, 58)
        x = size + rnd.randint(-30, 0)
        while x < size * 2:
            w = rnd.randint(50, 120)
            g = rnd.randint(-22, 26)
            d.rounded_rectangle((max(x, size) + 3, y + 3, min(x + w, size * 2) - 3, y + h - 3), radius=9,
                                fill=(168 + g, 162 + g, 150 + g), outline=(70, 66, 62))
            x += w
        y += h
    return im.filter(ImageFilter.GaussianBlur(1.1))


def end_of_season_model(folder: Path, code: str, x0, y0, size, zfloor, year=2026):
    """The trench as it was left: an uneven floor with a shallow pit, a long wall on the west side and a shorter wall
    on the south side with a gap for a doorway. Named <code>_EoS_<year>, which is how the program knows it."""
    rnd = random.Random(31)
    ph = [(rnd.uniform(0, 6.28), rnd.uniform(0, 6.28)) for _ in range(3)]

    def lift(s, t):                                       # gentle unevenness, and a pit in the north-east quarter
        z = sum(0.02 * math.sin(6.28 * (k + 1) * s + a) * math.cos(6.28 * (k + 1) * t + b) for k, (a, b) in enumerate(ph))
        return z - 0.30 * math.exp(-(((s - 0.68) / 0.16) ** 2 + ((t - 0.62) / 0.16) ** 2))

    m = Mesh()
    n = round(size / 0.125)
    m.patch((x0, y0, zfloor), (size, 0, 0), (0, size, 0), n, n, (0.0, 0.0), (0.5, 1.0), lift)
    top = zfloor + 0.85
    m.box(x0 + 0.15, y0 + 0.15, x0 + 0.70, y0 + size - 0.30, zfloor - 0.05, top, (0.5, 0.0), (1.0, 1.0))             # west wall
    m.box(x0 + 0.70, y0 + 0.15, x0 + 2.40, y0 + 0.70, zfloor - 0.05, top - 0.15, (0.5, 0.0), (1.0, 1.0))            # south wall
    m.box(x0 + 3.30, y0 + 0.15, x0 + size - 0.30, y0 + 0.70, zfloor - 0.05, top - 0.25, (0.5, 0.0), (1.0, 1.0))     # ... after the doorway
    return m.write(folder, f"{code}_EoS_{year}", _soil_and_stone(7), "invented end-of-season model of the guide's made-up site"), len(m.f)


def object_model(folder: Path, stem: str):
    """A small cup, 9 cm high, made by turning a profile round its axis. Its own coordinates, in metres, standing on
    z = 0: an object model is not georeferenced."""
    profile = [(0.000, 0.000), (0.022, 0.000), (0.026, 0.004), (0.030, 0.015), (0.039, 0.035), (0.045, 0.055),
               (0.047, 0.072), (0.045, 0.084), (0.047, 0.090),                                    # outside, foot to lip
               (0.044, 0.090), (0.042, 0.083), (0.043, 0.071), (0.041, 0.055), (0.035, 0.036),
               (0.026, 0.017), (0.018, 0.008), (0.000, 0.007)]                                    # inside, lip to bottom
    seg = 64
    m = Mesh()
    length = [0.0]
    for (r0, z0), (r1, z1) in zip(profile, profile[1:]):
        length.append(length[-1] + math.hypot(r1 - r0, z1 - z0))
    for j, (r, z) in enumerate(profile):
        for i in range(seg + 1):
            a = 2 * math.pi * i / seg
            m.v.append((r * math.cos(a), r * math.sin(a), z))
            m.vt.append((i / seg, length[j] / length[-1]))
    for j in range(len(profile) - 1):
        for i in range(seg):
            a = j * (seg + 1) + i
            b, c, d = a + 1, a + seg + 2, a + seg + 1
            m.f += [(a, b, c), (a, c, d)]
    rnd = random.Random(5)
    w, h = 1024, 512
    tex = Image.new("RGB", (w, h), (186, 112, 74))
    d = ImageDraw.Draw(tex)
    for _ in range(5000):                                 # the fabric: fine specks
        x, y = rnd.uniform(0, w), rnd.uniform(0, h)
        g = rnd.randint(-24, 24)
        d.point((x, y), fill=(186 + g, 112 + g, 74 + g))
    out_top = int(h * length[8] / length[-1])             # texture rows of the outside (v runs foot to lip, then inside)
    for frac, thick in ((0.55, 10), (0.80, 6), (0.86, 6)):  # painted bands round the body and under the lip
        y = int(out_top * frac)
        d.rectangle((0, h - y - thick, w, h - y), fill=(72, 40, 32))
    for i in range(16):                                   # a row of strokes between the bands
        x = int(w * (i + 0.5) / 16)
        d.line((x - 14, h - int(out_top * 0.62), x + 14, h - int(out_top * 0.76)), fill=(72, 40, 32), width=7)
    return m.write(folder, stem, tex.filter(ImageFilter.GaussianBlur(0.8)), "invented object model of the guide's made-up site", digits=5)


# ---------------------------------------------------------------------------------------------------------------------
# Pictures
# ---------------------------------------------------------------------------------------------------------------------
def thin_section(path: Path, label: str):
    """A thin section as it might look under the microscope: a fine brown groundmass, angular pale grains, dark opaque
    grains, a few voids and a band of ash. A 1 mm scale bar is drawn in, as on a real micrograph."""
    rnd = random.Random(11)
    w, h = 1600, 1000
    im = Image.new("RGB", (w, h), (146, 108, 76))
    d = ImageDraw.Draw(im)
    for _ in range(9000):                                 # the groundmass
        x, y, r = rnd.uniform(0, w), rnd.uniform(0, h), rnd.uniform(1, 4)
        g = rnd.randint(-20, 20)
        d.ellipse((x - r, y - r, x + r, y + r), fill=(146 + g, 108 + g, 76 + g))
    band = [(0, 430), (400, 400), (900, 450), (1600, 410), (1600, 520), (900, 560), (400, 500), (0, 540)]
    d.polygon(band, fill=(96, 86, 80))                    # the ashy band
    for _ in range(1500):
        x, y = rnd.uniform(0, w), rnd.uniform(400, 560)
        d.point((x, y), fill=(40, 36, 34))

    def grain(cx, cy, r, fill, edge):
        n = rnd.randint(5, 8)
        pts = [(cx + r * rnd.uniform(0.6, 1.0) * math.cos(6.283 * k / n + rnd.uniform(-0.2, 0.2)),
                cy + r * rnd.uniform(0.6, 1.0) * math.sin(6.283 * k / n + rnd.uniform(-0.2, 0.2))) for k in range(n)]
        d.polygon(pts, fill=fill, outline=edge)

    for _ in range(170):                                  # pale angular grains (quartz-like)
        g = rnd.randint(-18, 14)
        grain(rnd.uniform(0, w), rnd.uniform(0, h), rnd.uniform(8, 34), (226 + g, 222 + g, 208 + g), (120, 100, 80))
    for _ in range(60):                                   # opaque grains
        grain(rnd.uniform(0, w), rnd.uniform(0, h), rnd.uniform(5, 16), (34, 30, 28), (20, 18, 16))
    for _ in range(26):                                   # voids: the slide shows through
        x, y, rx, ry = rnd.uniform(0, w), rnd.uniform(0, h), rnd.uniform(12, 48), rnd.uniform(8, 26)
        d.ellipse((x - rx, y - ry, x + rx, y + ry), fill=(244, 240, 228), outline=(150, 120, 90))
    im = im.filter(ImageFilter.GaussianBlur(0.9))
    d = ImageDraw.Draw(im)
    d.rectangle((1250, 915, 1550, 975), fill=(255, 255, 255))                                   # the scale: 250 px = 1 mm
    d.rectangle((1275, 935, 1525, 945), fill=(0, 0, 0))
    d.text((1368, 948), "1 mm", fill=(0, 0, 0), font=_font(22))
    d.rectangle((0, 0, 620, 44), fill=(255, 255, 255))
    d.text((12, 8), f"{label}  ·  invented picture, not a real thin section", fill=(0, 0, 0), font=_font(22))
    path.parent.mkdir(parents=True, exist_ok=True)
    im.save(path, quality=90)


def old_plan(path: Path):
    """An inked excavation plan of the kind found in an old archive: a 5 m square, two walls in outline with stones,
    a pit, spot levels, a north arrow and a drawn scale. 100 pixels are 1 metre; the corner crosses are the grid pegs
    a person would use as control points."""
    rnd = random.Random(1968)
    w, h = 1000, 800
    im = Image.new("RGB", (w, h), (238, 229, 205))
    d = ImageDraw.Draw(im)
    for _ in range(40):                                   # foxing and stains of an old sheet
        x, y, r = rnd.uniform(0, w), rnd.uniform(0, h), rnd.uniform(15, 70)
        d.ellipse((x - r, y - r, x + r, y + r), fill=(232 + rnd.randint(-6, 4), 221 + rnd.randint(-6, 4), 194 + rnd.randint(-6, 4)))
    im = im.filter(ImageFilter.GaussianBlur(6))
    d = ImageDraw.Draw(im)
    ink = (38, 34, 46)
    ox, oy, s = 150, 650, 100                              # the square's south-west peg, and pixels per metre
    P = lambda e, n: (ox + e * s, oy - n * s)

    def wobbly(pts, width=3):                             # a ruled line drawn by hand: nearly straight
        for (a, b) in zip(pts, pts[1:]):
            steps = max(2, int(math.hypot(b[0] - a[0], b[1] - a[1]) / 25))
            run = [(a[0] + (b[0] - a[0]) * k / steps + rnd.uniform(-1.2, 1.2), a[1] + (b[1] - a[1]) * k / steps + rnd.uniform(-1.2, 1.2)) for k in range(steps + 1)]
            d.line(run, fill=ink, width=width)

    wobbly([P(0, 0), P(5, 0), P(5, 5), P(0, 5), P(0, 0)], 3)                                    # the trench edge
    for e, n in ((0, 0), (5, 0), (5, 5), (0, 5)):                                               # the grid pegs
        x, y = P(e, n)
        d.line((x - 14, y, x + 14, y), fill=ink, width=2)
        d.line((x, y - 14, x, y + 14), fill=ink, width=2)
        d.text((x + (10 if e else -62), y + (8 if not n else -30)), f"{100 + e}E/{200 + n}N", fill=ink, font=_font(15))
    for (e0, n0, e1, n1) in ((0.15, 0.15, 0.70, 4.70), (0.70, 0.15, 2.40, 0.70), (3.30, 0.15, 4.70, 0.70)):   # walls
        wobbly([P(e0, n0), P(e1, n0), P(e1, n1), P(e0, n1), P(e0, n0)], 2)
        for _ in range(int((e1 - e0) * (n1 - n0) * 9)):                                         # their stones
            e, n = rnd.uniform(e0 + 0.08, e1 - 0.08), rnd.uniform(n0 + 0.08, n1 - 0.08)
            x, y = P(e, n)
            rx, ry = rnd.uniform(7, 15), rnd.uniform(6, 12)
            d.ellipse((x - rx, y - ry, x + rx, y + ry), outline=ink, width=1)
    cx, cy = P(3.4, 3.1)                                                                         # the pit, hachured
    d.ellipse((cx - 80, cy - 70, cx + 80, cy + 70), outline=ink, width=2)
    for k in range(20):
        a = 6.283 * k / 20
        d.line((cx + 80 * math.cos(a), cy + 70 * math.sin(a), cx + 62 * math.cos(a), cy + 54 * math.sin(a)), fill=ink, width=1)
    d.text((cx - 22, cy - 10), "Pit 5", fill=ink, font=_font(17))
    d.text(P(0.2, 2.6), "Wall 1", fill=ink, font=_font(17))
    d.text(P(1.1, 1.05), "Wall 2", fill=ink, font=_font(17))
    for e, n, z in ((1.6, 2.2, "98.74"), (2.6, 4.2, "98.77"), (4.3, 1.6, "98.72"), (3.4, 3.1, "98.46"), (0.4, 4.0, "99.58")):   # spot levels
        x, y = P(e, n)
        d.polygon([(x, y - 16), (x - 7, y - 30), (x + 7, y - 30)], outline=ink)
        d.text((x + 10, y - 34), z, fill=ink, font=_font(15))
    nx, ny = 880, 150                                                                            # north arrow
    d.line((nx, ny + 60, nx, ny - 50), fill=ink, width=3)
    d.polygon([(nx, ny - 70), (nx - 12, ny - 40), (nx + 12, ny - 40)], fill=ink)
    d.text((nx - 7, ny - 100), "N", fill=ink, font=_font(22))
    sx, sy = 660, 730                                                                            # the drawn scale: 2 m
    d.rectangle((sx, sy, sx + 100, sy + 10), fill=ink)
    d.rectangle((sx + 100, sy, sx + 200, sy + 10), outline=ink, width=2)
    for k, t in enumerate(("0", "1", "2 m")):
        d.text((sx + 100 * k - 4, sy + 14), t, fill=ink, font=_font(15))
    d.text((40, 30), "TELL EXAMPLE   Trench A   plan at the end of the season   1:50", fill=ink, font=_font(21))
    d.text((40, 60), "drawn 14 Aug 1968   levels in metres above datum", fill=ink, font=_font(16))
    d.text((40, 765), "Invented drawing for the Naucrate GIS guide. Not a record of any excavation.", fill=(120, 60, 50), font=_font(15))
    path.parent.mkdir(parents=True, exist_ok=True)
    im.save(path)


# ---------------------------------------------------------------------------------------------------------------------
# Soil chemistry
# ---------------------------------------------------------------------------------------------------------------------
def soil_chemistry(path: Path, contexts):
    """Three soil samples per context with phosphorus, calcium and iron (mg/kg), as a spreadsheet a soil laboratory
    might send. contexts: (trench code, number, title, x, y, z) for each. Phosphorus is PLANTED higher in the contexts
    called "Ashy layer" and "Floor"; calcium and iron are noise. Returns the number of rows."""
    rnd = random.Random(77)
    rows = []
    for code, number, title, x, y, z in contexts:
        base_p = 900 if title in ("Ashy layer", "Floor") else 330
        for s in range(3):
            rows.append([f"SOIL-{code}{number}-{s + 1}", number, code,
                         round(base_p * rnd.uniform(0.75, 1.3)), round(rnd.uniform(14000, 42000)), round(rnd.uniform(18000, 31000)),
                         f"{z - 0.05:.2f}", f"{x + rnd.uniform(-1.2, 1.2):.2f}", f"{y + rnd.uniform(-1.2, 1.2):.2f}"])
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows([["Sample", "Context", "Trench", "P", "Ca", "Fe", "Elev", "X", "Y"]] + rows)
    return len(rows)
