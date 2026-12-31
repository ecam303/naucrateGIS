// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Georeference a LAYER (points, lines, polygons, rasters; database layers too, for display only):
//   Reproject       the numbers are in another coordinate system (EPSG code or .prj) -> project system
//   Manual          shift E, N, rotate about the layer centre, scale (typed, or dragged in the view)
//   Control points  ("this point of the data should be there"), fitted by a method the user chooses:
//                   shift, linear, Helmert, polynomial 1 / 2 / 3, projective, thin plate spline (GEOREF_METHODS)
//   Heights       a constant change in Z: a geoid undulation N (ellipsoidal -> geoid-based) or a datum offset
// The original numbers are never changed: the transform (a "spec", saved with the layer as q.xform /
// raster.xform) is applied when the layer is drawn, and removing it puts everything back.
//
// A spec: { kind: 'crs', epsg | prjText, name }            (reproject: horizontal)
//       | { kind: 'affine', m: [a, b, c, d, tx, ty], how, rmse }   x' = a x + b y + tx,  y' = c x + d y + ty
//       | { kind: 'gcp', method, pairs: [{ from, to }], how, rmse }   a fit that is not a straight-line one (polynomial 2 / 3,
//         projective, thin plate spline): the control points are kept and the fit is made again when the layer is drawn
//       plus  dz (metres added to Z), vdatum (a label for the help text)
import { crsFromEpsg, crsFromPrj, projectPoint, cannotConvertInto } from './proj.js';

/** Least-squares transform from control-point pairs [{ from: [x, y], to: [x, y] }].
 *  method: 'shift' (>= 1 pair: the mean difference), 'similarity' (>= 2: rotation + one scale + shift,
 *  shapes stay shapes), 'affine' (>= 3 not in a line: also stretch and shear, the "rubber-sheet" fit).
 *  Returns { m, residuals: [{ dx, dy, err }], rmse, rotation (deg), scale } or { error }. */
export function solveWarp(pairs, method = 'similarity') {
  const P = pairs.filter(p => p.from.every(Number.isFinite) && p.to.every(Number.isFinite));
  const n = P.length;
  const need = method === 'affine' ? 3 : method === 'similarity' ? 2 : 1;
  if (n < need) return { error: `${method} needs at least ${need} point pair${need > 1 ? 's' : ''} (you have ${n})` };
  const cf = [0, 0], ct = [0, 0];
  for (const p of P) { cf[0] += p.from[0] / n; cf[1] += p.from[1] / n; ct[0] += p.to[0] / n; ct[1] += p.to[1] / n; }
  const A = P.map(p => [p.from[0] - cf[0], p.from[1] - cf[1]]), B = P.map(p => [p.to[0] - ct[0], p.to[1] - ct[1]]);
  let a = 1, b = 0, c = 0, d = 1;
  if (method === 'similarity') {
    let den = 0, k1 = 0, k2 = 0;                       // k1 = s cos, k2 = s sin
    for (let i = 0; i < n; i++) { den += A[i][0] ** 2 + A[i][1] ** 2; k1 += A[i][0] * B[i][0] + A[i][1] * B[i][1]; k2 += A[i][0] * B[i][1] - A[i][1] * B[i][0]; }
    if (den < 1e-12) return { error: 'the "from" points are all in the same place' };
    k1 /= den; k2 /= den; a = k1; b = -k2; c = k2; d = k1;
  } else if (method === 'affine') {
    // normal equations of x' = a x + b y and y' = c x + d y on centred coordinates
    let sxx = 0, sxy = 0, syy = 0, sxX = 0, syX = 0, sxY = 0, syY = 0;
    for (let i = 0; i < n; i++) { const [x, y] = A[i], [X, Y] = B[i]; sxx += x * x; sxy += x * y; syy += y * y; sxX += x * X; syX += y * X; sxY += x * Y; syY += y * Y; }
    const det = sxx * syy - sxy * sxy;
    if (Math.abs(det) < 1e-9 * (sxx + syy) ** 2) return { error: 'the "from" points lie in a line: an affine fit needs points spread over an area' };
    a = (sxX * syy - syX * sxy) / det; b = (syX * sxx - sxX * sxy) / det;
    c = (sxY * syy - syY * sxy) / det; d = (syY * sxx - sxY * sxy) / det;
  }
  const tx = ct[0] - (a * cf[0] + b * cf[1]), ty = ct[1] - (c * cf[0] + d * cf[1]);
  const m = [a, b, c, d, tx, ty];
  const residuals = P.map(p => { const [x, y] = applyAffine(m, p.from[0], p.from[1]); const dx = x - p.to[0], dy = y - p.to[1]; return { dx, dy, err: Math.hypot(dx, dy) }; });
  const rmse = Math.sqrt(residuals.reduce((t, r) => t + r.err * r.err, 0) / n);
  return { m, residuals, rmse, rotation: Math.atan2(c, a) * 180 / Math.PI, scale: Math.hypot(a, c), method, n };
}

