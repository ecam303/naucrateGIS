// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Local grids: a saved link between a site's own measuring system (distance along a baseline, offset from it, a level on a
// dumpy-level datum) and the project's real-world coordinates. No screen and no browser here, only the calculations.
//
// Why it exists: old records (baseline offsets, plan levels, trench grids) are in LOCAL numbers. A local grid says how those
// numbers map to project E, N, Z, how well that was checked, and can be made later or changed: the local numbers are never
// overwritten, objects refer to the grid by name, and the link is applied when something is drawn or exported.
//
// The local frame: x runs along the baseline (from A towards B), y is the offset. `hand` says which side a POSITIVE offset
// lies on, looking from A to B: 'left' (y = +offset, the usual maths frame) or 'right' (y = −offset). Numbers are in `units`
// (m, cm or ft) and become metres here, so lengths, areas and volumes are identical whether or not the grid is linked.
//
// Ways to link (setup):
//   'points'  two or more points known in both systems: least-squares shift + turn (+ one scale unless fixed at 1), with the
//             error at every point. The scale a pair of points implies is shown as a check on a taped length against GNSS.
//   'bearing' one point and the direction of the baseline (grid, true or magnetic bearing): shift + turn, no check.
//   'shift'   one point, axes assumed parallel to grid north: shift only, written on the grid as an assumption.
//   'none'    not linked yet: data stays local, everything built on the grid says "not placed".
// Heights are linked separately (vertical): benchmarks (local level + real height) give a datum offset, with the spread of the
// differences as the check; a geoid undulation adds a constant; no benchmark leaves levels relative ("local datum").
//
// Method notes: the fit uses the same least-squares closed forms as xform.js `solveWarp` (similarity by complex least squares,
// after Umeyama 1991, the 2D case); fixing the scale at 1 keeps only the rotation angle of that solution. The mirror test fits the
// points twice, with a positive offset on each side, and warns when the other side fits much better, the usual sign that offsets
// were recorded to the other side (it needs three or more points: two points fit either way).
import { solveWarp, applyAffine, invertAffine } from './xform.js';

export const UNIT_M = { m: 1, cm: 0.01, ft: 0.3048 };
export const unitFactor = (u) => UNIT_M[u] ?? 1;
export const UNIT_NAMES = { m: 'metres', cm: 'centimetres', ft: 'feet' };

/** The words shown for each quality class (plain, the same everywhere a converted value appears). */
export const QUALITY = {
  checked: { label: 'Measured and checked', short: 'checked', rank: 3 },
  measured: { label: 'Measured, not checked', short: 'measured', rank: 2 },
  assumed: { label: 'Assumed', short: 'assumed', rank: 1 },
  doubtful: { label: 'Check failed: error larger than the tolerance', short: 'doubtful', rank: 1 },
  none: { label: 'Not placed', short: 'not placed', rank: 0 },
};

const num = (v) => (v === '' || v == null ? NaN : Number(String(v).replace(',', '.')));
const fin = (...v) => v.every(Number.isFinite);

/** A new, empty grid record. */
export function newGrid(name = 'Local grid') {
  return {
    id: 'lg' + Math.random().toString(36).slice(2, 8), name, season: '', units: 'm', hand: 'left',
    setup: 'none',                       // 'points' | 'bearing' | 'shift' | 'none'
    fixScale: false,                     // true: scale fixed at 1 (the tape is trusted more than the GNSS)
    controls: [],                        // { label, a, o, E, N }: local along, offset and real E, N
    points: [],                          // the local records made on this grid (level book, finds): { a, o, z, label }, local numbers as recorded
    method: '',                          // how the data were taken in the field (free text, kept with the grid)
    dataType: 'levels',                  // what the studio was last used for on this grid
    bearing: { a: NaN, o: NaN, E: NaN, N: NaN, deg: NaN, kind: 'grid', declination: 0, convergence: 0, source: '' },
    vertical: { mode: 'none', benchmarks: [], dz: NaN, source: '' },   // mode: 'none' | 'benchmarks' | 'offset' | 'geoid'
    tolerance: 0.05,                     // metres: a typical error up to this counts as good
    notes: '',
  };
}

