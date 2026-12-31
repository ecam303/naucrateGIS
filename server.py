#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
"""
web3dgis local server  (prototype v0.4)
=====================================

Run:   py server.py                     -> opens http://127.0.0.1:8765 in your browser
       py server.py --no-browser
       py server.py --config other_config.toml
       py server.py --list-tables       -> every table as ready-to-paste [layers.*] config
       py server.py --describe myschema.mytable         -> columns + example values
       py server.py --check             -> tests every layer and photo lookup in config.toml
       py server.py --query "SELECT ..."  -> runs one read-only query, prints up to 20 rows

What it does
------------
1. Serves the browser app (./app) from *localhost*. Browsers only allow the File System
   Access API (open/save a project folder) on secure origins; http://127.0.0.1 is one.
2. Acts as a thin, READ-ONLY bridge between the browser and PostgreSQL/PostGIS. A web page
   cannot open a raw PostgreSQL connection, so the browser asks this server for JSON.

Design decisions (documented inline because they matter for the archive)
------------------------------------------------------------------------
* The browser never sends SQL. It sends a layer name plus structured filter conditions:
  field names are checked against the layer's columns, operators against a fixed list,
  and every value is a bound parameter.
* SQL lives only in config.toml, which is local to this computer and written by you:
    - a layer may be a table (schema/table) or a SELECT query (sql = '''...''') that joins
      lookup tables, e.g. contexts with their trench code and vocabulary labels;
    - a layer may define [layers.X.related.Y] lookups (e.g. photos of a context), a SELECT
      that receives one value of the clicked record as %(value)s.
  Writing "%" literally inside config SQL needs "%%" (psycopg parameter syntax).
* Every connection is opened read-only (default_transaction_read_only), so neither a bug
  nor a config query can modify the database. A read-only database role is still advised.
* The password is typed in the browser's login box (or comes from an environment variable,
  password_env), never from a file that might be copied with the project. "Remember on this
  computer" keeps it encrypted for the Windows account (credentials.py), outside the project.
* Bulk finds ([bulk.*] in config.toml): SELECTs returning one row per object (sherd,
  flake, bag...) with a `link` column (uuid of the ASU or context it belongs to). The
  browser chooses how to aggregate (count rows / sum a numeric column, split by a category
  column); column names are checked against the source's columns, so the browser still
  never sends SQL.
* Geometries are returned in the CRS the browser asks for (?srid=32635). Rows with SRID 0
  (no CRS declared) or already in that CRS pass unchanged; others are reprojected
  horizontally with ST_Transform. Heights are untouched (all Keros data use EGM2008).
  Z is kept with ST_Force3D; coordinates are written with 4 decimals (0.1 mm).

Requires Python 3.11+ (tomllib) and:  py -m pip install "psycopg[binary]"
"""

from __future__ import annotations

import argparse
import re
import json
import time
import mimetypes
import os
import subprocess
import shutil
import sys
import threading
import tomllib
import traceback
import webbrowser
import credentials
import describe as table_wizard
import snapshot as offline_copy
import importer
import updater
import setupkit
import db_tables
try:
    import keros_tools                       # the Keros Project's side (its tables, its commands); not in the plain copy
except ImportError:
    keros_tools = None
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlparse

try:
    import psycopg
    from psycopg import sql
    from psycopg.rows import dict_row
except ImportError:  # the viewer still works for local models without a DB
    psycopg = None

ROOT = Path(__file__).resolve().parent
APP_DIR = ROOT / "app"

# .js must be served as JavaScript for ES modules / module workers to load.
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/json", ".json")

# Fixed operator allow-list -> SQL template. Values are always bound parameters.
OPERATORS = {
    "=": "{f}::text = %s::text",
    "!=": "{f}::text <> %s::text",
    "<": "{f} < %s",
    "<=": "{f} <= %s",
    ">": "{f} > %s",
    ">=": "{f} >= %s",
    "contains": "{f}::text ILIKE '%%' || %s || '%%'",
    "in": "{f}::text = ANY(%s)",          # value: list or comma-separated string
    "is null": "{f} IS NULL",
    "not null": "{f} IS NOT NULL",
}
NON_ATTRIBUTE_TYPES = {"geometry", "geography", "bytea"}
# What makes one installation different from another (name, logos, wording, default grid) is the [profile] of config.toml.
# These are the plain ("Vanilla") values; config.keros.example.toml holds the Keros Project's. Nothing here names a project.
PROFILE_DEFAULTS = {
    "name": "",                                    # short name of the installation, e.g. "Keros" ("" = Vanilla)
    "subtitle": "open 3D GIS for excavation archives",
    "favicon": "",                                 # browser-tab icon, a file under app/ ("" = the Naucrate icon)
    "logos": [],                                   # [{ src = "img/x.png", href = "https://...", title = "..." }], files under app/
    "database_name": "the database",               # how texts call the place corrections are applied in
    "default_crs": 0,                              # EPSG of a new project (0 = taken from the database, else asked)
    "crs_choices": [],                             # [[32635, "WGS 84 / UTM zone 35N"], ...] offered first in the lists
    # The words for what is recorded, in the singular and the plural. A project can choose its own (Settings -> Your
    # words; kept in the project file); these are what it starts from. "unit" is the excavated part of a context.
    "terms": {"unit": "sub-unit", "units": "sub-units", "context": "context", "contexts": "contexts",
              "find": "find", "finds": "finds", "bag": "bag", "bags": "bags", "bulk": "bulk find", "bulks": "bulk finds"},
    "examples": {"project": "e.g. Tell Example 2026, Trench A", "scope": "e.g. North area, Trench A",
                 "areas": "North area: A, B, C\nSouth area: D, E", "site_grid": "a local site grid",
                 "no_value": "6.666 in some instruments"},
}
STARTER_SCHEMA = "naucrate"                        # tools/starter_schema.sql makes it; profiles/starter.toml reads it
AUTO_MAX_TABLES = 300
RELATED_LIMIT = 100          # max rows a related lookup (e.g. photos of one context) returns


# --------------------------------------------------------------------------- #
# Configuration
# --------------------------------------------------------------------------- #
CONN_KEYS = ("host", "port", "dbname", "user", "sslmode")


class Config:
    def __init__(self, path: Path):
        self.path = path
        with open(path, "rb") as fh:
            raw = tomllib.load(fh)
        srv = raw.get("server", {})
        self.host = srv.get("host", "127.0.0.1")
        self.port = int(srv.get("port", 8765))
        self.max_features = int(srv.get("max_features", 50000))
        self.db = raw.get("database", {})
        # Connection settings typed in the program (Database -> Database connection...) are kept in connection.local.json
        # next to config.toml (never the password) and win over [database] here; "use config.toml again" deletes that file.
        self._db_toml = dict(self.db)
        self.conn_file = path.with_name("connection.local.json")
        self.tables_file = path.with_name("tables.local.json")      # "Describe my tables" (wizard); never replaced by an update
        self.snapshot = offline_copy.Snapshot(path.with_name("snapshot.local.sqlite"))   # offline copy of the database answers; never replaced by an update
        try:
            saved_conn = json.loads(self.conn_file.read_text(encoding="utf-8"))
            if isinstance(saved_conn, dict):
                for key in CONN_KEYS:
                    if saved_conn.get(key) not in (None, ""):
                        self.db[key] = saved_conn[key]
        except (OSError, ValueError):
            pass
        # login typed in the browser (or a saved one): overrides user / password of [database]
        self.session: dict = {}
        self.layers: dict[str, dict] = raw.get("layers", {})
        # No [layers] in config.toml: the layers come from the database itself (the starter tables when it has them,
        # otherwise every table with a geometry column), see Database.sync_auto(). own_layers = the config wrote its own.
        self.own_layers = bool(self.layers)
        # Layers a person added from the list of database tables (Project -> Tables -> In the database): kept next to
        # config.toml, never replaced by an update. They are put after the config's own layers, see apply_extra().
        self.extra_file = path.with_name("layers.local.json")
        self.auto: dict = {"from": "config" if self.own_layers else "none", "note": "", "srid": 0}
        self._raw = raw
        for name, layer in self.layers.items():
            self._validate_layer(name, layer)
        self.apply_extra()
        self.profile = self._read_profile(raw.get("profile", {}))
        # What a NEW project starts with (model key rule, join, layers shown); see config.toml
        self.defaults: dict = raw.get("project_defaults", {})
        # Bulk finds sources (pottery, obsidian...): aggregated per ASU / context in the browser
        self.bulk: dict[str, dict] = raw.get("bulk", {})
        for name, src in self.bulk.items():
            if not str(src.get("sql", "")).lstrip().lower().startswith(("select", "with")):
                raise SystemExit(f"config.toml, [bulk.{name}]: needs sql = '''SELECT ... AS link ...'''")
            src.setdefault("label", name.replace("_", " ").capitalize())
        # Harris matrix ([matrix]): contexts of one trench + the relationships between them
        self.matrix: dict = raw.get("matrix", {})
        for key in ("contexts", "relations"):
            if self.matrix and not str(self.matrix.get(key, "")).lstrip().lower().startswith(("select", "with")):
                raise SystemExit(f"config.toml, [matrix]: needs {key} = '''SELECT ...'''")
        # Object model gallery ([objects]): 3D models of single finds in a folder next to
        # server.py (or any path), served at /objects/<file> and linked to their find.
        self.objects: dict = raw.get("objects", {})
        folder = self.objects.get("folder")
        self.objects_dir = (ROOT / folder).resolve() if folder else None
        if self.objects.get("match_sql") and not str(self.objects["match_sql"]).lstrip().lower().startswith(("select", "with")):
            raise SystemExit("config.toml, [objects]: match_sql must be a SELECT")
        # Micromorphology samples ([micromorph]): optional; the sample table is found by name when
        # table is not given (see Database.micromorph and `py server.py --micromorph`).
        self.micro: dict = raw.get("micromorph", {})
        # Every trench of the database ([trench_list]), for the Contents tree
        self.trench_list: str | None = raw.get("trench_list", {}).get("sql")
        if self.trench_list and not self.trench_list.lstrip().lower().startswith(("select", "with")):
            raise SystemExit("config.toml, [trench_list]: sql must be a SELECT")
        for item in self.defaults.get("layers", []):
            if item.get("layer") not in self.layers:
                raise SystemExit(f"config.toml, [project_defaults]: unknown layer '{item.get('layer')}'")

    @staticmethod
    def _read_profile(given: dict) -> dict:
        """[profile] of config.toml over the plain defaults. Logos whose file is missing are left out (no broken images);
        only files inside app/ can be named."""
        prof = json.loads(json.dumps(PROFILE_DEFAULTS))
        if not isinstance(given, dict):
            raise SystemExit("config.toml, [profile]: must be a table")
        for key, val in given.items():
            if key in ("terms", "examples") and isinstance(val, dict):
                prof[key].update({str(k): str(v) for k, v in val.items()})
            elif key in prof:
                prof[key] = val
        logos = []
        for lg in prof["logos"] if isinstance(prof["logos"], list) else []:
            src = str((lg or {}).get("src", "")).replace("\\", "/")
            path = (APP_DIR / src).resolve()
            if src and APP_DIR in path.parents and path.is_file():
                href = str(lg.get("href", ""))
                logos.append({"src": src, "title": str(lg.get("title", "")),
                              "href": href if href.startswith(("https://", "http://")) else ""})
        prof["logos"] = logos
        fav = str(prof.get("favicon") or "").replace("\\", "/")
        prof["favicon"] = fav if fav and APP_DIR in (APP_DIR / fav).resolve().parents and (APP_DIR / fav).is_file() else ""
        try:
            prof["default_crs"] = int(prof["default_crs"] or 0)
            prof["crs_choices"] = [[int(c[0]), str(c[1])] for c in prof["crs_choices"]]
        except (TypeError, ValueError, IndexError):
            raise SystemExit("config.toml, [profile]: default_crs is an EPSG number and crs_choices a list like [[32635, \"WGS 84 / UTM zone 35N\"]]")
        terms = prof["terms"]
        for one, many in (("unit", "units"), ("context", "contexts"), ("find", "finds"), ("bag", "bags"), ("bulk", "bulks")):
            if one in given.get("terms", {}) and many not in given.get("terms", {}):
                terms[many] = terms[one] + "s"                  # a word given without its plural
        return prof

    def layers_from_starter(self) -> bool:
        return (self.auto or {}).get("from") == "starter"

    def load_description(self):
        try:
            d = json.loads(self.tables_file.read_text(encoding="utf-8"))
            return d if isinstance(d, dict) and d.get("contexts") else None
        except (OSError, ValueError):
            return None

    def save_description(self, mapping) -> None:
        if mapping is None:
            try:
                self.tables_file.unlink()
            except FileNotFoundError:
                pass
            return
        tmp = self.tables_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(mapping, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, self.tables_file)

    def extra_key(self) -> str:
        """Which database an added layer belongs to (a table of one database means nothing in another)."""
        k = self.server_key()
        return f"{k['host']}:{k['port']}/{k['dbname']}"

    def apply_extra(self) -> list[str]:
        """Put the added layers of THIS database after the configured ones (a name the config uses wins). Returns the
        names added. Called when the program starts, when the automatic layers are read and each time the page asks for
        the layer list, so a changed connection is followed."""
        for name in [n for n, l in self.layers.items() if l.get("added")]:
            del self.layers[name]
        key, out = self.extra_key(), []
        for name, layer in db_tables.load_extra(self.extra_file).items():
            taken = {tuple(l["src"]) + (l.get("geom"),) for l in self.layers.values() if l.get("src")}
            if layer.get("db") != key or name in self.layers or tuple(layer["src"]) + (layer["geom"],) in taken:
                continue
            try:
                self._validate_layer(name, layer)
            except SystemExit:
                continue
            self.layers[name] = layer
            out.append(name)
        return out

    def set_auto_sections(self, raw: dict, source: str, note: str = "", srid: int = 0) -> None:
        """Replace everything that describes the database's tables (layers, bulk, matrix, trench list and, when the config
        has none of its own, the project defaults) by `raw`, e.g. profiles/starter.toml or the discovered tables."""
        layers = raw.get("layers", {})
        for name, layer in layers.items():
            self._validate_layer(name, layer)
        self.layers = layers
        # sections the config wrote itself are kept; the others follow what was found
        if not self._raw.get("bulk"):
            self.bulk = raw.get("bulk", {})
            for name, src in self.bulk.items():
                src.setdefault("label", name.replace("_", " ").capitalize())
        if not self._raw.get("matrix"):
            self.matrix = raw.get("matrix", {})
        if not self._raw.get("trench_list"):
            self.trench_list = raw.get("trench_list", {}).get("sql")
        if not self._raw.get("project_defaults"):
            self.defaults = raw.get("project_defaults", {})
        self.auto = {"from": source, "note": note, "srid": int(srid or 0)}
        self.apply_extra()

    @staticmethod
    def _validate_layer(name: str, layer: dict):
        def bad(msg):
            raise SystemExit(f"config.toml, [layers.{name}]: {msg}")
        if "sql" in layer:
            if not str(layer["sql"]).lstrip().lower().startswith(("select", "with")):
                bad("sql must be a SELECT (or WITH ... SELECT) query")
        else:
            layer.setdefault("schema", "public")
            layer.setdefault("table", name)
        layer.setdefault("label", name)
        if not layer.get("id"):
            bad("needs an 'id' column (unique key of each row)")
        popup = layer.get("popup")
        if popup is not None:
            if not isinstance(popup, dict):
                bad("popup must be a table: [layers.%s.popup]" % name)
            for key in ("links", "images"):
                if key in popup and not isinstance(popup[key], list):
                    bad(f"popup.{key} must be a list [...]")
        for rname, rel in (layer.get("related") or {}).items():
            if not isinstance(rel, dict) or "sql" not in rel:
                bad(f"related.{rname} needs sql = 'SELECT ... %(value)s ...'")
            if "%(value)s" not in rel["sql"]:
                bad(f"related.{rname}.sql must use %(value)s where the record's value goes")
            rel.setdefault("by", layer["id"])
            rel.setdefault("label", rname.replace("_", " ").capitalize())
            # params: extra values taken from the clicked MODEL's name, e.g. the closing
            # context of "43B_61A" -> close = "{1}" -> %(close)s in the SQL (NULL elsewhere).
            params = rel.setdefault("params", {})
            if not isinstance(params, dict) or not all(str(k).isidentifier() for k in params):
                bad(f"related.{rname}.params must be a table like {{ close = \"{{1}}\" }}")
            # show_in: "model" (model pop-up), "record" (find/ASU/context panels) or both
            show = rel.setdefault("show_in", ["model", "record"])
            if isinstance(show, str):
                rel["show_in"] = [show]
        link = layer.get("context_link")
        if link is not None and not {"layer", "from"} <= set(link):
            bad("context_link needs layer = \"...\" and from = \"<column>\" (field defaults to the id)")

    @property
    def db_enabled(self) -> bool:
        return bool(self.db.get("dbname")) and psycopg is not None

    def read_connection(self, body: dict) -> dict:
        """Check connection settings typed in the browser; returns the cleaned ones, or raises ApiError."""
        host = str(body.get("host") or "").strip()
        dbname = str(body.get("dbname") or "").strip()
        sslmode = str(body.get("sslmode") or "").strip()
        try:
            port = int(body.get("port") or 5432)
        except (TypeError, ValueError):
            port = 0
        if not host or not re.fullmatch(r"[A-Za-z0-9._:\-\[\]/]{1,255}", host):
            raise ApiError(HTTPStatus.BAD_REQUEST, "enter the server address (for example db.myproject.org or localhost)")
        if not 1 <= port <= 65535:
            raise ApiError(HTTPStatus.BAD_REQUEST, "the port is a number between 1 and 65535 (PostgreSQL usually uses 5432)")
        if not dbname or len(dbname) > 63 or re.search(r"[\x00-\x1f]", dbname):
            raise ApiError(HTTPStatus.BAD_REQUEST, "enter the name of the database")
        if sslmode and sslmode not in ("disable", "allow", "prefer", "require", "verify-ca", "verify-full"):
            raise ApiError(HTTPStatus.BAD_REQUEST, "unknown security setting")
        return {"host": host, "port": port, "dbname": dbname, "sslmode": sslmode}

    def apply_connection(self, conn: dict) -> None:
        for key in ("host", "port", "dbname"):
            self.db[key] = conn[key]
        if conn.get("sslmode"):
            self.db["sslmode"] = conn["sslmode"]
        else:
            self.db.pop("sslmode", None)

    def save_connection(self, user: str) -> None:
        keep = {k: self.db[k] for k in CONN_KEYS if self.db.get(k) not in (None, "")}
        keep["user"] = user
        try:
            self.conn_file.write_text(json.dumps(keep, indent=2), encoding="utf-8")
        except OSError:
            pass

    def configured_password(self) -> str:
        return self.db.get("password") or os.environ.get(self.db.get("password_env", "WEB3DGIS_DB_PASSWORD"), "")

    def server_key(self) -> dict:
        """Which server a saved login belongs to: it is only reused for the same one."""
        return {"host": self.db.get("host") or "localhost", "port": int(self.db.get("port") or 5432),
                "dbname": self.db.get("dbname")}

    def conninfo(self) -> dict:
        password = self.session.get("password") or self.configured_password()
        info = {
            "host": self.db.get("host") or "localhost",
            "port": int(self.db.get("port") or 5432),
            "dbname": self.db.get("dbname"),
            "user": self.session.get("user") or self.db.get("user"),
            "connect_timeout": int(self.db.get("connect_timeout", 8)),
            # read-only at the session level: belt and braces with a read-only role
            "options": "-c default_transaction_read_only=on",
        }
        if password:
            info["password"] = password
        if self.db.get("sslmode"):
            info["sslmode"] = self.db["sslmode"]
        return info

    def public_layer(self, name: str) -> dict:
        """What the browser needs to know about a layer (no SQL is sent to the browser)."""
        layer = self.layers[name]
        return {
            "name": name, "label": layer["label"], "id": layer["id"], "geom": layer.get("geom"),
            "popup": layer.get("popup"),
            "related": [{"name": r, "label": rel["label"], "by": rel["by"],
                         "image": rel.get("image"), "full": rel.get("full"),
                         "caption": rel.get("caption"), "params": rel.get("params", {}),
                         "show_in": rel.get("show_in", ["model", "record"]),
                         "after": bool(rel.get("after")), "table": bool(rel.get("table")),
                         "kv": bool(rel.get("kv")), "collapsed": bool(rel.get("collapsed")),
                         "fallback_images": list(rel.get("fallback_images", []))}
                        for r, rel in (layer.get("related") or {}).items()],
            "context_link": layer.get("context_link"),
            "single_point": bool(layer.get("single_point", False)),
            # 2D geometries (no Z) are draped onto the loaded models in the browser
            "drape": bool(layer.get("drape", False)),
            # drape onto the models whose join key equals this column (e.g. an ASU onto
            # its own context's surface) instead of the highest of all visible models
            "drape_by": layer.get("drape_by"),
            # finds without a height get one estimated in the browser (context model
            # surface, else the median of their ASU's / context's finds); see config.toml
            "estimate_z": bool(layer.get("estimate_z", False)),
            "estimate_z_by": layer.get("estimate_z_by", "context_key"),
            "estimate_xy": bool(layer.get("estimate_xy", False)),
            # Edit → Edit geometry: where a corrected geometry belongs in the database (table,
            # key and geometry columns), used only to WRITE the SQL of the fix list; the viewer
            # itself never writes. only_when: { column = value } limits it to some rows.
            "edit": layer.get("edit"),
        }


