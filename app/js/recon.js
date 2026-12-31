// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Architecture reconstruction builder: walls, openings and roofs from a small, editable RECIPE.
//
// Method. A reconstruction is an interpretation, so it is never stored as a mesh but as a recipe (a list of
// elements with plain numbers: where, how long, how high, what evidence). The mesh is rebuilt from the recipe whenever it
// is needed, which is why a wall can be made taller by dragging, or an opening moved, without anything being "baked".
//
//   wall   a box along an axis, taken from a SEGMENT painted on the End of Season model (footprintFromPoints):
//          centre (cx, cy), direction angle (radians, from +x), length, width, base z, the top of what is preserved
//          (zPres) and the reconstructed top (zTop). The height you set is measured from the wall's base, e.g.
//          3 m = 1 m preserved + 2 m added. The wall is cut at zPres so preserved and reconstructed parts can be
//          shown differently (evidence).
//   openings (door, window, niche) WITHOUT boolean operations: the wall box is split along its length into plain boxes
//          (full-height pieces between openings, a block below a window, a lintel block above it); a niche keeps a
//          thinner back plate. Everything stays a closed box, so the volume and the export are always sound.
//   roof   from a room outline (the corners of the chosen walls): flat slab, or a pitched (gable) roof with a ridge along the
//          outline's long side.
//
// Coordinates are the site's local metres, z up, the same as the models. All functions are pure except buildGroup,
// which makes three.js meshes. Nothing here touches the project or the database.

import * as THREE from 'three';

export const KIND_COLOUR = { preserved: '#a69a86', reconstructed: '#d9905e', roof: '#8b6a47', floor: '#b9a88c', door: '#7a5a3a', 'roof:reed': '#c9b26a', niche: '#b9754a', hearth: '#a8573c', pot: '#b5703d', post: '#7a5a3a' };
/** Wall materials for layered walls (a stone socle with mudbrick above, …). The shape of a layer is { material, h } (h = its thickness
 *  in m, measured up from the wall's base; the last layer has no h and runs to the top). */
export const MATERIALS = { stone: '#8f8a80', mudbrick: '#c18c5a', timber: '#7a5a3a', plaster: '#e4dccb', reed: '#c9b26a' };
/** The colour of a kind: 'preserved' | 'reconstructed' | 'roof' | 'niche', or 'preserved:stone' / 'reconstructed:mudbrick'. A preserved part is the material colour
 *  toned down (darker, greyer); a reconstructed part is lighter, so the evidence stays visible whatever the material. */
export function kindColour(kind) {
  if (KIND_COLOUR[kind]) return KIND_COLOUR[kind];
  const [st, mat] = kind.split(':'), base = new THREE.Color(MATERIALS[mat] || '#cccccc'), hsl = {}; base.getHSL(hsl);
  return '#' + new THREE.Color().setHSL(hsl.h, st === 'preserved' ? hsl.s * 0.55 : Math.min(1, hsl.s * 1.1), st === 'preserved' ? hsl.l * 0.78 : Math.min(0.85, hsl.l * 1.12)).getHexString();
}
export const statusOf = (kind) => (kind.startsWith('preserved') ? 'preserved' : 'reconstructed');

const pct = (arr, p) => { const a = [...arr].sort((x, y) => x - y); if (!a.length) return NaN; const i = (a.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return a[lo] + (a[hi] - a[lo]) * (i - lo); };

/** A wall on sloping ground: `w.slope` = metres of rise per metre along the wall's direction (u). zBase / zPres / zTop are the levels at the wall's
 *  middle; at distance u from the start the whole wall is shifted up by zShift(w, u). A flat wall has no slope. */
export const zShift = (w, u) => (w.slope || 0) * (u - w.length / 2);
/** Highest top and lowest base of a wall over its length (a roof sits on the first, a floor on the second). */
export const wallTopMax = (w) => w.zTop + Math.abs(w.slope || 0) * (w.length || 0) / 2;
export const wallBaseMin = (w) => w.zBase - Math.abs(w.slope || 0) * (w.length || 0) / 2;
/** Levels of a footing that may slope along its length. us = position along the wall from its middle (m), zs = height of the same point.
 *  A footing on a hillside spans a metre or two in height over its length although the wall on it is only 0.5 m high: taking the 2nd and 98th
 *  percentile of z over the whole footing would give a wall 2 m "preserved" whose flat base hangs below the ground at its high end. So the
 *  trend along the wall is taken out first (Theil–Sen line through the median height of 0.4 m bins: robust to stray triangles), and the base and
 *  the top of the preserved part are read from what is left. The slope is used only when it clearly explains the height (the preserved height
 *  falls by 15 % or more and the slope is at least 1 %); otherwise the wall stays flat, as before. */
export function slopeFit(us, zs) {
  const n = us.length, flat = { slope: 0, zBase: pct(zs, 0.02), zPres: pct(zs, 0.98) };
  if (n < 12) return flat;
  let lo = Infinity, hi = -Infinity; for (const u of us) { if (u < lo) lo = u; if (u > hi) hi = u; }
  const span = hi - lo; if (!(span > 1.5)) return flat;
  const nb = Math.min(40, Math.max(4, Math.floor(span / 0.4))), bins = Array.from({ length: nb }, () => []);
  for (let i = 0; i < n; i++) bins[Math.min(nb - 1, Math.floor((us[i] - lo) / span * nb))].push(zs[i]);
  const q = []; bins.forEach((b, k) => { if (b.length >= 3) q.push([lo + (k + 0.5) * span / nb, pct(b, 0.5)]); });
  if (q.length < 4) return flat;
  const sl = []; for (let i = 0; i < q.length; i++) for (let j = i + 1; j < q.length; j++) if (q[j][0] - q[i][0] > 0.2 * span) sl.push((q[j][1] - q[i][1]) / (q[j][0] - q[i][0]));
  if (!sl.length) return flat;
  const k = Math.max(-0.6, Math.min(0.6, pct(sl, 0.5))), mid = (lo + hi) / 2, res = zs.map((z, i) => z - k * (us[i] - mid));
  const fit = { slope: k, zBase: pct(res, 0.02), zPres: pct(res, 0.98) };
  return Math.abs(k) >= 0.01 && fit.zPres - fit.zBase < 0.85 * (flat.zPres - flat.zBase) ? fit : flat;
}

/** Wall footprint from points on the surface of a segment ([x, y, z] each, site metres).
 *  Principal axis of the plan view (PCA) gives the direction; the 1st and 99th percentiles of the position across and along
 *  the axis give width and length, so a few stray triangles do not stretch the wall. Base z = 2nd percentile, top of the
 *  preserved part = 98th percentile of z. Returns null when there are too few points. */
export function footprintFromPoints(pts) {
  if (!pts || pts.length < 6) return null;
  let mx = 0, my = 0; for (const p of pts) { mx += p[0]; my += p[1]; } mx /= pts.length; my /= pts.length;
  let sxx = 0, sxy = 0, syy = 0; for (const p of pts) { const dx = p[0] - mx, dy = p[1] - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), c = Math.cos(ang), s = Math.sin(ang);
  const us = pts.map(p => (p[0] - mx) * c + (p[1] - my) * s), vs = pts.map(p => -(p[0] - mx) * s + (p[1] - my) * c);
  const u0 = pct(us, 0.01), u1 = pct(us, 0.99), v0 = pct(vs, 0.01), v1 = pct(vs, 0.99), uc = (u0 + u1) / 2, vc = (v0 + v1) / 2;
  const zs = pts.map(p => p[2]), zf = slopeFit(us.map(u => u - uc), zs);       // levels at the wall's middle, and the slope along it (0 = flat)
  return { cx: mx + uc * c - vc * s, cy: my + uc * s + vc * c, ang, length: u1 - u0, width: Math.max(v1 - v0, 0.05), zBase: zf.zBase, zPres: zf.zPres, ...(zf.slope ? { slope: zf.slope } : {}) };
}

/** Trace the plan of a segment into straight walls ([ ] shapes, rooms, L and T plans).
 *  1. The plan points are rotated to the angle with the smallest bounding rectangle (the walls' own axes).
 *  2. They are rasterised and closed (small gaps filled). For every filled cell the unbroken run along each axis is measured:
 *     a cell belongs to a wall running along the axis where its run is the longer one.
 *  3. Each connected piece becomes one wall; walls running one way are trimmed where they meet a wall running the other way,
 *     so corners are not counted twice. Returns footprints (as footprintFromPoints does), or null when the plan is not made of
 *     rectangles (curved or diagonal walls), in which case the caller falls back to a single wall. */
export function footprintsFromPlan(pts) {
  if (!pts || pts.length < 20) return null;
  // 1. wall axes: smallest bounding rectangle over 0..90 degrees (1st-99th percentile so strays do not count)
  let best = null;
  for (let d = 0; d < 90; d += 1) {
    const a = d * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const us = pts.map(p => p[0] * c + p[1] * s), vs = pts.map(p => -p[0] * s + p[1] * c);
    const area = (pct(us, 0.99) - pct(us, 0.01)) * (pct(vs, 0.99) - pct(vs, 0.01));
    if (!best || area < best.area) best = { area, a };
  }
  const th = best.a, c = Math.cos(th), s = Math.sin(th);
  const P = pts.map(p => [p[0] * c + p[1] * s, -p[0] * s + p[1] * c, p[2]]);
  const u0 = pct(P.map(p => p[0]), 0.005), u1 = pct(P.map(p => p[0]), 0.995), v0 = pct(P.map(p => p[1]), 0.005), v1 = pct(P.map(p => p[1]), 0.995);
  const ext = Math.max(u1 - u0, v1 - v0); if (!(ext > 0.1)) return null;
  const cell = Math.max(ext / 220, 0.02), pad = 3;
  const W = Math.ceil((u1 - u0) / cell) + 2 * pad + 1, H = Math.ceil((v1 - v0) / cell) + 2 * pad + 1;
  if (W * H > 400000) return null;
  // 2. raster + closing
  let m = new Uint8Array(W * H);
  for (const p of P) { const i = Math.round((p[0] - u0) / cell) + pad, j = Math.round((p[1] - v0) / cell) + pad; if (i >= 0 && i < W && j >= 0 && j < H) m[j * W + i] = 1; }
  const morph = (src, want) => { const o = new Uint8Array(W * H); for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) {
    let hit = want ? 0 : 1; for (let dj = -1; dj <= 1 && (want ? !hit : hit); dj++) for (let di = -1; di <= 1; di++) { const v = src[(j + dj) * W + i + di]; if (want ? v : !v) { hit = want ? 1 : 0; break; } }
    o[j * W + i] = hit; } return o; };
  const rad = Math.max(2, Math.round(0.08 / cell));
  for (let k = 0; k < rad; k++) m = morph(m, true);
  for (let k = 0; k < rad; k++) m = morph(m, false);
  let filled = 0; for (let i = 0; i < m.length; i++) filled += m[i]; if (filled < 30) return null;
  // runs along u (row) and v (column)
  const hr = new Int32Array(W * H), vr = new Int32Array(W * H);
  for (let j = 0; j < H; j++) { let i = 0; while (i < W) { if (!m[j * W + i]) { i++; continue; } let k = i; while (k < W && m[j * W + k]) k++; for (let q = i; q < k; q++) hr[j * W + q] = k - i; i = k; } }
  for (let i = 0; i < W; i++) { let j = 0; while (j < H) { if (!m[j * W + i]) { j++; continue; } let k = j; while (k < H && m[k * W + i]) k++; for (let q = j; q < k; q++) vr[q * W + i] = k - j; j = k; } }
  const cls = new Int8Array(W * H); for (let i = 0; i < m.length; i++) if (m[i]) cls[i] = hr[i] >= vr[i] ? 1 : 2;
  // 3. components of each class
  const lab = new Int32Array(W * H), comps = []; let nl = 0;
  for (let st = 0; st < m.length; st++) { if (!cls[st] || lab[st]) continue;
    const kind = cls[st], stack = [st], cs = []; lab[st] = ++nl;
    while (stack.length) { const q = stack.pop(); cs.push(q); const qi = q % W, qj = (q - qi) / W;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ni = qi + di, nj = qj + dj; if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue; const n = nj * W + ni; if (cls[n] === kind && !lab[n]) { lab[n] = nl; stack.push(n); } } }
    let a = Infinity, b = -Infinity, cc = Infinity, d = -Infinity;
    for (const q of cs) { const qi = q % W, qj = (q - qi) / W; a = Math.min(a, qi); b = Math.max(b, qi); cc = Math.min(cc, qj); d = Math.max(d, qj); }
    comps.push({ kind, n: cs.length, i0: a, i1: b + 1, j0: cc, j1: d + 1 }); }
  const minThick = Math.max(3, Math.round(0.12 / cell));
  let walls = comps.filter(w => w.n >= 0.5 * (w.i1 - w.i0) * (w.j1 - w.j0)
    && (w.kind === 1 ? (w.j1 - w.j0) : (w.i1 - w.i0)) >= minThick && (w.kind === 1 ? (w.i1 - w.i0) : (w.j1 - w.j0)) >= 1.5 * minThick);
  if (!walls.length) return null;
  // to plan metres (rotated frame)
  walls = walls.map(w => ({ kind: w.kind, a: u0 + (w.i0 - pad) * cell - cell / 2, b: u0 + (w.i1 - pad) * cell - cell / 2, c: v0 + (w.j0 - pad) * cell - cell / 2, d: v0 + (w.j1 - pad) * cell - cell / 2 }));
  // does the set of rectangles explain the plan? (curved / diagonal plans do not)
  const covered = walls.reduce((t, w) => t + (w.b - w.a) * (w.d - w.c), 0), plan = filled * cell * cell;
  if (covered < 0.75 * plan || covered > 1.35 * plan) return null;
  // trim: a wall along v (kind 2) stops at the face of a wall along u (kind 1) that it runs into
  for (const w of walls.filter(x => x.kind === 2)) for (const o of walls.filter(x => x.kind === 1)) {
    if (o.b < w.a + 1e-9 || o.a > w.b - 1e-9) continue;                       // no overlap across the wall
    const tol = 2 * cell;
    if (Math.abs(w.c - o.c) <= tol || (w.c >= o.c - tol && w.c <= o.d + tol)) { if (o.d > w.c && o.d < w.d) w.c = o.d; }
    if (Math.abs(w.d - o.d) <= tol || (w.d >= o.c - tol && w.d <= o.d + tol)) { if (o.c < w.d && o.c > w.c) w.d = o.c; }
  }
  walls = walls.filter(w => (w.kind === 2 ? w.d - w.c : w.b - w.a) > 1.5 * minThick * cell);
  // footprints in site coordinates, z from the points that fall inside each wall
  return walls.map(w => {
    const insideP = P.filter(p => p[0] >= w.a - cell && p[0] <= w.b + cell && p[1] >= w.c - cell && p[1] <= w.d + cell);
    const uc = (w.a + w.b) / 2, vc = (w.c + w.d) / 2, along = w.kind === 1;
    const zf = insideP.length >= 3 ? slopeFit(insideP.map(p => along ? p[0] - uc : p[1] - vc), insideP.map(p => p[2])) : { slope: 0, zBase: pct(P.map(p => p[2]), 0.02), zPres: pct(P.map(p => p[2]), 0.98) };
    return { cx: uc * c - vc * s, cy: uc * s + vc * c, ang: th + (along ? 0 : Math.PI / 2),
      length: along ? w.b - w.a : w.d - w.c, width: Math.max(along ? w.d - w.c : w.b - w.a, 0.05), zBase: zf.zBase, zPres: zf.zPres, ...(zf.slope ? { slope: zf.slope } : {}) };
  }).sort((p, q) => Math.atan2(p.cy, p.cx) - Math.atan2(q.cy, q.cx));
}

