// SPDX-License-Identifier: GPL-3.0-or-later
// The georeferencing methods of xform.js: each must recover a known transformation from control points, and say when it cannot.
import { solveGeoref, GEOREF_METHODS, makeXform, composeAffine, applyAffine, affineParts, manualAffine, describeXform, worldFileNumbers, worldFileText, worldFileExt } from '../app/js/xform.js';
import { parseWorldFile } from '../app/js/raster.js';
let pass = 0, fail = 0;
const check = (n, c, i = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const grid = (k) => { const o = []; for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) o.push([375000 + i * 7.3 + j * 0.4, 4083000 + j * 6.1 - i * 0.2]); return o; };
const pairsOf = (pts, T) => pts.map(p => ({ from: p, to: T(p[0], p[1]) }));
const maxErr = (r, pts, T) => Math.max(...pts.map(p => { const a = r.fwd(p[0], p[1]), b = T(p[0], p[1]); return Math.hypot(a[0] - b[0], a[1] - b[1]); }));
const probe = [[375003.1, 4083004.2], [375011.9, 4083017.5], [375020.2, 4083002.8]];
const cx = 375010, cy = 4083010;

check('eight methods, with the standard names', GEOREF_METHODS.map(m => m.name).join('|') === 'Shift only|Linear|Helmert|Polynomial 1|Polynomial 2|Polynomial 3|Projective|Thin plate spline');
check('the minimum numbers of points are 1, 2, 2, 3, 6, 10, 4, 3', GEOREF_METHODS.map(m => m.need).join() === '1,2,2,3,6,10,4,3');

