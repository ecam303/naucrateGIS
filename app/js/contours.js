// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Contour lines (topolines) from a DEM raster: marching squares on the cell-centre grid, one pass per level.
//
// Method: each cell between four neighbouring DEM values is classified by which corners lie above the level;
// where the level crosses a cell edge the position is interpolated linearly along that edge. Crossings are
// identified by their EDGE, so the small segments of neighbouring cells join exactly and are chained into
// whole lines (closed rings when they return to their start). Cells touching no-data are skipped, so a
// contour stops at the edge of the data instead of running into it. The two ambiguous "saddle" cases are
// resolved with the mean of the four corners.
// Output: GeoJSON LineString features with Z = the level (project heights) and properties { elev, index }.

/** @param d  { values: Float32Array (row 0 = north), width, height, bbox: [E0, N0, E1, N1] }
 *  @param o  { interval (m), base (m, levels are base + k * interval), indexEvery (every n-th is an index line),
 *              smooth (0-3 Chaikin passes), minLength (m, shorter lines are dropped), maxLines }
 *  @returns { features, levels: [..], stats: { min, max } } or throws when it would be too many lines. */
export function contoursFromDem(d, o = {}) {
  const interval = +o.interval > 0 ? +o.interval : 1, base = +o.base || 0, indexEvery = Math.max(1, Math.round(o.indexEvery || 5));
  const smooth = Math.max(0, Math.min(3, Math.round(o.smooth || 0))), minLength = +o.minLength || 0;
  const { values: v, width: W, height: H } = d, [E0, N0, E1, N1] = d.bbox;
  const dx = (E1 - E0) / W, dy = (N1 - N0) / H;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < v.length; i++) { const z = v[i]; if (Number.isFinite(z)) { if (z < lo) lo = z; if (z > hi) hi = z; } }
  if (!Number.isFinite(lo)) throw new Error('the DEM has no heights');
  const first = Math.ceil((lo - base) / interval), last = Math.floor((hi - base) / interval);
  const levels = []; for (let k = first; k <= last; k++) levels.push(base + k * interval);
  if (levels.length > (o.maxLevels || 400)) throw new Error(`${levels.length} levels: the interval ${interval} m is too small for a DEM from ${lo.toFixed(1)} to ${hi.toFixed(1)} m`);
  const X = (i) => E0 + (i + 0.5) * dx, Y = (j) => N1 - (j + 0.5) * dy;      // cell centres (row 0 = north)
  const features = []; let id = 0, li = 0;
  for (const L of levels) {
    globalThis.__progress?.(li++ / levels.length, `Contour ${li} of ${levels.length} (${L} m)`);
    // crossings are keyed by their edge: horizontal edge (i,j)-(i+1,j) = "h" , vertical edge (i,j)-(i,j+1) = "v"
    const pos = new Map(), segs = [];
    const cross = (kind, i, j) => {
      const key = (kind === 'h' ? 0 : 1) + 2 * (j * W + i);
      if (!pos.has(key)) {
        const a = v[j * W + i], b = kind === 'h' ? v[j * W + i + 1] : v[(j + 1) * W + i], t = (L - a) / (b - a);
        pos.set(key, kind === 'h' ? [X(i) + t * dx, Y(j)] : [X(i), Y(j) - t * dy]);   // down a column = southwards
      }
      return key;
    };
    for (let j = 0; j + 1 < H; j++) for (let i = 0; i + 1 < W; i++) {
      const a = v[j * W + i], b = v[j * W + i + 1], c = v[(j + 1) * W + i + 1], e = v[(j + 1) * W + i];   // NW NE SE SW
      if (!(Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && Number.isFinite(e))) continue;
      const code = (a >= L ? 8 : 0) | (b >= L ? 4 : 0) | (c >= L ? 2 : 0) | (e >= L ? 1 : 0);
      if (code === 0 || code === 15) continue;
      const N = () => cross('h', i, j), S = () => cross('h', i, j + 1), Wd = () => cross('v', i, j), Ea = () => cross('v', i + 1, j);
      switch (code) {
        case 1: case 14: segs.push([Wd(), S()]); break;
        case 2: case 13: segs.push([S(), Ea()]); break;
        case 3: case 12: segs.push([Wd(), Ea()]); break;
        case 4: case 11: segs.push([N(), Ea()]); break;
        case 6: case 9: segs.push([N(), S()]); break;
        case 7: case 8: segs.push([Wd(), N()]); break;
        case 5: case 10: {                                           // saddle: decide by the centre value
          const centreHigh = (a + b + c + e) / 4 >= L;
          if ((code === 5) === centreHigh) { segs.push([Wd(), N()]); segs.push([S(), Ea()]); } else { segs.push([Wd(), S()]); segs.push([N(), Ea()]); }
        }
      }
    }
    // chain the segments into lines
    const at = new Map();
    segs.forEach((s, n) => { for (const k of s) { if (!at.has(k)) at.set(k, []); at.get(k).push(n); } });
    const used = new Uint8Array(segs.length);
    // follow unused segments outward from a crossing, returning the crossings reached in order
    const grow = (key) => {
      const out = []; let cur = key;
      for (;;) {
        const nx = (at.get(cur) || []).find(m => !used[m]);
        if (nx === undefined) break;
        used[nx] = 1; const sg = segs[nx]; cur = sg[0] === cur ? sg[1] : sg[0]; out.push(cur);
      }
      return out;
    };
    for (let n = 0; n < segs.length; n++) {
      if (used[n]) continue;
      used[n] = 1;
      const [a, b] = segs[n], tail = grow(b), head = grow(a);       // a ring is used up by the first walk
      const line = [...head.reverse(), a, b, ...tail];
      let pts = line.map(k => pos.get(k));
      if (!pts.length) continue;
      if (smooth) pts = chaikin(pts, smooth);
      if (minLength > 0 && length(pts) < minLength) continue;
      const elev = Math.round(L * 1e6) / 1e6;
      features.push({ type: 'Feature', id: id++, properties: { elev, index: Math.round((L - base) / interval) % indexEvery === 0 },
                      geometry: { type: 'LineString', coordinates: pts.map(p => [p[0], p[1], elev]) } });
      if (features.length > (o.maxLines || 60000)) throw new Error(`more than ${o.maxLines || 60000} lines: use a larger interval or a longer minimum length`);
    }
  }
  return { features, levels, stats: { min: lo, max: hi } };
}

const length = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s; };

/** Chaikin corner cutting (each pass replaces every corner by two points at 1/4 and 3/4); ends stay put, rings stay closed. */
export function chaikin(pts, passes = 1) {
  let p = pts;
  for (let n = 0; n < passes; n++) {
    if (p.length < 3) return p;
    const closed = p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1];
    const out = closed ? [] : [p[0]];
    for (let i = 0; i + 1 < p.length; i++) {
      const a = p[i], b = p[i + 1];
      out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
    }
    if (closed) out.push(out[0]); else out.push(p[p.length - 1]);
    p = out;
  }
  return p;
}