# --------------------------------------------------------------------------- #
# Database access
# --------------------------------------------------------------------------- #
class _Lease:
    """What `Database.connect()` hands out: used as `with db.connect() as conn:` exactly like a psycopg connection.
    On a clean exit the connection goes back to the idle list (rolled back first, so nothing of this request lingers);
    after any error it is closed instead, because a failed query over a dropped VPN leaves a socket nobody should reuse."""

    def __init__(self, db, conn, key):
        self.db, self.conn, self.key = db, conn, key

    def __enter__(self):
        return self.conn

    def __exit__(self, exc_type, exc, tb):
        try:
            if exc_type is None:
                self.conn.rollback()                      # the viewer only reads: end the transaction, keep the socket
                self.db._give_back(self.conn, self.key)
            else:
                self.conn.close()
        except Exception:
            try:
                self.conn.close()
            except Exception:
                pass
        return False


class Database:
    """Connections are kept open between requests for a short while.

    Opening a PostgreSQL connection through a VPN costs several round trips (TCP, TLS, login), often more than
    the query itself, so a click that needs three queries used to pay that three times. Now a finished request
    leaves its connection in a small idle list and the next request takes it:
      * at most IDLE_MAX connections wait, each for at most IDLE_SECONDS; older ones are closed;
      * a connection that waited longer than CHECK_AFTER seconds is tried with `SELECT 1` first, and thrown away if
        that fails (a VPN that dropped in between then costs one fresh connection, not an error on screen);
      * connections are tied to the login they were opened with: after a new login, or Close project, none is reused;
      * a request that ends in an error closes its connection instead of giving it back.
    Column metadata is cached per layer.
    """

    IDLE_MAX = 4
    IDLE_SECONDS = 60.0
    CHECK_AFTER = 5.0

    def __init__(self, cfg: Config):
        self.cfg = cfg
        self._columns: dict[str, dict[str, str]] = {}
        self._lock = threading.Lock()
        self._idle: list[tuple[float, tuple, object]] = []          # (given back at, login key, connection)
        self._idle_lock = threading.Lock()
        self.opened = 0                                               # connections opened / reused: for the tests and --verbose
        self.reused = 0

    def _key(self, info: dict) -> tuple:
        return tuple(sorted((k, str(v)) for k, v in info.items()))

    def _give_back(self, conn, key) -> None:
        now = time.time()
        with self._idle_lock:
            self._idle.append((now, key, conn))
            extra = self._idle[:-self.IDLE_MAX]
            self._idle = self._idle[-self.IDLE_MAX:]
        for _, _, c in extra:
            try:
                c.close()
            except Exception:
                pass

    def close_idle(self) -> None:
        """Close every waiting connection (Close project, a new login, the server stopping)."""
        with self._idle_lock:
            idle, self._idle = self._idle, []
        for _, _, c in idle:
            try:
                c.close()
            except Exception:
                pass

    def connect(self):
        info = self.cfg.conninfo()
        key = self._key(info)
        now = time.time()
        while True:
            with self._idle_lock:
                item = self._idle.pop() if self._idle else None          # the most recently used one is the likeliest to be alive
            if item is None:
                break
            t, k, conn = item
            ok = k == key and now - t <= self.IDLE_SECONDS and not conn.closed
            if ok and now - t > self.CHECK_AFTER:
                try:
                    conn.execute("SELECT 1")
                    conn.rollback()
                except Exception:
                    ok = False
            if ok:
                self.reused += 1
                return _Lease(self, conn, key)
            try:
                conn.close()
            except Exception:
                pass
        self.opened += 1
        return _Lease(self, psycopg.connect(**info, row_factory=dict_row), key)

    _reach = (0.0, "online")

    def reach(self, fresh: bool = False) -> str:
        """'online', 'auth' (the server answers but wants a login) or 'offline' (cannot be reached). Asked at most every 8 s."""
        t, state = self._reach
        if not fresh and time.time() - t < 8:
            return state
        try:
            with psycopg.connect(**{**self.cfg.conninfo(), "connect_timeout": 3}):
                state = "online"
        except Exception as exc:
            state = "auth" if re.search(r"password|authentication|no password", str(exc), re.I) else "offline"
        self._reach = (time.time(), state)
        return state

    # -- what the wizard "Describe my tables" shows ------------------------------------ #
    DESCRIBE_MAX_TABLES = 400

    def introspect(self, conn) -> list[dict]:
        """Every table and view this login can see (system schemas left out) with its columns and geometry columns."""
        rows = conn.execute("""
            SELECT c.table_schema AS s, c.table_name AS t, c.column_name AS n, c.data_type AS ty, c.udt_name AS u,
                   (SELECT tb.table_type FROM information_schema.tables tb
                    WHERE tb.table_schema = c.table_schema AND tb.table_name = c.table_name) AS kind
            FROM information_schema.columns c
            WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema', 'topology', 'tiger', 'tiger_data')
              AND c.table_schema NOT LIKE 'pg_%'
            ORDER BY (c.table_schema = 'public') DESC, c.table_schema, c.table_name, c.ordinal_position""").fetchall()
        geoms = {}
        try:
            with conn.transaction():
                for g in conn.execute("SELECT f_table_schema AS s, f_table_name AS t, f_geometry_column AS c FROM geometry_columns").fetchall():
                    geoms.setdefault((g["s"], g["t"]), []).append(g["c"])
        except psycopg.Error:
            pass                                       # no PostGIS: no geometry columns
        out, index = [], {}
        for r in rows:
            key = (r["s"], r["t"])
            if key not in index:
                if len(index) >= self.DESCRIBE_MAX_TABLES:
                    continue
                index[key] = {"schema": r["s"], "table": r["t"], "view": r["kind"] == "VIEW", "columns": [],
                              "geometry": geoms.get(key, [])}
                out.append(index[key])
            index[key]["columns"].append({"name": r["n"], "type": r["u"] if r["ty"] == "USER-DEFINED" else r["ty"]})
        return out

    # -- layers taken from the database itself (config.toml without [layers]) ---- #
    def sync_auto(self) -> None:
        """When config.toml describes no layers: look at the connected database once (per server and login) and offer
        (a) the starter tables through profiles/starter.toml when the database has them (schema "naucrate"), otherwise
        (b) every table or view with a geometry column as a plain layer. Nothing is written; a failure leaves no layers."""
        cfg = self.cfg
        if cfg.own_layers:
            return
        key = json.dumps([cfg.server_key(), cfg.session.get("user") or cfg.db.get("user")], default=str)
        with self._lock:
            if self.__dict__.get("_auto_key") == key:
                return
        try:
            with self.connect() as conn:
                starter = conn.execute("SELECT 1 FROM information_schema.tables WHERE table_schema = %s AND table_name = 'context'",
                                       (STARTER_SCHEMA,)).fetchone()
                postgis = conn.execute("SELECT 1 FROM pg_extension WHERE extname = 'postgis'").fetchone()
                found = []
                if postgis and not starter:
                    found = conn.execute("""
                        SELECT g.f_table_schema AS s, g.f_table_name AS t, g.f_geometry_column AS c, g.srid, g.type,
                               (SELECT a.attname FROM pg_index i
                                JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
                                WHERE i.indrelid = (quote_ident(g.f_table_schema) || '.' || quote_ident(g.f_table_name))::regclass
                                  AND i.indisprimary AND i.indnatts = 1) AS pk
                        FROM geometry_columns g
                        WHERE g.f_table_schema NOT IN ('topology', 'tiger', 'tiger_data', 'pg_catalog', 'information_schema')
                        ORDER BY (g.f_table_schema = 'public') DESC, 1, 2, 3 LIMIT %s""", (AUTO_MAX_TABLES,)).fetchall()
                srid = 0
                if starter:
                    try:
                        with conn.transaction():
                            row = conn.execute(sql.SQL("SELECT value FROM {}.settings WHERE key = 'srid'").format(
                                sql.Identifier(STARTER_SCHEMA))).fetchone()
                        srid = int(row["value"]) if row else 0
                    except (psycopg.Error, ValueError):
                        srid = 0
        except Exception:
            return                                   # not logged in yet, VPN down...: tried again at the next request
        if starter:
            with open(ROOT / "profiles" / "starter.toml", "rb") as fh:
                cfg.set_auto_sections(tomllib.load(fh), "starter", "the starter tables (schema naucrate)", srid)
        else:
            layers, used, srids = {}, set(), {}
            for r in found:
                base = re.sub(r"\W+", "_", r["t"]).strip("_") or "layer"
                name = base if base not in used else re.sub(r"\W+", "_", f"{r['s']}_{r['t']}")
                if name in used:
                    name = f"{name}_{re.sub(chr(92) + 'W+', '_', r['c'])}"
                if name in used:
                    continue
                used.add(name)
                label = r["t"].replace("_", " ").strip().capitalize() + ("" if r["s"] == "public" else f" ({r['s']})")
                layer = {"label": label, "geom": r["c"], "drape": True, "auto": True, "src": [r["s"], r["t"]]}
                if r["pk"]:
                    layer.update(schema=r["s"], table=r["t"], id=r["pk"])
                else:                                # a view, or a table without a single-column key: number the rows
                    layer.update(id="row_number", sql="SELECT row_number() OVER () AS row_number, x.* FROM {}.{} x".format(
                        *('"' + str(v).replace('"', '""') + '"' for v in (r["s"], r["t"]))))
                if "POINT" in str(r["type"]).upper():
                    layer["drape"] = False
                layers[name] = layer
                if r["srid"]:
                    srids[r["srid"]] = srids.get(r["srid"], 0) + 1
            note = (f"{len(layers)} table{'' if len(layers) == 1 else 's'} with a geometry column" if layers
                    else "no table with a geometry column yet" if postgis
                    else "PostGIS is not installed in this database (CREATE EXTENSION postgis), so it has no map layers")
            raw_auto, source = {"layers": layers}, "database"
            described = cfg.load_description()                     # "Describe my tables": the person's own words about the tables
            if described:
                try:
                    with self.connect() as conn:
                        checked = table_wizard.validate(described, self.introspect(conn))
                    over = table_wizard.build_raw(checked)
                    used = {(d["schema"], d["table"]) for d in (checked.get("contexts"), checked.get("finds")) if d}
                    for k in [k for k, v in layers.items() if (v.get("schema"), v.get("table")) in used]:
                        del layers[k]                              # the plain layer of a described table would only repeat it
                    layers.update(over["layers"])                  # the described contexts / finds replace plain layers of the same name
                    raw_auto = {"layers": layers, "project_defaults": over["project_defaults"]}
                    source, note = "described", "your description of the tables (Database -> Describe my tables...)"
                except Exception as exc:                           # the tables changed since: keep the plain layers, say why
                    note += f"; the saved description of your tables no longer fits ({str(exc).splitlines()[0][:120]})"
            cfg.set_auto_sections(raw_auto, source, note, max(srids, key=srids.get) if srids else 0)
        with self._lock:
            self._columns.clear()
            self.__dict__.pop("_ctx_rec", None)
            self.__dict__["_auto_key"] = key

    def layer(self, name: str) -> dict:
        if name not in self.cfg.layers:
            raise ApiError(HTTPStatus.NOT_FOUND, f"unknown layer '{name}'")
        return self.cfg.layers[name]

    def source(self, layer: dict):
        """FROM clause: the table, or the configured SELECT as a subquery."""
        if "sql" in layer:
            return sql.SQL("({}) AS src").format(sql.SQL(layer["sql"]))
        return sql.Identifier(layer["schema"], layer["table"])

    def columns(self, name: str) -> dict[str, str]:
        return self._columns_of(name, self.layer(name))

    def bulk_source(self, name: str) -> dict:
        if name not in self.cfg.bulk:
            raise ApiError(HTTPStatus.NOT_FOUND, f"unknown bulk source '{name}'")
        return self.cfg.bulk[name]

    def _columns_of(self, cache_key: str, layer: dict) -> dict[str, str]:
        """{column: type name} for a layer (cached).

        Read from the result description of `SELECT * ... LIMIT 0`, which works the same
        for tables, inherited parent tables and SQL-defined layers. Types are resolved to
        PostgreSQL type names (geometry, uuid, int4, _uuid for uuid[], jsonb, ...).
        """
        with self._lock:
            if cache_key in self._columns:
                return self._columns[cache_key]
        with self.connect() as conn:
            cur = conn.execute(sql.SQL("SELECT * FROM {} LIMIT 0").format(self.source(layer)))
            desc = cur.description or []
            oids = list({d.type_code for d in desc})
            names = {r["oid"]: r["typname"] for r in conn.execute(
                "SELECT oid, typname FROM pg_type WHERE oid = ANY(%s)", (oids,)).fetchall()}
        cols = {d.name: names.get(d.type_code, "unknown") for d in desc}
        if not cols:
            raise ApiError(HTTPStatus.NOT_FOUND, f"'{cache_key}' returned no columns")
        with self._lock:
            self._columns[cache_key] = cols
        return cols

    def warm_columns(self) -> None:
        """Read the columns of every layer not looked at yet over ONE connection. The layer list is asked for each time
        the page connects; a connection per layer costs a second or more through a VPN. A layer that fails is left for
        its own request, which then reports the error for that layer alone."""
        with self._lock:
            todo = [n for n in self.cfg.layers if n not in self._columns]
        if len(todo) < 2:
            return
        try:
            with self.connect() as conn:
                conn.autocommit = True               # a failing layer must not block the others
                for name in todo:
                    try:
                        cur = conn.execute(sql.SQL("SELECT * FROM {} LIMIT 0").format(self.source(self.cfg.layers[name])))
                        desc = cur.description or []
                        names = {r["oid"]: r["typname"] for r in conn.execute(
                            "SELECT oid, typname FROM pg_type WHERE oid = ANY(%s)", (list({d.type_code for d in desc}),)).fetchall()}
                        cols = {d.name: names.get(d.type_code, "unknown") for d in desc}
                        if cols:
                            with self._lock:
                                self._columns[name] = cols
                    except psycopg.Error:
                        continue
        except psycopg.Error:
            return

    def attribute_columns(self, name: str) -> list[str]:
        layer = self.layer(name)
        geom = layer.get("geom")
        return [c for c, t in self.columns(name).items()
                if c != geom and t not in NON_ATTRIBUTE_TYPES]

    # -- queries ------------------------------------------------------------ #
    def where_clause(self, name: str, conditions: list[dict], cols: dict | None = None):
        cols = cols if cols is not None else self.columns(name)
        parts, params = [], []
        for cond in conditions or []:
            field, op = cond.get("field"), cond.get("op", "=")
            if field not in cols:
                raise ApiError(HTTPStatus.BAD_REQUEST, f"unknown field '{field}'")
            if op not in OPERATORS:
                raise ApiError(HTTPStatus.BAD_REQUEST, f"operator '{op}' not allowed")
            # Identifiers are quoted by psycopg; values stay bound parameters.
            parts.append(sql.SQL(OPERATORS[op].replace("{f}", "{}")).format(sql.Identifier(field)))
            if op in ("is null", "not null"):
                continue
            value = cond.get("value")
            if op == "in":
                if isinstance(value, str):
                    value = [v.strip() for v in value.split(",") if v.strip()]
                value = [str(v) for v in (value or [])]
            params.append(value)
        if not parts:
            return sql.SQL("TRUE"), []
        # Each condition after the first says how it joins the previous one: "and" / "or".
        # SQL evaluates AND before OR, as ArcGIS Pro's query builder does.
        out = [sql.SQL("({})").format(parts[0])]
        for cond, part in zip((conditions or [])[1:], parts[1:]):
            out.append(sql.SQL(" OR " if str(cond.get("join", "and")).lower() == "or" else " AND "))
            out.append(sql.SQL("({})").format(part))
        return sql.SQL("({})").format(sql.Composed(out)), params

    def features(self, name: str, conditions: list[dict], srid: int | None) -> dict:
        layer = self.layer(name)
        geom = layer.get("geom")
        attrs = self.attribute_columns(name)
        where, params = self.where_clause(name, conditions)
        if geom:
            g = sql.Identifier(geom)
            if srid:
                # SRID 0 (no CRS) or already in the target CRS: unchanged. Otherwise reproject.
                g = sql.SQL("CASE WHEN ST_SRID({g}) IN (0, {s}) THEN {g} "
                            "ELSE ST_Transform({g}, {s}) END").format(g=g, s=sql.Literal(int(srid)))
            # GeoJSON has no nested collections, curves or polyhedral surfaces: such
            # geometries are flattened into their simple parts first (curves -> lines).
            g = sql.SQL(
                "CASE WHEN GeometryType({g}) IN ('GEOMETRYCOLLECTION', 'POLYHEDRALSURFACE', 'TIN') OR ST_HasArc({g}) "
                "THEN (SELECT ST_Collect(ST_Force3D(d.geom)) "
                "FROM ST_Dump(CASE WHEN ST_HasArc({g}) THEN ST_CurveToLine({g}) ELSE {g} END) d) ELSE {g} END").format(g=g)
            if layer.get("polygons_only"):
                # Areas only. ASU / context outlines are stored as mixed collections of
                # polygons, outline lines and survey points. In order of preference:
                #   1. its polygons;
                #   2. polygons built from its outline lines (ST_BuildArea); an outline that
                #      is not closed is closed by joining its last point to its first;
                #   3. only points: join them in the order they were recorded, closed.
                # Self-crossing results are repaired with ST_MakeValid.
                def closed_through(pts):   # polygon through these points, in order, closed
                    return ("ST_CollectionExtract(ST_MakeValid(ST_MakePolygon(ST_AddPoint("
                            f"ST_MakeLine(ARRAY(SELECT d.geom FROM ST_DumpPoints({pts}) d ORDER BY d.path)), "
                            f"ST_StartPoint(ST_MakeLine(ARRAY(SELECT d.geom FROM ST_DumpPoints({pts}) d ORDER BY d.path)))))), 3)")
                g = sql.SQL(
                    "CASE WHEN NOT ST_IsEmpty(ST_CollectionExtract({g}, 3)) THEN ST_CollectionExtract({g}, 3) "
                    "WHEN NOT ST_IsEmpty(ST_CollectionExtract({g}, 2)) THEN coalesce(ST_BuildArea(ST_CollectionExtract({g}, 2)), "
                    "  CASE WHEN ST_NPoints(ST_CollectionExtract({g}, 2)) >= 3 THEN " + closed_through("ST_CollectionExtract({g}, 2)") + " END, "
                    "  ST_CollectionExtract({g}, 2)) "
                    "WHEN ST_NPoints(ST_CollectionExtract({g}, 1)) >= 3 THEN " + closed_through("ST_CollectionExtract({g}, 1)") + " "
                    "END").format(g=g)
            geom_sql = sql.SQL("ST_AsGeoJSON(ST_Force3D({}), 4)").format(g)
        else:
            geom_sql = sql.SQL("NULL")
        query = sql.SQL(
            "SELECT {attrs}, {geom} AS __geom FROM {src} WHERE {where} LIMIT {lim}"
        ).format(
            # a table with nothing but its geometry column still needs a select list
            attrs=sql.SQL(", ").join(sql.Identifier(a) for a in attrs) if attrs else sql.SQL("NULL AS __none"),
            geom=geom_sql, src=self.source(layer), where=where,
            lim=sql.Literal(self.cfg.max_features + 1),
        )
        with self.connect() as conn:
            rows = conn.execute(query, params).fetchall()
        truncated = len(rows) > self.cfg.max_features
        rows = rows[: self.cfg.max_features]
        feats = []
        for r in rows:
            g = r.pop("__geom")
            r.pop("__none", None)
            feats.append({"type": "Feature", "id": r.get(layer["id"]),
                          "geometry": json.loads(g) if g else None, "properties": r})
        return {"type": "FeatureCollection", "features": feats,
                "truncated": truncated, "layer": name, "idField": layer["id"]}

    def record(self, name: str, key: str, field: str | None = None) -> dict | None:
        """One row, matched on the id column or another column (e.g. the context number
        the model folders are named after, when the table key is a uuid). Comparison is
        done as text, so an integer identifier 67 matches the key "67"."""
        layer = self.layer(name)
        attrs = self.attribute_columns(name)
        field = field or layer["id"]
        if field not in self.columns(name):
            raise ApiError(HTTPStatus.BAD_REQUEST, f"unknown field '{field}'")
        query = sql.SQL("SELECT {attrs} FROM {src} WHERE {f}::text = %s LIMIT 2").format(
            attrs=sql.SQL(", ").join(sql.Identifier(a) for a in attrs) if attrs else sql.SQL("NULL AS __none"),
            src=self.source(layer), f=sql.Identifier(field))
        with self.connect() as conn:
            rows = conn.execute(query, (key,)).fetchall()
        if not rows:
            return None
        rec = rows[0]
        if len(rows) > 1:   # e.g. the same context number in two trenches
            rec = {"__ambiguous": f"more than one record has {field} = {key}; showing the first",
                   **rec}
        return rec

    def related(self, name: str, rel_name: str, value: str, extra: dict | None = None) -> list[dict]:
        """Rows linked to one record, e.g. the photos of a context, via the configured
        SELECT with the record's value bound as %(value)s. Extra parameters declared in
        `params` (e.g. %(close)s) are bound from `extra`; undeclared ones are ignored and
        missing ones are NULL, so the same lookup works with or without a model."""
        layer = self.layer(name)
        rel = (layer.get("related") or {}).get(rel_name)
        if not rel:
            raise ApiError(HTTPStatus.NOT_FOUND, f"layer '{name}' has no related '{rel_name}'")
        query = sql.SQL("SELECT * FROM ({}) AS rel LIMIT {}").format(
            sql.SQL(rel["sql"]), sql.Literal(RELATED_LIMIT))
        params = {"value": value}
        for k in rel.get("params", {}):
            v = (extra or {}).get(k)
            params[k] = v if v not in ("", None) else None
        with self.connect() as conn:
            rows = conn.execute(query, params).fetchall()
        # drop geometry/binary columns: pop-ups only show text and images
        return [{k: v for k, v in r.items() if not isinstance(v, (bytes, memoryview))} for r in rows]

    def values(self, name: str, field: str, limit: int = 300) -> list:
        """Distinct values of one column, for query-builder dropdowns."""
        if field not in self.columns(name):
            raise ApiError(HTTPStatus.BAD_REQUEST, f"unknown field '{field}'")
        layer = self.layer(name)
        query = sql.SQL(
            "SELECT DISTINCT {f} AS v FROM {src} WHERE {f} IS NOT NULL ORDER BY 1 LIMIT {lim}"
        ).format(f=sql.Identifier(field), src=self.source(layer), lim=sql.Literal(limit))
        with self.connect() as conn:
            return [r["v"] for r in conn.execute(query).fetchall()]

    # -- bulk finds ---------------------------------------------------------- #
    NUMERIC = {"int2", "int4", "int8", "numeric", "float4", "float8"}

    def matrix(self, trench: str) -> dict:
        """Harris matrix data of one trench: its contexts and the relationships between
        them (parent, child, relation label), from the [matrix] queries (%(trench)s = code)."""
        m = self.cfg.matrix
        if not m:
            raise ApiError(HTTPStatus.NOT_FOUND, "no [matrix] section in config.toml")
        with self.connect() as conn:
            ctx = conn.execute(sql.SQL(m["contexts"]), {"trench": trench}).fetchall()
            rel = conn.execute(sql.SQL(m["relations"]), {"trench": trench}).fetchall()
        # Every other column of each context (phase, type, status, soil chemistry, interpretation ...): taken from the
        # contexts layer, matched by uuid, and added when the [matrix] query does not have it. So any column of the
        # contexts can be used to colour things by (Symbology, volume solids, the Matrix view's phases).
        if ctx and "contexts" in self.cfg.layers:
            try:
                rec = self.context_records()
                for c in ctx:
                    r = rec.get(str(c.get("uuid")))
                    if r:
                        for k, v in r.items():
                            if c.get(k) is None:
                                c[k] = v
            except Exception:
                pass
        return {"trench": trench, "contexts": ctx, "relations": rel,
                "direction": m.get("direction", "parent_above")}

    def context_records(self) -> dict:
        """Every context of the contexts layer as a dict of its columns (no geometry), by uuid; kept for
        five minutes so that opening several trench matrices does not run the layer's query each time."""
        import time
        cache = self.__dict__.get("_ctx_rec")
        if cache and time.time() - cache[0] < 300:
            return cache[1]
        lay = self.layer("contexts")
        idc, gcol = lay.get("id", "uuid"), lay.get("geom", "geom")
        with self.connect() as conn:
            rows = conn.execute(sql.SQL(
                "WITH cx AS (SELECT * FROM {src}) SELECT to_jsonb(cx) - %s AS j FROM cx").format(src=self.source(lay)), (gcol,)).fetchall()
        rec = {str(r["j"].get(idc)): r["j"] for r in rows if r["j"].get(idc) is not None}
        self.__dict__["_ctx_rec"] = (time.time(), rec)
        return rec

    def trenches(self) -> list[dict]:
        """Every trench code of the database ([trench_list] sql: a column named code, and
        optionally project and area). Project / area values that are ids (a uuid, or a short
        code like "Dhask") are shown by their name from a lookup table, see names_of()."""
        if not self.cfg.trench_list:
            return []
        with self.connect() as conn:
            rows = [r for r in conn.execute(sql.SQL(self.cfg.trench_list)).fetchall() if r.get("code")]
        wanted = {str(r[k]) for r in rows for k in ("project", "area") if r.get(k)}
        names = self.names_of(wanted)
        for r in rows:
            for k in ("project", "area"):
                if r.get(k) and str(r[k]) in names:
                    r[k] = names[str(r[k])]
        return rows

    NAME_COLS = ("name", "label", "title", "full_name", "project_name", "area_name", "long_name", "description")
    ID_COLS = ("uuid", "id", "value", "identifier", "code", "short_name", "abbreviation", "key")

    def names_of(self, values: set[str]) -> dict:
        """Names for ids: looked up in every table whose name mentions project, area,
        location, site, zone, sector or region (any schema, vocab first). A row matches when
        one of its id columns (uuid / id / value / identifier / code...) equals the value;
        its name / label / title is used. Cached for the life of the server."""
        cache = self.__dict__.setdefault("_names", {})
        todo = {v for v in values if v not in cache}
        if todo:
            for v in todo:
                cache[v] = None
            try:
                with self.connect() as conn:
                    tabs = conn.execute("""
                        SELECT table_schema AS s, table_name AS t FROM information_schema.tables
                        WHERE table_type = 'BASE TABLE'
                          AND table_schema NOT IN ('pg_catalog', 'information_schema', 'topology', 'tiger')
                          AND table_name ~* '(project|area|location|site|zone|sector|region)'
                        ORDER BY (table_schema = 'vocab') DESC, table_schema, table_name""").fetchall()
            except Exception:
                tabs = []
            for tb in tabs:
                try:
                    with self.connect() as conn:
                        rows = conn.execute(sql.SQL("SELECT to_jsonb(x) - 'geom' AS j FROM {}.{} x LIMIT 20000").format(
                            sql.Identifier(tb["s"]), sql.Identifier(tb["t"]))).fetchall()
                except Exception:
                    continue
                for r in rows:
                    j = r["j"] or {}
                    label = next((str(j[c]) for c in self.NAME_COLS if isinstance(j.get(c), str) and j[c].strip()), None)
                    if not label:
                        continue
                    for c in self.ID_COLS:
                        v = j.get(c)
                        if v is not None and str(v) in todo and cache.get(str(v)) is None and label != str(v):
                            cache[str(v)] = label
        return {v: cache[v] for v in values if cache.get(v)}

    # -- micromorphology samples ------------------------------------------- #
    MICRO_NAME_COLS = ("identifier", "sample_number", "sample_id", "sample", "name", "code", "title")
    MICRO_REF_COLS = ("context", "context_uuid", "parent_context", "asu", "context_asu", "parent_asu", "parent")
    MICRO_SKIP = {"geom", "created_at", "modified_at", "updated_at", "created_by", "modified_by"}
    UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)

    def _micro_table(self, key: str):
        """A table the sample list looks things up in, as a safely quoted name, or None when there is none.
        key is "vocab" (a list of terms: id and label) or "relationship" (pairs of linked records: parent, child).
        [micromorph] vocab / relationship = "schema.table" in config.toml says which; a Keros installation has its
        own two by default (keros_tools.MICROMORPH). Any other database has neither unless config.toml names them,
        and the lookups are then skipped."""
        name = self.cfg.micro.get(key) or (keros_tools.MICROMORPH.get(key) if keros_tools else None)
        if not name or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?", str(name)):
            return None
        return sql.Identifier(*str(name).split("."))

    def _vocab(self) -> dict[str, str]:
        """The terms table ([micromorph] vocab) as {uuid text: label}; the uuid and label columns are found by content."""
        if "_vocab_cache" in self.__dict__:
            return self.__dict__["_vocab_cache"]
        out: dict[str, str] = {}
        table = self._micro_table("vocab")
        try:
            with self.connect() as conn:
                rows = conn.execute(sql.SQL("SELECT to_jsonb(t) AS j FROM {} t").format(table)).fetchall() if table else []
        except Exception:
            rows = []
        for r in rows:
            j = r["j"] or {}
            uid = next((str(j[k]) for k in ("uuid", "value", "id") if self.UUID_RE.match(str(j.get(k, "")))), None)
            if not uid:
                uid = next((str(v) for v in j.values() if self.UUID_RE.match(str(v))), None)
            lab = None
            for k in ("label", "name", "term"):
                v = j.get(k)
                if isinstance(v, dict) and isinstance(v.get("en"), str):
                    lab = v["en"]; break
                if isinstance(v, str) and v.strip() and not self.UUID_RE.match(v):
                    lab = v; break
            if uid and lab:
                out[uid] = lab
        self.__dict__["_vocab_cache"] = out
        return out

    def micromorph(self, srid: int = 32635) -> dict:
        """The micromorphology samples recorded in the database: which were taken, where and in which
        context. The table is [micromorph] table = "schema.name" in config.toml, or else the
        one table whose name mentions micromorph / thin section. Columns are shown as they
        are (vocabulary uuids as their labels); no column names are assumed beyond a few
        common ones for the sample's name and its context / ASU link. Read-only."""
        cfg = self.cfg.micro
        out: dict = {"table": None, "candidates": [], "samples": [], "note": ""}
        with self.connect() as conn:
            tab = cfg.get("table")
            if not tab:
                cands = conn.execute("""
                    SELECT table_schema AS s, table_name AS t FROM information_schema.tables
                    WHERE table_type = 'BASE TABLE'
                      AND table_schema NOT IN ('pg_catalog', 'information_schema', 'topology', 'tiger')
                      AND table_name ~* '(micro.?morph|thin.?section)'
                    ORDER BY coalesce(table_schema = %s, false) DESC, table_schema, table_name""",
                    ((keros_tools.MICROMORPH.get("schema") if keros_tools else None),)).fetchall()   # a Keros installation looks in its own schema first
                out["candidates"] = [f"{c['s']}.{c['t']}" for c in cands]
                if not cands:
                    out["note"] = ("No table with micromorph or thin section in its name. Add "
                                   "[micromorph] table = \"schema.table\" to config.toml "
                                   "(py server.py --list-tables shows them).")
                    return out
                tab = out["candidates"][0]
                if len(cands) > 1:
                    out["note"] = f"Several candidate tables; using {tab}. Set [micromorph] table to choose."
            schema, name = tab.split(".", 1) if "." in tab else ("public", tab)
            out["table"] = f"{schema}.{name}"
            g = conn.execute("SELECT f_geometry_column AS c FROM geometry_columns WHERE f_table_schema = %s "
                             "AND f_table_name = %s LIMIT 1", (schema, name)).fetchone()
            gcol = g["c"] if g else None
            ident = sql.Identifier(schema, name)
            rows = None
            if gcol:
                try:
                    rows = conn.execute(sql.SQL(
                        "SELECT to_jsonb(t) - {gc} AS j, ST_AsGeoJSON({geom}) AS g FROM {tab} t LIMIT 5000"
                    ).format(gc=sql.Literal(gcol), tab=ident,
                             # srid 0: a project with no coordinate system takes the shapes as they are stored
                             geom=sql.SQL("ST_Transform(t.{g}, {s})").format(g=sql.Identifier(gcol), s=sql.Literal(int(srid))) if srid
                             else sql.SQL("t.{g}").format(g=sql.Identifier(gcol)))).fetchall()
                except Exception:
                    conn.rollback()
            if rows is None:
                rows = conn.execute(sql.SQL("SELECT to_jsonb(t) AS j, NULL AS g FROM {tab} t LIMIT 5000").format(tab=ident)).fetchall()
        vocab = self._vocab()
        samples, refs = [], set()
        for r in rows:
            j = r["j"] or {}
            uid = next((str(j[k]) for k in ("uuid", "id") if j.get(k) is not None), None)
            nm = next((str(j[k]) for k in self.MICRO_NAME_COLS
                       if j.get(k) not in (None, "") and not self.UUID_RE.match(str(j[k]))), None)
            ref = [str(j[k]) for k in self.MICRO_REF_COLS if self.UUID_RE.match(str(j.get(k, "")))][:2]
            refs.update(ref)
            fields = {}
            for k, v in j.items():
                if k in self.MICRO_SKIP or k in ("uuid", "id") or v in (None, "", [], {}):
                    continue
                sv = json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else str(v)
                if self.UUID_RE.match(sv):
                    if sv in vocab:
                        sv = vocab[sv]
                    elif k not in ("uuid", "id"):
                        continue          # a reference to another table: shown as context / ASU below
                fields[k.replace("_", " ").capitalize()] = sv[:600]
            at = None
            if r.get("g"):
                try:
                    pts = []
                    def walk(c):
                        if c and isinstance(c[0], (int, float)):
                            pts.append(c)
                        else:
                            for x in c or []:
                                walk(x)
                    walk(json.loads(r["g"]).get("coordinates"))
                    if pts:
                        at = [sum(p[i] for p in pts) / len(pts) if all(len(p) > i for p in pts) else None for i in range(3)]
                except Exception:
                    at = None
            samples.append({"uuid": uid, "name": nm or (uid[:8] if uid else "sample"), "fields": fields,
                            "refs": ref, "at": at})
        ctx: dict[str, dict] = {}
        if refs and "contexts" in self.cfg.layers:
            try:
                src = self.source(self.layer("contexts"))
                rel = self._micro_table("relationship")
                # a sample is tied to a context when it names the context itself, or (where there is a table of
                # linked records) a record linked to it
                linked = sql.SQL("""
                        UNION ALL
                        SELECT ids.ref::text, c.uuid::text, c.model_key, c.trench, c.identifier, c.title
                          FROM ids JOIN {rel} r ON (r.child = ids.ref OR r.parent = ids.ref)
                          JOIN cx c ON c.uuid = CASE WHEN r.child = ids.ref THEN r.parent ELSE r.child END
                    """).format(rel=rel) if rel else sql.SQL("")
                with self.connect() as conn:
                    for row in conn.execute(sql.SQL("""
                        WITH ids AS (SELECT unnest(%s::uuid[]) AS ref),
                        cx AS (SELECT uuid, model_key, trench, identifier, title FROM {src})
                        SELECT ids.ref::text AS ref, c.uuid::text AS uuid, c.model_key, c.trench, c.identifier, c.title
                          FROM ids JOIN cx c ON c.uuid = ids.ref{linked}
                    """).format(src=src, linked=linked), (list(refs),)).fetchall():
                        ctx.setdefault(row["ref"], {k: row[k] for k in ("uuid", "model_key", "trench", "identifier", "title")})
            except Exception as exc:
                out["note"] = (out["note"] + " " if out["note"] else "") + f"Contexts not resolved: {str(exc).splitlines()[0]}"
        for s in samples:
            s["context"] = next((ctx[r] for r in s.pop("refs") if r in ctx), None)
        out["samples"] = samples
        return out

    def match_object(self, trench: str, number: str) -> dict | None:
        """The find an object model belongs to ([objects] match_sql, %(trench)s / %(number)s)."""
        q = self.cfg.objects.get("match_sql")
        if not q:
            return None
        with self.connect() as conn:
            return conn.execute(sql.SQL(q), {"trench": trench, "number": number}).fetchone()

    def search(self, name: str, field: str, q: str, limit: int = 40) -> list[dict]:
        """Records whose `field` contains every word of `q` (case-insensitive), for pickers
        such as linking an object model to its find by hand. Read-only, parameterised."""
        cols = self.columns(name)
        if field not in cols:
            raise ApiError(HTTPStatus.BAD_REQUEST, f"unknown field '{field}'")
        layer = self.layer(name)
        extra = [c for c in ("uuid", "trench", "category", "type", "description") if c in cols and c != field][:4]
        words = [w for w in re.split(r"\s+", q.strip()) if w][:5]
        where = sql.SQL(" AND ").join(sql.SQL("{f}::text ILIKE {p}").format(f=sql.Identifier(field), p=sql.Placeholder())
                                      for _ in words) if words else sql.SQL("TRUE")
        query = sql.SQL("SELECT {f}::text AS identifier{extra} FROM {src} WHERE {where} ORDER BY 1 LIMIT {lim}").format(
            f=sql.Identifier(field), src=self.source(layer), where=where, lim=sql.Literal(limit),
            extra=sql.SQL("").join(sql.SQL(", {c}::text AS {a}").format(c=sql.Identifier(c), a=sql.Identifier(c)) for c in extra))
        with self.connect() as conn:
            return conn.execute(query, [f"%{w}%" for w in words]).fetchall()

    def bulk_sources(self) -> list[dict]:
        out = []
        for name, src in self.cfg.bulk.items():
            entry = {"name": name, "label": src["label"], "measure": src.get("measure", "count"),
                     "category": src.get("category"), "note": src.get("note"),
                     "material": src.get("material") or self.bulk_material(name, src)}
            try:
                cols = self._columns_of(f"bulk:{name}", src)
                if "link" not in cols:
                    raise ApiError(HTTPStatus.BAD_REQUEST, "the SQL must return a column named link")
                entry["fields"] = [c for c, t in cols.items() if c != "link" and t not in NON_ATTRIBUTE_TYPES]
                entry["numeric"] = [c for c, t in cols.items() if t in self.NUMERIC]
            except Exception as exc:
                entry["error"] = str(exc).strip().splitlines()[0]
            out.append(entry)
        return out

    @staticmethod
    def bulk_material(name: str, src: dict) -> str:
        """Which kind of find a [bulk.*] source is about (the Material list of the Bulk finds pane): the source's own
        `material` key when it has one, otherwise guessed from its name and label ("" = every material, e.g. all bags)."""
        text = f"{name} {src.get('label', '')}".lower()
        for key, mat in (("sample", "Samples (soil chemistry, metal)"), ("soil", "Samples (soil chemistry, metal)"),
                         ("pottery", "Pottery"), ("ceramic", "Pottery"), ("obsidian", "Obsidian"), ("metal", "Metal"),
                         ("bone", "Animal bone"), ("fauna", "Animal bone"), ("shell", "Shell")):
            if key in text and not text.startswith("bag"):
                return mat
        return ""

    def bulk_values(self, name: str, field: str, limit: int = 300) -> list:
        """Distinct values (and how many rows each) of one column of a bulk source, for its Only ... filter."""
        src = self.bulk_source(name)
        cols = self._columns_of(f"bulk:{name}", src)
        if field not in cols or field == "link":
            raise ApiError(HTTPStatus.BAD_REQUEST, f"unknown field '{field}'")
        query = sql.SQL("SELECT {f}::text AS v, count(*)::int AS n FROM ({src}) AS b WHERE {f} IS NOT NULL "
                        "GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT {lim}").format(
            f=sql.Identifier(field), src=sql.SQL(src["sql"]), lim=sql.Literal(limit))
        with self.connect() as conn:
            return [dict(r) for r in conn.execute(query).fetchall()]

    def bulk(self, name: str, measure: str = "count", category: str | None = None,
             conditions: list[dict] | None = None) -> list[dict]:
        """Totals per link (ASU or context uuid) and optional category:
        measure = "count" (rows) or "sum:<numeric column>" (e.g. sum:quantity, sum:weight)."""
        src = self.bulk_source(name)
        cols = self._columns_of(f"bulk:{name}", src)
        if measure == "count":
            agg = sql.SQL("count(*)::float8")
        elif measure.startswith("sum:") and cols.get(measure[4:]) in self.NUMERIC:
            agg = sql.SQL("coalesce(sum({}), 0)::float8").format(sql.Identifier(measure[4:]))
        else:
            raise ApiError(HTTPStatus.BAD_REQUEST, f"measure must be count or sum:<numeric column>, not '{measure}'")
        # category: one column, or two joined with "|" (a cross-tabulation, e.g. "fabric|shape"): the result's
        # category is then "<a><unit separator><b>", missing values shown as (none)
        cats = [x for x in (category or "").split("|") if x]
        for cname in cats:
            if cname not in cols:
                raise ApiError(HTTPStatus.BAD_REQUEST, f"unknown category column '{cname}'")
        if len(cats) > 1:
            cat = sql.SQL("concat_ws(chr(31), {})").format(sql.SQL(", ").join(
                sql.SQL("coalesce({}::text, '(none)')").format(sql.Identifier(x)) for x in cats))
        else:
            cat = sql.SQL("{}::text").format(sql.Identifier(cats[0])) if cats else sql.SQL("NULL::text")
        where, params = self.where_clause(name, conditions or [], cols)
        query = sql.SQL(
            "SELECT link::text AS link, {cat} AS category, {agg} AS value FROM ({src}) AS b "
            "WHERE link IS NOT NULL AND {where} GROUP BY 1, 2"
        ).format(cat=cat, agg=agg, src=sql.SQL(src["sql"]), where=where)
        with self.connect() as conn:
            return conn.execute(query, params).fetchall()

    def bulk_diag(self, name: str) -> dict:
        """How many records a bulk source has and how many of them carry a link to an ASU or context
        (to tell an empty table from records that cannot be placed)."""
        src = self.bulk_source(name)
        query = sql.SQL("SELECT count(*)::int AS records, count(link)::int AS linked FROM ({src}) AS b").format(src=sql.SQL(src["sql"]))
        with self.connect() as conn:
            return dict(conn.execute(query).fetchone())

    def asu_links(self) -> list[dict]:
        """Every ASU with its parent context (uuid, number, trench), whether or not the ASU or the
        context has a drawn polygon. Bags (pottery, bone...) are recorded against an ASU, so this is how
        their counts reach a context. Taken from the [layers.asus] SQL (its context_uuid column)."""
        layer = self.cfg.layers.get("asus")
        if not layer or "sql" not in layer:
            return []
        query = sql.SQL("SELECT uuid::text AS asu, context_uuid::text AS context, trench, context AS context_number "
                        "FROM ({src}) AS a WHERE context_uuid IS NOT NULL").format(src=sql.SQL(layer["sql"]))
        with self.connect() as conn:
            return conn.execute(query).fetchall()

    def health(self) -> dict:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT current_database() AS db, "
                "(SELECT extversion FROM pg_extension WHERE extname='postgis') AS postgis"
            ).fetchone()
        self.sync_auto()
        return {"connected": True, **row, "layers_from": self.cfg.auto["from"], "layers_note": self.cfg.auto["note"],
                "layers": len(self.cfg.layers), "srid": self.cfg.auto["srid"]}


