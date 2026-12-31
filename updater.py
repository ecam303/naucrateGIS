# SPDX-License-Identifier: GPL-3.0-or-later
# Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
"""
Naucrate GIS: "Update Naucrate GIS" (Settings -> Updates).

What it does, in plain words
----------------------------
1. Downloads the newest version of the program from GitHub as one zip (the same zip as
   "Code -> Download ZIP" on the repository page). Nothing is installed or run from it.
2. Compares every file in it with the file on this computer (line endings ignored, so a copy
   made with GitHub Desktop on Windows does not look "changed" everywhere).
3. Copies only the files that differ. Before a file is replaced, the old one is copied to
   `.update-backup/<date-time>/` (the last 5 backups are kept). If anything fails half-way, the
   files already replaced are put back.
4. Remembers a fingerprint (SHA-256) of every program file as it was installed. At the next update a
   file whose fingerprint no longer matches was changed ON THIS COMPUTER (your own colours, wording,
   fixes). Then:
   * the new version did not touch that file: yours is KEPT, and listed as kept;
   * the new version changed it too: the update lists it and waits for "Update anyway". It is then
     replaced like the others, with your version in the backup folder to put your changes back in.
   Nothing of yours is replaced unannounced.

What it never touches
---------------------
Your own settings and data: config.toml, connection.local.json, the saved login (login.bin),
update.local.json (the GitHub access token), project files, test data, backups, Python caches,
and the partner logos that are not part of the repository. It also never deletes a file: a file
removed from the repository stays on this computer.

Private repository
------------------
While the repository is private GitHub answers "not found" to anybody who is not signed in.
The Settings box therefore accepts a GitHub *access token* (a read-only key for this one
repository). It is kept in update.local.json next to the program, which is never uploaded
(.gitignore) and is never sent back to the browser. Once the repository is public no token is needed.

Sources / method notes
----------------------
* GitHub REST API "Download a repository archive (zip)", GET /repos/{owner}/{repo}/zipball/{ref}
  https://docs.github.com/en/rest/repos/contents#download-a-repository-archive-zip
* Zip entries are checked before use: no absolute paths, no "..", nothing outside the
  program folder (the classic "zip-slip" mistake).
"""

from __future__ import annotations

import datetime as _dt
import hashlib
import json
import os
import re
import shutil
import tempfile
import threading
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

DEFAULT_REPO = "ecam303/naucrateGIS"
# The repository moved from ecam303/web3dgis to the ikaros-arch organisation in December 2026 and was renamed NaucrateGIS there. A computer set up before
# that has the old name saved in update.local.json; it is read as the new one, so nobody depends on GitHub's redirect of
# moved repositories (which stops if a repository of the old name is ever made again).
MOVED_REPOS = {"ecam303/web3dgis": DEFAULT_REPO, "ikaros-arch/web3dgis": DEFAULT_REPO}
DEFAULT_BRANCH = "main"
DEFAULT_API = "https://api.github.com"
MAX_ZIP = 300 * 1024 * 1024          # refuse anything bigger than this
KEEP_BACKUPS = 5

# Files and folders (relative to the program folder, "/" separators) that an update leaves alone.
PROTECT_EXACT = {
    "config.toml", "connection.local.json", "tables.local.json", "layers.local.json", "login.bin", "update.local.json", ".update-state.json",
    "project.3dgis.json", "alignments.3dgis", "snapshot.local.sqlite",
    "app/img/keros_logo.png", "app/img/ikaros_logo.png", "app/img/web3dgis.ico", "app/img/favicon.png",
}
PROTECT_PREFIX = (".git/", ".update-backup/", "python/", "__pycache__/", "app/__testdata", "app/__iiif", "solids/",
                  "sample_data/demo_project/models/", ".cache/", ".vscode/", ".idea/")
PROTECT_PATTERN = re.compile(r"(\.pyc$|\.log$|\.bak|(^|/)config\.before-.*\.toml$|(^|/)\.DS_Store$|(^|/)Thumbs\.db$)", re.I)
TEXT_EXT = re.compile(r"\.(py|js|mjs|css|html?|md|txt|toml|json|cmd|ps1|cff|yml|yaml|svg|xml|csv|sql)$", re.I)