// ---- curved walls and walls cut from a segment -----------------------------------------------------------
/** A curved wall (shape 'arc'): cx, cy = the centre of the circle, r = radius of the wall's centre line, a0 -> a1 = the sweep (radians, counter-clockwise),
 *  width across, length = the arc length. Along the wall: u = arc length from the start, v = across (positive outwards). */
export const isArc = (w) => w.shape === 'arc';
export const arcPoint = (w, u, v = 0) => { const t = w.a0 + u / w.r, rr = w.r + v; return [w.cx + rr * Math.cos(t), w.cy + rr * Math.sin(t)]; };
/** u (arc length from the start) of a site point on a curved wall. */
export const arcU = (w, x, y) => { let d = Math.atan2(y - w.cy, x - w.cx) - w.a0; d = ((d % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI); return d * w.r; };

// ---- one wall along a path: curved and straight pieces joined (a "candy cane") ------------------------------------------------------
/** A wall of shape 'path' runs along `legs`, joined end to end: { t: 'l', x0, y0, x1, y1 } a straight piece, { t: 'a', cx, cy, r, as, sw } an arc that starts at angle `as` and
 *  turns by `sw` radians (negative = clockwise). Along the wall u = distance from its start; v = across, positive to the LEFT of the way it runs (as for a straight wall).
 *  w.length is the total length; w.cx, w.cy the start and w.ang the direction there. */
export const isPath = (w) => w.shape === 'path';
export const isCurved = (w) => w.shape === 'arc' || w.shape === 'path';
const legCache = new WeakMap();
function legsOf(w) {
  const src = w.legs || []; let c = legCache.get(src); if (c) return c;
  let u = 0; c = src.map(l => { const len = l.t === 'a' ? l.r * Math.abs(l.sw) : Math.hypot(l.x1 - l.x0, l.y1 - l.y0), o = { ...l, len, u0: u }; u += len; return o; });
  c.total = u; if (w.legs) legCache.set(src, c); return c;
}
export const pathLength = (w) => legsOf(w).total;
/** Position and unit direction at distance u along a path wall. */
export function pathAt(w, u) {
  const C = legsOf(w); if (!C.length) return { x: w.cx || 0, y: w.cy || 0, dx: 1, dy: 0 };
  u = Math.max(0, Math.min(C.total, u));
  const l = C.find(q => u <= q.u0 + q.len + 1e-9) || C[C.length - 1], t = l.len > 0 ? (u - l.u0) / l.len : 0;
  if (l.t === 'a') { const a = l.as + l.sw * t, g = Math.sign(l.sw) || 1; return { x: l.cx + l.r * Math.cos(a), y: l.cy + l.r * Math.sin(a), dx: -Math.sin(a) * g, dy: Math.cos(a) * g }; }
  const d = l.len || 1; return { x: l.x0 + (l.x1 - l.x0) * t, y: l.y0 + (l.y1 - l.y0) * t, dx: (l.x1 - l.x0) / d, dy: (l.y1 - l.y0) / d };
}
/** The point at u, v of a curved wall (an arc or a path), site metres. */
export const curvePoint = (w, u, v = 0) => { if (!isPath(w)) return arcPoint(w, u, v); const p = pathAt(w, u); return [p.x - p.dy * v, p.y + p.dx * v]; };
/** u of the point of a curved wall nearest to (x, y). */
export function curveU(w, x, y) {
  if (!isPath(w)) return arcU(w, x, y);
  const L = legsOf(w).total, n = Math.max(2, Math.ceil(L / 0.05)); let best = 0, bd = Infinity;
  for (let k = 0; k <= n; k++) { const u = L * k / n, p = pathAt(w, u), d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = u; } }
  return best;
}
/** Cross-sections along u0..u1 of a path wall: [{ u, x, y, ox, oy }]: the point, and the offset for v = 1 (at a bend between pieces the mitre, so the sides meet without a gap). */
function pathSections(w, u0, u1) {
  const C = legsOf(w), us = new Set([u0, u1]);
  for (const l of C) {
    if (l.u0 > u0 + 1e-6 && l.u0 < u1 - 1e-6) us.add(l.u0);
    const a = Math.max(u0, l.u0), z = Math.min(u1, l.u0 + l.len); if (z - a <= 1e-6) continue;
    if (l.t === 'a') { const st = Math.min(0.12, l.r * 0.05), n = Math.ceil((z - a) / st); for (let k = 1; k < n; k++) us.add(a + (z - a) * k / n); }
  }
  const bounds = new Set(C.map(l => +l.u0.toFixed(6)));
  return [...us].sort((p, q) => p - q).map(u => {
    const p = pathAt(w, u);
    if (bounds.has(+u.toFixed(6)) && u > 1e-6 && u < C.total - 1e-6) {
      const a = pathAt(w, u - 1e-5), b = pathAt(w, u + 1e-5), n1x = -a.dy, n1y = a.dx, n2x = -b.dy, n2y = b.dx, k = 1 + n1x * n2x + n1y * n2y, f = k > 0.4 ? 1 / k : 2.5;
      return { u, x: p.x, y: p.y, ox: (n1x + n2x) * f, oy: (n1y + n2y) * f };
    }
    return { u, x: p.x, y: p.y, ox: -p.dy, oy: p.dx };
  });
}
/** One box of a path wall as a smooth swept solid (u0..u1 along the path, v0..v1 across, z0..z1), built around the wall's start so the numbers stay small. */
function sweptGeometry(w, b) {
  const S = pathSections(w, b.u0, b.u1), L = w.length, k = w.slope || 0, pos = [], idx = [];
  const corner = (sec, c) => { const [v, z] = [[b.v0, b.z0], [b.v1, b.z0], [b.v1, b.z1], [b.v0, b.z1]][c]; return [sec.x + sec.ox * v - w.cx, sec.y + sec.oy * v - w.cy, z + k * (sec.u - L / 2)]; };
  for (let side = 0; side < 4; side++) {                                   // bottom, outer, top, inner: each its own strip so the shading is smooth along the wall and sharp across
    const base = pos.length / 3;
    for (const sec of S) { pos.push(...corner(sec, side), ...corner(sec, (side + 1) % 4)); }
    for (let i = 0; i + 1 < S.length; i++) { const a = base + 2 * i; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  for (const sec of [S[0], S[S.length - 1]]) {                             // the two ends
    const base = pos.length / 3; for (let c = 0; c < 4; c++) pos.push(...corner(sec, c)); idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

/** Fit one piece of footing (plan points [x, y, z]) as a wall: the straight rectangle of footprintFromPoints, or a curved wall when an arc
 *  of constant width encloses the points much more tightly (an apse, a round room). */
export function fitPiece(pts) {
  const st = footprintFromPoints(pts); if (!st) return null;
  const n = pts.length; if (n < 40) return st;
  let mx = 0, my = 0; for (const p of pts) { mx += p[0]; my += p[1]; } mx /= n; my /= n;
  let Suu = 0, Svv = 0, Suv = 0, Suuu = 0, Svvv = 0, Suvv = 0, Svuu = 0;
  for (const p of pts) { const u = p[0] - mx, v = p[1] - my; Suu += u * u; Svv += v * v; Suv += u * v; Suuu += u ** 3; Svvv += v ** 3; Suvv += u * v * v; Svuu += v * u * u; }
  const det = Suu * Svv - Suv * Suv; if (Math.abs(det) < 1e-9) return st;
  const b1 = 0.5 * (Suuu + Suvv), b2 = 0.5 * (Svvv + Svuu), uc = (b1 * Svv - b2 * Suv) / det, vc = (b2 * Suu - b1 * Suv) / det;
  const cx = mx + uc, cy = my + vc, d = pts.map(p => Math.hypot(p[0] - cx, p[1] - cy)), r = pct(d, 0.5);
  const width = Math.max(pct(d, 0.99) - pct(d, 0.01), 0.05);
  if (!(r < 40 && r > width * 0.7)) return st;
  const th = pts.map(p => Math.atan2(p[1] - cy, p[0] - cx)).sort((a, b) => a - b);
  let gap = th[0] + 2 * Math.PI - th[n - 1], gi = n - 1;                       // gap after index gi (wrapping)
  for (let i = 0; i + 1 < n; i++) if (th[i + 1] - th[i] > gap) { gap = th[i + 1] - th[i]; gi = i; }
  const span = 2 * Math.PI - gap, a0 = th[(gi + 1) % n];
  if (span < 0.35 || span > 2 * Math.PI - 0.2) return st;
  if (r * span * width < 0.8 * st.length * st.width) return { shape: 'arc', cx, cy, r, a0, a1: a0 + span, width, length: r * span, ang: a0, zBase: pct(pts.map(p => p[2]), 0.02), zPres: pct(pts.map(p => p[2]), 0.98) };   // a curved wall is not sloped: levels over the whole footing
  return st;
}

function morph3(src, W, H, grow) {
  const o = new Uint8Array(W * H);
  for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) {
    let hit = grow ? 0 : 1;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const v = src[(j + dj) * W + i + di]; if (grow ? v : !v) hit = grow ? 1 : 0; }
    o[j * W + i] = hit;
  }
  return o;
}
/** Divide the plan points of a segment by the cuts drawn across the footing ([x1, y1, z1, x2, y2, z2] each): the pieces left between the cuts,
 *  as arrays of points, in order around the footing. Cuts are widened a little at each end so they cross the wall. */
export function piecesFromCuts(pts, cuts) {
  if (!pts || pts.length < 20) return [];
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), x0 = pct(xs, 0.005), x1 = pct(xs, 0.995), y0 = pct(ys, 0.005), y1 = pct(ys, 0.995);
  const ext = Math.max(x1 - x0, y1 - y0); if (!(ext > 0.1)) return [pts];
  const cell = Math.max(ext / 260, 0.02), pad = 8, W = Math.ceil((x1 - x0) / cell) + 2 * pad + 1, H = Math.ceil((y1 - y0) / cell) + 2 * pad + 1;
  if (W * H > 500000) return [pts];
  const ci = (x) => Math.round((x - x0) / cell) + pad, cj = (y) => Math.round((y - y0) / cell) + pad;
  let m = new Uint8Array(W * H);
  for (const p of pts) { const i = ci(p[0]), j = cj(p[1]); if (i >= 0 && i < W && j >= 0 && j < H) m[j * W + i] = 1; }
  const rad = Math.max(2, Math.round(0.08 / cell));
  for (let k = 0; k < rad; k++) m = morph3(m, W, H, true);
  for (let k = 0; k < rad; k++) m = morph3(m, W, H, false);
  for (const c of cuts || []) {
    const [ax, ay, bx, by] = [c[0], c[1], c[3], c[4]], L = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / L, uy = (by - ay) / L, ext2 = 6 * cell;
    for (let t = -ext2; t <= L + ext2; t += cell / 3) { const i = ci(ax + ux * t), j = cj(ay + uy * t); for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < W && jj < H) m[jj * W + ii] = 0; } }
  }
  const lab = new Int32Array(W * H); let nl = 0;
  for (let st = 0; st < m.length; st++) {
    if (!m[st] || lab[st]) continue; const stack = [st]; lab[st] = ++nl;
    while (stack.length) { const q = stack.pop(), qi = q % W, qj = (q - qi) / W;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ni = qi + di, nj = qj + dj; if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue; const n = nj * W + ni; if (m[n] && !lab[n]) { lab[n] = nl; stack.push(n); } } }
  }
  const out = Array.from({ length: nl }, () => []);
  for (const p of pts) {
    const i = ci(p[0]), j = cj(p[1]); let l = 0;
    for (let r = 0; r <= 2 && !l; r++) for (let dj = -r; dj <= r && !l; dj++) for (let di = -r; di <= r; di++) { const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < W && jj < H && lab[jj * W + ii]) { l = lab[jj * W + ii]; break; } }
    if (l) out[l - 1].push(p);
  }
  const big = out.filter(a => a.length >= Math.max(15, pts.length * 0.01));
  const cx = big.flat().reduce((a, p) => a + p[0], 0) / (big.flat().length || 1), cy = big.flat().reduce((a, p) => a + p[1], 0) / (big.flat().length || 1);
  return big.sort((a, b) => { const f = (g) => Math.atan2(g.reduce((t, p) => t + p[1], 0) / g.length - cy, g.reduce((t, p) => t + p[0], 0) / g.length - cx); return f(a) - f(b); });
}

