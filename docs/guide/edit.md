# Edit tab

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md) · [References](references.md)

Putting models and layers in the right place, and correcting outlines. Nothing here changes a file: every edit is kept
in the project and replayed when the project opens.

| Button | What it does |
|---|---|
| **Align (point pairs)** | split screen: pick matching points on a reference model and on the model to move |
| **Crop / divide model** | remove bad parts of a model with a lasso, or cut it into its contexts |
| **Reproject mesh** | fix the position of one model: coordinate system or your own `.prj`, axes, up axis, offset |
| **Georeference** | place a raster or layer: from control points (Helmert, polynomial, thin plate spline and more), by hand, or by reprojecting |
| **Edit geometry** | correct a polygon's vertices; the corrections go to a fix list |

## The usual order for new models

1. **Align** a model that is not georeferenced.
2. **Crop** what should not be there, then **divide** an end-of-day model into the contexts it shows.
3. Tick it *Done* in the [Work list](work-list.md).

## Align (point pairs)

The screen splits: the **reference** on the left (a model already in place, usually an end-of-season model of the
trench) and the **model to align** on the right.

1. **Start picking**: click a feature on the left, then the same feature on the right (a stone corner, a nail, a
   target). The pairs are numbered on both sides.
2. Pick at least 3 pairs, spread round the model and not in a line; 5 to 8 is better.
3. Check the **residuals**: how far each pair is off after the fit. A pair much worse than the others is usually a
   mis-click: delete it.
4. **Apply alignment**.

| Choice | Use it when |
|---|---|
| *Align to* **another model** | a model of the same place is already in the right position |
| *Align to* **known points** | you have surveyed targets. Import a CSV (name, E, N, Z) or type them, then click each on the model. |
| *Also adjust scale* | the model was built without a scale bar |
| *Rotate about the vertical only* | the model is already level |
| *Show the aligned model over the reference* | to check the fit by eye before applying |

