# SPDX-License-Identifier: GPL-3.0-or-later
<#
  Start Naucrate GIS with one double-click / one command (Windows PowerShell).

    Right-click -> "Run with PowerShell", or in a terminal:   .\start_web3dgis.ps1

  What it does
    1. finds Python (the `py` launcher or `python`);
    2. asks for the database password (typed hidden; it is only held by this window, never written to a file);
       press Enter to start without a database (local models only);
    3. starts the viewer with config.toml and opens it in the browser.
  Close the window (or press Ctrl+C) to stop it.

  Options:   .\start_web3dgis.ps1 -Config .\config.toml -Port 8765 -NoDb
#>
param(
  [string]$Config = (Join-Path $PSScriptRoot 'config.toml'),
  [switch]$NoDb
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$py = (Get-Command py -ErrorAction SilentlyContinue)
if ($py) { $python = @('py', '-3') } elseif (Get-Command python -ErrorAction SilentlyContinue) { $python = @('python') }
else { Write-Host 'Python 3 was not found. Install it from python.org (tick "Add to PATH") and run this again.' -ForegroundColor Red; Read-Host 'Press Enter'; exit 1 }

if (-not (Test-Path $Config)) { Write-Host "Config file not found: $Config" -ForegroundColor Red; Read-Host 'Press Enter'; exit 1 }

if (-not $NoDb -and -not $env:WEB3DGIS_DB_PASSWORD) {
  $sec = Read-Host 'Database password (read-only login; Enter = no database)' -AsSecureString
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
  if ($plain) { $env:WEB3DGIS_DB_PASSWORD = $plain }
  else { Write-Host 'No password: starting without the database.' -ForegroundColor Yellow }
}

Write-Host "Starting Naucrate GIS ($Config) ..." -ForegroundColor Green
& $python[0] @($python | Select-Object -Skip 1) server.py --config $Config