/** A new wall element from a footprint. totalHeight is measured from the base. */
export function newWall(fp, opts = {}) {
  const total = opts.total ?? Math.max(fp.zPres - fp.zBase, 0.1);
  return { type: 'wall', id: opts.id || `w${Date.now().toString(36)}${Math.floor(Math.random() * 1e3)}`, name: opts.name || '', segId: opts.segId || null,
    cx: fp.cx, cy: fp.cy, ang: fp.ang, length: fp.length, width: fp.width, zBase: fp.zBase, zPres: fp.zPres, zTop: fp.zBase + total, openings: [], evidence: '',
    ...(fp.slope && fp.shape !== 'arc' ? { slope: fp.slope } : {}),
    ...(fp.shape === 'arc' ? { shape: 'arc', r: fp.r, a0: fp.a0, a1: fp.a1 } : {}), ...(fp.shape === 'path' ? { shape: 'path', legs: fp.legs } : {}),
    ...(fp.pts ? { pts: fp.pts.map(q => [q[0], q[1], q[2]]) } : {}), ...(opts.fromPiece ? { fromPiece: true } : {}) };
}
export const wallHeight = (w) => w.zTop - w.zBase;
export const wallPreserved = (w) => Math.max(0, Math.min(w.zPres, w.zTop) - w.zBase);
/** "3.00 m = 1.00 m preserved + 2.00 m added" */
export const heightText = (w) => { const t = wallHeight(w), p = wallPreserved(w); return `${t.toFixed(2)} m = ${p.toFixed(2)} m preserved + ${Math.max(0, t - p).toFixed(2)} m added`; };

/** Set the total height (from the base) and keep it above 5 cm. */
export function setTotalHeight(w, total) { w.zTop = w.zBase + Math.max(0.05, total); return w; }
/** Slide a wall sideways in plan by (dx, dy) metres: straight (centre), arc (centre of its circle) and joined path walls (start, pieces and the picked points). Heights stay; openings, stairs and roofs follow it. */
export function moveWall(w, dx, dy) {
  w.cx += dx; w.cy += dy;
  if (isPath(w)) {
    w.legs = (w.legs || []).map(l => l.t === 'a' ? { ...l, cx: l.cx + dx, cy: l.cy + dy } : { ...l, x0: l.x0 + dx, x1: l.x1 + dx, y0: l.y0 + dy, y1: l.y1 + dy });   // a new array: the piece lengths are cached per legs array
    for (const q of w.pts || []) { q[0] += dx; q[1] += dy; }
  }
  return w;
}
/** Move one end of the wall along its axis (end = 0 start, 1 end) so that the length becomes newLength; the other end stays put. */
export function setLength(w, newLength, end = 1) {
  if (isPath(w)) return w;                                                   // a path wall is as long as its pieces: change it with Continue wall
  if (isArc(w)) { const sw = Math.max(0.05, Math.max(0.1, newLength) / w.r); if (end === 1) w.a1 = w.a0 + sw; else w.a0 = w.a1 - sw; w.length = w.r * (w.a1 - w.a0); return w; }
  const L = Math.max(0.1, newLength), d = (L - w.length) / 2 * (end === 1 ? 1 : -1), c = Math.cos(w.ang), s = Math.sin(w.ang);
  w.cx += d * c; w.cy += d * s; w.length = L; return w;
}

/** The plain boxes of a wall, in the wall's own frame: u along the axis from the start (0..length), v across (-width/2..+width/2), z absolute. */
/** The openings that count: clipped to the wall, in order, an opening that overlaps the one before it is ignored. */
export function activeOpenings(w) {
  const ops = [...(w.openings || [])].map(o => ({ ...o, a: Math.max(0, o.u - o.w / 2), b: Math.min(w.length, o.u + o.w / 2) }))
    .filter(o => o.b - o.a > 1e-3).sort((p, q) => p.a - q.a), out = []; let cur = 0;
  for (const o of ops) { if (o.a < cur - 1e-6) continue; out.push(o); cur = o.b; }
  return out;
}
export function wallBoxes(w) {
  const L = w.length, W = w.width, z0 = w.zBase, z1 = w.zTop, hw = W / 2, out = [];
  // layers: [{ material, h }] from the base up; the last runs to the top
  const bounds = []; { let acc = z0; for (const l of (w.layers || []).slice(0, -1)) { acc += Math.max(0, l.h || 0); bounds.push({ z: acc, material: l.material }); } }
  const layerAt = (z) => { if (!(w.layers || []).length) return null; let acc = z0; for (const l of w.layers.slice(0, -1)) { acc += Math.max(0, l.h || 0); if (z < acc) return l.material; } return w.layers.at(-1).material; };
  const add = (u0, u1, v0, v1, a, b, tag, matOver) => {
    if (u1 - u0 < 1e-4 || b - a < 1e-4 || v1 - v0 < 1e-4) return;
    // cut where the preserved part ends and at each layer boundary: every piece has one status and one material
    const cuts = [a, b, ...bounds.map(x => x.z), w.zPres].filter(z => z > a + 1e-4 && z < b - 1e-4);
    const zs = [a, ...[...new Set(cuts.map(z => +z.toFixed(6)))].sort((p, q) => p - q), b];
    for (let i = 0; i + 1 < zs.length; i++) {
      const mid = (zs[i] + zs[i + 1]) / 2, st = mid <= w.zPres ? 'preserved' : 'reconstructed', mat = matOver || layerAt(mid);
      out.push({ u0, u1, v0, v1, z0: zs[i], z1: zs[i + 1], kind: tag === 'niche' ? 'niche' : (mat ? `${st}:${mat}` : st), material: mat || null });
    }
  };
  let cur = 0;
  for (const o of activeOpenings(w)) {
    add(cur, o.a, -hw, hw, z0, z1);
    const sill = Math.max(0, o.sill || 0), H = z1 - z0;
    // a lintel (door / window): a beam of its own material directly over the opening; the wall continues above it. An opening as high as the wall
    // (or higher) has no room above it, so the lintel takes its thickness from the top of the opening, at the top of the wall.
    const ltWant = o.type !== 'niche' && o.lintel ? Math.max(o.lt || 0.15, 0.03) : 0;
    const top = Math.max(Math.min(H, sill + o.h, ltWant ? H - ltWant : H), Math.min(sill + 0.02, H));
    if (sill > 0) add(o.a, o.b, -hw, hw, z0, z0 + sill);                   // below a window
    const lt = ltWant && top < H ? Math.min(ltWant, H - top) : 0;
    if (lt) add(o.a, o.b, -hw, hw, z0 + top, z0 + top + lt, 'lintel', o.lm || 'timber');
    if (top + lt < z1 - z0) add(o.a, o.b, -hw, hw, z0 + top + lt, z1);     // wall block above
    if (o.type === 'niche') { const d = Math.min(Math.max(o.depth || 0.2, 0.02), W - 0.02); add(o.a, o.b, -hw, hw - d, z0 + sill, z0 + top, 'niche'); }
    cur = o.b;
  }
  add(cur, L, -hw, hw, z0, z1);
  return out;
}

