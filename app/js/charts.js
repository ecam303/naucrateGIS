// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Charts for the bulk-finds results: a box plot per context (soil chemistry readings) and pie
// charts per context (bone taxa, fabrics, any split). Pure canvas drawing, no DOM state: the
// caller gives a canvas and the numbers, and gets the picture back (and can save it as PNG).
import { T } from './profile.js';                       // the words of this project (context, find, sub-unit)


const FONT = '"Segoe UI", system-ui, sans-serif';

export const quantile = (sorted, q) => {
  if (!sorted.length) return null;
  const p = (sorted.length - 1) * q, i = Math.floor(p), f = p - i;
  return sorted[i] + (sorted[Math.min(i + 1, sorted.length - 1)] - sorted[i]) * f;
};

/** Five-number summary with Tukey whiskers: the whiskers reach the furthest reading within 1.5 × the box
 *  height of the box; readings beyond are drawn as dots. */
export function boxStats(vals) {
  const v = vals.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const q1 = quantile(v, 0.25), med = quantile(v, 0.5), q3 = quantile(v, 0.75), iqr = q3 - q1;
  const lo = v.find(x => x >= q1 - 1.5 * iqr), hi = [...v].reverse().find(x => x <= q3 + 1.5 * iqr);
  return { n: v.length, min: v[0], max: v[v.length - 1], q1, med, q3, lo, hi, out: v.filter(x => x < lo || x > hi) };
}

/** Round tick values over [a, b]. */
export function niceTicks(a, b, n = 6) {
  if (!(b > a)) return [a];
  const raw = (b - a) / n, k = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / k, step = (f >= 5 ? 10 : f >= 2 ? 5 : f >= 1 ? 2 : 1) * k;
  const out = []; for (let t = Math.ceil(a / step) * step; t <= b + step * 1e-9; t += step) out.push(+t.toPrecision(12));
  return out;
}
const fmt = (v) => Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-GB') : Math.abs(v) >= 100 ? String(Math.round(v)) : String(+v.toPrecision(3));

/** Look of the next drawings, set by the Charts tab: { title, sub, fontScale, family, bg ('#fff' | null for transparent), ink }. */
let STYLE = {};
export const withStyle = (st, fn) => { const old = STYLE; STYLE = st || {}; try { return fn(); } finally { STYLE = old; } };
const sub = (t) => STYLE.sub != null && STYLE.sub !== '' ? STYLE.sub : t;
let SCALE = null;
/** Draw with a fixed pixel scale (e.g. 3 for a sharp picture to put on a layout page) instead of the screen's. */
export const withScale = (k, fn) => { SCALE = k; try { return fn(); } finally { SCALE = null; } };
function prep(canvas, w, h) {
  const dpr = SCALE || window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
  canvas.__hits = [];                                       // hover regions { x, y, w, h | cx, cy, r, a0, a1, text } filled by the drawing functions
  const c = canvas.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  if (STYLE.bg !== null) { c.fillStyle = STYLE.bg || '#ffffff'; c.fillRect(0, 0, w, h); }
  c.textBaseline = 'middle';
  const k = STYLE.fontScale || 1, fam = STYLE.family;                   // text size and typeface apply to everything drawn here
  if (k !== 1 || fam) {
    const d = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'font');
    Object.defineProperty(c, 'font', { configurable: true, get() { return d.get.call(c); },
      set(v) { let f = String(v).replace(/(\d+(?:\.\d+)?)px/, (_, n) => `${+(n * k).toFixed(1)}px`); if (fam) f = f.replace(/px .*$/, `px ${fam}`); d.set.call(c, f); } });
  }
  return c;
}

/**
 * Box plot, one row per context.
 * groups: [{ label, vals: [numbers], bdl? }]; opts: { title, unit, log, color }.
 * With `log`, the scale is logarithmic (readings of 0 or below are left out of the picture and counted).
 */
