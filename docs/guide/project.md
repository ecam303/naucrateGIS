# Project tab

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md) · [References](references.md)

Opening and saving, adding models and data, checking the project, and the settings.

![The Project tab](img/overview.png)

## Every button

| Group | Button | What it does |
|---|---|---|
| Project | **New project…** | a blank project in a folder of your choice, with or without the database |
| | **Open folder…** | open a folder of models or an existing project |
| | **Reopen last** | the project you had open last time |
| | **Relink folders…** | linked model folders moved to another disk? Choose one folder to search and the program finds them |
| | **Match models to trenches…** | finds the trench of models that sit in a plain folder, from their file names |
| | **Field models…** | keep chosen models on this device for use where the model folders cannot be reached |
| | **Save** | write the project file (Ctrl+S) |
| | **Close project** | close and disconnect from the database |
| Data | **Add 3D files…** | add a model with its material and textures |
| | **Rasters…** | DEMs and orthophotos |
| | **Shapes…** | shapefiles, GeoPackages, or points from a CSV |
| | **Tables…** | spreadsheets and old-database exports as tables of the project |
| | **Export shapes…** | save a shapes layer as shapefile, GeoPackage, GeoJSON or CSV |
| | **Archive package…** | one zip of open formats for an archive or a colleague |
| Navigate | **Save view**, **Manage** | keep a camera position and come back to it; rename or delete saved views |
| | **Zoom to all** | fit everything that is shown |
| Check | **Change log** | what was done to the project, when and by whom, with a CSV export |
| | **Project health** | what still needs fixing |
| | **Duplicate models** | contexts with more than one model: keep, remove or reassign |
| Settings | **Settings** | the table at the end of this page |

## Projects

**Open a project.** *Open folder…*, then choose the folder that holds your 3D models. The program reads the folder as
it is and never changes the model files.

**What Save keeps.** One small project file in the folder: layers, symbology, layouts, analyses, notes and the view.
The models and the database are not copied or changed. *Save automatically* in Settings writes it a few seconds after
each change.

**One folder, several people.** A project folder on a shared drive can be opened by more than one person. A lock file
says who has it open. The lock is a courtesy, not a guarantee: two people who open the project in the same second can
both get it.

**Relink folders…** When linked model folders moved to another disk or computer, choose one folder to search. The
program finds every linked folder below it, checks it, and relinks it.

**Field models…** keeps chosen models inside the browser on this device, for work on site where the model folders
cannot be reached.

## What you can add

### 3D models

*Add 3D files…*: choose the model together with its material file and texture pictures. **Copy into project** puts
them in the project folder; **Link in place** reads them from where they are.

| Format | Note |
|---|---|
| **OBJ** (with MTL and textures) | the format the program is built round; it also writes OBJ |
| **PLY**, **glTF / GLB**, **DAE** (COLLADA), **STL** | read through the three.js readers |
| **FBX** | read, but not a format to archive in |

