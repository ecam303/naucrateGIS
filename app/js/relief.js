// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Relief visualisation of a DEM for archaeology: multi-direction hillshade, sky-view factor, openness (positive / negative) and the simple local relief model.
//
// Method and credit. These are written here from the published descriptions of the methods, in plain JavaScript; no code of the
// Relief Visualization Toolbox (RVT, ZRC SAZU, Apache-2.0) is copied. The methods are the ones RVT popularised, so its papers are cited
// whenever they are used (REFERENCES below is shown in the tool window and written into the notes of every result).
//
//  * Multi-direction hillshade: the mean of ordinary hillshades lit from N azimuths, so no feature is hidden by a light along it
//    (Devereux et al. 2008).
//  * Sky-view factor (SVF): for each cell, along N directions, find the highest horizon angle γ within a search radius; SVF = 1 − mean(sin γ),
//    γ never below 0 (the horizon of a flat plain). 1 = open sky (flat, summits), low = ditches, pits, hollows (Zakšek et al. 2011).
//  * Openness: the mean over N directions of (90° − γ) for positive openness (how open the cell is to the sky), and the same on the upside-down
//    DEM for negative openness (how enclosed from below: ridges and walls are dark in negative, ditches dark in positive) (Yokoyama et al. 2002).
//  * Simple local relief model (LRM): the DEM minus its own average over a square window of the chosen radius, so only the small relief
//    is left (mounds positive, ditches negative) (Hesse 2010).
// Cells with no data (NaN) neither shade nor are shaded. Images are stretched between the 2nd and 98th percentile so a few extreme cells
// do not wash out the picture (the same practice as RVT's default).

export const REFERENCES = {
  svf: 'Zakšek, K., Oštir, K., Kokalj, Ž. 2011. Sky-View Factor as a Relief Visualization Technique. Remote Sensing 3(2): 398–415. Kokalj, Ž., Zakšek, K., Oštir, K. 2011. Application of Sky-View Factor for the Visualization of Historic Landscape Features in Lidar-Derived Relief Models. Antiquity 85(327): 263–273.',
  open: 'Yokoyama, R., Shirasawa, M., Pike, R.J. 2002. Visualizing Topography by Openness: A New Application of Image Processing to Digital Elevation Models. Photogrammetric Engineering & Remote Sensing 68(3): 257–265.',
  lrm: 'Hesse, R. 2010. LiDAR-derived Local Relief Models: a new tool for archaeological prospection. Archaeological Prospection 17(2): 67–72.',
  mhill: 'Devereux, B.J., Amable, G.S., Crow, P. 2008. Visualisation of LiDAR terrain models for archaeological feature detection. Antiquity 82(317): 470–479.',
  vat: 'Kokalj, Ž., Somrak, M. 2019. Why Not a Single Image? Combining Visualizations to Facilitate Fieldwork and On-Screen Mapping. Remote Sensing 11(7): 747. Combined VAT as defined in the RVT documentation (rvt-py, ZRC SAZU): the VAT computed with general and with flat-terrain settings, blended.',
  rvt: 'These are the visualisations popularised by the Relief Visualization Toolbox (ZRC SAZU). When you use them, please also cite: Kokalj, Ž., Somrak, M. 2019. Why Not a Single Image? Combining Visualizations to Facilitate Fieldwork and On-Screen Mapping. Remote Sensing 11(7): 747.',
};
let stageRange = [0, 1];               // a tool made of several steps gives each step its own slice of the processing bar
const stage = (a, b) => { stageRange = [a, b]; };
const prog = (f, text) => globalThis.__progress?.(stageRange[0] + (stageRange[1] - stageRange[0]) * f, text);
const MAX_WORK = 4e9;                                  // cell × direction × step: beyond this the browser would take many minutes

