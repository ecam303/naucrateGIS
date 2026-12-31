// SPDX-License-Identifier: GPL-3.0-or-later
// Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
//
// Which triangles of a mesh a model's cuts keep (Edit → Crop / divide; crop.js). Moved out of crop.js unchanged so that
// it runs in Node with no three.js (tests/cutmath.mjs), and so that the same test serves a mesh read from disk (crop.js
// applyCuts, the model's whole mesh) and a tile of a model streamed from the database (main/10d, each tile as it
// loads, NaucrateGIS#41).
//
// A cut is stored in absolute project coordinates: 'lasso' (a prism along a view: the camera's view-projection matrix
// `m` and a polygon in normalised device coordinates) or 'plan' (polygons in E, N, as vertical prisms). A triangle is
// inside when its centre is.

const planCache = new WeakMap();
function planPrep(cut) {
  let c = planCache.get(cut);
  if (!c) {
    c = cut.polys.map(rings => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of rings[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      return { rings, x0, y0, x1, y1 };
    });
    planCache.set(cut, c);
  }
  return c;
}
/** Inside any polygon of a plan cut (outer ring in, holes out). */
export function insidePlan(x, y, cut) {
  for (const p of planPrep(cut)) {
    if (x < p.x0 || x > p.x1 || y < p.y0 || y > p.y1) continue;
    if (!insidePoly(x, y, p.rings[0])) continue;
    let hole = false;
    for (let i = 1; i < p.rings.length && !hole; i++) hole = insidePoly(x, y, p.rings[i]);
    if (!hole) return true;
  }
  return false;
}

export function insidePoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * The triangle list left after `cuts`, applied in order to the full list `full` (a typed index array), with vertex
 * positions `pos` (x, y, z per vertex) and `A` the 16 column-major numbers taking a vertex to absolute coordinates.
 * Returns an index array of the same type as `full`.
 */
export function keptIndex(full, pos, A, cuts) {
  const keep = new Uint8Array(full.length / 3).fill(1);
  for (const cut of cuts || []) {
    const e = cut.m, poly = cut.poly || [];
    // bounding box of the lasso: a cheap first test
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    for (let t = 0; t < keep.length; t++) {
      if (!keep[t]) continue;
      const a = full[t * 3] * 3, b = full[t * 3 + 1] * 3, c = full[t * 3 + 2] * 3;
      // triangle centre in absolute coordinates (float64)
      const cx = (pos[a] + pos[b] + pos[c]) / 3, cy = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3, cz = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3;
      const X = A[0] * cx + A[4] * cy + A[8] * cz + A[12];
      const Y = A[1] * cx + A[5] * cy + A[9] * cz + A[13];
      const Z = A[2] * cx + A[6] * cy + A[10] * cz + A[14];
      let inside = false;
      if (cut.kind === 'plan') {
        inside = insidePlan(X, Y, cut);
        if (cut.mode === 'keep' ? !inside : inside) keep[t] = 0;
        continue;
      }
      const w = e[3] * X + e[7] * Y + e[11] * Z + e[15];
      if (w > 0) {
        const nx = (e[0] * X + e[4] * Y + e[8] * Z + e[12]) / w;
        const ny = (e[1] * X + e[5] * Y + e[9] * Z + e[13]) / w;
        inside = nx >= x0 && nx <= x1 && ny >= y0 && ny <= y1 && insidePoly(nx, ny, poly);
      }
      if (cut.mode === 'keep' ? !inside : inside) keep[t] = 0;
    }
  }
  let n = 0;
  for (let t = 0; t < keep.length; t++) n += keep[t];
  const idx = new (full.constructor)(n * 3);
  for (let t = 0, k = 0; t < keep.length; t++) {
    if (keep[t]) { idx[k++] = full[t * 3]; idx[k++] = full[t * 3 + 1]; idx[k++] = full[t * 3 + 2]; }
  }
  return idx;
}