/** The box as eight corners in site coordinates (for the volume, the export and tests). */
export function boxCorners(w, b) {
  if (isCurved(w)) { const out = []; for (const z of [b.z0, b.z1]) for (const [u, v] of [[b.u0, b.v0], [b.u1, b.v0], [b.u1, b.v1], [b.u0, b.v1]]) out.push([...curvePoint(w, u, v), z + (w.slope || 0) * (u - w.length / 2)]); return out; }
  const c = Math.cos(w.ang), s = Math.sin(w.ang), out = [];
  for (const z of [b.z0, b.z1]) for (const [u, v] of [[b.u0, b.v0], [b.u1, b.v0], [b.u1, b.v1], [b.u0, b.v1]]) {
    const uu = u - w.length / 2;                                           // from the wall's centre
    out.push([w.cx + uu * c - v * s, w.cy + uu * s + v * c, z + (w.slope || 0) * uu]);
  }
  return out;
}
export const boxVolume = (b, w) => w && isArc(w) ? 0.5 * ((w.r + b.v1) ** 2 - (w.r + b.v0) ** 2) * ((b.u1 - b.u0) / w.r) * (b.z1 - b.z0) : (b.u1 - b.u0) * (b.v1 - b.v0) * (b.z1 - b.z0);
/** Volume (m³) of a wall's boxes, split into preserved and reconstructed. */
export function wallVolumes(w) {
  const v = { preserved: 0, reconstructed: 0, byMaterial: {} };
  for (const b of wallBoxes(w)) { v[statusOf(b.kind)] += boxVolume(b, w); if (b.material) v.byMaterial[b.material] = (v.byMaterial[b.material] || 0) + boxVolume(b, w); }
  return v;
}

/** Convex hull (monotone chain) of [x, y] points, counter-clockwise. */
export function hull(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of [...p].reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
/** Room outline from walls: the hull of the wall footprints' corners. */
export function outlineOfWalls(walls) {
  const pts = []; for (const w of walls) { if (isCurved(w)) { const N = isPath(w) ? Math.max(12, Math.ceil(w.length / 0.3)) : 12; for (let k = 0; k <= N; k++) for (const v of [-w.width / 2, w.width / 2]) pts.push(curvePoint(w, w.length * k / N, v)); continue; } const c = Math.cos(w.ang), s = Math.sin(w.ang), hl = w.length / 2, hw = w.width / 2;
    for (const [u, v] of [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]]) pts.push([w.cx + u * c - v * s, w.cy + u * s + v * c]); }
  return hull(pts);
}
/** A roof element over an outline, sitting on the top of the walls (z = underside). kind 'flat' | 'pitched'. */
export function newRoof(outline, z, opts = {}) {
  return { type: 'roof', id: opts.id || `r${Date.now().toString(36)}${Math.floor(Math.random() * 1e3)}`, name: opts.name || '', kind: opts.kind || 'flat', outline, z,
    thickness: opts.thickness ?? 0.15, overhang: opts.overhang ?? 0.1, pitch: opts.pitch ?? 25, evidence: '' };
}
export function newFloor(outline, z, opts = {}) {
  return { type: 'floor', id: opts.id || `f${Date.now().toString(36)}${Math.floor(Math.random() * 1e3)}`, name: opts.name || '', outline, z, thickness: opts.thickness ?? 0.1, evidence: '' };
}
function floorMeshes(f, opacity) {
  const o = f.outline; if (!o || o.length < 3) return [];
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(o.map(p => new THREE.Vector2(p[0], p[1]))), { depth: f.thickness, bevelEnabled: false });
  const m = new THREE.Mesh(g, material('floor', opacity, f.tex)); m.position.z = f.z - f.thickness; m.userData = { elementId: f.id, kind: 'floor' }; return [m];
}
/** The oriented rectangle round an outline: centre, long-axis angle, long and short side. */
export function orientedRect(outline) {
  let best = null;
  for (let i = 0; i < outline.length; i++) {                              // minimum-area rectangle: try each edge direction
    const a = Math.atan2(outline[(i + 1) % outline.length][1] - outline[i][1], outline[(i + 1) % outline.length][0] - outline[i][0]), c = Math.cos(a), s = Math.sin(a);
    let u0 = 1e18, u1 = -1e18, v0 = 1e18, v1 = -1e18;
    for (const p of outline) { const u = p[0] * c + p[1] * s, v = -p[0] * s + p[1] * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) best = { area, a, u0, u1, v0, v1 };
  }
  if (!best) return null;
  const c = Math.cos(best.a), s = Math.sin(best.a), uc = (best.u0 + best.u1) / 2, vc = (best.v0 + best.v1) / 2;
  let long = best.u1 - best.u0, short = best.v1 - best.v0, ang = best.a;
  if (short > long) { [long, short] = [short, long]; ang += Math.PI / 2; }
  return { cx: uc * c - vc * s, cy: uc * s + vc * c, ang, long, short };
}

// ---- meshes ---------------------------------------------------------------------------------
const matCache = new Map();
// ---- textures: imported images laid over a kind of surface (stone, mudbrick, timber, roof...) or over an imported asset.
// recipe.textures = { stone: { id, tile }, ... } (tile = metres per repeat); assets carry their own { tex: { id, tile } }.
/** Render look (Architecture → Create reconstruction → Render): solid, no outlines, and a texture is shown as it is, without the light tint that keeps preserved and reconstructed parts apart. */
export const renderStyle = { on: false, phase: '', phaseOf: null };   // phase / phaseOf: the Render view shows only the walls whose segment is of this phase
const texReg = new Map(); let texNeeded = () => {}, activeTex = {}, libAssets = [];
export const registerTexture = (id, t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; texReg.set(id, t); };
export const hasTexture = (id) => texReg.has(id);
export const setTextureNeeded = (fn) => { texNeeded = fn; };
export const setLibrary = (assets) => { libAssets = assets || []; };
export const TEX_KEYS = [['wall', 'Plain wall'], ['floor', 'Floor'], ['door', 'Door leaf'], ['stone', 'Stone'], ['mudbrick', 'Mudbrick'], ['timber', 'Timber / wood'], ['plaster', 'Plaster'], ['roof', 'Roof'], ['reed', 'Reed thatch'], ['hearth', 'Hearth'], ['pot', 'Pot'], ['post', 'Post']];
/** Which texture slot a surface kind uses. */
export function texKey(kind) {
  const k = String(kind), mat = k.split(':')[1];
  if (k === 'roof:reed') return 'reed'; if (k.startsWith('roof')) return 'roof';
  if (k.startsWith('preserved') || k.startsWith('reconstructed')) return mat || 'wall';
  return ['hearth', 'pot', 'post', 'floor', 'door'].includes(k) ? k : 'wall';
}
/** Planar UVs by the dominant normal axis, in metres / tile (so a wall of any size gets the same grain). */
function planarUV(g, tile) {
  if (!g.attributes.normal) g.computeVertexNormals();
  const p = g.attributes.position, N = g.attributes.normal, uv = new Float32Array(p.count * 2), t = Math.max(0.02, tile || 1);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(N.getX(i)), ay = Math.abs(N.getY(i)), az = Math.abs(N.getZ(i));
    const [u, v] = ax >= ay && ax >= az ? [p.getY(i), p.getZ(i)] : ay >= az ? [p.getX(i), p.getZ(i)] : [p.getX(i), p.getY(i)];
    uv[2 * i] = u / t; uv[2 * i + 1] = v / t;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
function material(kind, opacity, own = null) {
  const tx = own?.id ? own : activeTex[texKey(kind)], ready = tx?.id && texReg.has(tx.id);
  if (tx?.id && !ready) texNeeded(tx.id);
  const key = `${kind}|${opacity}${ready ? '|' + tx.id : ''}${renderStyle.on ? '|render' : ''}`; let m = matCache.get(key);
  if (!m) {
    const c = new THREE.Color(kindColour(kind)); if (ready) c.lerp(new THREE.Color(0xffffff), renderStyle.on ? 1 : 0.55);   // the tint keeps preserved / reconstructed apart
    m = new THREE.MeshLambertMaterial({ color: c, map: ready ? texReg.get(tx.id) : null, transparent: opacity < 0.999, opacity, side: THREE.DoubleSide, depthWrite: opacity >= 0.999 }); matCache.set(key, m);
  }
  return m;
}
function boxMesh(w, b, opacity, tex = w.tex) {
  if (isPath(w)) {
    const m = new THREE.Mesh(sweptGeometry(w, b), material(b.kind, opacity, tex)); m.position.set(w.cx, w.cy, 0);
    m.userData = { elementId: w.id, kind: b.kind, tile: tex?.tile }; return m;
  }
  if (isArc(w)) {
    const t0 = w.a0 + b.u0 / w.r, t1 = w.a0 + b.u1 / w.r, ri = Math.max(w.r + b.v0, 0.001), ro = w.r + b.v1, sh = new THREE.Shape();
    sh.moveTo(ri * Math.cos(t0), ri * Math.sin(t0)); sh.lineTo(ro * Math.cos(t0), ro * Math.sin(t0)); sh.absarc(0, 0, ro, t0, t1, false);
    sh.lineTo(ri * Math.cos(t1), ri * Math.sin(t1)); sh.absarc(0, 0, ri, t1, t0, true);
    const g = new THREE.ExtrudeGeometry(sh, { depth: b.z1 - b.z0, bevelEnabled: false, curveSegments: Math.max(2, Math.ceil((t1 - t0) / (Math.PI / 36))) });
    const m = new THREE.Mesh(g, material(b.kind, opacity, tex)); m.position.set(w.cx, w.cy, b.z0);
    m.userData = { elementId: w.id, kind: b.kind, tile: tex?.tile }; return m;
  }
  const g = new THREE.BoxGeometry(b.u1 - b.u0, b.v1 - b.v0, b.z1 - b.z0);
  if (w.slope) {                                                           // wall on a slope: every point rises with its distance along the wall (a shear of the box)
    const pa = g.attributes.position; for (let i = 0; i < pa.count; i++) pa.setZ(i, pa.getZ(i) + w.slope * pa.getX(i));
    g.computeVertexNormals();
  }
  const m = new THREE.Mesh(g, material(b.kind, opacity, tex));
  const uc = (b.u0 + b.u1) / 2 - w.length / 2, vc = (b.v0 + b.v1) / 2, zc = (b.z0 + b.z1) / 2 + (w.slope || 0) * uc, c = Math.cos(w.ang), s = Math.sin(w.ang);
  m.position.set(w.cx + uc * c - vc * s, w.cy + uc * s + vc * c, zc); m.rotation.z = w.ang;
  m.userData = { elementId: w.id, kind: b.kind, tile: tex?.tile }; return m;
}
function roofMeshes(r, opacity) {
  const out = [], o = r.outline; if (!o || o.length < 3) return out;
  if (r.kind === 'pitched' || r.kind === 'reed') {
    const R = orientedRect(o), L = R.long + 2 * r.overhang, W = R.short + 2 * r.overhang, h = Math.tan(r.pitch * Math.PI / 180) * W / 2;
    const sh = new THREE.Shape([new THREE.Vector2(-W / 2, 0), new THREE.Vector2(W / 2, 0), new THREE.Vector2(0, h)]);
    const g = new THREE.ExtrudeGeometry(sh, { depth: L, bevelEnabled: false });    // triangle in (x, y), extruded along +z
    g.translate(0, 0, -L / 2);
    g.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, 0,  1, 0, 0, 0,  0, 1, 0, 0,  0, 0, 0, 1));   // (across, up, along) -> (x along, y across, z up)
    const tag = r.kind === 'reed' ? 'roof:reed' : 'roof';
    const m = new THREE.Mesh(g, material(tag, opacity, r.tex)); m.rotation.z = R.ang; m.position.set(R.cx, R.cy, r.z); m.userData = { elementId: r.id, kind: tag };
    m.updateMatrix(); out.push(m);
    if (r.kind === 'reed') {                                                        // a ridge roll of reed along the top
      const rg = new THREE.CylinderGeometry(0.09, 0.09, L + 0.1, 10); rg.rotateZ(Math.PI / 2);
      const rm = new THREE.Mesh(rg, material(tag, opacity, r.tex)); rm.rotation.z = R.ang; rm.position.set(R.cx, R.cy, r.z + h); rm.userData = { elementId: r.id, kind: tag }; out.push(rm);
    }
    return out;
  }
  const sh = new THREE.Shape(o.map(p => new THREE.Vector2(p[0], p[1])));
  const g = new THREE.ExtrudeGeometry(sh, { depth: r.thickness, bevelEnabled: false });
  const m = new THREE.Mesh(g, material('roof', opacity, r.tex)); m.position.z = r.z; m.userData = { elementId: r.id, kind: 'roof' }; out.push(m);
  return out;
}
// ---- parts: simple procedural pieces (hearths, pots, posts) ------------------------------------
/** Pot profiles: [radius / max radius, height / total height] from the base up (the outer wall of a vessel turned on a lathe). */
export const POT_PROFILES = {
  jar: [[0.45, 0], [0.8, 0.12], [1, 0.45], [0.9, 0.75], [0.55, 0.9], [0.6, 1]],
  bowl: [[0.35, 0], [0.7, 0.12], [1, 0.5], [1, 1]],
  pithos: [[0.3, 0], [0.7, 0.1], [1, 0.4], [0.95, 0.7], [0.6, 0.9], [0.55, 1]],
  cup: [[0.45, 0], [0.55, 0.1], [1, 0.55], [0.9, 1]],
};
export const PART_TYPES = {
  hearth: { label: 'Hearth', role: 'decor', params: { shape: 'round', d: 0.9, w: 0.7, h: 0.12 } },
  pot: { label: 'Pot', role: 'decor', params: { profile: 'jar', height: 0.4, d: 0.35 } },
  post: { label: 'Post', role: 'arch', params: { d: 0.15, h: 2.2 } },
};
/** A new part at (x, y, z) (z = the floor). */
export function newPart(type, x, y, z, opts = {}) {
  return { type: 'part', part: type, id: opts.id || `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e3)}`, name: opts.name || PART_TYPES[type].label, x, y, z, rot: 0, scale: 1, params: { ...PART_TYPES[type].params, ...(opts.params || {}) }, evidence: '' };
}
// ---- assets: real models used as parts (templates are loaded by assets.js and registered here) ----------
const assetTpl = new Map();                                   // id -> { tpl, size }
let assetNeeded = () => {};
export const registerAsset = (id, tpl, size) => assetTpl.set(id, { tpl, size });
export const hasAsset = (id) => assetTpl.has(id);
export const assetSize = (id) => assetTpl.get(id)?.size || null;
export const setAssetNeeded = (fn) => { assetNeeded = fn; };
function assetPart(e, opacity) {
  const t = assetTpl.get(e.asset), P = e.params || {};
  if (!t) { assetNeeded(e.asset); const m = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3).translate(0, 0, 0.15), material('post', opacity)); m.position.set(e.x, e.y, e.z); m.userData = { elementId: e.id, kind: 'part' }; return [m]; }
  const g = t.tpl.clone(true), k = ((P.h || t.size.z) / (t.size.z || 1)) * (e.scale || 1);
  g.position.set(e.x, e.y, e.z); g.rotation.z = (e.rot || 0) * Math.PI / 180; g.scale.setScalar(k);
  const tx = libAssets.find(a => a.id === e.asset)?.tex, tt = tx?.id && texReg.get(tx.id);
  if (tx?.id && !tt) texNeeded(tx.id);
  g.traverse(o => {
    if (!o.isMesh) return;
    o.userData = { elementId: e.id, kind: 'part:asset', asset: true };
    if (tt) {   // a texture chosen for this model replaces its own (for models that came without one)
      if (!o.geometry.attributes.uv) planarUV(o.geometry, tx.tile || 0.3);
      o.material = (Array.isArray(o.material) ? o.material : [o.material]).map(m => new THREE.MeshLambertMaterial({ map: tt, color: 0xffffff, side: THREE.DoubleSide }));
      if (o.material.length === 1) o.material = o.material[0];
    }
  });
  return [g];
}
/** Architectural parts are attached to a wall or a roof (e.host = its id): where they stand follows the host.
 *  Wall: u metres along it, off across it (+ = left of the direction), sill above its base. Roof: u along the ridge, off across it.
 *  Decorative parts have no host and stand wherever x, y, z say. Returns the part with its pose worked out. */