class ApiError(Exception):
    def __init__(self, status: HTTPStatus, message: str):
        super().__init__(message)
        self.status = status


def json_default(o):
    # dates, date ranges, Decimals, UUIDs etc. -> strings the browser can show
    return str(o)


MODEL_FILES = re.compile(r"\.(obj|mtl|jpe?g|png|webp|tiff?|bmp|wld3|xyz|json)$", re.I)


def object_links_file(cfg: Config) -> Path:
    """Objects linked to their find by hand (Objects tab), kept next to the models so the
    links are shared by every project: { "SDS_SF013.obj": "<find identifier>" }."""
    return cfg.objects_dir / "object_links.json"


def read_object_links(cfg: Config) -> dict:
    f = object_links_file(cfg)
    try:
        return json.loads(f.read_text(encoding="utf-8")) if f.is_file() else {}
    except (OSError, ValueError):
        return {}


def object_notes_file(cfg: Config) -> Path:
    """Annotations pinned on object models (Objects tab), kept next to the models like the
    links: { "SFU177_mould.obj": [ { "p": [x, y, z], "text": "...", "at": "..." } ] }."""
    return cfg.objects_dir / "object_annotations.json"


def read_object_notes(cfg: Config) -> dict:
    f = object_notes_file(cfg)
    try:
        return json.loads(f.read_text(encoding="utf-8")) if f.is_file() else {}
    except (OSError, ValueError):
        return {}


