# Naucrate GIS: the guide

A guide to the plain ("Vanilla") set-up of Naucrate GIS: the program as anyone gets it, with their own models and their
own database or none. It shows what the program can do, how to start, and how to use each tab.

> **Every picture here shows a made-up site, "Tell Example".** Its trenches, contexts, finds and counts are invented
> (`docs/guide/tools/make_guide_site.py`), and so are its old plan, thin section, object model and soil values
> (`docs/guide/tools/guide_extras.py`). Nothing in this guide is real excavation data.

![The whole screen with the made-up site open](img/overview.png)

## Where to start

| If you want to… | Read |
|---|---|
| See what it can do, in pictures | [What it can do](#what-it-can-do), below |
| Install it and open your first project | [Get started](getting-started.md) |
| Find your way around the screen | [The screen](the-screen.md) |
| Do one particular thing | the page of its tab, in the table below; or the **?** at the right of the tabs in the program |
| Know how a result is worked out, and what to cite | the page of its tab says it for every tool; the full list is in [References](references.md) |

## The tabs

Each page explains every tool of its tab: what it is for, how to run it, how the result is worked out, how to read it and
its limits, with the publication the method comes from.

| Tab | What it is for | Page |
|---|---|---|
| **Project** | Open, save, add models and data, check the project | [Project](project.md) |
| **Symbology** | Colour and label the layers | [Symbology](symbology.md) |
| **Query** | Find records and show their models | [Query](query.md) |
| **Analysis** | Measure, cut sections, volumes, find maps, terrain tools | [Analysis](analysis.md) |
| **Edit** | Align and crop models, place layers, correct outlines | [Edit](edit.md) |
| **Charts** | Charts of finds | [Charts](charts.md) |
| **Correlations** | Do two measures go together? | [Correlations](correlations.md) |
| **Landscape** | Where kinds of finds occur; known sites; regional terrain | [Landscape](landscape.md) |
| **Layout** | Maps for print | [Layout](layout.md) |
| **Objects** | 3D models of single finds | [Objects](objects.md) |
| **Architecture** | Wall phases and reconstructions | [Architecture](architecture.md) |
| **Sections** | Thin sections and baulk sections | [Sections](sections.md) |
| **Annotations** | Notes pinned on the site | [Annotations](annotations.md) |
| **Plan Studio** | Old plans, levels and find lists into 3D | [Plan Studio](plan-studio.md) |
| **Work list** | Models still to align and divide | [Work list](work-list.md) |

You do not need all of them. *Project → Settings → Tab organisation* chooses which tabs are shown and in what order;
*Simple mode* shows a short set.

## What it can do

**Your 3D models and your records in one view.** Open the folder that holds your models. Nothing is uploaded and no
file is changed. Connect a PostgreSQL / PostGIS database and its layers lie on the models; click anything for its record.

![A pop-up with the record of a clicked sub-unit](img/popup.png)

**Colour by any column.** One colour, a colour per value, or classes of a number, with a legend.

![The finds coloured by category](img/symbology.png)

**Cut a section anywhere.** Click two points. Look at the cut face-on, fill the contexts, export it with a scale bar.

![A section through trench A, seen face-on](img/section.png)

**The Harris matrix of a trench**, drawn from the stratigraphic relationships in the database and coloured by phase.

![The Harris matrix of trench A in the Models list](img/harris_matrix.png)

**Bulk finds on the map.** Counts or weights per sub-unit, context, trench or area, as shaded polygons or dots.

![Pottery counts per sub-unit as shaded polygons](img/bulk_finds.png)

**Where the finds cluster.** Find density is coloured onto the model surfaces.

![Find density on the surfaces of both trenches](img/find_density.png)

**Charts with the numbers beside them**: composition, comparison, diversity, rarefaction, cross-tables.

![The Charts tab: composition of finds per context](img/charts.png)

**Play the excavation through time.** Each surface appears on the day its context was opened.

![The Timeline part-way through the season](img/timeline.png)

**The same questions across places.** Where a kind of find occurs, what two places share, what lies near a place.

![The Landscape tab: where pottery occurs, by context](img/landscape.png)

**A map for print**, with legend, scale bar and north arrow, exported as PDF, PNG or JPG.

![The layout editor with a new page](img/layout.png)

**Notes on the site**, with an author, a date and open or done.

![A note pinned on a context](img/annotations.png)

**Phases of the walls.** Colour parts of an end-of-season model and give each a phase.

![Two walls, two phases](img/architecture.png)

**Old plans on the ground.** A scanned plan is placed by a few known points; outlines, levels and finds are read off it.

![An old plan in Plan Studio](img/plan_studio.png)

**Single finds in 3D**, each beside its record.

![An object model with its find record](img/objects.png)

**Thin sections and soil chemistry** have their own tabs: [Sections](sections.md), [Correlations](correlations.md).

It also checks the project for you ([Project health](project.md#check-the-project)), and has short help built in
([the ? panel](the-screen.md#help-inside-the-program)).

## What it does not do

- It **reads** the database and never writes to it. Corrections go to a list you review and apply yourself.
- It does not change your model files. Alignments, cuts and links are kept in the project and replayed.
- Point clouds (LAS, LAZ, E57) are not read. Models are OBJ, DAE, FBX, glTF / GLB, PLY or STL.
- A DEM or orthophoto is shown at reduced size by default, so a large landscape tile is a backdrop, not full detail.
- Some tabs expect particular data: Correlations needs soil-chemistry results, Objects needs a folder of object models,
  Architecture works from an end-of-season model.

## About this guide

- It describes version 0.9.62 with what has been added since (December 2026).
- The texts follow the program's own help panel and button notes. If a page and the program disagree, the program is right:
  please report it.
- **It is checked for completeness.** `node docs/guide/tools/check_guide.mjs` fails when a button of any tab, or one of
  the vector and raster tools, is not named on its page, and when a citation has no entry in the
  [References](references.md). It cannot check what lies inside a pane or a dialog: those were written by reading
  each one.
- **What a citation means here.** It names where a method comes from. Entries marked ⚠ in the References have not yet
  been compared with the original publication.
- The technical documentation (how it is built, file formats, methods and their sources) is one folder up, in
  [`docs/`](../) and the [README](../../README.md).

### Making the pictures again

The pictures are taken by a script from the made-up site, so they can be remade when the program changes:

```bash
python docs/guide/tools/make_guide_site.py                             # the made-up site -> app/__testdata_guide
python server.py --config <config.toml> --create-starter-tables --srid 32631
psql -d <database> -f app/__testdata_guide/guide_rows.sql               # its invented records
python server.py --config <config.toml> --no-browser                    # the plain set-up, on that database
python docs/guide/tools/make_screenshots.py --url http://127.0.0.1:8765/
node docs/guide/tools/check_guide.mjs                                   # every tab has a page, every link resolves
```

`config.toml` here is a copy of `config.example.toml` pointing at an empty test database, with an `[objects]` block
for the made-up object model (the lines are at the top of `make_screenshots.py`). The script needs Playwright,
Chrome and Pillow. The 3D view in the pictures is drawn without a graphics card, so it looks a little plainer than on
your computer.