export const applyAffine = (m, x, y) => [m[0] * x + m[1] * y + m[4], m[2] * x + m[3] * y + m[5]];
export function invertAffine(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-15) return null;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + b * m[5]), -(c * m[4] + d * m[5])];
}

/** Move / turn / scale as an affine: shift, then rotate (degrees, anticlockwise) and scale about `about` ([E, N]). */
export function manualAffine({ dE = 0, dN = 0, rot = 0, scale = 1, about = [0, 0] }) {
  const t = rot * Math.PI / 180, a = scale * Math.cos(t), c = scale * Math.sin(t), b = -c, d = a;
  const [x0, y0] = about;
  return [a, b, c, d, x0 - (a * x0 + b * y0) + dE, y0 - (c * x0 + d * y0) + dN];
}

/** Functions for a spec: { fwd(x, y) -> [x', y'], inv(x', y') -> [x, y] | null, dz }. projectCrs = EPSG of the project. */
export function makeXform(spec, projectCrs = 32635) {
  const dz = Number.isFinite(+spec?.dz) ? +spec.dz : 0;
  if (!spec || (!spec.kind && !dz)) return { fwd: (x, y) => [x, y], inv: (x, y) => [x, y], dz, none: true };
  if (spec.kind === 'crs') {
    const src = spec.epsg ? crsFromEpsg(spec.epsg) : crsFromPrj(spec.prjText), dst = crsFromEpsg(projectCrs);
    if (!src || src.error) throw new Error(`the coordinate system cannot be used: ${src?.error || 'EPSG:' + spec.epsg + ' is not a projected grid of the EPSG register (or load its .prj)'}`);
    if (!dst) throw new Error(cannotConvertInto(projectCrs));
    return { fwd: (x, y) => projectPoint(src, dst, x, y), inv: (x, y) => projectPoint(dst, src, x, y), dz };
  }
  if (spec.kind === 'affine') {
    const inv = invertAffine(spec.m);
    return { fwd: (x, y) => applyAffine(spec.m, x, y), inv: inv ? (x, y) => applyAffine(inv, x, y) : null, dz };
  }
  if (spec.kind === 'gcp') {
    // Two fits, one each way: data -> place for shapes, place -> data for redrawing a raster (each cell of the new picture asks
    // where it comes from). The second is fitted on the same points turned round, as GDAL and QGIS do; it is not the exact
    // inverse of the first between the points, only at them (thin plate spline) or to within the fit's error (the others).
    const f = solveGeoref(spec.pairs, spec.method), b = solveGeoref(spec.pairs.map(p => ({ from: p.to, to: p.from })), spec.method);
    if (f.error) throw new Error(`the control points cannot be used: ${f.error}`);
    return { fwd: f.fwd, inv: b.error ? null : b.fwd, dz };
  }
  return { fwd: (x, y) => [x, y], inv: (x, y) => [x, y], dz };
}

/** The same features with every coordinate moved (properties are shared, geometry is a copy). */
export function applyToFeatures(features, xf) {
  if (xf.none) return features;
  const pt = (c) => { const [x, y] = xf.fwd(c[0], c[1]); return c.length > 2 ? [x, y, c[2] + xf.dz, ...c.slice(3)] : [x, y]; };
  const geo = (g) => {
    if (!g) return g;
    if (g.type === 'GeometryCollection') return { ...g, geometries: g.geometries.map(geo) };
    const walk = (c) => (typeof c[0] === 'number' ? pt(c) : c.map(walk));
    return { ...g, coordinates: walk(g.coordinates) };
  };
  return features.map(f => ({ ...f, geometry: geo(f.geometry) }));
}

/** A short sentence saying what a spec does (shown in the layer list and the pane). */
export function describeXform(spec) {
  if (!spec) return '';
  const bits = [];
  if (spec.kind === 'crs') bits.push(`reprojected from ${spec.name || (spec.epsg ? 'EPSG:' + spec.epsg : 'the chosen system')}`);
  if (spec.kind === 'affine' || spec.kind === 'gcp') bits.push(spec.how || 'moved');
  if (spec.dz) bits.push(`heights ${spec.dz > 0 ? '+' : ''}${(+spec.dz).toFixed(3)} m`);
  return bits.join(', ');
}