def list_objects(cfg: Config, db) -> dict:
    """Every OBJ in the [objects] folder with its sibling files and, from its name
    (SFU177_mould.obj -> trench U, number 177, "mould"), the find it belongs to."""
    o, base = cfg.objects, cfg.objects_dir
    if not base:
        return {"folder": None, "objects": [], "note": "no [objects] folder in config.toml"}
    if not base.is_dir():
        return {"folder": str(base), "objects": [], "note": f"folder not found: {base}"}
    pattern = re.compile(o.get("pattern", r"^SF[-_ ]?([A-Za-z]+)[-_ ]?0*(\d+)[-_ ]*(.*)$"))
    links = read_object_links(cfg)
    link_field = o.get("link_field", "identifier")
    out = []
    for obj in sorted(base.rglob("*.obj"), key=lambda p: str(p).lower()):
        if any(part.startswith(".") for part in obj.relative_to(base).parts):
            continue
        rel = obj.relative_to(base)
        sib = [str((rel.parent / f.name).as_posix()) for f in obj.parent.iterdir()
               if f.is_file() and f.suffix.lower() != ".obj" and MODEL_FILES.search(f.name)]
        entry = {"name": obj.stem, "path": rel.as_posix(), "files": sib,
                 "bytes": obj.stat().st_size}
        m = pattern.match(obj.stem)
        hand = links.get(rel.as_posix())
        if hand:
            # linked by hand: wins over the file name
            entry["linked_by_hand"] = True
            entry["find"] = {"identifier": str(hand)}
            if cfg.db_enabled and db is not None:
                try:
                    r = db.record(o.get("layer", "artefacts"), str(hand), link_field)
                    if r:
                        entry["find"] = {"identifier": str(r.get(link_field, hand)),
                                         **({"uuid": str(r["uuid"])} if r.get("uuid") is not None else {})}
                    else:
                        entry["error"] = f"linked find {hand} is no longer in the database"
                        entry.pop("find")
                except Exception as exc:
                    entry["error"] = str(exc).strip().splitlines()[0]
        elif m:
            entry["trench"] = m.group(1).upper()
            entry["number"] = m.group(2).lstrip("0") or "0"
            entry["label"] = (m.group(3) if m.lastindex and m.lastindex >= 3 else "").replace("_", " ").strip()
            if cfg.db_enabled and db is not None:
                try:
                    f = db.match_object(entry["trench"], entry["number"])
                    if f:
                        entry["find"] = {k: str(v) for k, v in f.items() if v is not None}
                except Exception as exc:
                    entry["error"] = str(exc).strip().splitlines()[0]
        out.append(entry)
    return {"folder": str(base), "layer": o.get("layer", "artefacts"), "link_field": link_field, "objects": out}


