// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// The Correlations tab. First package: SOIL CHEMISTRY AND FINDS.
//
//   Measurements  a table of the project (Data → Tables…): one row per soil sample with an ASU, context or trench, optional
//                 coordinates and elevation, and one numeric column per element (pXRF, ICP, phosphate...).
//   Finds         the database finds (any [bulk.*] source: special finds, pottery by shape, bone, stone...) or a table.
//   Units         samples and finds are both put into the same units (a context, a trench or an area); a sample or find
//                 that cannot be placed is reported, not silently dropped.
//
//   Four questions (the statistics are in corr.js):
//     Where is it high?                   ranked units, the "high" threshold, a plan map when the samples have coordinates
//     What finds go with high values?     high units against the rest: share of each kind of find, Mann-Whitney + Fisher
//     Everything against everything       Spearman heat map, every element × every kind of find, corrected for many tests
//     Does it change with height?         element against elevation, rank correlation and a running median
//
// What to keep in mind (also written on screen): finds counts grow with the amount of soil dug, so the default measure is the
// SHARE of each kind in a unit's finds; many tests at once produce lucky "hits", so q-values (Benjamini-Hochberg) are shown;
// neighbouring samples resemble each other, so a "significant" result describes this sample, not every place on the site.
import * as S from './corr.js';
import { chartSources, dbUnits, place, unitKey } from './chartstab.js';

import { T } from './profile.js';                       // the words of this project (context, find, sub-unit)
let D = null, el = null, built = false, run = 0, last = null;
const KEEP = ['tb', 'idCol', 'trCol', 'xCol', 'yCol', 'zCol', 'elems', 'level', 'agg', 'bdl', 'fsrc', 'src', 'cat', 'ftb', 'fgrp', 'ftr', 'fcat', 'minFinds', 'minUnits', 'measure', 'hi', 'view', 'elem', 'trench'];
const st = { tb: null, idCol: null, trCol: '', xCol: '', yCol: '', zCol: '', elems: [], level: 'context', agg: 'median', bdl: 'blank',
  fsrc: 'db', src: null, cat: null, ftb: null, fgrp: null, ftr: '', fcat: null, minFinds: 1, minUnits: 3, measure: 'share',
  hi: { kind: 'quartile', value: 0 }, view: 'where', elem: null, trench: '' };

let built2 = false;
export function initCorr(deps) { D = deps; el = document.getElementById('corr'); }
export const corrState = () => ({ ...st, last: last && { units: last.units?.length, kinds: last.kinds?.length, placed: last.placed } });

const layer = () => D.project();
const tables = () => (D.tables ? D.tables() : []);
const tbl = (id) => tables().find(t => t.id === id) || null;
const num = (v) => { const x = Number(String(v ?? '').trim().replace(',', '.')); return String(v ?? '').trim() !== '' && Number.isFinite(x) ? x : null; };
const natural = (x, y) => String(x).localeCompare(String(y), undefined, { numeric: true });
const fmt = (v, d = 3) => !Number.isFinite(v) ? '–' : Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-GB') : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(d);
const pfmt = (p) => !Number.isFinite(p) ? '–' : p < 0.001 ? '<0.001' : p.toFixed(3);
const save = () => { const o = {}; for (const k of KEEP) o[k] = st[k]; if (layer()) { layer().corr = o; D.markDirty(); } };
function restore() { const o = layer()?.corr; if (o && typeof o === 'object') for (const k of KEEP) if (o[k] !== undefined) st[k] = o[k]; }

export function showCorrTab(on) {
  if (!el) return;
  el.hidden = !on; if (!on) return;
  if (!built) { built = true; restore(); el.innerHTML = `<div class="gal-list ch-left" id="co-left"></div>
    <div class="gal-view ch-main"><div id="co-note" class="small muted ch-note"></div><canvas id="co-c1" class="ch-canvas"></canvas><canvas id="co-c2" class="ch-canvas" hidden></canvas></div>
    <div class="gal-info ch-right" id="co-right"></div>`; }
  refresh();
}

// ---------------------------------------------------------------------------------------------
// Choices (left)
// ---------------------------------------------------------------------------------------------
const ID_LIKE = /^(id|uuid|asu|context|ctx|trench|sample|sample_?id|sample_?no|bag|sf|x|y|z|e|n|east(ing)?|north(ing)?|elev(ation)?|height|alt(itude)?|lat(itude)?|lon(gitude)?|depth|no|number|date|year|row|index)$/i;
function defaults() {
  const ts = tables();
  if (!ts.some(t => t.id === st.tb)) { st.tb = ts.find(t => /soil|chem|xrf|icp|phosph|geochem/i.test(t.name))?.id || ts[0]?.id || null; st.idCol = st.elems = null; }
  const t = tbl(st.tb); if (!t) { st.elems = []; st.allElems = []; st.elem = null; return; }
  const names = t.columns.map(c => c.name), pick = (re) => names.find(n => re.test(n));
  if (!names.includes(st.idCol)) {
    st.idCol = pick(/^asu$|asu.?uuid|asu_?id|^link$/i) || pick(/context.?uuid|ctx.?uuid/i) || pick(/context|ctx/i) || pick(/sample|id$/i) || (t.key || [])[0] || names[0];
    st.trCol = pick(/^trench/i) || ''; st.xCol = pick(/^(x|east(ing)?|e)$/i) || ''; st.yCol = pick(/^(y|north(ing)?|n)$/i) || ''; st.zCol = pick(/^(z|elev(ation)?|height|alt(itude)?)$/i) || ''; st.elems = null;
  }
  const isNum = (c) => { const i = names.indexOf(c.name); let ok = 0, tot = 0; for (const r of t.rows.slice(0, 300)) { const v = String(r[i] ?? '').trim(); if (v === '') continue; tot++; if (num(v) !== null || /^</.test(v)) ok++; } return tot >= 3 && ok / tot >= 0.8; };
  const cand = t.columns.filter(c => !ID_LIKE.test(c.name) && ![st.idCol, st.trCol, st.xCol, st.yCol, st.zCol].includes(c.name) && isNum(c)).map(c => c.name);
  if (!Array.isArray(st.elems) || !st.elems.some(e => names.includes(e))) st.elems = cand.slice(0, 40);
  st.elems = st.elems.filter(e => names.includes(e));
  st.allElems = cand;
  if (!st.elem || !st.elems.includes(st.elem)) st.elem = st.elems[0] || null;
  const ft = tbl(st.ftb); if (!ft) { const o = ts.find(x => x.id !== st.tb) || ts[0]; st.ftb = o?.id || null; st.fgrp = st.fcat = null; }
  const f2 = tbl(st.ftb); if (f2) {
    const fn = f2.columns.map(c => c.name);
    if (!fn.includes(st.fgrp)) { st.fgrp = fn.find(n => /^asu$|context|ctx|link/i.test(n)) || fn[0]; st.ftr = fn.find(n => /^trench/i.test(n)) || ''; }
    if (!fn.includes(st.fcat)) st.fcat = fn.find(n => /categor|type|class|material|kind|fabric|shape/i.test(n)) || fn.find(n => n !== st.fgrp) || fn[0];
    if (st.ftr && !fn.includes(st.ftr)) st.ftr = '';
  }
}

async function refresh() {
  try { await refresh_(); } catch (e) {
    console.error('Correlations', e);
    const l = document.getElementById('co-left'); if (l && !l.innerHTML) l.innerHTML = '<h3>Correlations</h3>';
    const r = document.getElementById('co-right'); if (r) r.innerHTML = `<div class="ch-stat small"><b>Something went wrong in this tab:</b> ${D.esc(e?.message || String(e))}<br>Please send this line to the developer.</div>`;
  }
}
async function refresh_() {
  // the choices on the left appear at once (from the tables in the project); the finds sources come from the server and join in when they arrive
  if (!built2) { built2 = true; defaults(); render(null); const n = document.getElementById('co-note'); if (n) n.textContent = `Asking the database which ${T.finds} are available…`; }
  let sources = []; try { sources = (await chartSources()).filter(s => !s.error && s.category); } catch { /* no server */ }
  defaults();
  if (st.fsrc === 'db' && !sources.length && tables().length > 1) st.fsrc = 'tbl';
  if (st.fsrc === 'db' && sources.length) {
    if (!sources.some(s => s.name === st.src)) { st.src = (sources.find(s => /special/i.test(s.name + s.label)) || sources.find(s => s.name === 'bags') || sources[0]).name; st.cat = null; }
    const s = sources.find(x => x.name === st.src); if (!st.cat || !(s.fields || []).includes(st.cat)) st.cat = s.category;
  }
  render(sources);
  await compute();
}

