// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// The Charts tab: charts of finds per context, trench, area or phase, drawn large in their own tab, with the numbers
// behind them, and added to a layout page as a picture.
//
// Where the numbers come from (the two sources of the "Data from" choice):
//   · Database finds   the [bulk.*] sources of config.toml (pottery by fabric, by shape, by weight, analysed sherds with all
//                      their columns, obsidian, metal...). The server adds them up per ASU / context; the viewer rolls the ASUs
//                      up into their context and groups them by context, trench, area or phase. Nothing needs drawing on the map.
//   · My analyses      the Bulk-finds analyses already in the project (tables like soil chemistry or bone from a GeoPackage).
// Both give "units" (a context, a trench...) each holding counts per kind, so every chart works on both.
//
// Charts (all computed from the counts shown):
//   Composition        100 % bars: what each unit is made of (fabric, shape, decoration...)
//   Compare groups     the same kinds side by side for chosen units: share in %
//   Diversity          richness, Shannon H', Simpson 1 - D, evenness per unit; light bars = under 30 counted
//   Rarefaction        expected number of kinds if every unit were sampled at the same size (compares unequal samples)
//   Cross-table        two columns against each other (e.g. fabric × vessel shape) as a heat map with a chi-square test
//   Pie charts / Box plot   as before (box plot needs a table of readings)
import * as CH from './charts.js';
import { jpegsToPdf } from './layout.js';
import { profile, T, say, TW } from './profile.js';
import { findRows } from './datalinks.js';