# --------------------------------------------------------------------------- #
# HTTP handler
# --------------------------------------------------------------------------- #
class Handler(SimpleHTTPRequestHandler):
    cfg: Config = None
    db: Database | None = None

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP_DIR), **kwargs)

    def log_message(self, fmt, *args):  # quieter console: only API calls + errors
        if self.path.startswith("/backend.json"):
            return                          # asked for on every start; only the hosted copy has one (app/js/backend.js)
        if self.path.startswith("/api") or (args and str(args[1])[0] in "45"):
            sys.stderr.write("[web3dgis] " + (fmt % args) + "\n")

    def end_headers(self):
        # Never cache app code during development; avoids "old version" confusion.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, payload, status=HTTPStatus.OK):
        body = json.dumps(payload, default=json_default).encode("utf-8")
        key = getattr(self, "_snap_key", None)
        if key and status == HTTPStatus.OK:                   # the offline copy keeps what the browser was told (see snapshot.py)
            self._snap_key = None
            try:
                self.cfg.snapshot.put(key, body, core=self.headers.get("X-Snapshot-Core") == "1")
            except Exception as exc:                          # a full disk or a locked file must never break the viewer
                sys.stderr.write(f"[web3dgis] offline copy not updated: {exc}\n")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/api/"):
            return self.handle_api("GET")
        if self.path.startswith("/objects/"):
            return self.serve_object()
        if urlparse(self.path).path == "/js/main.js":
            return self.serve_main()
        return super().do_GET()

    # -- main.js is kept as parts ------------------------------------------------ #
    _main_cache: tuple = (None, b"")

    @classmethod
    def main_js(cls) -> bytes:
        """The application script, joined from its parts.

        `app/js/main/NN-name.js` are the sections of one script (one per tab or job), cut where its section headings
        were. They share one scope (several hundred variables and functions that call each other), so they are not
        separate modules yet: the browser gets them joined in file-name order as `js/main.js`, exactly the text the
        single file used to be. Nothing is generated on disk, so there is one source of truth and no build step.
        Joined again only when a part changed (names, sizes and times are compared)."""
        parts = sorted((APP_DIR / "js" / "main").glob("*.js"))
        key = tuple((p.name, p.stat().st_size, p.stat().st_mtime_ns) for p in parts)
        if cls._main_cache[0] != key:
            cls._main_cache = (key, b"".join(p.read_bytes() for p in parts))
        return cls._main_cache[1]

    def serve_main(self):
        body = self.main_js()
        if not body:
            return self.send_error(HTTPStatus.NOT_FOUND, "app/js/main/ has no parts")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/javascript; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    # -- object model gallery ------------------------------------------------ #
    MODEL_FILES = re.compile(r"\.(obj|mtl|jpe?g|png|webp|tiff?|bmp|wld3|xyz|json)$", re.I)

    def serve_object(self):
        """A file of the [objects] folder (read-only; nothing outside that folder)."""
        base = self.cfg.objects_dir
        rel = unquote(urlparse(self.path).path[len("/objects/"):])
        if not base or not rel:
            return self.send_error(HTTPStatus.NOT_FOUND)
        path = (base / rel).resolve()
        if base not in path.parents or not path.is_file() or not self.MODEL_FILES.search(path.name):
            return self.send_error(HTTPStatus.NOT_FOUND)
        ctype = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(path.stat().st_size))
        self.end_headers()
        try:
            with open(path, "rb") as fh:
                shutil.copyfileobj(fh, self.wfile, 1 << 20)
        except (BrokenPipeError, ConnectionResetError):
            pass                                   # the browser stopped the download

    def list_objects(self) -> dict:
        return list_objects(self.cfg, self.db)


    LOCAL_HOSTS = ("127.0.0.1", "localhost", "::1")

    def check_caller(self, method: str):
        """Two cheap guards for a server that only this computer should use.
        * Host: when the server listens on this computer only, the address the browser asked for must be this computer
          too. That stops "DNS rebinding", where a web site's own name is made to point at 127.0.0.1.
        * Origin: a request that changes something (POST) and says which page sent it must come from this page, so
          that no other web site open in the browser can change the connection, the notes or start an update."""
        host = (self.headers.get("Host") or "").strip()
        if self.cfg.host in self.LOCAL_HOSTS and urlparse("//" + host).hostname not in self.LOCAL_HOSTS:
            raise ApiError(HTTPStatus.FORBIDDEN, "refused: this server only answers on this computer's own address")
        origin = self.headers.get("Origin")
        if method == "POST" and origin and urlparse(origin).netloc != host:
            raise ApiError(HTTPStatus.FORBIDDEN, "refused: the request did not come from this page")

    # -- set-up kit (Settings -> Share my set-up): see setupkit.py ------------------- #
    def handle_kit(self, method: str, parts: list):
        """GET /api/kit/make?note=... : the kit as a zip download. POST /api/kit/inspect and /api/kit/apply: the kit's bytes
        as the body (nothing is installed by inspect). Works without a database. Same caller guards as an update."""
        try:
            if method == "GET" and parts == ["kit", "make"]:
                qs = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
                data, info = setupkit.make(ROOT, self.cfg.path, qs.get("note", ""), updater.local_version(ROOT), qs.get("token") == "1")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "application/zip")
                self.send_header("Content-Disposition", 'attachment; filename="naucrate-setup-kit.zip"')
                self.send_header("Content-Length", str(len(data)))
                self.send_header("X-Kit-Info", json.dumps(info))
                self.end_headers()
                self.wfile.write(data)
                return
            if method == "POST" and parts in (["kit", "inspect"], ["kit", "apply"]):
                length = int(self.headers.get("Content-Length") or 0)
                if length > setupkit.MAX_KIT:
                    raise setupkit.KitError("this file is too large to be a set-up kit")
                data = self.rfile.read(length)
                check = lambda p: Config(p)                  # the program's own start-up checks, on a copy
                if parts[1] == "inspect":
                    return self.send_json(setupkit.inspect(data, ROOT, check))
                out = setupkit.apply(data, ROOT, check)
                sys.stderr.write(f"[web3dgis] set-up kit installed ({len(out['written'])} files); restart the server to use it\n")
                return self.send_json(out)
        except setupkit.KitError as exc:
            return self.send_json({"ok": False, "error": str(exc)})
        raise ApiError(HTTPStatus.BAD_REQUEST, "unknown set-up kit action")

    # -- update from GitHub (Settings -> Updates) ----------------------------- #
    def handle_update(self, method: str):
        """GET: installed version and update settings. POST {action: check | apply | token}.
        Works without a database and while a project is closed. Browsers from other web sites are refused
        (the Origin must be this server) so that no page can trigger an update behind your back."""
        if method == "GET":
            # "run": which run of the program this is (its process and the moment it started), so that the page, and the
            # relaunch test, can tell a new run from the old one answering a last time
            return self.send_json({**updater.info(ROOT), "run": {"pid": os.getpid(), "started": STARTED}})
        body = self.read_json_body()
        action = body.get("action")
        try:
            if action == "check":
                return self.send_json(updater.check(ROOT))
            if action == "apply":
                out = updater.apply(ROOT, force=bool(body.get("force")))
                if out.get("updated"):
                    sys.stderr.write(f"[web3dgis] updated {out['current']} -> {out['latest']} ({len(out['files'])} files)\n")
                return self.send_json(out)
            if action == "restart":
                # "Relaunch Naucrate GIS" after an update that changed the program itself: answer first, then start again
                if not getattr(Handler, "httpd", None):
                    return self.send_json({"ok": False, "error": "this copy cannot relaunch itself: close the Naucrate GIS window and open it again"})
                relaunch(Handler.httpd)
                return self.send_json({"ok": True, "restarting": True})
            if action == "token":
                updater.save_token(ROOT, str(body.get("token") or ""))
                return self.send_json({"ok": True, **updater.info(ROOT)})
        except updater.UpdateError as exc:
            return self.send_json({"ok": False, "error": str(exc)})
        raise ApiError(HTTPStatus.BAD_REQUEST, "unknown update action")

    # -- "Describe my tables" ---------------------------------------------------- #
    def handle_describe(self, method: str):
        """GET: the tables and columns of the connected database, a first guess at which is which, and the saved
        description. POST {mapping, check?}: check it against the database (and with check: show the first rows the
        contexts layer would give), or save it. POST {reset: true}: forget the description. Reads only: the database is never written."""
        cfg = self.cfg
        if method == "POST":
            origin = self.headers.get("Origin")
            if (origin and urlparse(origin).netloc != self.headers.get("Host")) or \
                    "application/json" not in (self.headers.get("Content-Type") or ""):
                raise ApiError(HTTPStatus.FORBIDDEN, "only from the viewer itself")
        self.db.sync_auto()
        if cfg.own_layers:
            return self.send_json({"enabled": False, "reason": "config.toml already describes the layers ([layers] sections), so there is nothing to describe here."})
        if cfg.layers_from_starter():
            return self.send_json({"enabled": False, "reason": "this database has the starter tables, which the program already understands."})
        with self.db.connect() as conn:
            tables = self.db.introspect(conn)
            if method == "GET":
                guesses = {t["schema"] + "." + t["table"]: table_wizard.guess_columns(t["columns"]) for t in tables}
                return self.send_json({"enabled": True, "tables": tables, "guesses": guesses,
                                       "tableGuess": table_wizard.guess_tables(tables), "saved": cfg.load_description()})
            body = self.read_json_body()
            if body.get("reset"):
                cfg.save_description(None)
                self.db.__dict__.pop("_auto_key", None)
                return self.send_json({"ok": True})
            try:
                checked = table_wizard.validate(body.get("mapping"), tables)
                raw = table_wizard.build_raw(checked)
                preview = None
                if body.get("check") or body.get("save"):
                    sqlq = raw["layers"]["contexts"]["sql"]
                    with conn.transaction():
                        n = conn.execute(f"SELECT count(*) AS n FROM ({sqlq}) x").fetchone()["n"]
                        rows = conn.execute(f"SELECT * FROM ({sqlq}) x LIMIT 5").fetchall()
                    preview = {"count": n, "rows": [{k: (str(v) if v is not None else None) for k, v in r.items()} for r in rows]}
                    if "artefacts" in raw["layers"]:
                        with conn.transaction():
                            preview["finds"] = conn.execute(f"SELECT count(*) AS n FROM ({raw['layers']['artefacts']['sql']}) x").fetchone()["n"]
            except table_wizard.DescribeError as exc:
                return self.send_json({"ok": False, "error": str(exc)})
            except psycopg.Error as exc:
                return self.send_json({"ok": False, "error": "The database did not accept this description: " + str(exc).strip().splitlines()[0]})
            if body.get("save"):
                cfg.save_description(checked)
                self.db.__dict__.pop("_auto_key", None)
            return self.send_json({"ok": True, "saved": bool(body.get("save")), "preview": preview, "mapping": checked})

    # -- the tables of the connected database (Project -> Tables -> In the database) -------- #
    def handle_dbtables(self, method: str, parts: list, qs: dict):
        """GET  /api/dbtables                          every table and view the login can see (columns, geometry, key, rows)
        GET  /api/dbtables/rows?schema=&table=&limit=&offset=&count=1&full=1   a page of rows of one of them
        POST /api/dbtables/layer {schema, table, geom?, label?, name?}         add it to the Layers list
        POST /api/dbtables/layer {remove: name}                                take an added layer away again
        Reads only: the database is never written. See db_tables.py for why the names are safe."""
        cfg = self.cfg
        if self.is_offline():
            raise ApiError(HTTPStatus.SERVICE_UNAVAILABLE, "offline: the list of database tables needs the database itself")
        if method == "POST" and "application/json" not in (self.headers.get("Content-Type") or ""):
            raise ApiError(HTTPStatus.FORBIDDEN, "only from the viewer itself")
        try:
            with self.db.connect() as conn:
                if parts == ["dbtables", "layer"] and method == "POST":
                    body = self.read_json_body()
                    extra = db_tables.load_extra_raw(cfg.extra_file)
                    if body.get("remove"):
                        name = str(body["remove"])
                        if name not in extra or not cfg.layers.get(name, {}).get("added"):
                            raise ApiError(HTTPStatus.NOT_FOUND, f"'{name}' is not a layer that was added here")
                        del extra[name]
                        db_tables.save_extra(cfg.extra_file, extra)
                        cfg.apply_extra()
                        with self.db._lock:
                            self.db._columns.pop(name, None)
                        return self.send_json({"ok": True, "removed": name})
                    cat = db_tables.catalogue(conn)
                    entry = db_tables.find(cat, str(body.get("schema") or ""), str(body.get("table") or ""))
                    if not entry["readable"]:
                        raise db_tables.TableError(f"this login may not read {entry['schema']}.{entry['table']}")
                    layer = db_tables.build_layer(entry, body.get("geom") or None, body.get("label") or None)
                    same = next((n for n, l in cfg.layers.items()
                                 if l.get("src") == layer["src"] and l.get("geom") == layer["geom"]), None)
                    if same:                               # already a layer (asked twice, or a project opened again): fine
                        return self.send_json({"ok": True, "name": same, "label": cfg.layers[same]["label"], "already": True})
                    want = str(body.get("name") or "")
                    taken = set(cfg.layers) | set(extra)
                    name = want if re.fullmatch(r"\w{1,80}", want) and want not in taken else db_tables.layer_name(entry, taken)
                    with conn.transaction():               # ask for nothing: only that the layer can be read as it will be
                        conn.execute(sql.SQL("SELECT * FROM {} LIMIT 0").format(self.db.source(layer)))
                    extra[name] = {**layer, "db": cfg.extra_key()}
                    db_tables.save_extra(cfg.extra_file, extra)
                    cfg.apply_extra()
                    return self.send_json({"ok": True, "name": name, "label": layer["label"]})
                cat = db_tables.catalogue(conn)
                if parts == ["dbtables", "rows"]:
                    entry = db_tables.find(cat, qs.get("schema", ""), qs.get("table", ""))
                    with conn.transaction():
                        return self.send_json({**db_tables.rows(conn, entry, int(qs.get("limit") or 50), int(qs.get("offset") or 0),
                                                                count=qs.get("count") == "1", full=qs.get("full") == "1"),
                                               "estimate": entry["rows"]})
                if parts == ["dbtables"]:
                    cfg.apply_extra()
                    for t in cat["tables"]:
                        t["layers"] = [{"name": n, "label": l["label"], "geom": l.get("geom"), "added": bool(l.get("added"))}
                                       for n, l in cfg.layers.items()
                                       if l.get("src") == [t["schema"], t["table"]] or
                                       ("sql" not in l and (l.get("schema"), l.get("table")) == (t["schema"], t["table"]))]
                        t["used_by"] = [u for u in db_tables.used_by(t, cfg.layers, cfg.bulk)
                                        if u not in {x["label"] for x in t["layers"]}]
                    return self.send_json({**cat, "db": cfg.db.get("dbname"), "limits": {"preview": db_tables.PREVIEW_ROWS,
                                                                                        "copy": db_tables.IMPORT_ROWS}})
        except db_tables.TableError as exc:
            raise ApiError(HTTPStatus.BAD_REQUEST, str(exc))
        except psycopg.Error as exc:
            raise ApiError(HTTPStatus.BAD_REQUEST, "The database did not answer this: " + str(exc).strip().splitlines()[0])
        raise ApiError(HTTPStatus.NOT_FOUND, "unknown request")

    # -- database login ------------------------------------------------------ #
    def handle_login(self, method: str):
        """GET: what the login box shows. POST {user, password, remember}: try that login,
        keep it for this run, save it (encrypted) when asked. POST {forget: true}: sign out
        and delete the saved login. The password is never sent back to the browser."""
        cfg = self.cfg
        if psycopg is None:
            return self.send_json({"enabled": False, "reason": "the database driver (psycopg) is not installed: run Install Naucrate GIS.cmd again"})
        saved = credentials.load()
        saved_here = bool(cfg.db_enabled and saved and all(saved.get(k) == v for k, v in cfg.server_key().items()))
        if method == "GET":
            # "configured" is false until a database name is set: the box then asks for the server, port and database too
            return self.send_json({"enabled": True, "configured": cfg.db_enabled, **cfg.server_key(),
                                   "sslmode": cfg.db.get("sslmode") or "",
                                   "from_box": cfg.conn_file.exists(),
                                   "user": cfg.session.get("user") or cfg.db.get("user") or "",
                                   "saved": saved_here, "can_save": credentials.backend()})
        # a web page elsewhere must not be able to post a login here: same origin + JSON only
        origin = self.headers.get("Origin")
        if (origin and urlparse(origin).netloc != self.headers.get("Host")) or \
                "application/json" not in (self.headers.get("Content-Type") or ""):
            raise ApiError(HTTPStatus.FORBIDDEN, "login only from the viewer itself")
        body = self.read_json_body()
        # Close project / closing the viewer's tab or window: disconnect. The login typed in
        # this run is dropped and every database request is refused until the viewer
        # connects again (opening a project). A login saved on this computer, or a password
        # from config.toml / the environment, is used again on connecting; a typed one has
        # to be typed again. Idle connections kept for reuse are closed here, so none stays open.
        # A closed tab and a page RELOAD look the same from here (both send disconnect as the
        # page goes away), so a typed login is kept aside for 20 s: a reload connects again
        # within that time without asking; a closed tab does not, and the login is dropped.
        # Close project ("hard") drops it at once.
        if body.get("disconnect"):
            # only the page that connected last can disconnect: a tab closed after another one
            # was opened (or the old page of a reload, whose message can arrive late) is ignored
            if body.get("page") and cfg.session.get("page") and body["page"] != cfg.session["page"]:
                return self.send_json({"ok": True, "ignored": True})
            keep = {k: cfg.session[k] for k in ("user", "password") if cfg.session.get(k)}
            cfg.session.clear()
            cfg.session["off"] = True
            if Handler.db:
                Handler.db.close_idle()                  # disconnected means no open connection is left behind
            if keep and not body.get("hard"):
                cfg.session["parked"] = (time.monotonic(), keep)
            return self.send_json({"ok": True, "connected": False})
        if body.get("connect"):
            cfg.session.pop("off", None)
            parked = cfg.session.pop("parked", None)
            if body.get("page"):
                cfg.session["page"] = str(body["page"])[:64]
            if parked and time.monotonic() - parked[0] < 20 and not cfg.session.get("password"):
                cfg.session.update(parked[1])
            if not cfg.session.get("password") and saved_here:
                cfg.session.update(user=saved.get("user"), password=saved.get("password"))
            return self.send_json({"ok": True})
        if body.get("forget"):
            credentials.forget()
            cfg.session.clear()
            if Handler.db:
                Handler.db.close_idle()
            return self.send_json({"ok": True, "saved": False})
        if body.get("use_config"):                       # forget what was typed in the box: config.toml rules again
            try:
                cfg.conn_file.unlink()
            except OSError:
                pass
            cfg.db.clear(); cfg.db.update(cfg._db_toml); cfg.session.clear()
            if Handler.db:
                Handler.db.close_idle()
            Handler.db = Database(cfg) if cfg.db_enabled else None
            return self.send_json({"ok": True, "configured": cfg.db_enabled})
        user = str(body.get("user") or "").strip()
        password = str(body.get("password") or "")
        new_conn = cfg.read_connection(body) if any(k in body for k in ("host", "dbname")) else None
        if new_conn and (new_conn["host"], new_conn["port"], new_conn["dbname"], new_conn["sslmode"]) == \
                (cfg.db.get("host") or "localhost", int(cfg.db.get("port") or 5432), cfg.db.get("dbname"), cfg.db.get("sslmode") or ""):
            new_conn = None                              # the same server as before: nothing to change or keep
        if not user or not password:
            raise ApiError(HTTPStatus.BAD_REQUEST, "enter the user name and password")
        before, before_db = dict(cfg.session), dict(cfg.db)
        if new_conn:
            cfg.apply_connection(new_conn)
            saved_here = bool(saved and all(saved.get(k) == v for k, v in cfg.server_key().items()))
        if not cfg.db_enabled:
            cfg.db.clear(); cfg.db.update(before_db)
            raise ApiError(HTTPStatus.BAD_REQUEST, "enter the server address and the name of the database")
        cfg.session.update(user=user, password=password)
        try:
            if Handler.db is None or new_conn:
                Handler.db = Database(cfg)              # a new server: new column cache
            health = Handler.db.health()
        except Exception as exc:
            cfg.session.clear(); cfg.session.update(before)
            cfg.db.clear(); cfg.db.update(before_db)
            Handler.db = Database(cfg) if cfg.db_enabled else None
            msg = str(exc).strip().splitlines()[-1] if str(exc).strip() else repr(exc)
            return self.send_json({"ok": False, "reason": msg})
        if new_conn:
            cfg.save_connection(user)
        saved_now = False
        if body.get("remember"):
            if not credentials.backend():
                return self.send_json({"ok": True, **health, "saved": False,
                                       "note": "Connected, but this computer has no safe place to save the login."})
            credentials.save({**cfg.server_key(), "user": user, "password": password})
            saved_now = True
        return self.send_json({"ok": True, **health, "saved": saved_now or saved_here})

    def do_POST(self):
        if self.path.startswith("/api/"):
            return self.handle_api("POST")
        self.send_error(HTTPStatus.METHOD_NOT_ALLOWED)

    def read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if length > 1_000_000:
            raise ApiError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "request too large")
        if getattr(self, "_body", None) is None:
            self._body = json.loads(self.rfile.read(length) or b"{}")
        return self._body

    # -- offline copy ------------------------------------------------------------------------ #
    def snap_wanted(self) -> bool:
        return self.cfg.db_enabled and self.cfg.snapshot.exists

    def is_offline(self) -> bool:
        """True when the database answers should come from the offline copy: 'Work offline' is on, or the server cannot be reached."""
        if not self.snap_wanted():
            return False
        return bool(self.cfg.session.get("offline")) or self.db.reach() == "offline"

    def send_stored(self, hit):
        body, ts = hit
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Naucrate-Offline", str(int(ts)))
        self.end_headers()
        self.wfile.write(body)

    def handle_snapshot(self, method: str):
        """GET: what the offline copy holds. POST {action}: make | offline (on) | delete."""
        snap = self.cfg.snapshot
        if method == "GET":
            return self.send_json({**snap.info(), "working_offline": bool(self.cfg.session.get("offline")),
                                   "reachable": (self.db.reach(True) if self.cfg.db_enabled else "none")})
        body = self.read_json_body()
        act = body.get("action")
        if act == "offline":
            if body.get("on") and not snap.exists:
                raise ApiError(HTTPStatus.BAD_REQUEST, "there is no offline copy yet: make one while connected")
            self.cfg.session["offline"] = bool(body.get("on"))
            return self.send_json({"working_offline": bool(self.cfg.session.get("offline"))})
        if act == "delete":
            snap.clear()
            self.cfg.session.pop("offline", None)
            return self.send_json({"deleted": True})
        if act == "make":
            return self.send_json(self.make_snapshot(body.get("srid")))
        raise ApiError(HTTPStatus.BAD_REQUEST, "unknown action")

    def make_snapshot(self, srid) -> dict:
        """Ask this same server for the main answers of every layer (so they are stored exactly as the browser would get them)."""
        import http.client
        if not self.cfg.db_enabled:
            raise ApiError(HTTPStatus.BAD_REQUEST, "no database is connected")
        if self.cfg.session.get("offline") or self.db.reach(True) != "online":
            raise ApiError(HTTPStatus.SERVICE_UNAVAILABLE, "the database cannot be reached: an offline copy can only be made while connected")
        t0, snap = time.time(), self.cfg.snapshot
        port = self.server.server_address[1]
        host = f"127.0.0.1:{port}"
        errors, done = [], 0
        # "none": the project has no coordinate system, so the shapes are kept as they are stored (srid 0 = no transform)
        srid = 0 if srid == "none" else (int(srid) if srid else (self.cfg.auto or {}).get("srid") or int(self.cfg.profile.get("default_crs") or 0) or 32635)

        def ask(method, path, payload=None):
            nonlocal done
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=600)
            try:
                hdr = {"Host": host, "X-Snapshot-Core": "1"}
                data = None
                if payload is not None:
                    data = json.dumps(payload).encode("utf-8"); hdr["Content-Type"] = "application/json"
                conn.request(method, "/api/" + path, body=data, headers=hdr)
                r = conn.getresponse(); out = r.read()
                if r.status != 200:
                    errors.append(f"{path}: {json.loads(out or b'{}').get('error', r.status)}"); return None
                done += 1
                return json.loads(out)
            except Exception as exc:
                errors.append(f"{path}: {exc}"); return None
            finally:
                conn.close()

        snap.put("__init__", b"{}", core=True)               # the file exists from here on, so everything answered is kept
        health = ask("GET", "health")
        layers = ask("GET", "layers") or []
        ask("GET", "defaults"); ask("GET", "bulk"); ask("GET", "asu_links")
        trenches = ask("GET", "trenches") or []
        for l in layers:
            if not l.get("error"):
                ask("POST", "features/" + quote(l["name"], safe=""), {"conditions": [], "srid": srid})
        for t in [x if isinstance(x, str) else (x.get("trench") or x.get("name")) for x in trenches][:300]:
            if t:
                ask("GET", "matrix/" + quote(str(t), safe=""))
        snap.set_meta("taken", time.time())
        snap.set_meta("db", (health or {}).get("db"))
        snap.set_meta("srids", sorted(set((snap.meta("srids", []) or []) + [srid])))
        return {**snap.info(), "answers": done, "errors": errors[:20], "seconds": round(time.time() - t0, 1)}

    def handle_api(self, method: str):
        url = urlparse(self.path)
        parts = [unquote(p) for p in url.path.split("/")[2:] if p]
        qs = {k: v[0] for k, v in parse_qs(url.query).items()}
        self._snap_key = None
        self._body = None
        try:
            self.check_caller(method)
            if parts == ["profile"]:
                return self.send_json({**self.cfg.profile, "version": updater.local_version(ROOT)})
            if parts == ["login"]:
                return self.handle_login(method)
            if parts == ["update"]:
                return self.handle_update(method)
            if parts and parts[0] == "kit":
                return self.handle_kit(method, parts)

            # project closed (disconnected): every database request is refused; only the login,
            # the health check and the file-side object lists still answer
            if self.cfg.session.get("off") and parts and parts[0] not in ("login", "health", "objects"):
                raise ApiError(HTTPStatus.SERVICE_UNAVAILABLE, "disconnected from the database (project closed): open a project to connect again")
            if parts == ["snapshot"]:
                return self.handle_snapshot(method)
            # Offline copy: answer from it when the server cannot be reached (or "Work offline" is on); otherwise remember the answer
            if parts and parts[0] in offline_copy.ROUTES and self.snap_wanted():
                body = {}
                if parts[0] == "features":
                    if method == "POST":
                        b = self.read_json_body(); conds, sr = b.get("conditions", []), b.get("srid")
                    else:
                        conds, sr = json.loads(qs.get("conditions", "[]")), qs.get("srid")
                    body, qs_k = {"conditions": conds, "srid": int(sr) if sr else None}, {}
                else:
                    if method == "POST":
                        body = self.read_json_body()
                    qs_k = qs
                if self.is_offline():
                    hit = self.cfg.snapshot.lookup(parts, qs_k, body)
                    if hit is not None:
                        return self.send_stored(hit)
                    raise ApiError(HTTPStatus.SERVICE_UNAVAILABLE, "offline: this was not kept in the offline copy (make a new copy while connected, or look at it once while connected)")
                self._snap_key = offline_copy.request_key(parts, qs_k, body)
            if parts == ["health"] and self.snap_wanted() and self.is_offline():
                h = self.cfg.snapshot.get("health")
                base = json.loads(h[0]) if h else {"db": self.cfg.snapshot.meta("db") or "offline copy", "layers": 0}
                return self.send_json({**base, "connected": True, "offline": True, "taken": self.cfg.snapshot.meta("taken")})
            if parts == ["health"]:
                if self.cfg.session.get("off"):
                    return self.send_json({"connected": False, "disconnected": True, "login": False,
                                           "reason": "disconnected (project closed)"})
                if not self.cfg.db_enabled:
                    reason = ("the database driver (psycopg) is not installed" if psycopg is None
                              else "no database connected yet: Database -> Database connection... to connect your own")
                    return self.send_json({"connected": False, "reason": reason, "unconfigured": True})
                try:
                    h = self.db.health()
                    if self.snap_wanted():
                        self.cfg.snapshot.put("health", json.dumps(h, default=json_default).encode("utf-8"), core=True)
                    # how many connections were opened and how many requests took one that was still open (not kept in the offline copy)
                    return self.send_json({**h, "connections": {"opened": self.db.opened, "reused": self.db.reused}})
                except Exception as exc:  # report, don't crash the viewer
                    # no password yet, or a wrong one: the browser shows its login box
                    msg = str(exc).strip().splitlines()[-1] if str(exc).strip() else repr(exc)
                    auth = not (self.cfg.session.get("password") or self.cfg.configured_password()) or \
                        re.search(r"password|authentication|no password", msg, re.I) is not None
                    return self.send_json({"connected": False, "reason": msg, "login": auth})

            if parts == ["describe"]:
                return self.handle_describe(method)

            if parts == ["micromorph"]:
                if self.db is None:      # this request is answered before the general check below: without it, no database gave a 500
                    raise ApiError(HTTPStatus.SERVICE_UNAVAILABLE, "database not configured")
                return self.send_json(self.db.micromorph(0 if qs.get("srid") == "none" else int(qs.get("srid") or 32635)))

            if parts == ["objects"]:
                return self.send_json(self.list_objects())

            if parts == ["objects", "notes"]:
                # annotations of the object models (a local file next to them, not the database)
                base = self.cfg.objects_dir
                if method == "POST":
                    body = self.read_json_body()
                    rel = str(body.get("path") or "")
                    if not base or not rel or not (base / rel).resolve().is_relative_to(base) or not (base / rel).is_file():
                        raise ApiError(HTTPStatus.BAD_REQUEST, "unknown object file")
                    notes = read_object_notes(self.cfg)
                    items = [{"p": [float(v) for v in n["p"][:3]], "text": str(n.get("text", ""))[:2000],
                              "at": str(n.get("at", ""))} for n in (body.get("notes") or []) if n.get("p")]
                    if items:
                        notes[rel] = items
                    else:
                        notes.pop(rel, None)
                    object_notes_file(self.cfg).write_text(json.dumps(notes, indent=2, sort_keys=True), encoding="utf-8")
                    return self.send_json({"ok": True})
                return self.send_json(read_object_notes(self.cfg) if base else {})

            if parts == ["objects", "link"] and method == "POST":
                # link an object model to its find by hand (a local file, not the database)
                body = self.read_json_body()
                base = self.cfg.objects_dir
                rel = str(body.get("path") or "")
                if not base or not rel or not (base / rel).resolve().is_relative_to(base) or not (base / rel).is_file():
                    raise ApiError(HTTPStatus.BAD_REQUEST, "unknown object file")
                links = read_object_links(self.cfg)
                if body.get("identifier"):
                    links[rel] = str(body["identifier"])
                else:
                    links.pop(rel, None)
                object_links_file(self.cfg).write_text(json.dumps(links, indent=2, sort_keys=True), encoding="utf-8")
                return self.send_json({"ok": True, "links": links})

            if not self.cfg.db_enabled:
                raise ApiError(HTTPStatus.SERVICE_UNAVAILABLE, "database not configured")
            self.db.sync_auto()                      # config.toml without [layers]: the layers are read from the database

            if parts == ["trenches"]:
                return self.send_json(self.db.trenches())

            if len(parts) == 2 and parts[0] == "search":
                # /api/search/<layer>?field=identifier&q=SF 13
                return self.send_json(self.db.search(parts[1], qs.get("field", "identifier"), qs.get("q", "")))

            if parts == ["defaults"]:
                return self.send_json(self.cfg.defaults)

            if parts and parts[0] == "dbtables":
                return self.handle_dbtables(method, parts, qs)

            if parts == ["layers"]:
                self.cfg.apply_extra()               # layers added from the list of database tables (this database's only)
                self.db.warm_columns()               # one connection for all layers instead of one each
                out = []
                for name in self.cfg.layers:
                    entry = self.cfg.public_layer(name)
                    try:
                        entry["fields"] = self.db.attribute_columns(name)
                    except Exception as exc:
                        entry["error"] = str(exc).strip()
                    out.append(entry)
                return self.send_json(out)

            if len(parts) == 2 and parts[0] == "features":
                if method == "POST":
                    body = self.read_json_body()
                    conditions, srid = body.get("conditions", []), body.get("srid")
                else:
                    conditions = json.loads(qs.get("conditions", "[]"))
                    srid = qs.get("srid")
                return self.send_json(self.db.features(parts[1], conditions,
                                                       int(srid) if srid else None))

            if len(parts) == 3 and parts[0] == "record":
                rec = self.db.record(parts[1], parts[2], qs.get("field"))
                if rec is None:
                    raise ApiError(HTTPStatus.NOT_FOUND, "no matching record")
                return self.send_json(rec)

            if len(parts) == 4 and parts[0] == "related":
                return self.send_json(self.db.related(parts[1], parts[2], parts[3], qs))

            if len(parts) == 2 and parts[0] == "matrix":
                return self.send_json(self.db.matrix(parts[1]))

            if parts == ["bulk"]:
                return self.send_json(self.db.bulk_sources())

            if parts == ["asu_links"]:
                return self.send_json(self.db.asu_links())

            if len(parts) == 2 and parts[0] == "bulk":
                body = self.read_json_body() if method == "POST" else {}
                return self.send_json(self.db.bulk(parts[1], body.get("measure", "count"),
                                                   body.get("category"), body.get("conditions")))

            if len(parts) == 3 and parts[0] == "bulk" and parts[2] == "diag":
                return self.send_json(self.db.bulk_diag(parts[1]))

            if len(parts) == 4 and parts[0] == "bulk" and parts[2] == "values":
                return self.send_json(self.db.bulk_values(parts[1], parts[3]))

            if len(parts) == 3 and parts[0] == "values":
                return self.send_json(self.db.values(parts[1], parts[2]))

            raise ApiError(HTTPStatus.NOT_FOUND, "unknown endpoint")
        except ApiError as exc:
            self.send_json({"error": str(exc)}, exc.status)
        except Exception as exc:
            traceback.print_exc()
            self.send_json({"error": f"{type(exc).__name__}: {str(exc).strip()}"},
                           HTTPStatus.INTERNAL_SERVER_ERROR)