export function drawBoxPlot(canvas, groups, { title = '', unit = '', log = false, color = '#2a6f97' } = {}) {
  const rows = groups.map(g => ({ ...g, st: boxStats(log ? g.vals.filter(v => v > 0) : g.vals), dropped: log ? g.vals.filter(v => !(v > 0)).length : 0 })).filter(g => g.st);
  const rowH = 30, left = 150, right = 70, top = 54, bottom = 52, W = 860, H = top + bottom + Math.max(1, rows.length) * rowH;
  const c = prep(canvas, W, H);
  c.fillStyle = '#1f1f1d'; c.font = `600 15px ${FONT}`; c.textAlign = 'left'; c.fillText(STYLE.title != null && STYLE.title !== '' ? STYLE.title : title, 16, 22);
  c.fillStyle = '#5f5d56'; c.font = `12px ${FONT}`; c.fillText(sub(`${rows.length} ${rows.length === 1 ? T.context : T.contexts}${unit ? ` · ${unit}` : ''}${log ? ' · log scale' : ''}`), 16, 40);
  if (!rows.length) { c.fillStyle = '#6f6e68'; c.font = `13px ${FONT}`; c.fillText('No readings to draw.', left, top + 20); return { rows: 0 }; }
  const all = rows.flatMap(g => [g.st.lo, g.st.hi, ...g.st.out]);
  let a = Math.min(...all), b = Math.max(...all);
  if (log) { a = Math.floor(Math.log10(a)); b = Math.ceil(Math.log10(b)); if (a === b) b = a + 1; } else { const pad = (b - a) * 0.04 || 1; a = a >= 0 && a - pad < 0 ? 0 : a - pad; b += pad; }
  const XX = (v) => left + (((log ? Math.log10(v) : v) - a) / (b - a)) * (W - left - right);
  const ticks = log ? Array.from({ length: b - a + 1 }, (_, i) => Math.pow(10, a + i)) : niceTicks(a, b);
  c.strokeStyle = '#e4e2da'; c.fillStyle = '#6f6e68'; c.font = `11px ${FONT}`; c.textAlign = 'center'; c.lineWidth = 1;
  for (const t of ticks) { const x = XX(t); c.beginPath(); c.moveTo(x, top - 6); c.lineTo(x, H - bottom + 4); c.stroke(); c.fillText(fmt(t), x, H - bottom + 18); }
  rows.forEach((g, i) => {
    const y = top + i * rowH + rowH / 2, s = g.st, bh = 14;
    c.fillStyle = '#1f1f1d'; c.font = `12px ${FONT}`; c.textAlign = 'right'; c.fillText(String(g.label).slice(0, 22), left - 10, y);
    c.strokeStyle = '#1f1f1d'; c.lineWidth = 1.3;
    c.beginPath(); c.moveTo(XX(s.lo), y); c.lineTo(XX(s.hi), y); c.moveTo(XX(s.lo), y - 5); c.lineTo(XX(s.lo), y + 5); c.moveTo(XX(s.hi), y - 5); c.lineTo(XX(s.hi), y + 5); c.stroke();
    const bw = Math.max(2, XX(s.q3) - XX(s.q1));
    c.fillStyle = color; c.globalAlpha = 0.55; c.fillRect(XX(s.q1), y - bh / 2, bw, bh); c.globalAlpha = 1; c.strokeRect(XX(s.q1), y - bh / 2, bw, bh);
    c.lineWidth = 2.6; c.beginPath(); c.moveTo(XX(s.med), y - bh / 2); c.lineTo(XX(s.med), y + bh / 2); c.stroke();
    c.fillStyle = '#d62828'; for (const o of s.out) { c.beginPath(); c.arc(XX(o), y, 2.6, 0, 7); c.fill(); }
    c.fillStyle = '#6f6e68'; c.font = `11px ${FONT}`; c.textAlign = 'left'; c.fillText(`n=${s.n}${g.dropped ? ` (+${g.dropped} ≤ 0)` : ''}${g.bdl ? ` · ${g.bdl} <det.` : ''}`, W - right + 6, y);
  });
  c.fillStyle = '#5f5d56'; c.font = `12px ${FONT}`; c.textAlign = 'left';
  c.fillText('Box = the middle half of the readings · thick line = median · bars = the rest, except the red dots (unusual readings)', 16, H - 12);
  return { rows: rows.length };
}

/**
 * Pie charts, one per context, in a grid, with a first pie for everything together and one legend.
 * groups: [{ label, cats: [[name, value]] }]; colorOf(name) → colour.
 */
