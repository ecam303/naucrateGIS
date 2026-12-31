// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Plans & Levels Studio, the calculations (no screen, no browser): putting a scanned or drawn legacy plan onto the ground, turning level
// readings into heights, giving each context outline a top surface from the levels inside it, and reading DXF drawings.
// Plan coordinates have y UP (an image's pixel y is turned over before it gets here). World coordinates are the project's E, N, Z.
import { pointInRing } from './lasso.js';

// ---- Georeferencing: control points (plan x,y  ->  world E,N) ----------------------------------------------------------------
// "similarity" = move + turn + one scale (right for a plan that was drawn true to scale: 2 points are enough, more are averaged).
// "affine" = also lets the two directions stretch differently and shear (a scan that is stretched or a plan that shrank on paper): 3+ points.
/** pairs: [{x, y, E, N}]. Returns null when there are too few points, else {apply, inverse, rms, residuals, scale, rotationDeg, kind, n}. */
export function fitTransform(pairs, kind = 'similarity') {
  const P = pairs.filter(p => [p.x, p.y, p.E, p.N].every(Number.isFinite));
  const n = P.length; if (n < 2) return null;
  if (kind === 'affine' && n >= 3) {
    const sol = (t) => solve3(P.map(p => [p.x, p.y, 1]), P.map(p => p[t]));
    const a = sol('E'), b = sol('N'); if (!a || !b) return fitTransform(pairs, 'similarity');
    const apply = (x, y) => [a[0] * x + a[1] * y + a[2], b[0] * x + b[1] * y + b[2]];
    const det = a[0] * b[1] - a[1] * b[0]; if (Math.abs(det) < 1e-18) return fitTransform(pairs, 'similarity');
    const inverse = (E, N) => { const e = E - a[2], f = N - b[2]; return [(b[1] * e - a[1] * f) / det, (-b[0] * e + a[0] * f) / det]; };
    const sx = Math.hypot(a[0], b[0]), sy = Math.hypot(a[1], b[1]);
    return done({ apply, inverse, kind: 'affine', scale: Math.sqrt(Math.abs(det)), scaleX: sx, scaleY: sy, rotationDeg: Math.atan2(b[0], a[0]) * 180 / Math.PI }, P);
  }
  const zc = [P.reduce((s, p) => s + p.x, 0) / n, P.reduce((s, p) => s + p.y, 0) / n], wc = [P.reduce((s, p) => s + p.E, 0) / n, P.reduce((s, p) => s + p.N, 0) / n];
  let sr = 0, si = 0, sd = 0;                                    // complex least squares: w - wc = a (z - zc)
  for (const p of P) { const x = p.x - zc[0], y = p.y - zc[1], u = p.E - wc[0], v = p.N - wc[1]; sr += x * u + y * v; si += x * v - y * u; sd += x * x + y * y; }
  if (sd < 1e-18) return null;
  const ar = sr / sd, ai = si / sd, scale = Math.hypot(ar, ai);
  const apply = (x, y) => { const dx = x - zc[0], dy = y - zc[1]; return [wc[0] + ar * dx - ai * dy, wc[1] + ai * dx + ar * dy]; };
  const inverse = (E, N) => { const u = E - wc[0], v = N - wc[1], d = ar * ar + ai * ai; return [zc[0] + (ar * u + ai * v) / d, zc[1] + (-ai * u + ar * v) / d]; };
  return done({ apply, inverse, kind: 'similarity', scale, rotationDeg: Math.atan2(ai, ar) * 180 / Math.PI }, P);
}
function done(T, P) {
  T.n = P.length; T.residuals = P.map(p => { const [E, N] = T.apply(p.x, p.y); return Math.hypot(E - p.E, N - p.N); });
  T.rms = Math.sqrt(T.residuals.reduce((s, r) => s + r * r, 0) / P.length); return T;
}
function solve3(A, b) {                                           // least squares for 3 unknowns by the normal equations
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], v = [0, 0, 0];
  for (let k = 0; k < A.length; k++) for (let i = 0; i < 3; i++) { v[i] += A[k][i] * b[k]; for (let j = 0; j < 3; j++) M[i][j] += A[k][i] * A[k][j]; }
  const d = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = d(M); if (Math.abs(D) < 1e-12 * (1 + Math.abs(M[0][0] * M[1][1] * M[2][2]))) return null;
  return [0, 1, 2].map(c => d(M.map((row, r) => row.map((x, j) => (j === c ? v[r] : x)))) / D);
}

