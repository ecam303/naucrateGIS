// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Volumes between two photogrammetric surfaces (Analysis → Calculate volume).
//
// Method (a "height field" volume, the standard way to get deposit volumes from two surface models
// of an excavation, e.g. QGIS / ArcGIS "cut and fill"): the footprint is divided into a grid of
// square cells; at every grid corner the height of the TOP surface (the context's opening model)
// and of the BOTTOM surface (its closing model, i.e. the top of the context below) is read; a
// cell's thickness is the mean of its four corner differences, and the volume is the sum of
// thickness × cell area. The same grid builds a closed solid (top, bottom and side walls), so what
// is drawn is exactly what was measured.
//
// Limits (stated in the pane): a surface seen from above has ONE height per X/Y, so overhangs
// and undercuts are not represented; where the two surfaces cross (bottom above top) that part
// counts as zero and is reported. A footprint edge that is not on a cell boundary is accurate to
// about half a cell.

import { makeMask, inMask } from './scatter.js';

/** Is (x, y) inside a polygon given as rings (outer ring + holes), even-odd rule? */
export function inPolygon(x, y, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

export function ringArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return Math.abs(a) / 2;
}
/** Area of a polygon with holes (outer ring minus the others). */
export function polygonArea(rings) {
  return rings.reduce((s, r, i) => s + (i === 0 ? ringArea(r) : -ringArea(r)), 0);
}

/**
 * Volume and closed solid of a footprint between two surfaces.
 * @param polys   [{ rings }] footprint polygons (local X/Y), or null = wherever both surfaces exist
 * @param bounds  {minX, minY, maxX, maxY} area to scan (the footprint's box)
 * @param topAt, botAt  (x, y) -> height or null (no surface there)
 * @param opts    { cell: metres (default 0.05), maxCells: cap (default 300000) }
 * @returns { volume (m3), area (m2), meanThickness (m), cells, noData (share of footprint cells
 *            without both surfaces), crossing (share of cells where bottom is above top),
 *            positions: Float32Array of triangles (closed solid), cell: cell size used }
 */
/** Walls: a function (x, y) -> true inside any of the structure polygons `polys` ([{ rings }], local X/Y) that touch `bounds`.
 *  The polygons are put on a grid of the same cell size first, so the test costs the same however many there are. */
export function cutter(polys, bounds, cell) {
  const near = (polys || []).filter(p => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of p.rings[0] || []) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return x1 >= bounds.minX && x0 <= bounds.maxX && y1 >= bounds.minY && y0 <= bounds.maxY;
  });
  if (!near.length) return null;
  const m = makeMask(near.map(p => p.rings), Math.max(0.01, Math.min(cell, 0.05)));
  return m ? (x, y) => inMask(m, x, y) : null;
}

