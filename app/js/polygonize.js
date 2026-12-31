// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Raster to polygons: a DEM cut into height classes, one polygon (with holes) for every connected patch of one class.
//
// Method (written here; no external code)
//  1. Each cell gets a class from the breaks (below the first break = class 0, between the first and second = class 1, ...). Cells with no data are in no class.
//  2. Cells of the same class that touch along an edge (4-connected) are one patch (a flood fill with an explicit stack: no recursion limit).
//  3. For each patch the cell edges that face a different cell (or the grid edge) are collected as directed segments, with the patch always on
//     the right-hand side. They are chained into closed rings: where two chains meet at one corner (cells touching only diagonally) the chain
//     turns left first (away from the patch), so a ring never crosses itself: a pinch splits into an outer ring and a hole, or two separate holes.
//  4. A ring that runs clockwise (in map orientation) is the outer boundary, the others are holes; collinear points are removed.
// Result features: class, lo, hi (the height range of the class), cells, area_m2 and, for a DEM, mean_z of the patch.
const prog = (f, text) => globalThis.__progress?.(f, text);

/** breaks as a list of numbers, from "5" (every 5 m from the lowest height) or "2, 5, 10" (those heights). */
export function breaksFrom(d, text, base = null) {
  let lo = Infinity, hi = -Infinity; for (const z of d.values) if (Number.isFinite(z)) { if (z < lo) lo = z; if (z > hi) hi = z; }
  if (!Number.isFinite(lo)) throw new Error('The DEM has no heights.');
  const parts = String(text).split(/[,;\s]+/).filter(Boolean).map(Number);
  if (!parts.length || parts.some(x => !Number.isFinite(x))) throw new Error('Give one interval (e.g. 0.5) or a list of heights (e.g. 10, 12.5, 15).');
  if (parts.length === 1) {
    const iv = parts[0]; if (!(iv > 0)) throw new Error('The interval must be more than 0.');
    const b0 = base === null ? Math.ceil(lo / iv) * iv : base, out = []; for (let h = b0; h < hi; h += iv) if (h > lo) out.push(+h.toFixed(9));
    if (out.length > 200) throw new Error(`${out.length} classes: use a larger interval.`);
    return out;
  }
  return [...new Set(parts)].sort((a, b) => a - b);
}

