# Naucrate GIS

**An open 3D GIS for excavation archives, in your browser, on your own computer.**
Version: see [VERSION](VERSION) · Licence: [GPL-3.0-or-later](LICENSE) · [How to cite](CITATION.cff)

Naucrate GIS opens the folder that holds your 3D models (photogrammetry of contexts, trenches, objects), lays your
excavation records over them, and gives you the tools of a GIS and of an excavation archive in one view: pop-ups,
symbology, queries, sections, the Harris matrix, volumes, find maps, charts and layouts for print.
Naucrate offers many different types of analysis and recording tools: cutting sections and profiles through 3D data, excavated volumes from polygons or 3D models, find densities and distributions, clustering and hotspot analysis, viewsheds, architectural phasing and Harris Matrix construction and architectural reconstructions, micromorphology and thin-section sample notations, and the georeferencing of legacy plans and section drawings. A new landscape module allows queries to run from the trench to the region, combining excavation and survey data. Moreover, 3D models can be aligned by point pairs, cropped, divided into contexts and linked to their excavation records.


- **Nothing is uploaded.** The program runs on your computer (`127.0.0.1`). Your models are read where they are. A cache allows for a limited offline option.
- **Your files are never changed.** Alignments, cuts and links are kept in a small project file and replayed.
- **Your database is only read.** Any PostgreSQL / PostGIS database, or none: spreadsheets and Microsoft Access databases work too. FileMaker support is coming.

![The program with a made-up site open](docs/guide/img/overview.png)

## Start here

| | |
|---|---|
| **[The guide](docs/guide/README.md)** | what it can do in pictures, getting started, and a page for each tab |
| [Get started](docs/guide/getting-started.md) | install, open your models, connect a database |
| The **?** in the program | short answers to "how do I…" |

## Planned

- **Tiled 3D models** (the 3D Tiles format, as Agisoft Metashape exports with *Export tiled model*): very large models
  streamed piece by piece from a folder or a web address, so they open on a small computer. Not in this release.

## Install (Windows)

1. Download this repository as a ZIP (green **Code** button → *Download ZIP*) and unzip it where you will keep it.
2. Double-click **`Install Naucrate GIS.cmd`**. It installs Python when there is none (for your user only), puts a
   **Naucrate GIS** icon on the Desktop and starts the program in Chrome or Edge.
3. From then on, double-click the **Naucrate GIS** icon.

From the source, on any system with Python 3.11 or newer:

```bash
python -m pip install "psycopg[binary]"
python server.py
```

`config.toml` is made from [config.example.toml](config.example.toml) on the first start. It names no database: type
your own in *Database → Database connection…*, or work without one.

## A new excavation database

```bash
python server.py --create-starter-tables --srid 32635     # the EPSG code of your site grid, in metres
```

makes a plain set of recording tables (trench, context, sub-unit, stratigraphy, find, bag, sample, photo, topo point)
that the program recognises by itself. The made-up site in the guide uses exactly these tables.

## Documentation

| Document | What it covers |
|---|---|
| [docs/guide/](docs/guide/README.md) | the guide for users |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | how the program is built |
| [docs/PROJECT_FILES.md](docs/PROJECT_FILES.md) | the project file, field by field |
| [docs/SOURCES.md](docs/SOURCES.md) | where every method, specification and library comes from |
| [docs/LINKING.md](docs/LINKING.md), [docs/OFFLINE.md](docs/OFFLINE.md), [docs/LANDSCAPE.md](docs/LANDSCAPE.md), [docs/OLD_DATA.md](docs/OLD_DATA.md), [docs/PLANS.md](docs/PLANS.md), [docs/LASSO.md](docs/LASSO.md), [docs/CORRELATIONS.md](docs/CORRELATIONS.md) | single features in depth |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md), [CONTRIBUTING.md](CONTRIBUTING.md) | working on the program |
| [CHANGELOG.md](CHANGELOG.md) | what changed in each public version |

## Who made it

Naucrate GIS is designed, written and maintained by Rosie Campbell. It was first developed for the Keros Project.

**Credits.** Hallvard R. Indgjerd ([ORCID 0000-0003-3572-3033](https://orcid.org/0000-0003-3572-3033)) built the
excavation database system the program was first written against and the version of the program that runs with it. In
this public version his contributions include reading large GeoTIFFs from their overviews, opening a project without a
folder (which lets the program start in Safari, Firefox and on an iPad), faster automated tests, and faults he found
and reported. The full list is in [CONTRIBUTORS.md](CONTRIBUTORS.md).

## Licence

GNU General Public License, version 3 or later ([LICENSE](LICENSE)): you may use, study, share and change it; versions
you distribute must stay under the same licence. Bundled libraries keep their own licences, listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). If you use it in research, please cite it as given in
[CITATION.cff](CITATION.cff).

© 2026 Rosie Campbell.
