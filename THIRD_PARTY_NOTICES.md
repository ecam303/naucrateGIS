# Third-party software

web3dgis itself is licensed under the GNU General Public License v3.0 or later (see
[LICENSE](LICENSE)). It bundles the following libraries, unchanged, under their own
licences, which are compatible with the GPL (LibreDWG is itself GPL-3.0):

| Library | Version | Licence | Files | Used for |
|---|---|---|---|---|
| [three.js](https://threejs.org) | r170 | MIT, © 2010-2024 three.js authors | `app/vendor/three.module.js`, `app/vendor/addons/`, licence in `app/vendor/THREE_LICENSE` | 3D rendering, model loaders (DAE, FBX, glTF, PLY, STL), orbit controls |
| [geotiff.js](https://geotiffjs.github.io) | 2.1 | MIT | `app/vendor/geotiff.js` (an esbuild bundle). One change: its last line, the `export` list, also names the library's own `GeoTIFF` and `BaseSource` classes (`wt` and `ae` in the bundle), so the hosted copy can read IKAROS's rasters over HTTP with a sign-in token (`js/ikaros/rasters.js`). | reading GeoTIFF / COG rasters |
| [sql.js](https://sql.js.org) | 1.x | MIT, licence in `app/vendor/SQLJS_LICENSE` | `app/vendor/sql-wasm.js`, `app/vendor/sql-wasm.wasm` | reading GeoPackages (SQLite) |
| [Turf.js](https://turfjs.org) | 7.2 | MIT, © 2017 TurfJS, licence in `app/vendor/TURF_LICENSE` | `app/vendor/turf.mjs` (a bundle of union, intersect, difference, dissolve, point-in-polygon, point-on-feature and helpers, made with esbuild) | vector tools |
| [keycloak-js](https://www.keycloak.org/securing-apps/javascript-adapter) | 26.2.5 | Apache-2.0, © Red Hat, licence in `app/vendor/KEYCLOAK_LICENSE` | `app/vendor/keycloak/keycloak.js`, `app/vendor/keycloak/deprecations.js` (the package's `lib/`, unchanged) | signing in to IKAROS in the hosted copy (ikaros-mima#100) |
| [proj4js](https://github.com/proj4js/proj4js) | 2.23.1 | MIT, © the proj4js authors; licence in `app/vendor/proj4/LICENSE.md` | `app/vendor/proj4/proj4.esm.min.js` (the package's `lib/` joined into one module with esbuild and minified; no change to its code) |
| Table of projected coordinate systems | PROJ 9.8.1 database, EPSG v12.029 | Made by `tools/make_epsg_table.py` from the database of [PROJ](https://proj.org) (MIT/X11, © Frank Warmerdam and the PROJ contributors), which carries the EPSG Geodetic Parameter Dataset (© IOGP, [epsg.org](https://epsg.org), used under its terms of use). It is a derived, reduced form of the dataset (PROJ strings, names, areas of use, one datum shift per grid), not the dataset itself; the EPSG register is the authority. | `app/vendor/epsg/projected.json` |
| [mdb-reader](https://github.com/andipaetzold/mdb-reader) | 4.0.0 | MIT, © Andi Pätzold; licence in `app/vendor/mdb-reader/LICENSE`. Joined into one module with the 62 packages it needs in a browser (buffer, pako, fast-xml-parser, browserify-aes, create-hash, stream-browserify, readable-stream and their dependencies: MIT, ISC, BSD-3-Clause, Zlib); every package, version and licence is listed in `app/vendor/mdb-reader/PACKAGES.md`, and the licence comments found in them are in `app/vendor/mdb-reader/LEGAL.txt` | `app/vendor/mdb-reader/mdb-reader.esm.min.js` (reads Microsoft Access files; loaded only when one is chosen) |
| [fflate](https://101arrowz.github.io/fflate) | 0.8.2 | MIT, © Arjun Barrett | `app/vendor/addons/libs/fflate.module.js` (comes with three.js's FBX loader) | inflating the compressed parts of FBX files |
| [psycopg](https://www.psycopg.org) | 3.x | LGPL-3.0 | installed by pip, not bundled | the local server's PostgreSQL connection |
| [pdf.js](https://mozilla.github.io/pdf.js/) (`pdfjs-dist`) | 6.5.438 | Apache-2.0, © Mozilla and contributors; licence in `app/vendor/pdfjs/LICENSE` (the image-codec licences are `LICENSE_JBIG2`, `LICENSE_OPENJPEG`, `LICENSE_QCMS` in `app/vendor/pdfjs/wasm/`) | `app/vendor/pdfjs/pdf.min.mjs`, `app/vendor/pdfjs/pdf.worker.min.mjs`, `app/vendor/pdfjs/wasm/` (`jbig2.wasm`, `openjpeg.wasm`, `qcms_bg.wasm`, `quickjs-eval.wasm` and their fallbacks), unchanged | drawing the pages of a PDF plan to a picture (Plan Studio) |
| [libredwg-web](https://github.com/mlightcad/libredwg-web) (`@mlightcad/libredwg-web`, a WebAssembly build of [GNU LibreDWG](https://www.gnu.org/software/libredwg/)) | 0.9.6 | GPL-3.0, © Free Software Foundation and the LibreDWG authors, © mlightcad for the wrapper; licence in `app/vendor/libredwg/COPYING` | `app/vendor/libredwg/dist/libredwg-web.js`, `app/vendor/libredwg/wasm/libredwg-web.js`, `app/vendor/libredwg/wasm/libredwg-web.wasm` (about 8 MB, loaded only when a DWG file is opened), unchanged | reading DWG plans (Plan Studio) |

Partner logos (`app/img/keros_logo.png`,
`app/img/ikaros_logo.png`, kept out of the repository) belong to their owners and are **not** covered by the GPL. They
are kept out of the public repository until their owners agree; the app works without them.

## Methods and references (no code copied)

The relief visualisation tools (`app/js/relief.js`) are written from the published methods; no code from the
[Relief Visualization Toolbox](https://iaps.zrc-sazu.si/en/rvt) (RVT, ZRC SAZU, Apache License 2.0, a licence compatible with the GPL-3.0-or-later)
is included. RVT popularised these visualisations and asks its users to cite its papers, so the tool window and the notes of every result cite them:

- Zakšek, K., Oštir, K., Kokalj, Ž. 2011. Sky-View Factor as a Relief Visualization Technique. *Remote Sensing* 3(2): 398-415.
- Kokalj, Ž., Zakšek, K., Oštir, K. 2011. Application of Sky-View Factor for the Visualization of Historic Landscape Features in Lidar-Derived Relief Models. *Antiquity* 85(327): 263-273.
- Kokalj, Ž., Somrak, M. 2019. Why Not a Single Image? Combining Visualizations to Facilitate Fieldwork and On-Screen Mapping. *Remote Sensing* 11(7): 747.
- Yokoyama, R., Shirasawa, M., Pike, R.J. 2002. Visualizing Topography by Openness. *Photogrammetric Engineering & Remote Sensing* 68(3): 257-265.
- Hesse, R. 2010. LiDAR-derived Local Relief Models: a new tool for archaeological prospection. *Archaeological Prospection* 17(2): 67-72.
- Devereux, B.J., Amable, G.S., Crow, P. 2008. Visualisation of LiDAR terrain models for archaeological feature detection. *Antiquity* 82(317): 470-479.

## Considered, not used

| Software | Licence | Why not (yet) |
|---|---|---|
| [access-parser](https://pypi.org/project/access-parser/) | Apache-2.0 (compatible) | Would read `.mdb` / `.accdb` tables in pure Python. Not added yet: it cannot read OLE fields and reads memo fields only in part, so it would be offered with those limits stated. |
| mdbtools | GPL / LGPL | A separate command-line program; avoided so that nothing has to be installed or shipped alongside. |


- VAT / Combined VAT: Kokalj, Ž., Somrak, M. 2019. Why Not a Single Image? Combining Visualizations to Facilitate Fieldwork and On-Screen Mapping. Remote Sensing 11(7): 747 (blend recipe and flat-terrain stretches); layer stretches for general terrain as in RVT's published "VAT - Archaeological" combination (rvt-py, Apache-2.0). Method re-implemented, no code copied.

## Short pieces of code with their own notice

**PNPOLY** (point-in-polygon crossing test, used in several modules; see docs/SOURCES.md §2b). The notice below is kept because
the test appears in this well-known form:

> Copyright (c) 1970-2003, Wm. Randolph Franklin
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> 1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimers.
> 2. Redistributions in binary form must reproduce the above copyright notice in the documentation and/or other materials provided with the distribution.
> 3. The name of W. Randolph Franklin may not be used to endorse or promote products derived from this Software without specific prior written permission.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.

⚠ The conditions and the copyright line match the notice carried by published copies of PNPOLY (for example the Rust crate `pnpoly` and the Debian `astropy-regions` source, checked 27 Nov 2026); the author's own page (https://wrfranklin.org/Research/Short_Notes/pnpoly.html, section "License to Use") was not reachable and must be compared before the repository goes public.

Public-domain pieces (mulberry32, the MurmurHash3 finalizer, Abramowitz & Stegun 26.2.17) need no notice but are credited in docs/SOURCES.md §2c.
