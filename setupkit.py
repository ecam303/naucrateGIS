# SPDX-License-Identifier: GPL-3.0-or-later
# Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
"""
Naucrate GIS: set-up kit (Settings -> Share my set-up).

Why
---
The program is the same for everybody (the installer and "Update Naucrate GIS" keep it so). What makes an installation
"the Keros one" is its own files: config.toml (database address, layers, bulk-find sources, palette, wording) and the
partner logos (docs/VANILLA_AND_KEROS.md). A set-up kit is those files in one small zip, so a colleague gets the same
Keros options without copying files by hand.

What is in a kit
----------------
* kit.json   : what this is (kit version, date, program version, a note) and the fingerprint of every file.
* config.toml: the set-up, with the sharer's database *user name* left out. A password is never stored in config.toml
               and the kit refuses to be made if the file looks like it holds a credential.
* tables.local.json: only when the sharer used "Describe my tables..." (which table holds the contexts, which column is which).
               It lives next to config.toml and belongs to the set-up as much as config.toml does, so it travels with it.
* update.local.json: ONLY when the sharer ticked "Include the update access token". It is the read-only GitHub key that lets
               "Update Naucrate GIS" reach a private repository. It is a credential, so it is never added unasked, a colleague's
               own token is never replaced by it, and it is not needed once the repository is public.
* files/...  : the images named in [profile] (logos, favicon) from app/img/.
* project/... (only when "Include my project" was ticked): the project file (project.3dgis.json: every setting and change made to
               the models: offsets and alignments, trench moves, links, crops, symbology, saved views ...) and the project's small
               files (pictures, saved solids, assets). The 3D models themselves are NOT in it: they stay in their folders and
               the colleague re-links them. The server only checks and passes these on; the browser writes them (Settings).

What is never in a kit
----------------------
Saved login (login.bin), connection.local.json, the GitHub access token (update.local.json), projects, the offline copy
of the database, the model cache.

Using one
---------
`inspect` lists what a kit holds without changing anything. `apply` first copies the colleague's own config.toml and any
image it replaces into `.kit-backup/<date-time>/` (the last 5 are kept), then writes the kit's files. config.toml is read
when the server starts, so it is used after a restart. Nothing is written until the kit has passed every check below.

Safety checks on a kit that arrives (it is a file from somebody else)
---------------------------------------------------------------------
* Only config.toml, tables.local.json and images under app/img/ are accepted: no absolute paths, no "..", no other folders (the zip-slip
  mistake), image extensions only, size limits on every file.
* config.toml must be valid TOML and must pass the server's own checks (the same ones used at start-up).
* tables.local.json must be a JSON object with no credential in it.
* Fingerprints (SHA-256) in kit.json must match, so a damaged file is refused.
* A kit that contains a credential is refused, however it got there.
"""

from __future__ import annotations

import datetime as _dt
import hashlib
import io
import json
import re
import shutil
import tempfile
import tomllib
import zipfile
from pathlib import Path

KIT_VERSION = 1
MAX_CONFIG = 2_000_000          # bytes; a real config.toml is a few hundred KB at most
MAX_IMAGE = 5_000_000
MAX_TABLES = 1_000_000          # the saved table description is a few KB
TABLES_FILE = "tables.local.json"
UPDATE_FILE = "update.local.json"
MAX_UPDATE = 20_000
UPDATE_KEYS = ("repo", "branch", "api", "token")
MAX_KIT = 600_000_000          # a kit with a project in it (project file + its small assets) can be larger; the zip is stored uncompressed
MAX_PROJECT_FILE = 300_000_000   # a project that holds imported shapefiles reached 99 MB (indented), so 60 MB was too small
IMAGE_EXT = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico")
SECRET_KEY = re.compile(r"(pass(word|wd)?|pwd|secret|token|api[_-]?key|credential)", re.I)
URL_PASSWORD = re.compile(r"[a-z][a-z0-9+.-]*://[^/\s:@]+:[^@\s/]+@", re.I)


class KitError(Exception):
    """A message that is safe to show to the person."""


