// SPDX-License-Identifier: GPL-3.0-or-later
// Naucrate GIS, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Viewshed (what can be seen from one place) and line of sight (can A see B) on a grid of heights.
// Pure: no page, no 3D library, so it runs in the calculation worker and in the Node tests (tests/viewshed.mjs).
//
// Method (written here; no external code)
//  * The grid: { values (row 0 = north), width, height, bbox [E0, N0, E1, N1] }, the same form as the rasters and contours.
//    A height anywhere on the grid is read by bilinear interpolation between the four nearest cell centres; a place
//    whose four neighbours hold no data has no height.
//  * One sight line: the eye is the ground height at the observer plus the eye height. Walking from the observer to the
//    target in steps of about half a cell, the steepest angle (tangent) to any ground point on the way is kept. The
//    target can be seen when the angle to it (its ground plus the target height) is at least as steep as that. This is
//    the "R3" approach of Franklin and Ray (1994): every target gets its own exact line, the slowest and the most
//    faithful of their three.
//  * A place on the way with no data does not block (nothing is known to stand there); how many such gaps a line of
//    sight crossed is reported.
//  * Curvature and refraction (optional, on by default beyond 1 km): a ground point at distance d is lowered by
//    d² (1 − k) / (2 R), R = 6 371 000 m, k = 0.13, the usual surveying correction (the value most GIS use as default).
//    At 100 m this is under a millimetre; at 5 km it is 1.7 m.
//  * The viewshed repeats the sight line for every cell inside the radius. The result is 1 (seen), 0 (not seen) or
//    no data (outside the radius, or no height there). The observer's own cell is always seen.
//  * What it does not do: vegetation or walls that are not in the height grid, the observer's own body, atmospheric
//    haze, or the uncertainty of the heights (Fisher 1993 shows how much a viewshed's edge depends on it: treat the edge
//    as approximate).
const prog = (f, text) => globalThis.__progress?.(f, text);
export const EARTH_R = 6371000, REFRACTION = 0.13;
export const MAX_CELLS = 400_000;              // cells inside the radius: more than this and the grid is thinned first

/** Bilinear height at (E, N); null when there is no data around it or it lies off the grid. */
export function heightAt(d, x, y) {
  const { values: v, width: W, height: H } = d, [E0, N0, E1, N1] = d.bbox;
  const fx = (x - E0) / (E1 - E0) * W - 0.5, fy = (N1 - y) / (N1 - N0) * H - 0.5;       // in cell-centre units, row 0 = north
  if (fx < -0.5 || fy < -0.5 || fx > W - 0.5 || fy > H - 0.5) return null;
  const i0 = Math.max(0, Math.min(W - 1, Math.floor(fx))), j0 = Math.max(0, Math.min(H - 1, Math.floor(fy)));
  const i1 = Math.min(W - 1, i0 + 1), j1 = Math.min(H - 1, j0 + 1);
  const tx = Math.max(0, Math.min(1, fx - i0)), ty = Math.max(0, Math.min(1, fy - j0));
  const a = v[j0 * W + i0], b = v[j0 * W + i1], c = v[j1 * W + i0], e = v[j1 * W + i1];
  let s = 0, w = 0;
  if (Number.isFinite(a)) { const k = (1 - tx) * (1 - ty); s += a * k; w += k; }
  if (Number.isFinite(b)) { const k = tx * (1 - ty); s += b * k; w += k; }
  if (Number.isFinite(c)) { const k = (1 - tx) * ty; s += c * k; w += k; }
  if (Number.isFinite(e)) { const k = tx * ty; s += e * k; w += k; }
  return w > 1e-6 ? s / w : null;
}

const cellOf = (d) => Math.min((d.bbox[2] - d.bbox[0]) / d.width, (d.bbox[3] - d.bbox[1]) / d.height);
const drop = (dist, on) => (on ? dist * dist * (1 - REFRACTION) / (2 * EARTH_R) : 0);
/** Should the curvature correction be on? "auto" = when the furthest distance is over 1 km. */
export const useCurvature = (opt, reach) => (opt === true || opt === false ? opt : reach > 1000);

