# Files web3dgis writes

web3dgis never changes model files or the database. What it remembers lives in a few plain
files, listed here so they can be read, checked, backed up and, if needed, repaired by hand.
All coordinates in them are **absolute** (project CRS, metres, float64), and all paths are
**relative to the project folder**, so a project folder can be moved or copied.

| File | Where | Written when |
|---|---|---|
| `project.3dgis.json` | project folder | Save (Ctrl+S), autosave, and at once for alignments and new projects |
| `alignments.3dgis` | project folder | every *Apply alignment*, undo and re-import |
| `solids/<id>.bin.gz` | project folder | *Save solids as a layer* (volumes) |
| `micro/<id>.jpg` | project folder | Sections: imported picture (micromorphology, petrography or baulk section) |
| `Objects/object_links.json`, `object_annotations.json` | next to `server.py` | linking / annotating object models (shared by all projects) |
| `login.bin` | `%APPDATA%\web3dgis` | *Remember on this computer* in the login box (encrypted, Windows DPAPI) |
| `project.3dgis.lock` | project folder | while a project is open: who has it (`user`, `since`, `beat`, session id); refreshed every 30 s, stale after 150 s; removed when the project is closed |
| `project.3dgis.copy-<who>-<time>.json` | project folder | someone's unsaved work set aside when the file had been changed by somebody else in the meantime (nothing is overwritten) |
| `layers.local.json` | next to `config.toml` | layers added from Project → Tables → *In the database* (schema, table, shape column, label, and which database they belong to); never replaced by an update. The project file keeps the same short description (`dbAdded`), so a colleague on the same database gets them too |
| `.terrain/<zoom>/<column>/<row>.webp` | project folder | the map tiles a regional terrain was made from, kept so they are not fetched again (by you, or by a colleague opening the same folder). Safe to delete: they are fetched again when next needed. |
| `.renders/terrain_<id>.tif` | project folder | regional terrain added in Landscape → Regional terrain: a GeoTIFF DEM in the project's coordinates, made from the Copernicus 30 m map tiles. The raster's entry in `rasters` carries `terrain: { source, name, attribution, zSource, fetched, cell, zoom, tiles, km }` |
| `.renders/<id>.jpg`, `.renders/plan_<id>.png` + `.pgw` | project folder | saved renders of reconstructions; the plan of a reconstruction laid on the site as a raster, with its world file |
| `tables.local.json` | next to `config.toml` | *Describe my tables…* (which table holds the contexts, which column is which); travels in the set-up kit |
| `connection.local.json` | next to `config.toml` | server and database name typed in the connect box (never a password); never in a kit |
| `update.local.json` | next to `config.toml` | the GitHub access token for Updates; in a kit only if the sharer ticks *Include the update access token*; a colleague's own token is never replaced |
| `snapshot.local.sqlite` | next to `config.toml` | the offline copy of the database; never in a kit |

**Kept in the browser, not in any file of the project** (so they are personal and never travel with a shared project): the camera, shown groups and hidden models of a project (`naucrate.view.<folder>`), the name shown in the lock (`naucrate.userName`), light mode (`naucrate.light`), folder access (per browser), the scope and display preferences (`web3dgis.*`).

## `project.3dgis.json`

JSON with `"format": "web3dgis-project"` and `"version": 1`. Later versions only **add**
optional fields; an older file is filled with defaults when opened (`project.js validate`),
so every project made since v0.1 still opens. A file written by a newer format version is
refused with a message rather than misread.