export function hostedPart(e, recipe) {
  if (!e.host) return e;
  const h = (recipe.elements || []).find(x => x.id === e.host); if (!h) return e;
  const u = e.u || 0, off = e.off || 0, turn = e.turn || 0;
  if (h.type === 'wall') {
    if (h.shape === 'path') { const q = pathAt(h, u), x = q.x - q.dy * off, y = q.y + q.dx * off; return { ...e, x, y, z: h.zBase + (e.sill || 0) + (h.slope || 0) * (u - h.length / 2), rot: Math.atan2(q.dy, q.dx) * 180 / Math.PI + turn }; }
    if (h.shape === 'arc') { const a = h.a0 + u / h.r, rr = h.r + off; return { ...e, x: h.cx + rr * Math.cos(a), y: h.cy + rr * Math.sin(a), z: h.zBase + (e.sill || 0), rot: a * 180 / Math.PI + 90 + turn }; }
    const c = Math.cos(h.ang), s = Math.sin(h.ang), d = u - h.length / 2;
    return { ...e, x: h.cx + d * c - off * s, y: h.cy + d * s + off * c, z: h.zBase + (e.sill || 0) + (h.slope || 0) * d, rot: h.ang * 180 / Math.PI + turn };
  }
  if (h.type === 'roof' && h.outline?.length >= 3) {
    const R = orientedRect(h.outline), c = Math.cos(R.ang), s = Math.sin(R.ang);
    let z = h.z + (h.thickness || 0.15);
    if (h.kind === 'pitched' || h.kind === 'reed') { const W = R.short + 2 * h.overhang, rise = Math.tan(h.pitch * Math.PI / 180) * W / 2; z = h.z + Math.max(0, rise * (1 - Math.abs(off) / (W / 2))); }
    return { ...e, x: R.cx + u * c - off * s, y: R.cy + u * s + off * c, z: z + (e.sill || 0), rot: R.ang * 180 / Math.PI + turn };
  }
  return e;
}
function partMeshes(e, opacity) {
  if (e.part === 'asset') return assetPart(e, opacity);
  const P = e.params || {}; let g;
  if (e.part === 'pot') {
    const prof = POT_PROFILES[P.profile] || POT_PROFILES.jar, R = (P.d || 0.35) / 2, H = P.height || 0.4;
    g = new THREE.LatheGeometry([new THREE.Vector2(0, 0), ...prof.map(([r, z]) => new THREE.Vector2(r * R, z * H))], 28); g.rotateX(Math.PI / 2);
  } else if (e.part === 'hearth') {
    const h = P.h || 0.12;
    if (P.shape === 'rect') { g = new THREE.BoxGeometry(P.d || 0.9, P.w || 0.7, h); g.translate(0, 0, h / 2); }
    else { const R = (P.d || 0.9) / 2; g = new THREE.LatheGeometry([[0, 0], [R, 0], [R, h], [R * 0.8, h], [R * 0.8, h * 0.6], [0, h * 0.6]].map(([r, z]) => new THREE.Vector2(r, z)), 32); g.rotateX(Math.PI / 2); }
  } else { const h = P.h || 2.2; g = new THREE.CylinderGeometry((P.d || 0.15) / 2, (P.d || 0.15) / 2, h, 14); g.rotateX(Math.PI / 2); g.translate(0, 0, h / 2); }
  const m = new THREE.Mesh(g, material(e.part, opacity, e.tex));
  m.position.set(e.x, e.y, e.z); m.rotation.z = (e.rot || 0) * Math.PI / 180; m.scale.setScalar(e.scale || 1); m.userData = { elementId: e.id, kind: e.part };
  return [m];
}

/** Everything of one reconstruction as a three.js group. */
export function buildGroup(recipe, opacity = 1, { edges = false, all = false, selected = null } = {}) {   // all: also the layers switched off (for export); selected: id (or several ids) of the elements to pick out
  if (renderStyle.on && !all) { opacity = 1; edges = false; }
  const selSet = !all && !renderStyle.on && selected ? new Set(typeof selected === 'string' ? [selected] : [...selected]) : null;
  if (selSet && !selSet.size) selected = null; else selected = selSet;
  const baseOpacity = opacity, dimmed = baseOpacity * 0.75;            // with an element chosen, the others go 25 % more transparent
  const grp = new THREE.Group(); grp.name = recipe.name || 'Reconstruction';
  activeTex = recipe.textures || {};
  try {
    for (const e of recipe.elements || []) {
      if (e.hidden && !all) continue;
      const opacity = selected && !selected.has(e.id) ? dimmed : baseOpacity, n0 = grp.children.length;
      if (renderStyle.on && !all && renderStyle.phase && e.type === 'wall' && renderStyle.phaseOf) { const ph = renderStyle.phaseOf(e); if (ph !== null && ph !== renderStyle.phase) continue; }   // Render view: only walls of the same phase
      if (e.type === 'wall') {
        for (const b of wallBoxes(e)) grp.add(boxMesh(e, b, opacity));
        for (const o of activeOpenings(e)) if (o.type === 'door' && o.leaf) {   // a door leaf: a thin panel in the doorway, with a texture of its own
          const sill = Math.max(0, o.sill || 0), t = Math.min(0.08, e.width * 0.6), lw = (o.b - o.a) - 0.02;
          grp.add(boxMesh(e, { u0: o.a + 0.01, u1: o.b - 0.01, v0: -t / 2, v1: t / 2, z0: e.zBase + sill, z1: Math.min(e.zTop, e.zBase + sill + o.h) - 0.01, kind: 'door' }, opacity, o.tex));
        }
      }
      else if (e.type === 'roof') for (const m of roofMeshes(e, opacity)) grp.add(m);
      else if (e.type === 'floor') for (const m of floorMeshes(e, opacity)) grp.add(m);
      else if (e.type === 'part') for (const m of partMeshes(hostedPart(e, recipe), opacity)) grp.add(m);
      else if (e.type === 'stair') for (const m of stairMeshes(e, recipe, opacity)) grp.add(m);
      if (selected && selected.has(e.id)) for (const m of grp.children.slice(n0)) m.traverse(o => {          // the chosen element: a warm glow, and bright outlines below
        if (!o.isMesh || !o.material) return; o.material = o.material.clone(); o.userData.selected = true;
        if (o.material.emissive) o.material.emissive = new THREE.Color(0xffa94d).multiplyScalar(0.45);
      });
    }
    const own = new Map((recipe.elements || []).map(e => [e.id, e.tex]));
    grp.traverse(o => { if (o.isMesh && !o.userData.asset && o.material?.map) planarUV(o.geometry, o.userData.tile || own.get(o.userData.elementId)?.tile || activeTex[texKey(o.userData.kind)]?.tile); });
  } finally { activeTex = {}; }
  if (edges && (opacity < 0.999 || selected)) {   // thin outlines so shapes and recesses still read through the transparency
    const ms = []; grp.traverse(o => { if (o.isMesh && !o.userData.asset) ms.push(o); });
    for (const m of ms) { const l = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 30), m.userData.selected ? edgeSel : edgeMat); l.userData.edge = true; l.raycast = () => {}; m.add(l); }
  }
  grp.userData.recipeId = recipe.id; return grp;
}
const edgeMat = new THREE.LineBasicMaterial({ color: 0x4a3426, transparent: true, opacity: 0.55 });
const edgeSel = new THREE.LineBasicMaterial({ color: 0x00b4ff, transparent: true, opacity: 1, depthTest: false });   // the chosen element's outline: bright, and visible through other shapes
export function setGroupOpacity(grp, opacity) {
  grp.traverse(o => { if (o.isMesh && !o.userData.asset) { const k = o.userData.kind; o.material = material(k, opacity); } });
}
export function disposeGroup(grp) { grp.traverse(o => { if ((o.isMesh && !o.userData.asset) || o.isLineSegments) o.geometry.dispose(); }); }   // asset geometry is shared with the template