def _walk(node, path=""):
    if isinstance(node, dict):
        for k, v in node.items():
            yield from _walk(v, f"{path}.{k}" if path else str(k))
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from _walk(v, f"{path}[{i}]")
    else:
        yield path, node


def find_credentials(config: dict) -> list[str]:
    """Where a config seems to hold a credential. `password_env` (the NAME of an environment variable) and other `*_env`
    keys are fine: they hold no secret."""
    bad = []
    for where, val in _walk(config):
        key = re.split(r"[.\[]", where)[-1].rstrip("]")
        if isinstance(val, str) and val.strip():
            if SECRET_KEY.search(key) and not key.lower().endswith("_env"):
                bad.append(where)
            elif URL_PASSWORD.search(val):
                bad.append(where)
    return bad


def _drop_database_user(text: str) -> str:
    """Remove `user = ...` from the [database] table: the colleague signs in with their own account."""
    out, in_db = [], False
    for line in text.splitlines():
        s = line.strip()
        if s.startswith("["):
            in_db = bool(re.match(r"^\[database\]\s*(#.*)?$", s))
        if in_db and re.match(r"^user\s*=", s):
            out.append("# user = (left out of the kit: sign in with your own database account)")
            continue
        out.append(line)
    return "\n".join(out) + ("\n" if text.endswith("\n") else "")


def _images_named(config: dict, app_dir: Path) -> list[str]:
    """Image files (relative to app/) that [profile] points to and that exist, in a safe place."""
    prof = config.get("profile") or {}
    names = [str((lg or {}).get("src", "")) for lg in (prof.get("logos") or []) if isinstance(lg, dict)]
    names.append(str(prof.get("favicon") or ""))
    out = []
    for n in names:
        n = n.replace("\\", "/").lstrip("/")
        if not n or not n.lower().endswith(IMAGE_EXT):
            continue
        p = (app_dir / n).resolve()
        if app_dir.resolve() in p.parents and p.is_file() and p.stat().st_size <= MAX_IMAGE and n not in out:
            out.append(n)
    return out


def _update_settings(raw: bytes) -> dict:
    """update.local.json reduced to the four settings the updater knows; KitError when it is not that."""
    try:
        d = json.loads(raw.decode("utf-8"))
    except Exception as exc:
        raise KitError(f"{UPDATE_FILE} cannot be read: {exc}")
    if not isinstance(d, dict) or len(raw) > MAX_UPDATE:
        raise KitError(f"{UPDATE_FILE} does not look like the update settings")
    out = {k: str(d[k]) for k in UPDATE_KEYS if isinstance(d.get(k), str) and d[k].strip()}
    return out