const cellOf = (d) => Math.max(1e-9, ((d.bbox[2] - d.bbox[0]) / d.width + (d.bbox[3] - d.bbox[1]) / d.height) / 2);
function stretchTo(d, values, lo, hi, note, flipDiverging = false) {
  const n = d.width * d.height, rgba = new Uint8ClampedArray(n * 4);
  const span = (hi - lo) || 1;
  for (let k = 0; k < n; k++) {
    const v = values[k]; if (!Number.isFinite(v)) continue;
    const g = Math.round(255 * Math.min(1, Math.max(0, (v - lo) / span)));
    rgba[k * 4] = rgba[k * 4 + 1] = rgba[k * 4 + 2] = g; rgba[k * 4 + 3] = 255;
  }
  return { kind: 'image', rgba, width: d.width, height: d.height, bbox: [...d.bbox], notes: [note] };
}
/** The p-th and (100-p)-th percentile of the finite values (sampled, so it is quick on big grids). */
function percentiles(values, p = 2) {
  const step = Math.max(1, Math.floor(values.length / 200000)), s = [];
  for (let i = 0; i < values.length; i += step) if (Number.isFinite(values[i])) s.push(values[i]);
  if (!s.length) return [0, 1];
  s.sort((a, b) => a - b);
  return [s[Math.floor(s.length * p / 100)], s[Math.min(s.length - 1, Math.floor(s.length * (100 - p) / 100))]];
}
const radiusCells = (d, radiusM) => {
  const R = Math.round(radiusM / cellOf(d));
  if (!(R >= 1)) throw new Error(`The search radius (${radiusM} m) is smaller than one cell (${cellOf(d).toFixed(3)} m): use a larger radius or a finer DEM.`);
  return R;
};
const check = (d, dirs, R) => {
  if (d.width * d.height * dirs * R > MAX_WORK) throw new Error(`This would take too long in the browser (${(d.width * d.height / 1e6).toFixed(1)} million cells × ${dirs} directions × ${R} steps). Use a smaller radius, fewer directions, or resample the DEM to a coarser cell first (Resample tool).`);
};

/** Mean of hillshades from `directions` azimuths (equally spaced). */
export function multiHillshade(d, { directions = 16, altitude = 35, zFactor = 1 } = {}) {
  const { width: W, height: H, values: v } = d, cell = cellOf(d), dx = (d.bbox[2] - d.bbox[0]) / W, dy = (d.bbox[3] - d.bbox[1]) / H;
  const N = Math.max(2, Math.round(directions)), zen = (90 - altitude) * Math.PI / 180, cz = Math.cos(zen), sz = Math.sin(zen);
  const az = Array.from({ length: N }, (_, k) => 2 * Math.PI * k / N), out = new Float32Array(W * H).fill(NaN);
  const g = (i, j, c) => { const q = v[Math.min(H - 1, Math.max(0, j)) * W + Math.min(W - 1, Math.max(0, i))]; return Number.isFinite(q) ? q : c; };
  for (let j = 0; j < H; j++) {
    if (j % 16 === 0) prog(j / H, 'Shading from several directions');
    for (let i = 0; i < W; i++) {
      const c = v[j * W + i]; if (!Number.isFinite(c)) continue;
      const a = g(i - 1, j - 1, c), b = g(i, j - 1, c), cc = g(i + 1, j - 1, c), dd = g(i - 1, j, c), f = g(i + 1, j, c), gg = g(i - 1, j + 1, c), h = g(i, j + 1, c), ii = g(i + 1, j + 1, c);
      const dzdx = ((cc + 2 * f + ii) - (a + 2 * dd + gg)) / (8 * dx) * zFactor, dzdy = ((a + 2 * b + cc) - (gg + 2 * h + ii)) / (8 * dy) * zFactor;
      const sl = Math.atan(Math.hypot(dzdx, dzdy)), asp = (dzdx === 0 && dzdy === 0) ? 0 : Math.atan2(-dzdx, -dzdy), cs = Math.cos(sl), ss = Math.sin(sl);
      let sum = 0; for (let k = 0; k < N; k++) sum += Math.max(0, cz * cs + sz * ss * Math.cos(az[k] - asp));
      out[j * W + i] = sum / N;
    }
  }
  const img = stretchTo(d, out, 0, 1, `Multi-direction hillshade: mean of ${N} lights at ${altitude}° (grey: dark to lit). ${REFERENCES.mhill}`);
  return img;
}