/** Local numbers of a point in metres in the grid's frame: x along, y to the left. */
export function localXY(grid, a, o) {
  const f = unitFactor(grid.units), h = grid.hand === 'right' ? -1 : 1;
  return [a * f, h * o * f];
}

/** Grid bearing (degrees clockwise from grid north) of the baseline from the bearing the user gave:
 *  magnetic + declination = true; true − convergence = grid. */
export function gridBearing(b) {
  const deg = num(b.deg); if (!Number.isFinite(deg)) return NaN;
  const decl = num(b.declination) || 0, conv = num(b.convergence) || 0;
  if (b.kind === 'magnetic') return deg + decl - conv;
  if (b.kind === 'true') return deg - conv;
  return deg;
}

/** Pairs usable for fitting: [{ from: [x, y] metres, to: [E, N], label }]. */
function pairsOf(grid, hand = grid.hand) {
  const g = hand === grid.hand ? grid : { ...grid, hand };
  return grid.controls.map(c => ({ label: c.label || '', from: localXY(g, num(c.a), num(c.o)), to: [num(c.E), num(c.N)] }))
    .filter(p => fin(...p.from, ...p.to));
}

/** Least-squares rotation and shift with the scale fixed at 1 (keeps the angle of the similarity solution). */
function rigidFit(pairs) {
  const s = solveWarp(pairs, 'similarity'); if (s.error) return s;
  const th = Math.atan2(s.m[2], s.m[0]), a = Math.cos(th), c = Math.sin(th), n = pairs.length;
  let fx = 0, fy = 0, tx = 0, ty = 0; for (const p of pairs) { fx += p.from[0] / n; fy += p.from[1] / n; tx += p.to[0] / n; ty += p.to[1] / n; }
  const m = [a, -c, c, a, tx - (a * fx - c * fy), ty - (c * fx + a * fy)];
  const residuals = pairs.map(p => { const [x, y] = applyAffine(m, p.from[0], p.from[1]); const dx = x - p.to[0], dy = y - p.to[1]; return { dx, dy, err: Math.hypot(dx, dy) }; });
  return { m, residuals, rmse: Math.sqrt(residuals.reduce((t, r) => t + r.err * r.err, 0) / n), rotation: th * 180 / Math.PI, scale: 1, impliedScale: s.scale, method: 'rigid', n };
}

/** Largest distance between any two of the points (metres), the "spread" that decides how well a turn and scale are fixed. */
const spreadOf = (pts) => { let d = 0; for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) d = Math.max(d, Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1])); return d; };

/**
 * Solve the horizontal link of a grid. Returns
 *   { placed, setup, m (affine local metres -> E, N), rmse, scale, impliedScale, rotation, residuals: [{label, dx, dy, err}],
 *     quality ('checked'|'measured'|'assumed'|'doubtful'|'none'), warnings: [text], error?: text }
 */
