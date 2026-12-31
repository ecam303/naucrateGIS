# SPDX-License-Identifier: GPL-3.0-or-later
# Naucrate GIS, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
"""Looking at the connected database from inside the program (Project -> Tables -> "In the database").

Three jobs, all of them read-only (the database is never written):

* catalogue(conn): every table and view the login can see, with columns, geometry columns, key and a row estimate;
* rows(conn, entry, ...): a page of rows of one of them, as text the browser can show;
* build_layer(entry, geom, label): the same plain layer that server.py makes for a database without a config, so a table
  with a geometry column can be added to the Layers list without editing config.toml.

Why the names are safe: the browser only ever sends a schema, a table and a column NAME. Each is looked up in the
catalogue read from the database just before, and the SQL is built from the catalogue's own spelling, quoted as an
identifier. Nothing typed in the browser is put into SQL as text.

The layers a person adds are kept in layers.local.json next to config.toml (never replaced by an update, never part of
Git). The project file keeps the same short description (schema, table, geometry column, label), so a colleague who opens
the project on the same database gets the layers too.
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

SYSTEM_SCHEMAS = ("pg_catalog", "information_schema", "topology", "tiger", "tiger_data")
SYSTEM_TABLES = ("spatial_ref_sys", "geometry_columns", "geography_columns", "raster_columns", "raster_overviews")
MAX_TABLES = 2000            # more than this and the list says so (search still works on what was read)
PREVIEW_ROWS = 200           # most rows of one preview page
IMPORT_ROWS = 200_000        # most rows copied into the project's table library in one go
TEXT_CUT = 2000              # a cell longer than this is cut in the answer (the browser shows 60-200 characters)
KINDS = {"r": "table", "p": "table", "v": "view", "m": "view", "f": "table"}
BINARY = {"bytea", "raster"}
SPATIAL = {"geometry", "geography"}


class TableError(Exception):
    """A message for the person (unknown table, no permission...)."""


def quote(name: str) -> str:
    return '"' + str(name).replace('"', '""') + '"'


def catalogue(conn) -> dict:
    """{"tables": [...], "truncated": bool}. One entry per table or view:
    {schema, table, kind, rows (planner estimate, None when never analysed), readable, pk, columns [{name, type}],
     geometry [{column, type, srid, dims}]}."""
    where = """c.relkind IN ('r', 'p', 'v', 'm', 'f') AND n.nspname <> ALL(%s) AND n.nspname NOT LIKE 'pg\\_%%'
               AND c.relname <> ALL(%s)"""
    args = (list(SYSTEM_SCHEMAS), list(SYSTEM_TABLES))
    tabs = conn.execute(f"""
        SELECT c.oid, n.nspname AS s, c.relname AS t, c.relkind AS kind, c.reltuples::bigint AS est,
               has_table_privilege(c.oid, 'SELECT') AS can,
               (SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
                 WHERE i.indrelid = c.oid AND i.indisprimary AND i.indnatts = 1) AS pk
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE {where}
         ORDER BY (n.nspname = 'public') DESC, n.nspname, c.relname LIMIT %s""", (*args, MAX_TABLES + 1)).fetchall()
    truncated = len(tabs) > MAX_TABLES
    tabs = tabs[:MAX_TABLES]
    cols = conn.execute(f"""
        SELECT a.attrelid AS oid, a.attname AS name, ty.typname AS u, format_type(a.atttypid, a.atttypmod) AS shown
          FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
          JOIN pg_type ty ON ty.oid = a.atttypid
         WHERE a.attnum > 0 AND NOT a.attisdropped AND {where}
         ORDER BY a.attrelid, a.attnum""", args).fetchall()
    by_oid: dict = {}
    for c in cols:
        by_oid.setdefault(c["oid"], []).append({"name": c["name"], "type": c["u"], "shown": c["shown"]})
    geoms: dict = {}
    try:
        with conn.transaction():
            for g in conn.execute("SELECT f_table_schema AS s, f_table_name AS t, f_geometry_column AS c, type, srid, "
                                  "coord_dimension AS d FROM geometry_columns").fetchall():
                geoms[(g["s"], g["t"], g["c"])] = g
    except Exception:
        pass                                             # no PostGIS: plain tables only
    out = []
    for t in tabs:
        columns = by_oid.get(t["oid"], [])
        geometry = []
        for c in columns:
            if c["type"] in SPATIAL:
                g = geoms.get((t["s"], t["t"], c["name"]))
                geometry.append({"column": c["name"], "type": (g["type"] if g else c["type"]).upper(),
                                 "srid": int(g["srid"] or 0) if g else 0, "dims": int(g["d"] or 2) if g else 2})
        out.append({"schema": t["s"], "table": t["t"], "kind": KINDS.get(t["kind"], "table"),
                    "rows": int(t["est"]) if t["est"] is not None and t["est"] >= 0 else None,
                    "readable": bool(t["can"]), "pk": t["pk"], "columns": columns, "geometry": geometry})
    return {"tables": out, "truncated": truncated}


def find(cat: dict, schema: str, table: str) -> dict:
    for t in cat["tables"]:
        if t["schema"] == schema and t["table"] == table:
            return t
    raise TableError(f"{schema}.{table} is not a table or view this login can see")


def rows(conn, entry: dict, limit: int = 50, offset: int = 0, count: bool = False, full: bool = False) -> dict:
    """A page of rows. Preview (full=False): every column, geometry as the start of its WKT, binary as "(binary)".
    full=True (copy into the project's tables): geometry and binary columns are left out (`left_out` names them), points
    excepted: a point column gives two extra columns <name>_x and <name>_y, so positions are not lost."""
    if not entry["readable"]:
        raise TableError(f"this login may not read {entry['schema']}.{entry['table']}")
    limit = max(1, min(int(limit), IMPORT_ROWS if full else PREVIEW_ROWS))
    offset = max(0, int(offset))
    points = {g["column"] for g in entry["geometry"] if "POINT" in g["type"] and "MULTI" not in g["type"]}
    names, exprs, left_out = [], [], []
    for c in entry["columns"]:
        q = quote(c["name"])
        if c["type"] in SPATIAL:
            if full:
                if c["name"] in points:
                    names += [c["name"] + "_x", c["name"] + "_y"]
                    exprs += [f"ST_X({q}::geometry)", f"ST_Y({q}::geometry)"]
                else:
                    left_out.append(c["name"])
                continue
            exprs.append(f"left(ST_AsText({q}), 120)")
        elif c["type"] in BINARY:
            if full:
                left_out.append(c["name"])
                continue
            exprs.append(f"CASE WHEN {q} IS NULL THEN NULL ELSE '(binary)' END")
        else:
            exprs.append(f"left({q}::text, {TEXT_CUT})")
        names.append(c["name"])
    if not exprs:
        raise TableError("this table has no column that can be shown")
    src = f"{quote(entry['schema'])}.{quote(entry['table'])}"
    order = f" ORDER BY {quote(entry['pk'])}" if entry["pk"] else ""       # a key gives the same order on every page
    data = conn.execute(f"SELECT {', '.join(f'{e} AS c{i}' for i, e in enumerate(exprs))} FROM {src}{order} LIMIT %s OFFSET %s",
                        (limit, offset)).fetchall()
    out = {"columns": names, "types": {c["name"]: c["type"] for c in entry["columns"]},
           "rows": [["" if r[f"c{i}"] is None else r[f"c{i}"] for i in range(len(exprs))] for r in data],
           "offset": offset, "limit": limit, "left_out": left_out, "total": None}
    if count:
        try:
            with conn.transaction():
                conn.execute("SET LOCAL statement_timeout = '8s'")       # a very large table: the estimate is used instead
                out["total"] = conn.execute(f"SELECT count(*) AS n FROM {src}").fetchone()["n"]
        except Exception:
            out["total"] = None
    return out


def layer_name(entry: dict, taken) -> str:
    """A layer name made of letters, digits and _: the table's own name, with the schema in front when that is taken."""
    base = re.sub(r"\W+", "_", entry["table"]).strip("_") or "layer"
    if base not in taken:
        return base
    name = re.sub(r"\W+", "_", f"{entry['schema']}_{entry['table']}").strip("_")
    n = 2
    while name in taken:
        name = f"{base}_{n}"
        n += 1
    return name


def build_layer(entry: dict, geom: str | None = None, label: str | None = None) -> dict:
    """A plain layer of one geometry column: all columns as attributes, drawn on the models unless it is points.
    A view, or a table without a single-column key, gets its rows numbered (as server.py does for its automatic layers)."""
    if not entry["geometry"]:
        raise TableError(f"{entry['schema']}.{entry['table']} has no geometry column, so it cannot be a map layer: "
                         "add it to the project's tables instead")
    g = next((x for x in entry["geometry"] if x["column"] == geom), None) if geom else entry["geometry"][0]
    if g is None:
        raise TableError(f"{entry['schema']}.{entry['table']} has no geometry column called {geom}")
    shown = (label or "").strip()[:80] or entry["table"].replace("_", " ").strip().capitalize() + \
        ("" if entry["schema"] == "public" else f" ({entry['schema']})")
    layer = {"label": shown, "geom": g["column"], "drape": "POINT" not in g["type"], "added": True,
             "src": [entry["schema"], entry["table"]]}
    if entry["pk"]:
        layer.update(schema=entry["schema"], table=entry["table"], id=entry["pk"])
    else:
        layer.update(id="row_number", sql=f"SELECT row_number() OVER () AS row_number, x.* FROM "
                                         f"{quote(entry['schema'])}.{quote(entry['table'])} x")
    return layer


def used_by(entry: dict, layers: dict, bulk: dict) -> list[str]:
    """Labels of the configured layers and bulk sources that already read this table (its name in their SQL, or their
    own schema + table). A hint for the list, not a guarantee: SQL is searched as text."""
    pat = re.compile(r'(?<![\w.])(?:"?' + re.escape(entry["schema"]) + r'"?\.)' + r'"?' + re.escape(entry["table"]) + r'"?(?!\w)', re.I)
    bare = re.compile(r'(?<![\w.])"?' + re.escape(entry["table"]) + r'"?(?!\w)', re.I)
    out = []
    for name, d in list(layers.items()) + list(bulk.items()):
        text = " ".join(str(v) for v in _sql_texts(d))
        if (d.get("schema"), d.get("table")) == (entry["schema"], entry["table"]) or pat.search(text) or \
                (entry["schema"] == "public" and bare.search(text)):
            out.append(str(d.get("label") or name))
    return list(dict.fromkeys(out))


def _sql_texts(d):
    if isinstance(d, dict):
        for k, v in d.items():
            if k == "sql" and isinstance(v, str):
                yield v
            elif isinstance(v, dict):
                yield from _sql_texts(v)


# -- the added layers on this computer (layers.local.json) ----------------------------------------------------------- #
def load_extra(path: Path) -> dict:
    """{name: layer}. A file that cannot be read, or an entry that is not a layer, is skipped: the program must still start."""
    try:
        d = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    out = {}
    for name, layer in (d.items() if isinstance(d, dict) else []):
        if not isinstance(layer, dict) or not re.fullmatch(r"\w{1,80}", str(name)) or not layer.get("id") or not layer.get("geom"):
            continue
        src = layer.get("src")
        if not (isinstance(src, list) and len(src) == 2 and all(isinstance(s, str) and s for s in src)):
            continue
        # the SQL is never taken from the file: it is written again from the two names, quoted
        clean = {"label": str(layer.get("label") or name)[:80], "geom": str(layer["geom"]), "drape": bool(layer.get("drape")),
                 "added": True, "src": [src[0], src[1]], "db": str(layer.get("db") or "")}
        if layer.get("sql"):
            clean.update(id="row_number", sql=f"SELECT row_number() OVER () AS row_number, x.* FROM {quote(src[0])}.{quote(src[1])} x")
        else:
            clean.update(schema=src[0], table=src[1], id=str(layer["id"]))
        out[str(name)] = clean
    return out


def save_extra(path: Path, layers: dict) -> None:
    if not layers:
        try:
            path.unlink()
        except FileNotFoundError:
            pass
        return
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(layers, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


load_extra_raw = load_extra      # the same cleaned entries, every database's: what is written back when one is added or removed