/**
 * Can `to` be seen from `from`?  from / to: { x, y, z? } (z = ground height there; read from the grid when left out).
 * o: { eye (m above the ground at from, 1.6), target (m above the ground at to, 0), curvature (true / false / 'auto') }
 * → { visible, distance, eyeZ, targetZ, block: { x, y, z, distance } | null, clearance (m, lowest gap between the sight
 *     line and the ground; negative = how far the ground rises above it), gaps, profile: [{ d, ground, sight, seen }] }
 */
export function lineOfSight(d, from, to, o = {}) {
  const eye = Number.isFinite(+o.eye) ? +o.eye : 1.6, target = Number.isFinite(+o.target) ? +o.target : 0;
  const g0 = Number.isFinite(from.z) ? from.z : heightAt(d, from.x, from.y), g1 = Number.isFinite(to.z) ? to.z : heightAt(d, to.x, to.y);
  if (g0 == null) throw new Error('There is no height under the viewpoint: put it on the surface.');
  if (g1 == null) throw new Error('There is no height under the target: put it on the surface.');
  const dx = to.x - from.x, dy = to.y - from.y, dist = Math.hypot(dx, dy);
  const curve = useCurvature(o.curvature ?? 'auto', dist);
  const eyeZ = g0 + eye, targetZ = g1 + target - drop(dist, curve);
  if (dist < 1e-9) return { visible: true, distance: 0, eyeZ, targetZ, block: null, clearance: eye, gaps: 0, profile: [{ d: 0, ground: g0, sight: eyeZ, seen: true }] };
  const n = Math.max(2, Math.min(20000, Math.ceil(dist / (cellOf(d) * 0.5))));
  const slopeT = (targetZ - eyeZ) / dist;
  let maxSlope = -Infinity, block = null, clearance = Infinity, gaps = 0;
  const profile = [{ d: 0, ground: g0, sight: eyeZ, seen: true }];
  for (let k = 1; k <= n; k++) {
    const t = k / n, dd = dist * t, x = from.x + dx * t, y = from.y + dy * t;
    const raw = k === n ? g1 : heightAt(d, x, y);
    const sight = eyeZ + slopeT * dd;
    if (raw == null) { gaps++; profile.push({ d: dd, ground: null, sight, seen: null }); continue; }
    const z = raw - drop(dd, curve), s = (z - eyeZ) / dd;
    const seen = s >= maxSlope - 1e-12;                          // this ground point itself, from the eye
    profile.push({ d: dd, ground: z, sight, seen });
    if (k < n) {
      const gap = sight - z; if (gap < clearance) clearance = gap;
      if (!block && s > slopeT + 1e-12) block = { x, y, z: raw, distance: dd };       // the first ground that rises above the sight line
      if (s > maxSlope) maxSlope = s;
    }
  }
  const visible = slopeT >= maxSlope - 1e-12;
  return { visible, distance: dist, eyeZ, targetZ, block: visible ? null : block, clearance: Number.isFinite(clearance) ? clearance : eye, gaps, profile };
}

/** The stretches of a sight-line profile that can and cannot be seen: [{ from, to, seen }] (distances along the line). */
export function seenStretches(profile) {
  const out = [];
  for (let k = 1; k < profile.length; k++) {
    const p = profile[k]; if (p.seen == null) continue;
    const last = out.at(-1), a = profile[k - 1].d;
    if (last && last.seen === p.seen && Math.abs(last.to - a) < 1e-9) last.to = p.d; else out.push({ from: a, to: p.d, seen: p.seen });
  }
  return out;
}

/** A coarser copy of the grid: every f × f cells become one (mean of the cells with data). */
export function thin(d, f) {
  if (f <= 1) return d;
  const W = Math.ceil(d.width / f), H = Math.ceil(d.height / f), v = new Float32Array(W * H).fill(NaN);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    let s = 0, n = 0;
    for (let b = j * f; b < Math.min(d.height, j * f + f); b++) for (let a = i * f; a < Math.min(d.width, i * f + f); a++) { const z = d.values[b * d.width + a]; if (Number.isFinite(z)) { s += z; n++; } }
    if (n) v[j * W + i] = s / n;
  }
  const cx = (d.bbox[2] - d.bbox[0]) / d.width * f, cy = (d.bbox[3] - d.bbox[1]) / d.height * f;
  return { ...d, values: v, width: W, height: H, bbox: [d.bbox[0], d.bbox[3] - H * cy, d.bbox[0] + W * cx, d.bbox[3]] };
}

