@echo off
rem SPDX-License-Identifier: GPL-3.0-or-later
rem ==========================================================================
rem  web3dgis launcher: double-click to start the viewer.
rem   1. finds Python 3 (the "py" launcher, else "python");
rem   2. installs the database driver the first time (psycopg, for this Windows user only);
rem   3. starts the viewer in a small minimised window and opens it in the browser.
rem  The database login is asked in the browser (tick "Remember on this computer" to skip it
rem  next time). To stop the viewer, close the minimised "web3dgis server" window.
rem  Double-clicking again while it runs just opens the viewer again.
rem ==========================================================================
setlocal
cd /d "%~dp0"
title web3dgis launcher

set "PY="
rem the installer (Naucrate-GIS-Setup.exe) brings its own private Python; use it when it is there
if exist "%~dp0python\python.exe" set "PY="%~dp0python\python.exe""
if not defined PY where py >nul 2>nul && set "PY=py -3"
if not defined PY where python >nul 2>nul && set "PY=python"
if not defined PY (
  echo.
  echo  Python 3 was not found on this computer.
  echo  Install it from https://www.python.org/downloads/  ^(tick "Add python.exe to PATH"^),
  echo  then double-click this file again.
  echo.
  pause
  exit /b 1
)

%PY% -c "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)" || (
  echo.
  echo  web3dgis needs Python 3.11 or newer. Install it from https://www.python.org/downloads/
  echo.
  pause
  exit /b 1
)

%PY% -c "import psycopg" 2>nul || (
  echo  First start: installing the database driver ^(psycopg^), this takes a minute...
  %PY% -m pip install --user --disable-pip-version-check "psycopg[binary]" || (
    echo.
    echo  The database driver could not be installed. The viewer will start without the database.
    echo.
    timeout /t 6 >nul
  )
)

start "web3dgis server - close this window to stop the viewer" /min %PY% server.py
exit /b 0