_lock = threading.Lock()


class UpdateError(Exception):
    """A problem that can be shown to the user as it is."""


# --------------------------------------------------------------------------- #
# Settings (repository, branch, token)
# --------------------------------------------------------------------------- #
def _settings_file(root: Path) -> Path:
    return root / "update.local.json"


def read_settings(root: Path) -> dict:
    s = {"repo": DEFAULT_REPO, "branch": DEFAULT_BRANCH, "api": DEFAULT_API, "token": ""}
    try:
        saved = json.loads(_settings_file(root).read_text(encoding="utf-8"))
        for k in s:
            if isinstance(saved.get(k), str) and saved[k].strip():
                s[k] = saved[k].strip()
    except (OSError, ValueError):
        pass
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", s["repo"]):
        s["repo"] = DEFAULT_REPO
    s["repo"] = MOVED_REPOS.get(s["repo"].lower(), s["repo"])
    if not re.fullmatch(r"[\w./-]+", s["branch"]) or ".." in s["branch"]:
        s["branch"] = DEFAULT_BRANCH
    return s


def save_token(root: Path, token: str) -> None:
    """Keep (or, with an empty text, remove) the GitHub access token. Other keys in the file stay."""
    token = (token or "").strip()
    if token and not re.fullmatch(r"[\w.-]{20,255}", token):
        raise UpdateError("That does not look like a GitHub access token (letters, numbers, _ and - only, 20+ characters).")
    f = _settings_file(root)
    try:
        data = json.loads(f.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            data = {}
    except (OSError, ValueError):
        data = {}
    if token:
        data["token"] = token
    else:
        data.pop("token", None)
    if data:
        f.write_text(json.dumps(data, indent=2), encoding="utf-8")
        try:
            os.chmod(f, 0o600)              # no effect on Windows; the folder belongs to the user anyway
        except OSError:
            pass
    elif f.exists():
        f.unlink()


# --------------------------------------------------------------------------- #
# Versions
# --------------------------------------------------------------------------- #
def local_version(root: Path) -> str:
    try:
        return (root / "VERSION").read_text(encoding="utf-8").strip() or "unknown"
    except OSError:
        return "unknown"


def _state(root: Path) -> dict:
    try:
        d = json.loads((root / ".update-state.json").read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def info(root: Path) -> dict:
    """What the Settings box shows before anything is checked."""
    s = read_settings(root)
    st = _state(root)
    return {"version": local_version(root), "commit": st.get("commit", ""), "lastUpdate": st.get("when", ""),
            "repo": s["repo"], "branch": s["branch"], "hasToken": bool(s["token"]),
            "isGitClone": (root / ".git").exists()}


# --------------------------------------------------------------------------- #
# Download
# --------------------------------------------------------------------------- #
def _download(s: dict, dest: Path) -> None:
    url = f"{s['api'].rstrip('/')}/repos/{s['repo']}/zipball/{s['branch']}"
    req = urllib.request.Request(url, headers={"Accept": "application/vnd.github+json",
                                               "User-Agent": "Naucrate-GIS-updater",
                                               "X-GitHub-Api-Version": "2022-11-28"})
    if s["token"]:
        req.add_header("Authorization", "Bearer " + s["token"])
    try:
        with urllib.request.urlopen(req, timeout=60) as r, open(dest, "wb") as out:
            size = 0
            while True:
                chunk = r.read(1 << 20)
                if not chunk:
                    break
                size += len(chunk)
                if size > MAX_ZIP:
                    raise UpdateError("The download is much bigger than expected, so it was stopped.")
                out.write(chunk)
    except urllib.error.HTTPError as e:
        if e.code == 429:
            raise UpdateError("GitHub says too many requests were made. Try again in a few minutes.") from None
        if e.code in (401, 403, 404):
            if s["token"]:
                raise UpdateError("GitHub refused the access token (expired, or it cannot read this repository). "
                                  "Make a new one under GitHub -> Settings -> Developer settings -> Fine-grained tokens "
                                  "(Contents: read-only) and paste it below.") from None
            raise UpdateError("GitHub cannot show this repository to an anonymous visitor. While it is private, paste a GitHub "
                              "access token below (read-only, this repository only). Once it is public no token is needed.") from None
        raise UpdateError(f"GitHub answered with an error ({e.code} {e.reason}).") from None
    except urllib.error.URLError:
        raise UpdateError("Cannot reach GitHub. Check the internet connection (or the VPN / proxy) and try again.") from None
    except TimeoutError:
        raise UpdateError("GitHub took too long to answer. Try again in a moment.") from None


# --------------------------------------------------------------------------- #
# Plan: which files differ
# --------------------------------------------------------------------------- #
def _protected(rel: str) -> bool:
    return rel in PROTECT_EXACT or rel.startswith(PROTECT_PREFIX) or bool(PROTECT_PATTERN.search(rel))


def _norm(data: bytes, rel: str) -> bytes:
    return data.replace(b"\r\n", b"\n") if TEXT_EXT.search(rel) else data


def _members(z: zipfile.ZipFile) -> tuple[str, list[tuple[str, zipfile.ZipInfo]]]:
    """(top folder name, [(path relative to the program folder, entry)]) with unsafe names refused."""
    names = [i for i in z.infolist() if not i.is_dir()]
    if not names:
        raise UpdateError("The downloaded zip is empty.")
    top = names[0].filename.split("/", 1)[0]
    out = []
    for i in names:
        parts = i.filename.split("/")
        if parts[0] != top or len(parts) < 2:
            raise UpdateError("The downloaded zip has an unexpected layout, so nothing was changed.")
        rel = "/".join(parts[1:])
        if rel.startswith("/") or ".." in parts or ":" in rel or "\\" in rel:
            raise UpdateError("The downloaded zip contains an unsafe file name, so nothing was changed.")
        out.append((rel, i))
    return top, out


def _sha(data: bytes, rel: str) -> str:
    return hashlib.sha256(_norm(data, rel)).hexdigest()


def _plan(root: Path, z: zipfile.ZipFile):
    top, members = _members(z)
    known = _state(root).get("files") or {}     # fingerprints of the files as the last update left them
    todo = []                                   # (rel, entry, 'new' | 'changed' | 'yours')
    kept = []                                   # changed here, untouched by the new version: left as they are
    for rel, entry in members:
        if _protected(rel):
            continue
        target = root / rel
        if not target.is_file():
            todo.append((rel, entry, "new"))
            continue
        if entry.file_size > 50 * 1024 * 1024:  # nothing this big is expected in the repository
            continue
        remote = z.read(entry)
        try:
            local = target.read_bytes()
            same = _norm(local, rel) == _norm(remote, rel)
        except OSError:
            local, same = b"", False
        if not same:
            # 'yours': changed on this computer since the last update (its fingerprint is not the one remembered)
            mine = rel in known and known[rel] != _sha(local, rel)
            if mine and known[rel] == _sha(remote, rel):
                kept.append(rel)                # only this computer changed it: nothing to update
                continue
            todo.append((rel, entry, "yours" if mine else "changed"))
    m = re.search(r"-([0-9a-f]{7,40})$", top)
    return top, todo, (m.group(1)[:7] if m else ""), kept


def _remote_text(z: zipfile.ZipFile, top: str, name: str) -> str:
    try:
        return z.read(f"{top}/{name}").decode("utf-8", "replace")
    except KeyError:
        return ""


def _changelog_top(text: str, limit: int = 2500) -> str:
    """The newest section of CHANGELOG.md ('## ...' down to the next '## ...')."""
    lines = text.splitlines()
    start = next((i for i, l in enumerate(lines) if l.startswith("## ")), None)
    if start is None:
        return ""
    end = next((i for i in range(start + 1, len(lines)) if lines[i].startswith("## ")), len(lines))
    out = "\n".join(lines[start:end]).strip()
    return out if len(out) <= limit else out[:limit].rsplit("\n", 1)[0] + "\n…"


def _summary(root: Path, z: zipfile.ZipFile, top: str, todo, commit: str, kept=()) -> dict:
    remote_ver = _remote_text(z, top, "VERSION").strip() or "unknown"
    return {"current": local_version(root), "latest": remote_ver, "commit": commit,
            "files": [{"path": r, "status": s} for r, _, s in todo],
            "new": sum(1 for _, _, s in todo if s == "new"),
            "changed": sum(1 for _, _, s in todo if s != "new"),
            "yours": [r for r, _, s in todo if s == "yours"], "kept": list(kept),
            "upToDate": not todo,
            "changelog": _changelog_top(_remote_text(z, top, "CHANGELOG.md"))}


def _with_zip(root: Path, fn):
    s = read_settings(root)
    tmp = Path(tempfile.mkdtemp(prefix="naucrate-update-"))
    try:
        zpath = tmp / "update.zip"
        _download(s, zpath)
        try:
            with zipfile.ZipFile(zpath) as z:
                return fn(z)
        except zipfile.BadZipFile:
            raise UpdateError("What GitHub sent was not a zip file. Try again.") from None
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# --------------------------------------------------------------------------- #
# Public actions
# --------------------------------------------------------------------------- #
def check(root: Path) -> dict:
    """Download the newest version and list what would change. Changes nothing."""
    with _lock:
        def go(z):
            top, todo, commit, kept = _plan(root, z)
            return {"ok": True, **_summary(root, z, top, todo, commit, kept)}
        return _with_zip(root, go)


def _fingerprints(z: zipfile.ZipFile) -> dict:
    """{path: SHA-256} of every program file in the downloaded version (what the files are after the update)."""
    return {rel: _sha(z.read(entry), rel) for rel, entry in _members(z)[1]
            if not _protected(rel) and entry.file_size <= 50 * 1024 * 1024}


def apply(root: Path, force: bool = False) -> dict:
    """Download the newest version and copy the files that differ (backing up what is replaced). When some of them were
    changed on this computer, nothing is done unless force is set: the answer lists them (needsConfirm) instead."""
    with _lock:
        def go(z):
            top, todo, commit, kept = _plan(root, z)
            summ = _summary(root, z, top, todo, commit, kept)
            if not todo:
                if not _state(root).get("files"):        # first run on an up-to-date copy: remember the fingerprints
                    _write_state(root, summ["latest"], commit, _fingerprints(z), keep_when=True)
                return {"ok": True, **summ, "updated": False}
            if summ["yours"] and not force:
                return {"ok": True, **summ, "updated": False, "needsConfirm": True}
            stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
            bdir = root / ".update-backup" / stamp
            done: list[tuple[Path, Path | None]] = []        # (target, backup copy or None for a new file)
            try:
                for rel, entry, status in todo:
                    target = root / rel
                    backup = None
                    if status != "new":
                        backup = bdir / rel
                        backup.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(target, backup)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    tmpf = target.with_name(target.name + ".update-tmp")
                    tmpf.write_bytes(z.read(entry))
                    os.replace(tmpf, target)               # on Windows this works even for a .py the server has loaded
                    done.append((target, backup))
            except Exception as exc:                          # put everything back
                for target, backup in reversed(done):
                    try:
                        if backup is not None:
                            shutil.copy2(backup, target)
                        else:
                            target.unlink(missing_ok=True)
                    except OSError:
                        pass
                raise UpdateError(f"The update stopped part-way ({exc}) and the changed files were put back. "
                                  "Nothing is different from before.") from None
            paths = [r for r, _, _ in todo]
            _write_state(root, summ["latest"], commit, _fingerprints(z))
            _prune(root / ".update-backup")
            return {"ok": True, **summ, "updated": True,
                    "backup": str(bdir) if any(b for _, b in done) else "",
                    "needsRestart": any(p.endswith(".py") for p in paths),
                    "needsReload": any(p.startswith("app/") for p in paths)}
        return _with_zip(root, go)


def _write_state(root: Path, version: str, commit: str, files: dict, keep_when: bool = False) -> None:
    old = _state(root)
    when = old.get("when", "") if keep_when else _dt.datetime.now().isoformat(timespec="seconds")
    (root / ".update-state.json").write_text(json.dumps(
        {"version": version, "commit": commit or old.get("commit", ""), "when": when, "files": files}), encoding="utf-8")


def _prune(folder: Path) -> None:
    try:
        old = sorted(p for p in folder.iterdir() if p.is_dir())[:-KEEP_BACKUPS]
    except OSError:
        return
    for p in old:
        shutil.rmtree(p, ignore_errors=True)
