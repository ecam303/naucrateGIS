# Contributors

Who has made Naucrate GIS what it is, beyond its author. A copy of the program published without its Git history
keeps no record of who wrote or reported what, so it is written down here.

**Rosie Campbell** designed and wrote Naucrate GIS and maintains it.

## Hallvard R. Indgjerd

ORCID [0000-0003-3572-3033](https://orcid.org/0000-0003-3572-3033)

Hallvard built and runs the excavation database system the program was first written against, and has worked in this
repository since December 2026.

### In the program everyone gets

| What | Detail |
|---|---|
| **Large GeoTIFFs are read from their overviews** | The reader said it used a raster's overviews but read the full image and shrank it. He found that and corrected it, so a large orthophoto or DEM opens far faster (`raster.js`, with test rasters made for it) |
| **Height maps compile their shader once** | It was compiled again for every height map; now once for the life of the page. Faster opening for anyone on a slow graphics chip (`drape.js`) |
| **A project with no folder** | A project can be open without a folder to write into, which is what lets the program start in Safari, Firefox and on an iPad (`fsaccess.js`, `tests/no_folder.mjs`) |
| **One doorway to the data** | The switch that lets the same program be answered by a local server or by another backend (`backend.js`), and addresses that work when the program is served from a sub-folder |
| **The tests on GitHub: 54 billed minutes down to 25** | Browser tests run only where they decide something; faster software graphics (Mesa lavapipe); three machines instead of six; a script that measures where a test's time goes (`tests/profile_open.py`) |

### Faults he found and reported

| Issue | Fault |
|---|---|
| #7 | Flat polygons with nothing to drape on: fill and outline drawn at different heights |
| #11 | An empty analysis heading in every find's pop-up (`hide_empty` never reached the page) |
| #12 | "Created by" showed a user id instead of the person |
| #14 | Bag totals left out every bag kept in the sample table |
| #15 | Phase looked up in the wrong vocabulary |

### Ideas and proposals

| Issue | Idea |
|---|---|
| #3 | Ways to speed up the tests on GitHub, which took about 45 minutes; most were then done in #23, #24 and #25 |
| #26 | Gaussian-splat landscapes as a 3D backdrop |
| #27 | Moving to a current three.js |
| #28 | A layout that works on tablets and phones |
| #30 | An iOS / Android app with local data and GNSS |
| #32 | Streaming large models as 3D Tiles |
| #9 | The order in which a unit's outline is chosen: its closing polygon, else its opening polygon, else a mid-level one, else its own geometry |

### Review

He reviews changes to this repository, ran the measurement that showed what the December test changes really saved,
and has checked the program's outlines and counts against the live database.


## How to be listed here

Anyone whose code, fault report, idea or review changes the program is added, with what they did. See
[CONTRIBUTING.md](CONTRIBUTING.md).
