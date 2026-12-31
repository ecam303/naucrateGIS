// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Crop to layer: the pure geometry for cutting a plan down to a polygon.
//  * clipPolyline: the parts of a line that lie inside a polygon. The line is cut where it crosses the polygon's edges (a segment against an edge, the
//    standard parametric intersection), and each little piece between cuts is kept when its midpoint is inside (even-odd rule, as everywhere else).
//    Pieces that meet end to end are joined again. A closed line that is wholly inside is returned as it was, still closed.
//  * cropBox: the whole-pixel box of a picture that holds the polygon, kept inside the picture. The picture's rows run downwards, plan coordinates
//    run upwards from the bottom edge: row = height − y.
import { pointInRing } from './lasso.js';

const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
/** Parameters t (0 < t < 1) along the segment a→b at which it crosses an edge of the ring. */
function crossings(a, b, ring) {
  const out = [], rx = b[0] - a[0], ry = b[1] - a[1];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const p = ring[j], q = ring[i], sx = q[0] - p[0], sy = q[1] - p[1], den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-12) continue;                                                    // parallel: no single crossing
    const t = ((p[0] - a[0]) * sy - (p[1] - a[1]) * sx) / den, u = ((p[0] - a[0]) * ry - (p[1] - a[1]) * rx) / den;
    if (t > 1e-9 && t < 1 - 1e-9 && u >= 0 && u <= 1) out.push(t);
  }
  return out.sort((x, y) => x - y);
}
/** The parts of the line `pts` (a closed line when `closed`) that are inside `ring`. Returns { whole: true } when all of it is inside, else { pieces: [[[x, y], ...], ...] }. */
export function clipPolyline(pts, ring, closed = false) {
  const v = pts.map(p => [p[0], p[1]]); if (closed && v.length && !same(v[0], v[v.length - 1])) v.push(v[0].slice());
  const pieces = []; let cur = null, allIn = v.length > 1;
  for (let k = 0; k + 1 < v.length; k++) {
    const a = v[k], b = v[k + 1], ts = [0, ...crossings(a, b, ring), 1];
    for (let m = 0; m + 1 < ts.length; m++) {
      const pa = [a[0] + (b[0] - a[0]) * ts[m], a[1] + (b[1] - a[1]) * ts[m]], pb = [a[0] + (b[0] - a[0]) * ts[m + 1], a[1] + (b[1] - a[1]) * ts[m + 1]];
      if (same(pa, pb)) continue;
      const inside = pointInRing((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, ring);
      if (!inside) { allIn = false; cur = null; continue; }
      if (cur && same(cur[cur.length - 1], pa)) cur.push(pb); else { cur = [pa, pb]; pieces.push(cur); }
    }
  }
  if (allIn && v.length > 1) return { whole: true };
  if (closed && pieces.length > 1 && same(pieces[0][0], pieces[pieces.length - 1].at(-1))) { const last = pieces.pop(); pieces[0] = last.concat(pieces[0].slice(1)); }   // the closing point is not a break
  return { pieces };
}
/** The pixel box [x0, y0, x1, y1] (columns, rows from the top; x1, y1 exclusive) of a w × h picture that holds the ring (plan coordinates, y up), or null if it misses the picture. */
export function cropBox(ring, w, h) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of ring) { const r = h - y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (r < y0) y0 = r; if (r > y1) y1 = r; }
  x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(w, Math.ceil(x1)); y1 = Math.min(h, Math.ceil(y1));
  return x1 - x0 >= 2 && y1 - y0 >= 2 ? [x0, y0, x1, y1] : null;
}