export function drawPies(canvas, groups, colorOf, { title = '', unit = '', cols = 4, minShare = 0.03 } = {}) {
  const total = new Map();
  for (const g of groups) for (const [k, v] of g.cats) total.set(k, (total.get(k) || 0) + v);
  const all = { label: 'All together', cats: [...total.entries()], all: true };
  const cells = [all, ...groups.filter(g => g.cats.some(([, v]) => v > 0))];
  const names = [...total.entries()].sort((x, y) => y[1] - x[1]).map(([k]) => k);
  const pLab = names.map(k => `${String(k).slice(0, 22)}  (${fmt(total.get(k))})`), cellW = 190, cellH = 190, legW = legendWidth(pLab), top = 56, W = cols * cellW + legW + 30, rows = Math.ceil(cells.length / cols);
  const H = Math.max(top + rows * cellH + 30, top + legendHeight(names.length) + 24);
  const c = prep(canvas, W, H);
  c.fillStyle = '#1f1f1d'; c.font = `600 15px ${FONT}`; c.textAlign = 'left'; c.fillText(STYLE.title != null && STYLE.title !== '' ? STYLE.title : title, 16, 22);
  c.fillStyle = '#5f5d56'; c.font = `12px ${FONT}`; c.fillText(sub(`${groups.length} ${groups.length === 1 ? T.context : T.contexts}${unit ? ` · ${unit}` : ''} · slice = share of the ${T.context}'s total (labelled when 3 % or more)`), 16, 40);
  cells.forEach((g, i) => {
    const cx = 16 + (i % cols) * cellW + cellW / 2, cy = top + Math.floor(i / cols) * cellH + 80, r = 66;
    const sum = g.cats.reduce((s, [, v]) => s + Math.max(0, v), 0);
    let ang = -Math.PI / 2;
    c.lineWidth = 1.5; c.strokeStyle = '#fff';
    for (const [k, v] of [...g.cats].sort((x, y) => y[1] - x[1])) {
      if (!(v > 0)) continue;
      const da = (v / sum) * Math.PI * 2;
      c.fillStyle = colorOf(k); c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, r, ang, ang + da); c.closePath(); c.fill();
      canvas.__hits.push({ cx, cy, r, a0: ang, a1: ang + da, kind: String(k), count: v, total: sum, unit: g.label, color: colorOf(k) });
      if (g.cats.length > 1) c.stroke();
      if (v / sum >= minShare && da < Math.PI * 2 - 1e-6) {
        const mid = ang + da / 2; c.fillStyle = '#fff'; c.font = `bold 11px ${FONT}`; c.textAlign = 'center';
        if (v / sum >= 0.08) c.fillText(`${Math.round(100 * v / sum)}%`, cx + Math.cos(mid) * r * 0.62, cy + Math.sin(mid) * r * 0.62);
      }
      ang += da;
    }
    c.fillStyle = g.all ? '#1f1f1d' : '#2c2c2a'; c.font = `${g.all ? 600 : 400} 12px ${FONT}`; c.textAlign = 'center';
    c.fillText(String(g.label).slice(0, 24), cx, cy + r + 16); c.fillStyle = '#6f6e68'; c.font = `11px ${FONT}`; c.fillText(`total ${fmt(sum)}`, cx, cy + r + 31);
  });
  legendBlock(c, names.map((k, i) => ({ label: pLab[i], color: colorOf(k) })), W, H, { top: top - 2, bottom: 30 });
  return { pies: cells.length };
}

/** Horizontal bars, one per context, for a diversity index (or any single number per context).
 *  rows: [{ label, value, n, small }]; `small` (fewer than ~30 counted) is drawn hatched-light so it is not over-read. */