/** Wavefront OBJ + MTL text of a recipe (one object per element, a material per kind), in site coordinates. */
export function toOBJ(recipe, mtlName = 'reconstruction.mtl') {
  const grp = buildGroup(recipe, 1, { all: true }); grp.updateMatrixWorld(true);
  const lines = [`# ${recipe.name || 'Reconstruction'} — made with web3dgis (an interpretation; see the evidence notes in the project)`, `mtllib ${mtlName}`];
  let base = 1; const v = new THREE.Vector3();
  grp.traverse(o => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position, idx = o.geometry.index;
    lines.push(`o ${(o.userData.elementId || 'part')}_${o.userData.kind.replace(':', '_')}`, `usemtl ${o.userData.kind.replace(':', '_')}`);
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); lines.push(`v ${v.x.toFixed(4)} ${v.y.toFixed(4)} ${v.z.toFixed(4)}`); }
    const n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i += 3) { const a = (idx ? idx.getX(i) : i) + base, b = (idx ? idx.getX(i + 1) : i + 1) + base, c = (idx ? idx.getX(i + 2) : i + 2) + base; lines.push(`f ${a} ${b} ${c}`); }
    base += pos.count;
  });
  disposeGroup(grp);
  const kinds = new Set(); for (const e of recipe.elements || []) if (e.type === 'wall') for (const b of wallBoxes(e)) kinds.add(b.kind); kinds.add('roof'); for (const e of recipe.elements || []) { if (e.type === 'stair') { kinds.add('preserved:stone'); kinds.add('reconstructed:stone'); } if (e.type === 'part') kinds.add(e.part); if (e.type === 'roof' && e.kind === 'reed') kinds.add('roof:reed'); }
  const mtl = [...kinds].map((k) => { const c = new THREE.Color(kindColour(k)); return `newmtl ${k.replace(':', '_')}\nKd ${c.r.toFixed(3)} ${c.g.toFixed(3)} ${c.b.toFixed(3)}\nd 1`; }).join('\n');
  return { obj: lines.join('\n') + '\n', mtl: mtl + '\n' };
}

/** Walls that follow a picked line of points (the middle of the wall top). The line is cut into as FEW pieces as the points allow: a run of points that lies
 *  on a straight line within `tol` metres becomes one straight wall, a run that lies on a circle within `tol` becomes ONE curved wall (shape 'arc'), and where
 *  neither fits the line is cut at the point that is furthest off and each part is fitted again. Each piece gets the mean height of its points; ground(a, b, width)
 *  gives the ground beside it (or null). Straight pieces are lengthened by half a thickness where they meet a neighbour so the corners close. */
function fitPathPieces(pts, width, tol) {
  const P = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 0.02), W = Math.max(0.05, width), T = Math.max(0.01, tol ?? Math.max(0.08, W * 0.35));
  if (P.length < 2) return null;
  const chordDev = (i, j) => {                                             // furthest point from the chord i-j: [distance, index]
    const a = P[i], b = P[j], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1; let d = 0, k = i;
    for (let m = i + 1; m < j; m++) { const e = Math.abs((P[m][0] - a[0]) * dy - (P[m][1] - a[1]) * dx) / L; if (e > d) { d = e; k = m; } }
    return [d, k];
  };
  const circle = (i, j) => {                                               // least-squares circle (Kasa) through points i..j, with its worst radial error
    const Q = P.slice(i, j + 1); if (Q.length < 4) return null;                    // three points always lie on SOME circle: an arc needs at least four to be believed (a jagged wall is straight pieces)
    let mx = 0, my = 0; for (const p of Q) { mx += p[0]; my += p[1]; } mx /= Q.length; my /= Q.length;
    let Suu = 0, Svv = 0, Suv = 0, Suuu = 0, Svvv = 0, Suvv = 0, Svuu = 0;
    for (const p of Q) { const u = p[0] - mx, v = p[1] - my; Suu += u * u; Svv += v * v; Suv += u * v; Suuu += u ** 3; Svvv += v ** 3; Suvv += u * v * v; Svuu += v * u * u; }
    const det = Suu * Svv - Suv * Suv; if (Math.abs(det) < 1e-9) return null;
    const b1 = 0.5 * (Suuu + Suvv), b2 = 0.5 * (Svvv + Svuu), uc = (b1 * Svv - b2 * Suv) / det, vc = (b2 * Suu - b1 * Suv) / det, cx = mx + uc, cy = my + vc;
    const d = Q.map(p => Math.hypot(p[0] - cx, p[1] - cy)), r = d.reduce((s, x) => s + x, 0) / d.length; if (!(r > W * 0.6 && r < 500)) return null;
    // unwrap the angles along the picked order: they must keep turning the same way (no zig-zag) and the sweep stays below a full circle
    const ang = []; let prev = Math.atan2(Q[0][1] - cy, Q[0][0] - cx), acc = prev; ang.push(acc);
    for (let m = 1; m < Q.length; m++) { const t = Math.atan2(Q[m][1] - cy, Q[m][0] - cx); let dd = t - prev; while (dd > Math.PI) dd -= 2 * Math.PI; while (dd < -Math.PI) dd += 2 * Math.PI; acc += dd; ang.push(acc); prev = t; }
    const dir = Math.sign(ang[ang.length - 1] - ang[0]) || 1;
    if (ang.some((t, m) => m && (t - ang[m - 1]) * dir <= 0)) return null;
    const sweep = Math.abs(ang[ang.length - 1] - ang[0]); if (sweep < 0.2 || sweep > 2 * Math.PI - 0.3) return null;
    return { cx, cy, r, dev: Math.max(...d.map(x => Math.abs(x - r))), a0: dir > 0 ? ang[0] : ang[ang.length - 1], a1: dir > 0 ? ang[ang.length - 1] : ang[0], sweep, as: ang[0], sw: ang[ang.length - 1] - ang[0] };
  };
  const pieces = [];                                                       // { i, j, arc? }
  const cut = (i, j) => {
    if (j - i < 1) return;
    const [dl, k] = chordDev(i, j);
    if (dl <= T) { pieces.push({ i, j }); return; }
    const arc = j - i >= 2 ? circle(i, j) : null;
    if (arc && arc.dev <= T) { pieces.push({ i, j, arc }); return; }
    if (j - i <= 1) { pieces.push({ i, j }); return; }
    // first look for a point where BOTH sides fit as they are (an arc that runs on into a straight length is cut where the arc ends, not part-way along either)
    const dev = (x, y) => { const c = chordDev(x, y)[0]; if (c <= T) return c; if (y - x < 2) return Infinity; const ci = circle(x, y); return ci && ci.dev <= T ? ci.dev : Infinity; };
    let bm = -1, bd = Infinity;
    for (let m = i + 1; m <= j - 1; m++) { const d = Math.max(dev(i, m), dev(m, j)); if (d < bd - 1e-9) { bd = d; bm = m; } }
    if (bm >= 0 && bd < Infinity) { cut(i, bm); cut(bm, j); return; }
    // otherwise cut where the line is furthest off; keep the cut inside so each part has at least two points
    const m = Math.min(j - 1, Math.max(i + 1, k)); cut(i, m); cut(m, j);
  };
  cut(0, P.length - 1);
  return { P, W, pieces };
}
export function wallsAlongPath(pts, width, ground, tol) {
  const fit = fitPathPieces(pts, width, tol); if (!fit) return null;
  const { P, W, pieces } = fit, out = [];
  pieces.forEach((pc, n) => {
    const seg = P.slice(pc.i, pc.j + 1), top = seg.reduce((s, p) => s + p[2], 0) / seg.length, a = P[pc.i], b = P[pc.j];
    const g = ground ? ground(a, b, W) : null, base = g == null ? top - 0.3 : Math.min(g, top - 0.1), total = Math.max(top - base, 0.1) + 1;
    if (pc.arc) {
      const A = pc.arc;
      out.push(newWall({ shape: 'arc', cx: A.cx, cy: A.cy, r: A.r, a0: A.a0, a1: A.a1, width: W, length: A.r * (A.a1 - A.a0), ang: A.a0, zBase: base, zPres: top }, { name: `Curved wall ${out.length + 1} (along points)`, total }));
    } else {
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), ang = Math.atan2(dy, dx), c = Math.cos(ang), s = Math.sin(ang);
      const e0 = n > 0 ? W / 2 : 0, e1 = n + 1 < pieces.length ? W / 2 : 0, len = L + e0 + e1, off = (e1 - e0) / 2;
      out.push(newWall({ cx: (a[0] + b[0]) / 2 + off * c, cy: (a[1] + b[1]) / 2 + off * s, ang, length: Math.max(len, 0.1), width: W, zBase: base, zPres: top }, { name: `Wall ${out.length + 1} (along points)`, total }));
    }
  });
  return out.length ? out : null;
}

/** Median and Theil–Sen slope of z along u (few points: all pairs far enough apart). Used for a wall on sloping ground; flat unless the slope clearly explains the heights. */
export function trendOf(us, zs) {
  const n = us.length, med = (a) => pct(a, 0.5), flat = { slope: 0, mid: med(zs) };
  if (n < 4) return flat;
  const span = Math.max(...us) - Math.min(...us); if (!(span > 1.5)) return flat;
  const sl = []; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (Math.abs(us[j] - us[i]) > 0.15 * span) sl.push((zs[j] - zs[i]) / (us[j] - us[i]));
  if (!sl.length) return flat;
  const k = Math.max(-0.6, Math.min(0.6, med(sl))), res = zs.map((z, i) => z - k * us[i]);
  const sd = (a) => { const m = a.reduce((t, x) => t + x, 0) / a.length; return Math.sqrt(a.reduce((t, x) => t + (x - m) ** 2, 0) / a.length); };
  return Math.abs(k) >= 0.01 && sd(res) < 0.7 * sd(zs) ? { slope: k, mid: med(res) } : flat;
}

/** ONE wall through the picked points (the middle of the wall top): its straight and curved pieces are joined end to end, so a curve that runs on into a straight
 *  length is a single wall (a "candy cane"), not an arch and a separate line. The pieces are found as in wallsAlongPath; one piece gives the plain straight or curved
 *  wall as before. The picked points are kept in `pts`, so the wall can be continued (more points at its end). The top follows the points (a slope along the wall
 *  is taken out, as for a wall from a segment) and the base is the ground beside the wall, read every 2 m. ground(a, b, width) gives the ground (or null). */
