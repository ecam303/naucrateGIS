# SPDX-License-Identifier: GPL-3.0-or-later
"""Offline copy ("snapshot") of what the viewer reads from the database.

Why this exists: in the field, on a train or behind a VPN that has dropped, the PostgreSQL server cannot be reached,
but the layers, contexts, finds and the Harris matrix are still wanted next to the 3D models.

How it works (and why it is built this way):
  * The server records the ANSWER to every read request it makes to the database (layers, features, records, related
    rows, matrix, bulk finds ...) in one SQLite file next to config.toml (snapshot.local.sqlite). Answers are stored
    exactly as the browser received them, so offline the browser cannot tell the difference.
  * "Make / update the offline copy" (Database panel) asks for the main answers of every layer in one go.
    Everything looked at later while online is added to the copy as it is read (records, related rows ...), so the
    copy grows to match how the project is really used.
  * Offline, the stored answer is returned. A filtered request of a layer (conditions) that was not stored as such is
    answered by filtering the stored full layer here, with the same rules as the SQL (see OPERATORS in server.py).
  * Read only: the offline copy never writes to the database, and nothing can be edited offline.
Nothing here needs PostgreSQL: only the standard library (sqlite3).
"""
from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path

# Read endpoints whose answers are kept (the first path part after /api/).
ROUTES = {"layers", "defaults", "trenches", "features", "record", "related", "matrix", "bulk", "asu_links", "values", "search"}
MAX_ENTRIES = 20000          # the oldest lazily recorded answers go first; the main answers of "make" are kept


def request_key(parts: list[str], qs: dict, body: dict | None) -> str | None:
    """One text per distinct request (the same request always gives the same text)."""
    if not parts or parts[0] not in ROUTES:
        return None
    path = "/".join(parts)
    q = json.dumps(qs, sort_keys=True, separators=(",", ":")) if qs else ""
    b = json.dumps(body, sort_keys=True, separators=(",", ":"), default=str) if body else ""
    return f"{path}?{q}#{b}"


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _cmp(a, b, op) -> bool:
    """Like SQL a < b on numbers, else on text; NULL compares false."""
    if a is None or b is None:
        return False
    x, y = _num(a), _num(b)
    if x is None or y is None:
        x, y = str(a), str(b)
    return {"<": x < y, "<=": x <= y, ">": x > y, ">=": x >= y}[op]


def _one(props: dict, cond: dict) -> bool:
    op, v = cond.get("op", "="), props.get(cond.get("field"))
    val = cond.get("value")
    if op == "is null":
        return v is None
    if op == "not null":
        return v is not None
    if op in ("=", "!="):
        if v is None:
            return False                      # SQL: NULL = x is not true
        same = str(v) == str(val)
        return same if op == "=" else not same
    if op in ("<", "<=", ">", ">="):
        return _cmp(v, val, op)
    if op == "contains":
        return v is not None and str(val).casefold() in str(v).casefold()
    if op == "in":
        if isinstance(val, str):
            val = [x.strip() for x in val.split(",") if x.strip()]
        return v is not None and str(v) in [str(x) for x in (val or [])]
    raise ValueError(f"operator '{op}' not allowed")


def matches(props: dict, conditions: list[dict]) -> bool:
    """All conditions with SQL's rule: AND binds before OR (each condition after the first says how it joins)."""
    if not conditions:
        return True
    groups, cur = [], [conditions[0]]
    for c in conditions[1:]:
        if str(c.get("join", "and")).lower() == "or":
            groups.append(cur)
            cur = [c]
        else:
            cur.append(c)
    groups.append(cur)
    return any(all(_one(props, c) for c in g) for g in groups)


class Snapshot:
    def __init__(self, path: Path):
        self.path = Path(path)
        self._lock = threading.Lock()
        self._db = None

    # -- storage ------------------------------------------------------------------ #
    def _conn(self):
        if self._db is None:
            self._db = sqlite3.connect(str(self.path), check_same_thread=False, timeout=30)
            self._db.execute("CREATE TABLE IF NOT EXISTS entries (key TEXT PRIMARY KEY, body BLOB NOT NULL, ts REAL NOT NULL, core INTEGER NOT NULL DEFAULT 0)")
            self._db.execute("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)")
            self._db.commit()
        return self._db

    @property
    def exists(self) -> bool:
        return self.path.is_file() and self.path.stat().st_size > 0

    def put(self, key: str, body: bytes, core: bool = False):
        with self._lock:
            c = self._conn()
            c.execute("INSERT INTO entries(key, body, ts, core) VALUES (?, ?, ?, ?) "
                      "ON CONFLICT(key) DO UPDATE SET body=excluded.body, ts=excluded.ts, core=MAX(core, excluded.core)",
                      (key, body, time.time(), 1 if core else 0))
            n = c.execute("SELECT COUNT(*) FROM entries").fetchone()[0]
            if n > MAX_ENTRIES:
                c.execute("DELETE FROM entries WHERE key IN (SELECT key FROM entries WHERE core = 0 ORDER BY ts LIMIT ?)", (n - MAX_ENTRIES,))
            c.commit()

    def get(self, key: str):
        if not self.exists:
            return None
        with self._lock:
            row = self._conn().execute("SELECT body, ts FROM entries WHERE key = ?", (key,)).fetchone()
        return (bytes(row[0]), row[1]) if row else None

    def set_meta(self, k: str, v):
        with self._lock:
            c = self._conn()
            c.execute("INSERT INTO meta(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (k, json.dumps(v)))
            c.commit()

    def meta(self, k: str, default=None):
        if not self.exists:
            return default
        with self._lock:
            row = self._conn().execute("SELECT v FROM meta WHERE k = ?", (k,)).fetchone()
        return json.loads(row[0]) if row else default

    def clear(self):
        with self._lock:
            if self._db is not None:
                self._db.close()
                self._db = None
            for suffix in ("", "-wal", "-shm", "-journal"):
                try:
                    Path(str(self.path) + suffix).unlink()
                except FileNotFoundError:
                    pass

    def info(self) -> dict:
        if not self.exists:
            return {"exists": False, "entries": 0, "bytes": 0, "taken": None, "layers": 0}
        with self._lock:
            c = self._conn()
            n = c.execute("SELECT COUNT(*) FROM entries").fetchone()[0]
            feats = c.execute("SELECT COUNT(*) FROM entries WHERE key LIKE 'features/%'").fetchone()[0]
            newest = c.execute("SELECT MAX(ts) FROM entries").fetchone()[0]
        return {"exists": True, "entries": n, "bytes": self.path.stat().st_size, "taken": self.meta("taken"),
                "updated": newest, "layer_answers": feats, "db": self.meta("db"), "srids": self.meta("srids", [])}

    # -- answering ---------------------------------------------------------------- #
    def lookup(self, parts: list[str], qs: dict, body: dict | None):
        """(json bytes, when it was stored) for this request, or None. A layer asked with conditions that was not
        stored as such is answered by filtering the stored whole layer (same srid)."""
        key = request_key(parts, qs, body)
        if key is None:
            return None
        hit = self.get(key)
        if hit is not None:
            return hit
        if parts[0] == "features" and body and body.get("conditions"):
            base = self.get(request_key(parts, {}, {"conditions": [], "srid": body.get("srid")}))
            if base is None:
                return None
            fc = json.loads(base[0])
            keep = [f for f in fc.get("features", []) if matches(f.get("properties") or {}, body["conditions"])]
            fc["features"] = keep
            return json.dumps(fc).encode("utf-8"), base[1]
        return None