export function drawBars(canvas, rows, { title = '', unit = '', color = '#2a6f97', max = null, fmt = (v) => v.toFixed(2) } = {}) {
  const rowH = 26, left = 150, right = 90, top = 54, bottom = 30, W = 860, H = top + bottom + Math.max(1, rows.length) * rowH;
  const c = prep(canvas, W, H);
  c.fillStyle = '#1f1f1d'; c.font = `600 15px ${FONT}`; c.textAlign = 'left'; c.fillText(STYLE.title != null && STYLE.title !== '' ? STYLE.title : title, 16, 22);
  c.fillStyle = '#5f5d56'; c.font = `12px ${FONT}`; c.fillText(sub(`${rows.length} ${rows.length === 1 ? T.context : T.contexts}${unit ? ` · ${unit}` : ''}`), 16, 40);
  if (!rows.length) { c.fillStyle = '#6f6e68'; c.font = `13px ${FONT}`; c.fillText('Nothing to draw.', left, top + 20); return { rows: 0 }; }
  const hi = max ?? Math.max(...rows.map(r => r.value), 1e-9), plotW = W - left - right;
  rows.forEach((r, i) => {
    const y = top + i * rowH, w = Math.max(1, (r.value / hi) * plotW);
    c.fillStyle = '#1f1f1d'; c.font = `12px ${FONT}`; c.textAlign = 'right'; c.fillText(r.label, left - 10, y + 17);
    c.fillStyle = r.small ? '#b9cbd8' : color; c.fillRect(left, y + 4, w, rowH - 9);
    canvas.__hits.push({ x: left, y: y + 4, w, h: rowH - 9, plain: `${r.label}: ${fmt(r.value)} (n=${r.n})${r.small ? ' · fewer than 30 counted: read with care' : ''}` });
    c.fillStyle = '#5f5d56'; c.textAlign = 'left'; c.fillText(`${fmt(r.value)}  (n=${r.n})`, left + w + 6, y + 17);
  });
  c.strokeStyle = '#8a8880'; c.beginPath(); c.moveTo(left, top); c.lineTo(left, top + rows.length * rowH); c.stroke();
  c.fillStyle = '#6f6e68'; c.textAlign = 'left'; c.fillText('Light bars: fewer than 30 counted, read with care.', left, H - 10);
  return { rows: rows.length };
}

// ---------------------------------------------------------------------------------------------
// Statistics for assemblages (counts per kind). All of them are computed from the counts shown.
// ---------------------------------------------------------------------------------------------

/** Expected number of kinds in a random subsample of m finds from an assemblage with these counts
 *  (Hurlbert's rarefaction): E[S_m] = Σ [1 − C(N−Nᵢ, m) / C(N, m)]. Lets samples of different size be compared. */
export function rarefy(counts, m) {
  const N = counts.reduce((a, b) => a + b, 0);
  if (m >= N) return counts.filter(x => x > 0).length;
  let e = 0;
  for (const ni of counts) {
    if (!(ni > 0)) continue;
    if (N - ni < m) { e += 1; continue; }
    let lr = 0;                                         // ln [ C(N−ni, m) / C(N, m) ] = Σ_{j=0..m−1} ln((N−ni−j) / (N−j))
    for (let j = 0; j < m; j++) lr += Math.log((N - ni - j) / (N - j));
    e += 1 - Math.exp(lr);
  }
  return e;
}

function lnGamma(x) {                                    // Lanczos approximation
  const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t);
  let ser = 1.000000000190015; for (const c of g) ser += c / ++y;
  return -t + Math.log(2.5066282746310005 * ser / x);
}
/** Upper tail of the chi-square distribution: the p-value for statistic x with df degrees of freedom. */
export function chiSqP(x, df) {
  if (!(x > 0) || !(df > 0)) return 1;
  const a = df / 2, xx = x / 2;
  if (xx < a + 1) {                                      // series for the lower regularised gamma P
    let sum = 1 / a, term = sum; for (let n = 1; n < 500; n++) { term *= xx / (a + n); sum += term; if (Math.abs(term) < Math.abs(sum) * 1e-12) break; }
    return Math.max(0, 1 - sum * Math.exp(-xx + a * Math.log(xx) - lnGamma(a)));
  }
  let b = xx + 1 - a, c = 1e300, d = 1 / b, h = d;       // continued fraction for Q
  for (let i = 1; i < 500; i++) { const an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300; c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-12) break; }
  return Math.min(1, Math.exp(-xx + a * Math.log(xx) - lnGamma(a)) * h);
}
/** Chi-square test of independence for a table (rows × cols of counts). Returns the statistic, df, p, Cramér's V,
 *  expected counts, standardised residuals, and how many cells expect fewer than 5 (the test is unreliable then). */
