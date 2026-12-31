# SPDX-License-Identifier: GPL-3.0-or-later
"""Naucrate GIS: "Describe my tables".

For a database of your own design (not the starter tables, not the Keros tables) the program cannot know which table holds
the contexts or which column is the context number. This module turns a short description, made in the wizard
(Database -> Describe my tables...), into the layer definitions the rest of the program already understands (the same
shape as profiles/starter.toml). Nothing is ever written to your database: the description is kept in
`tables.local.json` next to config.toml (an update never replaces it), and the layers are built from it when the server
looks at the database.

Method note: every table and column named in a description is checked against what the database really has (a name
that is not there is refused, never pasted into SQL), and identifiers are quoted, so a description cannot smuggle in SQL.
"""
from __future__ import annotations

import re

KINDS = ("contexts", "finds")

# column-name guesses for the wizard's drop-down lists; the first column whose name matches is suggested
GUESS = {
    "id": r"^(id|gid|uuid|objectid|fid|pk|[a-z]*_id)$",
    "number": r"^((context|ctx|su|unit|locus|deposit)_?)?(no|nr|num|number|code)$|^(context|number|identifier|ctx|su|unit|locus|code|no|nr|num)$",
    "trench": r"^(trench|area|sector|site|operation|excavation|square|grid)(_?(code|name|id|no))?$",
    "title": r"^(title|name|label|short_?desc(ription)?|summary)$",
    "description": r"^(desc(ription)?|notes?|remarks?|comments?|interpretation)$",
    "identifier": r"^((find|object|sf|sherd|artefact|artifact)_?)?(no|nr|num|number|code)$|^(find|identifier|object|sf|number|no|code)$",
    "category": r"^(category|class|type|object_?type|find_?type|group|kind)$",
    "material": r"^(material|fabric|ware|raw_?material)$",
    "link": r"^(context(_?(no|nr|num|number|id))?|ctx(_?(no|id))?|su|unit|locus)$",
}
TABLE_GUESS = {
    "contexts": r"context|stratigraphic|(^|_)su($|_)|locus|loci|deposit|stratum|unit",
    "finds": r"find|artefact|artifact|object|sherd|pottery|small_?find|(^|_)sf($|_)",
}


def q(name: str) -> str:
    """A safely quoted SQL identifier."""
    return '"' + str(name).replace('"', '""') + '"'


def qualified(schema: str, table: str) -> str:
    return f"{q(schema)}.{q(table)}"


def guess_columns(columns: list[dict]) -> dict:
    """{role: column name} for the columns of one table, by their names; roles with no match are left out."""
    out, names = {}, [c["name"] for c in columns]
    for role, pattern in GUESS.items():
        for n in names:
            if re.match(pattern, n, re.I):
                out[role] = n
                break
    return out


def guess_tables(tables: list[dict]) -> dict:
    """{kind: 'schema.table'} the table whose name most looks like the contexts / the finds (first match, shorter name first)."""
    out = {}
    for kind, pattern in TABLE_GUESS.items():
        hits = [t for t in tables if re.search(pattern, t["table"], re.I)]
        hits.sort(key=lambda t: (t["schema"] != "public", len(t["table"])))
        if hits:
            out[kind] = f"{hits[0]['schema']}.{hits[0]['table']}"
    return out


class DescribeError(ValueError):
    """A description that cannot be used; the message is shown to the person in the wizard."""


def _find(tables: list[dict], schema: str, table: str) -> dict:
    for t in tables:
        if t["schema"] == schema and t["table"] == table:
            return t
    raise DescribeError(f"The table {schema}.{table} is not in this database (or this login cannot see it).")


def _col(t: dict, name, what: str, required: bool = False):
    if name in (None, ""):
        if required:
            raise DescribeError(f"Choose the column that holds {what}.")
        return None
    if name not in [c["name"] for c in t["columns"]]:
        raise DescribeError(f"The table {t['schema']}.{t['table']} has no column '{name}' ({what}).")
    return str(name)


def _table_ref(block: dict, tables: list[dict], kind: str) -> dict:
    schema, table = str(block.get("schema") or "public"), str(block.get("table") or "")
    if not table:
        raise DescribeError(f"Choose the table for the {kind}.")
    return _find(tables, schema, table)


def validate(mapping: dict, tables: list[dict]) -> dict:
    """The description with every name checked against the database; raises DescribeError with a plain sentence."""
    if not isinstance(mapping, dict) or not mapping.get("contexts"):
        raise DescribeError("Describe at least the table of contexts.")
    out = {"version": 1}
    c = mapping["contexts"]
    ct = _table_ref(c, tables, "contexts")
    ctx = {"schema": ct["schema"], "table": ct["table"],
           "id": _col(ct, c.get("id"), "a unique key for each context", True),
           "number": _col(ct, c.get("number"), "the context number", True),
           "trench": _col(ct, c.get("trench"), "the trench or area"),
           "title": _col(ct, c.get("title"), "the title"),
           "description": _col(ct, c.get("description"), "the description"),
           "extra": [_col(ct, x, "an extra column") for x in (c.get("extra") or [])][:12]}
    out["contexts"] = ctx
    f = mapping.get("finds")
    if f and f.get("table"):
        ft = _table_ref(f, tables, "finds")
        fin = {"schema": ft["schema"], "table": ft["table"],
               "id": _col(ft, f.get("id"), "a unique key for each find", True),
               "identifier": _col(ft, f.get("identifier"), "the find number"),
               "category": _col(ft, f.get("category"), "the category"),
               "material": _col(ft, f.get("material"), "the material"),
               "description": _col(ft, f.get("description"), "the description"),
               "link": _col(ft, f.get("link"), "the column that says which context the find came from", True),
               "link_to": f.get("link_to") if f.get("link_to") in ("id", "number") else "number",
               "link_trench": _col(ft, f.get("link_trench"), "the trench of the find"),
               "geom": _col(ft, f.get("geom"), "the find's position") if f.get("geom") else None}
        if fin["geom"] and fin["geom"] not in [g for g in ft.get("geometry", [])]:
            raise DescribeError(f"The column '{fin['geom']}' of {ft['table']} is not a PostGIS geometry column.")
        out["finds"] = fin
    return out