// ---- Levels --------------------------------------------------------------------------------------------------------------
/** A level reading to a height. 'instrument' (dumpy / automatic level): height of the instrument = benchmark + backsight, height = that - foresight.
 *  'below' (a depth below a datum, as often written on section and plan drawings): height = datum - reading. Returns NaN when a number is missing. */
export function reduceLevel({ mode = 'instrument', datum, bs, fs, reading }) {
  if (mode === 'below') return Number(datum) - Number(reading);
  return Number(datum) + Number(bs) - Number(fs);
}
/** A point from a baseline: A and B are the baseline's two ends [E, N]; `along` is the distance from A towards B, `offset` the distance at right
 *  angles (positive to the LEFT looking from A to B, negative to the right). */
export function baselinePoint(A, B, along, offset) {
  const L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (!(L > 0)) return null;
  const ux = (B[0] - A[0]) / L, uy = (B[1] - A[1]) / L;
  return [A[0] + ux * along - uy * offset, A[1] + uy * along + ux * offset];
}

// ---- Outlines and their surfaces -----------------------------------------------------------------------------------------
export function ringArea(ring) {
  let s = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return Math.abs(s) / 2;
}
export function ringCentroid(ring) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]; a += f; cx += (ring[j][0] + ring[i][0]) * f; cy += (ring[j][1] + ring[i][1]) * f; }
  if (Math.abs(a) < 1e-12) return [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
  return [cx / (3 * a), cy / (3 * a)];
}
/** The top surface of a context outline from the levels (world x, y, z) that lie inside it.
 *  none: no level inside.  flat: one or two levels (their mean; the context is taken as level).  plane: three or more, a best-fit sloping plane
 *  (if they lie on a line, or the plane would be steeper than 45 degrees, the mean is used instead and the method says so).
 *  Returns {method, n, z (at the centroid), zmin, zmax, slopePct, dirDeg, at(x, y)}. */
export function surfaceFor(ring, levels) {
  const inside = levels.filter(l => Number.isFinite(l.z) && pointInRing(l.x, l.y, ring));
  const n = inside.length; if (!n) return { method: 'none', n: 0, z: NaN, at: () => NaN, slopePct: NaN };
  const mean = inside.reduce((s, l) => s + l.z, 0) / n, zs = inside.map(l => l.z), c = ringCentroid(ring);
  const base = { n, zmin: Math.min(...zs), zmax: Math.max(...zs) };
  const flat = (method) => ({ ...base, method, z: mean, slopePct: 0, dirDeg: NaN, at: () => mean });
  if (n < 3) return flat('flat');
  const A = inside.map(l => [l.x - c[0], l.y - c[1], 1]), s = solve3(A, inside.map(l => l.z));
  if (!s) return flat('flat (levels in a line)');
  const slope = Math.hypot(s[0], s[1]); if (slope > 1) return flat('flat (plane too steep)');
  return { ...base, method: 'plane', z: s[2], slopePct: slope * 100, dirDeg: (Math.atan2(-s[0], -s[1]) * 180 / Math.PI + 360) % 360,   // the way it falls, degrees clockwise from north
           at: (x, y) => s[0] * (x - c[0]) + s[1] * (y - c[1]) + s[2] };
}
/** How sure we are of a derived height: from what it was made of. */
export function confidenceOf(method, n) {
  if (method === 'plane') return n >= 5 ? 'derived (plane of 5+ levels)' : 'derived (plane of 3-4 levels)';
  if (method === 'none') return 'no height';
  return n === 1 ? 'estimated (one level, flat)' : method.startsWith('flat (') ? 'estimated (flat, ' + n + ' levels)' : 'estimated (flat, 2 levels)';
}

// ---- DXF (ASCII) -----------------------------------------------------------------------------------------------------------
/** Lines, polylines and texts of a DXF drawing, by layer. Returns {polys: [{layer, pts, closed}], texts: [{layer, text, x, y}], layers: {name: {polys, texts}}}.
 *  Curves (arcs, bulges), blocks and hatches are not read; LINE pieces are joined end to end by joinLines. */
