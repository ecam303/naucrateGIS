# Get started

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md)

From nothing to a first project, on Windows. Running it from the source is described in the [README](../../README.md).

> The plain set-up is not published yet. Until it is, the download needs access to the project's private repository.

## 1. Install

1. Download the program as a ZIP and unzip it somewhere you will keep it, for example `C:\Naucrate`.
2. Double-click **`Install Naucrate GIS.cmd`**. Windows may say *Windows protected your PC* the first time: click
   *More info*, then *Run anyway*. It installs Python when there is none (for your user only, no administrator needed),
   puts a **Naucrate GIS** icon on the Desktop and starts the program.
3. From then on, double-click the **Naucrate GIS** icon. The program opens in your browser (Chrome or Edge).
   A small minimised *Naucrate GIS server* window stays open while you work; close it to stop.

## 2. The start screen

![The start screen](img/start_screen.png)

| Button | Use it when |
|---|---|
| **New project…** | you start a blank project in a folder of your choice, with or without a database |
| **Open a project or folder…** | you have a folder of 3D models, or a project made before |
| **Start from a set-up kit…** | a colleague gave you a kit (one zip) with their set-up |

### Coordinate systems

*New project…* asks which coordinate system the project is in. A project works in **metres**, so that distances,
areas and volumes are true.

| Your site is… | Choose |
|---|---|
| in a UTM zone or the Greek Grid | it from the list |
| in a national grid (Belgian Lambert 72 or 2008, British National Grid, Lambert-93, the Dutch RD, Gauss-Krüger…) | **Another grid: EPSG code or name…** and type the code (`31370`) or words of the name (`lambert 72`) |
| surveyed from its own peg, or your models were never georeferenced | **No coordinate system (site grid in metres)** |
| known only by a latitude and longitude | open *Only have a latitude and longitude?*, type them, and the UTM zone is chosen for you ([DMA 1989](references.md#dma-1989)) |

```
  latitude / longitude ──► UTM zone ──┐
  national grid (EPSG code or name) ──┼──► the project's grid, in metres ──► measuring, sections, volumes, maps
  no coordinate system (site grid) ───┘         (web maps and GPS data need one of the first two)
```

- **No coordinate system** means the numbers are metres on a grid that is not tied to the Earth. Measuring, sections,
  volumes, the Harris matrix and the scale bar work as always. Web maps, terrain from the web, and data in longitude
  and latitude need to know where the site is, and say so. A coordinate system can be given later under *Settings*.
- **A project cannot be in degrees** (longitude and latitude): a degree is not a fixed length. Data in degrees are
  converted as they come in.
- **How exact is a national grid?** Data already in the project's grid are used as they are. When something in
  another system is brought in (a GPS point, a web map), an older national datum is tied to WGS 84 by a published
  shift that is typically good to 1 to 5 m; the program says when it is coarser than 2 m or not known. It does not
  use the grid-shift files some countries publish for centimetre work ([proj4js](references.md#proj4js)).
- A grid in feet cannot be a project's grid, but layers in one can be brought in.

A project **is a folder**. The program writes one small file into it (`project.3dgis.json`) and reads your models
where they are.

## 3. Open your models

Choose the folder that holds your models. The browser asks once for permission to read it.

- Models are read as **OBJ** (with MTL and textures), DAE, FBX, glTF / GLB, PLY or STL.
- Sub-folders become groups in the **Models** list on the left.
- To join models to records by themselves, put each trench's models in a folder `Trench<code>` and end each file name
  with the context number: `TrenchA/context_012.obj` is context 12 of trench A. Other names can be linked by hand.

## 4. Connect a database (optional)

Without a database the models, shapes, rasters and spreadsheets all work. To add your records:
**Database** (panel on the left) → **Database connection…**, then type the server, port, database name and your login.
The program only reads: nothing it does can change the database. A read-only login is still the safest.

What you see depends on what the database holds:

| Your database | What the program does |
|---|---|
| empty | connects and says there are no map layers yet |
| your own PostGIS tables | every table or view with a geometry column becomes a layer |
| the **starter tables** | contexts joined to the models, sub-units, finds, samples, photos, the Harris matrix, bulk finds |

**Starter tables for a new excavation.** One command makes a plain set of recording tables (trench, context, sub-unit,
stratigraphy, find, bag, sample, photo, topo point):

```powershell
py server.py --create-starter-tables --srid 32635      # the EPSG code of your site grid, in metres
```

It needs a login that may create tables, changes nothing that exists, and the tables can then be filled from QGIS or
any other tool. The made-up site in this guide uses exactly these tables.

**No database at all?** Spreadsheets work too: *Project → Tables…* adds CSV, Excel, DBF or Microsoft Access files, and *Link your data*
ties them to contexts, finds or samples ([Project](project.md#spreadsheets-and-tables)).

## 5. Look around

![The made-up site open](img/overview.png)

- **Drag** in the view to turn it, **right-drag** to move it, **scroll** to zoom towards the pointer.
- **F** zooms to everything, **Z** to the last thing you clicked. *Top view* looks straight down.
- Tick layers on and off in the **Layers** panel. Click a model or a find with *Analysis → Identify* for its record.

More in [The screen](the-screen.md).

## 6. Save

**Project → Save** (Ctrl+S). Saved: layers, symbology, layouts, analyses, notes and the view. Not copied or changed:
the models and the database.

## Good to know early

| | |
|---|---|
| **A slow computer** | *Project → Settings → Why is it slow?* says whether the graphics card is used, and offers *Light mode for this computer* |
| **Several people, one project** | put the project folder on a shared drive; the first to open it edits, the others are offered read-only or take over |
| **Away from the server** | *Database → Offline copy* makes a copy while connected; the program answers from it when the server cannot be reached |
| **Updates** | *Project → Settings → Updates*; your settings, login and projects are left alone |