let D = null, el = null, built = false;
const st = {
  mode: 'db', src: null, cat: null, level: 'context', trench: '', chart: 'comp', idx: 'H', n: 20, sort: 'area', keep: 0, merge: false, skip: '', skipRows: [],
  a: null, b: null, pick: null, an: null, minN: 0,
  tb: null, tcat: null, tgrp: null, tmeas: 'count', tnum: null,                 // Library tables: table id, break down by, one row per, count or sum, numeric column for box plots
  style: { title: '', sub: '', fontScale: 1, family: '', bg: 'white', palette: 'default', colors: {}, legend: { pos: 'tr', dx: 0, dy: 0 } },
};
const PALETTES = {
  default: null,
  'colour-blind safe': ['#E69F00', '#56B4E9', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7', '#000000', '#999999', '#8dd3c7', '#bebada', '#fb8072', '#80b1d3', '#fdb462'],
  'earth tones': ['#8c510a', '#bf812d', '#dfc27d', '#c7a46b', '#80cdc1', '#35978f', '#01665e', '#a6611a', '#d8b365', '#5ab4ac', '#7f6a4d', '#b36b3c', '#6b8e5a', '#3d5a6c'],
  'greys (for print)': ['#1a1a1a', '#4d4d4d', '#808080', '#a6a6a6', '#c8c8c8', '#e0e0e0', '#333333', '#666666', '#999999', '#bbbbbb', '#d4d4d4', '#2b2b2b', '#707070', '#b0b0b0'],
  'blues': ['#08306b', '#2171b5', '#6baed6', '#c6dbef', '#084594', '#4292c6', '#9ecae1', '#deebf7', '#08519c', '#3182bd', '#7fb1d8', '#b3cde3', '#274c77', '#a3c4dc'],
};
const FONTS = [['', 'Default (Segoe UI)'], ['Arial, Helvetica, sans-serif', 'Arial'], ['Georgia, serif', 'Georgia'], ['"Times New Roman", Times, serif', 'Times New Roman'], ['"Courier New", monospace', 'Courier']];
const palette = () => PALETTES[st.style.palette] || D.PALETTE;
const cache = new Map();                 // "src|measure|category" -> rows from the server
let sources = [], view = null, sourcesTried = false, drawn = 0;

export function initCharts(deps) { D = deps; el = document.getElementById('charts'); }
export const chartsDrawn = () => drawn;

const NOT_A_KIND = /uuid|^bag$|^sherd$|^piece$|^find$|identifier|^date|comment|description|features|^vessels$|^sherds$|^grams$|^objects$|^link$/i;
const natural = (x, y) => String(x).localeCompare(String(y), undefined, { numeric: true });
const sep = '\u001f';

export function showChartsTab(on) {
  if (!el) return;
  el.hidden = !on;
  if (!on) return;
  if (!built) build();
  refresh();
}

function build() {
  built = true;
  el.innerHTML = `<div class="gal-list ch-left" id="ch-left"></div>
    <div class="gal-view ch-main"><div id="ch-note" class="small muted ch-note"></div><canvas id="ch-canvas" class="ch-canvas"></canvas></div>
    <div class="gal-info ch-right" id="ch-right"></div>`;
}

const layer = () => D.project();
// ---- Library tables as a source of counts: any table of the project (Data → Tables…) ----
const tblList = () => (D.tables ? D.tables() : []);
const tblNow = () => tblList().find(t => t.id === st.tb) || null;
const tblNumeric = (t) => (t?.columns || []).filter(c => c.type === 'integer' || c.type === 'number');
const numOf = (v) => { const x = Number(String(v ?? '').trim().replace(',', '.')); return String(v ?? '').trim() !== '' && Number.isFinite(x) ? x : null; };
/** Defaults for the table choices (first table; its text column with the fewest kinds as the break-down; its key as the row). */
function tblDefaults() {
  const ts = tblList(); if (!ts.length) return;
  if (!ts.some(t => t.id === st.tb)) { st.tb = ts[0].id; st.tcat = st.tgrp = st.tnum = null; st.tmeas = 'count'; }
  const t = tblNow(), names = t.columns.map(c => c.name);
  if (!names.includes(st.tcat)) {
    const kinds = (n) => { const i = names.indexOf(n); return new Set(t.rows.map(r => String(r[i] ?? '').trim()).filter(Boolean)).size; };
    const kindish = (n) => /fabric|ware|type|shape|form|material|category|class|decoration|colour|color|period|phase|species|taxon|element|part/i.test(n) ? 0 : 1;
    st.tcat = names.filter(n => !t.key?.includes(n) && kinds(n) > 1 && kinds(n) <= 40).sort((a, b) => kindish(a) - kindish(b) || kinds(a) - kinds(b))[0] || names.find(n => !t.key?.includes(n)) || names[0];
  }
  if (!names.includes(st.tgrp)) st.tgrp = (t.key || []).find(k => k !== st.tcat && /context|ctx|id|number|no$/i.test(k)) || t.key?.find(k => k !== st.tcat) || names.find(n => n !== st.tcat) || names[0];
  if (st.tmeas !== 'count' && !names.includes(st.tmeas.replace(/^sum:/, ''))) st.tmeas = 'count';
  const nums = tblNumeric(t).map(c => c.name); if (!nums.includes(st.tnum)) st.tnum = nums[0] || null;
}
const analysisList = () => (layer()?.bulk || []).filter(b => D.analysisGroups && D.analysisReady(b));

// Material -> data: like the Bulk finds pane. The first list is the kind of find (every material of the configured sources, then every
// type of bag the database knows: animal bone, shell, stone... and all bags together), the second the data recorded for it.
const MAT_ALL = '*all', MAT_BAG = 'bag:';
let bagTypes = [];
const bagSrc = () => sources.find(b => b.category === 'bag_type') || sources.find(b => !b.material && /^bag totals/i.test(b.label));
const matOf = (s) => s?.material || MAT_ALL;
function materialList() {
  const out = [], seen = new Set();
  for (const x of sources) if (x.material && !seen.has(x.material)) { seen.add(x.material); out.push({ id: x.material, label: x.materialLabel || x.material }); }
  const known = new Set(out.map(m => m.id.toLowerCase().split(' ')[0]));
  if (bagSrc()) {
    for (const t of bagTypes) if (!known.has(String(t).toLowerCase())) out.push({ id: MAT_BAG + t, label: `${t} (${T.bag} totals)` });
    out.push({ id: MAT_ALL, label: `All materials (every ${T.bag})` });
  }
  return out;
}
const sourcesOfMat = (m) => (m.startsWith(MAT_BAG) || m === MAT_ALL) ? sources.filter(x => !x.material) : sources.filter(x => x.material === m);
/** The condition that narrows the bag totals to one bag type (none for a material with sources of its own). */
// Tables linked as "finds counted by context" (Link your data, datalinks.js) are sources like the database's own: they show in the
// Finds list here, and so in the Lasso and the Correlations tab. A linked source carries its rows; nothing is asked of the server.
let dbSources = [], linkedSig = null;
const linkedAsSources = (list) => list.filter(x => x.category).map(x => ({ name: `link:${x.id}`, label: `${x.name} (linked table)`, material: `link:${x.id}`, materialLabel: `${x.name} (linked table)`,
  category: x.category, fields: x.textCols, numeric: x.numeric, measure: x.count ? `sum:${x.count}` : 'count', linked: x,
  note: `${x.total} rows of your table; ${x.matched} found their ${T.context}${x.total - x.matched ? `, ${x.total - x.matched} did not (counted as not placed)` : ''}.` }));
async function loadSources() {
  const sig = D.linkedSig ? D.linkedSig() : '';
  if (sourcesTried && sig === linkedSig) return;
  if (sourcesTried) {                                              // only the linked tables changed: keep what the database said
    linkedSig = sig; for (const k of [...cache.keys()]) if (k.startsWith('link:')) cache.delete(k);
    sources = [...dbSources, ...linkedAsSources(D.linkedFinds ? await D.linkedFinds() : [])]; return;
  }
  sourcesTried = true; linkedSig = sig;
  try { dbSources = (await D.api.bulkSources()).filter(s => !s.error && s.category); } catch { dbSources = []; }
  sources = [...dbSources, ...linkedAsSources(D.linkedFinds ? await D.linkedFinds().catch(() => []) : [])];
  try { const b = bagSrc(); bagTypes = b ? (await D.api.bulkValues(b.name, b.category || 'bag_type')).map(x => x.v) : []; } catch { bagTypes = []; }
  if (!st.src) st.src = (sources.find(s => s.name === 'pottery_all') || sources.find(s => s.name === 'pottery_fabrics') || sources[0])?.name || null;
}
/** Finds list, grouped by the text before the colon: bag totals are the older counted data, analysed sherds are one row per sherd. */
const GROUP_NOTE = { 'Bag totals': 'Bag totals (counted per bag; mostly 2016-18)', 'Pottery': 'Pottery (analysed sherd by sherd, 2025-26; or all years together)', 'Obsidian': 'Obsidian (analysed pieces, or all years together)' };
function srcOptions(opt) {
  const list = sourcesOfMat(st.mat || MAT_ALL);
  if (list.length) return list.map(x => opt(x.name, x.label.includes(':') ? x.label.split(':').slice(1).join(':').trim() : x.label, st.src)).join('');
  const g = new Map();
  for (const x of sources) { const k = x.label.includes(':') ? x.label.split(':')[0] : 'Other'; (g.get(k) || g.set(k, []).get(k)).push(x); }
  return [...g].map(([k, l]) => `<optgroup label="${D.esc(GROUP_NOTE[k] || k)}">${l.map(x => opt(x.name, x.label.includes(':') ? x.label.split(':').slice(1).join(':').trim() : x.label, st.src)).join('')}</optgroup>`).join('');
}
const srcInfo = () => sources.find(s => s.name === st.src);

const DIV_HELP = `<details class="ch-help" open><summary>What is diversity?</summary>
  <p>Diversity says how varied a group of {finds} is, for example how many fabrics are in {aContext} and how evenly they share the sherds. {AContext} with 5 fabrics in equal parts is more diverse than one with 5 fabrics where one makes up 95 %.</p>
  <ul><li><b>Richness</b>: just the number of different kinds. It grows with sample size.</li>
  <li><b>Shannon H'</b>: counts kinds but gives rare ones less weight. 0 means only one kind; higher is more varied.</li>
  <li><b>Simpson 1 − D</b>: the chance that two {finds} picked at random are different kinds (0 to 1). Dominated by the common kinds.</li>
  <li><b>Evenness J</b>: 1 means all kinds are equally common; near 0 means one kind dominates.</li></ul>
  <p>Small samples (under 30 counted) are drawn in light bars. Their values are unreliable, and the Rarefaction chart compares them fairly.</p></details>`;
const RARE_HELP = `<details class="ch-help" open><summary>How to read this</summary>
  <p>Each line shows how many different kinds you would find if you had picked only that many {finds}. Samples differ in size, so this puts them on equal terms. A line that climbs higher at the same number of finds is more diverse; a line that flattens early has few kinds.</p></details>`;

/** Chart kinds that make sense for the current source and mode. */
function tblLeft1(opt) {
  const ts = tblList(), t = tblNow(); if (!t) return '';
  return `<label class="block">Table <select id="ch-tb">${ts.map(x => opt(x.id, `${x.name} (${x.rows.length.toLocaleString()} rows)`, st.tb)).join('')}</select></label>
    <label class="block" title="The column that splits the rows into kinds (fabric, shape, type…)">Break down by <select id="ch-tcat">${t.columns.map(c => opt(c.name, c.name, st.tcat)).join('')}</select></label>
    <label class="block">Count <select id="ch-tmeas">${opt('count', 'number of rows', st.tmeas)}${tblNumeric(t).map(c => opt(`sum:${c.name}`, `sum of ${c.name}`, st.tmeas)).join('')}</select></label>
    ${tblNumeric(t).length ? `<label class="block" title="For the box plot">Numeric column (box plot) <select id="ch-tnum">${tblNumeric(t).map(c => opt(c.name, c.name, st.tnum)).join('')}</select></label>` : ''}`;
}
function tblLeft2(opt) {
  const t = tblNow(); if (!t) return '';
  return `<label class="block" title="One bar per value of this column (${T.aContext}, a trench, a phase…)">One chart row per <select id="ch-tgrp">${t.columns.map(c => opt(c.name, c.name, st.tgrp)).join('')}</select></label>
    <div class="muted small">Rows with an empty value are counted as "(blank)".</div>`;
}
function chartChoices() {
  const out = [['comp', 'Composition (100 % bars)'], ['compare', 'Compare groups'], ['div', 'Diversity'], ['rare', 'Rarefaction curves'], ['pie', 'Pie charts']];
  if (st.mode === 'db') out.splice(4, 0, ['cross', 'Cross-table of two columns (heat map)']);
  if (st.mode === 'tbl' && tblNumeric(tblNow()).length) out.push(['box', 'Box plot of a numeric column']);
  if (st.mode === 'an') {
    const b = (layer()?.bulk || []).find(x => x.id === st.an);
    if (b && D.analysisReady(b) && D.analysisGroups(b).some(g => g.t.vals?.length > 1)) out.push(['box', 'Box plot of readings']);
  }
  return out;
}

async function refresh() {
  await loadSources();
  renderLeft();
  await draw();
}

function renderLeft() {
  const left = document.getElementById('ch-left'), esc = D.esc;
  const an = analysisList();
  if (st.mode === 'tbl' && !tblList().length) st.mode = 'db';
  if (st.mode === 'tbl') tblDefaults();
  if (st.mode === 'an' && !an.length) st.mode = 'db';
  if (st.mode === 'an' && !an.some(b => b.id === st.an)) st.an = an[0]?.id;
  const s = srcInfo(), cols = (s?.fields || []).filter(f => !NOT_A_KIND.test(f));
  if (s && (!st.cat || !(s.fields || []).includes(st.cat))) st.cat = s.category;
  if (!st.mat || !materialList().some(m => m.id === st.mat)) st.mat = matOf(s);
  if (st.src && !sourcesOfMat(st.mat).some(x => x.name === st.src)) { const f = sourcesOfMat(st.mat)[0]; if (f) { st.src = f.name; st.cat = null; st.a = st.b = null; } }
  if (st.mode === 'db' && s) {
    if (!st.a || !cols.includes(st.a)) st.a = cols.includes(st.cat) ? st.cat : cols[0];
    if (!st.b || !cols.includes(st.b) || st.b === st.a) st.b = cols.find(c => c !== st.a && /vessel_shape/i.test(c)) || cols.find(c => c !== st.a && /shape|decoration|surface/i.test(c)) || cols.find(c => c !== st.a);
  }
  const levels = [['context', T.Context], ['trench', 'Trench'], ['area', 'Project / area'], ['phase', 'Phase (all trenches)'], ['trenchphase', 'Trench and phase']];
  if (!levels.some(l => l[0] === st.level)) st.level = 'context';
  const choices = chartChoices();
  if (!choices.some(c => c[0] === st.chart)) st.chart = 'comp';
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`;
  left.innerHTML = `<h3>Charts</h3>
    <div class="small muted">Charts of ${T.finds} per ${T.context}, trench, area or phase. Pick the data, then the chart.</div>
    <div class="ch-sec"><h4>1. Data</h4>
      <label class="block">Data from <select id="ch-mode">${opt('db', `Database ${T.finds} (pottery, obsidian, metal…)`, st.mode)}${an.length ? opt('an', `My ${T.Bulks} analyses (tables in this project)`, st.mode) : ''}${tblList().length ? opt('tbl', 'My tables (spreadsheets in this project)', st.mode) : ''}</select></label>
      ${st.mode === 'db' ? `<label class="block" title="The kind of ${T.find}: pottery, obsidian, animal bone, shell, metal... (every type of ${T.bag} in the database is listed)">Material <select id="ch-mat">${materialList().map(m => opt(m.id, m.label, st.mat)).join('')}</select></label>
        <label class="block">Data <select id="ch-src">${srcOptions(opt)}</select></label>
        <label class="block" title="The column that splits the ${T.finds} into kinds (fabric, shape, decoration…)">Break down by <select id="ch-cat">${(cols.length ? cols : [st.cat].filter(Boolean)).map(c => opt(c, String(c).replace(/_/g, ' '), st.cat)).join('')}</select></label>
        <div class="muted small">${s ? `Counting: ${esc(s.measure === 'count' ? 'number of records' : s.measure.replace('sum:', 'sum of '))}` : ''}</div>`
      : st.mode === 'tbl' ? tblLeft1(opt)
      : `<label class="block">Analysis <select id="ch-an">${an.map(b => opt(b.id, b.name, st.an)).join('')}</select></label>`}
    </div>
    <div class="ch-sec"><h4>2. Group by</h4>
      ${st.mode === 'db' ? `<label class="block">One chart row per <select id="ch-level">${levels.map(([v, l]) => opt(v, l, st.level)).join('')}</select></label>
        <label class="block">Only trench <select id="ch-trench"><option value="">All trenches</option>${(view?.trenches || []).map(t => opt(t, `Trench ${t}`, st.trench)).join('')}</select></label>` : st.mode === 'tbl' ? tblLeft2(opt) : `<div class="muted small">Each row is one ${T.context} of the analysis.</div>`}
      <label class="block" title="Leave out units with fewer ${T.finds} than this: tiny samples give misleading shares">Leave out units with fewer than <input type="number" id="ch-minn" min="0" value="${st.minN}" style="width:56px"> ${T.finds}</label>
      <details class="ch-leave" id="ch-leave" ${st.skip || st.skipRows?.length ? 'open' : ''}><summary title="Take trenches or single rows off the chart (nothing is deleted)">Leave out of the chart <span id="ch-leave-n" class="muted"></span></summary>
        <div class="small muted">Tick what to remove. It is only hidden from the chart; untick to bring it back.</div>
        <div class="small ch-leave-h"><b>Trenches</b> <button type="button" class="small-btn" id="ch-lv-t-none" title="Show every trench again">Show all</button></div><div id="ch-leave-t" class="ch-leave-list"></div>
        <div class="small ch-leave-h"><b>Rows</b> <span class="muted">(whatever one chart row is: trench, ${T.context}, phase…)</span> <button type="button" class="small-btn" id="ch-lv-r-none" title="Show every row again">Show all</button></div><div id="ch-leave-r" class="ch-leave-list"></div>
      </details>
    </div>
    <div class="ch-sec"><h4>3. Chart</h4>
      <label class="block"><select id="ch-chart">${choices.map(([v, l]) => opt(v, l, st.chart)).join('')}</select></label>
      <div id="ch-opts"></div>
    </div>
    <div class="ch-sec"><h4>4. Look</h4>
      <label class="block">Title <input type="text" id="ch-title" placeholder="automatic" value="${esc(st.style.title)}"></label>
      <label class="block">Note line under the title <input type="text" id="ch-sub" placeholder="automatic" value="${esc(st.style.sub)}"></label>
      <label class="block">Text size <select id="ch-fs">${[[0.8, 'Smaller'], [1, 'Normal'], [1.2, 'Larger'], [1.5, 'Much larger']].map(([v, l]) => opt(String(v), l, String(st.style.fontScale))).join('')}</select></label>
      <label class="block">Typeface <select id="ch-fam">${FONTS.map(([v, l]) => opt(v, l, st.style.family)).join('')}</select></label>
      <label class="block">Background <select id="ch-bg">${opt('white', 'White', st.style.bg)}${opt('transparent', 'Transparent (PNG only)', st.style.bg)}</select></label>
      <label class="block" title="You can also drag the legend with the mouse, right on the chart">Legend <select id="ch-leg">${[['tr', 'Top right (default)'], ['mr', 'Middle right'], ['br', 'Bottom right'], ['none', 'Hidden']].map(([v, l]) => opt(v, l, st.style.legend?.pos || 'tr')).join('')}</select> <button type="button" id="ch-leg-reset" class="small" title="Put the legend back where this choice puts it">Reset</button></label>
      <div class="small muted" style="margin:-2px 0 4px">Tip: drag the legend on the chart to move it.</div>
      <label class="block">Colour set <select id="ch-pal">${Object.keys(PALETTES).map(k => opt(k, k, st.style.palette)).join('')}</select></label>
      <div class="small muted">Click a colour to change it:</div><div id="ch-cols" class="ch-cols"></div>
      <button class="small-btn" id="ch-cols-reset">Reset colours and text</button>
    </div>`;
  const opts = document.getElementById('ch-opts');
  const nSel = `<label class="block">Show <select id="ch-n">${[[12, '12 units'], [20, '20 units'], [40, '40 units'], [0, 'all']].map(([v, l]) => opt(String(v), l, String(st.n))).join('')}</select></label>
      <label class="block">Order <select id="ch-sort">${opt('area', 'by area, then name', st.sort)}${opt('name', 'by name / number', st.sort)}${opt('total', 'largest sample first', st.sort)}</select></label>
      ${st.mode === 'db' && st.chart !== 'cross' && st.chart !== 'box' ? `<label class="block" title="Joins kinds that only differ by a number or letter in brackets at the end of the name, e.g. Granitic (13) and Granitic become Granitic. Off by default because the numbered ones are separate entries in the database."><input type="checkbox" id="ch-merge" ${st.merge ? 'checked' : ''}> Merge numbered variants (Granitic (13) → Granitic)</label>
      <details class="ch-areas" ${layer()?.chartAreas ? 'open' : ''}><summary title="Group the rows under area names, shown sideways at the left with a dashed line between areas">Areas (group the rows)</summary>
        <textarea id="ch-areas" rows="7" spellcheck="false" placeholder="${esc(profile.examples.areas)}">${esc(layer()?.chartAreas || '')}</textarea>
        <div class="small muted">One area per line: its name, a colon, then its trench codes or the database's own area names (e.g. Special Deposit South). The name is the text written at the left (change it as you like) and the order of the lines is the order on the chart. Trenches not listed use the database's area, if it has one. Works with "by area, then name" in Order.</div>
        <button type="button" class="small-btn" id="ch-areas-fill" title="Fill the box with the areas the database knows for the trenches in this chart">Start from the database's areas</button>
      </details>` : ''}`;
  if (st.chart === 'div') opts.innerHTML = `<label class="block">Index <select id="ch-idx">${Object.entries(D.DIV_LABEL).map(([k, l]) => opt(k, l, st.idx)).join('')}</select></label>` + nSel + say(DIV_HELP);
  else if (st.chart === 'cross') opts.innerHTML = `<label class="block">Rows <select id="ch-a">${cols.map(c => opt(c, c.replace(/_/g, ' '), st.a)).join('')}</select></label>
      <label class="block">Columns <select id="ch-b">${cols.map(c => opt(c, c.replace(/_/g, ' '), st.b)).join('')}</select></label>
      <div class="muted small">Counts every record that has both. Uses the "Only trench" choice; the group-by row does not apply.</div>`;
  else if (st.chart === 'compare') opts.innerHTML = `<div class="muted small">Tick the units to compare (up to 8):</div><div id="ch-picks" class="ch-picks"></div>`;
  else if (st.chart === 'comp') opts.innerHTML = nSel + `<label class="block">Kinds <select id="ch-keep" title="Rare kinds are often the interesting ones, so by default every kind has its own colour">${[[0, 'Every kind separate'], [20, '20 commonest, rest together'], [12, '12 commonest, rest together'], [8, '8 commonest, rest together']].map(([v, l]) => opt(String(v), l, String(st.keep))).join('')}</select></label>`;
  else opts.innerHTML = st.chart === 'rare' ? nSel + say(RARE_HELP) : nSel;
  const on = (id, fn) => { const x = document.getElementById(id); if (x) x.onchange = fn; };
  on('ch-mode', (e) => { st.mode = e.target.value; st.pick = null; refresh(); });
  on('ch-mat', (e) => { st.mat = e.target.value; const f = sourcesOfMat(st.mat)[0]; st.src = f?.name || st.src; st.cat = null; st.a = st.b = null; st.pick = null; refresh(); });
  on('ch-src', (e) => { st.src = e.target.value; st.cat = null; st.a = st.b = null; st.pick = null; refresh(); });
  on('ch-cat', (e) => { st.cat = e.target.value; st.pick = null; refresh(); });
  on('ch-an', (e) => { st.an = e.target.value; st.pick = null; refresh(); });
  on('ch-tb', (e) => { st.tb = e.target.value; st.tcat = st.tgrp = st.tnum = null; st.tmeas = 'count'; st.pick = null; st.skipRows = []; refresh(); });
  on('ch-tcat', (e) => { st.tcat = e.target.value; st.pick = null; refresh(); });
  on('ch-tgrp', (e) => { st.tgrp = e.target.value; st.pick = null; st.skipRows = []; refresh(); });
  on('ch-tmeas', (e) => { st.tmeas = e.target.value; st.pick = null; refresh(); });
  on('ch-tnum', (e) => { st.tnum = e.target.value; st.pick = null; refresh(); });
  on('ch-level', (e) => { st.level = e.target.value; st.pick = null; refresh(); });
  on('ch-trench', (e) => { st.trench = e.target.value; st.pick = null; refresh(); });
  let tmr = null; const later = (fn) => { clearTimeout(tmr); tmr = setTimeout(fn, 250); };
  const txt = (id, key) => { const x = document.getElementById(id); if (x) x.oninput = () => { st.style[key] = x.value; later(redrawCanvas); }; };
  txt('ch-title', 'title'); txt('ch-sub', 'sub');
  on('ch-fs', (e) => { st.style.fontScale = +e.target.value; redrawCanvas(); });
  on('ch-fam', (e) => { st.style.family = e.target.value; redrawCanvas(); });
  on('ch-bg', (e) => { st.style.bg = e.target.value; redrawCanvas(); });
  on('ch-leg', (e) => { st.style.legend = { pos: e.target.value, dx: 0, dy: 0 }; redrawCanvas(); });
  document.getElementById('ch-leg-reset').onclick = () => { st.style.legend = { pos: st.style.legend?.pos || 'tr', dx: 0, dy: 0 }; redrawCanvas(); };
  on('ch-pal', (e) => { st.style.palette = e.target.value; st.style.colors = {}; redrawCanvas(true); });
  document.getElementById('ch-cols-reset').onclick = () => { st.style = { title: '', sub: '', fontScale: 1, family: '', bg: 'white', palette: 'default', colors: {}, legend: { pos: 'tr', dx: 0, dy: 0 } }; renderLeftKeep(); redrawCanvas(true); };
  on('ch-minn', (e) => { st.minN = Math.max(0, +e.target.value || 0); st.pick = null; draw(); });
  on('ch-chart', (e) => { st.chart = e.target.value; refresh(); });
  on('ch-idx', (e) => { st.idx = e.target.value; draw(); });
  on('ch-n', (e) => { st.n = +e.target.value; draw(); });
  on('ch-keep', (e) => { st.keep = +e.target.value; draw(); });
  on('ch-merge', (e) => { st.merge = e.target.checked; draw(); });
  const ar = document.getElementById('ch-areas');
  if (ar) {
    let tm = 0; ar.oninput = () => { clearTimeout(tm); tm = setTimeout(() => { layer().chartAreas = ar.value; D.markDirty(); draw(); }, 500); };
    document.getElementById('ch-areas-fill').onclick = () => {
      const g = new Map(); for (const t of (view?.trenches || [])) { const a = (D.areaKeyOf(t) || '').split(' › ').pop(); if (a) (g.get(a) || g.set(a, []).get(a)).push(t); }
      ar.value = [...g].map(([a, ts]) => `${a}: ${ts.join(', ')}`).join('\n'); layer().chartAreas = ar.value; D.markDirty(); draw();
    };
  }
  on('ch-sort', (e) => { st.sort = e.target.value; draw(); });
  on('ch-a', (e) => { st.a = e.target.value; if (st.b === st.a) st.b = cols.find(c => c !== st.a); refresh(); });
  on('ch-b', (e) => { st.b = e.target.value; if (st.a === st.b) st.a = cols.find(c => c !== st.b); refresh(); });
  renderColours(legendNow);
}

// ---------------------------------------------------------------------------------------------
// Data -> units
// ---------------------------------------------------------------------------------------------

const measureOf = (s) => s?.measure || 'count';

async function rowsFor(catExpr, o = st) {
  const si = sources.find(x => x.name === o.src), conds = (o.mat || '').startsWith(MAT_BAG) ? [{ field: bagSrc()?.category || 'bag_type', op: '=', value: o.mat.slice(MAT_BAG.length) }] : [], key = `${o.src}|${measureOf(si)}|${catExpr}|${JSON.stringify(conds)}`;
  if (!cache.has(key)) cache.set(key, si?.linked ? findRows(si.linked, measureOf(si), catExpr, sep).map(r => ({ ...r, link: r.link ?? '' }))
    : await D.api.bulk(o.src, measureOf(si), catExpr, conds));
  return cache.get(key);
}
/** For the Correlations tab: the finds sources, and the finds of one source as units (per context, trench...) holding counts per kind. */
export async function chartSources() { await loadSources(); return sources; }
export async function dbUnits(o) { await loadSources(); return buildDb({ level: 'context', trench: '', skip: '', mat: MAT_ALL, ...o }); }
/** For the Lasso: every record of a source as rows { link, category, value } (the link is the ASU), and the area a trench belongs to. */
export async function bulkRowsFor(src, cat) { await loadSources(); const si = sources.find(x => x.name === src); if (!si) return []; return rowsFor(cat || si.category, { src, mat: MAT_ALL }); }
export function areaNameOfTrench(trench) { const a = areaOfTrench(trench); return a ? a.slice(a.indexOf('|') + 1) : null; }
export function resetChartData() { cache.clear(); sourcesTried = false; view = null; }

/** Where a row's link (an ASU or a context uuid) belongs: { ctx label, trench } or null. */
export function place(L, link) {
  const a = L.asu.get(link), cid = a?.ctx || (L.ctx.has(link) ? link : null), c = cid && L.ctx.get(cid);
  const trench = (c?.trench || a?.trench || '').toString().toUpperCase();
  if (!cid && !trench) return null;
  return { ctx: c?.label != null ? String(c.label) : null, trench, cid, phase: c?.phase || null };
}

export function unitKey(level, p, phase) {
  if (level === 'trench') return p.trench || '?';
  if (level === 'area') return D.areaKeyOf(p.trench) || '(no area)';
  if (level === 'phase') return phase || '(no phase)';
  if (level === 'trenchphase') return `${p.trench || '?'} · ${phase || '(no phase)'}`;
  return p.ctx != null ? `${p.trench ? p.trench + '/' : ''}${p.ctx}` : `${p.trench || '?'}/${String(p.cid || '').slice(0, 6)}`;
}

/** The areas written in the Areas box ("Dhaskalio: A, B, C" one area per line): the order of the lines is the order on the chart. */
function areaTable() {
  const text = String(layer()?.chartAreas || ''), order = [], of = new Map();
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(':'); if (i < 1) continue;
    const name = line.slice(0, i).trim(); if (!name) continue;
    if (!order.includes(name)) order.push(name);
    for (const t of line.slice(i + 1).split(/[,;]/)) { const k = t.trim().toUpperCase(); if (k) of.set(k, name); }
  }
  return { order, of };
}
/** Area of a trench: the Areas box first, then the database's own area; sorts in the order of the box. */
function areaOfTrench(trench, T = areaTable()) {
  const t = String(trench || '').trim(); if (!t) return null;
  const dbArea = (D.areaKeyOf(t) || '').split(' › ').pop() || '';
  const name = T.of.get(t.toUpperCase()) || (dbArea && T.of.get(dbArea.toUpperCase())) || dbArea;     // a trench code, or the database's area name, can be listed
  if (!name) return null;
  const i = T.order.indexOf(name);
  return `${String(i < 0 ? 500 : i).padStart(3, '0')}|${name}`;
}
function toUnits(map, areas) {
  return [...map.entries()].map(([label, cats]) => {
    const total = [...cats].filter(([k]) => k !== '(none)').reduce((s, [, v]) => s + v, 0);
    const ak = areas?.get(label) || null;
    return { label, cats, total, areaKey: ak, area: ak ? ak.slice(ak.indexOf('|') + 1) : null };
  });
}

async function buildDb(o = st) {
  const s = sources.find(x => x.name === o.src); if (!s) return { units: [], note: `No ${T.finds} sources are configured on the server.` };
  const byPhase = o.level === 'phase' || o.level === 'trenchphase';
  const usePhase = byPhase && !!s.fields?.includes('phase');       // the bag record carries its own phase; otherwise the phase of its context is used
  const [L, rows] = await Promise.all([D.links(), rowsFor(usePhase ? `phase|${o.cat}` : o.cat, o)]);     // the links and the finds are read at the same time
  const skip = new Set(String(o.skip || '').split(/[,;]/).map(x => x.trim().toUpperCase()).filter(Boolean)), AT = areaTable(), trenches = new Set(), map = new Map(), areaOf = new Map(); let used = 0, lost = 0;
  for (const r of rows) {
    const p = place(L, String(r.link)); const parts = usePhase ? String(r.category ?? '').split(sep) : null;
    if (!p && !usePhase) { lost += r.value || 0; continue; }
    if (p?.trench) trenches.add(p.trench);
    if (o.trench && p?.trench !== o.trench.toUpperCase()) continue;
    if (skip.has(String(p?.trench || '?').toUpperCase())) continue;
    const key = unitKey(o.level, p || { trench: '' }, (usePhase ? parts[0] : '') || p?.phase || '');
    const kind = usePhase ? (parts[1] ?? '(none)') : (r.category ?? '(none)');
    const m = map.get(key) || map.set(key, new Map()).get(key);
    if (p?.trench && !areaOf.has(key) && o.level !== 'area' && o.level !== 'phase') areaOf.set(key, areaOfTrench(p.trench, AT) || '');
    m.set(kind, (m.get(kind) || 0) + (r.value || 0)); used += r.value || 0;
  }
  let why = '';
  if (!rows.length) {
    try {
      const d = await D.api.bulkDiag(o.src);
      why = d.records === 0 ? ' This table has no records for the database account in use.'
        : d.linked === 0 ? ` The table has ${CH_fmt(d.records)} records but none is linked to ${T.aUnit} or ${T.context}, so they cannot be placed. The sherd's ${T.bag} or ${T.find} has no ${T.unit} in the database; the link has to be added to this source in config.toml.`
        : ` The table has ${CH_fmt(d.records)} records, ${CH_fmt(d.linked)} with a link, but this choice leaves none.`;
    } catch { /* diagnostics are optional */ }
  }
  const noPhase = byPhase && map.size && [...map.keys()].every(k => /\(no phase\)$/.test(k));
  const note = (noPhase ? `No phase is recorded for these ${T.contexts} yet, so everything is under "(no phase)"; it will fill in as phases are entered in the database. ` : '') + `${CH_fmt(used)} counted${lost > 0 ? `; ${CH_fmt(lost)} more could not be placed in ${T.aContext} (their ${T.unit} or ${T.context} has no link to a trench)` : ''}.${why}`;
  return { units: toUnits(map, areaOf), trenches: [...trenches].sort(natural), note };
}