export function parseDXF(text) {
  const L = text.split(/\r?\n/), pairs = [];
  for (let i = 0; i + 1 < L.length; i += 2) pairs.push([parseInt(L[i].trim(), 10), L[i + 1].trim()]);
  let i = 0; while (i < pairs.length && !(pairs[i][0] === 2 && pairs[i][1] === 'ENTITIES')) i++;
  const polys = [], texts = [], lines = []; let cur = null, inPoly = null;
  const flush = () => {
    if (!cur) return; const g = cur; cur = null;
    if (g.t === 'LINE' && g.p.length === 2) lines.push({ layer: g.layer, pts: g.p, closed: false });
    else if (g.t === 'LWPOLYLINE' && g.p.length >= 2) polys.push({ layer: g.layer, pts: g.p, closed: !!(g.flags & 1) });
    else if ((g.t === 'TEXT' || g.t === 'MTEXT') && g.text !== undefined && g.p.length) texts.push({ layer: g.layer, text: clean(g.text), x: g.p[0][0], y: g.p[0][1] });
    else if (g.t === 'POLYLINE') inPoly = { layer: g.layer, pts: [], closed: !!(g.flags & 1) };
    else if (g.t === 'VERTEX' && inPoly && g.p.length) inPoly.pts.push(g.p[0]);
    else if (g.t === 'SEQEND' && inPoly) { if (inPoly.pts.length >= 2) polys.push(inPoly); inPoly = null; }
  };
  for (i += 1; i < pairs.length; i++) {
    const [c, v] = pairs[i];
    if (c === 0) { flush(); if (v === 'ENDSEC') break; cur = { t: v, layer: '0', p: [], flags: 0 }; continue; }
    if (!cur) continue;
    if (c === 8) cur.layer = v; else if (c === 70) cur.flags = parseInt(v, 10) || 0; else if (c === 1) cur.text = (cur.text || '') + v;
    else if (c === 3 && cur.t === 'MTEXT') cur.text = (cur.text || '') + v;
    else if (c === 10) cur.p.push([parseFloat(v), 0]);
    else if (c === 20 && cur.p.length) cur.p[cur.p.length - 1][1] = parseFloat(v);
    else if (c === 11 && cur.t === 'LINE') cur.p.push([parseFloat(v), 0]);
    else if (c === 21 && cur.t === 'LINE' && cur.p.length > 1) cur.p[1][1] = parseFloat(v);
  }
  flush();
  const all = [...polys, ...joinLines(lines)];
  return { polys: all, texts, layers: byLayer(all, texts) };
}
const clean = (s) => s.replace(/\\[A-Za-z][^;]*;/g, '').replace(/\\P/g, ' ').replace(/[{}]/g, '').trim();
export function byLayer(polys, texts) {
  const out = {}; const L = (n) => (out[n] ||= { polys: 0, closed: 0, texts: 0 });
  for (const p of polys) { const l = L(p.layer); l.polys++; if (p.closed) l.closed++; }
  for (const t of texts) L(t.layer).texts++;
  return out;
}
/** Join separate line pieces (same layer) that meet end to end (within `tol` drawing units) into polylines; a chain whose ends meet becomes closed. */
export function joinLines(lines, tol = 1e-6) {
  const out = [], byL = new Map();
  for (const l of lines) (byL.get(l.layer) || byL.set(l.layer, []).get(l.layer)).push(l.pts.slice());
  const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
  for (const [layer, segs] of byL) {
    const left = segs.slice();
    while (left.length) {
      let chain = left.shift(), grew = true;
      while (grew) {
        grew = false;
        for (let k = 0; k < left.length; k++) {
          const s = left[k], a = chain[0], b = chain[chain.length - 1];
          if (same(b, s[0])) chain = chain.concat(s.slice(1)); else if (same(b, s[s.length - 1])) chain = chain.concat(s.slice(0, -1).reverse());
          else if (same(a, s[s.length - 1])) chain = s.slice(0, -1).concat(chain); else if (same(a, s[0])) chain = s.slice(1).reverse().concat(chain);
          else continue;
          left.splice(k, 1); grew = true; break;
        }
      }
      const closed = chain.length > 3 && same(chain[0], chain[chain.length - 1]);
      out.push({ layer, pts: closed ? chain.slice(0, -1) : chain, closed });
    }
  }
  return out;
}
/** A text that looks like a written level: -1.25, 12.345, 12,3 (a decimal number, 1-3 digits before the point). */
export const looksLikeLevel = (s) => /^[+\-−]?\d{1,3}[.,]\d{1,3}$/.test(String(s).trim());
export const levelValue = (s) => parseFloat(String(s).trim().replace('−', '-').replace(',', '.'));
