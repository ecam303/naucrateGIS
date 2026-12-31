# SPDX-License-Identifier: GPL-3.0-or-later
"""Naucrate GIS: import a CSV or Excel table into the starter tables (schema "naucrate").

    py server.py --import-table contexts.xlsx --into context            (preview: nothing is written)
    py server.py --import-table contexts.xlsx --into context --apply    (write it)

Like --create-starter-tables this is a command you type, not something the viewer does: the viewer stays read-only.

How it works (and why):
  * The first row of the sheet names the columns. Names are matched to the starter tables' columns in a forgiving way
    ("Context No.", "context_number" and "CONTEXT" all mean the context number); anything that cannot be matched is
    listed, never guessed. `--map "Their name=our field"` fixes a match by hand.
  * Contexts, sub-units, finds, bags, samples and photos are tied to their context by TRENCH CODE + CONTEXT NUMBER
    (the way you say it in the field), never by the database's internal numbers. A trench that is not there yet is made.
  * The preview counts what would be added, what is already there (a second run never makes doubles: rows are matched on
    the same keys the tables are unique on) and every row that has a problem, with its row number in the sheet.
  * --apply writes everything in ONE transaction: either all of it goes in, or (on any error) none of it.
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import re
from pathlib import Path

SCHEMA = "naucrate"


def norm(h) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(h or "").lower())


# field: (aliases, type) ; type: text, int, num, date. "x", "y", "z" are the position (see POSITION below)
CONTEXT_LINK = {
    "trench": (["trench", "trenchcode", "area", "sector", "op", "operation", "square"], "text"),
    "context": (["context", "contextno", "contextnumber", "contextnr", "ctx", "su", "stratunit", "locus", "number", "no"], "int"),
    "unit": (["unit", "subunit", "unitno", "asu", "spit", "subcontext"], "int"),
}
TARGETS = {
    "trench": {"table": "trench", "key": ["code"], "fields": {
        "code": (["code", "trench", "trenchcode", "id", "name", "area", "sector"], "text"), "name": (["name", "fullname", "label"], "text"),
        "project": (["project", "site"], "text"), "area": (["area", "sector", "zone"], "text"), "description": (["description", "notes", "remarks"], "text")},
        "required": ["code"]},
    "context": {"table": "context", "key": ["trench", "number"], "link": ["trench"], "fields": {
        "number": (["context", "contextno", "contextnumber", "contextnr", "ctx", "su", "number", "no", "id"], "int"),
        "context_type": (["contexttype", "type", "category", "kind"], "text"), "title": (["title", "name", "label", "shortdescription"], "text"),
        "description": (["description", "desc", "notes", "remarks"], "text"), "interpretation": (["interpretation", "interpret"], "text"),
        "phase": (["phase", "period"], "text"), "status": (["status", "state"], "text"),
        "opened": (["opened", "open", "start", "startdate", "dateopened", "begun"], "date"), "closed": (["closed", "close", "end", "enddate", "dateclosed", "finished"], "date")},
        "required": ["number"], "extra": {"trench": CONTEXT_LINK["trench"]}},
    "unit": {"table": "unit", "key": ["context", "number"], "link": ["trench", "context"], "fields": {
        "number": (["unit", "subunit", "unitno", "asu", "spit", "number", "no"], "int"), "title": (["title", "name"], "text"),
        "description": (["description", "desc", "notes"], "text"), "opened": (["opened", "start", "startdate"], "date"), "closed": (["closed", "end", "enddate"], "date")},
        "required": ["number"], "extra": {k: CONTEXT_LINK[k] for k in ("trench", "context")}},
    "find": {"table": "find", "key": ["identifier"], "link": ["trench", "context", "unit"], "optional_link": True, "position": True, "fields": {
        "identifier": (["identifier", "find", "findno", "findnumber", "sf", "sfno", "specialfind", "id", "objectid", "number"], "text"),
        "category": (["category", "class", "type", "findtype"], "text"), "material": (["material", "fabric", "ware"], "text"),
        "object_type": (["objecttype", "object", "form", "shape"], "text"), "description": (["description", "desc", "notes"], "text"),
        "date_found": (["datefound", "date", "found"], "date"), "length_mm": (["lengthmm", "length", "l"], "num"),
        "width_mm": (["widthmm", "width", "w"], "num"), "height_mm": (["heightmm", "thickness", "h"], "num"), "weight_g": (["weightg", "weight", "mass"], "num")},
        "required": ["identifier"], "extra": {k: CONTEXT_LINK[k] for k in CONTEXT_LINK}},
    "bag": {"table": "bag", "key": ["identifier", "material", "context", "unit"], "link": ["trench", "context", "unit"], "fields": {
        "identifier": (["identifier", "bag", "bagno", "bagnumber", "id", "number"], "text"), "material": (["material", "fabric", "type", "class"], "text"),
        "object_count": (["objectcount", "count", "sherds", "n", "quantity", "number"], "int"), "weight_g": (["weightg", "weight", "mass"], "num"),
        "date_collected": (["datecollected", "date", "collected"], "date"), "notes": (["notes", "description", "remarks"], "text")},
        "required": ["material"], "extra": {k: CONTEXT_LINK[k] for k in CONTEXT_LINK}},
    "sample": {"table": "sample", "key": ["identifier"], "link": ["trench", "context", "unit"], "optional_link": True, "position": True, "fields": {
        "identifier": (["identifier", "sample", "sampleno", "samplenumber", "id", "number"], "text"),
        "sample_type": (["sampletype", "type", "kind", "category"], "text"), "description": (["description", "desc", "notes"], "text"),
        "date_taken": (["datetaken", "date", "taken"], "date")},
        "required": ["identifier"], "extra": {k: CONTEXT_LINK[k] for k in CONTEXT_LINK}},
    "photo": {"table": "photo", "key": ["url", "context"], "link": ["trench", "context", "unit"], "fields": {
        "url": (["url", "link", "image", "photo", "file", "path"], "text"), "thumbnail_url": (["thumbnailurl", "thumbnail", "thumb"], "text"),
        "caption": (["caption", "description", "title", "notes"], "text"), "taken": (["taken", "date", "datetaken"], "date")},
        "required": ["url"], "extra": {k: CONTEXT_LINK[k] for k in CONTEXT_LINK}},
    "stratigraphy": {"table": "stratigraphy", "key": ["above", "below"], "fields": {
        "above": (["above", "later", "over", "from", "context", "upper"], "int"), "below": (["below", "earlier", "under", "to", "lower"], "int"),
        "relation": (["relation", "relationship", "type"], "text")}, "required": ["above", "below"], "extra": {"trench": CONTEXT_LINK["trench"]}},
}
POSITION = {"x": ["x", "easting", "east", "e"], "y": ["y", "northing", "north", "n"], "z": ["z", "height", "elevation", "level", "altitude"]}


class ImportProblem(Exception):
    """Something about the file or the options that has to be fixed before anything can be done (plain words)."""


# ---- reading the sheet ------------------------------------------------------------------------------------------- #
def read_sheet(path: str, sheet: str | None = None) -> tuple[list[str], list[list]]:
    """(headers, rows) of a .csv/.tsv/.txt or .xlsx file; empty rows are dropped."""
    p = Path(path)
    if not p.is_file():
        raise ImportProblem(f"The file {path} was not found.")
    ext = p.suffix.lower()
    if ext in (".xlsx", ".xlsm"):
        try:
            import openpyxl
        except ImportError:
            raise ImportProblem("Reading Excel files needs one extra package: run   py -m pip install openpyxl   (or save the sheet as CSV from Excel).")
        wb = openpyxl.load_workbook(p, read_only=True, data_only=True)
        if sheet and sheet not in wb.sheetnames:
            raise ImportProblem(f"There is no sheet called '{sheet}' (the sheets are: {', '.join(wb.sheetnames)}).")
        ws = wb[sheet] if sheet else wb[wb.sheetnames[0]]
        rows = [list(r) for r in ws.iter_rows(values_only=True)]
    elif ext in (".csv", ".tsv", ".txt"):
        raw = p.read_bytes()
        for enc in ("utf-8-sig", "cp1252"):
            try:
                text = raw.decode(enc); break
            except UnicodeDecodeError:
                continue
        first = text.splitlines()[0] if text.strip() else ""
        delim = max([",", ";", "\t", "|"], key=first.count) if first else ","
        rows = [r for r in csv.reader(io.StringIO(text), delimiter=delim)]
    else:
        raise ImportProblem("Use a .csv or .xlsx file (in Excel: File > Save As > CSV).")
    rows = [r for r in rows if any(str(c).strip() for c in r if c is not None)]
    if not rows:
        raise ImportProblem("The sheet is empty.")
    headers = [str(h).strip() if h is not None else "" for h in rows[0]]
    return headers, rows[1:]


# ---- matching the columns ------------------------------------------------------------------------------------------ #
def match_columns(kind: str, headers: list[str], overrides: dict | None = None) -> tuple[dict, list[str]]:
    """({field: column index}, [headers that matched nothing]). Overrides {"Their name": "our field"} win."""
    spec = TARGETS[kind]
    fields = dict(spec["fields"]); fields.update(spec.get("extra", {}))
    for ax, al in POSITION.items():
        if spec.get("position"):
            fields[ax] = (al, "num")
    h = [norm(x) for x in headers]
    found: dict[str, int] = {}
    over = {norm(k): v for k, v in (overrides or {}).items()}
    for i, n in enumerate(h):
        if n in over:
            if over[n] not in fields:
                raise ImportProblem(f"'{over[n]}' is not a field of {kind} (the fields are: {', '.join(fields)}).")
            found[over[n]] = i
    # the order of the fields is the order of preference; an exact header match beats a looser alias
    for field, (aliases, _t) in fields.items():
        if field in found:
            continue
        for a in aliases:
            idx = [i for i, n in enumerate(h) if n == a and i not in found.values()]
            if idx:
                found[field] = idx[0]; break
    unmatched = [headers[i] for i in range(len(headers)) if i not in found.values() and headers[i]]
    return found, unmatched


# ---- values ------------------------------------------------------------------------------------------------------- #
def _clean(v):
    if v is None:
        return None
    if isinstance(v, str):
        v = v.strip()
        return v or None
    return v


def parse_value(v, typ: str):
    v = _clean(v)
    if v is None:
        return None
    if typ == "text":
        return str(int(v)) if isinstance(v, float) and v == int(v) else str(v)
    if typ == "int":
        if isinstance(v, (int, float)) and float(v) == int(v):
            return int(v)
        s = re.sub(r"^[A-Za-z]+[\s_-]*", "", str(v).strip()) if re.search(r"\d", str(v)) else str(v)
        if re.fullmatch(r"-?\d+(\.0+)?", s):
            return int(float(s))
        raise ValueError(f"'{v}' is not a whole number")
    if typ == "num":
        if isinstance(v, (int, float)):
            return float(v)
        try:
            return float(str(v).replace(",", "."))
        except ValueError:
            raise ValueError(f"'{v}' is not a number")
    if typ == "date":
        if isinstance(v, dt.datetime):
            return v.date()
        if isinstance(v, dt.date):
            return v
        s = str(v)
        for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d.%m.%Y", "%d-%m-%Y", "%Y/%m/%d"):
            try:
                return dt.datetime.strptime(s, fmt).date()
            except ValueError:
                continue
        raise ValueError(f"'{v}' is not a date (use 2026-07-14 or 14/07/2026)")
    return v


def parse_rows(kind: str, headers, rows, overrides=None, trench: str | None = None):
    """-> (records, problems, matched, unmatched). A record is {field: value, '_row': sheet row number}."""
    spec = TARGETS[kind]
    fields = dict(spec["fields"]); fields.update(spec.get("extra", {}))
    if spec.get("position"):
        for ax, al in POSITION.items():
            fields[ax] = (al, "num")
    cols, unmatched = match_columns(kind, headers, overrides)
    problems, records = [], []
    for need in spec["required"]:
        if need not in cols:
            raise ImportProblem(f"No column of the sheet could be read as '{need}' ({', '.join(fields[need][0][:4])}...). "
                                f"The columns are: {', '.join(h for h in headers if h)}. Fix it with --map \"<your column>={need}\".")
    for n, r in enumerate(rows, start=2):
        rec, bad = {"_row": n}, False
        for field, i in cols.items():
            try:
                rec[field] = parse_value(r[i] if i < len(r) else None, fields[field][1])
            except ValueError as exc:
                problems.append(f"row {n}: {field}: {exc}"); bad = True
        if trench and not rec.get("trench"):
            rec["trench"] = trench
        for need in spec["required"]:
            if rec.get(need) is None and not bad:
                problems.append(f"row {n}: {need} is empty"); bad = True
        link = spec.get("link", [])
        if "trench" in link and not rec.get("trench") and not bad and not (spec.get("optional_link") and rec.get("context") is None):
            problems.append(f"row {n}: no trench (add a trench column or use --trench A)"); bad = True
        if spec.get("position") and any(rec.get(a) is not None for a in "xy") and (rec.get("x") is None or rec.get("y") is None):
            problems.append(f"row {n}: a position needs both x and y"); bad = True
        if "context" in link and kind in ("unit",) and rec.get("context") is None and not bad:
            problems.append(f"row {n}: no context number"); bad = True
        if kind in ("bag", "photo") and rec.get("context") is None and rec.get("unit") is None and not bad:
            problems.append(f"row {n}: no context number"); bad = True
        if not bad:
            records.append(rec)
    return records, problems, cols, unmatched


# ---- writing ------------------------------------------------------------------------------------------------------ #
def _lookup(conn):
    """{(trench code, context number): id}, {(trench, context, unit): id}, {trench code: id} as they are now."""
    t = {r[0]: r[1] for r in conn.execute(f"SELECT code, id FROM {SCHEMA}.trench").fetchall()}
    c = {(r[0], r[1]): r[2] for r in conn.execute(
        f"SELECT t.code, c.number, c.id FROM {SCHEMA}.context c JOIN {SCHEMA}.trench t ON t.id = c.trench_id").fetchall()}
    u = {(r[0], r[1], r[2]): r[3] for r in conn.execute(
        f"SELECT t.code, c.number, u.number, u.id FROM {SCHEMA}.unit u JOIN {SCHEMA}.context c ON c.id = u.context_id JOIN {SCHEMA}.trench t ON t.id = c.trench_id").fetchall()}
    return t, c, u


def run(conn, kind: str, records: list[dict], apply: bool, srid: int | None = None) -> dict:
    """Plan (apply=False) or carry out (apply=True) the import on an open connection; returns the counts and problems.
    With apply the caller commits (or rolls back on an exception), so it is all or nothing."""
    trenches, ctxs, units = _lookup(conn)
    out = {"added": 0, "existing": 0, "new_trenches": [], "problems": []}
    seen_new_trenches: set[str] = set()

    def ensure_trench(code, row):
        if code in trenches:
            return trenches[code]
        if code not in seen_new_trenches:
            seen_new_trenches.add(code); out["new_trenches"].append(code)
        if apply:
            trenches[code] = conn.execute(f"INSERT INTO {SCHEMA}.trench (code) VALUES (%s) RETURNING id", (code,)).fetchone()[0]
            return trenches[code]
        return None

    def ctx_id(rec, create=False):
        """The context a record points at: (id or None, ok). Missing contexts are an error (a find does not make a context)."""
        t, c = rec.get("trench"), rec.get("context")
        if c is None:
            return None, True
        if (t, c) in ctxs:
            return ctxs[(t, c)], True
        return None, False

    spec = TARGETS[kind]
    pending_ctx: set = set()
    for rec in records:
        row = rec["_row"]
        try:
            if kind == "trench":
                if rec["code"] in trenches:
                    out["existing"] += 1; continue
                if apply:
                    conn.execute(f"INSERT INTO {SCHEMA}.trench (code, name, project, area, description) VALUES (%s,%s,%s,%s,%s)",
                                 (rec["code"], rec.get("name"), rec.get("project"), rec.get("area"), rec.get("description")))
                trenches[rec["code"]] = None if not apply else conn.execute(f"SELECT id FROM {SCHEMA}.trench WHERE code=%s", (rec["code"],)).fetchone()[0]
                out["added"] += 1
            elif kind == "context":
                key = (rec["trench"], rec["number"])
                if key in ctxs or key in pending_ctx:
                    out["existing"] += 1; continue
                tid = ensure_trench(rec["trench"], row)
                if apply:
                    cid = conn.execute(
                        f"INSERT INTO {SCHEMA}.context (trench_id, number, context_type, title, description, interpretation, phase, status, opened, closed) "
                        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
                        (tid, rec["number"], rec.get("context_type"), rec.get("title"), rec.get("description"), rec.get("interpretation"),
                         rec.get("phase"), rec.get("status"), rec.get("opened"), rec.get("closed"))).fetchone()[0]
                    ctxs[key] = cid
                pending_ctx.add(key); out["added"] += 1
            elif kind == "stratigraphy":
                ta = rec.get("trench")
                a, b = ctxs.get((ta, rec["above"])), ctxs.get((ta, rec["below"]))
                if a is None or b is None:
                    miss = rec["above"] if a is None else rec["below"]
                    out["problems"].append(f"row {row}: context {ta}/{miss} is not in the database (import the contexts first)"); continue
                if a == b:
                    out["problems"].append(f"row {row}: a context cannot lie above itself"); continue
                if conn.execute(f"SELECT 1 FROM {SCHEMA}.stratigraphy WHERE above_id=%s AND below_id=%s", (a, b)).fetchone():
                    out["existing"] += 1; continue
                if apply:
                    conn.execute(f"INSERT INTO {SCHEMA}.stratigraphy (above_id, below_id, relation) VALUES (%s,%s,%s)", (a, b, rec.get("relation") or "above"))
                out["added"] += 1
            else:                                              # unit, find, bag, sample, photo: tied to a context by trench + number
                cid, ok = ctx_id(rec)
                if not ok:
                    out["problems"].append(f"row {row}: context {rec.get('trench')}/{rec.get('context')} is not in the database (import the contexts first)"); continue
                uid = None
                if rec.get("unit") is not None and kind != "unit":
                    uid = units.get((rec.get("trench"), rec.get("context"), rec["unit"]))
                    if uid is None:
                        out["problems"].append(f"row {row}: sub-unit {rec.get('trench')}/{rec.get('context')}*{rec['unit']} is not in the database"); continue
                geom_sql, geom_args = "NULL", ()
                if spec.get("position") and rec.get("x") is not None:
                    if not srid:
                        raise ImportProblem("The grid (EPSG code) of the database is not known: positions cannot be imported.")
                    if rec.get("z") is not None:
                        geom_sql, geom_args = "ST_SetSRID(ST_MakePoint(%s,%s,%s), %s)", (rec["x"], rec["y"], rec["z"], srid)
                    else:
                        geom_sql, geom_args = "ST_SetSRID(ST_MakePoint(%s,%s), %s)", (rec["x"], rec["y"], srid)
                if kind == "unit":
                    if (rec.get("trench"), rec["context"], rec["number"]) in units:
                        out["existing"] += 1; continue
                    if apply:
                        units[(rec.get("trench"), rec["context"], rec["number"])] = conn.execute(
                            f"INSERT INTO {SCHEMA}.unit (context_id, number, title, description, opened, closed) VALUES (%s,%s,%s,%s,%s,%s) RETURNING id",
                            (cid, rec["number"], rec.get("title"), rec.get("description"), rec.get("opened"), rec.get("closed"))).fetchone()[0]
                    else:
                        units[(rec.get("trench"), rec["context"], rec["number"])] = None
                    out["added"] += 1
                elif kind == "find":
                    if conn.execute(f"SELECT 1 FROM {SCHEMA}.find WHERE identifier=%s", (rec["identifier"],)).fetchone() or rec["identifier"] in out.setdefault("_ids", set()):
                        out["existing"] += 1; continue
                    out["_ids"].add(rec["identifier"])
                    if apply:
                        conn.execute(
                            f"INSERT INTO {SCHEMA}.find (identifier, context_id, unit_id, category, material, object_type, description, date_found, "
                            f"length_mm, width_mm, height_mm, weight_g, geom) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,{geom_sql})",
                            (rec["identifier"], cid, uid, rec.get("category"), rec.get("material"), rec.get("object_type"), rec.get("description"),
                             rec.get("date_found"), rec.get("length_mm"), rec.get("width_mm"), rec.get("height_mm"), rec.get("weight_g"), *geom_args))
                    out["added"] += 1
                elif kind == "sample":
                    if conn.execute(f"SELECT 1 FROM {SCHEMA}.sample WHERE identifier=%s", (rec["identifier"],)).fetchone() or rec["identifier"] in out.setdefault("_ids", set()):
                        out["existing"] += 1; continue
                    out["_ids"].add(rec["identifier"])
                    if apply:
                        conn.execute(
                            f"INSERT INTO {SCHEMA}.sample (identifier, context_id, unit_id, sample_type, description, date_taken, geom) VALUES (%s,%s,%s,%s,%s,%s,{geom_sql})",
                            (rec["identifier"], cid, uid, rec.get("sample_type"), rec.get("description"), rec.get("date_taken"), *geom_args))
                    out["added"] += 1
                elif kind == "bag":
                    if cid is None and uid is None:
                        out["problems"].append(f"row {row}: a bag needs a context"); continue
                    sig = (rec.get("identifier"), rec["material"], cid, uid)
                    if sig in out.setdefault("_bags", set()) or conn.execute(
                            f"SELECT 1 FROM {SCHEMA}.bag WHERE identifier IS NOT DISTINCT FROM %s AND material=%s AND context_id IS NOT DISTINCT FROM %s "
                            f"AND unit_id IS NOT DISTINCT FROM %s", sig).fetchone():
                        out["existing"] += 1; continue
                    out["_bags"].add(sig)
                    if apply:
                        conn.execute(f"INSERT INTO {SCHEMA}.bag (identifier, context_id, unit_id, material, object_count, weight_g, date_collected, notes) "
                                     "VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
                                     (rec.get("identifier"), cid, uid, rec["material"], rec.get("object_count"), rec.get("weight_g"), rec.get("date_collected"), rec.get("notes")))
                    out["added"] += 1
                elif kind == "photo":
                    sig = (rec["url"], cid, uid)
                    if sig in out.setdefault("_photos", set()) or conn.execute(
                            f"SELECT 1 FROM {SCHEMA}.photo WHERE url=%s AND context_id IS NOT DISTINCT FROM %s AND unit_id IS NOT DISTINCT FROM %s", sig).fetchone():
                        out["existing"] += 1; continue
                    out["_photos"].add(sig)
                    if apply:
                        conn.execute(f"INSERT INTO {SCHEMA}.photo (context_id, unit_id, url, thumbnail_url, caption, taken) VALUES (%s,%s,%s,%s,%s,%s)",
                                     (cid, uid, rec["url"], rec.get("thumbnail_url"), rec.get("caption"), rec.get("taken")))
                    out["added"] += 1
        except ImportProblem:
            raise
        except Exception as exc:                               # one odd row: say which, keep the plan going (apply is rolled back by the caller)
            out["problems"].append(f"row {row}: {str(exc).strip().splitlines()[0]}")
    for k in [k for k in out if k.startswith("_")]:
        del out[k]
    return out


def report(kind: str, source: str, cols: dict, headers: list[str], unmatched: list[str], parse_problems: list[str], plan: dict, applied: bool, blocked: bool = False) -> str:
    """The plain-words summary printed after a preview or an import."""
    head = "IMPORTED" if applied else "NOT IMPORTED (nothing was written)" if blocked else "PREVIEW (nothing was written)"
    lines = [f"{head}: {Path(source).name} into the {kind} table", ""]
    lines.append("Columns understood:")
    for field, i in cols.items():
        lines.append(f"   {headers[i]!r:30} -> {field}")
    if unmatched:
        lines.append(f"Columns ignored (no matching field): {', '.join(repr(u) for u in unmatched)}   (use --map \"<column>=<field>\" to use one)")
    lines.append("")
    lines.append(f"{'Added' if applied else 'To add'}: {plan['added']}      Already there (skipped): {plan['existing']}")
    if plan["new_trenches"]:
        lines.append(f"{'New trenches made' if applied else 'New trenches that will be made'}: {', '.join(plan['new_trenches'])}")
    probs = parse_problems + plan["problems"]
    if probs:
        lines.append(f"Rows with a problem (left out): {len(probs)}")
        lines += [f"   {p}" for p in probs[:25]] + ([f"   ... and {len(probs) - 25} more"] if len(probs) > 25 else [])
    if not applied and not blocked:
        lines.append("")
        lines.append("Looks right? Run the same command again with --apply to write it. Running it twice never makes doubles.")
    return "\n".join(lines)