def make(root: Path, config_path: Path, note: str = "", version: str = "", with_token: bool = False) -> tuple[bytes, dict]:
    """Pack config.toml and its images. Raises KitError when the file looks like it holds a credential.
    `with_token`: also pack the updater's access token (only when the sharer asked for it)."""
    raw = config_path.read_bytes()
    if len(raw) > MAX_CONFIG:
        raise KitError("config.toml is unusually large; a set-up kit holds a configuration, not data")
    try:
        cfg = tomllib.loads(raw.decode("utf-8"))
    except Exception as exc:
        raise KitError(f"config.toml cannot be read: {exc}")
    bad = find_credentials(cfg)
    if bad:
        raise KitError("config.toml seems to hold a password or token (" + ", ".join(bad[:5]) + "). A kit never carries one: "
                       "remove it from config.toml (the password is asked in the browser) and make the kit again.")
    text = _drop_database_user(raw.decode("utf-8"))
    app_dir = root / "app"
    files = {"config.toml": text.encode("utf-8")}
    tpath = config_path.with_name(TABLES_FILE)           # "Describe my tables...": part of the same set-up
    if tpath.is_file():
        tb = tpath.read_bytes()
        try:
            tj = json.loads(tb.decode("utf-8"))
        except Exception as exc:
            raise KitError(f"{TABLES_FILE} cannot be read: {exc}")
        if not isinstance(tj, dict) or len(tb) > MAX_TABLES:
            raise KitError(f"{TABLES_FILE} does not look like a saved description of the tables")
        if find_credentials(tj):
            raise KitError(f"{TABLES_FILE} seems to hold a password or token; a kit never carries one")
        files[TABLES_FILE] = tb
    if with_token:
        up = root / UPDATE_FILE
        st = _update_settings(up.read_bytes()) if up.is_file() else {}
        if not st.get("token"):
            raise KitError("there is no update access token on this computer to put in the kit (Settings → Updates)")
        files[UPDATE_FILE] = json.dumps(st, indent=1).encode("utf-8")
    for rel in _images_named(cfg, app_dir):
        files[f"files/app/{rel}"] = (app_dir / rel).read_bytes()
    manifest = {"kit": KIT_VERSION, "made": _dt.datetime.now(_dt.timezone.utc).isoformat(timespec="seconds"),
                "program": version, "note": (note or "")[:500],
                "files": {n: hashlib.sha256(b).hexdigest() for n, b in files.items()}}
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("kit.json", json.dumps(manifest, indent=1))
        for n, b in files.items():
            z.writestr(n, b)
    info = {"files": sorted(files), "tables": TABLES_FILE in files, "token": UPDATE_FILE in files, "layers": len(cfg.get("layers", {})), "bulk": len(cfg.get("bulk", {})), "bytes": buf.tell()}
    return buf.getvalue(), info


def _read(data: bytes, validate=None) -> tuple[dict, dict, dict]:
    """Open and check a kit. Returns (manifest, files {name: bytes}, parsed config). Raises KitError."""
    if len(data) > MAX_KIT:
        raise KitError("this file is too large to be a set-up kit")
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except Exception:
        raise KitError("this is not a set-up kit (not a zip file)")
    names = z.namelist()
    if "kit.json" not in names or "config.toml" not in names:
        raise KitError("this is not a Naucrate GIS set-up kit (kit.json or config.toml is missing)")
    try:
        manifest = json.loads(z.read("kit.json"))
    except Exception:
        raise KitError("the kit's kit.json cannot be read")
    if int(manifest.get("kit", 0)) > KIT_VERSION:
        raise KitError("this kit was made by a newer version of Naucrate GIS: update the program first (Settings → Updates)")
    files, proj = {}, []
    for n in names:
        if n == "kit.json" or n.endswith("/"):
            continue
        ok_cfg = n in ("config.toml", TABLES_FILE, UPDATE_FILE)
        ok_img = n.startswith("files/app/img/") and n.lower().endswith(IMAGE_EXT)
        ok_proj = n.startswith("project/") and len(n) > 8
        if not (ok_cfg or ok_img or ok_proj) or n.startswith("/") or ".." in n.split("/") or "\\" in n or ":" in n:
            raise KitError(f"the kit holds something it should not ({n}): only config.toml, tables.local.json, update.local.json and images under app/img/ are accepted")
        info = z.getinfo(n)
        if ok_proj:                                         # passed on to the browser; the server never writes these
            if info.file_size > MAX_PROJECT_FILE:
                raise KitError(f"{n} is unusually large")
            proj.append((n, info.file_size)); continue
        if info.file_size > (MAX_TABLES if n == TABLES_FILE else MAX_UPDATE if n == UPDATE_FILE else MAX_CONFIG if ok_cfg else MAX_IMAGE):
            raise KitError(f"{n} is unusually large")
        files[n] = z.read(n)
    want = manifest.get("files") or {}
    for n, b in files.items():
        if want.get(n) != hashlib.sha256(b).hexdigest():
            raise KitError(f"{n} does not match its fingerprint: the file is damaged or was changed; ask for it again")
    try:
        cfg = tomllib.loads(files["config.toml"].decode("utf-8"))
    except Exception as exc:
        raise KitError(f"the kit's config.toml is not valid: {exc}")
    bad = find_credentials(cfg)
    if bad:
        raise KitError("the kit's config.toml seems to hold a password or token (" + ", ".join(bad[:5]) + "): it was not installed")
    if TABLES_FILE in files:
        try:
            tj = json.loads(files[TABLES_FILE].decode("utf-8"))
        except Exception as exc:
            raise KitError(f"the kit's {TABLES_FILE} is not valid: {exc}")
        if not isinstance(tj, dict) or find_credentials(tj):
            raise KitError(f"the kit's {TABLES_FILE} is not a saved table description (or holds a password): it was not installed")
    if UPDATE_FILE in files:
        if not _update_settings(files[UPDATE_FILE]).get("token"):
            raise KitError(f"the kit's {UPDATE_FILE} holds no token")
    if validate:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            p = Path(td) / "config.toml"; p.write_bytes(files["config.toml"])
            try:
                validate(p)
            except SystemExit as exc:
                raise KitError(f"the kit's config.toml does not pass the program's checks: {exc}")
            except Exception as exc:
                raise KitError(f"the kit's config.toml does not pass the program's checks: {exc}")
    manifest["_project"] = proj
    return manifest, files, cfg


