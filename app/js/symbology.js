// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Symbology: how a database layer (or query, or bulk-finds layer) is coloured.
//
// A style lives in the project file with its layer (q.style), so it saves and reopens:
//   { mode: 'single' | 'categories' | 'graduated',
//     field,                     // column used by categories / graduated
//     classes: [ { value | min,max, label, color, visible, count } ],
//     rules: { "stone disc": "#8c8c8c", ... }   // starting colours: value CONTAINS text
//     ramp, nClasses, method,    // graduated: colour ramp, number of classes, method (see BREAK_METHODS)
//     interval, breaks,          // method 'defined' (class width) / 'manual' (typed break values)
//     opacity, fill }            // 0..1; fill polygons as well as outlines
// Each class has a visibility tick box (like QGIS's legend), so one category can be
// switched off without a query.

export const PALETTE = ['#e8593c', '#1d4ed8', '#16a34a', '#a855f7', '#f59e0b', '#0891b2', '#db2777',
                        '#65a30d', '#7c2d12', '#475569', '#ea580c', '#4f46e5', '#059669', '#be123c',
                        '#ca8a04', '#0e7490', '#9333ea', '#15803d', '#b91c1c', '#334155'];

// Sequential ramps (light -> dark) for graduated colours and bulk-finds maps.
export const RAMPS = {
  'Yellow-red':   ['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#f03b20', '#bd0026'],
  'Blues':        ['#eff3ff', '#c6dbef', '#9ecae1', '#6baed6', '#3182bd', '#08519c'],
  'Greens':       ['#edf8e9', '#c7e9c0', '#a1d99b', '#74c476', '#31a354', '#006d2c'],
  'Purples':      ['#f2f0f7', '#dadaeb', '#bcbddc', '#9e9ac8', '#756bb1', '#54278f'],
  'Terracotta':   ['#fbe9df', '#f4c7ae', '#e9a07d', '#d9774f', '#b5562d', '#7f3317'],
  'Greys':        ['#f7f7f7', '#d9d9d9', '#bdbdbd', '#969696', '#636363', '#252525'],
};

// Colour palettes for a DEM's height colours (Symbology -> pick the raster). Each is a list of [position 0..1, colour].
//  Terrain  = the original green -> sand -> brown -> white relief colours of this program.
//  Viridis, Magma, Inferno, Plasma, Cividis = the perceptually even matplotlib palettes (van der Walt & Smith, CC0; Cividis: Nunez et al. 2018),
//    with their well-known anchor colours; the colours between are interpolated, so they match the originals closely but not exactly.
//  Turbo = Google's rainbow replacement (Mikhailov 2019, Apache-2.0), same anchor-colour approach.
//  Spectral = ColorBrewer RdYlBu (Brewer, Apache-2.0), blue (low) to red (high); Cool-warm = Moreland's diverging blue-grey-red (2009).
//  The six ramps above (Yellow-red ... Greys) are the ones used for graduated colours.
// See docs/SOURCES.md; the anchor colours are marked there as not yet compared with the original tables.
const even = (hexes) => hexes.map((h, i) => [i / (hexes.length - 1), h]);
export const DEM_PALETTES = {
  'Terrain':   [[0, '#4a8c4d'], [0.35, '#d9cc73'], [0.7, '#9e734d'], [1, '#f7f7f7']],
  'Viridis':   even(['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725']),
  'Magma':     even(['#000004', '#3b0f70', '#8c2981', '#de4968', '#fe9f6d', '#fcfdbf']),
  'Inferno':   even(['#000004', '#420a68', '#932667', '#dd513a', '#fca50a', '#fcffa4']),
  'Plasma':    even(['#0d0887', '#7e03a8', '#cc4778', '#f89540', '#f0f921']),
  'Cividis':   even(['#00204d', '#31446b', '#666970', '#958f78', '#cbba69', '#ffea46']),
  'Turbo':     even(['#30123b', '#4662d7', '#36aafa', '#1ae4b6', '#72fe5e', '#c7ef34', '#faba39', '#f66b19', '#cb2a04', '#7a0403']),
  'Spectral':  even(['#2c7bb6', '#abd9e9', '#ffffbf', '#fdae61', '#d7191c']),
  'Cool-warm': even(['#3b4cc0', '#8db0fe', '#dddddd', '#f4987a', '#b40426']),
  ...Object.fromEntries(Object.entries(RAMPS).map(([k, v]) => [k, even(v)])),
};
export const DEM_PALETTE_NAMES = Object.keys(DEM_PALETTES);
/** Colour [r, g, b] (0..1) of a DEM at t in [0, 1] (0 = lowest) for a palette name; `reverse` turns the palette round. */
export function demColor(name, t, reverse = false) {
  const stops = DEM_PALETTES[name] || DEM_PALETTES.Terrain;
  t = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)); if (reverse) t = 1 - t;
  let k = 1; while (k < stops.length - 1 && t > stops[k][0]) k++;
  const [t0, h0] = stops[k - 1], [t1, h1] = stops[k], u = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0;
  const a = hex(h0), b = hex(h1);
  return a.map((v, i) => (v + (b[i] - v) * u) / 255);
}
/** CSS gradient of a palette, for previews. */
export function demGradientCss(name, reverse = false) {
  return `linear-gradient(90deg,${Array.from({ length: 13 }, (_, i) => { const c = demColor(name, i / 12, reverse); return `rgb(${c.map(v => Math.round(v * 255)).join(',')})`; }).join(',')})`;
}

