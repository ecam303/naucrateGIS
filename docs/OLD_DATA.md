# Plan Studio and local grids

For excavation records that have no modern 3D data: level books, find lists and (in later steps) baulk section drawings and plans.
Open it from the **Plan Studio** tab (it replaces Plans & levels; plans and drawings are reached from question 1; several can be open at once, turned, and overlaid, see [PLANS.md](PLANS.md)). The design notes are in the project's "Old site data to 3D" and "Local grid" documents.

## The three questions (left panel)

1. **What have you got?** Level book (distance along a baseline, offset, level), coordinate list / finds. Baulk section and drawing are shown as "next step".
2. **How was it recorded?** Units (metres, centimetres, feet), which side positive offsets lie on (looking from the baseline start), and a free note on the field method.
3. **Do you know any real-world points?** Not yet (work locally) · two or more points known in both systems · one point and a bearing · one point, axes assumed to point north. Heights are linked separately: relative, benchmarks (local level + real height), a known offset, or GNSS ellipsoid heights with a geoid undulation.

## Click, then type

In the work area, click where a point is. A small box opens beside it asking for the level (and a name, along and offset, pre-filled from where you clicked). OK adds it; Enter does the same; Esc or a click elsewhere cancels. The Plans & levels studio now works the same way for control points, levels and finds.

## Real-world points from recent data

Beside each real-world point there is **Pick**, and **Add a point from recent data** under the table. The studio steps aside. In the bar over the viewer, choose where to zoom (everything visible, a trench, a layer), then click a model, a find, a line or a polygon. With *snap* ticked the click goes to the nearest corner of the polygon or line; a model click gives the surface point, which is rough. Esc cancels.

## Local grids

A local grid keeps the numbers exactly as recorded, and says how they link to the project's coordinates, if they do yet. Nothing is overwritten: the link is applied when something is drawn or exported, so linking a grid later (or correcting it) moves everything built on it.

| Label | Meaning |
|---|---|
| Measured and checked | Two or more points fit within the tolerance (three or more give a typical error; two points check the taped length against the real distance) |
| Measured, not checked | One point and a bearing; or one benchmark |
| Assumed | Shift only, axes assumed parallel to grid north |
| Check failed | The error is larger than the tolerance (default 5 cm) |
| Not placed | No link yet: the points stay local; no layer can be made, the CSV keeps the local numbers |

Warnings: a scale far from 1 (a typing slip or a wrong unit), points less than a metre apart (turn and scale poorly fixed), and mirrored offsets (needs three or more points: the fit is better if positive offsets lie on the other side).