def _has_token(root: Path) -> bool:
    try:
        return bool(_update_settings((root / UPDATE_FILE).read_bytes()).get("token"))
    except Exception:
        return False


def inspect(data: bytes, root: Path, validate=None) -> dict:
    """What the kit holds, and what installing it would replace. Changes nothing."""
    manifest, files, cfg = _read(data, validate)
    replaces = []
    if (root / "config.toml").exists():
        replaces.append("config.toml (your own copy is kept in the backup folder)")
    if TABLES_FILE in files and (root / TABLES_FILE).exists():
        replaces.append(f"{TABLES_FILE} (your own copy is kept in the backup folder)")
    for n in files:
        if n.startswith("files/app/") and (root / n[len("files/"):]).exists():
            replaces.append(n[len("files/"):])
    return {"ok": True, "made": manifest.get("made"), "program": manifest.get("program"), "note": manifest.get("note", ""),
            "layers": len(cfg.get("layers", {})), "bulk": len(cfg.get("bulk", {})), "tables": TABLES_FILE in files,
            "token": UPDATE_FILE in files and not _has_token(root),
            "profile": (cfg.get("profile") or {}).get("subtitle", ""), "files": sorted(files), "replaces": replaces,
            "project": ({"files": len(manifest["_project"]), "bytes": sum(s for _, s in manifest["_project"]), "info": manifest.get("project") or {}}
                        if manifest["_project"] else None)}


def apply(data: bytes, root: Path, validate=None) -> dict:
    """Install a kit. The colleague's own config.toml and any image it replaces go to .kit-backup/<time>/ first."""
    manifest, files, cfg = _read(data, validate)           # every check, before anything is written
    stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    backup = root / ".kit-backup" / stamp
    written, saved = [], []
    try:
        for n, b in files.items():
            if n == UPDATE_FILE and _has_token(root):         # their own token stays
                continue
            dest = root / n if n in ("config.toml", TABLES_FILE, UPDATE_FILE) else root / n[len("files/"):]
            if dest.exists():
                keep = backup / dest.relative_to(root)
                keep.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(dest, keep); saved.append(str(dest.relative_to(root)))
            dest.parent.mkdir(parents=True, exist_ok=True)
            tmp = dest.with_name(dest.name + ".kit-new")
            tmp.write_bytes(b); tmp.replace(dest)
            written.append(str(dest.relative_to(root)))
    except Exception as exc:                                # put back what was already replaced
        for rel in saved:
            try:
                shutil.copy2(backup / rel, root / rel)
            except Exception:
                pass
        raise KitError(f"the kit could not be installed ({exc}); your files were put back")
    old = sorted((root / ".kit-backup").glob("*")) if (root / ".kit-backup").exists() else []
    for d in old[:-5]:
        shutil.rmtree(d, ignore_errors=True)
    return {"ok": True, "written": written, "backup": str(backup.relative_to(root)) if saved else "", "restart": True,
            "made": manifest.get("made")}