// ---- Georeferencing methods (control points) -----------------------------------------------------------------
// The names are the ones QGIS's Georeferencer and GDAL use, so that a fit made here can be compared with one made there.
//   shift       x' = x + tx                         1 point    position only
//   linear      x' = sx x + tx, y' = sy y + ty      2 points   position and a scale for each axis, no turning (a world file
//                                                              with no rotation terms)
//   helmert     shift + turn + one scale            2 points   shapes stay shapes (a "similarity" or 4-parameter transformation)
//   poly1       affine: 6 numbers                   3 points   also stretches and shears
//   poly2       second-order polynomial: 12 numbers 6 points   one smooth bend
//   poly3       third-order polynomial: 20 numbers  10 points  an S-shaped bend; swings wildly outside the points
//   projective  8 numbers                           4 points   a flat thing photographed at an angle
//   tps         thin plate spline                   3 points   passes through every point exactly; bends locally
// All are least-squares fits (Helmert and polynomial 1 by the closed forms of solveWarp; the rest by the normal equations on
// coordinates brought to zero mean and unit size first, which keeps the cubic terms from swamping the sums). Thin plate spline
// is the interpolating spline of Bookstein (1989) with the kernel U(r) = r^2 ln r^2 and no smoothing. The projective fit is
// the direct linear transformation with Hartley's normalisation, solved with h33 = 1.
export const GEOREF_METHODS = [
  { id: 'shift', name: 'Shift only', need: 1, says: 'position only' },
  { id: 'linear', name: 'Linear', need: 2, says: 'position and scale, no turning' },
  { id: 'helmert', name: 'Helmert', need: 2, says: 'position, turn and one scale: shapes stay shapes' },
  { id: 'poly1', name: 'Polynomial 1', need: 3, says: 'affine: also stretches and shears' },
  { id: 'poly2', name: 'Polynomial 2', need: 6, says: 'one smooth bend', curved: true },
  { id: 'poly3', name: 'Polynomial 3', need: 10, says: 'a double bend; unreliable outside the points', curved: true },
  { id: 'projective', name: 'Projective', need: 4, says: 'a flat thing photographed at an angle', curved: true },
  { id: 'tps', name: 'Thin plate spline', need: 3, says: 'passes through every point; bends locally', curved: true },
];
const METHOD_ALIAS = { similarity: 'helmert', affine: 'poly1' };
export const georefMethod = (id) => GEOREF_METHODS.find(m => m.id === (METHOD_ALIAS[id] || id)) || null;

/** Solve the square system A x = b (Gaussian elimination, partial pivoting). Returns null when it is singular. */
function solveLinear(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  let big = 0; for (const r of M) for (let j = 0; j < n; j++) big = Math.max(big, Math.abs(r[j]));
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-11 * (big || 1)) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(n);
  for (let r = n - 1; r >= 0; r--) { let t = M[r][n]; for (let k = r + 1; k < n; k++) t -= M[r][k] * x[k]; x[r] = t / M[r][r]; }
  return x;
}
/** Least squares: the x that makes B x closest to each column of Y (normal equations). */
function leastSquares(B, Ys) {
  const k = B[0].length, N = Array.from({ length: k }, () => new Array(k).fill(0));
  for (const r of B) for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) N[i][j] += r[i] * r[j];
  return Ys.map(Y => { const t = new Array(k).fill(0); B.forEach((r, n) => { for (let i = 0; i < k; i++) t[i] += r[i] * Y[n]; }); return solveLinear(N, t); });
}
const polyTerms = (deg) => (x, y) => deg === 2 ? [1, x, y, x * x, x * y, y * y] : [1, x, y, x * x, x * y, y * y, x * x * x, x * x * y, x * y * y, y * y * y];
const tpsU = (r2) => (r2 > 0 ? r2 * Math.log(r2) : 0);