/** Units from a library table: one per value of the "one row per" column, holding counts (or sums) per kind of the "break down by" column. */
async function buildTbl() {
  const t = tblNow(); if (!t) return { units: [], note: 'No table yet: add one in Data → Tables…' };
  const gi = t.columns.findIndex(c => c.name === st.tgrp), ci = t.columns.findIndex(c => c.name === st.tcat), sumCol = st.tmeas.startsWith('sum:') ? t.columns.findIndex(c => c.name === st.tmeas.slice(4)) : -1, ni = t.columns.findIndex(c => c.name === st.tnum);
  if (gi < 0 || ci < 0) return { units: [], note: 'Choose the columns.' };
  const map = new Map(); let used = 0, skipped = 0;
  for (const r of t.rows) {
    const g = String(r[gi] ?? '').trim() || '(blank)', k = String(r[ci] ?? '').trim() || '(none)';
    const add = sumCol >= 0 ? numOf(r[sumCol]) : 1; if (add === null) { skipped++; continue; }
    const u = map.get(g) || map.set(g, { label: g, cats: new Map(), vals: [], bdl: null, total: 0 }).get(g);
    u.cats.set(k, (u.cats.get(k) || 0) + add); if (k !== '(none)') u.total += add;
    const nv = ni >= 0 ? numOf(r[ni]) : null; if (nv !== null) u.vals.push(nv); used++;
  }
  const units = [...map.values()].sort((a, b) => natural(a.label, b.label));
  return { units, trenches: [], note: `${t.name}: ${used.toLocaleString()} rows in ${units.length} groups${skipped ? `; ${skipped} rows without a number left out of the sum` : ''}.` };
}
async function buildAn() {
  const b = (layer()?.bulk || []).find(x => x.id === st.an);
  if (!b || !D.analysisReady(b)) return { units: [], note: `Draw that analysis in ${T.Bulks} first.` };
  const gs = D.analysisGroups(b), units = gs.map(g => ({ label: g.label, cats: g.t.cats, vals: g.t.vals, bdl: g.t.bdl, total: [...g.t.cats].filter(([k]) => k !== '(none)').reduce((q, [, v]) => q + v, 0) }));
  return { units, trenches: [], note: `${units.length} ${T.contexts} in the analysis "${b.name}".`, b };
}
const CH_fmt = (v) => Math.round(v).toLocaleString('en-GB');