export function heightFieldVolume(polys, bounds, topAt, botAt, opts = {}) {
  let cell = opts.cell || 0.05;
  const w = bounds.maxX - bounds.minX, h = bounds.maxY - bounds.minY;
  const maxCells = opts.maxCells || 300000;
  if (w * h / (cell * cell) > maxCells) cell = Math.sqrt(w * h / maxCells);       // big footprint: coarser grid
  const nx = Math.max(1, Math.ceil(w / cell)), ny = Math.max(1, Math.ceil(h / cell));
  const x0 = bounds.minX, y0 = bounds.minY;
  const W = nx + 1;
  const top = new Float64Array(W * (ny + 1)).fill(NaN), bot = new Float64Array(W * (ny + 1)).fill(NaN);
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + i * cell, y = y0 + j * cell;
    const t = topAt(x, y), b = botAt(x, y);
    if (t != null) top[j * W + i] = t;
    if (b != null) bot[j * W + i] = b;
  }
  const inside = (cx, cy) => !polys || polys.some(p => inPolygon(cx, cy, p.rings));
  const isCut = opts.cut ? cutter(opts.cut, bounds, cell) : null;          // walls (structure polygons) to cut out
  const state = new Uint8Array(nx * ny);        // 0 outside, 1 valid, 2 inside but without both surfaces, 3 wall (cut out)
  let footprint = 0, valid = 0, crossing = 0, vol = 0, wallCells = 0, wallVol = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const cx = x0 + (i + 0.5) * cell, cy = y0 + (j + 0.5) * cell;
    const k = [j * W + i, j * W + i + 1, (j + 1) * W + i, (j + 1) * W + i + 1];
    const ok = k.every(q => !Number.isNaN(top[q]) && !Number.isNaN(bot[q]));
    if (polys && !inside(cx, cy)) continue;
    if (isCut && ok && isCut(cx, cy)) {          // a wall: not deposit. Counted on its own, drawn hatched
      wallVol += Math.max(0, k.reduce((s, q) => s + (top[q] - bot[q]), 0) / 4) * cell * cell; wallCells++; state[j * nx + i] = 3; continue;
    }
    if (polys) { footprint++; if (!ok) { state[j * nx + i] = 2; continue; } }
    else if (!ok) continue;
    else footprint++;
    const th = k.reduce((s, q) => s + (top[q] - bot[q]), 0) / 4;
    if (th < 0) crossing++;
    vol += Math.max(0, th) * cell * cell;
    state[j * nx + i] = 1; valid++;
  }
  const area = valid * cell * cell;
  const out = { volume: vol, area, meanThickness: area ? vol / area : 0, cells: valid, cell,
           noData: footprint ? (footprint - valid) / footprint : 0, crossing: valid ? crossing / valid : 0,
           positions: solidFromGrids(top, bot, state, nx, ny, x0, y0, cell) };
  if (isCut) {
    out.wallVolume = wallVol; out.wallArea = wallCells * cell * cell;
    if (wallCells) out.wallPositions = solidFromGrids(top, bot, state.map(v => v === 3 ? 1 : 0), nx, ny, x0, y0, cell);
  }
  return out;
}

/** The closed solid of a grid: top surface, bottom surface, and a wall wherever a valid cell
 *  (state 1) has no valid neighbour. top / bot: node heights ((nx+1) x (ny+1)). */
export function solidFromGrids(top, bot, state, nx, ny, x0, y0, cell) {
  const W = nx + 1;
  const pos = [];
  const P = (arr, i, j) => [x0 + i * cell, y0 + j * cell, arr[j * W + i]];
  const tri = (a, b, c) => pos.push(...a, ...b, ...c);
  const isValid = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && state[j * nx + i] === 1;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (state[j * nx + i] !== 1) continue;
    // the bottom is never drawn above the top (crossing cells collapse onto the top)
    const T = [P(top, i, j), P(top, i + 1, j), P(top, i + 1, j + 1), P(top, i, j + 1)];
    const B = [P(bot, i, j), P(bot, i + 1, j), P(bot, i + 1, j + 1), P(bot, i, j + 1)].map((p, n) => [p[0], p[1], Math.min(p[2], T[n][2])]);
    tri(T[0], T[1], T[2]); tri(T[0], T[2], T[3]);
    tri(B[0], B[2], B[1]); tri(B[0], B[3], B[2]);
    if (!isValid(i, j - 1)) { tri(B[0], B[1], T[1]); tri(B[0], T[1], T[0]); }          // south wall
    if (!isValid(i + 1, j)) { tri(B[1], B[2], T[2]); tri(B[1], T[2], T[1]); }          // east wall
    if (!isValid(i, j + 1)) { tri(B[2], B[3], T[3]); tri(B[2], T[3], T[2]); }          // north wall
    if (!isValid(i - 1, j)) { tri(B[3], B[0], T[0]); tri(B[3], T[0], T[3]); }          // west wall
  }
  return new Float32Array(pos);
}

