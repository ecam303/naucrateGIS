# Analysis tab

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md) · [References](references.md)

Measuring and cutting the models, mapping the finds, and the terrain and vector tools. This page explains every tool
of the tab: what it is for, how to run it, how the result is worked out, how to read it, and where the method comes
from.

- A result you keep is listed in the Models list under *Analyses* or in *Layers*, with its own tick box and symbology.
- Every tool makes something **new** and leaves its sources alone. No model file and no database row is changed.
- The names in brackets, such as ([Horn 1981](references.md#horn-1981)), are in the [references](references.md).

| Group | Tools |
|---|---|
| [Photogrammetry tools](#photogrammetry-tools) | Identify, Measure, Lasso, Section, Calculate volume, Find density, Find scatter |
| [Records over the model](#records-over-the-model) | Bulk finds, Timeline |
| [Geospatial toolbox](#geospatial-toolbox) | Vector and raster tools (31 tools), Contours from DEM, Viewshed, Draw new shapes, Export layer, Scripts |

## Photogrammetry tools

### Identify

Click a model, a polygon or a find to open its record in a pop-up: the columns of the record, its photos when the
database has them, and a button to open the context it belongs to. Drag a pop-up by its title to keep several open.

### Measure

Click two points on the models. You get the straight distance, the distance in plan (horizontal) and the difference in
height. The points are taken on the surface you click, so turn the view first to see the place clearly.

### Lasso

Outline an area on the models, for example a room, and see what the database holds inside it and whether that is
unusual.

1. **Lasso**, click round the area, double-click to close it.
2. Tick the sources to count (bags by material, single finds by category, and the others your set-up has).
3. Choose *Compare with*: a typical other trench of the same area (the default), the rest of the area, the same
   trench, or the whole site.

| Question | How it is answered |
|---|---|
| What is inside? | A sub-unit counts when at least half of its polygon is inside the outline (or any part, or nearly all: your choice). A find with a measured position counts by that position. |
| Is a kind unusual here? | Its share inside is compared with the reference. The same number of sub-units is then drawn at random many times, to see how often chance gives as high a share (a permutation test). |
| Why whole sub-units? | Finds from one sub-unit are not independent of each other. Shuffling single finds would make a result look more certain than it is ([Hurlbert 1984](references.md#hurlbert-1984)). |
| Many kinds at once? | The p-values are adjusted for the number of kinds tested ([Benjamini & Hochberg 1995](references.md#benjamini-hochberg-1995)). |
| When is a kind "clear"? | Only when it holds both as a share of the finds and as a count per sub-unit. |
| Which kinds occur together? | Pairs present together in more of the outlined sub-units than in the reference (Fisher's exact test, [Fisher 1922](references.md#fisher-1922)). |

- **Worth a look** lists kinds at least twice the usual and above nearly every other trench, which the test cannot call
  clear with so few sub-units. It is a pointer, not a result.
- **Limits.** A sub-unit with no drawn polygon cannot be inside. Fewer than five sub-units with finds give no verdict.
  The comparison with a "typical trench" was designed for this program and is not a published test; the screen says
  so. The Lasso describes the outline, it does not explain it.
- More: [The Lasso](../LASSO.md).

### Section

![A section seen face-on](img/section.png)

1. **Section**, then click the two ends of the cut on the site.
2. *View section face-on* turns the view to look straight at it. *Slab thickness* shows a slice instead of
   everything behind the cut.
3. *Fill contexts in the section face* colours each context between its own surface and the one below it, and
   *Label contexts* names them.
4. **Save section…** keeps it; **Export JPG** writes a picture with a scale bar; **Profiles at intervals…** makes a
   series of parallel sections as SVG or DXF.
5. **Close section** shows the whole models again.

The fills are worked out from the models themselves: between a context's opening surface and the surface of the
context below. They are original to this program and follow no published method.

### Calculate volume

The volume of a context is the space between its **opening surface** (its own model) and its **closing surface** (the
model that closes it, which is the top of the context below). The result is drawn as a solid.

| Method | The footprint is |
|---|---|
| **By polygon** | the context's outline from the database |
| **By photogrammetry** | wherever both surface models exist |
| **Stacked (no overlaps)** | every model of the trench is a layer; the ground between two layers goes to one context, so the solids fit together like a layer cake |

1. Choose the method, the trench and the context.
2. Choose the *Grid cell*: 2, 5, 10 or 20 cm. A finer grid is slower.
3. **Calculate**. The table gives each volume in m³ and cm³; *Save solids as a layer* and *Download CSV* keep them.
4. *Cut the walls out* leaves the structure polygons out of the footprint.

**Statistics per volume.** Add what to count in each context (for example pottery sherds, or weight in grams), then
*Calculate statistics*: the totals and the amount per m³. The solids can be coloured by a result.

**How it is calculated.** A grid is laid over the footprint. At each grid corner the height of the opening and of the
closing surface is read; a cell's thickness is the average of its four corners, and the volume is the sum of
thickness × cell area. This is the height-field ("cut and fill") method that GIS programs use.

**Limits.**

- A surface seen from above has one height per place, so overhangs and undercuts are not represented.
- Where the closing surface lies above the opening surface, that part counts as zero and is reported.
- The answer is good to about the cell size.
- A find is attributed to its whole context, not to a place inside it, so finds per m³ is an average over the context.

### Find density

![Find density](img/find_density.png)

Colours the visible models by how many finds lie near each point of their surface.

1. Choose the finds layer. Only the finds shown on the map count, so filter the layer first to map one kind.
2. Choose *Distance*: **Plan** (finds per m²) or **3D** (finds per m³).
3. Choose the *spread* of each find in metres (the bandwidth), then **Calculate**.
4. *Save as a layer* keeps the result as points.

**How it is calculated.** Every vertex of the visible models gets the sum of a bell-shaped (Gaussian) bump round each
find, cut off at three times the spread. This is kernel density estimation ([Silverman 1986](references.md#silverman-1986)).

**How to read it.**

- A small spread (0.2 to 0.3 m) shows single finds; a large one (1 m) shows broad areas. A good start is the typical
  distance between neighbouring finds, which the pane shows beside the box.
- In *Plan* a find counts for the surfaces above and below it; in *3D* it only colours the surface near it.
- The colours run from 0 to the 98th percentile, so one very dense spot does not wash out the rest.

### Find scatter

Are the finds of a context, a trench or an area clustered, random, or evenly spread, and where are the hot spots?

1. Choose the finds layer and what to test each of: contexts, trenches or areas.
2. *Split by* tests each kind on its own (for example animal bone by taxon).
3. Set the least number of finds a unit needs, and the hot-spot cell in metres. **Calculate**.
4. *Save table (CSV)* and *Save hot spots as a layer* keep the results.

| Measure | What it asks | How to read it | Source |
|---|---|---|---|
| **Nearest neighbour (R)** | How far is each find from its closest neighbour, against the same number of finds dropped at random in the same outline? | Below 1: clustered. Around 1: random. Above 1: evenly spaced. The z-score says whether chance could explain it (beyond ±1.96 is a 5 % result). | [Clark & Evans 1954](references.md#clark-evans-1954), with the edge correction of [Donnelly 1978](references.md#donnelly-1978) |
| **Ripley's K**, drawn as L(r) − r | The same question at every distance r: how many finds are within r of a find? | The grey band is where 99 random patterns fall. A line above the band means clustering at that distance; below, finds avoid each other. One p-value tests the whole curve. | [Ripley 1977](references.md#ripley-1977); [Besag 1977](references.md#besag-1977); [Diggle 1983](references.md#diggle-1983) |
| **Hot spots (Gi\*)** | Where do a cell and its neighbours hold clearly more, or fewer, finds than the average of the unit? | Red: more. Blue: fewer. The confidence (90, 95, 99 %) is corrected for the many cells tested. | [Getis & Ord 1992](references.md#getis-ord-1992); [Ord & Getis 1995](references.md#ord-getis-1995); [Benjamini & Hochberg 1995](references.md#benjamini-hochberg-1995) |

**Limits.**

- Finds without a measured position are left out: they would only add noise.
- A unit needs about 30 finds to say much.
- The outline is the context polygon; without one, the convex hull of the finds is used ([Andrew 1979](references.md#andrew-1979)), which makes
  clustering look a little stronger.
- Positions are in plan (east, north). Height is not used.

## Records over the model

### Bulk finds

![Pottery per sub-unit](img/bulk_finds.png)

Bulk finds are finds collected in bags (pottery sherds, obsidian, bone, shell) and not recorded one by one. This tool
adds them up and draws the totals on the excavated polygons.

1. **What to count**: the source, whether to count records or add up a number (sherd counts, weight in grams), and
   optionally a column to split by, which gives the colours.
2. **Where**: everything, one area, one trench or one context.
3. **Show per**: sub-unit, context, trench or area.
4. **Draw as**: coloured polygons (darker = more), dots (one dot per N finds), or diversity.

**Statistics of a table.** With a table of readings (soil chemistry, bone) the value per polygon can be the median,
mean, highest, lowest or sum of a column, the number of readings, the share of readings below detection, or the ratio
of two columns. Readings below the detection limit are left out or counted as 0: your choice.

**Diversity** colours each polygon by how many different kinds it holds and how evenly.

| Measure | Meaning | Source |
|---|---|---|
| **Richness** | the number of kinds | |
| **Shannon H′** | rises with the number of kinds and with how evenly they are spread; 0 means one kind only | [Shannon 1948](references.md#shannon-1948) |
| **Simpson 1 − D** | the chance that two finds picked at random are of different kinds (0 to 1) | [Simpson 1949](references.md#simpson-1949) |
| **Evenness J** | how equal the shares are (0 to 1), whatever the number of kinds | [Pielou 1966](references.md#pielou-1966) |

**Class breaks.** Automatic, quantiles, or a saved set. The two built-in sets for lead and copper in soil (in ppm) are
working values from one project's metals specialist and are not a published standard: check them against your own
background values. *Local background* sets the breaks from the element's own readings.

**Limits.** Finds that cannot be placed on a polygon (for example a bag linked to a whole context when showing per
sub-unit) are counted in the summary, not drawn. *How bulk finds work* at the top of the pane explains where the
numbers come from.

### Timeline

![The Timeline](img/timeline.png)

Plays the excavation through time, from each context's opening and closing date in the database.

- A model is the surface photographed when its context was opened: it appears on that day, fades while the context is
  being dug, and goes when the context is closed.
- **Play** runs it at half a day to a month per second; drag the slider to go to a day.
- Choose how surfaces not yet opened are shown, how far a surface fades, and whether a faint trace stays after closing.
- *A context ends when the one below it is opened* is used where no closing date is recorded.
- *Finds up to this day* shows the finds made so far. *End-of-season model as base* keeps the final surface underneath.
- The table lists the contexts with their dates: click a row to go to that day.

The Timeline is a display of recorded dates. It calculates nothing.

## Geospatial toolbox

### Vector and raster tools

One pane with 31 tools. Choose the **Tool**, then the layer or raster it works on; the pane shows only the settings
that tool needs, with a line of help and, for the relief pictures, the paper to cite.

**Shapes (vector)**

| Tool | What it does |
|---|---|
| **Buffer** | a zone of a distance round each point, line or polygon. A negative distance shrinks polygons. Result: polygons. |
| **Clip** | keeps the part of points, lines or polygons inside the clip polygons |
| **Dissolve** | merges touching or overlapping polygons, all together or by a column (one shape per phase) |
| **Centroids / polygons to points** | one point per feature at its centre. *Always inside* is for odd shapes whose centre falls outside. |
| **Count points in polygons** | adds the number of points (and a total of a number column) to each polygon |
| **Add area and length columns** | area and perimeter for polygons; length in plan and in 3D for lines |
| **Merge two layers into one** | the shapes of two layers of the same kind in one new layer; a column says which layer each came from |
| **Spatial join** | each shape gets the columns of the polygon it lies in. Where polygons overlap the smallest is taken, and a column says how many held the place. |
| **Field calculator** | a new column from a formula over the other columns and the shape (weight per piece, area in hectares) |
| **Heights from the 3D models** | gives flat shapes a height from the highest model surface under each vertex. For flat outlines such as stone-by-stone drawings. |
| **Heights by context** | for points such as soil samples: each point takes its height from the polygon of its own context, or from the opening surface of that context's model |

- Buffer, clip and dissolve use the Turf.js library. Point-in-polygon is the crossing test ([Franklin, PNPOLY](references.md#franklin-pnpoly)).
- Taking the smallest polygon in a spatial join is this program's own rule, stated in the tool's help.
- *Heights by context* fits a plane through the polygon's vertices; where that fails it weights the vertices by
  distance ([Shepard 1968](references.md#shepard-1968)). ⚠
- The field calculator reads a formula without running it as code.

**Terrain (a DEM)**

| Tool | What it does | Source |
|---|---|---|
| **Hillshade** | shaded relief laid on the DEM. Light from the north-west (315°) at 45° is the usual choice. | |
| **Slope** | steepness in degrees (pale flat, dark red steep) | [Horn 1981](references.md#horn-1981) |
| **Aspect** | the direction each cell faces, as a colour wheel | [Horn 1981](references.md#horn-1981) |
| **Zonal statistics** | adds the count, lowest, highest, mean, median and standard deviation of the DEM's heights to each polygon | |
| **Raster to polygons** | cuts the DEM into height classes and makes one polygon for every connected patch, with its class, height range, area and mean height | original to this program |
| **Difference between two surfaces (A − B)** | a picture (blue lower, red higher) and the volume gained and lost | as *Calculate volume* |

**Rasters (a DEM or a picture)**

| Tool | What it does |
|---|---|
| **Clip a DEM to polygons** | a new DEM that keeps only the cells inside the polygons |
| **Clip a raster to polygons** | the same for a DEM or an orthophoto; a picture is made see-through outside |
| **Crop a raster (draw the outline on the map)** | press *Run*, click round the part to keep, double-click. The original is switched off, not changed. |
| **Merge rasters (mosaic)** | several rasters on one grid. Where two overlap, the one higher in the list wins. |
| **Resample (new cell size)** | *average* to make it coarser, *smooth* to make it finer, *nearest* to keep the original values |

**Relief pictures of a DEM.** These make small banks, ditches and walls visible that plain shading hides. Each result
notes its settings and the paper to cite.

| Tool | What it shows | Source |
|---|---|---|
| **Multi-direction hillshade** | shading lit from many directions at once, so nothing is hidden by the direction of the light | [Devereux et al. 2008](references.md#devereux-2008) |
| **Sky-view factor** | how much sky each cell sees: ditches and pits dark, flat ground and summits light. Use a radius about the size of what you look for. | [Zakšek et al. 2011](references.md#zaksek-2011); [Kokalj et al. 2011](references.md#kokalj-2011) |
| **Openness, positive** | how open each cell is to the sky: ditches and pits dark | [Yokoyama et al. 2002](references.md#yokoyama-2002) |
| **Openness, negative** | the same seen from below: ridges, banks and walls dark | [Yokoyama et al. 2002](references.md#yokoyama-2002) |
| **VAT (general terrain)** | hillshade, slope, positive openness and sky-view factor blended into one picture. A good first look at a DEM. | [Kokalj & Somrak 2019](references.md#kokalj-somrak-2019) |
| **VAT (steep terrain)** | for cliffs, terraces and deep trenches. Not a preset of the toolbox itself: built from its published advice. | [Kokalj & Somrak 2019](references.md#kokalj-somrak-2019) |
| **VAT (flat terrain)** | makes broad, low features stand out; can saturate on steep slopes | [Kokalj & Somrak 2019](references.md#kokalj-somrak-2019) |
| **Combined VAT** | the general and the flat picture blended, for ground that is partly steep and partly flat | [Kokalj & Somrak 2019](references.md#kokalj-somrak-2019) |
| **Simple local relief model** | takes the broad shape of the ground away and keeps the small relief: mounds light, ditches dark | [Hesse 2010](references.md#hesse-2010) |

The pictures are written from the published methods. They are the ones made popular by the Relief Visualization
Toolbox (ZRC SAZU); no code of the toolbox is used.

### Contours from DEM

Contour lines from a DEM as a normal layer, which can be styled, labelled and kept on in every tab.

1. Choose the DEM, the *Interval* in metres and where to *Start*.
2. *Bold line every* N lines makes index contours. *Smoothing* is none, light, medium or strong.
3. *Drop lines shorter than* removes small closed loops. **Make contours**.

The lines follow the DEM as it was loaded. Noise in a DEM shows as wobbly lines: use more smoothing or a larger
interval. The method is marching squares, the standard way to trace lines of equal height on a grid. ⚠

### Viewshed

What can be seen from one place, and whether one place can see another.

1. Choose the *Surface*: the models shown in the 3D view, or a DEM.
2. **Click the viewpoint**. Set the *Eye height*, the *Target height* and the *Radius*.
3. **Calculate what can be seen**. The result is a layer: green is seen, red is not, with the area of every patch.
4. **Line of sight** tests one target and draws the line: green where the ground under it can be seen, red where not.

**How it is calculated.** From the eye a straight line is drawn to every cell of the surface inside the radius. The
cell is seen when no ground on the way rises above that line ([Franklin & Ray 1994](references.md#franklin-ray-1994)). Beyond 1 km the earth's curve and
the bending of light in air are allowed for, with the usual surveying values; this can be switched on or off.

**Limits.**

- Only what is in the surface can block the view. A wall that is not modelled, or plants, are not there.
- The edge of a viewshed depends on small errors in the heights: read it as approximate ([Fisher 1993](references.md#fisher-1993)).
- The viewpoint, eye height and radius are written into the layer's notes, so a map made from it says how it was made.

### Draw new shapes

Click on the models to put points, lines or polygons into a layer of your own, saved in the project. Heights come from
the surface under each click.

| Button | What it does |
|---|---|
| **Draw** | add a new shape; *Finish shape* ends a line or polygon, *Delete last shape* takes it back |
| **Select** | pick a shape to change its name, note or attributes |
| **Vertices** | move, add or delete the corners of a shape |
| **Move** | move a whole shape |
| **Undo**, **Redo** | step through the changes |

- Give a new layer its own attribute fields: text, whole number, decimal number, yes / no, or date.
- **Attribute table…** shows the records as a table. Your own layers can be edited there; database layers are read-only.

The tools follow the digitizing toolbar of QGIS in what they do; no code of QGIS is used.

### Export layer

Saves any shapes layer (your own, or one a tool made) for ArcGIS Pro or QGIS, in the project's coordinates and with
heights where it has them.

| Format | Standard |
|---|---|
| **Shapefile** (a zip with .shp, .shx, .dbf, .prj) | [ESRI 1998](references.md#esri-1998) |
| **GeoPackage** (.gpkg), which can hold several layers in one file | [OGC GeoPackage](references.md#ogc-geopackage) |
| **GeoJSON** | [RFC 7946](references.md#rfc-7946) |
| **CSV with WKT** | [RFC 4180](references.md#rfc-4180); [OGC Simple Features](references.md#ogc-wkt) |

### Scripts (advanced)

Planned, not available yet: running your own Python on the project's rasters and layers. The button says so.