// ---------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------

/** A distinct extra colour for the kinds beyond the palette (golden-angle hues), as #rrggbb so a colour picker can show it. */
function extraColour(i) {
  const h = (i * 137.508) % 360, s = 0.62, l = [0.46, 0.56, 0.38][i % 3], a = s * Math.min(l, 1 - l);
  const f = (n) => { const k = (n + h / 30) % 12, c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return Math.round(255 * c).toString(16).padStart(2, '0'); };
  return `#${f(0)}${f(8)}${f(4)}`;
}
const RARER = 'Rarer kinds';
const colours = (names) => { const P = palette(); return (k) => { if (st.style.colors[k]) return st.style.colors[k]; if (k === RARER) return '#cfcdc5'; const i = Math.max(0, names.indexOf(k)); return i < P.length ? P[i] : extraColour(i); }; };

function rank(units, n, sort) {
  let u = units.filter(x => x.total > 0 && x.total >= st.minN);
  const byName = (x, y) => natural(x.label, y.label), byArea = (x, y) => natural(x.areaKey || '\uffff', y.areaKey || '\uffff') || natural(x.label, y.label);
  const order = sort === 'area' ? byArea : byName;
  u = sort === 'total' ? u.sort((x, y) => y.total - x.total) : u.sort(order);
  const shown = n ? (sort !== 'total' ? u.sort((x, y) => y.total - x.total).slice(0, n).sort(order) : u.slice(0, n)) : u;
  return { shown, all: u.length };
}
/** "Granitic (13)" and "Granitic" -> "Granitic": drops a bracket at the end of a kind's name and adds the counts together. */
const stripVariant = (k) => String(k).replace(/\s*\([^)]*\)\s*$/, '').trim() || String(k);
function mergeVariants(units) {
  return units.map(u => {
    if (!u.cats || !(u.cats instanceof Map)) return u;
    const m = new Map(); for (const [k, v] of u.cats) { const n = k === '(none)' ? k : stripVariant(k); m.set(n, (m.get(n) || 0) + v); }
    return { ...u, cats: m };
  });
}
function overall(units) {
  const t = new Map();
  for (const u of units) for (const [k, v] of u.cats) if (k !== '(none)') t.set(k, (t.get(k) || 0) + v);
  return [...t.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}
/** keep = 0: every kind stays its own entry (rare fabrics are often the interesting ones). keep = N: the N commonest stay,
 *  the rest are gathered into "Rarer kinds" (a name no real fabric has, so a fabric really called "Other" stays its own entry). */
function foldOther(units, keep) {
  const names = overall(units);
  if (!keep || names.length <= keep) return { names, units: units.map(u => ({ ...u, cats: new Map([...u.cats].filter(([k]) => k !== '(none)')) })) };
  const top = new Set(names.slice(0, keep));
  return { names: [...names.slice(0, keep), RARER],
    units: units.map(u => { const m = new Map(); for (const [k, v] of u.cats) { if (k === '(none)') continue; const kk = top.has(k) ? k : RARER; m.set(kk, (m.get(kk) || 0) + v); } return { ...u, cats: m }; }) };
}

const TITLE = () => {
  const s = srcInfo(), by = st.cat ? st.cat.replace(/_/g, ' ') : '';
  const lv = { context: 'context', trench: 'trench', area: 'project / area', phase: 'phase', trenchphase: 'trench and phase' }[st.level];
  if (st.mode === 'tbl') return `${tblNow()?.name || 'Table'} · by ${st.tcat || ''} · per ${st.tgrp || ''}${st.tmeas.startsWith('sum:') ? ` · sum of ${st.tmeas.slice(4)}` : ''}`;
  return st.mode === 'an' ? (view?.b?.name || 'Analysis') : `${s?.label?.replace(/^(Bag totals|Pottery|Obsidian|Metal)[^:]*: ?/i, '') || s?.label || ''} · by ${by} · per ${lv}`.replace(/^ · /, '');
};

/** The "Leave out of the chart" lists: trenches (st.skip, comma separated) and rows (st.skipRows, by label). Rows hidden here are
 *  removed from view.units after the lists are made from the full set, so they can always be ticked back. */
const skipSet = () => new Set(String(st.skip || '').split(/[,;]/).map(x => x.trim().toUpperCase()).filter(Boolean));
function fillLeave() {
  if (!view || !Array.isArray(view.units)) return;
  const esc = D.esc, T = document.getElementById('ch-leave-t'), R = document.getElementById('ch-leave-r');
  const rows = new Set(st.skipRows || []);
  view.allUnits = view.units;
  view.units = view.units.filter(u => !rows.has(u.label));
  if (!T || !R) return;
  const sk = skipSet(), trs = [...new Set([...(view.trenches || []), ...[...sk].filter(x => x !== '?')])].sort(natural);
  const box = (attr, val, label, on) => `<label class="small check"><input type="checkbox" ${attr}="${esc(val)}" ${on ? 'checked' : ''}> ${esc(label)}</label>`;
  T.innerHTML = st.mode === 'db' ? [...trs.map(t => box('data-t', t, `Trench ${t}`, sk.has(t.toUpperCase()))), box('data-t', '?', `(${TW.finds} with no trench)`, sk.has('?'))].join('') : '<div class="muted small">Not for analyses.</div>';
  const all = [...(view.allUnits || [])].sort((x, y) => natural(x.label, y.label));
  R.innerHTML = all.length ? all.map(u => box('data-r', u.label, u.label, rows.has(u.label))).join('') : '<div class="muted small">No rows yet.</div>';
  const n = sk.size + rows.size; document.getElementById('ch-leave-n').textContent = n ? `(${n} left out)` : '';
  T.onchange = () => { st.skip = [...T.querySelectorAll('input:checked')].map(i => i.dataset.t).join(', '); st.pick = null; draw(); };
  R.onchange = () => { st.skipRows = [...R.querySelectorAll('input:checked')].map(i => i.dataset.r); st.pick = null; draw(); };
  document.getElementById('ch-lv-t-none').onclick = () => { st.skip = ''; st.pick = null; draw(); };
  document.getElementById('ch-lv-r-none').onclick = () => { st.skipRows = []; st.pick = null; draw(); };
}
async function draw() {
  const note = document.getElementById('ch-note'), cv = document.getElementById('ch-canvas');
  if (!cv) return;
  wireLegendDrag(cv);
  note.textContent = 'Loading…';
  try {
    view = st.chart === 'cross' && st.mode === 'db' ? await buildCross() : st.mode === 'an' ? await buildAn() : st.mode === 'tbl' ? await buildTbl() : await buildDb();
  } catch (e) { note.textContent = `Could not get the data: ${e.message || e}`; return; }
  fillLeave();
  note.textContent = view.note || '';
  const res = plot(cv, false);
  renderRight(res); renderColours(res.legend || null);
  drawn++;
  const tr = document.getElementById('ch-trench'); if (tr && view.trenches && tr.options.length - 1 !== view.trenches.length) renderLeftKeep();
}
let legendNow = null;
/** Drag the legend with the mouse: the box comes from the last drawing; moves are stored as pixel offsets in the look. */
/** Hover tip on the coloured parts of a chart: the kind (as in the legend), its count and share, and the row (trench, context, area…) it is in. */
const LEVEL_WORD = { context: 'context', trench: 'trench', area: 'area', phase: 'phase', trenchphase: '' };
function wireChartTip(cv) {
  if (!cv || cv.__tip) return; cv.__tip = true;
  let tip = document.getElementById('ch-tip');
  if (!tip) { tip = document.createElement('div'); tip.id = 'ch-tip'; tip.hidden = true; document.body.appendChild(tip); }
  const find = (p) => (cv.__hits || []).find(h => h.r !== undefined
    ? (() => { const dx = p.x - h.cx, dy = p.y - h.cy; if (dx * dx + dy * dy > h.r * h.r) return false; let a = Math.atan2(dy, dx); while (a < h.a0 - 1e-9) a += Math.PI * 2; return a <= h.a1 + 1e-9 || h.a1 - h.a0 >= Math.PI * 2 - 1e-6; })()
    : p.x >= h.x && p.x <= h.x + h.w && p.y >= h.y && p.y <= h.y + h.h);
  const pt = (e) => { const r = cv.getBoundingClientRect(), k = (parseFloat(cv.style.width) || r.width) / r.width; return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k }; };
  cv.addEventListener('pointermove', (e) => {
    if (e.buttons) { tip.hidden = true; return; }
    const h = find(pt(e));
    if (!h) { tip.hidden = true; return; }
    const word = LEVEL_WORD[st.level] ? `${LEVEL_WORD[st.level]} ` : '';
    const D2 = D.esc;
    tip.innerHTML = h.plain ? D2(h.plain)
      : `<span class="sw" style="background:${D2(h.color)}"></span><b>${D2(h.kind)}</b><br>${CH_fmt(h.count)} of ${CH_fmt(h.total)} (${(100 * h.count / h.total).toFixed(h.count / h.total < 0.1 ? 1 : 0)} %)<br><span class="muted">in ${D2(word)}${D2(h.unit)}${h.area ? ` · ${D2(h.area)}` : ''}</span>`;
    tip.hidden = false;
    const w = tip.offsetWidth, hh = tip.offsetHeight;
    tip.style.left = `${Math.min(e.clientX + 14, window.innerWidth - w - 8)}px`; tip.style.top = `${Math.min(e.clientY + 14, window.innerHeight - hh - 8)}px`;
  });
  cv.addEventListener('pointerleave', () => { tip.hidden = true; });
}
function wireLegendDrag(cv) {
  if (!cv || cv.__legDrag) return; cv.__legDrag = true;
  wireChartTip(cv);
  const pt = (e) => { const r = cv.getBoundingClientRect(), k = (parseFloat(cv.style.width) || r.width) / r.width; return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k }; };
  const inside = (p) => { const b = CH.legendBox?.(); return b && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h; };
  let drag = null, raf = 0;
  cv.addEventListener('pointermove', (e) => {
    const p = pt(e);
    if (!drag) { cv.style.cursor = inside(p) ? 'grab' : ''; return; }
    const lg = st.style.legend || (st.style.legend = { pos: 'tr', dx: 0, dy: 0 });
    lg.dx = drag.dx + (p.x - drag.x); lg.dy = drag.dy + (p.y - drag.y);
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; redrawCanvas(); });
  });
  cv.addEventListener('pointerdown', (e) => {
    const p = pt(e); if (!inside(p)) return;
    const lg = st.style.legend || (st.style.legend = { pos: 'tr', dx: 0, dy: 0 });
    drag = { x: p.x, y: p.y, dx: lg.dx || 0, dy: lg.dy || 0 }; cv.setPointerCapture?.(e.pointerId); cv.style.cursor = 'grabbing'; e.preventDefault();
  });
  const end = () => { if (drag) { drag = null; cv.style.cursor = 'grab'; D.markDirty?.(); } };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
}
/** Redraw only the picture (after a look change); the data is not fetched again. */
function redrawCanvas(listToo) {
  const cv = document.getElementById('ch-canvas'); if (!cv || !view) return;
  wireLegendDrag(cv); const res = plot(cv, true); legendNow = res.legend || null;
  if (listToo) renderColours(legendNow);
}
function renderColours(names) {
  legendNow = names; const box = document.getElementById('ch-cols'); if (!box) return;
  if (!names?.length) { box.innerHTML = '<span class="muted small">(this chart has no colour key)</span>'; return; }
  const colorOf = colours(names), esc = D.esc;
  box.innerHTML = names.map(k => `<label class="ch-col" title="${esc(k)}"><input type="color" data-k="${esc(k)}" value="${esc(colorOf(k))}"><span>${esc(String(k).slice(0, 24))}</span></label>`).join('');
  box.oninput = (e) => { const i = e.target.closest('input[type=color]'); if (!i) return; st.style.colors[i.dataset.k] = i.value; redrawCanvas(); };
}
function renderLeftKeep() { const a = document.activeElement?.id; renderLeft(); if (a) document.getElementById(a)?.focus?.(); }