function render(sources) {
  const esc = D.esc, left = document.getElementById('co-left'), t = tbl(st.tb), ft = tbl(st.ftb);
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`;
  const cols = (x, cur, blank) => (blank ? opt('', blank, cur) : '') + (x?.columns || []).map(c => opt(c.name, c.name, cur)).join('');
  const s = (sources || []).find(x => x.name === st.src), kindCols = (s?.fields || []).filter(f => !/uuid|^link$|identifier|^date|comment|description/i.test(f));
  const views = [['where', 'Where is it high?'], ['levels', `Which ${T.finds} at low, middle and high?`], ['finds', `What ${T.finds} go with high values?`], ['matrix', 'Everything against everything'], ['height', 'Does it change with height?']];
  left.innerHTML = `<h3>Correlations</h3>
    <div class="small muted">Soil chemistry and ${T.finds}: which ${T.finds} go with high (or low) readings of an element, per ${T.context} or trench.</div>
    <div class="ch-sec"><h4>1. Chemistry readings</h4>
      ${tables().length ? `<label class="block">Layer or table <select id="co-tb">${tables().map(x => opt(x.id, `${x.name} (${x.rows.length.toLocaleString()} rows)`, st.tb)).join('')}</select></label>
      <label class="block" title="What places a sample: ${T.aUnit} or ${T.context} (the database's own id, or its number), or a trench code">Where it was taken <select id="co-id">${cols(t, st.idCol)}</select></label>
      <label class="block" title="Needed when the column above holds ${T.context} numbers (they repeat between trenches)">Trench column <select id="co-tr">${cols(t, st.trCol, '(none)')}</select></label>
      <details ${st.xCol || st.zCol ? 'open' : ''}><summary class="small">Coordinates and elevation (optional)</summary>
        <label class="block">X (easting) <select id="co-x">${cols(t, st.xCol, '(none)')}</select></label>
        <label class="block">Y (northing) <select id="co-y">${cols(t, st.yCol, '(none)')}</select></label>
        <label class="block">Elevation <select id="co-z">${cols(t, st.zCol, '(none)')}</select></label></details>
      <div class="small" style="margin-top:6px"><b>Elements</b> <button class="small-btn" id="co-el-all">all</button> <button class="small-btn" id="co-el-none">none</button></div>
      <div class="ch-picks" id="co-els">${(st.allElems || []).map(e => `<label class="small check"><input type="checkbox" data-e="${esc(e)}" ${st.elems.includes(e) ? 'checked' : ''}> ${esc(e)}</label>`).join('') || '<span class="muted small">No numeric columns found.</span>'}</div>
      <label class="block" title="Readings written like <5 (below the instrument's detection limit)">Readings like “&lt;5” <select id="co-bdl">${opt('blank', 'leave out', st.bdl)}${opt('half', 'use half the limit', st.bdl)}</select></label>`
      : '<div class="muted small">No table or points layer in this project yet. Add the lab or pXRF results in Data → Tables… (CSV or Excel), then come back.</div>'}
    </div>
    <div class="ch-sec" ${t ? '' : 'hidden'}><h4>2. Put them in units</h4>
      <label class="block">One unit per <select id="co-level">${opt('context', T.Context, st.level)}${opt('trench', 'Trench', st.level)}${opt('area', 'Project / area', st.level)}</select></label>
      <label class="block" title="Several samples in one unit are combined with this">Several samples in a unit: <select id="co-agg">${opt('median', 'use the median', st.agg)}${opt('mean', 'use the mean', st.agg)}${opt('max', 'use the highest', st.agg)}</select></label>
    </div>
    <div class="ch-sec" ${t ? '' : 'hidden'}><h4>3. ${T.Finds}</h4>
      <label class="block">From <select id="co-fsrc">${opt('db', `The database (${T.finds}, pottery, bone…)`, st.fsrc)}${opt('tbl', 'A table in this project', st.fsrc)}</select></label>
      ${st.fsrc === 'db' ? (sources === null ? `<div class="muted small">Loading the list of ${T.finds} from the database…</div>` : sources?.length ? `<label class="block">${T.Finds} <select id="co-src">${sources.map(x => opt(x.name, x.label, st.src)).join('')}</select></label>
        <label class="block" title="The column that splits the ${T.finds} into kinds (material, shape, fabric…)">Kinds of ${T.find} by <select id="co-cat">${(kindCols.length ? kindCols : [st.cat]).map(c => opt(c, c.replace(/_/g, ' '), st.cat)).join('')}</select></label>`
        : `<div class="muted small">No ${T.finds} sources are configured on the server. Use a table of ${T.finds} instead.</div>`)
      : `<label class="block">Layer or table of ${T.finds} <select id="co-ftb">${tables().map(x => opt(x.id, x.name, st.ftb)).join('')}</select></label>
         <label class="block">Where it was found <select id="co-fgrp">${cols(ft, st.fgrp)}</select></label>
         <label class="block">Trench column <select id="co-ftr">${cols(ft, st.ftr, '(none)')}</select></label>
         <label class="block">Kind of ${T.find} <select id="co-fcat">${cols(ft, st.fcat)}</select></label>`}
      <label class="block" style="display:block" title="Units with fewer ${T.finds} than this are left out: a unit with a sample but no recorded ${T.finds} may simply not be studied yet">Leave out units with fewer than <input type="number" id="co-minf" min="0" value="${st.minFinds}" style="width:60px"> ${T.finds}</label>
      <label class="block" style="display:block" title="A kind seen in fewer units cannot be tested">Only kinds found in at least <input type="number" id="co-minu" min="2" value="${st.minUnits}" style="width:50px"> units</label>
      <label class="block" style="display:block" title="Counts grow with how much soil was dug; the share of a unit's ${T.finds} does not">Compare ${T.finds} as <select id="co-meas">${opt('share', `share of the unit’s ${T.finds} (%)`, st.measure)}${opt('count', `number of ${T.finds}`, st.measure)}</select></label>
    </div>
    <div class="ch-sec" ${t ? '' : 'hidden'}><h4>4. What counts as “high”</h4>
      <label class="block"><select id="co-hi">${[['quartile', 'Top quarter of units'], ['tercile', 'Top third of units'], ['median', 'Above the middle (median)'], ['mean1sd', 'More than 1 standard deviation above the average'], ['number', 'Above a number I type']].map(([v, l]) => opt(v, l, st.hi.kind)).join('')}</select></label>
      ${st.hi.kind === 'number' ? `<label class="block">Number <input type="number" id="co-hival" step="any" value="${st.hi.value}" style="width:100px"></label>` : ''}
    </div>
    ${t ? '' : `<div class="ch-stat small" style="margin-top:12px">To begin, add your soil results as a table: <b>Data → Tables…</b> (CSV or Excel; one row per sample, a column for the ${T.unit} or ${T.context}, and one column per element). They appear here.<br><button class="small-btn" id="co-open-tables" style="margin-top:6px">Open Tables…</button></div>`}
    <div class="ch-sec" ${t ? '' : 'hidden'}><h4>5. The question</h4>
      ${views.map(([v, l]) => `<label class="small inline" style="margin:4px 0"><input type="radio" name="co-view" value="${v}" ${st.view === v ? 'checked' : ''}> ${l}</label>`).join('')}
      ${st.view !== 'matrix' ? `<label class="block">Element <select id="co-elem">${(st.elems || []).map(e => opt(e, e, st.elem)).join('')}</select></label>` : ''}
    </div>`;
  const ot = document.getElementById('co-open-tables'); if (ot) ot.onclick = () => D.openTables?.();
  const on = (id, fn, ev = 'onchange') => { const x = document.getElementById(id); if (x) x[ev] = fn; };
  on('co-tb', () => { st.tb = document.getElementById('co-tb').value; st.idCol = st.elems = null; st.elem = null; save(); refresh(); });
  for (const [id, k] of [['co-id', 'idCol'], ['co-tr', 'trCol'], ['co-x', 'xCol'], ['co-y', 'yCol'], ['co-z', 'zCol'], ['co-bdl', 'bdl'], ['co-level', 'level'], ['co-agg', 'agg'], ['co-fsrc', 'fsrc'], ['co-src', 'src'], ['co-cat', 'cat'], ['co-ftb', 'ftb'], ['co-fgrp', 'fgrp'], ['co-ftr', 'ftr'], ['co-fcat', 'fcat'], ['co-meas', 'measure']])
    on(id, () => { st[k] = document.getElementById(id).value; if (k === 'src') st.cat = null; if (k === 'ftb') st.fgrp = st.fcat = null; save(); refresh(); });
  on('co-minf', () => { st.minFinds = Math.max(0, +document.getElementById('co-minf').value || 0); save(); refresh(); });
  on('co-minu', () => { st.minUnits = Math.max(2, +document.getElementById('co-minu').value || 3); save(); refresh(); });
  on('co-hi', () => { st.hi.kind = document.getElementById('co-hi').value; save(); refresh(); });
  on('co-hival', () => { st.hi.value = +document.getElementById('co-hival').value || 0; save(); compute(); });
  on('co-elem', () => { st.elem = document.getElementById('co-elem').value; save(); compute(); });
  document.querySelectorAll('input[name=co-view]').forEach(r => { r.onchange = () => { st.view = r.value; save(); refresh(); }; });
  document.querySelectorAll('#co-els input').forEach(c => { c.onchange = () => { st.elems = [...document.querySelectorAll('#co-els input:checked')].map(i => i.dataset.e); if (!st.elems.includes(st.elem)) st.elem = st.elems[0] || null; save(); refresh(); }; });
  on('co-el-all', () => { st.elems = [...(st.allElems || [])]; save(); refresh(); }, 'onclick');
  on('co-el-none', () => { st.elems = []; st.elem = null; save(); refresh(); }, 'onclick');
}

// ---------------------------------------------------------------------------------------------
// Data -> units
// ---------------------------------------------------------------------------------------------
/** Where a value in a "where" column belongs: the database's own ASU or context id, or a context number with its trench, or a trench code. */
function makeResolver(L, loose = false) {
  const byLabel = new Map();                                    // "TRENCH|label" -> ctx id; "|label" -> ctx id when the number is unique
  const seen = new Map();
  for (const [cid, c] of L.ctx) {
    const lab = String(c.label ?? '').trim(); if (!lab) continue;
    byLabel.set(`${String(c.trench || '').toUpperCase()}|${lab.toLowerCase()}`, cid);
    seen.set(lab.toLowerCase(), (seen.get(lab.toLowerCase()) || 0) + 1);
  }
  for (const [lab, n] of seen) if (n === 1) for (const [cid, c] of L.ctx) if (String(c.label ?? '').trim().toLowerCase() === lab) byLabel.set(`|${lab}`, cid);
  const trenches = new Set([...L.ctx.values()].map(c => String(c.trench || '').toUpperCase()).filter(Boolean));
  return (v, tr) => {
    const raw = String(v ?? '').trim(), T = String(tr ?? '').trim().toUpperCase(); if (!raw) return null;
    const p = place(L, raw); if (p) return p;
    const lab = raw.replace(/^(context|ctx|asu)\s*/i, '').toLowerCase();
    const cid = byLabel.get(`${T}|${lab}`) || (T ? null : byLabel.get(`|${lab}`));
    if (cid) return place(L, cid);
    if (trenches.has(raw.toUpperCase())) return { ctx: null, trench: raw.toUpperCase(), cid: null, phase: null };
    // finds from a table as well: nothing to place against, so both tables are matched on their own labels (trench + context)
    if (loose) return st.level === 'trench' ? { ctx: null, trench: (T || raw).toUpperCase(), cid: null, phase: null } : { ctx: raw, trench: T, cid: null, phase: null };
    return null;
  };
}
const levelKey = (level, p) => {
  if (!p) return null;
  if (level === 'context' && p.ctx == null && !p.cid) return null;      // only a trench is known: cannot go down to a context
  return unitKey(level, p, p.phase || '');
};

async function compute() {
  const my = ++run, note = document.getElementById('co-note'), right = document.getElementById('co-right');
  if (!tbl(st.tb)) { clearAll(); note.textContent = ''; right.innerHTML = '<div class="muted small">Add a table of soil readings to begin.</div>'; return; }
  if (!st.elems?.length) { clearAll(); right.innerHTML = '<div class="muted small">Tick at least one element on the left.</div>'; return; }
  const T0 = performance.now(), secs = () => ((performance.now() - T0) / 1000).toFixed(1);
  note.textContent = `Reading the ${T.context} links and the ${T.finds} from the database…`;
  const tick = setInterval(() => { if (my === run) note.textContent = `Reading the ${T.context} links and the ${T.finds} from the database… ${secs()} s`; }, 500);
  // the finds are asked for while the links are read (they need each other only afterwards)
  const Fp = st.fsrc === 'db' ? findUnits(null, null).catch(e => ({ units: [], note: `${T.Finds} could not be read: ${e.message || e}` })) : null;
  let L; try { L = await D.links(); } catch { L = { asu: new Map(), ctx: new Map() }; }
  const tLinks = secs(); clearInterval(tick); note.textContent = `Placing samples and ${T.finds}…`;
  const R = makeResolver(L, st.fsrc === 'tbl'), t = tbl(st.tb), ix = (n) => t.columns.findIndex(c => c.name === n);
  const iId = ix(st.idCol), iTr = ix(st.trCol), iX = ix(st.xCol), iY = ix(st.yCol), iZ = ix(st.zCol), iE = st.elems.map(ix);
  // samples -> units
  const units = new Map(), lost = []; let placed = 0, below = 0;
  const reading = (v) => { const s = String(v ?? '').trim(); const n = num(s); if (n !== null) return n; const m = /^<\s*([\d.,]+)/.exec(s); if (m) { below++; return st.bdl === 'half' ? (num(m[1]) ?? 0) / 2 : null; } return null; };
  for (const r of t.rows) {
    const p = R(r[iId], iTr >= 0 ? r[iTr] : ''), key = levelKey(st.level, p);
    if (!key) { if (lost.length < 8) lost.push(String(r[iId] ?? '')); lost.n = (lost.n || 0) + 1; continue; }
    placed++;
    const u = units.get(key) || units.set(key, { label: key, trench: p.trench || '', samples: [], area: null }).get(key);
    u.samples.push({ v: iE.map(i => reading(r[i])), x: iX >= 0 ? num(r[iX]) : null, y: iY >= 0 ? num(r[iY]) : null, z: iZ >= 0 ? num(r[iZ]) : null });
  }
  const agg = (a) => !a.length ? NaN : st.agg === 'mean' ? S.mean(a) : st.agg === 'max' ? Math.max(...a) : S.median(a);
  for (const u of units.values()) {
    u.el = {}; st.elems.forEach((e, k) => { u.el[e] = agg(u.samples.map(s => s.v[k]).filter(Number.isFinite)); });
    const med = (f) => { const a = u.samples.map(s => s[f]).filter(Number.isFinite); return a.length ? S.median(a) : NaN; };
    u.x = med('x'); u.y = med('y'); u.z = med('z'); u.nS = u.samples.length;
  }
  // finds -> units
  let F;
  try { F = Fp ? await Fp : await findUnits(L, R); } catch (e) { F = { units: [], note: `${T.Finds} could not be read: ${e.message || e}` }; }
  if (my !== run) return;
  console.info(`Correlations: links ${tLinks} s, links + ${T.finds} ${secs()} s, ${t.rows.length} samples`);
  const fmap = new Map(F.units.map(u => [u.label, u]));
  let noFinds = 0, fewFinds = 0;
  const frame = [];
  for (const u of units.values()) {
    const f = fmap.get(u.label);
    if (!f) { noFinds++; if (st.minFinds > 0) continue; u.cats = new Map(); u.total = 0; }
    else if (f.total < st.minFinds) { fewFinds++; continue; }
    else { u.cats = f.cats; u.total = f.total; }
    frame.push(u);
  }
  const tally = new Map();
  for (const u of frame) for (const [k, v] of u.cats) if (k !== '(none)' && v > 0) { const o = tally.get(k) || tally.set(k, { n: 0, sum: 0 }).get(k); o.n++; o.sum += v; }
  const kinds = [...tally].filter(([, o]) => o.n >= st.minUnits).sort((a, b) => b[1].sum - a[1].sum).map(([k]) => k);
  const val = (u, k, m = st.measure) => { const c = u.cats.get(k) || 0; return m === 'count' ? c : (u.total > 0 ? 100 * c / u.total : 0); };
  last = { units: frame, kinds, val, placed, total: t.rows.length, lost, noFinds, fewFinds, fnote: F.note, allUnits: units.size, below, tally };
  note.textContent = `${placed.toLocaleString()} of ${t.rows.length.toLocaleString()} samples placed in ${units.size} units; ${frame.length} units have ${T.finds} and are used (${kinds.length} kinds of ${T.find} in at least ${st.minUnits} units).`;
  draw();
}

/** Finds as units: from the database (through the Charts code, so the same placing rules) or from a table of the project. */
async function findUnits(L, R) {
  if (st.fsrc === 'db') {
    if (!st.src) return { units: [], note: `No ${T.finds} source chosen.` };
    return dbUnits({ src: st.src, cat: st.cat, level: st.level, trench: '', skip: '' });
  }
  const t = tbl(st.ftb); if (!t) return { units: [], note: `No table of ${T.finds}.` };
  const g = t.columns.findIndex(c => c.name === st.fgrp), c = t.columns.findIndex(x => x.name === st.fcat), tr = t.columns.findIndex(x => x.name === st.ftr);
  const map = new Map(); let lost = 0;
  for (const r of t.rows) {
    const key = levelKey(st.level, R(r[g], tr >= 0 ? r[tr] : '')); if (!key) { lost++; continue; }
    const kind = String(r[c] ?? '').trim() || '(none)';
    const u = map.get(key) || map.set(key, { label: key, cats: new Map(), total: 0 }).get(key);
    u.cats.set(kind, (u.cats.get(kind) || 0) + 1); if (kind !== '(none)') u.total++;
  }
  return { units: [...map.values()], note: lost ? `${lost} ${T.find} rows could not be placed.` : '' };
}

// ---------------------------------------------------------------------------------------------
// Drawing helpers
// ---------------------------------------------------------------------------------------------
const FONT = '"Segoe UI", Arial, sans-serif';
function prep(canvas, W, H) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
  const c = canvas.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = '#fff'; c.fillRect(0, 0, W, H); c.textBaseline = 'middle'; return c;
}
const INK = '#1f1f1d', MUTE = '#5f5d56', HI = '#c4452f', LO = '#8a99a8', GRID = '#e6e3da';
function head(c, title, sub) { c.fillStyle = INK; c.font = `600 15px ${FONT}`; c.textAlign = 'left'; c.fillText(title, 16, 22); c.fillStyle = MUTE; c.font = `12px ${FONT}`; c.fillText(sub, 16, 40); }
const ramp = (f) => { f = Math.max(0, Math.min(1, f)); const a = [255, 245, 190], b = [200, 50, 30]; return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * f)).join(',')})`; };
const clearAll = () => { for (const id of ['co-c1', 'co-c2']) { const cv = document.getElementById(id); if (cv) { cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); } } const c2 = document.getElementById('co-c2'); if (c2) c2.hidden = true; };