/**
 * Stacked volumes ("layer cake"): every surface model of a trench is treated as one layer of a
 * stack, and the ground between two successive layers is given to ONE context, so the solids
 * cannot overlap and leave no gaps.
 *
 * surfaces: [{ id, ctx (the context this surface OPENS, or null for a base surface such as an
 *              end-of-season model), closedBy: [surface ids recorded as closing that context],
 *              at(x, y) -> height | null }]
 * bounds:   area to scan; opts: { cell, tol (m), polys: Map(ctx -> [{ rings }]) local X/Y,
 *           maxNodes }
 *
 * Per grid cell:
 *  1. Each surface's height is the mean of its four corner nodes (no height where a corner
 *     has none). The surfaces present are sorted from the highest down.
 *  2. Surfaces closer together than `tol` are the SAME ground seen in two models (a surface
 *     photographed twice, or model noise): they form one level. Without this, two contexts
 *     opened side by side before either was dug would swap ownership cell by cell on noise.
 *  3. The ground between a level and the next level below belongs to one context of the upper
 *     level, chosen in this order: the context whose recorded closing model is in the level
 *     below (if several are, the earliest surface of the lower level decides: the model that
 *     first showed that ground); else the context whose database outline contains the cell;
 *     else the latest surface of the level (the last one exposed; a surface's mean height
 *     stands for its time, since excavation only lowers the ground). A level of base
 *     surfaces only owns nothing ("unassigned").
 *  4. Thickness = lowest surface of the upper level − highest surface of the lower level;
 *     volume = thickness x cell area.
 * The solid of a context is built from node heights averaged over the cells it owns, so it is
 * closed (section-ready), and neighbours meet along vertical walls.
 *
 * Returns { cell, nx, ny, results: Map(ctx -> { volume, area, meanThickness, cells, cell,
 *           positions, below: Map(surface id -> share of its cells) }),
 *           total (m3: highest to lowest surface, all cells), unassigned (m3), unresolved (m3:
 *           inside levels, i.e. thinner than tol) }
 */