/** Draw the current chart on a canvas; returns { help, stats, rows } for the right-hand panel. */
function plot(cv, quiet, forExport) {
  const S = st.style, res = CH.withStyle({ title: S.title, sub: S.sub, fontScale: S.fontScale, family: S.family, legend: S.legend, bg: forExport === 'opaque' || S.bg !== 'transparent' ? '#ffffff' : null }, () => plotInner(cv, quiet));
  if (!quiet) res.legend = res.legend || null;
  return res;
}
function plotInner(cv, quiet) {
  const title = TITLE(), v = st.merge && view?.units ? { ...view, units: mergeVariants(view.units) } : (view || { units: [] });
  const empty = (msg) => { CH.drawBars(cv, [], { title }); return { help: msg }; };
  if (st.chart === 'cross') return plotCross(cv, title);
  if (!v.units?.length) return empty(st.mode === 'db' ? `No counts for this choice. Try another source or break-down, or check that the trench has ${T.finds} recorded.` : st.mode === 'tbl' ? 'No counts for this choice: check the columns, or that the table has rows.' : 'Nothing to draw yet.');
  if (st.chart === 'box') {
    const rows = v.units.filter(u => u.vals?.length).map(u => ({ label: u.label, vals: u.vals, bdl: u.bdl, med: CH.quantile([...u.vals].sort((x, y) => x - y), 0.5) }));
    rows.sort(st.sort === 'total' ? (x, y) => y.med - x.med : (x, y) => natural(x.label, y.label));
    const shown = st.n ? rows.slice(0, st.n) : rows;
    CH.drawBoxPlot(cv, shown, { title, unit: '' });
    return { help: `${shown.length} of ${rows.length} ${T.contexts}. A tall box means the readings in that ${T.context} vary a lot; a box far to the right means high readings.`, rows: shown.map(r => [r.label, r.vals.length]) };
  }
  const { shown, all } = rank(v.units, st.n, st.sort);
  if (!shown.length) return empty(`Every unit has fewer ${T.finds} than the minimum you set, or none has counts.`);
  if (st.chart === 'comp') {
    const f = foldOther(shown, st.keep), colorOf = colours(f.names);
    CH.drawStacked(cv, f.units.map(u => ({ label: u.label, cats: [...u.cats], total: u.total, group: st.sort === 'area' ? u.area : null })), f.names, colorOf, { title });
    return { legend: f.names.filter(n => n !== RARER), help: `${shown.length} of ${all} units. Each bar is 100 % of one unit's counted ${T.finds}, so you compare make-up and not size; n at the right shows how big each sample is. Small samples (a few dozen) can look extreme by chance. "Other" gathers the rarer kinds.`, table: tableOf(shown) };
  }
  if (st.chart === 'pie') {
    const names = overall(shown), colorOf = colours(names);
    CH.drawPies(cv, shown.map(u => ({ label: u.label, cats: [...u.cats].filter(([k, x]) => k !== '(none)' && x > 0), total: u.total })), colorOf, { title });
    return { legend: names.slice(0, 20), help: `${shown.length} of ${all} units. One pie per unit plus all together; compare the colours, not the pie sizes (all pies are drawn the same size).`, table: tableOf(shown) };
  }
  if (st.chart === 'compare') {
    const pool = [...v.units.filter(u => u.total > 0 && u.total >= st.minN)].sort((x, y) => y.total - x.total);
    if (!st.pick) st.pick = pool.slice(0, 6).map(u => u.label);
    const picks = document.getElementById('ch-picks');
    if (picks && !quiet) {
      picks.innerHTML = [...pool].sort((x, y) => natural(x.label, y.label)).map(u => `<label class="small check"><input type="checkbox" data-u="${D.esc(u.label)}" ${st.pick.includes(u.label) ? 'checked' : ''}> ${D.esc(u.label)} <span class="muted">(${CH_fmt(u.total)})</span></label>`).join('');
      picks.onchange = () => { st.pick = [...picks.querySelectorAll('input:checked')].map(i => i.dataset.u).slice(0, 8); draw(); };
    }
    const groups = pool.filter(u => st.pick.includes(u.label)).slice(0, 8);
    const kinds = overall(groups.length ? groups : pool).slice(0, 12), colorOf = colours(groups.map(g => g.label));
    CH.drawGrouped(cv, groups, kinds, (lab) => colorOf(lab), { title });
    return { legend: groups.map(g => g.label), help: `${groups.length} units side by side, the ${kinds.length} commonest kinds. Bar height is the share of that unit's own total, so units of different size can be compared; the n beside each name is its sample size.`, table: tableOf(groups) };
  }
  if (st.chart === 'div') {
    const idx = st.idx, rows = shown.map(u => ({ label: u.label, d: D.diversityOf(u.cats) })).filter(g => g.d.n > 0 && g.d[idx] != null)
      .map(g => ({ label: g.label, value: g.d[idx], n: g.d.n, small: g.d.n < D.DIV_SMALL }));
    if (st.sort === 'total') rows.sort((x, y) => y.value - x.value);
    CH.drawBars(cv, rows, { title: `${title} · ${D.DIV_LABEL[idx]}`, max: idx === 'D' || idx === 'J' ? 1 : null });
    const says = { H: "Shannon H′ rises with the number of kinds and with how evenly they are spread.", D: `Simpson 1 − D is the chance that two ${T.finds} picked at random are of different kinds (0 to 1).`, S: 'Richness is the number of different kinds present. It rises with sample size: compare it with the rarefaction curves.', J: 'Evenness J is 1 when every kind is equally common and falls towards 0 when one kind dominates.' }[idx];
    return { help: `${rows.length} units. ${says} Light bars have fewer than ${D.DIV_SMALL} counted: read them with care.`, table: tableOf(shown, true) };
  }
  if (st.chart === 'rare') {
    const pool = [...shown].sort((x, y) => y.total - x.total).slice(0, 10), series = pool.map((u, i) => {
      const counts = [...u.cats].filter(([k]) => k !== '(none)').map(([, x]) => Math.round(x)), N = counts.reduce((a, b) => a + b, 0), pts = [[0, 0]];
      const steps = Math.min(40, N); for (let j = 1; j <= steps; j++) { const m = Math.max(1, Math.round(N * j / steps)); if (m !== pts[pts.length - 1][0]) pts.push([m, CH.rarefy(counts, m)]); }
      return { label: u.label, color: st.style.colors[u.label] || palette()[i % palette().length], pts };
    });
    CH.drawLines(cv, series, { title, unit: `${pool.length} units (the ${pool.length === 1 ? 'one' : 'largest'} by sample size)`, xLabel: `${T.finds} drawn (sample size)`, yLabel: 'expected number of kinds' });
    return { legend: pool.map(u => u.label), help: `Each line asks: if this unit had only that many ${T.finds}, how many different kinds would we expect to see? Units are comparable where their lines are read at the same sample size (look straight up from the smallest sample). A line that is still rising has not yet shown everything that is there; one that has flattened is well sampled.`, table: tableOf(pool) };
  }
  return empty('');
}