function draw() {
  if (!last) return;
  const right = document.getElementById('co-right'), c2 = document.getElementById('co-c2'); c2.hidden = true;
  const warn = [];
  if (last.lost.n) warn.push(`<b>${last.lost.n}</b> samples could not be placed (${last.lost.map(x => `“${D.esc(x)}”`).join(', ')}${last.lost.n > last.lost.length ? '…' : ''}). Check the “Where it was taken” and “Trench” columns.`);
  if (last.noFinds && st.minFinds > 0) warn.push(`${last.noFinds} units with samples have no recorded ${T.finds} and are left out.`);
  if (last.fewFinds) warn.push(`${last.fewFinds} units have fewer than ${st.minFinds} ${T.finds} and are left out.`);
  if (last.below) warn.push(`${last.below} readings were below the detection limit (${st.bdl === 'half' ? 'half the limit used' : 'left out'}).`);
  if (last.fnote) warn.push(D.esc(last.fnote));
  const wbox = warn.length ? `<div class="ch-stat small">${warn.join('<br>')}</div>` : '';
  const need = st.view === 'matrix' ? null : st.elem;
  if (st.view !== 'matrix' && !need) { right.innerHTML = '<div class="muted small">Choose an element.</div>'; return; }
  if (last.units.length < 6) { clearAll(); right.innerHTML = `<div class="ch-stat small"><b>Only ${last.units.length} units</b> have both a reading and ${T.finds}, which is too few to say anything reliable. ${wbox}</div><div class="small muted">Try: a larger unit (trench instead of ${T.context}), a ${T.finds} source with more records, or lower “Leave out units with fewer than N ${T.finds}”.</div>`; return; }
  const out = { where: viewWhere, levels: viewLevels, finds: viewFinds, matrix: viewMatrix, height: viewHeight }[st.view]();
  right.innerHTML = `<h3>${D.esc(out.title)}</h3>
    <details class="ch-help" open><summary>What you are looking at</summary>${out.help}</details>
    ${out.words ? `<div class="ch-stat" style="margin:8px 0">${out.words}</div>` : ''}
    ${wbox}
    <div class="ch-tbl">${out.table}</div>
    <div style="margin-top:8px"><button class="small-btn" id="co-png">Save picture (PNG)</button> <button class="small-btn" id="co-csv">Save numbers (CSV)</button></div>
    <div class="small muted" style="margin-top:8px">${D.esc(out.caution || 'A link here describes these samples; it does not prove one thing caused the other.')}</div>`;
  document.getElementById('co-png').onclick = () => download(document.getElementById('co-c1').toDataURL('image/png'), `${out.file}.png`);
  document.getElementById('co-csv').onclick = () => { const csv = out.csv.map(r => r.map(x => { const s = String(x ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n'); download(URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })), `${out.file}.csv`); };
}
function download(url, name) { const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
const tableHTML = (head, rows) => `<table class="mini"><thead><tr>${head.map(h => `<th>${D.esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(x => `<td>${D.esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const file = (s) => `${s}`.replace(/[^\w.-]+/g, '_').slice(0, 60);
const unitWord = () => ({ context: 'context', trench: 'trench', area: 'area' }[st.level]);
const kindShort = (k) => String(k).length > 24 ? String(k).slice(0, 23) + '…' : String(k);

// ---------------------------------------------------------------------------------------------
// View 1: where is it high?
// ---------------------------------------------------------------------------------------------
function viewWhere() {
  const e = st.elem, us = last.units.filter(u => Number.isFinite(u.el[e])).sort((a, b) => b.el[e] - a.el[e]);
  const { cut } = S.highRule(us.map(u => u.el[e]), st.hi), nHigh = us.filter(u => u.el[e] >= cut).length;
  const show = us.slice(0, 40), W = 760, rowH = 18, H = 70 + show.length * rowH + 30, cv = document.getElementById('co-c1'), c = prep(cv, W, H);
  head(c, `${e} per ${unitWord()}`, `${us.length} ${unitWord()}s · red = high (${fmt(cut)} or more) · grey = the rest · each bar is the ${st.agg} of that unit’s samples`);
  const max = Math.max(...show.map(u => u.el[e]), cut) * 1.05, left = 150, plotW = W - left - 70, x = (v) => left + plotW * v / max;
  c.strokeStyle = GRID; for (let i = 0; i <= 4; i++) { const v = max * i / 4; c.beginPath(); c.moveTo(x(v), 56); c.lineTo(x(v), H - 24); c.stroke(); c.fillStyle = MUTE; c.font = `11px ${FONT}`; c.textAlign = 'center'; c.fillText(fmt(v, 2), x(v), H - 12); }
  show.forEach((u, i) => { const y = 62 + i * rowH; c.fillStyle = INK; c.font = `11px ${FONT}`; c.textAlign = 'right'; c.fillText(String(u.label).slice(0, 22), left - 6, y + 7); c.fillStyle = u.el[e] >= cut ? HI : LO; c.fillRect(left, y, x(u.el[e]) - left, rowH - 4); c.fillStyle = MUTE; c.textAlign = 'left'; c.fillText(`${fmt(u.el[e], 3)}${u.nS > 1 ? `  (n=${u.nS})` : ''}`, x(u.el[e]) + 4, y + 7); });
  c.strokeStyle = HI; c.setLineDash([5, 4]); c.beginPath(); c.moveTo(x(cut), 54); c.lineTo(x(cut), H - 26); c.stroke(); c.setLineDash([]);
  // plan map of the samples when they have coordinates
  const pts = us.flatMap(u => u.samples.map(s => ({ x: s.x, y: s.y, v: s.v[st.elems.indexOf(e)], u: u.label }))).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.v));
  const c2 = document.getElementById('co-c2');
  if (pts.length >= 3) {
    c2.hidden = false; const MW = 760, MH = 560, cc = prep(c2, MW, MH);
    head(cc, `${e}: where the samples were taken (plan view)`, `${pts.length} samples · darker red = higher · north is up · metres`);
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), pad = 60;
    const sc = Math.min((MW - 2 * pad) / Math.max(1e-6, x1 - x0), (MH - 2 * pad - 20) / Math.max(1e-6, y1 - y0)), vmin = Math.min(...pts.map(p => p.v)), vmax = Math.max(...pts.map(p => p.v));
    pts.sort((a, b) => a.v - b.v).forEach(p => { cc.fillStyle = ramp((p.v - vmin) / Math.max(1e-9, vmax - vmin)); cc.strokeStyle = '#555'; cc.lineWidth = 0.6; cc.beginPath(); cc.arc(pad + (p.x - x0) * sc, MH - pad - (p.y - y0) * sc, 6, 0, 7); cc.fill(); cc.stroke(); });
    for (let i = 0; i < 60; i++) { cc.fillStyle = ramp(i / 59); cc.fillRect(MW - 40, 70 + (59 - i) * 4, 14, 4); }
    cc.fillStyle = MUTE; cc.font = `11px ${FONT}`; cc.textAlign = 'right'; cc.fillText(fmt(vmax, 3), MW - 44, 74); cc.fillText(fmt(vmin, 3), MW - 44, 306);
  }
  const byT = new Map(); for (const u of us) (byT.get(u.trench || '?') || byT.set(u.trench || '?', []).get(u.trench || '?')).push(u.el[e]);
  const trRows = [...byT].map(([t, a]) => [t, a.length, fmt(S.median(a)), fmt(Math.max(...a))]).sort((a, b) => natural(a[0], b[0]));
  const topT = [...byT].map(([t, a]) => [t, S.median(a), a.length]).filter(x => x[2] >= 3).sort((a, b) => b[1] - a[1])[0];
  return { title: `Where is ${e} high?`, file: file(`correlations_where_${e}`),
    help: `<p>Each bar is one ${unitWord()}: how much <b>${D.esc(e)}</b> its soil sample${st.agg === 'median' ? 's have (the middle value)' : ' has'}. The bars are sorted from highest to lowest. <b style="color:${HI}">Red</b> bars are the ones counted as “high” (${D.esc(st.hi.kind === 'quartile' ? 'the top quarter' : st.hi.kind === 'tercile' ? 'the top third' : st.hi.kind === 'median' ? 'above the middle' : st.hi.kind === 'mean1sd' ? 'more than 1 standard deviation above the average' : 'above your number')}); the dashed line is the cut-off.</p>${pts.length >= 3 ? '<p>The map below shows where each sample was taken, coloured by its value. Dark red patches are where it is high.</p>' : '<p>Add X and Y columns (section 1) to also get a plan map.</p>'}`,
    words: `${nHigh} of ${us.length} ${unitWord()}s are high (${fmt(cut)} or more). The highest is <b>${D.esc(us[0].label)}</b> (${fmt(us[0].el[e])}).${topT ? ` By trench, <b>${D.esc(topT[0])}</b> has the highest middle value (${fmt(topT[1])}, ${topT[2]} units).` : ''}`,
    table: tableHTML(['Trench', 'Units', 'Median', 'Highest'], trRows),
    csv: [[unitWord(), 'trench', `${e} (${st.agg})`, 'samples', 'high'], ...us.map(u => [u.label, u.trench, u.el[e], u.nS, u.el[e] >= cut ? 'yes' : 'no'])] };
}

// ---------------------------------------------------------------------------------------------
// View 1b: which finds at low, middle and high?
// ---------------------------------------------------------------------------------------------
const PAL = ['#E69F00', '#56B4E9', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7', '#8c510a', '#35978f', '#a6611a', '#7f6a4d'];
function viewLevels() {
  const e = st.elem, us = last.units.filter(u => Number.isFinite(u.el[e])), vals = us.map(u => u.el[e]), sorted = S.sortedCopy(vals);
  const c1 = S.quantile(sorted, 1 / 3), c2 = S.quantile(sorted, 2 / 3), cuts = st.hi.kind === 'number' ? [Number(st.hi.value)] : [c1, c2];
  const names = cuts.length === 1 ? [`Below ${fmt(cuts[0])}`, `${fmt(cuts[0])} or more`] : [`Low (under ${fmt(c1)})`, `Middle (${fmt(c1)} to ${fmt(c2)})`, `High (${fmt(c2)} or more)`];
  const level = (v) => cuts.filter(c => v >= c).length, groups = names.map(() => []);
  us.forEach(u => groups[level(u.el[e])].push(u));
  const pooled = groups.map(g => { const m = new Map(); let tot = 0; for (const u of g) for (const [k, n] of u.cats) { if (k === '(none)') continue; m.set(k, (m.get(k) || 0) + n); tot += n; } return { m, tot, n: g.length }; });
  const rank = last.kinds.slice(0, 10), rest = last.kinds.slice(10), shown = rank.concat(rest.length ? ['Other kinds'] : []);
  const share = (g, k) => g.tot ? 100 * (k === 'Other kinds' ? rest.reduce((s, r) => s + (g.m.get(r) || 0), 0) : (g.m.get(k) || 0)) / g.tot : 0;
  const cv = document.getElementById('co-c1'), W = 760, H = 110 + names.length * 52 + 40 + Math.ceil(shown.length / 2) * 18, c = prep(cv, W, H), left = 190, plotW = W - left - 40;
  head(c, `${T.Finds} in ${unitWord()}s with low, middle and high ${e}`, `each bar = 100 % of the ${T.finds} in those ${unitWord()}s · width of a colour = share of that kind · n = number of ${unitWord()}s`);
  names.forEach((nm, i) => { const y = 62 + i * 52, g = pooled[i]; c.fillStyle = INK; c.font = `12px ${FONT}`; c.textAlign = 'right'; c.fillText(nm, left - 8, y + 12); c.fillStyle = MUTE; c.font = `11px ${FONT}`; c.fillText(`n = ${g.n} · ${g.tot.toLocaleString()} ${T.finds}`, left - 8, y + 28);
    let x = left; shown.forEach((k, j) => { const w = plotW * share(g, k) / 100; c.fillStyle = PAL[j % PAL.length]; c.fillRect(x, y, w, 34); if (w > 30) { c.fillStyle = '#111'; c.font = `10.5px ${FONT}`; c.textAlign = 'center'; c.fillText(`${Math.round(share(g, k))}%`, x + w / 2, y + 17); } x += w; }); });
  const ly = 62 + names.length * 52 + 14; shown.forEach((k, j) => { const col = j % 2, row = Math.floor(j / 2), x = left + col * 270, y = ly + row * 18; c.fillStyle = PAL[j % PAL.length]; c.fillRect(x, y, 12, 12); c.fillStyle = INK; c.font = `11px ${FONT}`; c.textAlign = 'left'; c.fillText(kindShort(k), x + 18, y + 6); });
  const other = st.measure === 'count' ? 'share' : 'count', trows = last.kinds.map(k => {
    const a = us.map(u => u.el[e]), v = us.map(u => last.val(u, k)), w = us.map(u => last.val(u, k, other)), r = S.spearman(a, v, { perms: 1999, seed: 9 }), r2 = S.spearman(a, w, { perms: 1999, seed: 9 });
    return { k, r, r2, units: groups.map(g => g.filter(u => (u.cats.get(k) || 0) > 0).length) };
  });
  const q = S.bh(trows.map(x => x.r.p)), q2 = S.bh(trows.map(x => x.r2.p)); trows.forEach((x, i) => { x.q = q[i]; x.q2 = q2[i]; x.robust = x.q < 0.05 && x.q2 < 0.05 && Math.sign(x.r.rho) === Math.sign(x.r2.rho); });
  const top = trows.filter(x => x.robust).sort((a, b) => Math.abs(b.r.rho) - Math.abs(a.r.rho));
  const diff = (k) => { const hi = share(pooled[pooled.length - 1], k), lo = share(pooled[0], k); return `${fmt(lo, 2)}% → ${fmt(hi, 2)}%`; };
  return { title: `${T.Finds} at each level of ${e}`, file: file(`correlations_levels_${e}`),
    help: `<p>The ${us.length} ${unitWord()}s are sorted by <b>${D.esc(e)}</b> and split into ${cuts.length === 1 ? 'two groups at your number' : 'three equal groups: low, middle and high'}. Each bar is every ${T.find} from the ${unitWord()}s in that group, with each colour showing how big a share one kind of ${T.find} has.</p>
      <p><b>How to read it:</b> if a colour gets wider from the top bar to the bottom bar, that kind is more common where ${D.esc(e)} is higher. If the bars look alike, the kind of ${T.find} does not change with ${D.esc(e)}.</p>
      <p>The table gives the rank correlation (rho) between the reading and each kind, with the same checks as the other views (<b>*</b> = holds after correcting for many tests under both shares and counts).</p>`,
    words: top.length ? `Clearest links with ${D.esc(e)}:<br>${top.slice(0, 5).map(x => `<b>${D.esc(x.k)}</b>: ${S.rhoWords(x.r.rho)} (rho ${x.r.rho.toFixed(2)}); ${diff(x.k)} of ${T.finds} from the lowest to the highest group`).join('<br>')}` : `<b>No kind of ${T.find} changes clearly with ${D.esc(e)}</b> (under both ways of measuring, allowing for the number of kinds tested). Differences between the bars are within what chance gives.`,
    table: tableHTML(['Kind', ...names.map(n => `${n.split(' (')[0].replace(/^Below.*/, 'Below').replace(/ or more$/, ' +')} (units with it)`), 'rho', 'q', 'Check'], trows.map(x => [kindShort(x.k), ...x.units.map((n, i) => `${n}/${pooled[i].n}`), x.r.rho.toFixed(2), pfmt(x.q), x.robust ? 'holds both ways' : (x.q < 0.05 || x.q2 < 0.05) ? 'one measure only' : ''])),
    caution: `Each group holds only about a third of the units, so single ${T.contexts} with many ${T.finds} can dominate a bar. Check the table of units-with-the-kind beside the bars.`,
    csv: [['kind', ...names.map(n => `units_with_${n}`), 'rho', 'p', 'q', `rho_${other}`, `q_${other}`], ...trows.map(x => [x.k, ...x.units, x.r.rho, x.r.p, x.q, x.r2.rho, x.q2])] };
}

// ---------------------------------------------------------------------------------------------
// View 2: what finds go with high values?
// ---------------------------------------------------------------------------------------------
function highVsRest(e) {
  const us = last.units.filter(u => Number.isFinite(u.el[e])), { cut, high } = S.highRule(us.map(u => u.el[e]), st.hi);
  const nH = high.filter(Boolean).length, nR = us.length - nH;
  if (nH < 3 || nR < 3) return { us, cut, nH, nR, rows: [] };
  // Every kind is tested twice: as the chosen measure and as the other one (share <-> count). Shares always add up to 100 %,
  // so when one kind goes up the others fall by arithmetic alone; counts instead grow with the amount of soil dug. A result that
  // holds under both is far more trustworthy than one that appears under only one.
  const other = st.measure === 'count' ? 'share' : 'count';
  const rows = last.kinds.map(k => {
    const v = us.map(u => last.val(u, k)), w = us.map(u => last.val(u, k, other)), a = v.filter((_, i) => high[i]), b = v.filter((_, i) => !high[i]);
    const a1 = a.filter(x => x > 0).length, b1 = b.filter(x => x > 0).length, mw = S.mannWhitney(a, b), mw2 = S.mannWhitney(w.filter((_, i) => high[i]), w.filter((_, i) => !high[i])), fi = S.fisher(a1, nH - a1, b1, nR - b1);
    return { k, a1, b1, medH: S.median(a), medR: S.median(b), meanH: S.mean(a), meanR: S.mean(b), r: mw.r, p: mw.p, r2: mw2.r, p2: mw2.p, or: fi.or, pf: fi.p };
  });
  const q = S.bh(rows.map(r => r.p)), q2 = S.bh(rows.map(r => r.p2)), qf = S.bh(rows.map(r => r.pf));
  rows.forEach((r, i) => { r.q = q[i]; r.q2 = q2[i]; r.qf = qf[i]; r.robust = r.q < 0.05 && r.q2 < 0.05 && Math.sign(r.r) === Math.sign(r.r2); r.check = r.robust ? 'holds both ways' : (r.q < 0.05 || r.q2 < 0.05) ? `only as ${r.q < 0.05 ? st.measure : other}` : ''; });
  return { us, cut, nH, nR, rows, other };
}
function viewFinds() {
  const e = st.elem, h = highVsRest(e), unit = st.measure === 'count' ? `${T.finds} per unit` : `% of the unit’s ${T.finds}`;
  const cv = document.getElementById('co-c1');
  if (!h.rows.length) { prep(cv, 760, 80); head(cv.getContext('2d'), 'Not enough units', 'Need at least 3 high and 3 other units.'); return { title: 'Too few units', help: '<p>Need at least 3 “high” and 3 other units. Lower the bar for “high” (section 4) or use a larger unit.</p>', table: '', csv: [], file: 'none' }; }
  const rows = [...h.rows].sort((a, b) => b.r - a.r), W = 760, rowH = 22, H = 80 + rows.length * rowH + 40, c = prep(cv, W, H), mid = 330, half = 190;
  head(c, `${T.Finds} in high-${e} ${unitWord()}s compared with the rest`, `${h.nH} high units vs ${h.nR} others · right = more in the high units, left = fewer`);
  c.strokeStyle = GRID; for (const v of [-1, -0.5, 0, 0.5, 1]) { const x = mid + v * half; c.beginPath(); c.moveTo(x, 58); c.lineTo(x, H - 30); c.stroke(); c.fillStyle = MUTE; c.font = `11px ${FONT}`; c.textAlign = 'center'; c.fillText(String(v), x, H - 18); }
  c.fillStyle = MUTE; c.fillText('← more in the rest        more in high units →', mid, H - 4); c.textAlign = 'left'; c.fillText('solid bar + star = holds up after correcting for many tests, under shares and counts · dashed + † = one measure only', 16, 54);
  rows.forEach((r, i) => { const y = 64 + i * rowH, w = r.r * half; c.fillStyle = INK; c.font = `11px ${FONT}`; c.textAlign = 'right'; c.fillText(kindShort(r.k), 150, y + 8);
    c.fillStyle = r.r >= 0 ? HI : '#3a78b4'; c.globalAlpha = r.robust ? 1 : r.q < 0.05 ? 0.6 : 0.25; c.fillRect(Math.min(mid, mid + w), y, Math.abs(w), rowH - 6); c.globalAlpha = 1;
    if (r.q < 0.05 && !r.robust) { c.strokeStyle = INK; c.setLineDash([3, 3]); c.strokeRect(Math.min(mid, mid + w), y, Math.abs(w), rowH - 6); c.setLineDash([]); }
    c.fillStyle = INK; c.textAlign = r.r >= 0 ? 'left' : 'right'; c.fillText(r.robust ? S.stars(r.q) : r.q < 0.05 ? '†' : '', mid + w + (r.r >= 0 ? 4 : -4), y + 8); });
  const sig = rows.filter(r => r.robust).sort((a, b) => a.q - b.q), one = rows.filter(r => !r.robust && (r.q < 0.05 || r.q2 < 0.05)), sug = rows.filter(r => r.p < 0.05 && !r.robust && r.q >= 0.05 && r.q2 >= 0.05);
  const say = (r) => `<b>${D.esc(r.k)}</b>: ${r.r > 0 ? 'more' : 'less'} in high-${D.esc(e)} units (middle value ${fmt(r.medH)} vs ${fmt(r.medR)} ${unit}; found in ${r.a1} of ${h.nH} high units and ${r.b1} of ${h.nR} others)`;
  return { title: `What goes with high ${e}?`, file: file(`correlations_finds_${e}`),
    help: `<p>The units are split in two: the <b>${h.nH} high</b> ones (${D.esc(e)} of ${fmt(h.cut)} or more) and the <b>${h.nR} others</b>. For every kind of ${T.find}, the bar shows whether it tends to be bigger in the high units or in the others.</p>
      <ul><li><b>Bar to the right (red):</b> that kind is higher in the high units. <b>To the left (blue):</b> lower.</li><li><b>Bar length</b> (−1 to +1): how consistent it is. +1 means every high unit has more than every other unit; 0 means no tendency.</li>
      <li><b>Solid bar with stars:</b> holds up after allowing for the many kinds tested at once, <i>and</i> under both ways of measuring (share of the unit’s ${T.finds}, and plain counts).</li>
      <li><b>Dashed outline and †:</b> shows up under only one of the two measures. Shares always add up to 100 %, so when one kind rises the others fall automatically; counts grow with how much soil was dug. Treat these with care.</li>
      <li><b>Faint bar:</b> could easily be chance.</li></ul>`,
    words: sig.length ? `<b>${sig.length}</b> kind${sig.length > 1 ? 's' : ''} of ${T.find} differ clearly, under both ways of measuring:<br>${sig.slice(0, 5).map(say).join('<br>')}${one.length ? `<br><br><span class="muted">${one.length} more show up under only one measure (${one.slice(0, 4).map(r => D.esc(r.k)).join(', ')}): likely a side-effect of shares adding to 100 % or of unit size.</span>` : ''}`
      : `<b>Nothing stands out under both measures.</b> ${one.length ? `${one.length} kind${one.length > 1 ? 's' : ''} differ under one measure only (${one.slice(0, 4).map(r => D.esc(r.k)).join(', ')}); treat as a lead, not a result.` : ''} ${sug.length ? `${sug.length} look different before correcting for the number of tests, which could be luck.` : ''}`,
    table: tableHTML(['Kind', 'Median high', 'Median rest', 'Effect', 'p', 'q', 'Present (high · rest)', 'Odds ratio', 'Check'], rows.map(r => [kindShort(r.k), fmt(r.medH), fmt(r.medR), fmt(r.r, 2), pfmt(r.p), pfmt(r.q), `${r.a1}/${h.nH} · ${r.b1}/${h.nR}`, fmt(r.or, 2), r.check])),
    caution: `Few units, many kinds: treat a result as a lead to check in the field and the ${T.finds} records, not as a finding. Bigger ${T.contexts} hold more of everything, so look at shares and counts together.`,
    csv: [['kind', 'median_high', 'median_rest', 'effect_rank_biserial', 'p_mann_whitney', 'q_bh', `effect_${h.other}`, `q_${h.other}`, 'present_high', 'units_high', 'present_rest', 'units_rest', 'odds_ratio', 'p_fisher', 'q_fisher', 'check'], ...rows.map(r => [r.k, r.medH, r.medR, r.r, r.p, r.q, r.r2, r.q2, r.a1, h.nH, r.b1, h.nR, r.or, r.pf, r.qf, r.check])] };
}

// ---------------------------------------------------------------------------------------------
// View 3: everything against everything
// ---------------------------------------------------------------------------------------------
function viewMatrix() {
  const els = st.elems, ks = last.kinds, cells = [], other = st.measure === 'count' ? 'share' : 'count';
  for (const e of els) { const us = last.units.filter(u => Number.isFinite(u.el[e])); for (const k of ks) { const ok = us.length >= 8, r = ok ? S.spearman(us.map(u => u.el[e]), us.map(u => last.val(u, k)), { perms: 1999, seed: 3 }) : { n: us.length, rho: NaN, p: NaN }, r2 = ok ? S.spearman(us.map(u => u.el[e]), us.map(u => last.val(u, k, other)), { perms: 1999, seed: 3 }) : { rho: NaN, p: NaN }; cells.push({ e, k, ...r, rho2: r2.rho, p2: r2.p }); } }
  const q = S.bh(cells.map(c => c.p)), q2 = S.bh(cells.map(c => c.p2)); cells.forEach((c, i) => { c.q = q[i]; c.q2 = q2[i]; c.robust = c.q < 0.05 && c.q2 < 0.05 && Math.sign(c.rho) === Math.sign(c.rho2); });
  const cw = 58, rh = 26, left = 190, top = 130, W = Math.max(700, left + ks.length * cw + 40), H = top + els.length * rh + 60, cv = document.getElementById('co-c1'), c = prep(cv, W, H);
  head(c, `Element against kind of ${T.find}: rank correlation (rho)`, `${last.units.length} ${unitWord()}s · red = go up together, blue = one goes up as the other goes down · * = holds after correcting for ${cells.length} tests and under both share and count · † = only under one`);
  ks.forEach((k, j) => { c.save(); c.translate(left + j * cw + cw / 2, top - 8); c.rotate(-Math.PI / 4); c.fillStyle = INK; c.font = `11px ${FONT}`; c.textAlign = 'left'; c.fillText(kindShort(k), 0, 0); c.restore(); });
  els.forEach((e, i) => { c.fillStyle = INK; c.font = `12px ${FONT}`; c.textAlign = 'right'; c.fillText(e, left - 8, top + i * rh + rh / 2);
    ks.forEach((k, j) => { const x = cells[i * ks.length + j], a = Number.isFinite(x.rho) ? Math.min(1, Math.abs(x.rho) / 0.6) : 0;
      c.fillStyle = x.rho >= 0 ? `rgba(196,70,50,${a * 0.9})` : `rgba(50,110,180,${a * 0.9})`; c.fillRect(left + j * cw, top + i * rh, cw - 1, rh - 1); c.strokeStyle = '#ece9e1'; c.strokeRect(left + j * cw, top + i * rh, cw - 1, rh - 1);
      if (Number.isFinite(x.rho)) { c.fillStyle = a > 0.55 ? '#fff' : INK; c.font = `10.5px ${FONT}`; c.textAlign = 'center'; c.fillText(`${x.rho.toFixed(2)}${x.robust ? S.stars(x.q) : x.q < 0.05 ? '†' : ''}`, left + j * cw + cw / 2, top + i * rh + rh / 2); } }); });
  const sig = cells.filter(x => x.robust).sort((a, b) => a.q - b.q || Math.abs(b.rho) - Math.abs(a.rho));
  return { title: 'Everything against everything', file: 'correlations_matrix',
    help: `<p>Every square compares one <b>element</b> (row) with one <b>kind of ${T.find}</b> (column) across all ${last.units.length} ${unitWord()}s. The number is the rank correlation, <b>rho</b>, from −1 to +1.</p>
      <ul><li><b>Red, positive:</b> units with more of the element tend to have more of that ${T.find}.</li><li><b>Blue, negative:</b> the opposite.</li><li><b>Pale (near 0):</b> no link.</li><li><b>*</b> marks links that are still convincing after correcting for testing ${cells.length} pairs at once (without that correction, a few of every 20 squares would look “significant” by luck alone) <i>and</i> that appear both when ${T.finds} are measured as shares and as counts. <b>†</b> means only one of the two: shares always add to 100 %, so a rise in one kind pushes the others down, and counts grow with the amount of soil dug.</li></ul>`,
    words: sig.length ? `<b>${sig.length}</b> of ${cells.length} pairs hold up under both measures:<br>${sig.slice(0, 6).map(x => `<b>${D.esc(x.e)}</b> and <b>${D.esc(x.k)}</b>: ${S.rhoWords(x.rho)} (rho ${x.rho.toFixed(2)}, q ${pfmt(x.q)})`).join('<br>')}` : `<b>No pair stands out</b> once ${cells.length} tests are allowed for. ${cells.filter(x => x.p < 0.05).length} pairs have p &lt; 0.05 before correcting, which is about what chance alone gives.`,
    table: tableHTML(['Element', 'Kind', 'n', 'rho', 'p', 'q'], [...cells].filter(x => Number.isFinite(x.rho)).sort((a, b) => a.q - b.q || Math.abs(b.rho) - Math.abs(a.rho)).slice(0, 60).map(x => [x.e, kindShort(x.k), x.n, x.rho.toFixed(2), pfmt(x.p), pfmt(x.q)])),
    caution: `The table lists the 60 strongest pairs; the CSV has them all. Tests of neighbouring ${T.contexts} are not fully independent, so treat p-values as a guide.`,
    csv: [['element', 'kind', 'units', 'rho', 'p_permutation', 'q_bh', `rho_${other}`, `q_${other}`, 'holds_both_ways'], ...cells.map(x => [x.e, x.k, x.n, x.rho, x.p, x.q, x.rho2, x.q2, x.robust ? 'yes' : 'no'])] };
}

// ---------------------------------------------------------------------------------------------
// View 4: does it change with height?
// ---------------------------------------------------------------------------------------------
function viewHeight() {
  const e = st.elem, k = st.elems.indexOf(e), cv = document.getElementById('co-c1');
  let pts = last.units.flatMap(u => u.samples.map(s => ({ z: s.z, v: s.v[k], u: u.label }))).filter(p => Number.isFinite(p.z) && Number.isFinite(p.v)), basis = 'sample';
  if (pts.length < 8) { pts = last.units.filter(u => Number.isFinite(u.z) && Number.isFinite(u.el[e])).map(u => ({ z: u.z, v: u.el[e], u: u.label })); basis = 'unit'; }
  if (pts.length < 8) { prep(cv, 760, 80); head(cv.getContext('2d'), 'No elevation', 'Choose an Elevation column in section 1 (at least 8 samples with one).'); return { title: 'No elevation yet', help: '<p>This view needs the height each sample was taken at. In section 1, open “Coordinates and elevation” and choose the elevation column.</p>', table: '', csv: [], file: 'none' }; }
  const sp = S.spearman(pts.map(p => p.z), pts.map(p => p.v), { perms: 4999 }), tr = S.trend(pts.map(p => p.z), pts.map(p => p.v), 6);
  const all = st.elems.map((en, i) => { const q = last.units.flatMap(u => u.samples.map(s => ({ z: s.z, v: s.v[i] }))).filter(p => Number.isFinite(p.z) && Number.isFinite(p.v)); return { e: en, ...(q.length >= 8 ? S.spearman(q.map(p => p.z), q.map(p => p.v), { perms: 1999, seed: 5 }) : { n: q.length, rho: NaN, p: NaN }) }; });
  const qa = S.bh(all.map(a => a.p)); all.forEach((a, i) => { a.q = qa[i]; });
  const W = 760, H = 520, c = prep(cv, W, H), L = 70, R = 30, T = 64, B = 56, zs = pts.map(p => p.z), vs = pts.map(p => p.v);
  const z0 = Math.min(...zs), z1 = Math.max(...zs), v0 = Math.min(0, ...vs), v1 = Math.max(...vs) * 1.05, X = (v) => L + (W - L - R) * (v - z0) / Math.max(1e-9, z1 - z0), Y = (v) => H - B - (H - T - B) * (v - v0) / Math.max(1e-9, v1 - v0);
  head(c, `${e} against elevation`, `${pts.length} ${basis === 'sample' ? 'samples' : unitWord() + 's'} · rho ${fmt(sp.rho, 2)}, p ${pfmt(sp.p)} · the line joins the middle value of ${tr.length} equal slices`);
  c.strokeStyle = GRID; c.fillStyle = MUTE; c.font = `11px ${FONT}`;
  for (let i = 0; i <= 5; i++) { const v = v0 + (v1 - v0) * i / 5, z = z0 + (z1 - z0) * i / 5; c.beginPath(); c.moveTo(L, Y(v)); c.lineTo(W - R, Y(v)); c.stroke(); c.textAlign = 'right'; c.fillText(fmt(v, 2), L - 6, Y(v)); c.beginPath(); c.moveTo(X(z), T); c.lineTo(X(z), H - B); c.stroke(); c.textAlign = 'center'; c.fillText(z.toFixed(2), X(z), H - B + 14); }
  c.fillStyle = INK; c.textAlign = 'center'; c.fillText('elevation (m)', (L + W - R) / 2, H - 14); c.save(); c.translate(16, (T + H - B) / 2); c.rotate(-Math.PI / 2); c.fillText(e, 0, 0); c.restore();
  const { cut } = S.highRule(vs, st.hi);
  pts.forEach(p => { c.fillStyle = p.v >= cut ? 'rgba(196,69,47,.75)' : 'rgba(110,130,150,.65)'; c.beginPath(); c.arc(X(p.z), Y(p.v), 4, 0, 7); c.fill(); });
  if (tr.length > 1) { c.strokeStyle = INK; c.lineWidth = 2.4; c.beginPath(); tr.forEach(([x, y], i) => i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))); c.stroke(); c.lineWidth = 1; tr.forEach(([x, y]) => { c.fillStyle = INK; c.beginPath(); c.arc(X(x), Y(y), 4, 0, 7); c.fill(); }); }
  return { title: `${e} and elevation`, file: file(`correlations_height_${e}`),
    help: `<p>Each dot is one ${basis === 'sample' ? 'soil sample' : unitWord()}: how high it was (across) and how much <b>${D.esc(e)}</b> it held (up). <b>Red</b> dots are the “high” readings.</p>
      <p>The <b>black line</b> joins the middle value in each slice of elevation, so you can see the trend without being misled by single odd samples. A line that climbs means more ${D.esc(e)} higher up; one that falls, lower down.</p>
      <p><b>rho</b> sums it up from −1 (always falls with height) to +1 (always rises); near 0 means no relationship.</p>`,
    words: `For ${D.esc(e)}, there is <b>${S.rhoWords(sp.rho)}</b> with elevation (rho ${fmt(sp.rho, 2)}, p ${pfmt(sp.p)}, n ${sp.n}). ${sp.p < 0.05 ? `Readings tend to ${sp.rho > 0 ? 'rise' : 'fall'} with height.` : 'This could easily be chance.'}${basis === 'unit' ? ' (Using one height per unit: the table has no elevation per sample.)' : ''}`,
    table: tableHTML(['Element', 'n', 'rho', 'p', 'q'], all.filter(a => Number.isFinite(a.rho)).sort((a, b) => a.q - b.q).map(a => [a.e, a.n, a.rho.toFixed(2), pfmt(a.p), pfmt(a.q)])),
    caution: 'Elevation also tracks layers (deeper = older) and the distance between samples, so a trend may reflect a layer boundary or one deposit, not a process that acted with height.',
    csv: [['unit', 'elevation', e], ...pts.map(p => [p.u, p.z, p.v])] };
}