def _model_key_expr(ctx: dict, alias: str = "") -> str:
    p = alias + "." if alias else ""
    num = f"regexp_replace({p}{q(ctx['number'])}::text, '^0+(?=.)', '')"
    return f"{p}{q(ctx['trench'])}::text || '/' || {num}" if ctx.get("trench") else num


def contexts_sql(ctx: dict) -> str:
    cols = [f"'c' || {q(ctx['id'])}::text AS uuid", f"{_model_key_expr(ctx)} AS model_key"]
    used = {"uuid", "model_key"}

    def add(col, name):
        if col and name not in used:
            cols.append(f"{q(col)} AS {q(name)}")
            used.add(name)
    add(ctx.get("trench"), "trench")
    add(ctx["number"], "identifier")
    add(ctx.get("title"), "title")
    add(ctx.get("description"), "description")
    for x in ctx.get("extra") or []:
        add(x, x)
    return "SELECT " + ",\n       ".join(cols) + "\nFROM " + qualified(ctx["schema"], ctx["table"])


def _finds_cols(fin: dict, alias: str = "f") -> list[str]:
    cols = []
    for col, name in ((fin.get("identifier"), "identifier"), (fin.get("category"), "category"),
                      (fin.get("material"), "material"), (fin.get("description"), "description")):
        if col:
            cols.append(f"{alias}.{q(col)} AS {name}")
    return cols or [f"{alias}.{q(fin['id'])}::text AS identifier"]


def related_finds_sql(ctx: dict, fin: dict) -> str:
    cols = ",\n       ".join(_finds_cols(fin))
    order = "identifier" if fin.get("identifier") else "1"
    if fin["link_to"] == "id":
        where = f"WHERE 'c' || f.{q(fin['link'])}::text = %(value)s"
        join = ""
    else:
        join = f"\nJOIN {qualified(ctx['schema'], ctx['table'])} c ON c.{q(ctx['number'])}::text = f.{q(fin['link'])}::text"
        if ctx.get("trench") and fin.get("link_trench"):
            join += f" AND c.{q(ctx['trench'])}::text = f.{q(fin['link_trench'])}::text"
        where = f"WHERE 'c' || c.{q(ctx['id'])}::text = %(value)s"
    return (f"SELECT {cols}\nFROM {qualified(fin['schema'], fin['table'])} f{join}\n{where}\nORDER BY {order}")


def artefacts_sql(ctx: dict, fin: dict) -> str:
    cols = [f"'f' || f.{q(fin['id'])}::text AS uuid"] + _finds_cols(fin)
    if fin["link_to"] == "id":
        cols.append(f"'c' || f.{q(fin['link'])}::text AS context_uuid")
        join = ""
    else:
        join = f"\nLEFT JOIN {qualified(ctx['schema'], ctx['table'])} c ON c.{q(ctx['number'])}::text = f.{q(fin['link'])}::text"
        if ctx.get("trench") and fin.get("link_trench"):
            join += f" AND c.{q(ctx['trench'])}::text = f.{q(fin['link_trench'])}::text"
        cols.append(f"'c' || c.{q(ctx['id'])}::text AS context_uuid")
    cols.append(f"f.{q(fin['geom'])} AS geom")
    return "SELECT " + ",\n       ".join(cols) + f"\nFROM {qualified(fin['schema'], fin['table'])} f{join}"


def build_raw(mapping: dict) -> dict:
    """The layers (and project defaults) for a validated description, shaped like profiles/starter.toml."""
    ctx, fin = mapping["contexts"], mapping.get("finds")
    layer = {"label": "Contexts", "id": "uuid", "sql": contexts_sql(ctx), "described": True}
    title = ["Context {identifier}: {title}", "Context {identifier}"] if ctx.get("title") else ["Context {identifier}"]
    if ctx.get("trench"):
        title = [("Trench {trench}, c" + t[1:]) for t in title]
    layer["popup"] = {"title": title}
    layers = {"contexts": layer}
    raw = {"layers": layers}
    if fin:
        layer["related"] = {"finds": {"label": "Finds", "table": True, "collapsed": True, "sql": related_finds_sql(ctx, fin)}}
        if fin.get("geom"):
            art = {"label": "Finds", "id": "uuid", "geom": "geom", "single_point": True, "estimate_z": True, "estimate_xy": True,
                   "sql": artefacts_sql(ctx, fin), "popup": {"title": "Find {identifier}" if fin.get("identifier") else "Find"},
                   "context_link": {"layer": "contexts", "from": "context_uuid", "field": "uuid"}, "described": True}
            layers["artefacts"] = art
    # models are matched to contexts by the last number in their name, inside the nearest folder "Trench<code>" (as the starter tables)
    raw["project_defaults"] = {
        "key_pattern": r"0*(\d+)(?!.*\d)",
        "key_template": "{trench}/{1}" if ctx.get("trench") else "{1}",
        "join_layer": "contexts", "join_field": "model_key",
        "layers": [{"layer": "artefacts", "name": "Finds", "color": "#e8593c"}] if "artefacts" in layers else [],
    }
    if "artefacts" in layers and fin.get("category"):
        raw["project_defaults"]["styles"] = {"artefacts": {"by": "category"}}
    return raw