/** The bare fit: a function (x, y) -> [x', y'] or { error }. Points are already checked for number and finiteness. */
function fitCurved(P, method) {
  const n = P.length;
  // bring both sides to zero mean and unit size
  const cf = [0, 0], ct = [0, 0];
  for (const p of P) { cf[0] += p.from[0] / n; cf[1] += p.from[1] / n; ct[0] += p.to[0] / n; ct[1] += p.to[1] / n; }
  let sf = 0, st = 0; for (const p of P) { sf += (p.from[0] - cf[0]) ** 2 + (p.from[1] - cf[1]) ** 2; st += (p.to[0] - ct[0]) ** 2 + (p.to[1] - ct[1]) ** 2; }
  sf = Math.sqrt(sf / n) || 1; st = Math.sqrt(st / n) || 1;
  const A = P.map(p => [(p.from[0] - cf[0]) / sf, (p.from[1] - cf[1]) / sf]), B = P.map(p => [(p.to[0] - ct[0]) / st, (p.to[1] - ct[1]) / st]);
  const out = (u, v) => [u * st + ct[0], v * st + ct[1]], norm = (x, y) => [(x - cf[0]) / sf, (y - cf[1]) / sf];
  const spread = 'the points do not allow this fit: they lie in a line or too close together, or two of them are the same. Spread them over the whole layer';
  if (method === 'poly2' || method === 'poly3') {
    const T = polyTerms(method === 'poly2' ? 2 : 3);
    const [cx, cy] = leastSquares(A.map(a => T(a[0], a[1])), [B.map(b => b[0]), B.map(b => b[1])]);
    if (!cx || !cy) return { error: spread };
    return (x, y) => { const [u, v] = norm(x, y), t = T(u, v); let X = 0, Y = 0; for (let i = 0; i < t.length; i++) { X += cx[i] * t[i]; Y += cy[i] * t[i]; } return out(X, Y); };
  }
  if (method === 'projective') {
    // u' = (h0 u + h1 v + h2) / (h6 u + h7 v + 1), v' = (h3 u + h4 v + h5) / (h6 u + h7 v + 1)
    const rows = [], rhs = [];
    A.forEach(([u, v], i) => { const [X, Y] = B[i]; rows.push([u, v, 1, 0, 0, 0, -u * X, -v * X]); rhs.push(X); rows.push([0, 0, 0, u, v, 1, -u * Y, -v * Y]); rhs.push(Y); });
    const [h] = leastSquares(rows, [rhs]);
    if (!h) return { error: spread };
    return (x, y) => { const [u, v] = norm(x, y), w = h[6] * u + h[7] * v + 1; return Math.abs(w) < 1e-12 ? [NaN, NaN] : out((h[0] * u + h[1] * v + h[2]) / w, (h[3] * u + h[4] * v + h[5]) / w); };
  }
  if (method === 'tps') {
    const k = n + 3, L = Array.from({ length: k }, () => new Array(k).fill(0));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) L[i][j] = tpsU((A[i][0] - A[j][0]) ** 2 + (A[i][1] - A[j][1]) ** 2);
      L[i][n] = 1; L[i][n + 1] = A[i][0]; L[i][n + 2] = A[i][1]; L[n][i] = 1; L[n + 1][i] = A[i][0]; L[n + 2][i] = A[i][1];
    }
    const wx = solveLinear(L, [...B.map(b => b[0]), 0, 0, 0]), wy = solveLinear(L, [...B.map(b => b[1]), 0, 0, 0]);
    if (!wx || !wy) return { error: spread };
    return (x, y) => {
      const [u, v] = norm(x, y); let X = wx[n] + wx[n + 1] * u + wx[n + 2] * v, Y = wy[n] + wy[n + 1] * u + wy[n + 2] * v;
      for (let i = 0; i < n; i++) { const U = tpsU((u - A[i][0]) ** 2 + (v - A[i][1]) ** 2); X += wx[i] * U; Y += wy[i] * U; }
      return out(X, Y);
    };
  }
  return { error: `unknown method ${method}` };
}

/**
 * Fit control-point pairs [{ from: [x, y], to: [x, y] }] by the chosen method (an id of GEOREF_METHODS; the older names
 * 'similarity' and 'affine' still mean Helmert and Polynomial 1).
 * Returns { method, name, n, need, fwd(x, y), residuals: [{ dx, dy, err }], rmse, m? (the 6 numbers, for the straight-line
 * methods), rotation?, scale?, exact (true when the method passes through every point, so rmse says nothing),
 * loo? ([error of each point when the fit is made without it], for thin plate spline) } or { error }.
 */
