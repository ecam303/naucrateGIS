# How web3dgis is built

This document explains how web3dgis works inside: its parts, how data moves between them,
and the methods behind the main tools, with the file and function where each lives. It is
written for whoever maintains or extends the code (including future-you), and for readers
of a paper who want to know what a number on screen means. What changed when is in
[CHANGELOG.md](../CHANGELOG.md); why the main choices were made is in [decisions/](decisions/).

Version described: **0.9.10**.

## 1. The big picture

```
 ┌──────────────────────────── your computer ────────────────────────────┐        ┌───────────────┐
 │  Browser (Chrome / Edge)                                              │        │  PostgreSQL   │
 │  ┌────────────────────────────────────────────────────────────┐      │        │  + PostGIS    │
 │  │ app/index.html + app/js/main.js  (UI, tools, project)      │      │        │  (read-only)  │
 │  │   ├─ modelmanager.js ── worker pool ── objworker.js × N    │      │        └───────▲───────┘
 │  │   │     (parse OBJ, decode textures, reproject)            │      │                │ SQL from
 │  │   ├─ three.js scene (WebGL, render on demand)              │      │                │ config.toml
 │  │   └─ api.js ──── HTTP JSON ────────────┐                   │      │                │ only
 │  └────────────────────────────────────────┼───────────────────┘      │                │
 │        ▲ File System Access API           ▼                          │                │
 │  model folders, project file       server.py (127.0.0.1:8765) ───────┼────────────────┘
 │  (never uploaded)                  static files + read-only API      │
 └───────────────────────────────────────────────────────────────────────┘
```

Three pieces:

1. **The web app** (`app/`): plain ES modules, no build step, three.js r170 bundled in
   `app/vendor/`. Everything visual and every analysis runs here, on the user's own CPU
   cores and GPU.
2. **The local server** (`server.py`, Python 3.11+, one dependency: `psycopg`): serves the
   app and answers a small JSON API by running the read-only SQL written in `config.toml`.
   It listens on 127.0.0.1 only. The browser never sends SQL.
3. **The database** (PostgreSQL/PostGIS, e.g. the Keros CIF). Optional: a project can be a
   3D GIS of the user's own files only (`project.database = 'none'`).

### Principles that shape the code

| Principle | Consequence in the code |
|---|---|
| **Heavy work on the user's machine** | Models are read from disk by the browser and parsed in Web Workers; only records cross the network. |
| **Nothing is ever overwritten** | Cuts, alignments, context links, geometry fixes are stored in the project and *replayed* on load (`crop.js applyCuts`, `project.transforms`). Exports always write new files. |
| **Read-only database** | Every session is opened `default_transaction_read_only`; queries come only from `config.toml`; values are bound parameters. Geometry fixes leave as a reviewed SQL file. |
| **Absolute coordinates in files, local in the GPU** | Projects store float64 UTM coordinates; the scene works relative to a rounded site origin so float32 GPU maths keeps sub-mm precision (§3). |
| **Render on demand** | The scene is redrawn only when something changes (`requestRender`); idle = no GPU use. |
| **Plain files, portable projects** | A project is a folder with `project.3dgis.json`; paths are relative so the folder can move. |

## 2. Module map