export function chiSquare(tab) {
  const R = tab.length, C = R ? tab[0].length : 0, rs = tab.map(r => r.reduce((a, b) => a + b, 0));
  const cs = Array.from({ length: C }, (_, j) => tab.reduce((a, r) => a + r[j], 0)), N = rs.reduce((a, b) => a + b, 0);
  if (R < 2 || C < 2 || !N) return null;
  const exp = tab.map((r, i) => r.map((_, j) => rs[i] * cs[j] / N));
  let x2 = 0, low = 0;
  const res = tab.map((r, i) => r.map((o, j) => { const e = exp[i][j]; if (e > 0) x2 += (o - e) ** 2 / e; if (e < 5) low++; return e > 0 ? (o - e) / Math.sqrt(e * (1 - rs[i] / N) * (1 - cs[j] / N) || 1e-9) : 0; }));
  const df = (R - 1) * (C - 1);
  return { x2, df, p: chiSqP(x2, df), v: Math.sqrt(x2 / (N * Math.min(R - 1, C - 1))), exp, res, N, low, cells: R * C };
}

// ---------------------------------------------------------------------------------------------
// More charts for assemblages
// ---------------------------------------------------------------------------------------------

/** Where the legend goes: STYLE.legend = { pos: 'tr' (top right, default) | 'mr' | 'br' | 'none', dx, dy } (dx, dy: pixels dragged by hand). */
const LEG = { box: null };
const textW = (texts, px) => { const c = document.createElement('canvas').getContext('2d'); c.font = `${px * (STYLE.fontScale || 1)}px ${STYLE.family || FONT}`; return Math.ceil(Math.max(0, ...texts.map(t => c.measureText(String(t)).width))); };
const LEG_COL = 22, legRow = () => 19 * Math.max(1, STYLE.fontScale || 1);
const legCols = (n) => Math.max(1, Math.ceil(n / LEG_COL));
/** Width of the legend block for these labels (0 when hidden), to leave room for it at the right of the picture.
 *  Every kind is listed; a long list runs on into further columns (22 rows each) rather than being cut off. */
const legendWidth = (labels) => (STYLE.legend?.pos === 'none' || !labels.length) ? 0 : legCols(labels.length) * (18 + textW(labels, 11) + 16) - 2;
const legendHeight = (n) => Math.min(n, Math.ceil(n / legCols(n))) * legRow() + 16;
/** Draw the legend (entries: [{ label, color }]) in the right-hand margin, top right unless moved; remembers its box for dragging. */
const legendBlock = (c, entries, W, H, { top = 54, bottom = 40 } = {}) => {
  LEG.box = null;
  const lg = STYLE.legend || {}, pos = lg.pos || 'tr';
  if (pos === 'none' || !entries.length) return;
  const row = legRow(), cols = legCols(entries.length), per = Math.ceil(entries.length / cols), colW = (18 + textW(entries.map(e => e.label), 11) + 16);
  const w = legendWidth(entries.map(e => e.label)), h = legendHeight(entries.length);
  let x = W - w - 8, y = top + 8;
  if (pos === 'mr') y = Math.max(y, (top + H - bottom - h) / 2 + 8);
  if (pos === 'br') y = Math.max(y, H - bottom - h + 8);
  x += lg.dx || 0; y += lg.dy || 0;
  c.font = `11px ${FONT}`; c.textAlign = 'left';
  entries.forEach((e, i) => { const cx = x + Math.floor(i / per) * colW, cy = y + (i % per) * row; c.fillStyle = e.color; c.fillRect(cx, cy - 6, 12, 12); c.fillStyle = '#1f1f1d'; c.fillText(e.label, cx + 18, cy); });
  LEG.box = { x: x - 6, y: y - 12, w: w + 6, h };
};
/** Where the legend ended up on the last drawing (picture pixels), so the Charts tab can let you drag it. */
export const legendBox = () => LEG.box;

/** 100 % stacked horizontal bars, one per unit: the make-up of each assemblage.
 *  rows: [{ label, cats: [[kind, count]], total }]; kinds listed in `order` keep their order and colours. */
