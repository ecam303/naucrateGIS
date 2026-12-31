// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Find scatter statistics (Analysis → Find scatter): is the scatter of finds in a context, a trench or an area
// clustered, random or evenly spread, and where are the hot spots? Pure maths, no DOM, so it can be tested alone.
//
// Study region ("window"). Every statistic below depends on the area the finds could have fallen in. It is the
// outline of the context(s) from the database, turned into a grid of cells (a mask): inside / outside, holes
// included, overlapping contexts counted once. Area and perimeter come from the mask. Where no outline exists the
// convex hull of the finds is used and the result says so (it flatters clustering a little: the hull hugs the finds).
//
// 1. Nearest neighbour (Clark & Evans 1954), with Donnelly's (1978) edge correction.
//      mean distance to the nearest other find  d̄ ;  expected under complete spatial randomness (CSR) in a window
//      of area A and perimeter P:  E = 0.5·√(A/n) + (0.0514 + 0.041/√n)·P/n ;  SE = √(0.070·A/n² + 0.037·P·√(A/n⁵))
//      R = d̄ / E  (below 1 clustered, 1 random, above 1 evenly spread) ;  z = (d̄ − E) / SE, |z| > 1.96 is significant at 5 %.
//      Needs n ≥ 10; more than ~30 is better.
// 2. Ripley's K as L(r) − r (Ripley 1977; Besag 1977). K(r) = A/(n(n−1))·#{pairs closer than r}, L = √(K/π).
//      Reading: L(r) − r above 0 means more neighbours within r than chance (clustering at that distance), below 0
//      fewer (spacing). The grey band is the range of 99 random patterns of the same n in the SAME window, so edge
//      effects act on both sides alike. The p-value is the Monte Carlo test of Diggle (1983): the largest departure from the
//      mean random curve, ranked among the random patterns' own (p = rank / 100).
// 3. Hot spots (Getis & Ord 1992; Ord & Getis 1995, Gi*) on a grid inside the window: the number of finds per cell is compared with
//      the finds in the cells within the neighbourhood radius; z > 0 hotter than the study region's average, z < 0
//      colder. Because many cells are tested at once, p-values are corrected with Benjamini & Hochberg (1995)
//      false discovery rate, as ArcGIS Pro's Hot Spot Analysis does; classes are 90 / 95 / 99 % after that correction.
//      Neighbouring cells share finds, so read hot spots as places to look at, not as independent tests.
// Random numbers come from a seeded generator: the same finds give the same answer every time.
import { T } from './profile.js';                       // the words of this project (context, find, sub-unit)


