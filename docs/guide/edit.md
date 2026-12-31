# Edit tab

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md) · [References](references.md)

Putting models and layers in the right place, and correcting outlines. Nothing here changes a file: every edit is kept
in the project and replayed when the project opens.

| Button | What it does |
|---|---|
| **Align (point pairs)** | split screen: pick matching points on a reference model and on the model to move |
| **Crop / divide model** | remove bad parts of a model with a lasso, or cut it into its contexts |
| **Reproject mesh** | fix the position of one model: coordinate system or your own `.prj`, axes, up axis, offset |
| **Reproject / warp layer** | place a layer or raster: reproject, move / turn / scale, or warp to control points |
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

## Reproject / warp layer

Puts a layer (points, lines, polygons, a database layer) or a raster in the right place. The original numbers are never
changed; *Remove transform* puts everything back.

| Do | What it is for |
|---|---|
| **Reproject** | the layer's numbers are in another coordinate system (a local site grid, the Greek Grid) |
| **Move / turn / scale** | type a shift east and north, a turn and a scale, about the centre of the layer |
| **Warp (control points)** | one line per control point: where a point of the layer is, and where it should be |
| **Heights only** | the layer's heights are on another height system |

**The three warps**

| Method | Needs | What it can do |
|---|---|---|
| **Shift only** | 1 point or more | move |
| **Similarity** | 2 points or more | move, turn and one scale: shapes stay shapes ([Umeyama 1991](references.md#umeyama-1991)) |
| **Affine** | 3 points or more, spread over an area | also stretch and shear (rubber-sheeting), by least squares |

Use the similarity unless you know the drawing is stretched: an affine fit will hide a bad control point by bending
the whole layer.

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