export function solveHorizontal(grid) {
  const out = { placed: false, setup: grid.setup, quality: 'none', warnings: [], residuals: [] };
  const tol = num(grid.tolerance) > 0 ? num(grid.tolerance) : 0.05;
  if (grid.setup === 'points') {
    const P = pairsOf(grid), need = 2;
    if (P.length < need) return { ...out, error: `Linking by points needs at least ${need} points with their local and real coordinates (you have ${P.length}).` };
    const sw = solveWarp(P.map(p => ({ from: p.from, to: p.to })), 'similarity');
    if (sw.error) return { ...out, error: sw.error };
    const spread = spreadOf(P.map(p => p.from));
    if (spread < 1) out.warnings.push(`The points are only ${spread.toFixed(2)} m apart, so the turn and scale are poorly fixed. Use points further apart if you can.`);
    const fit = grid.fixScale ? rigidFit(P.map(p => ({ from: p.from, to: p.to }))) : sw;
    if (fit.error) return { ...out, error: fit.error };
    const residuals = fit.residuals.map((r, i) => ({ label: P[i].label, ...r }));
    const implied = sw.scale;
    // the scale a taped length implies against the real distance: should be close to 1 (UTM stretches by about 0.9996 to 1.0004)
    if (Math.abs(implied - 1) > 0.002) out.warnings.push(`The points imply a scale of ${implied.toFixed(4)}, but about 1 (0.9996 to 1.0004 in UTM) is expected. A typing slip, a wrong unit or a wrong taped length is the usual cause.`);
    // mirror test: needs 3+ points
    if (P.length >= 3) {
      const other = solveWarp(pairsOf(grid, grid.hand === 'right' ? 'left' : 'right').map(p => ({ from: p.from, to: p.to })), 'similarity');
      if (!other.error && other.rmse < 0.5 * sw.rmse && sw.rmse > tol) out.warnings.push(`The points fit much better (error ${other.rmse.toFixed(3)} m, not ${sw.rmse.toFixed(3)} m) if positive offsets lie on the ${grid.hand === 'right' ? 'left' : 'right'}. Were the offsets recorded to the other side?`);
    }
    const errAtEnd = Math.abs(implied - 1) * spread;   // the difference between the taped and the real length, over the spread of the points
    let quality;
    if (P.length >= 3) quality = fit.rmse <= tol ? 'checked' : 'doubtful';
    else quality = errAtEnd <= tol ? 'checked' : 'doubtful';
    if (P.length >= 3 && grid.fixScale && errAtEnd > tol) out.warnings.push(`With the scale fixed at 1, the points would be ${errAtEnd.toFixed(3)} m out over their spread. Fix the scale only if the tape is more reliable than the real coordinates.`);
    return { ...out, placed: true, m: fit.m, rmse: fit.rmse, scale: fit.scale, impliedScale: implied, rotation: fit.rotation, residuals, quality, spread, n: P.length };
  }
  if (grid.setup === 'bearing') {
    const b = grid.bearing, a0 = num(b.a), o0 = num(b.o), E0 = num(b.E), N0 = num(b.N), th = gridBearing(b) * Math.PI / 180;
    if (!fin(a0, o0, E0, N0, th)) return { ...out, error: 'Linking by one point and a bearing needs the point (local and real coordinates) and the bearing of the baseline.' };
    const [x0, y0] = localXY(grid, a0, o0), s = Math.sin(th), c = Math.cos(th);
    // local x (along) points along the bearing; local y (left) points 90 degrees anticlockwise of it
    const m = [s, -c, c, s, E0 - (s * x0 - c * y0), N0 - (c * x0 + s * y0)];
    if (b.kind === 'magnetic') out.warnings.push('A magnetic bearing is turned into a grid bearing with the declination and grid convergence you entered; both are written on the grid.');
    return { ...out, placed: true, m, rmse: NaN, scale: 1, rotation: Math.atan2(m[2], m[0]) * 180 / Math.PI, quality: 'measured', bearingGrid: gridBearing(b), n: 1 };
  }
  if (grid.setup === 'shift') {
    const c0 = grid.controls[0]; if (!c0) return { ...out, error: 'Shift only needs one point with its local and real coordinates.' };
    const p = pairsOf(grid)[0]; if (!p) return { ...out, error: 'Shift only needs one point with its local and real coordinates.' };
    const sw = solveWarp([{ from: p.from, to: p.to }], 'shift');
    out.warnings.push('Shift only: the local axes are assumed to be parallel to grid north (east and north). This is written on the grid as an assumption.');
    return { ...out, placed: true, m: sw.m, rmse: NaN, scale: 1, rotation: 0, quality: 'assumed', n: 1 };
  }
  return { ...out, quality: 'none' };
}

