// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Raster information panel: what a loaded raster actually is (size, cell size, extent, coordinate system, heights, gaps) and a histogram.
// Statistics are over every cell for rasters up to ~4 million cells and over an even sample beyond that (said in the panel).
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v, d = 2) => !Number.isFinite(v) ? '–' : Math.abs(v) >= 1e6 ? v.toExponential(3) : Math.abs(v) >= 1000 ? v.toLocaleString('en', { maximumFractionDigits: 1 }) : (+v.toFixed(d)).toString();

/** Numbers about a DEM (kind 'dem') or a picture (kind 'image'). */
export function rasterStats(d, bins = 24) {
  const W = d.width, H = d.height, n = W * H, cx = (d.bbox[2] - d.bbox[0]) / W, cy = (d.bbox[3] - d.bbox[1]) / H;
  const out = { kind: d.kind, width: W, height: H, cells: n, cellX: cx, cellY: cy, areaM2: Math.abs((d.bbox[2] - d.bbox[0]) * (d.bbox[3] - d.bbox[1])), bbox: [...d.bbox], epsg: d.epsg || null };
  if (d.srcWidth) { out.srcWidth = d.srcWidth; out.srcHeight = d.srcHeight; }
  const step = Math.max(1, Math.floor(n / 4e6)); out.sampled = step > 1;
  if (d.kind === 'dem') {
    let cnt = 0, nodata = 0, sum = 0, sum2 = 0, lo = Infinity, hi = -Infinity;
    const sample = [];
    for (let k = 0; k < n; k += step) { const z = d.values[k]; if (!Number.isFinite(z)) { nodata++; continue; } cnt++; sum += z; sum2 += z * z; if (z < lo) lo = z; if (z > hi) hi = z; sample.push(z); }
    out.valid = cnt; out.nodata = nodata; out.nodataPct = (cnt + nodata) ? 100 * nodata / (cnt + nodata) : 0; out.min = lo; out.max = hi;
    out.mean = cnt ? sum / cnt : NaN; out.std = cnt ? Math.sqrt(Math.max(0, sum2 / cnt - (sum / cnt) ** 2)) : NaN;
    sample.sort((a, b) => a - b);
    const q = (p) => sample.length ? sample[Math.min(sample.length - 1, Math.floor(sample.length * p))] : NaN;
    out.p02 = q(0.02); out.median = q(0.5); out.p98 = q(0.98);
    const h = new Array(bins).fill(0), span = (hi - lo) || 1; for (const z of sample) h[Math.min(bins - 1, Math.floor((z - lo) / span * bins))]++;
    out.hist = h; out.histLo = lo; out.histHi = hi;
  } else {
    let transparent = 0; const lum = new Array(bins).fill(0);
    for (let k = 0; k < n; k += step) { const a = d.rgba[k * 4 + 3]; if (!a) { transparent++; continue; } lum[Math.min(bins - 1, Math.floor((0.299 * d.rgba[k * 4] + 0.587 * d.rgba[k * 4 + 1] + 0.114 * d.rgba[k * 4 + 2]) / 256 * bins))]++; }
    const seen = Math.ceil(n / step); out.transparent = transparent; out.transparentPct = 100 * transparent / seen; out.hist = lum; out.histLo = 0; out.histHi = 255; out.valid = seen - transparent;
  }
  return out;
}
/** A histogram as an inline SVG: bars for how many cells have each height (or brightness). */
export function histogramSVG(st, w = 280, h = 70) {
  const m = Math.max(1, ...st.hist), bw = w / st.hist.length;
  return `<svg viewBox="0 0 ${w} ${h + 16}" width="100%" role="img" aria-label="histogram">${st.hist.map((c, i) => { const bh = Math.round(h * c / m); return `<rect x="${(i * bw).toFixed(1)}" y="${h - bh}" width="${(bw - 1).toFixed(1)}" height="${bh}" fill="currentColor" opacity=".55"/>`; }).join('')}
    <line x1="0" y1="${h}" x2="${w}" y2="${h}" stroke="currentColor" opacity=".6"/><text x="0" y="${h + 12}" font-size="10" fill="currentColor">${esc(fmt(st.histLo))}</text><text x="${w}" y="${h + 12}" font-size="10" text-anchor="end" fill="currentColor">${esc(fmt(st.histHi))}${st.kind === 'dem' ? ' m' : ''}</text></svg>`;
}
/** The panel: a table of facts, the histogram and, in plain words, how to read it. */
export function rasterInfoHTML(r, d, { projectCrs = null } = {}) {
  const st = rasterStats(d), cell = Math.abs(st.cellX - st.cellY) < 1e-6 * st.cellX ? fmt(st.cellX, 3) + ' m' : `${fmt(st.cellX, 3)} × ${fmt(st.cellY, 3)} m`;
  const rows = [
    ['Type', st.kind === 'dem' ? 'DEM (heights)' : 'Picture (colours)'],
    ['Size', `${st.width.toLocaleString()} × ${st.height.toLocaleString()} cells (${(st.cells / 1e6).toFixed(2)} million)${st.srcWidth && st.srcWidth > st.width ? `; the file has ${st.srcWidth.toLocaleString()} × ${st.srcHeight.toLocaleString()}, shown reduced` : ''}`],
    ['Cell size', cell],
    ['Covers', `${fmt(st.bbox[2] - st.bbox[0], 1)} × ${fmt(st.bbox[3] - st.bbox[1], 1)} m (${fmt(st.areaM2 / 10000, 3)} ha)`],
    ['Extent E', `${fmt(st.bbox[0], 1)} to ${fmt(st.bbox[2], 1)}`], ['Extent N', `${fmt(st.bbox[1], 1)} to ${fmt(st.bbox[3], 1)}`],
    ['Coordinate system', st.epsg ? `EPSG:${st.epsg}` : projectCrs ? `not stated; used as the project's (EPSG:${projectCrs})` : 'not stated'],
  ];
  if (st.kind === 'dem') rows.push(['Heights', `lowest ${fmt(st.min)} · highest ${fmt(st.max)} · mean ${fmt(st.mean)} · median ${fmt(st.median)} m`], ['Spread', `standard deviation ${fmt(st.std)} m; 2% of cells are below ${fmt(st.p02)} m and 2% above ${fmt(st.p98)} m`],
    ['No data', `${st.nodata.toLocaleString()} cells (${fmt(st.nodataPct, 1)}%)`]);
  else rows.push(['Transparent', `${fmt(st.transparentPct, 1)}% of the cells`]);
  if (r?.derived) rows.push(['Made by', `${esc(r.derived.op)} (a recipe kept in the project: it is worked out again when the project opens)`]);
  if (d?.notes?.length) rows.push(['Method and citation', esc(d.notes.join(' '))]);
  if (r?.rel || r?.name) rows.push(['File', esc(r.rel || r.name)]);
  const note = st.kind === 'dem' ? 'The bars show how many cells lie at each height, from lowest to highest. A tall bar is a height many cells share (a floor, a terrace); a long flat tail on one side is a few very high or very low cells.' : 'The bars show how many pixels are dark (left) to bright (right).';
  return `<div class="ri"><table class="vtable ri-t">${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`).join('')}</table>
    ${histogramSVG(st)}<div class="muted small">${note}${st.sampled ? ' Numbers are from an even sample of the cells (the raster is large).' : ''}</div></div>`;
}
