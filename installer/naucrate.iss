; SPDX-License-Identifier: GPL-3.0-or-later
; Naucrate GIS installer (Inno Setup 6). Built by .github/workflows/installer.yml, which first assembles build\stage
; (the program files + a private copy of Python with its packages) and then runs:
;     iscc /DAppVersion=<version> installer\naucrate.iss
; Installs for the current Windows user only (no administrator rights, no change to any other Python on the computer),
; into a folder the program may write to (config.toml, projects, the saved login, in-program updates).
; Your own files (config.toml, connection.local.json, projects, the saved login) are never part of the installer, so an
; upgrade or an uninstall leaves them alone.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{6D1B6F0C-2B6B-4C38-9B58-3E1E5B7A1C21}
AppName=Naucrate GIS
AppVersion={#AppVersion}
AppPublisher=Naucrate GIS contributors
AppPublisherURL=https://github.com/ecam303/naucrateGIS
DefaultDirName={localappdata}\Naucrate GIS
DefaultGroupName=Naucrate GIS
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
OutputDir=Output
OutputBaseFilename=Naucrate-GIS-Setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
LicenseFile=..\LICENSE
UninstallDisplayName=Naucrate GIS
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
#ifexist "..\build\stage\app\img\web3dgis.ico"
SetupIconFile=..\build\stage\app\img\web3dgis.ico
UninstallDisplayIcon={app}\app\img\web3dgis.ico
#endif

[Tasks]
Name: "desktopicon"; Description: "Put a Naucrate GIS icon on the desktop"; GroupDescription: "Shortcuts:"

[Files]
; an upgrade replaces program files but never the person's own files
Source: "..\build\stage\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion; Excludes: "config.toml,connection.local.json,login.bin,update.local.json,project.3dgis.json"

[Icons]
Name: "{autoprograms}\Naucrate GIS"; Filename: "{app}\Start web3dgis.cmd"; WorkingDir: "{app}"; Comment: "Start Naucrate GIS in your browser"
Name: "{autodesktop}\Naucrate GIS"; Filename: "{app}\Start web3dgis.cmd"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\Start web3dgis.cmd"; Description: "Start Naucrate GIS now"; WorkingDir: "{app}"; Flags: postinstall nowait skipifsilent shellexec

[UninstallDelete]
; only what the program itself makes on the side; config.toml, projects and the saved login stay on the computer
Type: filesandordirs; Name: "{app}\__pycache__"
Type: filesandordirs; Name: "{app}\.update-backup"
