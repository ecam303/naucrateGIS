# SPDX-License-Identifier: GPL-3.0-or-later
# web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
"""
web3dgis: saved database login ("Remember on this computer").

Where the login is kept, and why
--------------------------------
* Windows: in %APPDATA%\\web3dgis\\login.bin, encrypted with the Windows Data Protection API
  (DPAPI, CryptProtectData). Only the same Windows user on the same computer can decrypt it:
  copying the file to another computer or account gives nothing usable. No extra package.
* Other systems: the system keyring through the `keyring` package, if it is installed;
  otherwise saving is refused (we never fall back to a plain-text password file).
* Never in config.toml or the project folder: those are copied, shared and backed up.

The file holds JSON {host, port, dbname, user, password} so a saved login is only reused for
the same server and database it was made for.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

APP = "web3dgis"


def _dir() -> Path:
    base = os.environ.get("APPDATA") or str(Path.home() / ".config")
    return Path(base) / APP


# --------------------------------------------------------------------------- #
# Windows DPAPI through ctypes (no dependency)
# --------------------------------------------------------------------------- #
if sys.platform == "win32":
    import ctypes
    from ctypes import wintypes

    class _Blob(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

    _crypt32 = ctypes.windll.crypt32
    _kernel32 = ctypes.windll.kernel32

    def _blob(data: bytes) -> _Blob:
        buf = ctypes.create_string_buffer(data, len(data))
        return _Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))

    def _protect(data: bytes, encrypt: bool) -> bytes:
        src, out = _blob(data), _Blob()
        fn = _crypt32.CryptProtectData if encrypt else _crypt32.CryptUnprotectData
        args = (ctypes.byref(src), "web3dgis login", None, None, None, 0x1, ctypes.byref(out)) if encrypt \
            else (ctypes.byref(src), None, None, None, None, 0x1, ctypes.byref(out))
        if not fn(*args):
            raise OSError("Windows could not encrypt / decrypt the saved login")
        try:
            return ctypes.string_at(out.pbData, out.cbData)
        finally:
            _kernel32.LocalFree(out.pbData)


def backend() -> str | None:
    """How a login would be saved here, or None when it cannot be saved safely."""
    if sys.platform == "win32":
        return "Windows (encrypted for your Windows account)"
    try:
        import keyring  # noqa: F401
        return "system keyring"
    except ImportError:
        return None


def save(login: dict) -> None:
    data = json.dumps(login).encode("utf-8")
    if sys.platform == "win32":
        d = _dir(); d.mkdir(parents=True, exist_ok=True)
        (d / "login.bin").write_bytes(_protect(data, True))
        return
    import keyring
    keyring.set_password(APP, "login", data.decode("utf-8"))


def load() -> dict | None:
    try:
        if sys.platform == "win32":
            f = _dir() / "login.bin"
            return json.loads(_protect(f.read_bytes(), False)) if f.exists() else None
        import keyring
        raw = keyring.get_password(APP, "login")
        return json.loads(raw) if raw else None
    except Exception:
        return None                      # unreadable (other account, keyring locked): ask again


def forget() -> None:
    try:
        if sys.platform == "win32":
            (_dir() / "login.bin").unlink(missing_ok=True)
        else:
            import keyring
            keyring.delete_password(APP, "login")
    except Exception:
        pass
