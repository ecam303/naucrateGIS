"""Make app/vendor/epsg/projected.json: every projected coordinate system of the EPSG register, as a PROJ string that
proj4js can compute with, so that a project can be in any national grid and not only in UTM or the Greek Grid.

Everything comes from PROJ's own database (through pyproj), which carries the EPSG register:
  * the projection and its parameters: CRS.to_proj4(), with "+axis=neu" removed (a pure change of the ORDER of the two
    numbers; this program, like every GIS, keeps x = east and y = north);
  * the shift of the grid's datum to WGS 84: PROJ's own best transformation that needs no grid file, when it is a single
    Helmert (3 or 7 parameters), written as +towgs84. proj4js cannot read grid files without being given them, and the
    program does not ship any, so for a datum whose best transformation is a grid file (OSGB36, NAD27 ...) the Helmert
    is the fallback and its accuracy, as PROJ states it, is recorded so the program can say it.
Each entry: code -> [name, proj string, [west, south, east, north] of the area of use, metres?, accuracy in m or null]
  accuracy: null = same datum as WGS 84 to within what PROJ calls exact or sub-metre and no shift is applied;
            a number = the stated accuracy of the Helmert that is applied;
            -1 = the datum has NO known shift here: positions against WGS 84 data may be off by hundreds of metres.
Run:  pip install pyproj;  python3 tools/make_epsg_table.py     (then node tools/check_epsg_table.mjs)
"""
import json, re, sys, warnings, os
import pyproj
from pyproj import CRS
from pyproj.transformer import TransformerGroup
from pyproj.aoi import AreaOfInterest
from pyproj.database import query_crs_info
from pyproj.enums import PJType
warnings.filterwarnings("ignore")
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "app", "vendor", "epsg", "projected.json")
WGS84 = CRS.from_epsg(4326)
NUM = r"(-?[\d.]+(?:[eE][-+]?\d+)?)"

def helmert(defn):
    """The +towgs84 of a PROJ pipeline that is a single Helmert between two geocentric conversions; None otherwise."""
    steps = [s.strip() for s in defn.split("step")[1:]]
    core = [s for s in steps if not re.match(r"(inv )?proj=(unitconvert|push|pop|cart|axisswap|longlat)\b", s)]
    if len(core) != 1 or "proj=helmert" not in core[0]: return None
    s = core[0]
    if re.search(r"\b(dx|drx|t_epoch|exact)\b", s): return None            # moving plates: not a fixed shift
    g = lambda k: float((re.search(rf"\b{k}={NUM}", s) or [0, 0])[1])
    p = [g("x"), g("y"), g("z"), g("rx"), g("ry"), g("rz"), g("s")]
    if "convention=coordinate_frame" in s: p[3:6] = [-v for v in p[3:6]]    # +towgs84 is position-vector
    if s.startswith("inv "): p = [-v for v in p]                           # the inverse of a small Helmert, to first order
    return p

shift_cache = {}
def datum_shift(crs):
    g = crs.geodetic_crs
    a = crs.area_of_use
    # A datum can have several published shifts, each for one country or region (Beijing 1954, ED50 ...): PROJ ranks
    # them for the area the GRID is used in, so the shift is looked up per grid's area, not once per datum.
    box = (round(a.west, 1), round(a.south, 1), round(a.east, 1), round(a.north, 1)) if a else None
    key = (g.to_authority() or g.to_wkt(), box)
    if key in shift_cache: return shift_cache[key]
    out = ("none", -1)
    try:
        aoi = AreaOfInterest(*box) if box and box[0] < box[2] else None
        tg = TransformerGroup(g, WGS84, always_xy=True, area_of_interest=aoi)
        for t in tg.transformers:
            d, acc = t.definition, t.accuracy
            if "grid" in d or "deformation" in d: continue
            if d.startswith("proj=noop") or (not re.search(r"proj=(helmert|molodensky|molobadekas)", d) and "cart" not in d):
                out = ("same", None if acc is None or acc < 0 or acc <= 2 else acc)
                if acc is not None and acc < 0: out = ("none", -1)             # PROJ's "ballpark": it does not know
                break
            h = helmert(d)
            if h: out = (h, acc if acc and acc > 0 else None); break
    except Exception:
        pass
    shift_cache[key] = out
    return out

table, skipped = {}, {}
infos = query_crs_info(auth_name="EPSG", pj_types=PJType.PROJECTED_CRS)
for n, info in enumerate(infos):
    if info.deprecated: continue
    try:
        crs = CRS.from_epsg(int(info.code))
        p = crs.to_proj4()
    except Exception as e:
        skipped["no proj string"] = skipped.get("no proj string", 0) + 1; continue
    p = re.sub(r"\s\+axis=neu\b", "", p)
    p = re.sub(r"\s\+(no_defs|type=crs)\b", "", p)
    p = re.sub(r"\s\+towgs84=\S+", "", p)
    kind, acc = datum_shift(crs)
    if isinstance(kind, list):
        p += " +towgs84=" + ",".join(f"{v:.10g}" for v in (kind if any(kind[3:]) else kind[:3]))
    metres = not re.search(r"\+units=(?!m\b)\S+|\+to_meter=(?!1(\.0+)?\b)", p)
    a = crs.area_of_use
    box = [round(a.west, 2), round(a.south, 2), round(a.east, 2), round(a.north, 2)] if a else None
    table[info.code] = [crs.name, p, box, 1 if metres else 0, acc]
    if n % 800 == 0: print(n, "of", len(infos), file=sys.stderr)
doc = {"about": "Projected coordinate systems of the EPSG register as PROJ strings for proj4js; made by tools/make_epsg_table.py "
                f"from the database of PROJ {pyproj.proj_version_str} (which carries EPSG {pyproj.database.get_database_metadata('EPSG.VERSION')}). "
                "The EPSG register is maintained by the IOGP Geomatics Committee (epsg.org); this is a derived, reduced form of it, not the register itself.",
       "fields": ["name", "proj", "area [west, south, east, north]", "metres", "accuracy of the shift to WGS 84 (null exact or sub-2 m, -1 not known)"],
       "crs": table}
json.dump(doc, open(OUT, "w"), separators=(",", ":"), ensure_ascii=False)
# Reference positions for the second step: the centre of each area, through PROJ's best transformation (x, y) and
# through PROJ given the very string written above (x2, y2).
from pyproj import Transformer
ref = {}
for c, (name, p, box, m, acc) in table.items():
    if not box: continue
    lon = (box[0] + box[2]) / 2 if box[0] <= box[2] else ((box[0] + box[2] + 360) / 2 + 180) % 360 - 180
    lat = (box[1] + box[3]) / 2
    try:
        x, y = Transformer.from_crs(4326, int(c), always_xy=True).transform(lon, lat)
        x2, y2 = Transformer.from_crs(WGS84, CRS.from_proj4(p), always_xy=True).transform(lon, lat)
        if all(map(lambda v: v == v and abs(v) < 1e12, (x, y, x2, y2))): ref[c] = [lon, lat, x, y, x2, y2]
    except Exception:
        pass
json.dump(ref, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".epsg_reference.json"), "w"))
print(len(table), "grids;", os.path.getsize(OUT), "bytes;", skipped)
print({k: sum(1 for v in table.values() if (v[4] == -1) == (k == "no shift known")) for k in ("no shift known",)})
import subprocess
subprocess.run(["node", os.path.join(os.path.dirname(os.path.abspath(__file__)), "check_epsg_table.mjs")], check=True)