export function rng(seed = 12345) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Normal distribution: cumulative probability. */
export function normCdf(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

/** Cell grid of the study region. polys: [ [ring, ring…], … ] (first ring outer, others holes), rings of [x, y]. */
export function makeMask(polys, cell) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const rings of polys) for (const [x, y] of rings[0]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (!isFinite(x0)) return null;
  const nx = Math.max(1, Math.ceil((x1 - x0) / cell)), ny = Math.max(1, Math.ceil((y1 - y0) / cell));
  const inside = new Uint8Array(nx * ny);
  for (const rings of polys) {
    for (let j = 0; j < ny; j++) {
      const yc = y0 + (j + 0.5) * cell, xs = [];
      for (const ring of rings) for (let k = 0, n = ring.length; k < n; k++) {
        const [ax, ay] = ring[k], [bx, by] = ring[(k + 1) % n];
        if ((ay <= yc) !== (by <= yc)) xs.push(ax + (yc - ay) / (by - ay) * (bx - ax));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k] - x0) / cell - 0.5)), i1 = Math.min(nx - 1, Math.floor((xs[k + 1] - x0) / cell - 0.5));
        for (let i = i0; i <= i1; i++) inside[j * nx + i] = 1;
      }
    }
  }
  return finishMask({ x0, y0, nx, ny, cell, inside });
}
function finishMask(m) {
  const { nx, ny, cell, inside } = m;
  let count = 0, edges = 0;
  const cells = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!inside[j * nx + i]) continue;
    count++; cells.push(j * nx + i);
    if (i === 0 || !inside[j * nx + i - 1]) edges++;
    if (i === nx - 1 || !inside[j * nx + i + 1]) edges++;
    if (j === 0 || !inside[(j - 1) * nx + i]) edges++;
    if (j === ny - 1 || !inside[(j + 1) * nx + i]) edges++;
  }
  return Object.assign(m, { area: count * cell * cell, perimeter: edges * cell, cells });
}
export function inMask(m, x, y) {
  const i = Math.floor((x - m.x0) / m.cell), j = Math.floor((y - m.y0) / m.cell);
  return i >= 0 && j >= 0 && i < m.nx && j < m.ny && m.inside[j * m.nx + i] === 1;
}
export function randomIn(m, rand) {
  const c = m.cells[Math.floor(rand() * m.cells.length)], i = c % m.nx, j = (c - i) / m.nx;
  return [m.x0 + (i + rand()) * m.cell, m.y0 + (j + rand()) * m.cell];
}
/** Convex hull (Andrew's monotone chain) of [x, y] points, for a window when no outline exists. */
export function convexHull(pts) {
  const p = pts.map(a => [a[0], a[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo.at(-2), lo.at(-1), q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (up.length >= 2 && cr(up.at(-2), up.at(-1), q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
/** A cell size that gives the window about 20 000 cells (2 cm .. 25 cm): fine enough for the outline, quick to fill. */
export function autoCell(polys) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const rings of polys) for (const [x, y] of rings[0]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return Math.min(0.25, Math.max(0.02, Math.sqrt((x1 - x0) * (y1 - y0) / 20000)));
}

/** Clark–Evans nearest-neighbour test (Donnelly edge correction). pts: [[x, y]…] */
export function nearestNeighbour(pts, mask) {
  const n = pts.length;
  if (n < 2) return null;
  // nearest other point by a grid of the mean spacing (n·log-free enough for thousands)
  const A = mask.area, g = Math.max(1e-6, Math.sqrt(A / n)), cells = new Map();
  const key = (x, y) => `${Math.floor(x / g)},${Math.floor(y / g)}`;
  pts.forEach((p, i) => { const k = key(p[0], p[1]); (cells.get(k) || cells.set(k, []).get(k)).push(i); });
  let sum = 0;
  for (let i = 0; i < n; i++) {
    let best = Infinity;
    for (let ring = 0; ring < 400 && best > ring * g; ring++) {
      const cx = Math.floor(pts[i][0] / g), cy = Math.floor(pts[i][1] / g);
      for (let dx = -ring; dx <= ring; dx++) for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        for (const j of cells.get(`${cx + dx},${cy + dy}`) || []) if (j !== i) best = Math.min(best, Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]));
      }
    }
    sum += best;
  }
  const dbar = sum / n, P = mask.perimeter;
  const E = 0.5 * Math.sqrt(A / n) + (0.0514 + 0.041 / Math.sqrt(n)) * P / n;
  const SE = Math.sqrt(0.070 * A / (n * n) + 0.037 * P * Math.sqrt(A / Math.pow(n, 5)));
  const z = (dbar - E) / SE, R = dbar / E;
  return { n, mean: dbar, expected: E, R, z, p: 2 * (1 - normCdf(Math.abs(z))),
           verdict: n < 10 ? `too few ${T.finds} (10 needed)` : Math.abs(z) < 1.96 ? 'not different from random' : R < 1 ? 'clustered' : 'evenly spread' };
}

function pairCounts(pts, rMax, steps) {
  const c = new Float64Array(steps), dr = rMax / steps, n = pts.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
    if (d < rMax) c[Math.floor(d / dr)] += 2;                  // each pair counts for both finds
  }
  let run = 0;
  for (let k = 0; k < steps; k++) { run += c[k]; c[k] = run; }
  return c;
}
/** Ripley's L(r) − r with the range of `sims` random patterns in the same window and Diggle's Monte Carlo p. */
export function ripley(pts, mask, { rMax = null, steps = 25, sims = 99, seed = 7, maxPoints = 1200 } = {}) {
  const rand = rng(seed);
  let use = pts, thinned = false;
  if (pts.length > maxPoints) { use = []; const keep = maxPoints / pts.length; for (const p of pts) if (rand() < keep) use.push(p); thinned = true; }
  const n = use.length;
  if (n < 5) return null;
  const A = mask.area;
  const r = rMax || Math.max(0.1, Math.min(0.25 * Math.min(mask.nx, mask.ny) * mask.cell, 0.5 * Math.sqrt(A / Math.PI) * 0.8));
  const dr = r / steps, radii = Array.from({ length: steps }, (_, k) => (k + 1) * dr);
  const toL = (c) => Array.from(c, (v, k) => Math.sqrt(A * v / (n * (n - 1)) / Math.PI) - radii[k]);
  const obs = toL(pairCounts(use, r, steps));
  const sim = [];
  for (let s = 0; s < sims; s++) {
    const q = Array.from({ length: n }, () => randomIn(mask, rand));
    sim.push(toL(pairCounts(q, r, steps)));
  }
  const mean = radii.map((_, k) => sim.reduce((a, v) => a + v[k], 0) / sims);
  const lo = radii.map((_, k) => Math.min(...sim.map(v => v[k]))), hi = radii.map((_, k) => Math.max(...sim.map(v => v[k])));
  const dev = (v) => Math.max(...v.map((x, k) => Math.abs(x - mean[k])));
  const uObs = dev(obs), uSim = sim.map(dev);
  const p = (1 + uSim.filter(u => u >= uObs).length) / (sims + 1);
  const above = obs.some((v, k) => v > hi[k]), below = obs.some((v, k) => v < lo[k]);
  const at = obs.reduce((b, v, k) => (v - mean[k] > b.d ? { d: v - mean[k], r: radii[k] } : b), { d: -Infinity, r: 0 });
  return { radii, obs, lo, hi, mean, p, n, thinned,
           verdict: p > 0.05 ? 'not different from random' : above && !below ? `clustered (strongest around ${at.r.toFixed(2)} m)` : below && !above ? 'evenly spread' : 'differs from random' };
}

/** Getis–Ord Gi* on a grid inside the window. Returns the cells with z, adjusted p and class (+3..-3). */
export function hotspots(pts, mask, { cell = null, radius = null } = {}) {
  const c = cell || mask.cell, nxg = Math.max(1, Math.ceil(mask.nx * mask.cell / c)), nyg = Math.max(1, Math.ceil(mask.ny * mask.cell / c));
  const cells = [], idx = new Int32Array(nxg * nyg).fill(-1);
  for (let j = 0; j < nyg; j++) for (let i = 0; i < nxg; i++) {
    const x = mask.x0 + (i + 0.5) * c, y = mask.y0 + (j + 0.5) * c;
    if (inMask(mask, x, y)) { idx[j * nxg + i] = cells.length; cells.push({ i, j, x, y, count: 0 }); }
  }
  const N = cells.length;
  if (N < 8) return null;
  for (const p of pts) {
    const i = Math.floor((p[0] - mask.x0) / c), j = Math.floor((p[1] - mask.y0) / c);
    if (i >= 0 && j >= 0 && i < nxg && j < nyg && idx[j * nxg + i] >= 0) cells[idx[j * nxg + i]].count++;
  }
  const rad = radius || 2 * c, reach = Math.ceil(rad / c);
  let sx = 0, sxx = 0;
  for (const t of cells) { sx += t.count; sxx += t.count * t.count; }
  const mean = sx / N, S = Math.sqrt(sxx / N - mean * mean);
  for (const t of cells) {
    let sum = 0, W = 0;
    for (let dj = -reach; dj <= reach; dj++) for (let di = -reach; di <= reach; di++) {
      if (Math.hypot(di, dj) * c > rad + 1e-9) continue;
      const i = t.i + di, j = t.j + dj;
      if (i < 0 || j < 0 || i >= nxg || j >= nyg) continue;
      const k = idx[j * nxg + i]; if (k < 0) continue;
      sum += cells[k].count; W++;
    }
    const den = S * Math.sqrt((N * W - W * W) / (N - 1));
    t.z = den > 0 ? (sum - mean * W) / den : 0;
    t.p = 2 * (1 - normCdf(Math.abs(t.z)));
    t.near = sum;
  }
  // Benjamini–Hochberg: adjusted p-values
  const order = cells.map((_, k) => k).sort((a, b) => cells[a].p - cells[b].p);
  let minAdj = 1;
  for (let r = N - 1; r >= 0; r--) { const k = order[r]; minAdj = Math.min(minAdj, cells[k].p * N / (r + 1)); cells[k].padj = minAdj; }
  for (const t of cells) {
    const lvl = t.padj < 0.01 ? 3 : t.padj < 0.05 ? 2 : t.padj < 0.10 ? 1 : 0;
    t.cls = t.z > 0 ? lvl : -lvl;
  }
  return { cells, cell: c, radius: rad, nx: nxg, ny: nyg, mean, total: pts.length,
           hot: cells.filter(t => t.cls > 0).length, cold: cells.filter(t => t.cls < 0).length };
}

/** Group hot cells into spots (cells touching each other): centre, finds, strongest class. */
export function hotspotGroups(hs, sign = 1) {
  const seen = new Set(), key = (t) => t.j * hs.nx + t.i, byKey = new Map();
  for (const t of hs.cells) if (Math.sign(t.cls) === sign) byKey.set(key(t), t);
  const out = [];
  for (const [k0, t0] of byKey) {
    if (seen.has(k0)) continue;
    const stack = [t0], grp = []; seen.add(k0);
    while (stack.length) {
      const t = stack.pop(); grp.push(t);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const o = byKey.get((t.j + dj) * hs.nx + t.i + di);
        if (o && !seen.has(key(o))) { seen.add(key(o)); stack.push(o); }
      }
    }
    const finds = grp.reduce((a, t) => a + t.count, 0);
    out.push({ x: grp.reduce((a, t) => a + t.x * (t.count || 0.01), 0) / grp.reduce((a, t) => a + (t.count || 0.01), 0),
               y: grp.reduce((a, t) => a + t.y * (t.count || 0.01), 0) / grp.reduce((a, t) => a + (t.count || 0.01), 0),
               cells: grp.length, area: grp.length * hs.cell * hs.cell, finds, cls: Math.max(...grp.map(t => Math.abs(t.cls))) * sign, zmax: Math.max(...grp.map(t => Math.abs(t.z))) });
  }
  return out.sort((a, b) => b.zmax - a.zmax);
}