export function solveGeoref(pairs, method = 'helmert') {
  const M = georefMethod(method);
  if (!M) return { error: `unknown method ${method}` };
  const P = pairs.filter(p => p.from.every(Number.isFinite) && p.to.every(Number.isFinite)), n = P.length;
  if (n < M.need) return { error: `${M.name} needs at least ${M.need} control point${M.need > 1 ? 's' : ''} (you have ${n})` };
  let r;
  if (M.id === 'shift' || M.id === 'helmert' || M.id === 'poly1') {
    r = solveWarp(P, M.id === 'helmert' ? 'similarity' : M.id === 'poly1' ? 'affine' : 'shift');
    if (r.error) return r;
    r = { m: r.m, rotation: r.rotation, scale: r.scale };
  } else if (M.id === 'linear') {
    // each axis on its own: x' = sx x + tx (ordinary least squares), and the same for y
    const axis = (k) => { let mx = 0, my = 0; for (const p of P) { mx += p.from[k] / n; my += p.to[k] / n; } let sxx = 0, sxy = 0; for (const p of P) { sxx += (p.from[k] - mx) ** 2; sxy += (p.from[k] - mx) * (p.to[k] - my); } return sxx < 1e-12 ? null : [sxy / sxx, my - sxy / sxx * mx]; };
    const X = axis(0), Y = axis(1);
    if (!X || !Y) return { error: 'Linear needs points that differ in both E and N (two points on the same east-west or north-south line give no scale for the other axis)' };
    r = { m: [X[0], 0, 0, Y[0], X[1], Y[1]], scaleE: X[0], scaleN: Y[0] };
  } else {
    const f = fitCurved(P, M.id);
    if (f.error) return f;
    r = { fwd: f };
  }
  const fwd = r.m ? (x, y) => applyAffine(r.m, x, y) : r.fwd;
  const residuals = P.map(p => { const [x, y] = fwd(p.from[0], p.from[1]); const dx = x - p.to[0], dy = y - p.to[1]; return { dx, dy, err: Math.hypot(dx, dy) }; });
  if (residuals.some(x => !Number.isFinite(x.err))) return { error: 'the fit gives no position for one of the points: try another method or check the points' };
  const rmse = Math.sqrt(residuals.reduce((t, x) => t + x.err * x.err, 0) / n);
  const res = { ...r, fwd, method: M.id, name: M.name, n, need: M.need, curved: !!M.curved, residuals, rmse, exact: M.id === 'tps' || n === M.need && M.id !== 'linear' };
  if (M.id === 'tps' && n > 3 && n <= 80) {
    // Leave one out: the spline passes through every point, so its residuals are all zero and cannot show a wrong point.
    // Fitted without point i, how far from its "to" does point i land? A wrong point stands out; so does a point alone in a corner.
    res.loo = P.map((p, i) => { const f = fitCurved(P.filter((_, j) => j !== i), 'tps'); if (f.error) return NaN; const [x, y] = f(p.from[0], p.from[1]); return Math.hypot(x - p.to[0], y - p.to[1]); });
  }
  return res;
}

/** a after b, both 6-number affines: the result does b first, then a. */
export function composeAffine(a, b) {
  return [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
    a[0] * b[4] + a[1] * b[5] + a[4], a[2] * b[4] + a[3] * b[5] + a[5]];
}
/** What a 6-number affine does, in words: shift of a given point, turn, scale. */
export function affineParts(m, about = [0, 0]) {
  const [x, y] = applyAffine(m, about[0], about[1]);
  return { dE: x - about[0], dN: y - about[1], rot: Math.atan2(m[2], m[0]) * 180 / Math.PI, scale: Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) };
}

/**
 * The six numbers of a world file for a picture of W x H pixels that the program holds over `bbox` ([E0, N0, E1, N1], north up)
 * and that is then placed by the affine `m` (or not moved, when m is null). A world file can turn and shear, so the ORIGINAL
 * picture with this file beside it lies exactly where the program draws it: nothing is resampled. Lines: A, D, B, E, C, F with
 * x = A col + B row + C, y = D col + E row + F, and (C, F) the centre of the top-left pixel (the ESRI convention).
 */
export function worldFileNumbers(bbox, W, H, m = null) {
  const [x0, y0, x1, y1] = bbox, sx = (x1 - x0) / W, sy = (y1 - y0) / H, [a, b, c, d, tx, ty] = m || [1, 0, 0, 1, 0, 0];
  const cx = x0 + sx / 2, cy = y1 - sy / 2;
  return [a * sx, c * sx, -b * sy, -d * sy, a * cx + b * cy + tx, c * cx + d * cy + ty];
}
export const worldFileText = (n) => n.map(v => v.toFixed(10).replace(/0+$/, '').replace(/\.$/, '.0')).join('\n') + '\n';
/** The world-file extension that goes with a picture's own: .png -> .pgw, .jpg -> .jgw, .tif -> .tfw, anything else .wld. */
export const worldFileExt = (name) => ({ png: 'pgw', jpg: 'jgw', jpeg: 'jgw', tif: 'tfw', tiff: 'tfw', bmp: 'bpw', gif: 'gfw' })[String(name).split('.').pop().toLowerCase()] || 'wld';
