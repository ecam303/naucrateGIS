// SPDX-License-Identifier: GPL-3.0-or-later
// Naucrate GIS, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Measuring a wall's thickness from the 3D model, for "Wall along a line" (Architecture → Create reconstruction).
// Pure (no 3D library), so it is tested in Node on made-up walls of known thickness (tests/wall_thickness.mjs).
// Original to this project; the method is written out above the function.
const pct = (arr, p) => { const a = [...arr].sort((x, y) => x - y); if (!a.length) return NaN; const i = (a.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return a[lo] + (a[hi] - a[lo]) * (i - lo); };

/**
 * How thick is the wall under a line of points clicked along the middle of its top?  Measured from the model itself.
 *   pts    the clicked points [x, y, z] (z = the wall top there)
 *   cloud  points of the model's surface near the line: [[x, y, z], ...] (the view gives the triangle centres)
 * Method (written here): the line is cut into stations about half a metre apart. At each station the surface points are
 * sorted by how far they lie to the left and to the right of the line (2.5 cm steps). Walking outwards from the line, the
 * wall top goes on while the surface stays near the clicked height; the face of the wall is where the surface has dropped
 * by `drop` or more, or stops. `drop` is a third of the wall's height above the low ground beside it (between 5 and 30 cm),
 * so a low footing and a tall wall are both read. The thickness of a station is left edge + right edge; the answer is the
 * MEDIAN of the stations (a robbed or collapsed stretch does not pull it), with the range and how many stations agreed.
 * → { width, lo, hi, stations, of, shift (m, + = the wall's middle lies left of the clicked line), drop } or null when no
 *   station found both faces within `reach` (the wall does not stand clear of the ground: give the thickness by hand).
 */
export function measureThickness(pts, cloud, { reach = 1.5, bin = 0.025, every = 0.5 } = {}) {
  if (!pts || pts.length < 2 || !cloud?.length) return null;
  const segs = []; let L = 0;
  for (let i = 0; i + 1 < pts.length; i++) { const a = pts[i], b = pts[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > 1e-6) { segs.push({ a, b, l, s0: L }); L += l; } }
  if (!(L > 0.05)) return null;
  const n = Math.max(1, Math.round(L / every)), nb = Math.ceil(reach / bin);
  const st = Array.from({ length: n }, () => ({ left: Array.from({ length: nb }, () => []), right: Array.from({ length: nb }, () => []), top: [] }));
  const zs = [];
  for (const p of cloud) {
    let best = null;
    for (const g of segs) {
      const dx = (g.b[0] - g.a[0]) / g.l, dy = (g.b[1] - g.a[1]) / g.l, t = (p[0] - g.a[0]) * dx + (p[1] - g.a[1]) * dy;
      if (t < 0 || t > g.l) continue;
      const d = (p[0] - g.a[0]) * -dy + (p[1] - g.a[1]) * dx;                     // + = left of the direction of travel
      if (!best || Math.abs(d) < Math.abs(best.d)) best = { d, s: g.s0 + t, zt: g.a[2] + (g.b[2] - g.a[2]) * t / g.l };
    }
    if (!best || Math.abs(best.d) >= reach) continue;
    const k = Math.min(n - 1, Math.floor(best.s / L * n)), S = st[k];
    (best.d >= 0 ? S.left : S.right)[Math.floor(Math.abs(best.d) / bin)].push(p[2] - best.zt);   // height relative to the clicked top
    zs.push(p[2] - best.zt);
  }
  if (zs.length < 20) return null;
  const relief = -pct(zs, 0.03), drop = Math.max(0.05, Math.min(0.3, relief / 3));
  if (!(relief > 0.08)) return null;                                             // nothing stands proud of the ground here
  const edge = (bins) => {                                                       // distance to the face: the last bin still at wall-top height
    let last = -1, empty = 0;
    for (let i = 0; i < nb; i++) {
      if (!bins[i].length) { if (++empty > 4 && last >= 0) break; continue; }    // a gap of over 10 cm with nothing: the top has ended
      empty = 0;
      if (pct(bins[i], 0.5) < -drop) return last < 0 ? null : (last + 1) * bin;
      last = i;
    }
    return null;                                                                 // never dropped inside the reach: no face found
  };
  const widths = [], shifts = [];
  for (const S of st) { const l = edge(S.left), r = edge(S.right); if (l != null && r != null && l + r >= 0.1) { widths.push(l + r); shifts.push((l - r) / 2); } }
  if (!widths.length || widths.length < Math.max(1, n / 4)) return null;
  const r2 = (v) => Math.round(v * 100) / 100;
  return { width: r2(pct(widths, 0.5)), lo: r2(Math.min(...widths)), hi: r2(Math.max(...widths)), stations: widths.length, of: n, shift: r2(pct(shifts, 0.5)), drop: r2(drop) };
}
