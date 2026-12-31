// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Re-place a LAYER (points, lines, polygons, rasters; database layers too, for display only):
//   Reproject     the numbers are in another coordinate system (EPSG code or .prj) -> project system
//   Move / turn   shift E, N, rotate about the layer centre, scale
//   Warp          control points ("this point of the data should be there"): shift, similarity or affine
//   Heights       a constant change in Z: a geoid undulation N (ellipsoidal -> geoid-based) or a datum offset
// The original numbers are never changed: the transform (a "spec", saved with the layer as q.xform /
// raster.xform) is applied when the layer is drawn, and removing it puts everything back.
//
// A spec: { kind: 'crs', epsg | prjText, name }            (reproject: horizontal)
//       | { kind: 'affine', m: [a, b, c, d, tx, ty], how, rmse }   x' = a x + b y + tx,  y' = c x + d y + ty
//       plus  dz (metres added to Z), vdatum (a label for the help text)
import { crsFromEpsg, crsFromPrj, projectPoint } from './proj.js';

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
    if (!src || src.error) throw new Error(`the coordinate system cannot be used: ${src?.error || 'EPSG:' + spec.epsg + ' is not one the viewer knows (UTM zones, EPSG:2100, or load its .prj)'}`);
    if (!dst) throw new Error(`the project system EPSG:${projectCrs} is not one the viewer can convert to`);
    return { fwd: (x, y) => projectPoint(src, dst, x, y), inv: (x, y) => projectPoint(dst, src, x, y), dz };
  }
  if (spec.kind === 'affine') {
    const inv = invertAffine(spec.m);
    return { fwd: (x, y) => applyAffine(spec.m, x, y), inv: inv ? (x, y) => applyAffine(inv, x, y) : null, dz };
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
  if (spec.kind === 'affine') bits.push(spec.how || 'moved');
  if (spec.dz) bits.push(`heights ${spec.dz > 0 ? '+' : ''}${(+spec.dz).toFixed(3)} m`);
  return bits.join(', ');
}
