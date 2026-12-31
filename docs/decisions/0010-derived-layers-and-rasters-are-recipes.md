# 0010 Tool results are new layers or recipes; the originals never change

**Context.** Contours, buffers, hillshade and the other tools turn data into new data. Saving every
result as a big array in the project file would make projects heavy; changing a source in place would
break the archive principle (decision 0003).

**Decision.**
- Vector results are ordinary shapes layers (features stored in the project, like imported shapes).
- Raster results (hillshade, slope, aspect, clipped DEM, difference) are stored as a **recipe**
  (`raster.derived = { op, from, params }`, plus the clip polygons) and worked out again when the
  project opens, after their source DEM has loaded.
- Geometry operations use **Turf.js** (MIT), bundled as `app/vendor/turf.mjs` with esbuild: only the
  functions used, so there is still no build step for the app (decision 0005). Buffers are our own planar
  construction because Turf's buffer works on the globe in degrees; areas and lengths are planar, in
  metres of the project grid.

**Consequences.** A project stays small and follows its sources. A derived raster whose source is
missing shows an error until the source is back. Heavy tools on very large layers run in the browser
and refuse above a size limit (buffer: 30,000 line segments) instead of freezing it.