export function drawStacked(canvas, rows, order, colorOf, { title = '', unit = '' } = {}) {
  const nTxt = rows.map(r => `n=${fmt(r.total)}`), nW = textW(nTxt, 12) + 16, legW = legendWidth(order), plotW0 = 600;
  const grouped = rows.some(r => r.group), rowH = 28, left = 150 + (grouped ? 52 : 0), right = nW + legW + 12, top = 54, bottom = 40, W = left + plotW0 + right, H = Math.max(top + bottom + rows.length * rowH, top + legendHeight(order.length) + 24);
  const c = prep(canvas, W, H);
  c.fillStyle = '#1f1f1d'; c.font = `600 15px ${FONT}`; c.textAlign = 'left'; c.fillText(STYLE.title != null && STYLE.title !== '' ? STYLE.title : title, 16, 22);
  c.fillStyle = '#5f5d56'; c.font = `12px ${FONT}`; c.fillText(sub(`${rows.length} unit${rows.length === 1 ? '' : 's'}${unit ? ` · ${unit}` : ''} · bar = 100 % of what was counted; n at the right`), 16, 40);
  if (!rows.length) { c.fillStyle = '#6f6e68'; c.font = `13px ${FONT}`; c.fillText('Nothing to draw.', left, top + 20); return { rows: 0 }; }
  const plotW = W - left - right;
  c.strokeStyle = '#e4e2da'; c.fillStyle = '#6f6e68'; c.font = `11px ${FONT}`; c.textAlign = 'center';
  for (const t of [0, 25, 50, 75, 100]) { const x = left + plotW * t / 100; c.beginPath(); c.moveTo(x, top - 4); c.lineTo(x, top + rows.length * rowH); c.stroke(); c.fillText(`${t}%`, x, top + rows.length * rowH + 14); }
  if (grouped) {                                       // group names (areas) rotated at the left, dashed line between groups
    let g0 = 0;
    for (let i = 1; i <= rows.length; i++) {
      if (i < rows.length && (rows[i].group || '') === (rows[g0].group || '')) continue;
      const y0 = top + g0 * rowH, y1 = top + i * rowH, name = rows[g0].group || '';
      if (name) {
        c.save(); c.translate(22, (y0 + y1) / 2); c.rotate(-Math.PI / 2); c.fillStyle = '#3a3a37'; c.textAlign = 'center';
        let px = 15; c.font = `${px}px ${FONT}`; while (px > 9 && c.measureText(name).width > (y1 - y0) - 8) { px--; c.font = `${px}px ${FONT}`; }
        c.fillText(name, 0, 0); c.restore();
      }
      if (i < rows.length) { c.save(); c.strokeStyle = '#555'; c.setLineDash([7, 4]); c.beginPath(); c.moveTo(6, y1 - 1); c.lineTo(left + plotW0, y1 - 1); c.stroke(); c.restore(); }
      g0 = i;
    }
  }
  rows.forEach((r, i) => {
    const y = top + i * rowH, m = new Map(r.cats); let x = left;
    c.fillStyle = '#1f1f1d'; c.font = `12px ${FONT}`; c.textAlign = 'right'; c.fillText(r.label, left - 10, y + rowH / 2);
    for (const k of order) { const v = m.get(k) || 0; if (!(v > 0)) continue; const w = plotW * v / r.total; c.fillStyle = colorOf(k); c.fillRect(x, y + 3, w, rowH - 7);
      canvas.__hits.push({ x, y: y + 3, w, h: rowH - 7, kind: String(k), count: v, total: r.total, unit: r.label, area: r.group || '', color: colorOf(k) }); x += w; }
    c.fillStyle = '#5f5d56'; c.textAlign = 'left'; c.fillText(`n=${fmt(r.total)}`, left + plotW + 8, y + rowH / 2);
  });
  legendBlock(c, order.map(k => ({ label: String(k), color: colorOf(k) })), W, H, { top, bottom });
  return { rows: rows.length };
}

/** Grouped bars: kinds along the bottom, one coloured bar per group (trench, area, context) showing its share in %.
 *  groups: [{ label, cats: Map, total }]; kinds: names along the axis. */
