# Developing web3dgis

How the code is run, tested, versioned and recorded. The rule that holds it together:
**every change leaves three traces**: a line in [CHANGELOG.md](../CHANGELOG.md), a test that
checks it, and (for anything structural) an update to [ARCHITECTURE.md](ARCHITECTURE.md) or
[PROJECT_FILES.md](PROJECT_FILES.md).

## Run it from the source

Requirements: Python 3.11+, Chrome or Edge, and (optional) a PostgreSQL/PostGIS database.

```powershell
py -m pip install "psycopg[binary]"
copy config.example.toml config.toml      # no database yet: connect yours in the program (Database -> Database connection...), or edit the [database] block
py server.py                              # opens http://127.0.0.1:8765
```

There is no build step: the browser loads the ES modules in `app/js/` directly, so a change
is visible after a hard refresh (Ctrl+F5). `py server.py --check` tests every layer and
lookup in `config.toml` against the database.

## Tests

Browser tests drive the real app in headless Chrome with [Playwright](https://playwright.dev/python/),
one file per feature (`tests/v0121_newproject_test.py` and so on). Each prints `PASS` / `FAIL`
per check and `n/m passed` at the end.

```bash
pip install playwright && playwright install chrome
# 1. a PostGIS test database (Keros-like structure) on port 5433:
createdb -p 5433 keros_demo && psql -p 5433 -d keros_demo -f tests/fixtures/keros_demo.sql
# 2. the server with the test configuration:
python server.py --config tests/fixtures/test_config.toml --no-browser &
# 3. one test, or all of them:
python tests/v0114_health_test.py
```

`tests/start_test_stack.sh` does steps 1–2 on the development machine. Test model folders are
served from `app/__testdata*/` and are not in Git (too large, and real excavation models). The database
dump `tests/fixtures/keros_demo.sql` **is** in the (private) repository, because the tests on GitHub need
it; it follows the structure of the Keros database and has not been checked for real excavation data, so
it must be checked or replaced by made-up data before anything is made public (see *Public and private*
below).

On GitHub, `.github/workflows/tests.yml` runs the Node tests on every push and pull request, in one short job.
The browser tests (`tests/ci_run.sh`, split into three parts that run side by side, `SHARD=i/3`, each on its own
machine with its own test database and server: about 8 minutes instead of 18) cost about 25 of the
organisation's Actions minutes a run (about 50 before they drew with Mesa's lavapipe instead of SwiftShader: see
`TEST_GL` in `tests/ci_run.sh`), so they run only on a pull request that is ready for review (not a draft) and
changes more than documentation, and by hand (Actions → tests → Run workflow, on any branch). A push to `main` runs
the Node tests only: what a pull request merges has passed the browser tests already; after a direct push to `main`,
run the workflow by hand. A newer push stops the run of an older one. The browser tests are those in `TESTS`, which
need only the committed fixtures and the synthetic project `__testdata14`. A test none of whose checks looks at a 3D model opens `__testdata_empty` instead, a project folder with no models (`NO_MODELS` and `OPENED` in `tests/e2e_test_helpers.py`): opening the models is what a browser test spends most of its time on. Which tests do so, and what every test costs, is in [TEST_AUDIT.md](TEST_AUDIT.md). Tests that open real excavation models
are in `LOCAL_TESTS` and run only where those folders exist (the developer's computer). A new test goes into one
list or the other. A third job, `relaunch-windows`, checks *Relaunch* on Windows, when `server.py`, `updater.py`,
the start scripts or the workflow change.
`sample_data/make_sample_data.py` generates a fully synthetic project and database
(`seed_demo_db.sql`) that the older tests (`e2e_test.py` …) use and anyone can run.

What a new test should do: open a project through the same buttons a user clicks, act, and
check the result in the project state (`window.__web3dgis`) **and** on screen; end with a
"no page errors" check.

## The plain copy for publishing

`python tools/make_vanilla.py` builds the plain ("Vanilla") copy into `../NaucrateGIS-vanilla` and writes
`../NaucrateGIS-vanilla.report.md` beside it. It publishes nothing. What is left out, and why, is the `LEAVE_OUT` list
at the top of the tool; `vanilla/` holds the public copy's own README and changelog. Read the report before anything
goes out: section 3 must be empty, and section 4 lists the files a person should read.

What the server knows about the Keros database lives in `keros_tools.py` (its diagnostic commands, the config
migration, two table names). `server.py` loads it when it is there; the plain copy leaves it out. Anything new that
names a Keros table goes there or into the Keros `config.toml`, never into `server.py`.

## The guide

`docs/guide/` is the guide for users of the plain set-up. When a tab, a button or a tool changes, change its page too.
The pictures are taken by `docs/guide/tools/make_screenshots.py` from a made-up site
(`docs/guide/tools/make_guide_site.py`); the steps are at the end of [the guide's home page](guide/README.md).
`node docs/guide/tools/check_guide.mjs` checks that every tab has a page and every link resolves. These scripts live
beside the guide, not in `tests/`, so that a change to the guide stays a documents-only change on GitHub.

## Versions

`MAJOR.MINOR.PATCH`, kept in [VERSION](../VERSION) and `CITATION.cff` (with its `date-released`). The label in the
program is filled in from `VERSION` by the server, and the README points to `VERSION`, so neither is edited by hand.

* Until the first public release the major number stays **0**.
* **MINOR** (0.9 → 0.10): a group of new tools, or a change to the project file that older
  versions cannot read.
* **PATCH** (0.9.9 → 0.9.10): new features and fixes delivered together, project files stay
  compatible.
* **1.0.0**: the first public, citable release (with a DOI from Zenodo).

The project file has its own format number (`project.js VERSION`), raised only when an older
viewer could misread a newer file; new optional fields do not raise it.

## Recording changes

1. **While working**: add a line under `## [Unreleased]` in `CHANGELOG.md` for every change a
   user would notice: what it does, where to find it, and its limits. Fixes say what was wrong.
2. **Methods** are written where they live: a comment block at the top of the function or
   module says what is computed and why (formulas, thresholds, units), e.g. `heatmap.js`,
   `modelmanager.updateLod`, `crop.js`. Larger methods are summarised in ARCHITECTURE.md §6.
3. **Design decisions** that would be argued about later (a library, a data format, a trade-off)
   get a short record in `docs/decisions/` (next number, *Context – Decision – Consequences*).
4. **Releasing**: rename `[Unreleased]` to `[x.y.z] – YYYY-MM-DD`, set the version in the four
   places above, commit, tag `vx.y.z`.
5. **In the app**, the project's own *Change log* (Project tab) records what a user did to a
   project (alignments, cuts, links…). That is data history, separate from this code history.

## Git workflow

* `main` always runs and passes its tests.
* Work on a branch per feature (`feature/time-slider`, `fix/polygon-select-walls`), merge into
  `main` when its test passes; small fixes may go straight to `main`.
* Commit messages: one short line in the imperative (*Add find density heatmap*), a blank
  line, then what and why if not obvious. Reference the CHANGELOG line, not the other way round.
* Tags: `v0.9.10`, one per release; GitHub/GitLab releases copy the CHANGELOG section.

## Public and private

| Kept out of the public repository (`.gitignore`) | Why | To publish later |
|---|---|---|
| `config.toml` | your own settings | `config.example.toml` (the Keros setup with a read-only user, as a documented example) and `config.minimal.toml` are public |
| Keros / Ikaros logos and the icons made from them | owned by the Keros Project and its partners | remove their lines from `.gitignore` once the owners agree |
| `app/__testdata*` | test models: real excavation data, and large | stay private; the public tests use the synthetic `__testdata14` |
| (in the private repository, not to be published as it is) `tests/fixtures/keros_demo.sql`, `config.keros.example.toml`, `keros_extra_bulk.toml`, `tools/keros_*.py` | the dump may contain real excavation data; the configuration lays out the structure and address of the Keros database, which is not ours alone to publish | check the dump or replace it with made-up data; agree with the database's maintainer what of the configuration may be public |

## Panels: every view can hide its side panels

Standing rule: **in every tab and module, present and future, the panels around the main
picture can be hidden and shown**, so that the model, the matrix or the table can have the
whole window on any screen. It is one mechanism, `app/js/panels.js`, with the same buttons and
keys everywhere: key **1** left panel (list; Layers column in the main views), key **2** right panel
(details; tool pane in the main views), key **0** all of them (focus mode); choices are remembered
per tab in `localStorage` (`web3dgis.panels`).

To add a new tab or module:

1. Build it as a `.gallery` (three columns: list | main view | details, as Objects,
   Micromorphology and Architecture are) and call `registerGallery(element, 'key')` once in
   `main.js` (its parts are in `app/js/main/`, see ARCHITECTURE.md). The buttons, keys, memory and resizing then come for free.
2. If the view has a different shape, give each of its side panels a hide / show button, wire the
   keys 1 / 2 / 0 through `panels.js`, and remember the state in the same place.
3. **Controls laid over a view never overlap**: when there is not room side by side, a toolbar wraps onto a
   new line (`flex-wrap: wrap`, with a `max-width`), and the panel buttons shrink to icons in a narrow
   view. This holds for every overlay in every tab and module, at any window width.
4. Anything bigger than its window must scroll (`overflow: auto`, and `min-width: 0` /
   `min-height: 0` on flex and grid children), never be cut off.
5. Add the tab to `tests/v0143_panels_test.py` (it fails when a `.gallery` appears that it does not
   know).

## Code conventions

* Plain ES modules, no framework, no build step; three.js from `app/vendor/`.
* Every source file starts with `SPDX-License-Identifier: GPL-3.0-or-later`.
* UI text is plain English for non-specialists: say what happens and what does not
  (*"The file is not deleted"*).
* Nothing may write to model files or the database; new outputs are new files.

## Words in texts: context, sub-unit, find, bag, bulk find

A project can choose what it calls a context, the excavated part of one, a find, a bag of finds and a find collected in a bag (*Settings → Your words*; kept in the project file). So a text of the page never writes those words itself:

| Where the text is | Write | Example |
|---|---|---|
| In code, written when it is shown | `T.context`, `T.contexts`, `T.Context`, `T.Contexts`, `T.aContext`, `T.AContext` (the same for `unit`, `find`, `bag` and `bulk`; `T.Bulks` is "Bulk finds") | `` `No ${T.context} is selected` `` |
| In code, counted | choose the word, do not add an "s" | `` `${n} ${n === 1 ? T.find : T.finds}` `` |
| In `index.html` | a token | `title="Volume of {aContext}"` |
| In code, fixed at start-up (a list of topics, a table of labels at the top of a file) | a token, and `say()` where it is shown; or a getter | `say(HINTS[mode])`, `get label() { return T.Context; }` |
| Built once and kept (a dialog made at start-up) | tokens, then `applyProfile(element)` | `describe.js`, `micro.js` |
| A label or pop-up title in `config.toml` | `{word:Contexts}`, `{word:find}` … | `profiles/starter.toml` |

Why it matters: the words change while the page is open (a project is opened, the words are changed in Settings). A text that kept a copy of the word at start-up stays wrong; a text that reads `T` when it is written is right the next time it is drawn.

* **Not changed:** names of tables, columns, layer ids and anything compared in code (`'context'` as a key stays a key); "find" as a verb.
* **A local variable called `T`** (a transform, a trench code) hides the words: there `T.context` gives "undefined" and nothing warns. Write `TW.context` in such a function (the same object under a second name). `node tools/words_scope.mjs` lists such places; it needs `npm install --no-save acorn acorn-walk` and is run by hand, because the program and its tests use no JavaScript packages.
* `tests/v0337_your_words.py` opens every tab with other words and fails when a text on show still says "context" or "find". It sees only what is on show when a tab opens, not every pane, pop-up and message.

## Sources and citations

Keep [SOURCES.md](SOURCES.md) current: before each commit, check that anything new (a method, a formula, a data table, a library, a snippet) has a source line there and a "Source" note in its file header, and that bundled code has its licence in `app/vendor/` and a row in `THIRD_PARTY_NOTICES.md`. `CITATION.cff` is how others cite web3dgis itself.