| Field | Default | Meaning | Since |
|---|---|---|---|
| `format`, `version` | `"web3dgis-project"`, `1` | file type and format version | v0.1 |
| `name` | folder name | project name (title bar, layouts) | v0.1 |
| `savedAt` | `null` | time of the last save | v0.1 |
| `crs` | `32635` | WGS 84 / UTM 35N; heights EGM2008 (not transformed) | v0.1–0.3 |
| `origin` | `null` | [E, N, Z] site origin, set by the first model loaded | v0.1–0.3 |
| `naming` | `{ ...DEFAULT_NAMING }` | folder layout + model name -> database key rule | v0.1–0.3 |
| `joinLayer` | `null` | DB layer describing each model (e.g. contexts) | v0.1–0.3 |
| `joinField` | `null` | its column whose values equal the OBJ file name stems | v0.1–0.3 |
| `groups` | `{}` | dir -> { visible, opacity, offset } | v0.1–0.3 |
| `hiddenModels` | `[]` | model paths switched off individually | v0.1–0.3 |
| `queries` | `[]` | { id, name, layer, conditions, mode, color, visible, size, linkField } | v0.1–0.3 |
| `bookmarks` | `[]` | { name, position:[E,N,Z], target:[E,N,Z] } | v0.1–0.3 |
| `measurements` | `[]` | { a:[E,N,Z], b:[E,N,Z] } | v0.1–0.3 |
| `section` | `null` | { a, b, flip, thickness } | v0.1–0.3 |
| `camera` | `null` | { position, target } | v0.1–0.3 |
| `words` | `{}` | your own words for a context, the excavated part of one, a find, a bag and a bulk find, each with its plural: `{ context: 'locus', contexts: 'loci', find: 'artefact', finds: 'artefacts' }`. Only the words that differ from the installation's (`[profile.terms]`) are kept; put in use when the project opens |
| `photos` | `{ dirs: [] }` | photo folders outside the project folder for the photo register (see [LINKING.md](LINKING.md)): `[{ key, name }]`. The folder itself is remembered by the browser under `key`; the register is a table linked as kind `photo` |
| `links` | `[]` | linked data (see [LINKING.md](LINKING.md)): `{ id, tableId, kind, map: { role: column }, parent }`, which table holds which kind of record, which column plays which role, and which table it belongs to | v0.9.19 |
| `crops` | `{}` | model path -> [cut, ...] (see crop.js); OBJ files untouched | v0.4 |
| `bulk` | `[]` | bulk-finds layers (see Bulk finds tab) | v0.4 |
| `trenchView` | `{}` | trench code -> 'list' \| 'matrix' | v0.5 |
| `spaces` | `{}` | trench code -> [{ id, name, contexts: [uuid, ...] }] | v0.5 |
| `matrixFlip` | `{}` | trench code -> true / false (absent = automatic check) | v0.5 |
| `matrixStructures` | `{}` | trench code -> 'own' (default) \| 'inline' \| 'hidden' | v0.5 |
| `trenchShow` | `{}` | trench code -> shown? (absent: on when it has models) | v0.5 |
| `matrixAll` | `{}` | trench code -> false = only contexts that have a model | v0.5 |
| `asuLink` | `null` | { layer, field, template }: ASU of "..asu2a" models | v0.5 |
| `labels` | `{ on: true, models: false, layers: {}, moved: {} }` | layers: query id -> column; moved: label id -> [E, N, Z] | v0.6.1 |
| `modelKeys` | `{}` | model path -> context key linked by hand (e.g. "V/27") | v0.6.1 |
| `transforms` | `{}` | model path -> { m: 4x4 absolute->absolute, ref, pairs, rms, scale, mode, at } (align.js) | v0.7 |
| `savedSections` | `[]` | { name, section, camera }: section views to reopen | v0.7 |
| `matrixPhase` | `{ mode: 'colour', colors: {} }` | Phase colouring of the Harris matrix: mode colour / lines / both / off; phase label -> colour | v0.9.12 |
| `matrixEdits` | `{}` | trench -> [{ a, b, rel: 'above' \| 'same' \| 'none' }]: relationships set by hand | v0.7.1 |
| `removedModels` | `[]` | model paths left out of this project (files not deleted) | v0.7.1 |
| `knownPoints` | `[]` | { name, E, N, Z }: surveyed targets for Edit → Align → known points | v0.7.1 |
| `geomEdits` | `[]` | the fix list: corrected geometries (Edit → Edit geometry), exported as SQL / CSV | v0.8 |
| `linkedModels` | `[]` | { key, subdir }: model folders linked in place (not copied); handle kept in IndexedDB under key | v0.8 |
| `bulkQueue` | `[]` | model paths brought in with Bulk import, waiting to be aligned / divided | v0.8 |
| `divideParts` | `{}` | original model path -> [paths of the parts saved from it] (Edit → Crop / divide) | v0.8 |
| `architecture` | `{ items: {}, attrib: true, fade: 1 }` | reconstructions: model path → { title, phase, trench, building, author, date, sources, notes } Segments also carry `links` (Structures / contexts: `{ uuid, id, title, type }`). `matrix`: `{ edges: [{ a, b, k }], phaseOrder: [], order: [] (segment ids, left to right within rows, set by dragging), mode }` for the architectural Harris matrix (k: later, abuts, cuts, fills, same; a is above b). | v0.9.12 |
| `micro` | `{ slabs: [] }` | micromorphology samples: name, context, picture, outline, place on the face (p0, normal, right, roll, w, h, t, depth, recess), notes, pins, measures, annotations, `pxPerMm` (scale bar set by hand), `fileScale` (scale read from the TIFF: `geo` from a GeoTIFF, `dpi` from the resolution tag; each `{ pxPerMm, how }`) | v0.9.12 |
| `solidLayers` | `[]` | saved volume solids: { id, name, items, style…, file } (geometry in solids/<id>.bin.gz) | v0.8 |
| `localLayers` | `{}` | shapefile layers: query id -> { features } (GeoJSON-like, with Z); see Project → Shapes | v0.8 |
| `rasters` | `[]` | { id, name, rel \| handle key, kind, visible, opacity, z, onDem, offsetZ, detail } | v0.8 |
| `modelTrench` | `{}` | model path -> trench code set by hand (Reassign; '' = no trench) | v0.9 |
| `modelOpacity` | `{}` | model path -> 0..1 (per-model opacity slider) | v0.9 |
| `divideDone` | `{}` | original model path -> [context numbers already saved as parts] | v0.9.8 |
| `database` | `'server'` | 'server' = uses the project database \| 'none' = a 3D GIS of own files only | v0.9.10 |
| `changelog` | `[]` | { at (ISO time), by, action, detail }: everything done to the project (Change log) | v0.9.10 |
| `tables` | `[]` | the table library: `{ id, name, source, columns, rows, key }`; a table copied from the database also has `db: { schema, table }` for *Update from the database* | v0.9.19, v0.9.40 |
| `dbAdded` | `[]` | layers added from the list of database tables: `{ name, schema, table, geom, label }`; registered with the server again when the project opens | v0.9.40 |
| `treeOrder` | `{}` | your own order of the groups in the Models list: `"<grouping>\|<parent group>" -> [names]` | v0.9.48 |
| `hiddenGroups` | `[]` | groups hidden from the project (right-click a group): `{ key, name, trenches, paths }`; their models are also in `removedModels` | v0.9.48 |
| on a layer in `queries`: `screenSize` | none | the radius of the layer's point markers in pixels, kept the same on screen at any zoom (set automatically for a points layer more than 2 km across; Symbology → *Same size on screen*). Without it, `size` is the radius in metres. | v0.9.59 |
| on a layer in `queries`: `landscape` | none | a distribution layer made in the Landscape tab: `{ what, level, phase, src, cat }` | v0.9.58 |
| on a layer in `queries`: `gazetteer` | none | a layer of known sites: `{ name, ref, link }` (the columns), `by` (`near` or `column`), `radius`, `column`, `msg`. Its features carry `in_project`. | v0.9.58 |
| `shapeGroups` | `{}` | groups of the layer lists: `collapsed` (folded groups) and `empty` (`<list> -> [paths]`, groups that hold nothing yet). A layer's own group is `queries[].group`, a path `Group › Sub-group` | v0.9.x, v0.9.51 |
| `rasterGroups` | `{ empty: [], collapsed: {} }` | the same for rasters; a raster's own group is `rasters[].group`. The order of `rasters` is the order shown (drag to reorder) | v0.9.51 |
| `rasters[].ikaros` | none | hosted copy: `{ uuid }` of a raster added *From IKAROS…*. The project keeps only this id and reads the raster again when it opens in the hosted copy; the desktop version shows such a raster as an error (it has no IKAROS sign-in) | Dec 2026 |
| `fullRes` | `[]` | model paths loaded with the largest texture and full triangle detail | v0.9.26 |

