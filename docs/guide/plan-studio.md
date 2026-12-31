# Plan Studio tab

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md) · [References](references.md)

Old excavation records into 3D, without any modern 3D data: level books, find lists, plans and section drawings.

**Open the studio** asks three questions and then gives you the tools for your case:

1. **What have you got?** (a plan or drawing, a level book, a find list)
2. **How was it recorded?** (units, which way the offsets run)
3. **Do you know any real-world points?** (not yet; two or more points; one point and a bearing; one point, axes to north)

| You have | The studio lets you |
|---|---|
| A plan or drawing (scan, PDF, DWG) | place it with control points, trace outlines, read levels off it |
| A level book | type levels against a datum |
| A find list with measurements from a baseline | put the finds in place by click-then-type |

## Put an old plan on the ground

![An old plan with three control points](img/plan_studio.png)

1. In the studio choose *a plan or drawing*, then add the picture (JPEG, PNG, TIFF, SVG, DXF, DWG or PDF).
2. **Control point**: click a point on the plan whose real position you know (a grid cross, a baseline end, a datum
   peg), then type its E and N in the list on the left. *Map* picks the position from the 3D view instead.
3. With two or more points the plan is moved, turned and scaled to fit. The line under the list says how well:
   the scale, the turn and the typical error in metres.
4. **Outline** traces a context, **Level** reads a spot height, **Find** places a find.

The plan in the picture is an invented drawing of the made-up trench, placed by three of its grid pegs.

- Records are kept in a **local grid** (distance along a baseline, offset from it, a level on the site datum). The grid
  can be tied to real-world coordinates now or later, and everything in it moves with it.
- **New grid** starts one; a project can hold several.

More: [Old site data](../OLD_DATA.md) and [Plans](../PLANS.md).

## How a plan is fitted, and how to read the fit

| Points you give | Fit | Source |
|---|---|---|
| 2 or more | move, turn and one scale: shapes stay shapes | [Umeyama 1991](references.md#umeyama-1991) |
| 3 or more, spread out | affine: also stretch and shear, for a drawing that shrank unevenly | least squares |
| 1 point and a bearing | move and turn; the scale is taken as 1 | standard survey practice |

- The **typical error** under the list is how far the control points are off after the fit, in metres. Compare it with
  how precisely the plan itself was drawn and measured.
- A scale far from the plan's stated scale, or a mirrored fit, usually means two control points were swapped. The
  program warns about a mirrored fit.
- **Bearings.** A bearing from a compass is magnetic. Grid bearing = true bearing − meridian convergence, and
  true = magnetic + declination. You type both numbers; the program looks nothing up.
- **Heights.** Levels in a level book are relative to the site datum. The offset to real heights is the average of
  (real height − local level) over your benchmarks, and the spread between benchmarks is shown as the check.
- A scanned plan has no scale of its own, and neither has a plotted PDF: the scale always comes from control points.

## What can be read

| File | How |
|---|---|
| JPEG, PNG, TIFF, SVG | as a picture |
| PDF | each page is drawn to a picture (pdf.js) |
| DXF | lines, polylines and texts by layer ([DXF Reference](references.md#dxf)) |
| DWG | read by GNU LibreDWG: lines, polylines with arcs, circles, ellipses, splines, texts and blocks |

- **Crop to layer** keeps the parts of a drawing inside a polygon.