- Without its texture picture a model is grey.
- *Bulk import* takes a whole folder of exported models at once and links each to the context its name gives.
- For keeping models in the long term, the archives prefer open, documented formats such as OBJ and PLY, and list FBX
  as not preferred ([ADS / Digital Antiquity](references.md#ads-g2gp); [DANS](references.md#dans-3d)).

### Rasters

*Rasters…* reads DEMs and orthophotos where they are, without copying them.

- **GeoTIFF** (also Cloud-Optimised; [OGC GeoTIFF](references.md#ogc-geotiff)), or a **JPG, PNG or TIFF with its world file** (choose both together).
- A one-band raster of heights is drawn as a surface. A picture is drawn flat at a height you choose, or laid on a DEM.
- Rasters must already be in the project's coordinate system: they are not reprojected.
- A picture with **no position at all** (a scanned plan, a photograph: no world file, no GeoTIFF tags) is still added.
  It is shown where you were looking, at 1 cm for each pixel, and its row says *not placed yet*: press
  **Georeference…** to put it in its place with control points.
- Large rasters are read at a reduced size. *Detail* chooses 1024, 2048 or 4096 pixels on the longer side.
- Right-click a raster → *Properties* shows its size, cell size, heights and a histogram.

### Shapes

*Shapes…* brings in points, lines and polygons from ArcGIS Pro or QGIS, with heights or flat.

- **Shapefiles**: select the `.shp` together with its `.dbf`, `.prj` and `.cpg` ([ESRI 1998](references.md#esri-1998)).
- **GeoPackage**: choose which of its layers to bring in ([OGC GeoPackage](references.md#ogc-geopackage)).
- **Points from CSV / TXT**: say which columns hold east, north and height.
- Another coordinate system is projected into the project's: longitude and latitude, any UTM zone, the Greek Grid
  ([Karney 2011](references.md#karney-2011)), or any other projected grid of the EPSG register by its code or its
  `.prj` ([proj4js](references.md#proj4js), [EPSG](references.md#epsg)). A project with no coordinate system takes
  every file as its numbers stand.
- Flat shapes are draped on the models. The shapes are saved inside the project, so the files are not needed afterwards.

### Tables

- *Tables…* adds CSV, Excel, DBF or FileMaker XML files, and **Microsoft Access databases** (`.accdb`, `.mdb`): a box
  lists the database's tables and saved queries, and you tick what to bring in. The Access file is only read, never
  changed, and Access does not need to be installed ([mdb-reader](references.md#mdb-reader)). A saved query is run only
  when it is a plain selection and join; one with totals, calculated columns or a question to answer is listed with
  the reason, and you export its result from Access instead. **Pictures kept inside the database** (Attachment and
  OLE Object columns) are brought out into the project folder as picture files and shown in the pop-ups of the finds
  and contexts they belong to, once you have said what the table is.
- After that, tick the key column(s), then join a table to a layer or link
  it to contexts, finds or samples (*Linked data*).
- *Tables → In the database* lists every table and view your login can see. Open one, add a table with shapes as a
  layer, or copy any table into the project.
- Linked tables feed Bulk finds, Charts, the Lasso, Correlations and the Objects tab.
- More: [Linking your data](../LINKING.md).

## The database

The *Database* panel on the left. The program only **reads** a database; it never writes to one.

| Button | What it does |
|---|---|
| **Database connection…** | the address, name and login of a PostgreSQL / PostGIS database |
| **Describe my tables…** | a wizard: point to your tables and say which column is which, so that models, pop-ups and the Harris matrix work with your own names |
| **Use the database in this project** | a project can be with or without it |
| **Offline copy** | *Make / update the offline copy* stores the layers on this computer; *Work offline* uses them when the server cannot be reached |
| **Model join layer** | a table that describes each model, matched on a column of model keys |

- Every table or view with a geometry column becomes a layer by itself.
- With the **starter tables** (trench, context, sub-unit, find, sample, and stratigraphy as above / below pairs) you
  get contexts joined to the models, photos in the pop-ups, the Harris matrix and bulk finds without describing
  anything. They follow single-context recording ([Harris 1979](references.md#harris-1979)); the column names are plain English.
- More: [Working offline](../OFFLINE.md), [Importing spreadsheets](../IMPORT.md).

## What you can take out

**Export shapes…** See [Export layer](analysis.md#export-layer).

**Archive package…** One zip for an archive or a colleague.

| In the zip | Format |
|---|---|
| the project file | JSON |
| every layer | GeoPackage, and CSV with the shapes as text ([OGC GeoPackage](references.md#ogc-geopackage); [RFC 4180](references.md#rfc-4180); [OGC Simple Features](references.md#ogc-wkt)) |
| every table | CSV |
| a list of the 3D models | the files are listed, not copied |
| the change log, a data dictionary, a README | text |
| checksums of every file | SHA-256 ([FIPS 180-4](references.md#fips-180-4)) |

What goes in follows the general advice of the archaeological archives: open formats, a description of every file,
a data dictionary, the coordinate system stated, and checksums ([ADS / Digital Antiquity](references.md#ads-g2gp)). ⚠ That advice was followed
from general knowledge of it, not checked point by point against the current texts.

## Check the project

![Project health](img/project_health.png)

| Tool | What it lists |
|---|---|
| **Project health** | missing files, models that failed to load, models not linked to a context, contexts without a model, polygons with a stray vertex, unsaved changes. Each line has a button to go and fix it. Opening the list changes nothing. |
| **Change log** | every alignment, cut, link and import, with its date. *Your name* at the top of the log signs your changes (kept on this computer). Saved as CSV. |
| **Duplicate models** | contexts that have more than one model: look at each and keep, remove or reassign |

## Settings

| Setting | What it is for |
|---|---|
| *Show only* | work on part of the excavation: tick the projects, areas or trenches you want. The rest is left out of this computer's view; nothing is deleted. |
| *Project name* | the name in the title bar, the layer list, exports and the start screen. The folder on disk keeps its own name. |
| *Project coordinate system* | the grid everything is drawn and measured in: one from the list, **another grid** by EPSG code or name, or **no coordinate system**. See [Coordinate systems](getting-started.md#coordinate-systems). |
| *Save aligned and cropped models* | in the project folder, or in the model's own folder |
| *Light mode for this computer* | smaller textures and less memory |
| *Max texture size* | 512 to 16384 pixels |
| *Models in memory* | automatic by default; raise it on a computer with plenty of memory |
| *Largest model shown in full* | a model with more triangles loads as a simplified preview; the file is not changed |
| *Drape flat layers over the models* | and over a DEM where there is no model |
| *Remember loaded models* | a cache that makes the second opening fast; *Clear cache* empties it |
| *Shade textured models* | adds light and shadow to textured surfaces |
| *Detail by distance* | off, balanced or fast: far models are drawn with fewer triangles |
| *Tint the selected model blue* | while its pop-up is open |
| *3D background colour* | white by default |
| *Ask where to save exports* | a Save as window for pictures, charts, layouts and tables |
| *Save automatically* | a few seconds after each change |
| *Trenches without 3D models start switched off* | their finds and polygons are hidden until ticked |
| *Why is it slow?* | says whether the graphics card is used and what is heavy |
| *Tab organisation* | which tabs are shown, in what order; *Simple mode*; small buttons |
| *Updates* | check and install the newest version, then *Relaunch*. Your settings, login and projects are not touched. |
| *Share my set-up* | a **set-up kit**: one file with this installation's database address, layers, colours and wording, and optionally your project. Passwords are never in it. |