export function drawGrouped(canvas, groups, kinds, colorOfGroup, { title = '', unit = '' } = {}) {
  const gLab = groups.map(g => `${g.label.slice(0, 22)}  (n=${fmt(g.total)})`), right = legendWidth(gLab) + 24;
  const left = 56, top = 54, bottom = 110, plotH = 300, W = Math.max(760, left + right + kinds.length * (groups.length * 16 + 22)), H = Math.max(top + plotH + bottom, top + legendHeight(groups.length) + 24);
  const c = prep(canvas, W, H);
  c.fillStyle = '#1f1f1d'; c.font = `600 15px ${FONT}`; c.textAlign = 'left'; c.fillText(STYLE.title != null && STYLE.title !== '' ? STYLE.title : title, 16, 22);
  c.fillStyle = '#5f5d56'; c.font = `12px ${FONT}`; c.fillText(sub(`${groups.length} group${groups.length === 1 ? '' : 's'}${unit ? ` · ${unit}` : ''} · height = share of the group's own total (%)`), 16, 40);
  if (!groups.length || !kinds.length) { c.fillStyle = '#6f6e68'; c.font = `13px ${FONT}`; c.fillText('Nothing to draw.', left, top + 20); return { rows: 0 }; }
  const share = (g, k) => g.total > 0 ? 100 * (g.cats.get(k) || 0) / g.total : 0;
  const hi = Math.max(5, ...groups.flatMap(g => kinds.map(k => share(g, k)))), ticks = niceTicks(0, hi, 5), top2 = ticks[ticks.length - 1] || hi;
  const Y = (v) => top + plotH - plotH * v / top2, slot = (W - left - right) / kinds.length, bw = Math.min(26, (slot - 10) / groups.length);
  c.strokeStyle = '#e4e2da'; c.fillStyle = '#6f6e68'; c.font = `11px ${FONT}`; c.textAlign = 'right';
  for (const t of ticks) { c.beginPath(); c.moveTo(left, Y(t)); c.lineTo(W - right, Y(t)); c.stroke(); c.fillText(`${t}%`, left - 6, Y(t)); }
  kinds.forEach((k, i) => {
    const x0 = left + i * slot + (slot - bw * groups.length) / 2;
    groups.forEach((g, j) => { c.fillStyle = colorOfGroup(g.label); c.fillRect(x0 + j * bw, Y(share(g, k)), bw - 1, top + plotH - Y(share(g, k)));
      const cnt = g.cats.get(k) || 0; if (cnt > 0) canvas.__hits.push({ x: x0 + j * bw, y: Y(share(g, k)), w: bw - 1, h: top + plotH - Y(share(g, k)), kind: String(k), count: cnt, total: g.total, unit: g.label, color: colorOfGroup(g.label) }); });
    c.save(); c.translate(left + i * slot + slot / 2, top + plotH + 10); c.rotate(-Math.PI / 4); c.fillStyle = '#1f1f1d'; c.textAlign = 'right'; c.font = `11px ${FONT}`; c.fillText(String(k).slice(0, 22), 0, 0); c.restore();
  });
  legendBlock(c, groups.map((g, j) => ({ label: gLab[j], color: colorOfGroup(g.label) })), W, H, { top, bottom });
  return { rows: groups.length };
}