Fields added to existing records since 0.9.40: in `rasters[]`, `flat` (put flat by choice, so not laid on a DEM by itself),
`plan` (the plan of a reconstruction), `derived` (a recipe, for example `{ op: 'cliprast', from, clip }` for a crop) and
`xform.dz` (a height correction); in `queries[]`, `viewshed` (viewpoint, eye height, radius and result of a viewshed layer),
`los` (the *Lines of sight* layer) and `annot` (the Annotations layer); in `settings`, `visibleAuto` (the memory limit is
worked out per computer; `visibleMB` is then that computer's value, and 999999 means no limit).

Kept in the browser, per computer, not in the project: tab order, shown tabs, Simple mode, small buttons and the hidden
tool ribbon (`naucrate.tabOrder`, `naucrate.tabsOff`, `naucrate.simple`, `naucrate.tabsSmall`, `naucrate.ribbonHidden`),
Light mode (`naucrate.light`), hidden panels per tab (`web3dgis.panels`), the grouping of the Models list
(`web3dgis.treeGroup`).

Some fields are only present once used (for example `defaultsApplied`, `hideEmptyTrenches`,
`cfgMatrix`); runtime-only flags such as `isNew` are not meaningful in the file.

### Cuts (`crops[path]`)

A list applied in order to the model's full triangle list (keep = intersect, remove = subtract):

```json
{ "kind": "lasso", "m": [16 numbers], "poly": [[x, y], ...], "mode": "keep" }
{ "kind": "plan",  "polys": [[[[E, N], ...], hole...], ...],   "mode": "remove" }
```

* `lasso`: `m` = projection × view × translate(−origin) of the camera when the lasso was drawn,
  applied to absolute coordinates; `poly` in normalised device coordinates. A triangle is
  inside when its centre projects inside `poly` (cut along the line of sight).
* `plan`: polygons in absolute E, N; a triangle is inside when its centre's E, N lies inside
  an outer ring and outside its holes, whatever its height.

### Alignments (`transforms[path]`)

```json
{ "m": [16 numbers, column-major, absolute → absolute; includes any earlier alignment],
  "ref": "path of the reference model, or 'known points'",
  "rms": 0.0042, "scale": 1, "mode": "rigid | similarity | vertical",
  "pairs": [{ "name": "T12 (known points only)", "to": [E,N,Z], "from": [E,N,Z], "residual": 0.003 }, ...],
  "at": "2026-11-17T14:02:11Z" }
```

### Change log entries (`changelog[]`)

```json
{ "at": "2026-11-17T16:12:03.512Z", "by": "R. Campbell", "action": "align", "detail": "TrenchQ/86a/Q_86a.obj (RMS 3.1 mm, to QEoS2026)" }
```

Actions recorded: `project created`, `align`, `alignment undo`, `alignment re-import`,
`alignment relink`, `cut: keep inside`, `cut: remove inside`, `cut undone`, `all cuts removed`,
`part saved`, `linked to context`, `context link removed`, `reassigned`,
`model removed from project`, `model restored`, `remove original`, `bulk import`,
`re-import`, `relink`, `geometry fix`, `shapes added`, `raster added`, `find density`,
`layout export`, `database connected`. `by` is the name set in the Change log pane on that
computer, else the database login.

## `alignments.3dgis`

A second, independent record of every alignment, so an alignment survives the project file
being replaced or lost:

```json
{ "version": 1, "models": {
    "TrenchQ/86b87a/Q_86b87a.obj": {
      "current": { "m": [...], "ref": "...", "rms": 0.003, "mode": "rigid" },
      "history": [ { "action": "apply", "at": "...", "m": [...], "ref": "...", "rms": 0.003, "mode": "rigid" },
                   { "action": "undo",  "at": "..." } ] } } }
```

When a project is opened, a model with no alignment in the project file but a `current` one
here gets it back (a message says so). `current: null` (after an undo) is not restored.

## A project kept in IKAROS (hosted copy)

The hosted copy can save a project in IKAROS's database instead of a folder (*Save to IKAROS…*). What is stored is
the same content as `project.3dgis.json`, in one row, with a name, a description, the owner and whether it is shared.
Nothing of it is written to disk: there is no `alignments.3dgis`, no `.renders/` and no lock file, and the 3D models
stay where they are. A project is refused above 15 MB. The personal view (camera, shown groups) stays in the browser.
In memory it is a project with no folder whose folder object carries `remote` (the row it is kept in); that is not part of the saved content.

## Changing the format

Add new fields to `newProject()` in `app/js/project.js` with a comment naming the version,
keep old fields readable, record the change in `CHANGELOG.md`, and add a row to the table
above. Raise `VERSION` in `project.js` only for a change old versions cannot ignore.