export function wallAlongPath(pts, width, ground, tol) {
  const fit = fitPathPieces(pts, width, tol); if (!fit) return null;
  const { P, W, pieces } = fit, keep = P.map(q => [q[0], q[1], q[2]]);
  if (pieces.length === 1) { const w = wallsAlongPath(pts, width, ground, tol)?.[0]; if (w) w.pts = keep; return w || null; }
  const legs = pieces.map(pc => pc.arc ? { t: 'a', cx: pc.arc.cx, cy: pc.arc.cy, r: pc.arc.r, as: pc.arc.as, sw: pc.arc.sw } : { t: 'l', x0: P[pc.i][0], y0: P[pc.i][1], x1: P[pc.j][0], y1: P[pc.j][1] });
  const endOf = (l) => l.t === 'a' ? [l.cx + l.r * Math.cos(l.as + l.sw), l.cy + l.r * Math.sin(l.as + l.sw)] : [l.x1, l.y1], startOf = (l) => l.t === 'a' ? [l.cx + l.r * Math.cos(l.as), l.cy + l.r * Math.sin(l.as)] : [l.x0, l.y0];
  for (let k = 0; k + 1 < legs.length; k++) {                              // join: a straight piece next to an arc starts / ends exactly where the arc does
    const a = legs[k], b = legs[k + 1];
    if (a.t === 'l' && b.t === 'a') { [a.x1, a.y1] = startOf(b); } else if (a.t === 'l' && b.t === 'l') { b.x0 = a.x1; b.y0 = a.y1; } else if (a.t === 'a' && b.t === 'l') { [b.x0, b.y0] = endOf(a); }
  }
  const tmp = { legs }, L = legsOf(tmp).total, st = pathAt(tmp, 0);
  if (!(L > 0.1)) return null;
  // heights: the top from the picked points (u of a point = its share of the chord length along the pick order), the base from the ground beside the wall
  let acc = 0; const cu = P.map((q, i) => (i ? (acc += Math.hypot(q[0] - P[i - 1][0], q[1] - P[i - 1][1])) : 0)), tot = acc || 1;
  const us = cu.map(c => c / tot * L - L / 2), tr = trendOf(us, P.map(q => q[2])), top = tr.mid;
  let base = top - 0.3;
  if (ground) {
    const gs = [], n = Math.min(30, Math.max(1, Math.ceil(L / 2)));
    for (let k = 0; k < n; k++) { const c = L * (k + 0.5) / n, a = pathAt(tmp, Math.max(0, c - 1)), b = pathAt(tmp, Math.min(L, c + 1)), g = ground([a.x, a.y], [b.x, b.y], W); if (g != null) gs.push(g - tr.slope * (c - L / 2)); }
    if (gs.length) base = Math.min(pct(gs, 0.5), top - 0.1);
  }
  const w = newWall({ shape: 'path', legs, length: L, width: W, cx: st.x, cy: st.y, ang: Math.atan2(st.dy, st.dx), zBase: base, zPres: top, ...(tr.slope ? { slope: tr.slope } : {}), pts: keep },
    { name: 'Curved wall (along points)', total: Math.max(top - base, 0.1) + 1 });
  return w;
}

// ---- slab stairs ------------------------------------------------------------------------------------------------
// A stair of stone slabs between two walls (the usual Dhaskalio stair: slabs built in or resting between two walls, often with only one or two left).
// The walls are the GUIDE: the stair follows the line half way between them wherever they go (straight, curved, or a curve running on into a straight length),
// every slab running from the inner face of one wall to the inner face of the other. What the element keeps is only what was decided or measured:
//   hostA, hostB   the two walls (they should run side by side)          dir     +1: the stair climbs the way wall A runs, -1: the other way
//   zFoot          the ground at the foot (the first slab is one rise above it)   zTop   level it climbs to (the street / the wall tops); the highest slab is one rise below it
//   tread, rise    the step (steepness = rise / tread)                   from, to   how far along the guide, from the foot, the stair goes (missing = the whole way)
//   landings       [{ step: n, length: m }]: restored step number n (counted from the foot) is a landing m long instead of one tread; the steps above start after it
//   fill           true: the space under every slab is filled down to the ground at the foot (a solid stair, not slabs spanning between the walls)
//   pres           the preserved slabs: site points [x, y, z], the top of each; the steps are laid out from them, and a restored slab is never put where a real one is
// Everything else (the slabs) is worked out from these every time, so the stair follows its walls when they are moved, turned or reshaped.
export const STAIR_DEFAULTS = { tread: 0.30, rise: 0.18, thick: 0.12 };
const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
/** Point and direction on the centre line of any wall (straight, arc or path), at distance u from its start. */
function axisAt(w, u) {
  if (isPath(w)) return pathAt(w, u);
  if (isArc(w)) { const t = w.a0 + u / w.r; return { x: w.cx + w.r * Math.cos(t), y: w.cy + w.r * Math.sin(t), dx: -Math.sin(t), dy: Math.cos(t) }; }
  const c = Math.cos(w.ang), s = Math.sin(w.ang), k = u - w.length / 2; return { x: w.cx + c * k, y: w.cy + s * k, dx: c, dy: s };
}
const groundAt = (w, u) => w.zBase + zShift(w, u), topAt = (w, u) => w.zTop + zShift(w, u);
const guideCache = new Map();
/** The guide between two walls: the stretch where they face each other, as samples along the line half way between them:
 *  { S (length), n, s[], mid[], fa[], fb[] (the two inner faces), c[] (across, from A to B), uA[], uB[] }, or null when they do not run side by side. */
export function stairGuide(A, B) {
  if (!A || !B || A === B) return null;
  const key = JSON.stringify([A.shape, A.cx, A.cy, A.ang, A.length, A.width, A.r, A.a0, A.legs, A.slope, B.shape, B.cx, B.cy, B.ang, B.length, B.width, B.r, B.a0, B.legs, B.slope]), ck = A.id + '|' + B.id;
  const hit = guideCache.get(ck); if (hit && hit.key === key) return hit.g;
  const nA = Math.max(2, Math.min(800, Math.ceil(A.length / 0.05))), nB = Math.max(2, Math.min(800, Math.ceil(B.length / 0.05))), hwA = A.width / 2, hwB = B.width / 2;
  const bs = []; for (let k = 0; k <= nB; k++) { const u = B.length * k / nB, p = axisAt(B, u); bs.push([p.x, p.y, u]); }
  const near = (x, y, from, to) => { let bi = -1, bd = Infinity; for (let k = from; k <= to; k++) { const d = (bs[k][0] - x) ** 2 + (bs[k][1] - y) ** 2; if (d < bd) { bd = d; bi = k; } } return bi; };
  const smp = []; let prev = -1;
  for (let k = 0; k <= nA; k++) {
    const uA = A.length * k / nA, a = axisAt(A, uA);
    let jb = prev < 0 ? near(a.x, a.y, 0, nB) : near(a.x, a.y, Math.max(0, prev - 60), Math.min(nB, prev + 60)); if (jb === Math.max(0, prev - 60) || jb === Math.min(nB, prev + 60)) jb = near(a.x, a.y, 0, nB);
    prev = jb; const b = bs[jb], dx = b[0] - a.x, dy = b[1] - a.y, d = Math.hypot(dx, dy);
    const ok = jb > 0 && jb < nB && d - hwA - hwB > 0.05 && d < 8 && Math.abs((dx * a.dx + dy * a.dy) / (d || 1)) < 0.6;       // facing each other, not at the end of B, clear space between
    smp.push({ ok, uA, uB: b[2], a, b, cx: dx / (d || 1), cy: dy / (d || 1) });
  }
  let best = [0, -1], run = -1; for (let k = 0; k <= smp.length; k++) { if (k < smp.length && smp[k].ok) { if (run < 0) run = k; } else if (run >= 0) { if (k - 1 - run > best[1] - best[0]) best = [run, k - 1]; run = -1; } }
  let g = null;
  if (best[1] - best[0] >= 2) {
    const q = smp.slice(best[0], best[1] + 1), s = [0], mid = q.map(m => [(m.a.x + m.b[0]) / 2, (m.a.y + m.b[1]) / 2]);
    for (let k = 1; k < q.length; k++) s.push(s[k - 1] + Math.hypot(mid[k][0] - mid[k - 1][0], mid[k][1] - mid[k - 1][1]));
    g = { S: s.at(-1), n: q.length, s, mid, c: q.map(m => [m.cx, m.cy]), uA: q.map(m => m.uA), uB: q.map(m => m.uB),
      fa: q.map(m => [m.a.x + m.cx * hwA, m.a.y + m.cy * hwA]), fb: q.map(m => [m.b[0] - m.cx * hwB, m.b[1] - m.cy * hwB]) };
    if (g.S < 0.2) g = null;
  }
  guideCache.set(ck, { key, g }); return g;
}
/** Index and fraction of distance s along a guide. */
function gAt(g, s) {
  s = clampN(s, 0, g.S); let lo = 0, hi = g.n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (g.s[m] <= s) lo = m; else hi = m; }
  const d = g.s[hi] - g.s[lo]; return [lo, hi, d > 1e-9 ? (s - g.s[lo]) / d : 0];
}
const lerp2 = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
/** distance along the guide of the site point nearest to (x, y) */
function gNearS(g, x, y) { let bi = 0, bd = Infinity; for (let k = 0; k < g.n; k++) { const d = (g.mid[k][0] - x) ** 2 + (g.mid[k][1] - y) ** 2; if (d < bd) { bd = d; bi = k; } } return g.s[bi]; }
/** Which way the stair climbs: +1 the way wall A runs, -1 the other way. Stairs made before there was a choice carry an angle in plan instead. */
function stairDir(e, g) {
  if (e.dir === 1 || e.dir === -1) return e.dir;
  if (Number.isFinite(e.ang)) { const [i, j] = gAt(g, g.S / 2), dx = g.mid[j][0] - g.mid[i][0], dy = g.mid[j][1] - g.mid[i][1]; return dx * Math.cos(e.ang) + dy * Math.sin(e.ang) >= 0 ? 1 : -1; }
  return 1;
}
/** The preserved slabs along the climb: t = distance (m) up the guide from the one nearest the top, which is the anchor of the step grid (t = 0 there). */
export function stairPres(e, g) {
  if (!g || !e.pres?.length) return null;
  const dir = stairDir(e, g), P = e.pres.map(p => { const s = gNearS(g, p[0], p[1]); return { s, tt: dir > 0 ? s : g.S - s, z: p[2] }; }), top = P.reduce((a, q) => q.tt > a.tt ? q : a);
  return { sA: top.s, tA: top.tt, zA: top.z, list: P.map(q => ({ s: q.tt - top.tt, z: q.z })).sort((a, b) => a.s - b.s) };
}
/** Tread and rise from the preserved slabs (two or more: the slope between the outermost; one: typical values), the rise then made to reach `zTop` in whole steps. */
export function stairFit(list, zTop) {
  const a = list.at(-1), lo = list[0]; let tread = STAIR_DEFAULTS.tread, rise = STAIR_DEFAULTS.rise;
  if (list.length >= 2) { const ds = a.s - lo.s, dz = a.z - lo.z; if (ds > 0.1 && dz > 0.02) { const k = Math.max(1, Math.round(ds / STAIR_DEFAULTS.tread)); tread = ds / k; rise = dz / ds * tread; } }
  tread = clampN(tread, 0.15, 0.6); rise = clampN(rise, 0.08, 0.35);
  const dz = zTop - a.z; if (Number.isFinite(zTop) && dz > 0.05) rise = dz / Math.max(1, Math.round(dz / rise));
  return { tread, rise };
}
/** The steps for a stair with nothing preserved: from the ground at the foot to the level it climbs to, in as many whole treads as the guide is long. */
function stairPlain(g, dir, A, B, tread = STAIR_DEFAULTS.tread) {
  const foot = dir > 0 ? 0 : g.n - 1, top = dir > 0 ? g.n - 1 : 0;
  const zFoot = Math.min(groundAt(A, g.uA[foot]), groundAt(B, g.uB[foot])), zTop = Math.min(topAt(A, g.uA[top]), topAt(B, g.uB[top]));
  const n = Math.max(1, Math.floor(g.S / tread + 1e-6));
  return { zFoot, zTop, tread, rise: clampN((zTop - zFoot) / n, 0.10, 0.25) };
}
/** Work the steps out again: from the preserved slabs and the level the stair climbs to, or (nothing preserved) to fill the guide up to the wall tops. */
export function refitStair(e, recipe, keepLevels = false) {
  const els = recipe?.elements || [], A = els.find(x => x.id === e.hostA && x.type === 'wall'), B = els.find(x => x.id === e.hostB && x.type === 'wall'), g = stairGuide(A, B); if (!g) return e;
  const pr = stairPres(e, g);
  if (pr) Object.assign(e, stairFit(pr.list, e.zTop));
  else if (keepLevels && Number.isFinite(e.zFoot) && Number.isFinite(e.zTop)) e.rise = clampN((e.zTop - e.zFoot) / Math.max(1, Math.floor(g.S / (e.tread || STAIR_DEFAULTS.tread) + 1e-6)), 0.08, 0.35);   // the levels were set by hand: only the rise follows
  else Object.assign(e, stairPlain(g, stairDir(e, g), A, B, e.tread));
  return e;
}
/** Climb the other way. */
export function flipStair(e, recipe) { const g = stairGuide(...['hostA', 'hostB'].map(k => (recipe?.elements || []).find(x => x.id === e[k]))); e.dir = g ? -stairDir(e, g) : -(e.dir || 1); delete e.ang; delete e.from; delete e.to; return refitStair(e, recipe); }
export function newStair(o) {
  return { type: 'stair', id: o.id || `s${Date.now().toString(36)}${Math.floor(Math.random() * 1e3)}`, name: o.name || 'Staircase', hostA: o.hostA, hostB: o.hostB, dir: o.dir ?? 1,
    zFoot: o.zFoot, zTop: o.zTop, tread: o.tread ?? STAIR_DEFAULTS.tread, rise: o.rise ?? STAIR_DEFAULTS.rise, thick: o.thick ?? STAIR_DEFAULTS.thick, embed: o.embed ?? 0,
    ...(o.from != null ? { from: o.from } : {}), ...(o.to != null ? { to: o.to } : {}), pres: (o.pres || []).map(p => [p[0], p[1], p[2]]), evidence: '' };
}
/** A staircase between two walls that run side by side: it follows them, climbing towards the higher ground (or the way wall A runs), from the ground at its foot
 *  to the wall tops, filling the way the walls face each other. Returns { stair } or { error }. */