// shift
let T = (x, y) => [x + 120.5, y - 33.25], r = solveGeoref(pairsOf(grid(2), T), 'shift');
check('Shift: recovers a shift', maxErr(r, probe, T) < 1e-6 && r.rmse < 1e-6 && r.m);
// linear
T = (x, y) => [(x - cx) * 2 + cx + 10, (y - cy) * 0.5 + cy - 4]; r = solveGeoref(pairsOf(grid(3), T), 'linear');
check('Linear: recovers a scale for each axis and a shift, with no turning', maxErr(r, probe, T) < 1e-6 && r.m[1] === 0 && r.m[2] === 0 && Math.abs(r.scaleE - 2) < 1e-9 && Math.abs(r.scaleN - 0.5) < 1e-9);
check('Linear: two points on one east-west line are refused', !!solveGeoref([{ from: [0, 5], to: [1, 1] }, { from: [9, 5], to: [4, 1] }], 'linear').error);
// helmert
const rot = (deg, s, tx, ty) => { const t = deg * Math.PI / 180; return (x, y) => [s * (Math.cos(t) * (x - cx) - Math.sin(t) * (y - cy)) + cx + tx, s * (Math.sin(t) * (x - cx) + Math.cos(t) * (y - cy)) + cy + ty]; };
T = rot(30, 1.2, 100, -50); r = solveGeoref(pairsOf(grid(2), T), 'helmert');
check('Helmert: recovers turn 30 degrees, scale 1.2 and a shift', maxErr(r, probe, T) < 1e-6 && Math.abs(r.rotation - 30) < 1e-6 && Math.abs(r.scale - 1.2) < 1e-9);
check('the old name "similarity" still means Helmert', solveGeoref(pairsOf(grid(2), T), 'similarity').method === 'helmert');
// poly1
T = (x, y) => [1.1 * (x - cx) + 0.3 * (y - cy) + cx + 5, -0.2 * (x - cx) + 0.9 * (y - cy) + cy + 7]; r = solveGeoref(pairsOf(grid(3), T), 'poly1');
check('Polynomial 1: recovers an affine with stretch and shear', maxErr(r, probe, T) < 1e-6 && r.m && !r.curved);
check('the old name "affine" still means Polynomial 1', solveGeoref(pairsOf(grid(3), T), 'affine').method === 'poly1');
check('Polynomial 1: points in a line are refused', !!solveGeoref([[0, 0], [1, 1], [2, 2], [3, 3]].map(p => ({ from: p, to: p })), 'poly1').error);
// poly2
T = (x, y) => { const u = (x - cx) / 10, v = (y - cy) / 10; return [x + 0.8 * u * u - 0.3 * u * v + 2, y + 0.5 * v * v + 0.4 * u * v - 1]; };
r = solveGeoref(pairsOf(grid(4), T), 'poly2');
check('Polynomial 2: recovers a second-order bend to under a millimetre', maxErr(r, probe, T) < 1e-3 && r.rmse < 1e-3 && r.curved && !r.m, String(maxErr(r, probe, T)));
check('Polynomial 2: a first-order fit of the same points is visibly worse', solveGeoref(pairsOf(grid(4), T), 'poly1').rmse > 0.05);
check('Polynomial 2: five points are too few, and the message says six', /at least 6/.test(solveGeoref(pairsOf(grid(4).slice(0, 5), T), 'poly2').error || ''));
// poly3
T = (x, y) => { const u = (x - cx) / 10, v = (y - cy) / 10; return [x + 0.3 * u * u * u - 0.2 * u * v * v + 0.5 * u * u, y + 0.25 * v * v * v + 0.1 * u * u * v - 0.3 * u * v]; };
r = solveGeoref(pairsOf(grid(5), T), 'poly3');
check('Polynomial 3: recovers a third-order bend to under a millimetre', maxErr(r, probe, T) < 1e-3, String(maxErr(r, probe, T)));
check('Polynomial 3: nine points are too few, and the message says ten', /at least 10/.test(solveGeoref(pairsOf(grid(3), T), 'poly3').error || ''));
// projective
T = (x, y) => { const u = (x - cx) / 20, v = (y - cy) / 20, w = 1 + 0.15 * u - 0.1 * v; return [cx + 20 * (1.1 * u + 0.2 * v + 0.3) / w, cy + 20 * (-0.1 * u + 0.95 * v - 0.2) / w]; };
r = solveGeoref(pairsOf(grid(3), T), 'projective');
check('Projective: recovers a perspective view of a flat thing', maxErr(r, probe, T) < 1e-5, String(maxErr(r, probe, T)));
check('Projective: exactly four points are enough', maxErr(solveGeoref(pairsOf([[375000, 4083000], [375030, 4083001], [375029, 4083028], [375001, 4083030]], T), 'projective'), probe, T) < 1e-5);
// tps
T = (x, y) => { const u = (x - cx) / 10, v = (y - cy) / 10; return [x + 0.6 * Math.sin(u) * Math.cos(v), y + 0.5 * Math.cos(u) + 0.2 * v * v]; };
const g5 = grid(5); r = solveGeoref(pairsOf(g5, T), 'tps');
check('Thin plate spline: passes through every control point', r.rmse < 1e-6 && r.exact, String(r.rmse));
check('Thin plate spline: follows a smooth bend between the points to a few centimetres', maxErr(r, probe, T) < 0.05, String(maxErr(r, probe, T)));
check('Thin plate spline: gives a leave-one-out error for each point', r.loo && r.loo.length === 25 && r.loo.every(Number.isFinite));
const bad = pairsOf(g5, T); bad[12] = { from: bad[12].from, to: [bad[12].to[0] + 3, bad[12].to[1]] };
const rb = solveGeoref(bad, 'tps');
check('Thin plate spline: a point that is 3 m wrong has the largest leave-one-out error, though its residual is zero', rb.residuals[12].err < 1e-6 && rb.loo.indexOf(Math.max(...rb.loo)) === 12 && rb.loo[12] > 2, String(rb.loo[12]));
check('Thin plate spline: on points that are only shifted it is that shift', maxErr(solveGeoref(pairsOf(grid(3), (x, y) => [x + 5, y - 2]), 'tps'), probe, (x, y) => [x + 5, y - 2]) < 1e-6);
check('Thin plate spline: the same point given twice with two places is refused', !!solveGeoref([{ from: [0, 0], to: [0, 0] }, { from: [0, 0], to: [1, 1] }, { from: [5, 0], to: [5, 0] }, { from: [0, 5], to: [0, 5] }], 'tps').error);
// the spec that is saved with a layer
const spec = { kind: 'gcp', method: 'tps', pairs: pairsOf(g5, T), how: 'x' }, xf = makeXform(spec, 32635);
const there = xf.fwd(probe[0][0], probe[0][1]), back = xf.inv(there[0], there[1]);
check('a saved control-point fit works both ways (there and back within 2 cm)', Math.hypot(back[0] - probe[0][0], back[1] - probe[0][1]) < 0.02, String(Math.hypot(back[0] - probe[0][0], back[1] - probe[0][1])));
check('a saved fit with too few points says so', (() => { try { makeXform({ kind: 'gcp', method: 'poly3', pairs: spec.pairs.slice(0, 4) }, 32635); return false; } catch (e) { return /at least 10/.test(e.message); } })());
check('its description is the sentence kept with it', describeXform({ kind: 'gcp', how: 'georeferenced: Thin plate spline, 25 points' }) === 'georeferenced: Thin plate spline, 25 points');
// manual placing by hand
const a = manualAffine({ dE: 10, dN: 0, about: [0, 0] }), b = manualAffine({ rot: 90, about: [0, 0] }), ab = composeAffine(b, a);
const q = applyAffine(ab, 1, 0);
check('two moves by hand add up in order (shift 10 E, then turn 90: (1, 0) goes to (0, 11))', Math.abs(q[0]) < 1e-9 && Math.abs(q[1] - 11) < 1e-9, q.join());
const parts = affineParts(manualAffine({ dE: 3, dN: -4, rot: 25, scale: 1.5, about: [100, 200] }), [100, 200]);
check('a placing is described as shift, turn and scale', Math.abs(parts.dE - 3) < 1e-9 && Math.abs(parts.dN + 4) < 1e-9 && Math.abs(parts.rot - 25) < 1e-9 && Math.abs(parts.scale - 1.5) < 1e-9);
// world file for the original picture
{
  const bbox = [375000, 4083000, 375010, 4083008], W = 1000, H = 800;                       // 1 cm for each pixel
  let n = worldFileNumbers(bbox, W, H);
  check('world file, not moved: 1 cm pixels, north up, and the centre of the top-left pixel', Math.abs(n[0] - 0.01) < 1e-12 && n[1] === 0 && Math.abs(n[2]) < 1e-12 && Math.abs(n[3] + 0.01) < 1e-12 && Math.abs(n[4] - 375000.005) < 1e-9 && Math.abs(n[5] - 4083007.995) < 1e-9, n.join());
  const m = manualAffine({ dE: 40, dN: 60, rot: 30, scale: 2, about: [375005, 4083004] }); n = worldFileNumbers(bbox, W, H, m);
  const wf = parseWorldFile(worldFileText(n));
  const px = (col, row) => [wf.A * col + wf.B * row + wf.C, wf.D * col + wf.E * row + wf.F];   // as QGIS reads it
  const want = (col, row) => applyAffine(m, bbox[0] + (col + 0.5) * 0.01, bbox[3] - (row + 0.5) * 0.01);
  const err = Math.max(...[[0, 0], [999, 0], [0, 799], [999, 799], [412, 377]].map(([c, r]) => { const a = px(c, r), b = want(c, r); return Math.hypot(a[0] - b[0], a[1] - b[1]); }));
  check('world file, turned 30 degrees and doubled: every pixel lies where the program draws it, read back from the text', err < 1e-6, String(err));
  check('a turned picture has turning terms in its world file', Math.abs(wf.D) > 0.005 && Math.abs(wf.B) > 0.005);
  check('the extension follows the picture: .pgw, .jgw, .tfw, .wld', [worldFileExt('a.PNG'), worldFileExt('b.jpeg'), worldFileExt('c.tif'), worldFileExt('d.webp')].join() === 'pgw,jgw,tfw,wld');
}
check('an unknown method is refused', !!solveGeoref(pairsOf(grid(3), T), 'rubber').error);
console.log(`${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