export function stackedVolumes(surfaces, bounds, opts = {}) {
  let cell = opts.cell || 0.05;
  const tol = opts.tol ?? 0.005;
  const w = bounds.maxX - bounds.minX, h = bounds.maxY - bounds.minY;
  const maxNodes = Math.min(opts.maxNodes || 300000, Math.floor(8e6 / Math.max(1, surfaces.length)));
  if (w * h / (cell * cell) > maxNodes) cell = Math.sqrt(w * h / maxNodes);
  const nx = Math.max(1, Math.ceil(w / cell)), ny = Math.max(1, Math.ceil(h / cell)), W = nx + 1;
  const x0 = bounds.minX, y0 = bounds.minY, N = surfaces.length;
  // node heights of every surface
  const S = surfaces.map(sf => {
    const a = new Float32Array(W * (ny + 1)).fill(NaN);
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const z = sf.at(x0 + i * cell, y0 + j * cell); if (z != null && Number.isFinite(z)) a[j * W + i] = z; }
    return a;
  });
  const idOf = new Map(surfaces.map((sf, k) => [sf.id, k]));
  const closedBy = surfaces.map(sf => new Set((sf.closedBy || []).map(id => idOf.get(id)).filter(k => k !== undefined)));
  const ctxList = [...new Set(surfaces.map(sf => sf.ctx).filter(c => c != null))];
  // per context and cell: the surface on top and the surface below (-1 = not owned)
  const own = new Map(ctxList.map(c => [c, { top: new Int16Array(nx * ny).fill(-1), bot: new Int16Array(nx * ny).fill(-1), vol: 0, cells: 0, below: new Map(), wtop: null, wbot: null, wvol: 0, wcells: 0 }]));
  const isCut = opts.cut ? cutter(opts.cut, bounds, cell) : null;      // walls (structure polygons): ground that is stone, not deposit
  let total = 0, unassigned = 0, unresolved = 0;
  const zc = new Float64Array(N), order = [], lower = [];
  // a surface's mean height stands for its time: excavation only lowers the ground, so a later
  // model lies lower overall
  const gmean = S.map(a => { let t = 0, n = 0; for (const z of a) if (!Number.isNaN(z)) { t += z; n++; } return n ? t / n : -Infinity; });
  const inPoly = (c, x, y) => { const ps = opts.polys?.get(c); return !!ps && ps.some(p => inPolygon(x, y, p.rings)); };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const n0 = j * W + i, n1 = n0 + 1, n2 = n0 + W, n3 = n2 + 1;
    order.length = 0;
    for (let k = 0; k < N; k++) {
      const z = (S[k][n0] + S[k][n1] + S[k][n2] + S[k][n3]) / 4;
      if (!Number.isNaN(z)) { zc[k] = z; order.push(k); }
    }
    if (order.length < 2) continue;
    order.sort((a, b) => zc[b] - zc[a] || a - b);
    total += (zc[order[0]] - zc[order[order.length - 1]]) * cell * cell;
    // levels: runs of surfaces closer than tol
    let a = 0;
    while (a < order.length) {
      let b = a;
      while (b + 1 < order.length && zc[order[b]] - zc[order[b + 1]] < tol) b++;
      unresolved += (zc[order[a]] - zc[order[b]]) * cell * cell;
      if (b + 1 >= order.length) break;                 // the lowest level: nothing below it
      let e = b + 1;
      while (e + 1 < order.length && zc[order[e]] - zc[order[e + 1]] < tol) e++;
      const topS = order[b], botS = order[b + 1], th = zc[topS] - zc[botS];
      // owner among the contexts of the upper level
      let owner = -1;
      // (when several surfaces of the lower level close contexts of the upper one, the
      // EARLIEST of them, i.e. the one that first showed this ground, decides)
      lower.length = 0; for (let r = b + 1; r <= e; r++) lower.push(order[r]);
      lower.sort((p, q) => gmean[q] - gmean[p] || p - q);
      for (let r = 0; r < lower.length && owner < 0; r++)
        for (let q = a; q <= b; q++) { const k = order[q]; if (surfaces[k].ctx != null && closedBy[k].has(lower[r])) { owner = k; break; } }
      if (owner < 0 && opts.polys) {
        const cx = x0 + (i + 0.5) * cell, cy = y0 + (j + 0.5) * cell;
        for (let q = b; q >= a; q--) { const k = order[q]; if (surfaces[k].ctx != null && inPoly(surfaces[k].ctx, cx, cy)) { owner = k; break; } }
      }
      if (owner < 0) {                                  // the last one exposed (latest model) of the level
        for (let q = a; q <= b; q++) { const k = order[q]; if (surfaces[k].ctx != null && (owner < 0 || gmean[k] < gmean[owner])) owner = k; }
      }
      if (owner < 0) unassigned += th * cell * cell;
      else {
        const o = own.get(surfaces[owner].ctx), c = j * nx + i;
        if (isCut && o.top[c] < 0 && isCut(x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell)) {
          // the cell lies in a wall: not deposit. Counted on its own and drawn hatched
          o.wtop ||= new Int16Array(nx * ny).fill(-1); o.wbot ||= new Int16Array(nx * ny).fill(-1);
          if (o.wtop[c] < 0) { o.wtop[c] = topS; o.wbot[c] = botS; o.wvol += th * cell * cell; o.wcells++; }
        }
        else if (o.top[c] < 0) { o.top[c] = topS; o.bot[c] = botS; o.vol += th * cell * cell; o.cells++; o.below.set(surfaces[botS].id, (o.below.get(surfaces[botS].id) || 0) + 1); }
        else unassigned += th * cell * cell;            // (a context owns one interval per cell)
      }
      a = b + 1;
    }
  }
  // solids: node heights averaged over the owned cells around each node
  const solidOf = (topIdx, botIdx) => {
    const top = new Float32Array(W * (ny + 1)), bot = new Float32Array(W * (ny + 1)), cnt = new Uint8Array(W * (ny + 1)), state = new Uint8Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const cI = j * nx + i; if (topIdx[cI] < 0) continue;
      state[cI] = 1;
      const T = S[topIdx[cI]], B = S[botIdx[cI]];
      for (const n of [j * W + i, j * W + i + 1, (j + 1) * W + i, (j + 1) * W + i + 1]) { top[n] += T[n]; bot[n] += B[n]; cnt[n]++; }
    }
    for (let n = 0; n < cnt.length; n++) if (cnt[n]) { top[n] /= cnt[n]; bot[n] /= cnt[n]; }
    return solidFromGrids(top, bot, state, nx, ny, x0, y0, cell);
  };
  const results = new Map();
  for (const c of ctxList) {
    const o = own.get(c);
    const wall = isCut ? { wallVolume: o.wvol, wallArea: o.wcells * cell * cell, wallPositions: o.wcells ? solidOf(o.wtop, o.wbot) : undefined } : {};
    if (!o.cells) { results.set(c, { volume: 0, area: 0, meanThickness: 0, cells: 0, cell, positions: new Float32Array(0), below: new Map(), ...wall }); continue; }
    const area = o.cells * cell * cell;
    for (const [id, n] of o.below) o.below.set(id, n / o.cells);
    results.set(c, { volume: o.vol, area, meanThickness: area ? o.vol / area : 0, cells: o.cells, cell,
                     positions: solidOf(o.top, o.bot), below: o.below, ...wall });
  }
  return { cell, nx, ny, results, total, unassigned, unresolved };
}
