// SPDX-License-Identifier: GPL-3.0-or-later
// Second step of tools/make_epsg_table.py (which runs this): every grid of app/vendor/epsg/projected.json is computed
// once with proj4js, the library the program uses, and compared with PROJ at the centre of the grid's area of use.
//   * The projection itself, against PROJ given the SAME string: must agree to 1 cm and come back through the inverse.
//     A grid that does not is TAKEN OUT of the table (proj4js does not have that projection, or has it differently).
//   * The shift to WGS 84, against PROJ's own best transformation: where the two differ by more than three times the
//     stated accuracy (and by more than 6 m), the shift is marked as not known (-1), so the program warns.
// The reference numbers are in tools/.epsg_reference.json, written by the Python step.
import proj4 from '../app/vendor/proj4/proj4.esm.min.js';
import { readFileSync, writeFileSync } from 'node:fs';
const here = (p) => new URL(p, import.meta.url);
const doc = JSON.parse(readFileSync(here('../app/vendor/epsg/projected.json'))), ref = JSON.parse(readFileSync(here('./.epsg_reference.json')));
const say = console.log; console.log = () => {};                    // proj4js prints when it meets something it skips
let kept = 0, out = 0, unsure = 0;
for (const [c, e] of Object.entries(doc.crs)) {
  const x = ref[c]; let good = false;
  try {
    const P = proj4('WGS84', e[1]);
    if (x) {
      const [E, N] = P.forward([x[0], x[1]]), back = P.inverse([E, N]);
      const k = /us-ft/.test(e[1]) ? 1200 / 3937 : /\+units=ft/.test(e[1]) ? 0.3048 : 1;
      good = Math.hypot(E - x[4], N - x[5]) * k < 0.01 && Math.abs(back[0] - x[0]) < 1e-7 && Math.abs(back[1] - x[1]) < 1e-7;
      if (good && e[4] !== -1 && Math.hypot(E - x[2], N - x[3]) * k > Math.max(3 * (e[4] || 2), 6)) { e[4] = -1; unsure++; }
    }
  } catch { good = false; }
  if (good) kept++; else { delete doc.crs[c]; out++; }
}
console.log = say;
writeFileSync(here('../app/vendor/epsg/projected.json'), JSON.stringify(doc));
console.log(`${kept} grids kept, ${out} taken out (proj4js and PROJ disagree, or no reference), ${unsure} shifts marked as not known`);