/** Horizon angles along `dirs` directions for every cell. mode 'svf' | 'open'. Heights `sign` = 1, or −1 for negative openness. */
function horizonScan(d, { radius, dirs, sign = 1, mode, minRadius = 0 }) {
  const { width: W, height: H, values } = d, R = radiusCells(d, radius), cell = cellOf(d), R0 = Math.max(1, Math.round(minRadius / cell));      // R0: nearer cells are ignored (flat-terrain settings)
  const N = Math.max(4, Math.round(dirs)); check(d, N, R);
  const v = sign === 1 ? values : Float32Array.from(values, z => -z);
  const cx = Array.from({ length: N }, (_, k) => Math.cos(2 * Math.PI * k / N)), cy = Array.from({ length: N }, (_, k) => -Math.sin(2 * Math.PI * k / N));
  const out = new Float32Array(W * H).fill(NaN);
  for (let j = 0; j < H; j++) {
    if (j % 8 === 0) prog(j / H, mode === 'svf' ? 'Looking at the sky' : 'Measuring openness');
    for (let i = 0; i < W; i++) {
      const z0 = v[j * W + i]; if (!Number.isFinite(z0)) continue;
      let acc = 0;
      for (let k = 0; k < N; k++) {
        let best = -Infinity;                                  // highest elevation angle (tan) along this direction
        for (let s = R0; s <= R; s++) {
          const ii = Math.round(i + cx[k] * s), jj = Math.round(j + cy[k] * s);
          if (ii < 0 || jj < 0 || ii >= W || jj >= H) break;
          const z = v[jj * W + ii]; if (!Number.isFinite(z)) continue;
          const t = (z - z0) / (Math.hypot(ii - i, jj - j) * cell); if (t > best) best = t;
        }
        const gamma = best === -Infinity ? 0 : Math.atan(best);
        acc += mode === 'svf' ? Math.sin(Math.max(0, gamma)) : (Math.PI / 2 - gamma);
      }
      out[j * W + i] = mode === 'svf' ? 1 - acc / N : (acc / N) * 180 / Math.PI;
    }
  }
  return { out, R, N };
}
/** Sky-view factor (0–1) as a grey picture (dark = enclosed: ditches, pits). */
export function skyViewFactor(d, { radius = 10, directions = 16 } = {}) {
  const { out, R, N } = horizonScan(d, { radius, dirs: directions, mode: 'svf' }), [lo, hi] = percentiles(out);
  return stretchTo(d, out, lo, hi, `Sky-view factor: ${N} directions, search radius ${radius} m (${R} cells); grey stretch ${lo.toFixed(3)}–${hi.toFixed(3)} (dark = enclosed). ${REFERENCES.svf} ${REFERENCES.rvt}`);
}
/** Positive or negative openness (degrees) as a grey picture. */
export function openness(d, { radius = 10, directions = 16, negative = false } = {}) {
  const { out, R, N } = horizonScan(d, { radius, dirs: directions, sign: negative ? -1 : 1, mode: 'open' }), [lo, hi] = percentiles(out);
  return stretchTo(d, out, lo, hi, `${negative ? 'Negative' : 'Positive'} openness: ${N} directions, search radius ${radius} m (${R} cells); ${lo.toFixed(1)}°–${hi.toFixed(1)}° (${negative ? 'dark = ridges and walls' : 'dark = ditches and pits'}). ${REFERENCES.open} ${REFERENCES.rvt}`);
}
/** Simple local relief model: DEM minus its mean over a (2R+1)² window; grey 128 = no relief. */
export function localRelief(d, { radius = 10 } = {}) {
  const { width: W, height: H, values: v } = d, R = radiusCells(d, radius);
  // integral images of the heights and of the count of cells with data (a mean that ignores holes)
  const S = new Float64Array((W + 1) * (H + 1)), C = new Float64Array((W + 1) * (H + 1));
  for (let j = 0; j < H; j++) {
    let rs = 0, rc = 0;
    for (let i = 0; i < W; i++) { const z = v[j * W + i], ok = Number.isFinite(z); rs += ok ? z : 0; rc += ok ? 1 : 0; S[(j + 1) * (W + 1) + i + 1] = S[j * (W + 1) + i + 1] + rs; C[(j + 1) * (W + 1) + i + 1] = C[j * (W + 1) + i + 1] + rc; }
    if (j % 32 === 0) prog(0.4 * j / H, 'Averaging the surface');
  }
  const out = new Float32Array(W * H).fill(NaN);
  for (let j = 0; j < H; j++) {
    if (j % 32 === 0) prog(0.4 + 0.5 * j / H, 'Taking the average away');
    for (let i = 0; i < W; i++) {
      const z = v[j * W + i]; if (!Number.isFinite(z)) continue;
      const i0 = Math.max(0, i - R), i1 = Math.min(W, i + R + 1), j0 = Math.max(0, j - R), j1 = Math.min(H, j + R + 1);
      const n = C[j1 * (W + 1) + i1] - C[j0 * (W + 1) + i1] - C[j1 * (W + 1) + i0] + C[j0 * (W + 1) + i0];
      const s = S[j1 * (W + 1) + i1] - S[j0 * (W + 1) + i1] - S[j1 * (W + 1) + i0] + S[j0 * (W + 1) + i0];
      out[j * W + i] = z - s / n;
    }
  }
  const [lo, hi] = percentiles(out), m = Math.max(Math.abs(lo), Math.abs(hi)) || 1;
  return stretchTo(d, out, -m, m, `Simple local relief model: DEM minus its average over ${2 * R + 1} × ${2 * R + 1} cells (radius ${radius} m); grey = no relief, white up to +${m.toFixed(2)} m, black down to −${m.toFixed(2)} m. ${REFERENCES.lrm} ${REFERENCES.rvt}`);
}