export function polygonizeClasses(d, { breaks, minCells = 1 } = {}) {
  const { width: W, height: H, values: v } = d;
  if (!breaks?.length) throw new Error('Give at least one break height.');
  if (W * H > 16.8e6) throw new Error('The DEM is too large to polygonize here (over 16 million cells): resample it coarser first.');
  const cls = new Int16Array(W * H).fill(-1);
  for (let k = 0; k < v.length; k++) { const z = v[k]; if (!Number.isFinite(z)) continue; let c = 0; while (c < breaks.length && z >= breaks[c]) c++; cls[k] = c; }
  const lab = new Int32Array(W * H).fill(-1), patches = [];
  const stack = new Int32Array(W * H);
  for (let s = 0; s < W * H; s++) {
    if (cls[s] < 0 || lab[s] >= 0) continue;
    if (s % 65536 === 0) prog(0.3 * s / (W * H), 'Finding patches');
    const id = patches.length, c = cls[s]; let sp = 0, n = 0, sz = 0; stack[sp++] = s; lab[s] = id;
    while (sp) {
      const k = stack[--sp], i = k % W, j = (k - i) / W; n++; sz += v[k];
      if (i > 0 && lab[k - 1] < 0 && cls[k - 1] === c) { lab[k - 1] = id; stack[sp++] = k - 1; }
      if (i < W - 1 && lab[k + 1] < 0 && cls[k + 1] === c) { lab[k + 1] = id; stack[sp++] = k + 1; }
      if (j > 0 && lab[k - W] < 0 && cls[k - W] === c) { lab[k - W] = id; stack[sp++] = k - W; }
      if (j < H - 1 && lab[k + W] < 0 && cls[k + W] === c) { lab[k + W] = id; stack[sp++] = k + W; }
    }
    patches.push({ id, cls: c, cells: n, sum: sz, start: s });
  }
  const keep = patches.filter(p => p.cells >= minCells);
  if (!keep.length) throw new Error('No patch is as large as the minimum size: lower it.');
  // boundary edges per patch. A vertex (x, y) is a grid corner (0..W, 0..H), y downwards. Interior on the right when walking the edge.
  const edges = new Map();           // patchId -> Map(startKey -> [endKey,...])
  const key = (x, y) => y * (W + 1) + x;
  const add = (id, x0, y0, x1, y1) => { let m = edges.get(id); if (!m) edges.set(id, m = new Map()); const a = key(x0, y0); (m.get(a) || m.set(a, []).get(a)).push(key(x1, y1)); };
  const wanted = new Set(keep.map(p => p.id));
  for (let j = 0; j < H; j++) {
    if (j % 64 === 0) prog(0.3 + 0.3 * j / H, 'Tracing outlines');
    for (let i = 0; i < W; i++) {
      const id = lab[j * W + i]; if (id < 0 || !wanted.has(id)) continue;
      const other = (ii, jj) => (ii < 0 || jj < 0 || ii >= W || jj >= H) ? -2 : lab[jj * W + ii];
      if (other(i, j - 1) !== id) add(id, i, j, i + 1, j);               // top edge, walked west to east (cell below it on the right)
      if (other(i + 1, j) !== id) add(id, i + 1, j, i + 1, j + 1);       // right edge, walked north to south
      if (other(i, j + 1) !== id) add(id, i + 1, j + 1, i, j + 1);       // bottom edge, east to west
      if (other(i - 1, j) !== id) add(id, i, j + 1, i, j);               // left edge, south to north
    }
  }
  const dxm = (d.bbox[2] - d.bbox[0]) / W, dym = (d.bbox[3] - d.bbox[1]) / H;
  const toXY = (k) => { const x = k % (W + 1), y = (k - x) / (W + 1); return [d.bbox[0] + x * dxm, d.bbox[3] - y * dym]; };
  const dir = (a, b) => { const ax = a % (W + 1), ay = (a - ax) / (W + 1), bx = b % (W + 1), by = (b - bx) / (W + 1); return Math.sign(bx - ax) !== 0 ? (bx > ax ? 0 : 2) : (by > ay ? 1 : 3); };   // 0 east, 1 south, 2 west, 3 north
  const features = []; let done = 0;
  for (const p of keep) {
    if (done++ % 200 === 0) prog(0.6 + 0.38 * done / keep.length, `Building polygon ${done} of ${keep.length}`);
    const m = edges.get(p.id), rings = [];
    while (m && m.size) {
      const start = m.keys().next().value; const ring = [start]; let cur = start, prevDir = null;
      for (;;) {
        const outs = m.get(cur); if (!outs?.length) break;
        let pick = 0;
        if (outs.length > 1 && prevDir !== null) {                       // a corner shared by two runs: turn left first (away from the patch on our right), then straight, then right
          const score = (o) => { const t = (dir(cur, o) - prevDir + 4) % 4; return t === 3 ? 0 : t === 0 ? 1 : 2; };
          pick = outs.map((o, q) => [score(o), q]).sort((a, b) => a[0] - b[0])[0][1];
        }
        const nxt = outs.splice(pick, 1)[0]; if (!outs.length) m.delete(cur);
        prevDir = dir(cur, nxt); cur = nxt;
        if (cur === start) break;
        ring.push(cur);
      }
      if (ring.length >= 3) rings.push(ring);
    }
    const clean = rings.map(r => { const pts = r.map(toXY), out = [];
      for (let q = 0; q < pts.length; q++) { const a = pts[(q + pts.length - 1) % pts.length], b = pts[q], c = pts[(q + 1) % pts.length];
        if (Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-9 * (dxm * dym)) out.push(b); }
      out.push(out[0]); return out; }).filter(r => r.length >= 4);
    const area = (r) => { let s = 0; for (let q = 0; q + 1 < r.length; q++) s += r[q][0] * r[q + 1][1] - r[q + 1][0] * r[q][1]; return s / 2; };
    // map y points up, so an outer ring that was walked with the patch on its right is clockwise (negative area); holes are the opposite
    const outer = clean.filter(r => area(r) < 0), holes = clean.filter(r => area(r) > 0);
    if (!outer.length) continue;
    const ccw = (r) => r.slice().reverse(), cw = (r) => r;
    const polys = outer.map(o => [ccw(o)]);                               // GeoJSON: outer ring counter-clockwise
    for (const h of holes) {                                              // a hole belongs to the (single) outer ring that contains one of its points
      const pt = h[0], host = polys.findIndex(po => inRing(pt, po[0])) ; (host >= 0 ? polys[host] : polys[0]).push(cw(h).slice().reverse().reverse());
    }
    const lo = p.cls > 0 ? breaks[p.cls - 1] : null, hi = p.cls < breaks.length ? breaks[p.cls] : null;
    const props = { class: p.cls + 1, lo, hi, cells: p.cells, area_m2: Math.round(p.cells * dxm * dym * 1000) / 1000, mean_z: d.kind === 'dem' ? Math.round(p.sum / p.cells * 1000) / 1000 : null };
    features.push({ type: 'Feature', properties: props, geometry: polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys } });
  }
  return { features, patches: patches.length, kept: keep.length, classes: breaks.length + 1 };
}
function inRing(pt, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi)) c = !c;
  }
  return c;
}
