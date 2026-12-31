// v0.9.18: find scatter statistics (app/js/scatter.js) on patterns whose answer is known.
import * as S from '../app/js/scatter.js';
let ok = 0, bad = 0;
const check = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const square = (w, h = w) => [[[[0, 0], [w, 0], [w, h], [0, h]]]];
// window area and perimeter
const m = S.makeMask(square(10), 0.05);
check('square 10 x 10: area 100, perimeter 40', Math.abs(m.area - 100) < 0.5 && Math.abs(m.perimeter - 40) < 0.5, `${m.area} ${m.perimeter}`);
const holed = S.makeMask([[[[0, 0], [10, 0], [10, 10], [0, 10]], [[4, 4], [6, 4], [6, 6], [4, 6]]]], 0.05);
check('a 2 x 2 hole is taken out', Math.abs(holed.area - 96) < 0.5 && !S.inMask(holed, 5, 5) && S.inMask(holed, 2, 2), `${holed.area}`);
const twice = S.makeMask([square(10)[0], square(10)[0]], 0.1);
check('overlapping contexts count once', Math.abs(twice.area - 100) < 0.5, `${twice.area}`);
const rnd = S.rng(3);
const csr = (n, w = 10) => Array.from({ length: n }, () => [rnd() * w, rnd() * w]);
// random pattern: not different from random
let rejects = 0;
for (let k = 0; k < 20; k++) { const r = S.nearestNeighbour(csr(60), m); if (Math.abs(r.z) > 1.96) rejects++; }
check('random patterns: about 5 % rejected (20 patterns: at most 3)', rejects <= 3, `${rejects} of 20`);
// clustered: 4 tight clumps
const clumps = []; for (const [cx, cy] of [[2, 2], [8, 2], [2, 8], [8, 8]]) for (let i = 0; i < 15; i++) clumps.push([cx + (rnd() - 0.5) * 0.8, cy + (rnd() - 0.5) * 0.8]);
const nnC = S.nearestNeighbour(clumps, m);
check('clustered: R well below 1 and clustered', nnC.R < 0.5 && nnC.verdict === 'clustered', JSON.stringify({ R: nnC.R, z: nnC.z }));
// regular grid
const grid = []; for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) grid.push([0.6 + i * 1.25, 0.6 + j * 1.25]);
const nnG = S.nearestNeighbour(grid, m);
check('evenly spaced: R above 1 and evenly spread', nnG.R > 1.3 && nnG.verdict === 'evenly spread', JSON.stringify({ R: nnG.R, z: nnG.z }));
check('too few finds is said', S.nearestNeighbour(csr(6), m).verdict.startsWith('too few'));
// Ripley
const rC = S.ripley(clumps, m, { sims: 49 }), rR = S.ripley(csr(60), m, { sims: 49 });
check('Ripley: clumps are clustered (p ≤ 0.05)', rC.p <= 0.05 && /clustered/.test(rC.verdict), `${rC.p} ${rC.verdict}`);
check('Ripley: a random pattern is not (p > 0.05)', rR.p > 0.05, `${rR.p}`);
check('Ripley: the same finds give the same answer twice', S.ripley(clumps, m, { sims: 49 }).p === rC.p);
check('Ripley curve has the radii, the observed and the band', rC.radii.length === rC.obs.length && rC.lo.length === rC.hi.length && rC.hi.every((h, k) => h >= rC.lo[k]));
// hot spots: random background plus one planted clump
const bg = csr(80), planted = Array.from({ length: 40 }, () => [7 + (rnd() - 0.5) * 1.2, 3 + (rnd() - 0.5) * 1.2]);
const hs = S.hotspots(bg.concat(planted), m, { cell: 0.5 });
const grp = S.hotspotGroups(hs, 1);
check('hot spot found at the planted clump (7, 3)', grp.length >= 1 && Math.hypot(grp[0].x - 7, grp[0].y - 3) < 0.8, JSON.stringify(grp[0]));
check('the planted clump holds most of its finds', grp[0].finds >= 25, String(grp[0].finds));
check('hot-spot classes use the corrected p (cells ≥ 90 % are few on a random pattern)', S.hotspots(csr(120), m, { cell: 0.5 }).hot <= 12);
check('corrected p is never below the plain p', hs.cells.every(t => t.padj >= t.p - 1e-12));
// hull
const hull = S.convexHull([[0, 0], [4, 0], [4, 4], [0, 4], [2, 2], [1, 3]]);
check('convex hull keeps the 4 corners only', hull.length === 4, JSON.stringify(hull));
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