export function defaultStyle(color) {
  return { mode: 'single', field: null, classes: [], rules: {}, ramp: 'Yellow-red', nClasses: 5,
           method: 'quantile', opacity: 1, fill: false, color };
}

/** Colour from the starting rules: the first rule whose text the value contains. */
function ruleColor(rules, value) {
  const v = String(value ?? '').toLowerCase();
  for (const [text, color] of Object.entries(rules || {})) {
    if (v && v.includes(text.toLowerCase())) return color;
  }
  return null;
}

/** Interpolate a ramp at t in [0, 1]. */
export function rampColor(name, t) {
  const r = RAMPS[name] || RAMPS['Yellow-red'];
  const x = Math.max(0, Math.min(1, t)) * (r.length - 1);
  const i = Math.min(r.length - 2, Math.floor(x)), f = x - i;
  const a = hex(r[i]), b = hex(r[i + 1]);
  return '#' + a.map((v, k) => Math.round(v + (b[k] - v) * f).toString(16).padStart(2, '0')).join('');
}
const hex = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

/** (Re)build the classes of a style from the layer's records (array of property objects).
 *  Keeps the colour and visibility of classes that already exist (so re-classifying after
 *  new data arrives doesn't undo the user's choices). */
export function classify(style, records) {
  const old = new Map((style.classes || []).map(c => [c.value ?? `${c.min}-${c.max}`, c]));
  if (style.mode === 'categories' && style.field) {
    const counts = new Map();
    for (const p of records) {
      const v = p?.[style.field];
      const k = v === null || v === undefined || v === '' ? '' : String(v);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    let i = 0;
    style.classes = [...counts.entries()]
      .sort((a, b) => (a[0] === '') - (b[0] === '') || b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([value, count]) => {
        const prev = old.get(value);
        const color = prev?.color || ruleColor(style.rules, value) ||
                      (value === '' ? '#9ca3af' : PALETTE[i++ % PALETTE.length]);
        return { value, label: value === '' ? '(no value)' : value, color, visible: prev?.visible ?? true, count,
                 ...(prev?.image ? { image: prev.image } : {}) };
      });
  } else if (style.mode === 'graduated' && style.field) {
    const vals = records.map(p => Number(p?.[style.field])).filter(Number.isFinite).sort((a, b) => a - b);
    style.classes = graduatedClasses(vals, style.nClasses || 5, style.method, style.ramp, { interval: style.interval, breaks: style.breaks })
      .map(c => ({ ...c, visible: old.get(`${c.min}-${c.max}`)?.visible ?? true,
                   ...(old.get(`${c.min}-${c.max}`)?.image ? { image: old.get(`${c.min}-${c.max}`).image } : {}) }));
  } else {
    style.classes = [];
  }
  return style;
}

/** Natural breaks (Fisher-Jenks): the classes that make the values inside each class as alike as
 *  possible (smallest total squared deviation from the class means). `sorted` ascending; returns the k+1 edges.
 *  Long lists are thinned to ~800 evenly spaced values first (the cost grows with the square of the length). */
export function jenksBreaks(sorted, k) {
  let d = sorted;
  if (d.length > 800) d = Array.from({ length: 800 }, (_, i) => sorted[Math.round(i * (sorted.length - 1) / 799)]);
  const n = d.length; k = Math.min(k, new Set(d).size);
  if (k < 2) return [d[0], d[n - 1]];
  const lower = Array.from({ length: n + 1 }, () => new Array(k + 1).fill(0));
  const vari = Array.from({ length: n + 1 }, () => new Array(k + 1).fill(Infinity));
  for (let i = 1; i <= k; i++) { lower[1][i] = 1; vari[1][i] = 0; }
  for (let l = 2; l <= n; l++) {
    let sum = 0, sum2 = 0, w = 0;
    for (let m = 1; m <= l; m++) {
      const i3 = l - m + 1, v = d[i3 - 1];
      w++; sum += v; sum2 += v * v;
      const variance = sum2 - (sum * sum) / w, i4 = i3 - 1;
      if (i4 !== 0) for (let j = 2; j <= k; j++) {
        if (vari[l][j] >= variance + vari[i4][j - 1]) { lower[l][j] = i3; vari[l][j] = variance + vari[i4][j - 1]; }
      }
    }
    lower[l][1] = 1; vari[l][1] = sum2 - (sum * sum) / w;
  }
  const edges = new Array(k + 1); edges[k] = d[n - 1]; edges[0] = d[0];
  let kk = n;
  for (let j = k; j >= 2; j--) { const id = lower[kk][j] - 2; edges[j - 1] = d[Math.max(0, lower[kk][j] - 1)]; kk = lower[kk][j] - 1; }
  return edges;
}

/** The ways of choosing class breaks offered in Symbology. */
export const BREAK_METHODS = {
  quantile: 'Quantiles (same number of features per class)',
  equal: 'Equal intervals (same width)',
  jenks: 'Natural breaks (Jenks: groups of similar values)',
  stddev: 'Standard deviations (distance from the mean)',
  defined: 'Defined interval (a class width you choose)',
  geometric: 'Geometric intervals (for skewed values)',
  manual: 'Manual (type the break values)',
};

/** Class edges for sorted values. method: quantile | equal | jenks | stddev | defined | geometric | manual.
 *  opts.interval (defined), opts.breaks (manual: the values you typed; the lowest / highest value are added
 *  so every feature is in a class). */
export function classBreaks(sorted, n, method = 'quantile', opts = {}) {
  const lo = sorted[0], hi = sorted[sorted.length - 1];
  let b = [];
  if (lo === hi) return [lo, hi];
  if (method === 'equal') for (let i = 0; i <= n; i++) b.push(lo + (hi - lo) * i / n);
  else if (method === 'jenks') {
    b = jenksBreaks(sorted, n);
    // an outlier that Jenks puts in a class of its own (e.g. a single 100 above a group ending at 55) keeps that class
    const alone = b.length > 2 && b[b.length - 1] === b[b.length - 2];
    b = b.filter((x, i) => i === 0 || x !== b[i - 1]);
    if (alone) b.push(hi);
    return b;
  }
  else if (method === 'geometric' && lo > 0) for (let i = 0; i <= n; i++) b.push(lo * Math.pow(hi / lo, i / n));
  else if (method === 'defined' && opts.interval > 0) {
    let step = opts.interval; while ((hi - lo) / step > 30) step *= 2;      // never more than 30 classes
    b.push(lo); for (let v = Math.floor(lo / step) * step + step; v < hi; v += step) if (v > lo) b.push(v); b.push(hi);
  } else if (method === 'stddev') {
    const m = sorted.reduce((t, v) => t + v, 0) / sorted.length, sd = Math.sqrt(sorted.reduce((t, v) => t + (v - m) * (v - m), 0) / sorted.length) || 1;
    b.push(lo); for (let i = Math.ceil((lo - m) / sd); i <= Math.floor((hi - m) / sd); i++) { const v = m + i * sd; if (v > lo && v < hi) b.push(v); } b.push(hi);
  } else if (method === 'manual' && opts.breaks?.length) {
    b = [...opts.breaks].filter(Number.isFinite).sort((x, y) => x - y);
    if (b[0] > lo) b.unshift(lo); if (b[b.length - 1] < hi) b.push(hi);
  } else for (let i = 0; i <= n; i++) b.push(sorted[Math.min(sorted.length - 1, Math.round((sorted.length - 1) * i / n))]);
  return [...new Set(b)];
}

/** Classes (with colours and counts) from sorted values. See classBreaks for the methods. */
export function graduatedClasses(sorted, n, method = 'quantile', ramp = 'Yellow-red', opts = {}) {
  if (!sorted.length) return [];
  let breaks = classBreaks(sorted, n, method, opts);
  if (breaks.length === 1) breaks.push(breaks[0]);
  const out = [];
  for (let i = 0; i + 1 < breaks.length; i++) {
    const t = breaks.length > 2 ? i / (breaks.length - 2) : 1;
    const min = breaks[i], max = breaks[i + 1];
    out.push({ min, max, color: rampColor(ramp, 0.15 + 0.85 * t), label: `${fmtNum(min)} – ${fmtNum(max)}`,
               count: sorted.filter(v => v >= min && (i + 2 === breaks.length ? v <= max : v < max)).length });
  }
  return out;
}
/** Ready-made class breaks (saved styles) from specialists. Classes are [min, max); the colours run from background to anomaly.
 *  Soil lead and copper: breaks in ppm from the metals specialist (the values are read as ppm; use the multiplier of the table if yours are in another unit). */
const SOIL_COLORS = ['#a6d96a', '#fee08b', '#fdae61', '#f46d43', '#d73027', '#7f0000'];
export const BREAK_PRESETS = {
  pb: { name: 'Lead (Pb) in soil, ppm: background to anomaly', match: /(^|[^a-z])(pb|lead)([^a-z]|$)/i, edges: [0, 100, 250, 500, 1000, 5000, Infinity], colors: SOIL_COLORS,
        labels: ['background', 'moderately enriched', 'elevated', 'strongly elevated', 'very strong anomaly', 'extreme anomaly'] },
  cu: { name: 'Copper (Cu) in soil, ppm: background to anomaly', match: /(^|[^a-z])(cu|copper)([^a-z]|$)/i, edges: [0, 100, 250, 500, 1000, 5000, Infinity], colors: SOIL_COLORS,
        labels: ['background', 'slightly enriched', 'elevated', 'strongly elevated', 'very strong anomaly', 'extreme anomaly'] },
  // No specialist limits needed: the classes come from the values themselves (see localBackgroundClasses).
  local: { name: "Local background: how far above this site's own typical level", match: /(?!)/, dynamic: true, colors: SOIL_COLORS,
           zEdges: [-1, 1, 2, 3, 4], labels: ['below typical', 'typical', 'slightly above typical', 'clearly above typical', 'strongly above typical', 'outlier'] },
};
/** The preset that suits a column name ("Pb", "Pb_ppm", "Copper"), or null. */
export const presetFor = (name) => Object.keys(BREAK_PRESETS).find(k => BREAK_PRESETS[k].match.test(String(name ?? ''))) || null;
/** Classes of a preset for the (sorted) values: every class is kept, also an empty one, so the scale reads the same on every map. */
export function presetClasses(sorted, key) {
  const P = BREAK_PRESETS[key]; if (!P) return [];
  if (P.dynamic) return localBackgroundClasses(sorted, P);
  return P.labels.map((l, i) => {
    const min = P.edges[i], max = P.edges[i + 1];
    const range = i === 0 ? `<${fmtNum(max)}` : !Number.isFinite(max) ? `≥${fmtNum(min)}` : `${fmtNum(min)}–${fmtNum(max)}`;
    return { min, max, color: P.colors[i], label: `${range} ppm · ${l}`, count: sorted.filter(v => v >= min && v < max).length };
  });
}
/** "Local background": the typical level is the median of the logged values, the spread is the robust (MAD) standard deviation, and the
 *  edges lie at typical ± 1, 2, 3, 4 spreads (in log space, so the steps are multiples, as geochemical data usually behave).
 *  Uses only the values of this map, so it reads "high for this site", not "high for soil in general". */
export function localBackgroundClasses(sorted, P) {
  const lg = sorted.filter(v => v > 0).map(Math.log).sort((a, b) => a - b), q = (a, f) => a.length ? a[Math.min(a.length - 1, Math.floor(f * (a.length - 1) + 0.5))] : 0;
  const med = q(lg, 0.5), dev = lg.map(v => Math.abs(v - med)).sort((a, b) => a - b);
  let sd = 1.4826 * q(dev, 0.5);
  if (!(sd > 1e-6)) { const m = lg.reduce((a, b) => a + b, 0) / (lg.length || 1); sd = Math.sqrt(lg.reduce((a, b) => a + (b - m) ** 2, 0) / (lg.length || 1)) || 0.1; }
  const edges = [-Infinity, ...P.zEdges.map(z => Math.exp(med + z * sd)), Infinity];
  const typ = Math.exp(med);
  return P.labels.map((l, i) => {
    const min = edges[i], max = edges[i + 1];
    const range = i === 0 ? `<${fmtNum(max)}` : !Number.isFinite(max) ? `≥${fmtNum(min)}` : `${fmtNum(min)}–${fmtNum(max)}`;
    return { min, max, color: P.colors[i], label: `${range} · ${l}${i === 1 ? ` (median ${fmtNum(typ)})` : ''}`, count: sorted.filter(v => v >= min && v < max).length };
  });
}
export const fmtNum = (v) => Math.abs(v) >= 100 || Number.isInteger(v) ? String(Math.round(v * 10) / 10) : v.toFixed(2);

/** Colour of one record, or null if its class is switched off. */
export function colorOf(style, props, fallback) {
  if (!style || style.mode === 'single' || !style.classes?.length) return style?.color || fallback;
  if (style.mode === 'categories') {
    const v = props?.[style.field];
    const k = v === null || v === undefined || v === '' ? '' : String(v);
    const c = style.classes.find(x => x.value === k);
    if (!c) return ruleColor(style.rules, k) || '#9ca3af';      // value not seen when classified
    return c.visible ? c.color : null;
  }
  const v = Number(props?.[style.field]);
  if (!Number.isFinite(v)) return null;
  const cs = style.classes;
  for (let i = 0; i < cs.length; i++) {
    if (v >= cs[i].min && (v < cs[i].max || i === cs.length - 1)) return cs[i].visible ? cs[i].color : null;
  }
  return null;
}

/** Picture symbol of a record (as in ArcGIS Pro's picture markers): the image chosen for its
 *  class (categories / graduated), or for the whole layer (single symbol); null = sphere.
 *  Images are stored in the project as small data URLs (see pictureFromFile). */
export function imageOf(style, props) {
  if (!style) return null;
  if (style.mode === 'single' || !style.classes?.length) return style.image || null;
  if (style.mode === 'categories') {
    const v = props?.[style.field];
    const k = v === null || v === undefined || v === '' ? '' : String(v);
    return style.classes.find(x => x.value === k)?.image || null;
  }
  const v = Number(props?.[style.field]);
  if (!Number.isFinite(v)) return null;
  const cs = style.classes;
  for (let i = 0; i < cs.length; i++) if (v >= cs[i].min && (v < cs[i].max || i === cs.length - 1)) return cs[i].image || null;
  return null;
}

/** Read an image file chosen as a picture symbol and keep a small copy: scaled so its longer
 *  side is at most `max` px, as a PNG data URL (transparency kept). A symbol is drawn a few
 *  dozen pixels wide, so a 128 px copy is sharp and keeps the project file small. */
export async function pictureFromFile(file, max = 128) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c.toDataURL('image/png');
}