# --------------------------------------------------------------------------- #
# Command-line helpers (all read-only)
# --------------------------------------------------------------------------- #
def short(v, n=40) -> str:
    s = "" if v is None else str(v).replace("\n", " ")
    return s if len(s) <= n else s[: n - 1] + "…"


def list_tables(cfg: Config):
    """Print every table with its geometry column and primary key, formatted as
    [layers.*] blocks for config.toml. Only queries the catalogue."""
    with psycopg.connect(**cfg.conninfo(), row_factory=dict_row) as conn:
        tables = conn.execute("""
            SELECT t.table_schema AS schema, t.table_name AS name, t.table_type AS kind
              FROM information_schema.tables t
             WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema', 'topology', 'tiger')
               AND t.table_name NOT IN ('spatial_ref_sys', 'geometry_columns', 'geography_columns')
             ORDER BY 1, 2""").fetchall()
        geoms = {(r["f_table_schema"], r["f_table_name"]): r for r in conn.execute(
            "SELECT f_table_schema, f_table_name, f_geometry_column, type, srid, coord_dimension "
            "FROM geometry_columns").fetchall()}
        pks = {(r["s"], r["t"]): r["c"] for r in conn.execute("""
            SELECT kcu.table_schema s, kcu.table_name t, min(kcu.column_name) c
              FROM information_schema.table_constraints tc
              JOIN information_schema.key_column_usage kcu
                ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
             WHERE tc.constraint_type = 'PRIMARY KEY' GROUP BY 1, 2""").fetchall()}
        counts = {}
        for t in tables:  # planner estimate: instant even on huge tables
            r = conn.execute("SELECT reltuples::bigint AS n FROM pg_class c JOIN pg_namespace n "
                             "ON n.oid = c.relnamespace WHERE n.nspname = %s AND c.relname = %s",
                             (t["schema"], t["name"])).fetchone()
            counts[(t["schema"], t["name"])] = r["n"] if r else None
    print(f"# {len(tables)} tables/views in {cfg.db.get('dbname')}. Paste the ones you want into config.toml.\n")
    for t in tables:
        key = (t["schema"], t["name"])
        g = geoms.get(key)
        ident = pks.get(key)
        info = (f"{g['type']} {g['coord_dimension']}D, EPSG:{g['srid']}" if g else "no geometry")
        n = counts.get(key)
        print(f"# {t['schema']}.{t['name']}  ({t['kind'].lower()}, {info}"
              f"{f', ~{n} rows' if n is not None and n >= 0 else ''})")
        print(f"[layers.{t['name']}]")
        print(f'label = "{t["name"].replace("_", " ").capitalize()}"')
        print(f'schema = "{t["schema"]}"\ntable = "{t["name"]}"')
        print(f'id = "{ident}"' if ident else 'id = ""     # no primary key found: set the id column by hand')
        if g:
            print(f'geom = "{g["f_geometry_column"]}"')
        print()