function tableOf(units, withDiv) {
  const names = overall(units).slice(0, 12);
  return { head: ['Unit', 'n', ...(withDiv ? ['kinds', "Shannon H′", 'Simpson 1−D', 'evenness'] : []), ...names],
    rows: units.map(u => { const d = D.diversityOf(u.cats); return [u.label, Math.round(u.total), ...(withDiv ? [d.S, d.H == null ? '' : +d.H.toFixed(3), d.D == null ? '' : +d.D.toFixed(3), d.J == null ? '' : +d.J.toFixed(3)] : []), ...names.map(k => +(u.cats.get(k) || 0).toFixed(2))]; }) };
}

// ---- cross-table of two columns ----
async function buildCross() {
  const s = srcInfo(), L = await D.links();
  const rows = await rowsFor(`${st.a}|${st.b}`), tab = new Map(); let used = 0, lost = 0;
  const trenches = new Set();
  for (const r of rows) {
    const p = place(L, String(r.link)); if (!p) { lost += r.value || 0; continue; }
    if (p.trench) trenches.add(p.trench);
    if (st.trench && p.trench !== st.trench.toUpperCase()) continue;
    const [x, y] = String(r.category ?? '').split(sep);
    if (!x || !y || x === '(none)' || y === '(none)') continue;
    const m = tab.get(x) || tab.set(x, new Map()).get(x); m.set(y, (m.get(y) || 0) + (r.value || 0)); used += r.value || 0;
  }
  return { cross: tab, trenches: [...trenches].sort(natural), note: `${CH_fmt(used)} records have both "${st.a}" and "${st.b}" recorded${lost > 0 ? `; ${CH_fmt(lost)} more could not be placed in ${T.aContext}` : ''}.` };
}
function plotCross(cv, title) {
  const tab = view?.cross; if (!tab || !tab.size) { CH.drawBars(cv, [], { title }); return { help: 'No records have both columns filled in for this choice.' }; }
  const rowT = [...tab].map(([k, m]) => [k, [...m.values()].reduce((a, b) => a + b, 0)]).sort((a, b) => b[1] - a[1]).slice(0, 15).map(x => x[0]);
  const colT = new Map(); for (const [, m] of tab) for (const [k, v] of m) colT.set(k, (colT.get(k) || 0) + v);
  const cols = [...colT.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(x => x[0]);
  const counts = rowT.map(r => cols.map(c => tab.get(r).get(c) || 0)), chi = CH.chiSquare(counts);
  CH.drawHeat(cv, { rows: rowT, cols, counts, res: chi?.res }, { title: `${st.a.replace(/_/g, ' ')} × ${st.b.replace(/_/g, ' ')}`, unit: `${st.src}${st.trench ? ` · trench ${st.trench}` : ''}` });
  let stats = null;
  if (chi) {
    const pTxt = chi.p < 0.0001 ? 'p < 0.0001' : `p = ${chi.p.toFixed(4)}`, strength = chi.v < 0.1 ? 'very weak' : chi.v < 0.3 ? 'weak' : chi.v < 0.5 ? 'moderate' : 'strong';
    stats = `χ² = ${chi.x2.toFixed(1)}, ${chi.df} degrees of freedom, ${pTxt}. Cramér's V = ${chi.v.toFixed(2)} (${strength} association).${chi.low > chi.cells * 0.2 ? ` Warning: ${chi.low} of ${chi.cells} cells expect fewer than 5 ${T.finds}, so the p-value is not reliable: merge rare kinds or use a larger sample.` : ''}`;
  }
  return { help: `Each cell counts the records with that ${st.a.replace(/_/g, ' ')} (rows) and that ${st.b.replace(/_/g, ' ')} (columns). Red cells hold more than chance would put there if the two columns were unrelated, blue cells fewer. The test asks whether the pattern is stronger than chance; Cramér's V says how strong (0 to 1). A significant result does not by itself say why.`, stats,
    table: { head: [st.a, ...cols], rows: rowT.map((r, i) => [r, ...counts[i]]) } };
}

// ---------------------------------------------------------------------------------------------
// Right-hand panel: what the chart says, the numbers, and where to send it
// ---------------------------------------------------------------------------------------------

let lastTable = null;
function renderRight(res) {
  const right = document.getElementById('ch-right'), esc = D.esc;
  lastTable = res.table || null;
  const lays = D.layoutNames();
  right.innerHTML = `<h3>About this chart</h3><div class="small">${esc(res.help || '')}</div>
    ${res.stats ? `<div class="ch-stat small"><b>Test:</b> ${esc(res.stats)}</div>` : ''}
    <div class="ch-sec"><h4>Save and export</h4>
      <div class="row"><select id="ch-fmt" title="PNG keeps sharp lines (and can be transparent); JPG is smaller; PDF is a one-page picture for printing or sending"><option value="png">PNG picture</option><option value="jpg">JPG picture</option><option value="pdf">PDF page</option></select>
        <select id="ch-res" title="How sharp the picture is. Print is good for a poster; Sharp for a paper or slide"><option value="3">Sharp (3×)</option><option value="2">Screen (2×)</option><option value="5">Print (5×)</option></select></div>
      <button class="small-btn" id="ch-png">Save picture</button>
      <button class="small-btn" id="ch-csv" ${lastTable ? '' : 'disabled'} title="The numbers behind the chart, for a spreadsheet">Save numbers (CSV)</button>
      <label class="block">Add to layout <select id="ch-lay">${lays.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')}<option value="new">New layout…</option></select></label>
      <button class="small-btn" id="ch-addlay" title="Puts this chart on the layout's current page as a picture you can move and resize in the Layout tab">Add chart to layout</button>
      <div id="ch-msg" class="small muted"></div></div>
    <div class="ch-sec"><h4>Saved charts</h4>
      <div class="small muted">Keep this chart, with its data choices and look, in the project to open again later.</div>
      <div class="row"><input type="text" id="ch-sname" placeholder="Name, e.g. TT30 fabrics" value="${esc(TITLE().slice(0, 50))}"><button class="small-btn" id="ch-save">Save chart</button></div>
      <div id="ch-saved">${savedHtml(esc)}</div></div>
    ${lastTable ? `<div class="ch-sec"><h4>The numbers</h4>${tableHtml(lastTable, esc)}</div>` : ''}`;
  document.getElementById('ch-png').onclick = () => {
    const fmt = document.getElementById('ch-fmt').value, k = +document.getElementById('ch-res').value, snap = snapshot(k, fmt === 'png' ? 'png' : 'opaque'), name = `${fileName()}.${fmt}`;
    const save = (blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); D.toast(`Saved ${name}`); D.logChange?.('chart export', name); };
    if (fmt === 'png') return snap.canvas.toBlob(save, 'image/png');
    snap.canvas.toBlob(async (blob) => {
      if (fmt === 'jpg') return save(blob);
      const bytes = new Uint8Array(await blob.arrayBuffer()), mm = (px) => px / k * 25.4 / 96;
      save(new Blob([jpegsToPdf([{ jpeg: bytes, pxW: snap.canvas.width, pxH: snap.canvas.height }], mm(snap.canvas.width), mm(snap.canvas.height))], { type: 'application/pdf' }));
    }, 'image/jpeg', 0.95);
  };
  document.getElementById('ch-csv').onclick = () => { if (!lastTable) return; const q = (v) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
    const txt = [lastTable.head, ...lastTable.rows].map(r => r.map(q).join(',')).join('\n'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv' })); a.download = `${fileName()}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
  document.getElementById('ch-save').onclick = () => { saveChart(document.getElementById('ch-sname').value); renderSaved(); };
  renderSavedWire();
  document.getElementById('ch-addlay').onclick = () => {
    const s = snapshot(3, 'png'), r = D.addToLayout(document.getElementById('ch-lay').value, s.url, s.aspect, `Chart: ${TITLE()}`.slice(0, 60));
    document.getElementById('ch-msg').textContent = r;
  };
}
const fileName = () => `${TITLE()}_${st.chart}`.replace(/[^\w-]+/g, '_').slice(0, 80);
function tableHtml(t, esc) {
  const cell = (v) => esc(typeof v === 'number' ? (Number.isInteger(v) ? v : +v.toFixed(2)) : v);
  return `<div class="ch-tbl"><table><thead><tr>${t.head.map(h => `<th>${esc(String(h).replace(/_/g, ' '))}</th>`).join('')}</tr></thead><tbody>${t.rows.slice(0, 60).map(r => `<tr>${r.map((v, i) => `<${i ? 'td' : 'th'}>${cell(v)}</${i ? 'td' : 'th'}>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
/** The current chart as a sharp picture (scale 3 = about 290 dpi at the size it is placed on a page). */
function snapshot(k, mode) {
  const off = document.createElement('canvas');
  CH.withScale(k, () => plot(off, true, mode === 'opaque' ? 'opaque' : undefined));
  return { canvas: off, url: off.toDataURL('image/png'), aspect: off.width / off.height };
}
// ---- saved charts (kept in the project) ----
const KEEP = ['mode', 'src', 'cat', 'level', 'trench', 'chart', 'idx', 'n', 'sort', 'merge', 'skip', 'skipRows', 'a', 'b', 'pick', 'an', 'minN', 'keep', 'style'];
const savedList = () => (layer() ? (layer().charts ||= []) : []);
function savedHtml(esc) {
  const l = savedList(); if (!l.length) return '<div class="muted small">No saved charts yet.</div>';
  return l.map(c => `<div class="ch-saved-row"><button class="link" data-open="${esc(c.id)}" title="Open this chart">${esc(c.name)}</button><button class="link small" data-del="${esc(c.id)}" title="Remove from the project">✕</button></div>`).join('');
}
function renderSaved() { const b = document.getElementById('ch-saved'); if (b) { b.innerHTML = savedHtml(D.esc); renderSavedWire(); } }
function renderSavedWire() {
  const b = document.getElementById('ch-saved'); if (!b) return;
  b.onclick = (e) => {
    const o = e.target.closest('[data-open]'), d = e.target.closest('[data-del]');
    if (o) { const c = savedList().find(x => x.id === o.dataset.open); if (c) { Object.assign(st, JSON.parse(JSON.stringify(c.state))); refresh(); } }
    if (d) { const l = savedList(); const i = l.findIndex(x => x.id === d.dataset.del); if (i >= 0) { l.splice(i, 1); D.markDirty(); renderSaved(); } }
  };
}
function saveChart(name) {
  const n = (name || '').trim() || TITLE(), l = savedList(), state = JSON.parse(JSON.stringify(Object.fromEntries(KEEP.map(k => [k, st[k]]))));
  const ex = l.find(x => x.name === n);
  if (ex) ex.state = state; else l.push({ id: (crypto.randomUUID?.() || String(Date.now())), name: n, state });
  D.markDirty(); D.logChange?.('Charts', `saved chart "${n}"`); D.toast(`Saved chart "${n}" in the project`);
}
export const chartsState = st;
export const chartsView = () => view;
export const chartsSnapshot = () => snapshot(2);
export const __foldOther = foldOther;