/** Lines, e.g. rarefaction curves: series [{ label, color, pts: [[x, y]], endMark }]. */
export function drawLines(canvas, series, { title = '', unit = '', xLabel = '', yLabel = '' } = {}) {
  const sLab = series.map(s => `${s.label.slice(0, 22)}  (n=${fmt(s.pts.length ? s.pts[s.pts.length - 1][0] : 0)})`), right = legendWidth(sLab) + 24;
  const left = 60, top = 54, bottom = 56, pw = 650, W = left + pw + right, H = Math.max(460, top + bottom + legendHeight(series.length)), ph = H - top - bottom;
  const c = prep(canvas, W, H);
  c.fillStyle = '#1f1f1d'; c.font = `600 15px ${FONT}`; c.textAlign = 'left'; c.fillText(STYLE.title != null && STYLE.title !== '' ? STYLE.title : title, 16, 22);
  c.fillStyle = '#5f5d56'; c.font = `12px ${FONT}`; c.fillText(sub(unit), 16, 40);
  const pts = series.flatMap(s => s.pts); if (!pts.length) { c.fillStyle = '#6f6e68'; c.font = `13px ${FONT}`; c.fillText('Nothing to draw.', left, top + 20); return { rows: 0 }; }
  const xs = niceTicks(0, Math.max(...pts.map(p => p[0])), 6), ys = niceTicks(0, Math.max(...pts.map(p => p[1])), 5), X1 = xs[xs.length - 1], Y1 = ys[ys.length - 1];
  const X = (v) => left + pw * v / X1, Y = (v) => top + ph - ph * v / Y1;
  c.strokeStyle = '#e4e2da'; c.fillStyle = '#6f6e68'; c.font = `11px ${FONT}`; c.textAlign = 'right';
  for (const t of ys) { c.beginPath(); c.moveTo(left, Y(t)); c.lineTo(left + pw, Y(t)); c.stroke(); c.fillText(fmt(t), left - 6, Y(t)); }
  c.textAlign = 'center'; for (const t of xs) { c.beginPath(); c.moveTo(X(t), top); c.lineTo(X(t), top + ph); c.stroke(); c.fillText(fmt(t), X(t), top + ph + 14); }
  c.fillStyle = '#1f1f1d'; c.font = `12px ${FONT}`; c.fillText(xLabel, left + pw / 2, H - 12);
  c.save(); c.translate(16, top + ph / 2); c.rotate(-Math.PI / 2); c.fillText(yLabel, 0, 0); c.restore();
  series.forEach((s, i) => {
    c.strokeStyle = s.color; c.lineWidth = 2; c.beginPath(); s.pts.forEach(([x, y], k) => k ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))); c.stroke();
    const e = s.pts[s.pts.length - 1]; c.fillStyle = s.color; c.beginPath(); c.arc(X(e[0]), Y(e[1]), 3.5, 0, 7); c.fill();
  });
  legendBlock(c, series.map((s, i) => ({ label: sLab[i], color: s.color })), W, H, { top, bottom });
  return { rows: series.length };
}

/** Cross-tabulation as a heat map: counts in the cells; colour = standardised residual (red: more than chance expects,
 *  blue: fewer). tab: { rows: [names], cols: [names], counts: [[n]], res: [[z]] }. */
export function drawHeat(canvas, t, { title = '', unit = '' } = {}) {
  const cw = 64, rh = 26, left = 150, top = 120, W = Math.max(640, left + t.cols.length * cw + 40), H = top + t.rows.length * rh + 50;
  const c = prep(canvas, W, H);
  c.fillStyle = '#1f1f1d'; c.font = `600 15px ${FONT}`; c.textAlign = 'left'; c.fillText(STYLE.title != null && STYLE.title !== '' ? STYLE.title : title, 16, 22);
  c.fillStyle = '#5f5d56'; c.font = `12px ${FONT}`; c.fillText(sub(`${unit} · number in each cell = count · red = more than chance expects, blue = fewer`), 16, 40);
  t.cols.forEach((k, j) => { c.save(); c.translate(left + j * cw + cw / 2, top - 8); c.rotate(-Math.PI / 4); c.fillStyle = '#1f1f1d'; c.font = `11px ${FONT}`; c.textAlign = 'left'; c.fillText(String(k).slice(0, 20), 0, 0); c.restore(); });
  t.rows.forEach((r, i) => {
    c.fillStyle = '#1f1f1d'; c.font = `12px ${FONT}`; c.textAlign = 'right'; c.fillText(String(r).slice(0, 22), left - 8, top + i * rh + rh / 2);
    t.cols.forEach((_, j) => {
      const z = Math.max(-4, Math.min(4, t.res?.[i]?.[j] || 0)), a = Math.abs(z) / 4;
      c.fillStyle = z >= 0 ? `rgba(196,70,50,${a * 0.85})` : `rgba(50,110,180,${a * 0.85})`; c.fillRect(left + j * cw, top + i * rh, cw - 1, rh - 1);
      c.strokeStyle = '#ece9e1'; c.strokeRect(left + j * cw, top + i * rh, cw - 1, rh - 1);
      const n = t.counts[i][j]; if (n > 0) { c.fillStyle = '#1f1f1d'; c.font = `11px ${FONT}`; c.textAlign = 'center'; c.fillText(fmt(n), left + j * cw + cw / 2, top + i * rh + rh / 2); }
    });
  });
  return { rows: t.rows.length };
}