// ---- VAT and combined VAT ------------------------------------------------------------------------------------------------
// Visualization for Archaeological Topography (Kokalj & Somrak 2019): four layers blended from the bottom up into one picture:
//   hillshade (normal, 100%)  ->  slope (luminosity, 50%)  ->  positive openness (overlay, 50%)  ->  sky-view factor (multiply, 25%)
// General-terrain stretches: slope 0-50 deg, openness 68-93 deg, SVF 0.7-1.0 (the values of RVT's published "VAT - Archaeological" combination),
// radius 5 m, 16 directions. Flat-terrain stretches (Kokalj & Somrak 2019): slope 0-35 deg, openness 85-92 deg, SVF 0.95-1.0, radius 10 m with
// the nearest 4 m ignored, and a low sun (10 deg, the manual's advice for flat ground; adjustable). Slope is drawn dark = steep, as in RVT.
// Combined VAT (CVAT) = the general and the flat result blended; RVT's documentation says they are blended but gives no weights, so equal
// weights (50 % / 50 %) are the default here, as in RVT's own combined layers, and the weight is a setting.
export const VAT_SETTINGS = {
  general: { radius: 5, minRadius: 0, sunEl: 35, slope: [0, 50], open: [68, 93], svf: [0.7, 1.0] },
  // steep: not an RVT preset. Built from the two pieces of advice for steep ground: slope clip about 60 deg (Kokalj & Somrak 2019) and sun elevation about 45 deg (RVT manual); the rest as general terrain.
  steep: { radius: 5, minRadius: 0, sunEl: 45, slope: [0, 60], open: [68, 93], svf: [0.7, 1.0] },
  flat: { radius: 10, minRadius: 4, sunEl: 10, slope: [0, 35], open: [85, 92], svf: [0.95, 1.0] },
};
const lin = (v, lo, hi) => Math.min(1, Math.max(0, (v - lo) / ((hi - lo) || 1)));
const BLEND = {                                          // grey values 0..1: base (below) and top (above), opacity o
  normal: (b, t, o) => b + (t - b) * o,
  multiply: (b, t, o) => b + (b * t - b) * o,
  overlay: (b, t, o) => { const r = b < 0.5 ? 2 * b * t : 1 - 2 * (1 - b) * (1 - t); return b + (r - b) * o; },
  luminosity: (b, t, o) => b + (t - b) * o,              // on grey images the luminosity of the top replaces the base's
};
function hillshadeGrid(d, azimuth, altitude, zFactor = 1) {
  const { width: W, height: H, values: v } = d, dx = (d.bbox[2] - d.bbox[0]) / W, dy = (d.bbox[3] - d.bbox[1]) / H, out = new Float32Array(W * H).fill(NaN);
  const zen = (90 - altitude) * Math.PI / 180, az = azimuth * Math.PI / 180, cz = Math.cos(zen), sz = Math.sin(zen);
  const g = (i, j, c) => { const q = v[Math.min(H - 1, Math.max(0, j)) * W + Math.min(W - 1, Math.max(0, i))]; return Number.isFinite(q) ? q : c; };
  for (let j = 0; j < H; j++) {
    if (j % 32 === 0) prog(j / H, 'Shading');
    for (let i = 0; i < W; i++) {
      const c = v[j * W + i]; if (!Number.isFinite(c)) continue;
      const a = g(i - 1, j - 1, c), b = g(i, j - 1, c), cc = g(i + 1, j - 1, c), dd = g(i - 1, j, c), f = g(i + 1, j, c), gg = g(i - 1, j + 1, c), h = g(i, j + 1, c), ii = g(i + 1, j + 1, c);
      const dzdx = ((cc + 2 * f + ii) - (a + 2 * dd + gg)) / (8 * dx) * zFactor, dzdy = ((a + 2 * b + cc) - (gg + 2 * h + ii)) / (8 * dy) * zFactor;
      const sl = Math.atan(Math.hypot(dzdx, dzdy)), asp = (dzdx === 0 && dzdy === 0) ? 0 : Math.atan2(-dzdx, -dzdy);
      out[j * W + i] = Math.max(0, cz * Math.cos(sl) + sz * Math.sin(sl) * Math.cos(az - asp));
    }
  }
  return out;
}
function slopeGrid(d) {
  const { width: W, height: H, values: v } = d, dx = (d.bbox[2] - d.bbox[0]) / W, dy = (d.bbox[3] - d.bbox[1]) / H, out = new Float32Array(W * H).fill(NaN);
  const g = (i, j, c) => { const q = v[Math.min(H - 1, Math.max(0, j)) * W + Math.min(W - 1, Math.max(0, i))]; return Number.isFinite(q) ? q : c; };
  for (let j = 0; j < H; j++) {
    if (j % 32 === 0) prog(j / H, 'Slope');
    for (let i = 0; i < W; i++) {
      const c = v[j * W + i]; if (!Number.isFinite(c)) continue;
      const a = g(i - 1, j - 1, c), b = g(i, j - 1, c), cc = g(i + 1, j - 1, c), dd = g(i - 1, j, c), f = g(i + 1, j, c), gg = g(i - 1, j + 1, c), h = g(i, j + 1, c), ii = g(i + 1, j + 1, c);
      out[j * W + i] = Math.atan(Math.hypot(((cc + 2 * f + ii) - (a + 2 * dd + gg)) / (8 * dx), ((a + 2 * b + cc) - (gg + 2 * h + ii)) / (8 * dy))) * 180 / Math.PI;
    }
  }
  return out;
}
/** One VAT as a grey grid 0..1 (NaN where the DEM has no data). `terrain` is 'general' or 'flat'; overrides: radius, minRadius, sunEl. */
function vatGrid(d, terrain, { azimuth = 315, directions = 16, radius, minRadius, sunEl, zFactor = 1 } = {}, a = 0, b = 1) {
  const S = VAT_SETTINGS[terrain], rad = radius ?? S.radius, rad0 = minRadius ?? S.minRadius, sun = sunEl ?? S.sunEl, n = d.width * d.height;
  const w = b - a;
  stage(a, a + w * 0.05); const hs = hillshadeGrid(d, azimuth, sun, zFactor);
  stage(a + w * 0.05, a + w * 0.12); const sl = slopeGrid(d);
  stage(a + w * 0.12, a + w * 0.55); const op = horizonScan(d, { radius: rad, dirs: directions, mode: 'open', minRadius: rad0 }).out;
  stage(a + w * 0.55, a + w * 0.98); const sv = horizonScan(d, { radius: rad, dirs: directions, mode: 'svf', minRadius: rad0 }).out;
  const out = new Float32Array(n).fill(NaN);
  for (let k = 0; k < n; k++) {
    if (!Number.isFinite(hs[k])) continue;
    let g = hs[k];                                                                    // base: hillshade (normal, 100 %)
    g = BLEND.luminosity(g, 1 - lin(sl[k], S.slope[0], S.slope[1]), 0.5);           // slope, dark = steep
    g = BLEND.overlay(g, lin(op[k], S.open[0], S.open[1]), 0.5);                    // positive openness
    g = BLEND.multiply(g, lin(sv[k], S.svf[0], S.svf[1]), 0.25);                    // sky-view factor
    out[k] = g;
  }
  return out;
}
const greyPicture = (d, grid, note) => {
  const n = d.width * d.height, rgba = new Uint8ClampedArray(n * 4);
  for (let k = 0; k < n; k++) { const v = grid[k]; if (!Number.isFinite(v)) continue; const g = Math.round(255 * Math.min(1, Math.max(0, v))); rgba[k * 4] = rgba[k * 4 + 1] = rgba[k * 4 + 2] = g; rgba[k * 4 + 3] = 255; }
  return { kind: 'image', rgba, width: d.width, height: d.height, bbox: [...d.bbox], notes: [note] };
};
const VAT_NOTE = (S) => `layers from the bottom: hillshade (normal 100%), slope ${S.slope[0]}-${S.slope[1]} deg (luminosity 50%), positive openness ${S.open[0]}-${S.open[1]} deg (overlay 50%), sky-view factor ${S.svf[0]}-${S.svf[1]} (multiply 25%); radius ${S.radius} m${S.minRadius ? ` (nearest ${S.minRadius} m ignored)` : ''}, sun ${S.sunEl} deg`;
/** VAT: terrain 'general' (default) or 'flat'. */
export function vat(d, { terrain = 'general', azimuth = 315, directions = 16, sunEl, radius, minRadius } = {}) {
  const S = { ...VAT_SETTINGS[terrain], ...(radius ? { radius } : {}), ...(minRadius !== undefined ? { minRadius } : {}), ...(sunEl ? { sunEl } : {}) };
  const g = vatGrid(d, terrain, { azimuth, directions, radius, minRadius, sunEl });
  return greyPicture(d, g, `Visualization for Archaeological Topography (VAT), ${terrain} terrain${terrain === 'steep' ? ' (not an RVT preset: slope clip 60 deg and sun 45 deg as advised for steep ground, the rest as general terrain)' : ''}: ${VAT_NOTE(S)}. ${REFERENCES.vat} ${REFERENCES.rvt}`);
}
/** Combined VAT: the general and flat results blended; weightFlat 0..1 (default 0.5). */
export function cvat(d, { azimuth = 315, directions = 16, weightFlat = 0.5 } = {}) {
  const gen = vatGrid(d, 'general', { azimuth, directions }, 0, 0.5), flat = vatGrid(d, 'flat', { azimuth, directions }, 0.5, 0.98), n = d.width * d.height, out = new Float32Array(n).fill(NaN);
  const w = Math.min(1, Math.max(0, weightFlat));
  for (let k = 0; k < n; k++) if (Number.isFinite(gen[k]) && Number.isFinite(flat[k])) out[k] = BLEND.normal(gen[k], flat[k], w);
  return greyPicture(d, out, `Combined VAT (CVAT): the general-terrain VAT (${VAT_NOTE(VAT_SETTINGS.general)}) blended with the flat-terrain VAT (${VAT_NOTE(VAT_SETTINGS.flat)}), flat weighted ${Math.round(w * 100)}% (RVT states no weights; equal weights by default). ${REFERENCES.vat} ${REFERENCES.rvt}`);
}
