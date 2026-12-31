@echo off
rem SPDX-License-Identifier: GPL-3.0-or-later
rem Naucrate GIS setup: double-click once after downloading. Installs what is missing, makes the desktop icon, starts the program.
rem (Windows may say "Windows protected your PC" the first time: click "More info", then "Run anyway".)
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\install.ps1"
if errorlevel 1 ( echo. & echo Setup did not finish. See the message above. & pause & exit /b 1 )
exit /b 0
