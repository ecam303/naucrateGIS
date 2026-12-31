@echo off
rem SPDX-License-Identifier: GPL-3.0-or-later
rem Puts a "Naucrate GIS" shortcut on the desktop and in the Start menu (see tools\install.ps1, "-ShortcutOnly").
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\install.ps1" -ShortcutOnly
if errorlevel 1 ( echo Could not create the shortcut. & pause & exit /b 1 )
exit /b 0