def describe(cfg: Config, names: list[str]):
    """Columns, types and a few example values of schema.table names."""
    with psycopg.connect(**cfg.conninfo(), row_factory=dict_row) as conn:
        for full in names:
            schema, _, table = full.rpartition(".")
            schema = schema or "public"
            cols = conn.execute(
                "SELECT column_name, data_type, udt_name FROM information_schema.columns "
                "WHERE table_schema = %s AND table_name = %s ORDER BY ordinal_position",
                (schema, table)).fetchall()
            if not cols:
                print(f"\n{schema}.{table}: not found")
                continue
            print(f"\n{schema}.{table}")
            for c in cols:
                typ = c["udt_name"] if c["data_type"] == "USER-DEFINED" else c["data_type"]
                ex = ""
                if typ not in NON_ATTRIBUTE_TYPES:
                    rows = conn.execute(sql.SQL(
                        "SELECT DISTINCT {c}::text AS v FROM {t} WHERE {c} IS NOT NULL LIMIT 3"
                    ).format(c=sql.Identifier(c["column_name"]),
                             t=sql.Identifier(schema, table))).fetchall()
                    ex = ", ".join(short(r["v"]) for r in rows)
                print(f"  {c['column_name']:<28} {typ:<26} {ex}")


def explain_micromorph(cfg: Config):
    """What the micromorphology tab will read: the table found, its columns, the first rows and
    how each is tied to a context. Read-only."""
    db = Database(cfg)
    res = db.micromorph()
    print(f"table: {res['table']}   (candidates: {', '.join(res['candidates']) or 'none'})")
    if res["note"]:
        print("note:", res["note"])
    print(f"{len(res['samples'])} samples")
    for s in res["samples"][:5]:
        c = s["context"]
        print(f"- {s['name']}  context: {(c['model_key'] if c else 'none found')}  at: {s['at']}")
        for k, v in list(s["fields"].items())[:12]:
            print(f"    {k}: {v}")
    if res["samples"] and not any(s["context"] for s in res["samples"]):
        print("No sample could be tied to a context: send me these columns and I will adjust the link.")


def run_query(cfg: Config, text: str):
    """Run one read-only query and print up to 20 rows (for checking joins)."""
    with psycopg.connect(**cfg.conninfo(), row_factory=dict_row) as conn:
        rows = conn.execute(sql.SQL("SELECT * FROM ({}) AS q LIMIT 20").format(sql.SQL(text))).fetchall()
    if not rows:
        print("(no rows)")
        return
    for i, r in enumerate(rows, 1):
        print(f"--- row {i}")
        for k, v in r.items():
            print(f"  {k:<28} {short(v, 90)}")


_FILTERS = {"nobraces": lambda v: v.replace("{", "").replace("}", ""),
            "underscores": lambda v: re.sub(r"\s+", "_", v.strip()),
            "nospaces": lambda v: re.sub(r"\s+", "", v),
            "upper": str.upper, "lower": str.lower, "trim": str.strip}


def render_template(template: str, row: dict, url: bool = False):
    """Python copy of popup.js renderTemplate: {field|filter}, URL-encoded unless |raw."""
    from urllib.parse import quote
    missing = False

    def sub(m):
        nonlocal missing
        v = row.get(m.group(1).strip())
        if v is None or str(v).strip() == "":
            missing = True
            return ""
        v, raw = str(v), False
        for f in [x for x in m.group(2).split("|") if x]:
            if f == "raw":
                raw = True
            elif f in _FILTERS:
                v = _FILTERS[f](v)
        return quote(v, safe="") if url and not raw else v
    out = re.sub(r"\{([^{}|]+)((?:\|[a-z]+)*)\}", sub, template, flags=re.I)
    return None if missing else out


def test_photos(cfg: Config, per_lookup: int = 3):
    """For every related lookup that shows images: find records that have photos, build
    their image addresses exactly as the pop-up does, and ask the image server for each.
    Shows whether missing pictures are missing on the server or the address is wrong."""
    import urllib.request
    import urllib.error
    db = Database(cfg)
    for lname, layer in cfg.layers.items():
        for rname, rel in (layer.get("related") or {}).items():
            if not rel.get("image"):
                continue
            print(f"\n[{lname}.related.{rname}] {rel.get('label', rname)}")
            print(f"  image template: {rel['image']}")
            # records of the layer, until some have photos
            with db.connect() as conn:
                values = [r["v"] for r in conn.execute(sql.SQL("SELECT {by}::text AS v FROM {src} WHERE {by} IS NOT NULL LIMIT 400")
                          .format(by=sql.Identifier(rel["by"]), src=db.source(layer))).fetchall()]
            rows = []
            for v in values:
                try:
                    rows = db.related(lname, rname, v, {})
                except Exception as exc:
                    print(f"  !! lookup failed: {str(exc).strip().splitlines()[0]}")
                    break
                if rows:
                    break
            if not rows:
                print(f"  no record among the first {len(values)} has photos")
                continue
            ok = 0
            for row in rows[:per_lookup]:
                src = render_template(rel["image"], row, url=True)
                cols = ", ".join(f"{k}={str(v)[:60]}" for k, v in row.items() if k in ("identifier", "filename", "title"))
                if not src:
                    print(f"  !! no address: a value used in the template is empty ({cols})")
                    continue
                try:
                    req = urllib.request.Request(src, method="GET", headers={"User-Agent": "web3dgis-check"})
                    with urllib.request.urlopen(req, timeout=15) as r:
                        status = f"{r.status} OK ({r.headers.get('Content-Type', '?')})"
                        ok += 1
                except urllib.error.HTTPError as exc:
                    status = f"!! HTTP {exc.code} {exc.reason}"
                except Exception as exc:
                    status = f"!! {type(exc).__name__}: {exc}"
                print(f"  {status}\n     {src}\n     ({cols})")
                if status.startswith("!!"):
                    for alt_t in rel.get("fallback_images", []):
                        alt = render_template(alt_t, row, url=True)
                        if not alt:
                            continue
                        try:
                            with urllib.request.urlopen(urllib.request.Request(alt, headers={"User-Agent": "web3dgis-check"}), timeout=15) as r:
                                print(f"     fallback {r.status} OK: {alt}")
                                ok += 1
                                break
                        except urllib.error.HTTPError as exc:
                            print(f"     fallback HTTP {exc.code}: {alt}")
                        except Exception as exc:
                            print(f"     fallback {type(exc).__name__}: {alt}")
            print(f"  {ok} of {min(per_lookup, len(rows))} images found")


def check(cfg: Config):
    """Test every configured layer and related lookup against the database: columns,
    row count, a sample row, and each related lookup run for that sample row."""
    db = Database(cfg)
    ok = True
    for name, layer in cfg.layers.items():
        print(f"\n[{name}] {layer['label']}")
        try:
            cols = db.columns(name)
            print(f"  columns: {', '.join(cols)}")
            for need in [layer["id"], layer.get("geom")] + [r["by"] for r in (layer.get("related") or {}).values()]:
                if need and need not in cols:
                    print(f"  !! column '{need}' is configured but not in the layer")
                    ok = False
            with db.connect() as conn:
                n = conn.execute(sql.SQL("SELECT count(*) AS n FROM {}").format(db.source(layer))).fetchone()["n"]
                print(f"  rows: {n}")
                sample = conn.execute(sql.SQL("SELECT * FROM {} LIMIT 1").format(db.source(layer))).fetchone()
                if layer.get("geom") and n:
                    gt = conn.execute(sql.SQL("SELECT ST_GeometryType({g}) AS t, ST_SRID({g}) AS s, "
                                              "count(*) AS n FROM {src} GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 3")
                                      .format(g=sql.Identifier(layer["geom"]), src=db.source(layer))).fetchall()
                    print("  geometry: " + "; ".join(f"{r['t']} EPSG:{r['s']} x{r['n']}" for r in gt))
                    # Extent shows whether coordinates are UTM metres (E ~375 000, N ~4 083 000)
                    # or a local grid, which matters for tables declared with SRID 0.
                    ex = conn.execute(sql.SQL("SELECT ST_XMin(e) x0, ST_YMin(e) y0, ST_XMax(e) x1, ST_YMax(e) y1, "
                                              "ST_ZMin(e) z0, ST_ZMax(e) z1 FROM (SELECT ST_3DExtent({g}) e FROM {src}) q")
                                      .format(g=sql.Identifier(layer["geom"]), src=db.source(layer))).fetchone()
                    if ex and ex["x0"] is not None:
                        print(f"  extent: E {ex['x0']:.1f}..{ex['x1']:.1f}  N {ex['y0']:.1f}..{ex['y1']:.1f}  "
                              f"Z {ex['z0']:.2f}..{ex['z1']:.2f}")
            if sample:
                print("  sample: " + ", ".join(f"{k}={short(v, 24)}" for k, v in sample.items()
                                                if cols.get(k) not in NON_ATTRIBUTE_TYPES))
            join_field = cfg.defaults.get("join_field")
            if name == cfg.defaults.get("join_layer") and join_field in cols:
                # Models are linked through this column, so every value must be unique,
                # otherwise a model could show another trench's context.
                with db.connect() as conn:
                    dup = conn.execute(sql.SQL(
                        "SELECT {f}::text AS v, count(*) AS n FROM {src} WHERE {f} IS NOT NULL GROUP BY 1 HAVING count(*) > 1 "
                        "ORDER BY 2 DESC LIMIT 8").format(f=sql.Identifier(join_field), src=db.source(layer))).fetchall()
                    nokey = conn.execute(sql.SQL("SELECT count(*) AS n FROM {src} WHERE {f} IS NULL").format(
                        f=sql.Identifier(join_field), src=db.source(layer))).fetchone()["n"]
                if nokey:
                    print(f"  note: {nokey} records have no {join_field} (no trench code or no context number); "
                          "no model can link to them")
                if dup:
                    ok = False
                    print(f"  !! {join_field} is not unique: " + ", ".join(f"{d['v']} x{d['n']}" for d in dup)
                          + " - models with these keys may show the wrong record")
                else:
                    print(f"  model link column '{join_field}': unique")
            # check_counts: how rows split over a column, e.g. how each find was linked to
            # its context (asu / context / location / none)
            for col in layer.get("check_counts", []):
                if col not in cols:
                    continue
                with db.connect() as conn:
                    rows = conn.execute(sql.SQL("SELECT coalesce({c}::text, '(none)') AS v, count(*) AS n FROM {src} "
                                                "GROUP BY 1 ORDER BY 2 DESC LIMIT 8")
                                        .format(c=sql.Identifier(col), src=db.source(layer))).fetchall()
                print(f"  {col}: " + ", ".join(f"{r['v']} x{r['n']}" for r in rows))
            # check_size: geometries larger than this many metres are probably digitising
            # errors (a vertex snapped kilometres away); list them so they can be fixed.
            if layer.get("check_size") and layer.get("geom"):
                label = layer.get("check_label", layer["id"])
                with db.connect() as conn:
                    rows = conn.execute(sql.SQL(
                        "SELECT {lab}::text AS v, round(sqrt(power(ST_XMax({g}) - ST_XMin({g}), 2) + "
                        "power(ST_YMax({g}) - ST_YMin({g}), 2))::numeric, 1) AS d FROM {src} "
                        "WHERE {g} IS NOT NULL AND sqrt(power(ST_XMax({g}) - ST_XMin({g}), 2) + "
                        "power(ST_YMax({g}) - ST_YMin({g}), 2)) > {lim} ORDER BY 2 DESC")
                        .format(lab=sql.Identifier(label), g=sql.Identifier(layer["geom"]),
                                src=db.source(layer), lim=sql.Literal(float(layer["check_size"])))).fetchall()
                if rows:
                    ok = False
                    print(f"  !! {len(rows)} geometr{'y is' if len(rows) == 1 else 'ies are'} larger than "
                          f"{layer['check_size']} m (vertex errors?): "
                          + ", ".join(f"{r['v']} ({r['d']} m)" for r in rows[:15]) + (" ..." if len(rows) > 15 else ""))
                else:
                    print(f"  sizes: none larger than {layer['check_size']} m")
            for rname, rel in (layer.get("related") or {}).items():
                value = sample.get(rel["by"]) if sample else None
                rows = db.related(name, rname, str(value)) if value is not None else []
                print(f"  related.{rname}: {len(rows)} row(s) for {rel['by']}={short(value, 40)}"
                      + (f"; first: {', '.join(f'{k}={short(v, 30)}' for k, v in rows[0].items())}" if rows else ""))
        except Exception as exc:
            ok = False
            print(f"  !! {type(exc).__name__}: {str(exc).strip().splitlines()[0]}")
    for src in db.bulk_sources():
        print(f"\n[bulk.{src['name']}] {src['label']}")
        if src.get("error"):
            ok = False
            print(f"  !! {src['error']}")
            continue
        print(f"  columns: {', '.join(src['fields'])}")
        print(f"  numeric (can be summed): {', '.join(src['numeric']) or '(none)'}")
        try:
            rows = db.bulk(src["name"])
            n = sum(r["value"] for r in rows)
            with db.connect() as conn:
                total = conn.execute(sql.SQL("SELECT count(*) AS n FROM ({}) b").format(
                    sql.SQL(cfg.bulk[src['name']]["sql"]))).fetchone()["n"]
            print(f"  rows: {total}; linked to {a_unit(cfg)} or context: {int(n)} ({len(rows)} different links)")
            if total and not rows:
                ok = False
                print("  !! no row has a link: the SQL's link column needs fixing (see --describe)")
        except Exception as exc:
            ok = False
            print(f"  !! {type(exc).__name__}: {str(exc).strip().splitlines()[0]}")
    if cfg.trench_list:
        print("\n[trench_list]")
        try:
            rows = db.trenches()
            groups: dict = {}
            for r in rows:
                key = " › ".join(str(x) for x in (r.get("project"), r.get("area")) if x) or "(no project / area)"
                groups.setdefault(key, []).append(str(r["code"]))
            print(f"  {len(rows)} trenches")
            for key, codes in groups.items():
                print(f"  {key}: {', '.join(codes[:40])}{' …' if len(codes) > 40 else ''}")
        except Exception as exc:
            ok = False
            print(f"  !! {type(exc).__name__}: {str(exc).strip().splitlines()[0]}")
    if cfg.objects_dir:
        print(f"\n[objects] {cfg.objects_dir}")
        res = list_objects(cfg, db)
        if res.get("note"):
            print(f"  {res['note']}")
        for o in res["objects"]:
            if o.get("find"):
                print(f"  {o['name']}.obj -> find {o['find'].get('identifier')}")
            else:
                print(f"  !! {o['name']}.obj: " + (o.get("error") or (f"no find {o.get('trench')}{o.get('number')} in the database"
                                                                       if o.get("trench") else "name not recognised (SF<trench><number>_<text>.obj)")))
    print("\nAll layers OK." if ok else "\nSome layers need attention (lines marked !!).")


