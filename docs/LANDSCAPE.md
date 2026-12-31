# Landscape studies

The **Landscape** tab is for questions that cross contexts, trenches, sites and projects: where a kind of find occurs,
what places share, what lies near a place. This page says what it does, how the sums work, where the regional terrain
comes from, and what is not done yet.

First version: 0.9.58. It works on the finds of the connected database (or a linked table) of one project. Several
sources at once, survey data and a period slider over a region are planned, not built.

## The idea: attestations and places

Every find record is reduced to an **attestation**: this kind of thing is attested at this place in this period.

| Part | Where it comes from |
|---|---|
| Kind | one value of the column the finds are broken down by (a fabric, a shape, a material) |
| Place | the context the record belongs to, with its trench and area |
| Period | the period of that context, when one is recorded |
| Count | how many were recorded (or the summed measure of the source) |

**Places nest**: a context lies in a trench, a trench in an area. *Group places by* switches between them, so the same
question can be asked inside a site and between sites.

**Counts are shown, never relied on.** A count depends on how much was dug and how it was collected, so it is not a
density, and no sum here needs counts to be comparable between places. Distribution, comparison and neighbourhood all
work on presence; the count stands beside it. A record with no kind, or one that cannot be placed in any context or
trench, is left out, and the pane says how much could not be placed.

## The tools

| Tool | What it gives | How |
|---|---|---|
| **Distribution** | The places that have one kind, with count and share; *Draw on the map* makes a points layer | One point per place, at the middle of its contexts' polygons. *Share* is that kind's part of everything of the source counted at the place. |
| **Compare places** | For two or more places: kinds in all, kinds in some, kinds only one has, and the counts side by side | Presence of each kind in each place. |
| **Neighbours of a place** | The places within a distance of one place, nearest first, with what they share | Distance between the middles of the places on the map. *Alike* is shared kinds over all kinds either place has (the Jaccard index, 0 to 100 %). |

**Where a place is.** A context sits at the middle of its polygon (the mean of the vertices of its outline; where it has
no outline of its own, the mean of its unit polygons). A trench or an area sits at the mean of its contexts. A place
with no polygon at all is still listed and counted, marked *not on the map*.

## Known sites (a gazetteer)

A points layer of known sites, each with a name, a reference and, if it has one, a link.

1. Add the layer with **Project → Data → Add shapes** (a shapefile, a GeoPackage, or a table with coordinates). Choose
   the `.prj` file together with the `.shp` and `.dbf`: a file in longitude and latitude, in the Greek grid or in another
   UTM zone is then put in the right place. Without the `.prj` the coordinates are taken to be the project's own.
2. In **Landscape → Known sites**, choose it. The columns for the name, the reference and the link are guessed; correct
   them if needed.
3. Choose which sites count as having data in this project: those within a distance of the project's contexts, or
   those with a value in a column of your own.
4. **Mark the sites.** The layer is coloured **green** (data in this project) and **orange** (known site, no data
   here). The colours can be changed in Symbology like any other.

Clicking a site opens its pop-up with the reference and an **Open the reference** button. The link is the value of the
link column when that is a web address or a DOI (`10.1234/abc` becomes `https://doi.org/10.1234/abc`); a reference that
is itself a web address or DOI is used when there is no link column. In every pop-up of the program, a value that is a
web address or a DOI is now a link.

Sites with no height lie on the regional terrain once it is added (below), like any layer without heights lies on a DEM.

**Seeing sites from far out.** A points layer more than 2 km across is drawn with markers that keep the same size on
screen at any zoom (Symbology → *Same size on screen at any zoom*; the size is then in pixels). The far limit of the
view follows the zoom, so a whole island group can be seen at once.

## Regional terrain

**Landscape → Regional terrain** adds the terrain of the country as a DEM in **Rasters**. *Terrain for* chooses where:
a square reaching the chosen distance from the middle of the view, or the whole of one of your layers (your sites, for
example) with a margin around it. The second is the default in a project with no model loaded. After adding, the pane
says where on the Earth the terrain is centred, how large it is and its range of heights, and warns when it is flat
(open sea, or the wrong place: usually a layer added without its `.prj` file).

| | |
|---|---|
| **Data** | Copernicus DEM GLO-30, about 30 m cells, worldwide |
| **Fetched from** | Mapterhorn (`tiles.mapterhorn.com`), an open-data project that serves the Copernicus data as ordinary map tiles. No key or account. |
| **Kept** | The terrain itself as a GeoTIFF in the project folder (`.renders/terrain_<id>.tif`), so the project opens without the internet afterwards. The tiles it was made from in the project folder too (`.terrain/<zoom>/<column>/<row>.webp`) and in the browser's store on the computer. **A tile is asked of the service only when it is in neither**: a colleague opening the same folder fetches nothing that is already there. The pane says how many tiles were fetched and how many were already here. |
| **Detail** | Up to about 30 km from the middle the cells are 30 m, the full detail of the data. A wider area gets larger cells (the grid is kept under 4 million cells: about 50 m cells at 50 km), and beyond about 65 km it is read from a coarser level of the same data, so that never more than 300 tiles are fetched at once. **On screen** a regional terrain is drawn with at most 1024 points on its longer side, so a very wide one looks smoother than its data. For detail on one island inside a wide terrain, add a second, smaller terrain there: both can be shown together. |
| **Use** | A surface for points without heights; a backdrop; **Viewshed and line of sight** between sites (choose the terrain as the surface) |

### What it is not

A 30 m cell averages everything inside it. On open country that is fine for landscape questions. **Within a site it is
metres off**: at two surveyed points on a small, steep islet the terrain read 4 to 6 m low (a first trial, two points,
not a measure of its accuracy). The models and DEMs of a site stay the truth there. The raster carries its source under
*Method and citation* in its information, and a height taken from it should be labelled as interpolated from it.

The heights are stated by secondary sources to be on the EGM2008 geoid; this has not been checked against the
Copernicus product handbook.

### What leaves the computer

Fetching the terrain asks Mapterhorn's servers (run on Cloudflare) for the map tiles covering the area. That request
shows them roughly where you are looking (tiles are about 8 km wide) and your computer's address, as any web map does.
Nothing else is sent: no project data, no finds, no login. Nothing is fetched until you press **Add the terrain**.

### Being a good guest, and the alternative

Mapterhorn is a small project. The program asks only for the tiles an area needs and does not already have, never beyond
the 30 m level, keeps what it has fetched (in the project folder and on the computer), and caps one request at 300 tiles. For a whole region, Mapterhorn asks that its downloadable
extract be used instead of the tile address; reading such an extract (or the Copernicus files themselves) from a local
copy is planned and not built.

Attribution: the Copernicus licence requires the data to be credited; the text is in the raster's information and should
appear on any map made with it. Crediting Mapterhorn is requested by them, not required.

## Not done yet

- Survey data beside excavation data (waiting for the survey data), with a **coverage layer** showing where people
  looked, so an empty area on a map can be told from an unexamined one.
- More than one source: a file from another project with its own description of names, then live connections to
  several databases.
- Shared lists of type names and periods across projects, and a period slider over the region.
- A regional view that loads a site's models only when you zoom into it.
- Heights written onto a points layer from the terrain, with their source in a column.
- A local extract of the terrain for a whole region, used before the tile service.

## Tests

`tests/landscape.mjs` and `tests/terraintiles.mjs` check the sums on made-up data whose answers are known by hand.
`tests/v0335_landscape_studies.py` runs the tab in the browser; the tile service is stood in for by made-up tiles, so
the test needs no internet and the heights are known exactly.
