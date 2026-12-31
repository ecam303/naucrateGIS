// SPDX-License-Identifier: GPL-3.0-or-later
// Crop to layer: clipping lines to a polygon, and the pixel box of a polygon on a picture.
import { clipPolyline, cropBox } from '../app/js/cropmath.js';
let n = 0, ok = 0; const t = (name, c, i = '') => { n++; if (c) ok++; console.log((c ? 'PASS ' : 'FAIL ') + name + (c ? '' : `  [${i}]`)); };
const sq = [[0, 0], [10, 0], [10, 10], [0, 10]], len = (p) => p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0);
let r = clipPolyline([[2, 2], [8, 8]], sq); t('a line wholly inside is returned whole', r.whole === true);
r = clipPolyline([[20, 20], [30, 30]], sq); t('a line wholly outside gives nothing', !r.whole && r.pieces.length === 0);
r = clipPolyline([[-5, 5], [15, 5]], sq); t('a line crossing the polygon is cut at both edges', r.pieces.length === 1 && Math.abs(len(r.pieces[0]) - 10) < 1e-9 && r.pieces[0][0][0] === 0 && r.pieces[0][1][0] === 10, JSON.stringify(r));
r = clipPolyline([[5, 5], [15, 5]], sq); t('a line leaving the polygon is cut at the edge', r.pieces.length === 1 && Math.abs(len(r.pieces[0]) - 5) < 1e-9);
r = clipPolyline([[-5, 5], [5, 5], [5, 15], [-5, 15]], sq); t('a bent line gives its inside part as one piece', r.pieces.length === 1 && Math.abs(len(r.pieces[0]) - 10) < 1e-9, JSON.stringify(r));
r = clipPolyline([[-2, 2], [12, 2], [12, 8], [-2, 8]], sq); t('a line that goes out and comes back gives two pieces', r.pieces.length === 2 && r.pieces.every(p => Math.abs(len(p) - 10) < 1e-9), JSON.stringify(r));
r = clipPolyline([[3, 3], [7, 3], [7, 7], [3, 7]], sq, true); t('a closed shape wholly inside stays whole (closed)', r.whole === true);
r = clipPolyline([[5, 5], [15, 5], [15, 15], [5, 15]], sq, true); t('a closed shape half inside becomes open pieces along the edge', !r.whole && r.pieces.length === 1 && Math.abs(len(r.pieces[0]) - 10) < 1e-9, JSON.stringify(r));
const L = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10]];
r = clipPolyline([[-1, 7], [11, 7]], L); t('an L-shaped polygon: a line across the notch keeps only the part in the arm', r.pieces.length === 1 && Math.abs(len(r.pieces[0]) - 4) < 1e-9, JSON.stringify(r));
t('crop box: rows run down from the top (row = height − y)', JSON.stringify(cropBox([[10, 20], [30, 20], [30, 40], [10, 40]], 100, 100)) === '[10,60,30,80]', JSON.stringify(cropBox([[10, 20], [30, 20], [30, 40], [10, 40]], 100, 100)));
t('crop box: kept inside the picture', JSON.stringify(cropBox([[-10, -5], [30, -5], [30, 40], [-10, 40]], 100, 100)) === '[0,60,30,100]');
t('crop box: a polygon off the picture gives null', cropBox([[200, 200], [210, 200], [210, 210]], 100, 100) === null);
t('crop box: fractions round outwards', JSON.stringify(cropBox([[10.2, 20.5], [30.7, 20.5], [30.7, 40.1]], 100, 100)) === '[10,59,31,80]', JSON.stringify(cropBox([[10.2, 20.5], [30.7, 20.5], [30.7, 40.1]], 100, 100)));
console.log(`${ok}/${n}`); process.exit(ok === n ? 0 : 1);
