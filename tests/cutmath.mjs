// SPDX-License-Identifier: GPL-3.0-or-later
// Which triangles a model's cuts keep (app/js/cutmath.js keptIndex), as crop.js applies them to a model from disk and
// main/10d to each tile of a model streamed from the database (NaucrateGIS#41). Cuts are in absolute coordinates; a
// triangle is in when its centre is.
import { keptIndex, insidePlan } from '../app/js/cutmath.js';

let pass = 0, fail = 0;
const check = (n, c, i = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Two triangles side by side, in a mesh's own frame: A (centre x 1) and B (centre x 11).
const pos = new Float32Array([0, 0, 0, 2, 0, 0, 1, 2, 0, 10, 0, 0, 12, 0, 0, 11, 2, 0]);
const full = new Uint16Array([0, 1, 2, 3, 4, 5]);
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const shifted = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 375800, 4083200, 5, 1];     // the mesh's frame -> absolute
const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const plan = (mode, ring) => ({ kind: 'plan', polys: [[ring]], mode });

check('no cuts: every triangle', eq([...keptIndex(full, pos, I, [])], [0, 1, 2, 3, 4, 5]));
check('remove inside a plan polygon', eq([...keptIndex(full, pos, I, [plan('remove', square(-1, -1, 3, 3))])], [3, 4, 5]));
check('keep inside a plan polygon', eq([...keptIndex(full, pos, I, [plan('keep', square(-1, -1, 3, 3))])], [0, 1, 2]));
check('the cut is in absolute coordinates: the mesh frame\'s shift counts',
  eq([...keptIndex(full, pos, shifted, [plan('remove', square(375809, 4083199, 375813, 4083203))])], [0, 1, 2])
  && eq([...keptIndex(full, pos, I, [plan('remove', square(375809, 4083199, 375813, 4083203))])], [0, 1, 2, 3, 4, 5]));
check('cuts apply in order: keep both, then remove one', eq([...keptIndex(full, pos, I, [plan('keep', square(-1, -1, 13, 3)), plan('remove', square(9, -1, 13, 3))])], [0, 1, 2]));
check('the list keeps its type (16 or 32 bit)', keptIndex(full, pos, I, []) instanceof Uint16Array
  && keptIndex(new Uint32Array(full), pos, I, []) instanceof Uint32Array);
// a lasso cut: the view straight down (x, y -> normalised -1..1 over x 0..20, y -10..10), w = 1
const view = [0.1, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, 0, 0, -1, 0, 0, 1];
check('a lasso removes what lies inside it in that view, at any depth', eq([...keptIndex(full, pos, I, [{ kind: 'lasso', m: view, poly: square(-1, -1, -0.5, 1), mode: 'remove' }])], [3, 4, 5]));
const behind = [0.1, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, 0, 0, -1, 0, 0, -1];
check('nothing behind the camera is in the lasso', eq([...keptIndex(full, pos, I, [{ kind: 'lasso', m: behind, poly: square(-9, -9, 9, 9), mode: 'remove' }])], [0, 1, 2, 3, 4, 5]));
check('a hole in a plan polygon is outside it', !insidePlan(5, 5, { polys: [[square(0, 0, 10, 10), square(4, 4, 6, 6)]] }) && insidePlan(1, 1, { polys: [[square(0, 0, 10, 10), square(4, 4, 6, 6)]] }));

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