/**
 * What can be seen from `obs` { x, y, z? }.
 * o: { eye (1.6), target (0), radius (m; 0 or none = the whole grid), curvature (true / false / 'auto') }
 * → { values (1 seen, 0 not seen, NaN outside / no data), width, height, bbox, kind: 'viewshed',
 *     stats: { seen, hidden, cells, areaSeen (m²), areaAll (m²), percent, cell (m), thinned (factor), curvature, eyeZ, ground, radius } }
 */
export function viewshed(d0, obs, o = {}) {
  const eye = Number.isFinite(+o.eye) ? +o.eye : 1.6, target = Number.isFinite(+o.target) ? +o.target : 0;
  const radius = +o.radius > 0 ? +o.radius : Infinity;
  const ground = Number.isFinite(obs.z) ? obs.z : heightAt(d0, obs.x, obs.y);
  if (ground == null) throw new Error('There is no height under the viewpoint: put it on the surface.');
  // thin the grid when the area inside the radius holds too many cells
  const c0x = (d0.bbox[2] - d0.bbox[0]) / d0.width, c0y = (d0.bbox[3] - d0.bbox[1]) / d0.height;
  const inside = Number.isFinite(radius) ? Math.min(d0.width * d0.height, Math.PI * radius * radius / (c0x * c0y)) : d0.width * d0.height;
  const f = Math.max(1, Math.ceil(Math.sqrt(inside / MAX_CELLS)));
  const d = thin(d0, f), { values: v, width: W, height: H } = d, [E0, N0, E1, N1] = d.bbox;
  const cx = (E1 - E0) / W, cy = (N1 - N0) / H, step = Math.min(cx, cy) * 0.5;
  const reach = Number.isFinite(radius) ? radius : Math.hypot(E1 - E0, N1 - N0);
  const curve = useCurvature(o.curvature ?? 'auto', reach);
  const eyeZ = ground + eye, out = new Float32Array(W * H).fill(NaN);
  const X = (i) => E0 + (i + 0.5) * cx, Y = (j) => N1 - (j + 0.5) * cy;
  let seen = 0, hidden = 0;
  const r2 = radius * radius;
  for (let j = 0; j < H; j++) {
    if (j % 8 === 0) prog(j / H, `Sight lines: row ${j + 1} of ${H}`);
    const y = Y(j), dy = y - obs.y;
    if (Math.abs(dy) > radius) continue;
    for (let i = 0; i < W; i++) {
      const zt = v[j * W + i]; if (!Number.isFinite(zt)) continue;
      const x = X(i), dx = x - obs.x, dist2 = dx * dx + dy * dy;
      if (dist2 > r2) continue;
      const dist = Math.sqrt(dist2);
      if (dist < Math.max(cx, cy)) { out[j * W + i] = 1; seen++; continue; }      // the cell stood on, and its neighbours' centres within one cell
      const slopeT = (zt + target - drop(dist, curve) - eyeZ) / dist;
      const n = Math.ceil(dist / step);
      let ok = true;
      for (let k = 1; k < n; k++) {
        const t = k / n, z = heightAt(d, obs.x + dx * t, obs.y + dy * t);
        if (z == null) continue;
        const dd = dist * t;
        if ((z - drop(dd, curve) - eyeZ) / dd > slopeT + 1e-9) { ok = false; break; }
      }
      out[j * W + i] = ok ? 1 : 0; ok ? seen++ : hidden++;
    }
  }
  const cells = seen + hidden;
  return { values: out, width: W, height: H, bbox: d.bbox, kind: 'viewshed',
           stats: { seen, hidden, cells, areaSeen: seen * cx * cy, areaAll: cells * cx * cy, percent: cells ? 100 * seen / cells : 0,
                    cell: Math.min(cx, cy), thinned: f, curvature: curve, eyeZ, ground, radius: Number.isFinite(radius) ? radius : null } };
}