def a_unit(cfg: Config) -> str:
    """ "a sub-unit" / "an ASU", in the words of this installation's [profile]."""
    unit = cfg.profile["terms"]["unit"]
    return f"{'an' if re.match(r'[aeiou]', unit, re.I) or re.fullmatch(r'[AEFHILMNORSX][A-Z]+', unit) else 'a'} {unit}"


def create_starter_tables(cfg: Config, srid: int | None) -> None:
    """The one command that writes to a database: runs tools/starter_schema.sql (CREATE ... IF NOT EXISTS only) with the
    login of config.toml / WEB3DGIS_DB_PASSWORD / the saved login. The viewer itself stays read-only."""
    if not cfg.db_enabled:
        raise SystemExit("Set [database] host and dbname in config.toml (or connect once in the program) first.")
    # --srid 0: a site grid in metres with no coordinate system (a project made with "No coordinate system"); PostGIS
    # keeps such shapes with SRID 0, and the program asks for them untransformed.
    if srid is None or not (srid == 0 or 1024 <= srid <= 998999):
        raise SystemExit("Say which grid the coordinates are in: --srid <EPSG code>, for example --srid 32635 (WGS 84 / UTM zone 35N), "
                         "or --srid 0 for a site grid in metres with no coordinate system.")
    if not cfg.configured_password():
        saved = credentials.load()
        if saved and all(saved.get(k) == v for k, v in cfg.server_key().items()):
            cfg.session.update(user=saved.get("user"), password=saved.get("password"))
    text = (ROOT / "tools" / "starter_schema.sql").read_text(encoding="utf-8").replace(":SRID", str(int(srid)))
    info = {k: v for k, v in cfg.conninfo().items() if k != "options"}      # this command, and only this one, may write
    try:
        with psycopg.connect(**info, autocommit=False) as conn:
            conn.execute("CREATE EXTENSION IF NOT EXISTS postgis")
            if srid and not conn.execute("SELECT 1 FROM spatial_ref_sys WHERE srid = %s", (srid,)).fetchone():
                raise SystemExit(f"EPSG:{srid} is not a grid PostGIS knows (spatial_ref_sys). Nothing was made.")
            conn.execute(text)
            n = conn.execute("SELECT count(*) FROM information_schema.tables WHERE table_schema = %s", (STARTER_SCHEMA,)).fetchone()[0]
    except psycopg.Error as exc:
        raise SystemExit(f"Could not make the starter tables: {str(exc).strip().splitlines()[0]}\n"
                         "The login needs the right to create a schema and tables (and the postgis extension, if it is not there yet).")
    print(f"Starter tables ready: schema {STARTER_SCHEMA}, {n} tables, EPSG:{srid}, in {cfg.db.get('dbname')} @ {cfg.db.get('host') or 'localhost'}.")
    print("Start Naucrate GIS: it recognises them by itself (no [layers] needed in config.toml).")


def import_table(cfg: Config, args) -> None:
    """--import-table FILE --into KIND [--trench A] [--sheet NAME] [--map "Col=field"] [--apply]: put a CSV / Excel table into the
    starter tables (see importer.py). Without --apply it only shows what would happen. Like --create-starter-tables this
    is the only other command that writes; the viewer itself stays read-only."""
    if not cfg.db_enabled:
        raise SystemExit("Set [database] host and dbname in config.toml (or connect once in the program) first.")
    if args.into not in importer.TARGETS:
        raise SystemExit(f"--into says which table: one of {', '.join(importer.TARGETS)}.")
    if not cfg.configured_password():
        saved = credentials.load()
        if saved and all(saved.get(k) == v for k, v in cfg.server_key().items()):
            cfg.session.update(user=saved.get("user"), password=saved.get("password"))
    overrides = {}
    for m in args.map or []:
        if "=" not in m:
            raise SystemExit(f'--map wants "<your column>=<our field>", not "{m}".')
        k, v = m.split("=", 1)
        overrides[k.strip()] = v.strip()
    try:
        headers, rows = importer.read_sheet(args.import_table, args.sheet)
        records, parse_problems, cols, unmatched = importer.parse_rows(args.into, headers, rows, overrides, args.trench)
    except importer.ImportProblem as exc:
        raise SystemExit(str(exc))
    info = {k: v for k, v in cfg.conninfo().items() if k != "options"}      # this command, and only this one besides --create-starter-tables, may write
    try:
        with psycopg.connect(**info, autocommit=False) as conn:
            if not conn.execute("SELECT 1 FROM information_schema.tables WHERE table_schema = %s AND table_name = 'context'", (STARTER_SCHEMA,)).fetchone():
                raise SystemExit("This database has no starter tables yet: make them first with   py server.py --create-starter-tables --srid <EPSG code>")
            row = conn.execute(f"SELECT value FROM {STARTER_SCHEMA}.settings WHERE key = 'srid'").fetchone()
            srid = int(row[0]) if row else None
            try:
                plan = importer.run(conn, args.into, records, args.apply, srid)
            except importer.ImportProblem as exc:
                raise SystemExit(str(exc))
            if args.apply:
                if parse_problems or plan["problems"]:
                    conn.rollback()
                    print(importer.report(args.into, args.import_table, cols, headers, unmatched, parse_problems, plan, False, blocked=True))
                    raise SystemExit("\nNothing was written, because some rows have a problem. Fix them in the sheet (or delete those rows) and run again: it is all or nothing.")
                conn.commit()
            else:
                conn.rollback()
    except psycopg.Error as exc:
        raise SystemExit(f"The import stopped, nothing was written: {str(exc).strip().splitlines()[0]}")
    print(importer.report(args.into, args.import_table, cols, headers, unmatched, parse_problems, plan, bool(args.apply)))


STARTED = time.time()


def relaunch(httpd, delay: float = 0.5) -> None:
    """Start the server again with the same arguments, so that updated .py files take effect without the user closing
    the window. The answer to the browser goes out first (delay); then the port is released and a new process takes
    over. --no-browser is added: the page that asked is still open and reloads itself, a second tab would be noise.
    On Windows a process cannot be replaced in place, so a new one is started and this one ends; elsewhere it is replaced."""
    args = [a for a in sys.argv if a != "--no-browser"] + ["--no-browser"]

    def go():
        time.sleep(delay)
        try:
            if Handler.db:
                Handler.db.close_idle()
        except Exception:
            pass
        httpd.shutdown()
        httpd.server_close()
        sys.stderr.write("[web3dgis] relaunching\n")
        sys.stderr.flush()
        if sys.platform == "win32":
            subprocess.Popen([sys.executable] + args, cwd=os.getcwd())
            os._exit(0)
        os.execv(sys.executable, [sys.executable] + args)

    threading.Thread(target=go, daemon=False).start()


def main():
    ap = argparse.ArgumentParser(description="Naucrate GIS local server")
    ap.add_argument("--config", default=str(ROOT / "config.toml"))
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--port", type=int)
    ap.add_argument("--list-tables", action="store_true", help="print tables as [layers.*] config")
    ap.add_argument("--describe", nargs="+", metavar="SCHEMA.TABLE",
                    help="print columns and example values of tables")
    ap.add_argument("--check", action="store_true", help="test every layer and related lookup")
    ap.add_argument("--query", metavar="SQL", help="run one read-only SELECT, print up to 20 rows")
    ap.add_argument("--test-photos", action="store_true", help="fetch a few photos of every photo lookup")
    ap.add_argument("--micromorph", action="store_true", help="show the micromorphology sample table found and its first rows")
    if keros_tools:
        keros_tools.add_arguments(ap)                # --metal, --structures, --outlines, --asu, --context-finds
    ap.add_argument("--create-starter-tables", action="store_true",
                    help="make the starter tables (schema naucrate) in the configured database; needs --srid and a role that may create tables")
    ap.add_argument("--srid", type=int, help="EPSG code of the site grid for --create-starter-tables, e.g. 32635 (0: a site grid with no coordinate system)")
    ap.add_argument("--import-table", metavar="FILE", help="import a .csv or .xlsx table into the starter tables (preview unless --apply); needs --into")
    ap.add_argument("--into", metavar="TABLE", help="for --import-table: trench, context, unit, find, bag, sample, photo or stratigraphy")
    ap.add_argument("--trench", metavar="CODE", help="for --import-table: the trench of every row that has no trench column")
    ap.add_argument("--sheet", metavar="NAME", help="for --import-table with an Excel file: the sheet to read (the first one by default)")
    ap.add_argument("--map", action="append", metavar='"COLUMN=FIELD"', help="for --import-table: read this column of the sheet as that field (repeat as needed)")
    ap.add_argument("--apply", action="store_true", help="for --import-table: really write (without it the import is only previewed)")
    args = ap.parse_args()

    cfg_path = Path(args.config)
    if not cfg_path.exists():
        # A copy fetched with Git (or unzipped without running the installer) has no config.toml yet. The example is a
        # complete, database-free configuration, so it is copied instead of stopping in a window that closes at once.
        example = ROOT / "config.example.toml"
        if cfg_path == ROOT / "config.toml" and example.exists():
            shutil.copyfile(example, cfg_path)
            print("config.toml was missing: made from config.example.toml (no database yet; connect yours in the program).")
        else:
            raise SystemExit(f"No config at {cfg_path}. Copy config.example.toml to config.toml "
                             "and fill in your database details.")
    if keros_tools:
        keros_tools.bind(database=Database, short_text=short, root=ROOT)
        keros_tools.migrate_config(cfg_path)
    cfg = Config(cfg_path)

    if args.create_starter_tables:
        return create_starter_tables(cfg, args.srid)
    if args.import_table:
        if not args.into:
            raise SystemExit("Say which table the sheet goes into: --into trench | context | unit | find | bag | sample | photo | stratigraphy")
        return import_table(cfg, args)

    if args.list_tables or args.describe or args.check or args.query or args.test_photos or args.micromorph or (keros_tools and keros_tools.wanted(args)):
        if not cfg.db_enabled:
            raise SystemExit("Set [database] dbname in config.toml (and install psycopg) first.")
        try:
            if not cfg.own_layers:
                Database(cfg).sync_auto()            # no [layers] in config.toml: use what the database itself offers
            if args.list_tables:
                return list_tables(cfg)
            if args.describe:
                return describe(cfg, args.describe)
            if args.check:
                return check(cfg)
            if args.test_photos:
                return test_photos(cfg)
            if args.micromorph:
                return explain_micromorph(cfg)
            if keros_tools and keros_tools.wanted(args):
                return keros_tools.dispatch(args, cfg)
            return run_query(cfg, args.query)
        except psycopg.OperationalError as exc:
            # One readable line instead of a traceback (wrong password, VPN down, ...)
            msg = str(exc).strip().splitlines()[-1]
            raise SystemExit(f"Database connection failed: {msg}\n"
                             "Check the password variable, VPN and [database] settings.")
        except psycopg.Error as exc:
            raise SystemExit(f"Query failed: {str(exc).strip()}")

    if args.port:
        cfg.port = args.port
    Handler.cfg = cfg
    Handler.db = Database(cfg) if cfg.db_enabled else None
    # no password in the environment / config: use the login saved on this computer, if any
    if cfg.db_enabled and not cfg.configured_password():
        saved = credentials.load()
        if saved and all(saved.get(k) == v for k, v in cfg.server_key().items()):
            cfg.session.update(user=saved.get("user"), password=saved.get("password"))
            print("database login: the one saved on this computer")

    url = f"http://{'127.0.0.1' if cfg.host in ('0.0.0.0', '') else cfg.host}:{cfg.port}/"
    import socket
    def running_already() -> bool:
        # tested by connecting, not by binding: on Windows a second server could bind the
        # same port (SO_REUSEADDR) and the two would share requests at random
        try:
            with socket.create_connection(("127.0.0.1" if cfg.host in ("0.0.0.0", "") else cfg.host, cfg.port), 0.5):
                return True
        except OSError:
            return False
    try:
        if running_already():
            raise OSError("port in use")
        ThreadingHTTPServer.allow_reuse_address = sys.platform != "win32"
        httpd = ThreadingHTTPServer((cfg.host, cfg.port), Handler)
    except OSError:
        # already running (launcher double-clicked twice): just open the viewer again
        print(f"Naucrate GIS is already running at {url}; opening it in the browser.")
        if not args.no_browser:
            webbrowser.open(url)
        return
    Handler.httpd = httpd
    print(f"Naucrate GIS running at {url}")
    print("database:", f"{cfg.db.get('dbname')} @ {cfg.db.get('host')}" if cfg.db_enabled
          else "not configured (local models only)")
    print("Press Ctrl+C to stop.")
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")


if __name__ == "__main__":
    main()