export function stairBetween(A, B) {
  if (!A || !B || A.id === B.id || A.type !== 'wall' || B.type !== 'wall') return { error: 'Choose two different walls' };
  const g = stairGuide(A, B); if (!g) return { error: 'The two walls do not run side by side (there is no stretch where they face each other with a gap between)' };
  const gs = Math.min(groundAt(A, g.uA[0]), groundAt(B, g.uB[0])), ge = Math.min(groundAt(A, g.uA[g.n - 1]), groundAt(B, g.uB[g.n - 1])), dir = ge < gs - 0.05 ? -1 : 1;
  return { stair: newStair({ hostA: A.id, hostB: B.id, dir, ...stairPlain(g, dir, A, B) }) };
}
/** All the slabs of a stair, lowest first: { s (along the guide), t (up the guide), z (top), preserved, corners (8, site coordinates: bottom four then top four), vol (m³) }. */
export function stairSlabs(e, recipe) {
  const els = recipe?.elements || [], A = els.find(x => x.id === e.hostA && x.type === 'wall'), B = els.find(x => x.id === e.hostB && x.type === 'wall'), g = stairGuide(A, B);
  if (!g) return [];
  const dir = stairDir(e, g), pr = stairPres(e, g);
  const tread = Math.max(0.05, e.tread || STAIR_DEFAULTS.tread), rise = Math.max(0.03, e.rise || STAIR_DEFAULTS.rise), thick = Math.max(0.02, e.thick ?? STAIR_DEFAULTS.thick), emb = Math.max(0, e.embed || 0);
  const tOf = (s) => dir > 0 ? s : g.S - s, sOf = (t) => dir > 0 ? t : g.S - t;
  // the steps are laid out from one anchor slab: the highest preserved one, or (none preserved) the first step above the ground at the foot
  let aT, aZ; const plain = stairPlain(g, dir, A, B);
  if (pr) { aT = tOf(pr.sA); aZ = pr.zA; } else { aT = tread / 2; aZ = (Number.isFinite(e.zFoot) ? e.zFoot : plain.zFoot) + rise; }
  const lowT = pr ? tOf(pr.sA) + pr.list[0].s : 0;                                // t of the lowest preserved slab (pr.list[0].s <= 0)
  const t0 = Number.isFinite(e.from) ? Math.max(0, e.from) : (pr ? Math.max(0, lowT - tread / 2) : 0), t1 = Number.isFinite(e.to) ? Math.min(g.S, e.to) : g.S;
  const items = (pr ? pr.list.map(q => ({ t: aT + q.s, z: q.z, preserved: true })) : []);
  const zFill = Number.isFinite(e.zFoot) ? e.zFoot : plain.zFoot;                    // where the fill under the slabs starts
  const kLo = Math.ceil((t0 + tread / 2 - aT) / tread - 1e-6), kHi = Math.floor((t1 - tread / 2 - aT) / tread + 1e-6), zMax = Number.isFinite(e.zTop) ? e.zTop - 0.5 * rise : Infinity;
  const lands = new Map((e.landings || []).filter(l => l && l.step >= 1 && l.length > tread).map(l => [Math.round(l.step), +l.length]));
  if (!lands.size) {
    for (let k = kLo; k <= kHi; k++) {
      const t = aT + k * tread, z = aZ + k * rise; if (z > zMax) break;
      if (items.some(q => q.preserved && Math.abs(q.t - t) < tread / 2 - 1e-9)) continue;     // a real slab is here: no restored one
      items.push({ t, z, preserved: false });
    }
  } else {
    // with landings the steps are placed one after another from the foot: step n is `len` long (a landing) or one tread
    let edge = aT + kLo * tread - tread / 2;                                         // the low edge of the first step
    for (let n = 1, k = kLo; n < 5000; n++, k++) {
      const len = lands.get(n) || tread, t = edge + len / 2, z = aZ + k * rise;
      if (edge + len > t1 + 1e-6 || z > zMax) break;
      edge += len;
      if (items.some(q => q.preserved && Math.abs(q.t - t) < len / 2 - 1e-9)) continue;
      items.push({ t, z, preserved: false, len, landing: lands.has(n) });
    }
  }
  items.sort((p, q) => p.t - q.t);
  const face = (s) => { const [i, j, f] = gAt(g, s), c = lerp2(g.c[i], g.c[j], f), l = Math.hypot(c[0], c[1]) || 1, a = lerp2(g.fa[i], g.fa[j], f), b = lerp2(g.fb[i], g.fb[j], f);
    return [[a[0] - c[0] / l * emb, a[1] - c[1] / l * emb], [b[0] + c[0] / l * emb, b[1] + c[1] / l * emb]]; };
  const out = [];
  for (const it of items) {
    const half = (it.len || tread) / 2, sc = sOf(it.t), p0 = face(sc - half), p1 = face(sc + half), zb = it.z - thick;
    const bot = [[...p0[0], zb], [...p1[0], zb], [...p1[1], zb], [...p0[1], zb]];
    const area = Math.abs(bot.reduce((a, q, k) => { const r = bot[(k + 1) % 4]; return a + q[0] * r[1] - r[0] * q[1]; }, 0)) / 2;
    out.push({ s: sc, t: it.t, z: it.z, preserved: it.preserved, ...(it.landing ? { landing: true, len: it.len } : {}), corners: [...bot, ...bot.map(q => [q[0], q[1], q[2] + thick])], vol: area * thick });
    if (e.fill && zb - zFill > 0.005) {                                                // the solid under the slab, down to the ground at the foot
      const fb = bot.map(q => [q[0], q[1], zFill]);
      out.push({ s: sc, t: it.t, z: zb, preserved: false, fill: true, corners: [...fb, ...bot], vol: area * (zb - zFill) });
    }
  }
  return out;
}
/** Volume (m³) of the slabs, preserved and restored. */
export function stairVolumes(e, recipe) {
  const v = { preserved: 0, reconstructed: 0, slabs: 0, kept: 0, fill: 0, landings: 0 };
  for (const sl of stairSlabs(e, recipe)) {
    if (sl.fill) { v.fill += sl.vol; v.reconstructed += sl.vol; continue; }          // fill is restored stone, but not a slab
    v[sl.preserved ? 'preserved' : 'reconstructed'] += sl.vol; v.slabs++; if (sl.preserved) v.kept++; if (sl.landing) v.landings++;
  }
  return v;
}
/** Make the stair climb towards a site point (the street): the way it runs from the middle of the guide to that point. */
export function stairTowards(e, recipe, x, y) {
  const els = recipe?.elements || [], A = els.find(q => q.id === e.hostA && q.type === 'wall'), B = els.find(q => q.id === e.hostB && q.type === 'wall'), g = stairGuide(A, B); if (!g) return e;
  const s = gNearS(g, x, y); if (Math.abs(s - g.S / 2) < 0.05) return e;
  const d = s > g.S / 2 ? 1 : -1; if (d !== stairDir(e, g)) { e.dir = d; delete e.ang; delete e.from; delete e.to; if (!e.pres?.length) e.zFoot = stairPlain(g, d, A, B, e.tread).zFoot; }
  return e;
}
/** How far the stair can go along its guide (m), for the panel. */
export function stairReach(e, recipe) {
  const els = recipe?.elements || [], g = stairGuide(els.find(x => x.id === e.hostA && x.type === 'wall'), els.find(x => x.id === e.hostB && x.type === 'wall')); return g ? g.S : 0;
}
function slabGeometry(c) {   // eight corners (bottom four, top four) as a flat-shaded box
  const pos = []; for (const q of [[0, 1, 2, 3], [7, 6, 5, 4], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]]) for (const i of [0, 1, 2, 0, 2, 3]) pos.push(...c[q[i]]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g;
}
function stairMeshes(e, recipe, opacity) {
  return stairSlabs(e, recipe).map(sl => {
    const o = sl.corners[0], kind = `${sl.preserved ? 'preserved' : 'reconstructed'}:stone`;
    const m = new THREE.Mesh(slabGeometry(sl.corners.map(p => [p[0] - o[0], p[1] - o[1], p[2] - o[2]])), material(kind, opacity, e.tex)); m.position.set(o[0], o[1], o[2]);   // built round its own corner: small numbers in float32
    m.userData = { elementId: e.id, kind, slab: sl.fill ? 'fill' : sl.preserved ? 'preserved' : 'restored' }; return m;
  });
}