/** Solve the vertical link. Returns { placed, dz, spread, quality, residuals, warnings, source } (dz in metres to ADD to a local level in metres). */
export function solveVertical(grid) {
  const v = grid.vertical || {}, tol = num(grid.tolerance) > 0 ? num(grid.tolerance) : 0.05, f = unitFactor(grid.units);
  const out = { placed: false, dz: 0, quality: 'none', warnings: [], residuals: [] };
  if (v.mode === 'benchmarks') {
    const B = (v.benchmarks || []).map(b => ({ label: b.label || '', z: num(b.z) * f, Z: num(b.Z) })).filter(b => fin(b.z, b.Z));
    if (!B.length) return { ...out, error: 'Add at least one benchmark: a local level and the real height of the same place.' };
    const d = B.map(b => b.Z - b.z), dz = d.reduce((s, x) => s + x, 0) / d.length;
    const residuals = B.map((b, i) => ({ label: b.label, err: d[i] - dz }));
    const spread = Math.max(...d) - Math.min(...d);
    let quality = 'measured';
    if (B.length >= 2) quality = spread <= tol ? 'checked' : 'doubtful';
    if (B.length >= 2 && spread > tol) out.warnings.push(`The benchmarks disagree by up to ${spread.toFixed(3)} m, more than the tolerance (${tol} m). A wrong reading, a moved datum or a different datum for two parts of the site are possible.`);
    return { ...out, placed: true, dz, spread, quality, residuals, n: B.length };
  }
  if (v.mode === 'offset') {
    const dz = num(v.dz); if (!Number.isFinite(dz)) return { ...out, error: 'Give the height offset in metres.' };
    return { ...out, placed: true, dz, quality: 'measured' };
  }
  if (v.mode === 'geoid') {
    const dz = num(v.dz); if (!Number.isFinite(dz)) return { ...out, error: 'Give the geoid undulation for the site in metres.' };
    return { ...out, placed: true, dz: -dz, quality: 'measured' };   // orthometric height = ellipsoidal height − N
  }
  return { ...out, quality: 'none' };
}

/** Both links and the overall words for the grid, ready to save as grid.result. */
export function solveGrid(grid) {
  const h = solveHorizontal(grid), v = solveVertical(grid);
  return { at: new Date().toISOString(), h, v, warnings: [...(h.warnings || []), ...(v.warnings || [])],
    quality: { h: h.quality, v: v.quality }, ok: !h.error && !v.error };
}

/** A point of a grid in project coordinates. `r` is a solved result (solveGrid) or null (it is solved here).
 *  Returns { E, N, Z, placed, zPlaced, grid, hQuality, vQuality } with NaN E, N when the grid is not placed (the local numbers stay). */
export function toWorld(grid, { a, o, z }, r = solveGrid(grid)) {
  const f = unitFactor(grid.units), [x, y] = localXY(grid, num(a), num(o));
  const lz = num(z) * f;
  let E = NaN, N = NaN;
  if (r.h.placed) [E, N] = applyAffine(r.h.m, x, y);
  const Z = Number.isFinite(lz) ? (r.v.placed ? lz + r.v.dz : lz) : NaN;
  return { E, N, Z, placed: r.h.placed, zPlaced: r.v.placed, grid: grid.name, hQuality: r.h.quality, vQuality: r.v.quality };
}

/** The reverse: project E, N (and Z) to the grid's local numbers in its own units. */
export function toLocal(grid, { E, N, Z }, r = solveGrid(grid)) {
  if (!r.h.placed) return null;
  const inv = invertAffine(r.h.m); if (!inv) return null;
  const [x, y] = applyAffine(inv, num(E), num(N)), f = unitFactor(grid.units), h = grid.hand === 'right' ? -1 : 1;
  const z = Number.isFinite(num(Z)) ? (num(Z) - (r.v.placed ? r.v.dz : 0)) / f : NaN;
  return { a: x / f, o: h * y / f, z };
}

/** One sentence for the grid list. */
export function describeGrid(grid, r = grid.result) {
  if (!r) return 'Not solved yet';
  const bits = [QUALITY[r.h.quality]?.label || 'Not placed'];
  if (r.h.placed && Number.isFinite(r.h.rmse)) bits.push(`typical error ${(r.h.rmse * 100).toFixed(1)} cm`);
  bits.push(r.v.placed ? `heights ${QUALITY[r.v.quality].short}` : 'heights relative');
  return bits.join(' · ');
}
