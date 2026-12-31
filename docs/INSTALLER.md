# The installer (Naucrate-GIS-Setup.exe)

For people who do not want to install Python first. One file, double-click, Next, Next, Finish.

```
   GitHub (Actions)                         your colleague's computer
  ┌─────────────────────────┐              ┌───────────────────────────────────────────┐
  │ program files           │              │ %LocalAppData%\Naucrate GIS\               │
  │ + private Python 3.12   │  ──.exe──►   │   Start web3dgis.cmd  (the Start-menu icon)│
  │ + psycopg, openpyxl     │              │   python\ (private, touches nothing else)  │
  │ wrapped by Inno Setup   │              │   config.toml, projects, saved login (yours)│
  └─────────────────────────┘              └───────────────────────────────────────────┘
```

* It installs for the current Windows user only: **no administrator rights**, and any Python already on the computer is
  left alone. The program lives in a folder the person may write to, so config.toml, projects and **Settings → Updates →
  Update Naucrate GIS** keep working exactly as before.
* The installer never contains `config.toml`, the saved login or projects. An upgrade (running a newer installer over the
  old one) and an uninstall both leave those files in place. The first start makes `config.toml` from `config.example.toml`.
* `Start web3dgis.cmd` uses the private Python when the `python` folder is next to it, otherwise it looks for one on the
  computer as before. So the same repository serves both ways of installing.

## Building it

*Actions → installer → Run workflow* (or push a version tag such as `v0.9.18`; the .exe is then attached to that release).
The finished file is in the run's **Artifacts**. The workflow checks that the bundled Python starts and finds its packages
before it builds, so a broken build stops with a readable message instead of producing a broken installer.

**Unsigned:** Windows SmartScreen may say "Windows protected your PC" the first time (More info, Run anyway), because the
file is not signed with a paid code-signing certificate. If the project later gets a certificate, one extra step in the
workflow signs the file.
