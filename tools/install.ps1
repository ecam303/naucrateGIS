# SPDX-License-Identifier: GPL-3.0-or-later
# Naucrate GIS setup: run it by double-clicking "Install Naucrate GIS.cmd" in the main folder.
#   1. finds Python 3.11 or newer (installs it with winget when it is missing);
#   2. installs the database driver (psycopg) for this Windows user only;
#   3. makes config.toml from config.example.toml when there is none yet (existing files are never changed);
#   4. puts a "Naucrate GIS" icon on the Desktop and in the Start menu (and removes the old "web3dgis" one);
#   5. starts Naucrate GIS.
# Nothing is installed for other users, nothing needs administrator rights, and no model or data file is touched.
# "-ShortcutOnly" does just step 4 (used by "Create desktop shortcut.cmd").
# Plain ASCII on purpose: Windows PowerShell 5.1 reads this file in the local code page.
param([switch]$ShortcutOnly)
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
function Say([string]$m, [string]$c = 'White') { Write-Host $m -ForegroundColor $c }

# A file that came in a downloaded zip carries a "from the internet" mark; take it off the launch files.
Get-ChildItem -Path $root -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
Get-ChildItem -Path (Join-Path $root 'tools') -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue

function Find-Python {
  foreach ($c in @(@('py', '-3'), @('python'))) {
    if (-not (Get-Command $c[0] -ErrorAction SilentlyContinue)) { continue }
    $rest = @($c | Select-Object -Skip 1)
    try {
      & $c[0] @rest -c "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)" 2>$null | Out-Null
      if ($LASTEXITCODE -eq 0) { return ,$c }     # (the Microsoft Store "python" stub fails this test, as it should)
    } catch { }
  }
  return $null
}

function Make-Shortcuts {
  $desktop = [Environment]::GetFolderPath('Desktop')
  $old = Join-Path $desktop 'web3dgis.lnk'
  if (Test-Path $old) { Remove-Item $old -Force -ErrorAction SilentlyContinue }
  $ico = @((Join-Path $root 'app\img\naucrate.ico'), (Join-Path $root 'app\img\web3dgis.ico')) | Where-Object { Test-Path $_ } | Select-Object -First 1
  $sh = New-Object -ComObject WScript.Shell
  foreach ($dir in @($desktop, [Environment]::GetFolderPath('Programs'))) {
    if (-not $dir -or -not (Test-Path $dir)) { continue }
    $lnk = $sh.CreateShortcut((Join-Path $dir 'Naucrate GIS.lnk'))
    $lnk.TargetPath = Join-Path $root 'Start Naucrate GIS.cmd'
    $lnk.WorkingDirectory = $root
    $lnk.WindowStyle = 7
    if ($ico) { $lnk.IconLocation = "$ico,0" }
    $lnk.Description = 'Naucrate GIS: 3D GIS viewer'
    $lnk.Save()
  }
  try { & ie4uinit.exe -show } catch { }          # ask Windows to redraw desktop icons (it keeps an icon cache)
  if ($ico) { Say "Icons made (icon file: $ico)." 'Green' } else { Say 'Icons made, but no icon file was found in app\img (the default one is used).' 'Yellow' }
}

if ($ShortcutOnly) { Make-Shortcuts; Start-Sleep -Seconds 3; exit 0 }

Say ''
Say '  Naucrate GIS setup' 'Green'
Say '  ------------------'

# 1. Python
$py = Find-Python
if (-not $py) {
  Say '  1/4  Python 3.11 or newer was not found: installing it (about a minute)...' 'Yellow'
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    winget install -e --id Python.Python.3.12 --scope user --accept-package-agreements --accept-source-agreements
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $py = Find-Python
  }
  if (-not $py) {
    Start-Process 'https://www.python.org/downloads/'
    Say '  Python could not be installed automatically. The download page is open: install Python 3.12 (tick "Add python.exe to PATH"), then run this setup again.' 'Red'
    Read-Host '  Press Enter to close'
    exit 1
  }
}
$ver = (& $py[0] @($py | Select-Object -Skip 1) --version 2>&1) | Out-String
Say ("  1/4  Python found: " + $ver.Trim()) 'Green'

# 2. database driver
& $py[0] @($py | Select-Object -Skip 1) -c "import psycopg" 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
  Say '  2/4  Installing the database driver (psycopg)...' 'Yellow'
  & $py[0] @($py | Select-Object -Skip 1) -m pip install --user --disable-pip-version-check "psycopg[binary]"
  if ($LASTEXITCODE -ne 0) { Say '       The driver could not be installed (no internet?). Naucrate GIS still starts, without the database.' 'Yellow' }
  else { Say '  2/4  Database driver installed.' 'Green' }
} else { Say '  2/4  Database driver already installed.' 'Green' }

# 3. configuration
if (-not (Test-Path (Join-Path $root 'config.toml'))) {
  if (Test-Path (Join-Path $root 'config.example.toml')) {
    Copy-Item (Join-Path $root 'config.example.toml') (Join-Path $root 'config.toml')
    Say '  3/4  config.toml made (no database yet). In the program choose Database, then Database connection... and type the address, port, name, user and password of YOUR database.' 'Green'
  }
} else { Say '  3/4  config.toml already exists: left as it is.' 'Green' }

# 4. icons
Say '  4/4  Making the Naucrate GIS icon...' 'White'
Make-Shortcuts

Say ''
Say '  Done. Starting Naucrate GIS now; next time use the icon on the Desktop.' 'Green'
Start-Sleep -Seconds 2
Start-Process (Join-Path $root 'Start Naucrate GIS.cmd') -WorkingDirectory $root