| File | Responsibility | Key entry points |
|---|---|---|
| `app/js/main.js` | The application: UI wiring, tools, project open / save, database layers, pop-ups, all panes | `openFolder`, `applyProject`, `save`, `snapshot`, `buildFeatures`, `setTool`, `openPane` |
| `app/js/modelmanager.js` | Model index, load queue, worker pool, GPU memory budget, styling, detail by distance | `index`, `setVisible`, `updateLod`, `lodFull`, `setTint`, `stats` |
| `app/js/objworker.js` | Web Worker: streaming OBJ/MTL parse, vertex welding, origin shift, sidecars (`.wld3`, `.prj`, offsets), texture decode and downscale, preview simplification | message `load` |
| `app/js/formats.js` | DAE / FBX / glTF / PLY / STL through three.js loaders, converted to OBJ in memory so they load like OBJs | `convertToOBJ` |
| `app/js/fsaccess.js` | Folders: scan, read, write (File System Access API, fallback for Firefox), linked folders, remembered handles (IndexedDB) | `scanHandle`, `linkFolder`, `linkParent`, `relinkHandle` |
| `app/js/panels.js` | Hide / show the side panels of every view (keys 1, 2, 0; buttons; remembered per tab): `registerGallery` for three-column tabs, `initAppPanels` for the Layers column and tool pane. The rule for new tabs is in DEVELOPMENT.md | `registerGallery`, `initAppPanels` |
| `app/js/ctxcolour.js` | Colour items by any column of their context: `colourBy` (text → one colour per value, numbers → classes, legend) and `fieldNames` (which columns are worth offering). Used by volume solids and Symbology | `colourBy`, `fieldNames` |
| `xform.js` | Georeference a layer or raster: reproject (EPSG / .prj), move / turn / scale (typed or dragged), control points fitted by a chosen method (Shift, Linear, Helmert, Polynomial 1 / 2 / 3, Projective, Thin plate spline), height offsets. Spec saved as `q.xform` / `raster.xform`. | `colourBy`, `fieldNames` |
| `contours.js` | Contour lines from a DEM (marching squares, edge-keyed joining, Chaikin smoothing, minimum length). Pure functions, no DOM. |
| `geotools.js` | Vector tools (buffer, clip, dissolve, centroids, point counts, area / length) and raster tools (slope, aspect, hillshade, clip DEM, zonal statistics, difference). Pure functions on project coordinates; geometry operations from `vendor/turf.mjs`. |
| `app/js/architecture.js` | Architecture gallery: list by island / trench, details, polygon layers, segment list, attribution (`{reconstruction}`); reconstructions in `project.architecture.items`, segments in `.regions`; End of Season models shown together (Multi view) in `.eosGroups`, each model's own see-through in `.eosOpacity`, models switched off in the viewer in `.eosOff` (the base too: it stays the base, its paint is kept) (`[[path, path], …]`: choosing any member shows all; a segment's paint is stored per model part in `region.faces`, and `ArchView.persist` rewrites only the parts on show and never erases paint that could not be applied because the model's triangle count changed) | `showArchTab`, `addModels`, `setFade`, `attributionText`, `splitByPolygons` (Structure polygons from the `structure_polygons` layer of the configuration) |
| `app/js/archview.js` | The Architecture viewer: own renderer drawing copies of site models; lasso / brush segmentation of the EoS model (depth-buffer visibility, uniform grid), slicing a painted segment by cut lines, `splitRegion` (share a segment's triangles between polygons), overlay meshes sharing the model's vertex buffer, ranges saved per model part | `ArchView` (`setModels`, `lassoTriangles`, `brushTriangles`, `persist`) |
| `app/js/recon.js` | Reconstruction builder engine: wall footprint from a segment's points (PCA; the trend of z along the wall is fitted by `slopeFit`, giving the wall a `slope` so it follows sloping ground: boxes are sheared by `slope × u`, `zShift`, `wallTopMax`, `wallBaseMin`) or traced from the plan, `moveWall` (slide a straight, arc or path wall in plan: path pieces are rebuilt, not edited in place, because `legsOf` caches per legs array), slicing into straight and curved (arc) wall pieces, or a single joined `path` wall (`wallAlongPath`: `legs` of straight and arc pieces, mitred swept mesh, u = arc length, `pts` kept so *Continue wall* can re-fit), walls with doors / windows / niches as split boxes (no booleans), slab stairs (`stair` elements between two host walls, straight, arc or path: `stairGuide` pairs the centre line of wall A with the nearest point on wall B along the stretch where they face each other, giving a midline with the two inner wall faces; the stair keeps `dir`, `zFoot`, `zTop`, `tread`, `rise`, optional `from`/`to` extent and `pres` preserved slab points, and `stairSlabs` lays the slabs out along that midline every time, so a stair follows its walls and turns with them; `stairFit` gives tread and rise from preserved slabs; 0.9.29 stairs with `ang` are migrated by `stairDir`), flat and gable roofs, volumes, OBJ + MTL + GLB export. Pure functions; recipes in `project.architecture.builds` (decision 0011). |
| `app/js/reconbuild.js` | The "Build a reconstruction" section of the Architecture tab: Create / Edit layout (layers, tools, info panels), height / length / turn / opening drag handles with live readout, slice tool, roofs over ticked walls, site view at an adjustable transparency, OBJ and GLB export. |
| `app/js/sectionlayout.js` | Sections: the numbered layout image (pins, detailed views, polygons and lines; list beside, insets below, scale bar) and the picture-only export |
| `app/js/micro.js` | Sections tab (kinds `thin`, `petro`, `section`; was Micromorphology): records in `project.micro.slabs`, pictures in `micro/`, the tab (2D picture viewer: measure, scale, pins, outline), the placement pane, fit by clicking | `rebuildSlabs`, `fitClick`, `importImage`, `scaleOf` |
| `app/js/slab.js` | Slab geometry (flush face pushed in by *depth*, body, recess walls) and the two fits (2 or 4 corners) | `buildSlab`, `recessBox`, `fitTwoCorners`, `fitFourCorners` |
| `app/js/recess.js` | Shader patch: the model is not drawn inside up to 8 oriented boxes (non-destructive; the pick materials are not patched so a click goes through the hole) | `patchMaterial`, `setRecesses` |
| `app/js/modelnames.js` | Folder layouts and the model name → database key rule (`34b35a` → `P/35`) | `describeModel`, `applyKeyRule` |
| `app/js/project.js` | Project file format, defaults, forward-compatible loading | `newProject`, `validate` |
| `app/js/api.js` | Calls to the local server | `api.*` |
| `app/js/picking.js` | GPU picking (ID colours) for models, points, lines | `pickMesh`, `pickPoint`, `pickLine` |
| `app/js/crop.js` | Non-destructive cuts (lasso and plan polygon), cropped / aligned OBJ export | `makeCut`, `makePlanCut`, `applyCuts`, `absMatrix` |
| `app/js/cutmath.js` | Which triangles the cuts keep (no three.js: also run on each tile of a streamed model, and in Node) | `keptIndex`, `insidePlan` |
| `app/js/align.js` | Alignment fit (Horn), split view, loupe, known-point CSV reader | `solveAlignment`, `localMatrix`, `parseKnownPoints` |
| `app/js/drape.js` | Height sampler: the model surface seen from above, for draping and volumes | `heightSampler` |
| `app/js/volume.js` | Height-field volume, polygon tests | `heightFieldVolume`, `inPolygon` |
| `app/js/heatmap.js` | Find density (Gaussian kernel density) at model vertices | `vertexDensity`, `nearestNeighbourMedian` |
| `app/js/fills.js` | Filled polygons and dot-density points on the surface | `buildFillMesh`, `buildDots` |
| `app/js/sectionfill.js` | Section profiles and filled context faces | `sectionProfiles`, `sectionBands` |
| `app/js/symbology.js` | Single / categories / graduated styles, ramps, picture symbols | `classify`, `graduatedClasses`, `rampColor`, `colorOf` |
| `app/js/labels.js` | HTML labels over the 3D view, decluttering, moved labels, drawing into exports | `Labels` (`drawTo`) |
| `app/js/layout.js` | Publication pages (v0.9.14: a layout holds `pages`, each with `items`; `L.items` is a hidden accessor onto the current page; several map items are insets; `jpegsToPdf` writes a page per layout page): legend, scale bar, north arrow, caption, logos | `composeLayout` |
| `app/js/navigator.js` | Orientation navigator (compass ring, orbit, pan, zoom) | `createNavigator` |
| `app/js/scalebar.js` | Scale bar for the 3D view: metres per pixel at the camera target (perspective or orthographic), a round length (1, 2, 5 × 10ⁿ), drawn as a DOM overlay and onto exported JPGs | `createScaleBar`, `metresPerPixel`, `niceLength` |
| `app/js/vectorexport.js` | Export a shapes layer (GeoPackage is written by gpkgwrite.js): GeoJSON, CSV with WKT, shapefile (.shp .shx .dbf .cpg .prj; Z types; ring order) and a stored-zip writer. Pure functions | `toShapefiles`, `toGeoJSON`, `toCSV`, `zipStore` |
| `app/js/palette.js` | Search / command box (Ctrl+K): items are read from the ribbon (tabs, enabled buttons) plus `extra()` (models), scored by word matches | `initPalette`, `score` |
| `app/js/harris.js` | Harris matrix: edges, direction check, levels, spaces | `edgesFrom`, `checkDirection`, `layout`, `suggestSpaces` |
| `app/js/proj.js` | Reprojection: `.prj` reader, Transverse Mercator (Krüger series), datum shifts | `crsFromPrj`, `gridToGrid`, `projectPoint` |
| `app/js/raster.js` | GeoTIFF / world-file rasters, DEM heights | `readRaster`, `demHeightAt` |
| `app/js/shapefile.js`, `gpkg.js`, `csvpoints.js` | The user's own GIS files | |
| `app/js/gpkgwrite.js` | GeoPackage writer (sql.js in memory): one table per geometry kind, standard geometry blobs with Z, typed attribute columns, EPSG in `gpkg_spatial_ref_sys` | `toGeoPackage`, `gpkgBlob` |
| `app/js/main.js` (undo) | Undo of project data: after each `markDirty` (debounced) the keys `queries, localLayers, layouts, micro, bulk` are written out as text and compared; a different state goes on a 30-step list. Undo restores them in place and re-runs only the layers that differ | `undoTrack`, `undoStep`, `undoBaseline` |
| `app/js/recon.js` (parts) | A part is *decorative* (own x, y, z) or *architectural* (`host` = wall or roof id, `u`, `off`, `sill`, `turn`): `hostedPart(e, recipe)` works out the pose from the host each time the group is built | `hostedPart`, `PART_TYPES[].role` |
| `app/js/charts.js` | Chart drawing on a canvas (box, pie, stacked, grouped, lines, heat map) and the statistics: rarefaction, chi-square (`withScale` for sharp pictures) |
| `app/js/chartstab.js` | The Charts tab: data (server bulk sources rolled up ASU → context, or project analyses), controls, chart choice, numbers, PNG / CSV, add to layout |
| `app/js/gallery.js` | Objects tab: single-find models with their records | `loadObjects`, `openObject` |
| `app/js/popup.js` | Pop-up templates (links, IIIF images, filters) | |
| `app/js/dbtables.js`, `db_tables.py` | Project → Tables → *In the database*: the catalogue of the connected database, a page of rows, a table with shapes added as a layer (0.9.40) | `renderDbTablesSection`, `copyTable`; `catalogue`, `rows`, `build_layer` |
| `app/js/landscape.js`, `app/js/terraintiles.js`, `main/10b-landscape.js` | Landscape studies (attestations, places, distribution, comparison, neighbours, known sites); regional terrain from map tiles (tile sums, fetch and keep, grid in the project's coordinates); the pane and the layers | `buildAttestations`, `groupPlaces`, `distribution`, `comparePlaces`, `neighbours`, `markSites`, `loadTerrain` |
| `app/js/ikaros/models.js`, `main/10d-ikaros-models.js` | Hosted copy: 3D models tiled by IKAROS, streamed as 3D Tiles with 3d-tiles-renderer (decision 0014). The pure part (list, URLs, the frame, the plugin that sends the token, versions the URLs and replaces the root transform) is tested in Node; the scene part adds one `TilesRenderer` per model under `ikModelGroup` and updates it in `renderFrame` | `modelsQuery`, `tilesetFrame`, `ikarosTilesPlugin`; `loadIkModel`, `syncIkModels`, `restoreIkModels` |
| `app/js/viewshed.js`, `main/10a-viewshed.js` | Viewshed and line of sight (pure maths; pane, clicks and layers) | `viewshed`, `lineOfSight`, `heightAt` |
| `app/js/wallmeasure.js` | A wall's thickness read from the model under a clicked line | `measureThickness` |
| `app/js/tabprefs.js`, `app/js/helppanel.js` | Tab order, shown tabs, Simple mode, small buttons, the eye; the **?** help panel | `applyOrder`, `applyShown`; `TOPICS`, `findTopics` |
| `app/js/archivepack.js`, `main/21a-archive.js` | Archive package (one zip of open formats) | `buildArchive` |
| `main/11a-crop-raster.js`, `main/22a-annotations.js` | Crop a raster by drawing on the map; the Annotations tab | `rcStart`, `rcFinish`; `annotClick` |
| `updater.py`, `setupkit.py`, `snapshot.py`, `importer.py`, `describe.py` | Update from GitHub and Relaunch; set-up kit; offline copy; spreadsheet import; *Describe my tables* | |
| `server.py` | Local server: static files, read-only API, `--check` and other diagnostics, login | `Handler`, `Database`, `Config` |
| `credentials.py` | Saved database login: Windows DPAPI or system keyring, never plain text | `save`, `load`, `forget` |

**More modules, one line each** (every module, with the source of its methods, is in [SOURCES.md](SOURCES.md)):

| File | Responsibility |
|---|---|
| `backend.js` | Which backend answers the database calls: `local` (`server.py` on this computer, the default) or `ikaros` (the hosted copy, see below); chosen by `backend.json` beside `index.html` |
| `profile.js` | The installation's profile (`[profile]` in `config.toml`): name, logos, words, default grid; what differs between Vanilla and Keros without touching the program |
| `cachestore.js`, `fieldpack.js` | Model cache (parsed models kept in IndexedDB, so a model opens faster the second time); Field models (a chosen set kept in the browser for use away from the model folders) |
| `projectlock.js` | Who is editing a shared project folder: the lock file `project.3dgis.lock`, refreshed every 30 s |
| `relinkwizard.js`, `savedialog.js`, `taskbar.js`, `ticks.js`, `dragpop.js`, `theme.js`, `slow.js` | Relink wizard; *Save as* for every export; processing bar with a percentage; tick boxes everywhere; pop-ups moved by dragging; 3D background colour; *Why is it slow?* (`diagnose` is pure) |
| `calcworker.js` | Runs one heavy, pure geoprocessing function in a Web Worker, so the page stays responsive |
| `tablelib.js`, `tablespane.js`, `tablejoin.js`, `tablequery.js`, `tablerecord.js` | Table library: CSV / Excel / DBF read without a library; the Tables pane; join a table to a shapes layer by key; queries on tables in the browser; a table's row in a pop-up |
| `datalinks.js`, `linkui.js` | Linked data: tables linked to contexts, finds, samples or objects ([LINKING.md](LINKING.md)); the *Link your data* dialog |
| `dbtables.js`, `describe.js` | *In the database*: list and open every table the login can see; *Describe my tables* for a database of your own design |
| `localdb.js`, `sqlexport.js` | *Build a local database*: the Table library as one GeoPackage (SQLite) file; the same as a SQL script |
| `corr.js`, `corrtab.js` | Correlations tab: rank statistics (Spearman, Mann-Whitney), pure; the tab ([CORRELATIONS.md](CORRELATIONS.md)) |
| `lasso.js`, `lassopane.js`, `snap.js` | Lasso: what lies inside a drawn outline and whether it is unusual for its area ([LASSO.md](LASSO.md)); the pane; snapping a cut to a drawn polygon |
| `scatter.js` | Find scatter statistics (clustered, random or even; hot spots), pure |
| `oldstudio.js`, `plansstudio.js`, `plans.js`, `localgrid.js`, `cropmath.js`, `cadread.js`, `entrybox.js`, `worldpick.js` | Plan Studio ([OLD_DATA.md](OLD_DATA.md), [PLANS.md](PLANS.md)): old records into 3D; the plan tools and their calculations; local grids (baseline, offset, level); crop a plan to a polygon; PDF and DWG reading; *click first, then type*; a real-world point taken from recent data |
| `relief.js`, `polygonize.js`, `rasterinfo.js`, `fieldcalc.js`, `tiffwrite.js` | Relief visualisation of a DEM (multi-direction hillshade, sky-view factor, openness, local relief); raster to polygons; raster information panel; field calculator; GeoTIFF writer |
| `profileseries.js`, `profiledlg.js` | Profiles at intervals along a section line (SVG / DXF); its dialog |
| `assets.js` | The assets library of the reconstruction builder (models of pots, doors, hearths…) |

**The parts of `main.js`** (`app/js/main/`, joined in this order):

| Part | Holds |
|---|---|
| `01-scene-state-undo` | imports, the scene, the state, undo |
| `02-tabs-and-panes` | ribbon tabs and the tool pane |
| `03-project-open-save`, `03a-ikaros-projects` | opening, applying and saving a project; the dialogs for projects kept in IKAROS (hosted copy) |
| `04-camera-contents` | camera, the Models list (Contents) |
| `05-harris-matrix` | Harris matrix view |
| `06-database-layers` | database status, layers, queries, the offline copy |
| `07-labels-symbology` | labels and symbology |
| `08-analysis-identify-lasso` | identify, measure, section |
| `09-edit-crop`, `12-edit-geometry`, `13-edit-divide`, `14-edit-align` | the Edit tab: crop, edit geometry, divide into contexts, align |
| `10-rasters-shapes-geotools`, `10a-viewshed`, `10b-landscape`, `10c-raster-tiles` | rasters, shapes and the geo tools; viewshed; the Landscape tab; IKAROS rasters as tiles (hosted copy) |
| `11-draw-tables-shape-editor`, `11a-crop-raster` | drawing shapes, the raster list, the shape editor; crop a raster by drawing |
| `15-bulk-finds` | bulk finds |
| `16-add-models-health` | add 3D files, project health |
| `17-analysis-scatter-density-timeline` | find scatter, find density, Timeline |
| `18-layout` | the layout editor |
| `19-relink` | relink |
| `20-popups` | pop-ups |
| `21-settings-updates`, `21a-archive` | bookmarks, settings, updates; the archive package |
| `22-volumes`, `22a-annotations` | volumes; the Annotations tab |
| `23-results-and-start` | results saved as layers, the test hooks (`window.__web3dgis`), start-up |

### The hosted copy (IKAROS backend)

Since December 2026 the same `app/` also runs as a **hosted copy** inside IKAROS, served by nginx with no `server.py`
(`deploy/`: `Dockerfile`, `nginx.conf`, `docker-compose.ikaros.yml`; `deploy/40-backend-json.sh` writes `backend.json`
at start-up, which switches `backend.js` to `ikaros`). The user signs in with IKAROS's Keycloak; every request goes to
IKAROS's PostgREST with the user's token, so a user reads exactly what they may read in IKAROS. The models are still
read from the user's own disk. The desktop version is unchanged and needs none of this.

| File | Responsibility |
|---|---|
| `ikaros/connect.js`, `ikaros/rest.js` | Sign-in (keycloak-js, Authorization Code with PKCE); requests to PostgREST with the token |
| `ikaros/api.js` | The same calls `api.js` makes to `server.py`, answered from IKAROS |
| `ikaros/keros.js` | The Keros layers and pop-ups as `config.keros.example.toml` defines them, read from IKAROS's `api.*` views |
| `ikaros/places.js`, `ikaros/filters.js` | Outlines and placing (closing, opening, mid-level polygon, then own geometry; finds placed by ASU, context or position); the query builder's conditions worked out in the browser |
| `ikaros/bulk.js` | The twelve bulk sources, totalled in the database with PostgREST aggregates |
| `ikaros/rasters.js`, `ikaros/tiles.js`, `main/10c-raster-tiles.js` | IKAROS's rasters: Cloud-Optimised GeoTIFFs read over HTTP with Range requests; map tiles that sharpen as the camera comes closer |
| `ikaros/projects.js`, `main/03a-ikaros-projects.js` | Projects kept in IKAROS's database instead of a folder (save, open, start project, site default; row-level security in IKAROS decides who may do what) |

The differences between the hosted copy's answers and the desktop Keros config are listed in [CHANGELOG.md](../CHANGELOG.md).

`main.js` is kept as parts since 0.9.36: `app/js/main/NN-name.js`, one per tab or job (scene and state, tabs and panes,
project open / save, Contents, Harris matrix, database layers, symbology, the Analysis and Edit tools, rasters and shapes,
layouts, pop-ups, settings, volumes; 30 files, about 15,800 lines together in December 2026; the table above lists them). They are the sections of ONE script: they share
one scope (about 350 top-level variables and 600 functions that call each other), so they are not separate modules. The
server joins them in file-name order and answers `js/main.js` with the result (`Handler.main_js` in `server.py`); nothing is
generated on disk and there is no build step. Rules: a part is made of whole statements (it must parse by itself); `import`
lines live in the first part only; a new tab's code goes into a new part or, better, into a module of its own that receives
what it needs (as `architecture.js`, `chartstab.js` and `tabprefs.js` do). An error in the browser console names a line of
`main.js`: `python tools/main_line.py N` says which part and line that is. Turning a part into a real module is done one part
at a time, by passing it what it uses instead of sharing the scope.

## 3. Coordinates

* **Project CRS**: EPSG:32635 (WGS 84 / UTM 35N) by default, heights EGM2008 (not transformed).
* **Site origin**: the first model loaded sets `project.origin` (rounded). Workers subtract it
  in **float64 before** writing float32 vertex buffers (`objworker.js`), so a vertex at
  E 370 000 m keeps sub-millimetre precision on the GPU. `toLocal` / `toAbs` in `main.js`
  convert between the two frames; everything saved is absolute.
* **Local grids**: a model with a `.prj` is projected into the project CRS while it loads
  (`proj.js`): exact projection at the model's centre plus the local grid convergence and
  scale, error < 0.01 mm over 100 m. Esri Y-up exports are turned Z-up. Models without a
  `.prj` can take a folder setting.
* **Models tiled by IKAROS** (hosted copy) arrive as (E − E0, N − N0, H) with E0, N0 in the tileset's `extras.ikaros`: the root's
  Earth-centred transform is replaced by the axis turn alone, and the tileset's group sits at (E0, N0, 0) less the site
  origin (`js/ikaros/models.js`, decision 0014).
* **Alignments** are 4 × 4 matrices from absolute to absolute coordinates
  (`project.transforms[path].m`), converted to the local frame with `localMatrix` when applied.
  Cuts are stored in absolute coordinates too, so they stay put when a model is re-aligned.

## 4. Opening a project

1. **Scan** (`fsaccess.js scanHandle`): list files only; no geometry is read. 1,500 models
   index in under a second.
2. **Name → key** (`modelnames.js`): each model's folder / file name gives its trench and
   context key through the project's pattern and template; links set by hand
   (`project.modelKeys`, `modelTrench`) override it.
3. **Index** (`modelmanager.index`): one record per model (path, key, state).
4. **Restore**: linked folders (`linkedModels`, handles from IndexedDB), alignments (also
   from the `alignments.3dgis` backup when the project file lacks them), removed models.
5. **Load on demand**: a model is parsed only when switched on. The manager keeps a queue
   and a pool of workers (CPU cores − 1, between 2 and 6); finished meshes get their cuts
   (`applyCuts`) and transform, then join the scene. Hidden models stay in GPU memory until
   the budget (Settings) is exceeded, oldest released first.
6. **Database layers** are fetched only when ticked (`/api/features/<layer>`), turned into
   instanced spheres (points) or lines / filled polygons, draped where they lack heights.

## 5. Server API (all read-only)

| Endpoint | Returns |
|---|---|
| `GET /api/health` | connection state, database and PostGIS version; `login: true` when a login is needed |
| `GET/POST /api/login` | login box information; try a login (kept in memory, optionally saved encrypted); `forget`; `disconnect` (Close project, tab closed: database requests refused with 503 until `connect`; `hard` drops a typed login at once, otherwise it is held 20 s so a page reload reconnects); `connect` |
| `GET /api/layers`, `/api/defaults`, `/api/trenches` | configured layers, project defaults, trench list |
| `GET /api/features/<layer>` | GeoJSON features, reprojected by PostGIS (`ST_Transform`) to the project CRS |
| `GET /api/record/<layer>/<id>`, `/api/related/…` | one record and its related tables (photos, finds…) for pop-ups |
| `GET /api/values/<layer>/<field>` | distinct values for the query builder |
| `GET /api/search/<layer>`, `/api/matrix/<trench>`, `/api/bulk[/…]` | search, stratigraphic relations, bulk-finds sources |
| `GET/POST /api/objects…` | object gallery files, notes and links (local JSON files, not the database) |
| `GET /api/dbtables`, `/api/dbtables/rows` | every table and view the login can see (columns, shapes, key, row estimate); a page of rows of one of them |
| `POST /api/dbtables/layer` | add a table with shapes to the layer list, or remove one added this way (kept in `layers.local.json`; the database is not written) |
| `GET/POST /api/describe`, `/api/snapshot`, `/api/kit…`, `/api/update` | *Describe my tables*; the offline copy; the set-up kit; check, install and relaunch after an update |

Security: field names are checked against the layer's columns, operators come from a fixed
list, values are bound parameters; for `/api/dbtables` the browser sends only a schema, a table and a column name, each looked up in the catalogue just read from the database and quoted as an identifier; a POST to `/api/login` is only accepted as JSON from the
viewer's own origin.

## 6. Methods behind the tools

### Alignment (Edit → Align)
Point pairs (or surveyed known points) are fitted by **Horn's closed-form absolute
orientation** (unit quaternions) in `align.js solveAlignment`: rigid (rotation +
translation), with scale, or rotation about the vertical only. Each pair's residual and the
RMS are shown in mm; near-collinear point sets are flagged. *Apply* stores the transform,
saves the project at once and writes `alignments.3dgis` (current + history) as a backup.

### Cuts and dividing (Edit → Crop / divide)
* **Lasso** cut: the camera's view-projection matrix and the lasso in normalised device
  coordinates are stored (`makeCut`); a triangle is inside when its centre projects inside
  the polygon, i.e. the cut goes through everything along the line of sight.
* **Plan** cut (*Select by polygon*): absolute E,N polygons (`makePlanCut`); a triangle is
  inside when its centre's E,N lies in the polygon, **whatever its height** (a vertical prism).
* `applyCuts` rebuilds the triangle list from the full one each time; the vertex buffers are
  untouched. Several cuts apply in order (keep = intersect, remove = subtract).
* **Divide**: *Save part* writes the kept triangles as a new OBJ (absolute coordinates,
  alignment applied, texture copied), links it to its context, then turns that cut into a
  *remove* cut on the original, so the next part is the remainder (inner contexts first).
* Polygon vertices are drawn on the **lowest** surface within 25 cm (display only), so a
  vertex beside a wall does not jump to the wall top.

### Height sampler (draping, volumes, vertex heights)
`drape.js heightSampler` renders the chosen meshes **from straight above** with an
orthographic camera into a float texture that stores each pixel's height (2 cm cells by
default, at most 2048²). Sampling a point is then a texture lookup. It always uses the full
triangles (a mesh in its coarse far-away version is swapped back for the render).

### Volumes (Analysis → Calculate volume)
Opening surface (the context's own model) and closing surface (the model whose closing
context it is, else the surfaces below it from the relationships) are sampled on a grid;
volume = Σ max(0, top − bottom) × cell² over the footprint (photogrammetry overlap, or the
context polygon). A closed solid is built from the same grid. Limits: no overhangs; where the
surfaces cross, the thickness counts 0 and the share is reported.

**Stacked method** (`stackedVolumes`). The two methods above measure each context on its
own (its model down to its closing model, over its own footprint), so two solids can claim the
same ground. The stacked method divides the ground instead. All surfaces of the trench (each
context's opening model, plus end-of-season models as base) are sampled on one grid; per cell,
with each surface's height the mean of its four corner nodes:
1. sort the surfaces from the highest down;
2. merge surfaces closer than the tolerance into one *level* (the same ground seen in two
   models; without this, two contexts opened side by side would swap ownership on noise);
3. give the interval between a level and the next one to a context of the upper level: the one
   whose recorded closing model is in the lower level (if several, the earliest surface of the
   lower level decides, a surface's mean height standing for its time, since excavation only
   lowers the ground); else the one whose database outline contains the cell; else the last
   surface exposed;
4. volume = (lowest surface of the upper level − highest of the lower) × cell area.
By construction Σ contexts + unassigned + inside-level slivers = Σ (highest − lowest surface),
which the pane prints. Solids use node heights averaged over the owned cells, so they are
closed. Limits: a deposit thinner than the tolerance is not resolved; when two contexts were
dug between two successive models, the ground goes to the one the rules pick; an untrimmed
model edge moves volume to a neighbour.

### Find density (Analysis → Find density)
Gaussian kernel density evaluated at every model vertex (`heatmap.js vertexDensity`):
density = Σ exp(−d² / 2h²) / (2πh²) in plan (finds per m²; horizontal distance) or
/ ((2π)^{3/2} h³) in 3D (finds per m³), truncated at 3h and accelerated with a 3h grid.
The bandwidth h is chosen by the user; the pane suggests the median nearest-neighbour
distance between the finds. Colours run from 0 to the 98th percentile. Only finds shown on
the map count (legend ticks and filters apply).

### Detail by distance
`modelmanager.updateLod`: a mesh over 60,000 triangles whose on-screen diameter is below
350 px (*Balanced*; 700 px *Fast*) is drawn with a coarse triangle list made by **vertex
clustering** (160 cells along its longest side; each vertex mapped to the first vertex of
its cell; collapsed triangles dropped). The coarse list shares the vertex buffers and
texture, so it costs only an index buffer. Exact work calls `lodFull()` first.

### Estimated positions of finds
Finds without Z get the surface height of their context's model (height sampler), else the
median Z of their ASU's / context's finds. Finds without any coordinates are placed at a
seeded pseudo-random point inside their ASU (else context) polygon, just under its surface,
drawn as diamonds; pop-ups always say ESTIMATE and how.

### GPU picking
Clicking renders one pixel with every model in a unique ID colour (`picking.js pickMesh`),
so finding the model under the pointer in a stack of strata costs one tiny render, not a ray
test against millions of triangles.

### Print layouts
`layout.js` holds the layout model (items in mm on the page, fonts in points) and one drawing
function, `drawLayout`, used both by the editor (at screen resolution, with selection
handles) and by the export (at the chosen dpi), so what is seen is what is exported. The map
item is rendered by `renderLayoutMap` (main.js): the camera is set from the view stored in
the item, its aspect to the item's, and with a fixed scale 1:N its distance to
`d = (h_mm · N / 1000) / (2 · tan(fov/2))` (the map height in metres at the point looked at),
then the screen camera is restored. Labels are laid out again for that camera and size. The
PDF is written by hand: catalog, page (MediaBox in points), a content stream that draws one
DCTDecode (JPEG) image over the page.

### Layout scale bar
In a perspective view the scale is true only at the distance of the point looked at:
m/px = 2 · d · tan(fov / 2) / image height. The bar is drawn for that value; the page marks
it approximate when the view is tilted more than 5° from plan view.

### Relink
Linked folders keep their key and paths; only the remembered folder handle changes.
Missing files inside the project are matched by **file name** (case-insensitive) below the
chosen folder; a name found twice is left alone. Every project field keyed by model path
(transforms, crops, links, opacity, work list, parts…) is renamed together (`renameModelPaths`).

### Section through volume solids
Each visible solid mesh (saved solids layers, the Volume tool's current result) is cut by the
vertical section plane: every triangle with vertices on both sides gives one segment (edge
crossings by linear interpolation of the signed distances). Segments are joined into rings
by matching end points to 0.1 mm, in the section's own (along, height) coordinates; closed
rings are filled with `THREE.ShapeUtils.triangulateShape` (ear cutting) and their area
(shoelace) goes into the section legend. Open chains (a solid that is not watertight) are
drawn as outlines only.

### Rasters: no-data and reprojection
DEMs are read nearest-neighbour (bilinear reduction blends no-data with heights).
`cleanHeights` (raster.js) drops the tagged no-data value, untagged sentinels lying over
1000 m from every other height, and spikes beyond 3 × the 1–99 % range outside it.
`warpRaster` resamples a raster in longitude / latitude or another known grid into the
project CRS: the target grid has the same number of cells over the projected outline of the
source (9 points per edge), and each cell takes the nearest source cell through the exact
inverse projection (proj.js `toGeographic` → `projectGeographic`).

### Project coordinate system
`project.crs` is the grid of every stored coordinate. Changing it (Settings) reloads models,
rasters and database layers in the new grid and clears the site origin and camera; stored
alignments, cuts, measurements, sections and imported shapes are not converted (the user is
warned), which is why New project asks for it first.

### Viewshed and line of sight (Analysis → Viewshed)

`viewshed.js`. The surface is a grid of heights: a DEM, or the visible models read from above with the height sampler. From
the eye (ground + eye height) a straight line goes to every cell inside the radius; walking it in steps of half a cell, the
cell is seen when no ground on the way rises above the line (every cell its own line: "R3" of Franklin and Ray 1994).
Heights between cell centres are bilinear; places without data do not block. Beyond 1 km the surveying correction for the
earth's curve and refraction, d²(1 − k)/(2R) with k = 0.13, is taken off. More than 400 000 cells inside the radius: the
grid is thinned first and the result says so. The result is polygonized (seen / not seen) into a shapes layer; a line of
sight is a 3D line cut where the ground under it changes between seen and not seen.

### Wall thickness from the model (Architecture → Wall along a line)

`wallmeasure.js`. Stations every half metre along the clicked line; at each, the model's surface (triangle centres within
1.5 m) is binned by distance to the left and right in 2.5 cm steps, with heights taken relative to the clicked wall top.
Walking outwards, the face is where the surface has dropped by a third of the wall's height above the nearby ground (between
5 and 30 cm) or stops. Thickness of a station = left + right; the answer is the median of the stations. No face on both
sides within reach: not measured, and the typed thickness is used.

### Pictures on a DEM, and cropping a raster

A picture raster (orthophoto) is drawn flat at one height or laid on a DEM as a 256 × 256 grid taking the DEM's height at
each point. Since 0.9.46 a picture that overlaps a loaded DEM is laid on the one it overlaps most by itself, whichever was
added first, unless it was put flat by choice (`raster.flat`). *Crop a raster (draw the outline on the map)* collects
clicked points into a polygon and stores the same recipe as *Clip a raster to polygons* (`derived.op = 'cliprast'` with the
outline inside it), so the cropped raster is made again when the project opens and the source file is never changed
(decision 0010).

## 7. What is stored where

| Where | What | Notes |
|---|---|---|
| `project.3dgis.json` (project folder) | everything about the project | see [PROJECT_FILES.md](PROJECT_FILES.md) |
| `alignments.3dgis` (project folder) | current alignment per model + history | backup, restored automatically |
| `solids/<id>.bin.gz` (project folder) | geometry of saved volume solids | |
| `micro/<id>.jpg` (project folder) | thin-section pictures (shrunk to 2048 px; the scan itself is not touched) | |
| browser IndexedDB | folder / file handles (linked folders, rasters, last project) | per browser profile |
| browser localStorage | viewing preferences: tint, detail by distance, autosave, your name | per computer |
| `%APPDATA%\web3dgis\login.bin` | saved database login, encrypted with Windows DPAPI | never in the project |
| `config.toml` (next to `server.py`) | database connection (no password), layers, pop-ups | per installation |
| `layers.local.json`, `tables.local.json`, `connection.local.json`, `update.local.json` (next to `config.toml`) | layers added from the list of database tables; *Describe my tables*; connection typed in the program; update settings and token | per installation, never replaced by an update, never in Git |
| `.renders/` (project folder) | saved renders of reconstructions (JPG), plans laid on the site (PNG + world file) and regional terrain (`terrain_<id>.tif`) | |
| `.terrain/<zoom>/<column>/<row>.webp` (project folder) | the map tiles a regional terrain was made from, so they are not fetched again | see [LANDSCAPE.md](LANDSCAPE.md) |
| browser Cache Storage (`naucrate-terrain-v1`) | the same tiles, for a project with no folder to write into | per browser profile |
| `project.3dgis.lock` (project folder) | who has a shared project open | refreshed every 30 s |
| IKAROS's database (hosted copy only) | a project saved with *Save to IKAROS…*: the project file's content as a row, with owner and sharing | IKAROS keeps earlier versions itself |

## 8. Tests

Pure modules have Node tests (`tests/*.mjs`, no browser, seconds). Browser tests drive the real app in headless
Chrome with Playwright (`tests/v*.py`), one file per feature, against a test database loaded from
`tests/fixtures/`. The hosted copy's modules are tested in Node against a fake PostgREST and a fake raster server.
See [DEVELOPMENT.md](DEVELOPMENT.md#tests); what every test costs on GitHub is in [TEST_AUDIT.md](TEST_AUDIT.md).

## 9. Micromorphology blocks and recess (method)

A block is one record: where it lies on the face (`p0`, face `normal`, `right`, `roll`), its size in mm, and `depth`. The picture is a quad at `p0 − normal·depth`, the body runs `t` mm behind it. Clicking fits it: the face normal is the mean of the clicked triangles' normals turned towards the camera (picking returns `normal`), and the in-face axes follow from the clicked corners. **Recess** does not edit the model: `recess.js` patches every model material (`ModelManager.materialHook`, because styling recreates materials) so fragments inside the box `[−(t+2) mm, depth+4 mm]` in the block's frame are discarded; four liner walls close the gap to the original surface. Coordinates are stored in project (absolute) coordinates and converted with the origin on load. The tab's scale is pixels per mm: from a scale bar (`pxPerMm`), else outline width in pixels ÷ block width.
