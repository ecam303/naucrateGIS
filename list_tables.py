# SPDX-License-Identifier: GPL-3.0-or-later
"""Naucrate GIS: list the tables and columns of the database named in config.toml, to a text file you can send.

Reads only (SELECTs on the catalogue); nothing is written to the database. The password is asked here and never stored.
By default only tables whose name suggests finds are listed (bone, fauna, stone, lithic, obsidian, bag, find, sample...);
run with --all to list every table.
Usage (from the program folder):  python list_tables.py [--all] [--config config.toml]
"""
import argparse, getpass, os, re, sys, tomllib
from pathlib import Path

ap = argparse.ArgumentParser()
ap.add_argument("--all", action="store_true"); ap.add_argument("--config", default="config.toml")
a = ap.parse_args()
cfg = tomllib.loads(Path(a.config).read_text(encoding="utf-8")).get("database", {})
try:
    import psycopg
except ImportError:
    sys.exit("psycopg is not installed in this Python: use the private python\\python.exe next to 'Start web3dgis.cmd'.")
user = cfg.get("user") or input("Database user name: ").strip()
pw = os.environ.get(cfg.get("password_env") or "") or getpass.getpass(f"Database password for {user} (typed here, not stored): ")
conn = psycopg.connect(host=cfg.get("host", "localhost"), port=cfg.get("port", 5432), dbname=cfg.get("dbname") or cfg.get("name"),
                       user=user, password=pw, connect_timeout=10)
KEEP = re.compile(r"bone|fauna|animal|stone|lithic|obsid|tool|bag|find|sample|shell|sf_|object|sherd|pot|ground|chip", re.I)
out = []
with conn, conn.cursor() as cur:
    cur.execute("""SELECT c.table_schema, c.table_name, t.table_type, c.column_name, c.udt_name
                   FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
                   WHERE c.table_schema NOT IN ('pg_catalog','information_schema','topology','tiger','tiger_data')
                   ORDER BY 1, 2, c.ordinal_position""")
    tabs = {}
    for s, t, kind, col, typ in cur.fetchall():
        tabs.setdefault((s, t, kind), []).append(f"{col}:{typ}")
    shown = 0
    for (s, t, kind), cols in tabs.items():
        if a.all or KEEP.search(t):
            cur.execute("SELECT reltuples::bigint FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=%s AND c.relname=%s", (s, t))
            n = (cur.fetchone() or [0])[0]
            out.append(f"{s}.{t}  [{kind.lower()}, about {n} rows]\n    " + ", ".join(cols)); shown += 1
text = f"{shown} of {len(tabs)} tables listed\n\n" + "\n\n".join(out) + "\n"
Path("list_tables_output.txt").write_text(text, encoding="utf-8")
print(text[:3000]); print(f"\nSaved in {Path('list_tables_output.txt').resolve()}")