**How it is calculated.** The move, turn (and scale) that brings the picked points closest to their partners, in the
least-squares sense, is found in one step ([Horn 1987](references.md#horn-1987)). The residuals are what is left over.

**Limits.** Three points in a line fix nothing about the turn round that line. Points close together fit well there
and badly far away, so spread them over the whole model. The way of working follows CloudCompare's tool of the same
name; no code of it is used.

## Crop / divide model

- **Draw lasso**, click round the part to cut, double-click to close. *Remove inside* or *Keep inside*.
- The lasso cuts through everything behind it, so turn the view first.
- *Snap cut points to polygon outlines* makes a cut follow a context's outline exactly.
- *Undo last cut* and *Remove all cuts* take cuts back. **Export OBJ…** writes the cut model as a new file.

**Divide into contexts.** Click the model and choose its context: that context's polygons are shown to say where to
cut. *Select by polygon* draws the lasso for you from the polygon; *Split by all polygons* does every context shown in
one go. **Save part** writes the part as a new model in the trench's folder, already aligned and linked to its context.

Cuts are saved in the project and applied every time the model loads: the model file itself is never changed. Whether
a point is inside the lasso is the standard crossing test ([Franklin, PNPOLY](references.md#franklin-pnpoly)).

## Reproject mesh

For **one** model that sits in the wrong place: say what coordinate system its numbers are in (an EPSG code or your
own `.prj` file), which axis is up, whether axes are swapped, and an offset. The other models of its folder are not
changed. The projection is the transverse Mercator of [Karney (2011)](references.md#karney-2011), which covers UTM, local site grids and the Greek
Grid; the parameters of each system are those of the [EPSG dataset](references.md#epsg).

## Georeference

Puts a raster (a scanned plan, a photograph, a map) or a layer (points, lines, polygons, a database layer) in its right
place. The original numbers are never changed; *Remove transform* puts everything back. A raster with no position of its
own is shown where you were looking, marked *not placed yet*, with a *Georeference…* button on its row.

| Do | What it is for |
|---|---|
| **Control points** | you say where points of the layer belong, and choose the method that fits them |
| **By hand (drag, turn, scale)** | drag it into place in the view, or type a shift, a turn and a scale |
| **Reproject** | the layer's numbers are in another coordinate system (a local site grid, the Greek Grid) |
| **Heights only** | the layer's heights are on another height system |

**A picture from a file.** *Add a picture from a file…* in the pane takes a PNG, JPEG, WebP or TIFF that has no
position (a scanned plan, a photograph of a drawing, a map), adds it to the project's rasters and opens the pane on it.
A GeoTIFF or a picture with a world file can be chosen too.

**Control points.** A control point is a pair: a point of the layer, and where it belongs. Press *Add points by
clicking*, click the point on the layer, then click where it belongs (on a model, a point, a line, a polygon or another
raster); repeat. Or type or paste them, one per line: `from E, from N, to E, to N`. Orange marks show the points on the
layer, green marks where they belong.

**The methods.** The names are those of QGIS and GDAL, so a fit can be compared with one made there.

| Method | Needs | What it can do |
|---|---|---|
| **Shift only** | 1 point | move |
| **Linear** | 2 points | move, and a scale for each axis; no turning |
| **Helmert** | 2 points | move, turn and one scale: shapes stay shapes ([Umeyama 1991](references.md#umeyama-1991)) |
| **Polynomial 1** | 3 points, not in a line | also stretch and shear (an affine fit) |
| **Polynomial 2** | 6 points | one smooth bend |
| **Polynomial 3** | 10 points | a double bend; unreliable outside the points |
| **Projective** | 4 points | a flat thing photographed at an angle ([Hartley and Zisserman 2003](references.md#hartley-zisserman-2003)) |
| **Thin plate spline** | 3 points | passes through every point exactly and bends locally ([Bookstein 1989](references.md#bookstein-1989)) |

- Give more points than the minimum. With only the minimum, the fit passes through them all and its error is zero,
  which says nothing.
- The table lists the error of each point and the RMSE (the root mean square error, in metres). The worst point is marked.
- Use Helmert unless you know the drawing is distorted. Each step down the table can hide a wrong control point by
  bending the layer to fit it.
- A thin plate spline always has zero error, so the table adds a column *without it*: how far each point lands from its
  place when the fit is made without that point. A wrong point stands out there.
- The four straight methods (Shift, Linear, Helmert, Polynomial 1) move a raster as it is. The four that bend it redraw
  it, which takes a moment on a large picture.
- The polynomial fits are least squares on coordinates brought to zero mean and unit size
  ([Hartley 1997](references.md#hartley-1997)).

**By hand.** *Drag it in the view* moves the layer with the mouse, from where it is now: drag to move, *Shift* + drag
to turn, *Ctrl* + drag to make it larger or smaller (both about its centre). The right button and the wheel still move
the view. Nothing is kept until *Apply*. Typed numbers start from the layer's original position. A layer placed by a
bending fit or by a change of coordinate system cannot be dragged further.

**Save it for use elsewhere.** At the foot of the pane, once the placing is applied:

| What | When to use it |
|---|---|
| **Save as GeoTIFF** | one file that carries its position and the project's coordinate system. *Size*: as shown, or the full size of the original (up to 4,096 cells on the longer side). A picture that was turned or bent is redrawn north-up |
| **Save a world file for the original** | a small text file (`.pgw`, `.jgw`, `.tfw`) to put beside the original picture, with the same name. The picture is not redrawn, so nothing is lost. Only for a placing that does not bend it; it does not say which coordinate system it is in |
| **Export this layer…** | for a shapes layer: opens *Export shapes* on it (shapefile, GeoPackage, GeoJSON, CSV), in its new place |

A raster that is not placed yet is not saved: it would only carry the spot where it happens to be shown.

**Heights.** The project's heights are above the geoid (sea level, EGM2008). Raw GNSS heights are above the ellipsoid:
choose *ellipsoidal* and type the geoid height N at the site, and the program subtracts it (H = h − N). You type N;
the program does not look it up.

## Edit geometry

The database is never written to.

1. Choose a polygon: click its outline, or search for it.
2. Drag the white handles, or type east and north in the table. **+** adds a vertex after the selected one, **×**
   deletes it. A vertex far from the others (a missing decimal place, say) is marked red.
3. *Untangle crossing edges* repairs an outline that crosses itself.
4. **Add to fix list**, with a note.

The corrections are collected in a **fix list**, downloaded as SQL or CSV for the person who looks after the database
to review and apply. Corrected polygons are drawn corrected here in the meantime.
