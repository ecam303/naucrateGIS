// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Plan Studio (first step; the tab was first called Old data): bring old excavation records into the project WITHOUT any modern 3D data.
// Left panel, three plain questions: what have you got, how was it recorded, do you know any real-world points.
// The work area follows the answers. In this step the work area handles level books and finds (a distance along a baseline,
// an offset, a level): click a place, a small box opens beside it asking for the numbers, press OK. Baulk sections and
// drawings come next (see docs/OLD_DATA.md); the choice is already there so the set-up is the same for all of them.
// Real-world points can be typed, or taken from recent data: the studio steps aside, the person zooms to a trench or layer in the viewer
// and clicks a model, a find, a line or a polygon corner (worldpick.js, main.js), and the E, N come back into the row.
// Everything is kept on a LOCAL GRID (localgrid.js): the numbers as recorded, plus how they link to real-world coordinates,
// if they do yet. A grid with no real-world points stays local ("Not placed") and can be placed later in one step.
import { newGrid, solveGrid, toWorld, localXY, unitFactor, QUALITY, describeGrid, UNIT_NAMES } from './localgrid.js';
import { askAt, closeEntry } from './entrybox.js';
import { registerGallery } from './panels.js';

import { T, say } from './profile.js';                  // the words of this project (context, find, sub-unit); say() for texts fixed at start-up
let D = null, ov = null;
const S = { gid: null, type: 'levels', view: { cx: 5, cy: 0, s: 40 }, down: null };
const $ = (id) => document.getElementById(id);
const num = (v) => parseFloat(String(v ?? '').trim().replace(',', '.'));
const f2 = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '–');
const grids = () => D.project().localGrids;
const grid = () => grids().find(g => g.id === S.gid) || null;
const esc = (s) => (D?.esc ? D.esc(s) : String(s ?? ''));
let dpr = 1, R = null;                                   // R: the solved link of the current grid

export function initOldStudio(deps) { D = deps; }
export function closeOldStudio() { if (ov && !ov.hidden) { closeEntry(); ov.hidden = true; } }
export function openOldStudio() {
  build(); ov.hidden = false;
  if (!grids().length) grids().push(newGrid('Local grid 1'));                 // a first grid is ready: nothing to set up before the three questions
  if (!grid()) selectGrid(grids()[0].id); else renderAll();
  resize(); fit(); draw();
}
export const oldStudioState = () => { const g = grid(); return { grid: g && { name: g.name, units: g.units, hand: g.hand, setup: g.setup, points: g.points.length, controls: g.controls.length }, type: S.type, quality: R && { h: R.h.quality, v: R.v.quality, rmse: R.h.rmse, scale: R.h.scale, error: R.h.error || R.v.error || null }, warnings: R?.warnings || [], grids: grids().length }; };

// ---- the screen -----------------------------------------------------------------------------------------------------------
function build() {
  if (ov) return;
  const st = document.createElement('style');
  st.textContent = `#ods-ov{position:fixed;inset:44px 12px 12px 12px;z-index:5000;background:#fff;border:2px solid #222;border-radius:10px;display:flex;flex-direction:column;box-shadow:0 8px 40px rgba(0,0,0,.35);font:13px system-ui,sans-serif;color:#222}
#ods-ov[hidden]{display:none}#ods-ov .ods-head{display:flex;gap:10px;align-items:center;padding:8px 12px;border-bottom:1px solid #ccc}#ods-ov .ods-head b{font-size:15px}#ods-status{flex:1;opacity:.75}
#ods-ov .ods-body{display:flex;flex:1;min-height:0}#ods-ov .ods-left{width:390px;overflow:auto;border-right:1px solid #ccc;padding:4px 12px 20px}#ods-ov .ods-view{flex:1;position:relative;min-width:0;background:#f4f4f0}
#ods-ov .ods-body.hl>.pn-l,#ods-ov .ods-body.hr>.pn-r{display:none}
#ods-cv{width:100%;height:100%;display:block;cursor:crosshair}#ods-ov .ods-right{width:330px;overflow:auto;border-left:1px solid #ccc;padding:4px 12px 20px}
#ods-ov h3{margin:12px 0 4px;font-size:13px;border-bottom:1px solid #ddd;padding-bottom:2px}#ods-ov .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:4px 0}
#ods-ov input[type=text],#ods-ov select,#ods-ov textarea{padding:2px 4px;border:1px solid #aaa;border-radius:4px;font:inherit}#ods-ov input.n{width:70px}#ods-ov textarea{width:100%;box-sizing:border-box;height:52px}
#ods-ov table{border-collapse:collapse;width:100%}#ods-ov td,#ods-ov th{padding:2px 3px;border-bottom:1px solid #eee;text-align:left}#ods-ov .mu{opacity:.65}#ods-ov .bad{color:#b00020}#ods-ov .good{color:#1b5e20}
#ods-ov .x{border:none;background:none;cursor:pointer;color:#b00020;font-size:15px}#ods-ov .opt{display:block;margin:3px 0;padding:5px 7px;border:1px solid #ccc;border-radius:6px;cursor:pointer}#ods-ov .opt.on{border-color:#1565c0;background:#e8f1fb}
#ods-ov .opt.soon{opacity:.55;cursor:default}#ods-ov .badge{display:inline-block;padding:1px 7px;border-radius:9px;font-size:12px;color:#fff;background:#777}
#ods-ov .badge.checked{background:#2e7d32}#ods-ov .badge.measured{background:#1565c0}#ods-ov .badge.assumed{background:#ef6c00}#ods-ov .badge.doubtful{background:#b00020}
#ods-hint{position:absolute;left:8px;bottom:8px;right:8px;background:rgba(255,255,255,.92);padding:5px 9px;border-radius:6px;border:1px solid #bbb;pointer-events:none}`;
  document.head.appendChild(st);
  ov = document.createElement('div'); ov.id = 'ods-ov'; ov.hidden = true;
  ov.innerHTML = `<div class="ods-head"><b>Plan Studio</b><span id="ods-status">Answer the three questions on the left.</span><button id="ods-close">Close</button></div>
  <div class="ods-body"><div class="ods-left" id="ods-left"></div>
   <div class="ods-view"><canvas id="ods-cv"></canvas><div id="ods-hint"></div></div>
   <div class="ods-right" id="ods-right"></div></div>`;
  document.body.appendChild(ov);
  $('ods-close').onclick = () => { closeEntry(); ov.hidden = true; };
  ov.addEventListener('change', onChange); ov.addEventListener('click', onClick);
  new ResizeObserver(() => { resize(); draw(); })?.observe($('ods-cv').parentElement);
  wire($('ods-cv'));
  // Hide list / Hide details and the keys 1, 2, 0, as in every other tab (panels.js): the questions on the left, the results on the right
  registerGallery(ov.querySelector('.ods-body'), 'planstudio');
}
const status = (t, bad) => { const e = $('ods-status'); if (e) { e.textContent = t; e.className = bad ? 'bad' : ''; } };

function selectGrid(id) { S.gid = id; const g = grid(); if (g) S.type = g.dataType || 'levels'; renderAll(); fit(); draw(); }
function newGridNow() { const g = newGrid(`Local grid ${grids().length + 1}`); grids().push(g); D.changed(); selectGrid(g.id); }

// ---- the left panel: three questions ----------------------------------------------------------------------------------------
const TYPES = [['levels', 'Level book', 'A distance along a baseline, an offset and a level for each point.'], ['finds', 'Coordinate list / {finds}', 'Places of {finds} or samples in the trench\'s own measurements.'],
  ['baulk', 'Baulk section', 'A drawing or photo of a trench side (A–B, B–C). Next step.'], ['plan', 'Drawing / plan', 'A scan, photo, SVG or CAD plan: outline {contexts}, read levels, plot {finds}. (The earlier Plans & levels tools; they are being merged into this studio.)']];
function renderAll() { renderLeft(); renderRight(); }
function renderLeft() {
  const g = grid(), L = $('ods-left'); if (!L) return;
  const sel = `<div class="row"><select id="ods-gsel">${grids().map(q => `<option value="${q.id}"${q.id === S.gid ? ' selected' : ''}>${esc(q.name)}</option>`).join('')}</select><button id="ods-gnew">New grid</button>${g ? '<button id="ods-gdel" title="Remove this grid and its records from the project">Remove</button>' : ''}</div>`;
  if (!g) { L.innerHTML = `<h3>Start</h3><p class="mu">A <b>local grid</b> keeps old measurements in the numbers they were recorded in, and can be linked to real-world coordinates now or later.</p>${sel}`; $('ods-gsel').onchange = (e) => selectGrid(e.target.value); $('ods-gnew').onclick = newGridNow; return; }
  const v = g.vertical;
  L.innerHTML = `<h3>Grid</h3>${sel}<div class="row"><label>Name <input type="text" data-g="name" value="${esc(g.name)}" style="width:170px"></label><label>Season <input type="text" data-g="season" value="${esc(g.season)}" class="n"></label></div>
  <h3>1 · What have you got?</h3>${TYPES.map(([k, t, d]) => [k, say(t), say(d)]).map(([k, t, d]) => `<label class="opt${S.type === k ? ' on' : ''}${k === 'baulk' ? ' soon' : ''}"><input type="radio" name="ods-type" value="${k}"${S.type === k ? ' checked' : ''}${k === 'baulk' ? ' disabled' : ''}> <b>${t}</b><br><span class="mu">${d}</span></label>`).join('')}
  <h3>2 · How was it recorded?</h3>
  <div class="row"><label>Units <select data-g="units">${Object.entries(UNIT_NAMES).map(([k, n]) => `<option value="${k}"${g.units === k ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
   <label>Positive offsets are to the <select data-g="hand"><option value="left"${g.hand === 'left' ? ' selected' : ''}>left</option><option value="right"${g.hand === 'right' ? ' selected' : ''}>right</option></select></label></div>
  <div class="mu">Looking along the baseline from its start (0). If you are not sure, leave it: with three or more real-world points below, the studio checks it.</div>
  <label class="mu">How the data were taken (tape and offsets, total station, dumpy level …)<textarea data-g="method">${esc(g.method)}</textarea></label>
  <h3>3 · Do you know any real-world points?</h3>
  <label class="opt${g.setup === 'none' ? ' on' : ''}"><input type="radio" name="ods-setup" value="none"${g.setup === 'none' ? ' checked' : ''}> <b>Not yet: work locally</b><br><span class="mu">Everything stays in the trench's own numbers. You can place it later, in one step.</span></label>
  <label class="opt${g.setup === 'points' ? ' on' : ''}"><input type="radio" name="ods-setup" value="points"${g.setup === 'points' ? ' checked' : ''}> <b>Two or more points known in both systems</b><br><span class="mu">Typed, or taken from recent data: click a model or polygon in the viewer. The studio shows the error at each point.</span></label>
  <label class="opt${g.setup === 'bearing' ? ' on' : ''}"><input type="radio" name="ods-setup" value="bearing"${g.setup === 'bearing' ? ' checked' : ''}> <b>One point and a bearing</b></label>
  <label class="opt${g.setup === 'shift' ? ' on' : ''}"><input type="radio" name="ods-setup" value="shift"${g.setup === 'shift' ? ' checked' : ''}> <b>One point, assume the axes point north</b><br><span class="mu">Written on the grid as an assumption.</span></label>
  <div id="ods-ctrl">${controlsHtml(g)}</div>
  <h4 style="margin:10px 0 2px">Heights</h4>
  <div class="row"><select data-v="mode"><option value="none"${v.mode === 'none' ? ' selected' : ''}>Relative (datum unknown)</option><option value="benchmarks"${v.mode === 'benchmarks' ? ' selected' : ''}>Benchmarks: a local level and a real height</option><option value="offset"${v.mode === 'offset' ? ' selected' : ''}>I know the offset (add to every level)</option><option value="geoid"${v.mode === 'geoid' ? ' selected' : ''}>GNSS ellipsoid heights: geoid undulation</option></select></div>
  <div id="ods-vert">${vertHtml(g)}</div>
  <div class="row"><label class="mu">Tolerance (m) <input type="text" class="n" data-g="tolerance" value="${esc(g.tolerance)}"></label></div>`;
  $('ods-gsel').onchange = (e) => selectGrid(e.target.value); $('ods-gnew').onclick = newGridNow;
  const del = $('ods-gdel'); if (del) del.onclick = () => { const i = grids().findIndex(q => q.id === S.gid); grids().splice(i, 1); D.changed(); selectGrid(grids()[0]?.id || null); };
}
function controlsHtml(g) {
  if (g.setup === 'none') return '';
  if (g.setup === 'bearing') { const b = g.bearing; return `<div class="row"><span class="mu">Point</span><label>along <input type="text" class="n" data-b="a" value="${nv(b.a)}"></label><label>offset <input type="text" class="n" data-b="o" value="${nv(b.o)}"></label></div>
    <div class="row"><span class="mu">is at</span><label>E <input type="text" class="n" style="width:90px" data-b="E" value="${nv(b.E)}"></label><label>N <input type="text" class="n" style="width:90px" data-b="N" value="${nv(b.N)}"></label><button data-pickb="1" title="Take E and N from a model or polygon in the viewer">Pick from recent data</button></div>
    <div class="row"><label>Bearing of the baseline (°) <input type="text" class="n" data-b="deg" value="${nv(b.deg)}"></label><select data-b="kind"><option value="grid"${b.kind === 'grid' ? ' selected' : ''}>grid</option><option value="true"${b.kind === 'true' ? ' selected' : ''}>true</option><option value="magnetic"${b.kind === 'magnetic' ? ' selected' : ''}>magnetic</option></select></div>
    <div class="row"><label class="mu">declination (°) <input type="text" class="n" data-b="declination" value="${nv(b.declination)}"></label><label class="mu">convergence (°) <input type="text" class="n" data-b="convergence" value="${nv(b.convergence)}"></label></div>`; }
  const max = g.setup === 'shift' ? 1 : 99;
  return `<table><tr><th>Name</th><th>along</th><th>offset</th><th title="Easting: the east-west coordinate, also called X">E / X</th><th title="Northing: the north-south coordinate, also called Y">N / Y</th><th></th><th></th></tr>${g.controls.map((c, i) => `<tr><td><input type="text" style="width:48px" data-c="label" data-i="${i}" value="${esc(c.label)}"></td>${['a', 'o', 'E', 'N'].map(f => `<td><input type="text" class="n" style="width:${f === 'E' || f === 'N' ? 80 : 52}px" data-c="${f}" data-i="${i}" value="${nv(c[f])}"></td>`).join('')}<td><button data-pickc="${i}" title="Take E and N from a model, ${T.find}, line or polygon corner in the viewer">Pick</button></td><td><button class="x" data-delc="${i}">×</button></td></tr>`).join('')}</table>
    ${g.controls.length < max ? '<div class="row"><button id="ods-addc">Add a point</button><button id="ods-addp" title="Zoom to a trench or layer and click a model or polygon">Add a point from recent data</button></div>' : ''}${g.setup === 'points' ? `<div class="row"><label class="mu"><input type="checkbox" data-g="fixScale"${g.fixScale ? ' checked' : ''}> trust the tape: keep the scale at 1</label></div>` : ''}`;
}
function vertHtml(g) {
  const v = g.vertical;
  if (v.mode === 'benchmarks') return `<table><tr><th>Name</th><th>local level</th><th>real height</th><th></th><th></th></tr>${v.benchmarks.map((b, i) => `<tr><td><input type="text" style="width:48px" data-bm="label" data-i="${i}" value="${esc(b.label)}"></td><td><input type="text" class="n" data-bm="z" data-i="${i}" value="${nv(b.z)}"></td><td><input type="text" class="n" data-bm="Z" data-i="${i}" value="${nv(b.Z)}"></td><td><button data-pickbm="${i}" title="Take the height from a model surface (rough) or a polygon / line vertex that has one">Pick</button></td><td><button class="x" data-delb="${i}">×</button></td></tr>`).join('')}</table><button id="ods-addb">Add a benchmark</button>`;
  if (v.mode === 'offset') return `<label>Offset (m) <input type="text" class="n" data-v="dz" value="${nv(v.dz)}"></label>`;
  if (v.mode === 'geoid') return `<label>Geoid undulation N (m) <input type="text" class="n" data-v="dz" value="${nv(v.dz)}"></label>`;
  return '';
}
const nv = (x) => (Number.isFinite(+x) && x !== '' && x !== null ? x : '');

// ---- the right panel: the result and the records --------------------------------------------------------------------------------
function renderRight() {
  const g = grid(), P = $('ods-right'); if (!P) return; if (!g) { P.innerHTML = ''; return; }
  R = solveGrid(g); g.result = R;
  const q = QUALITY[R.h.quality], qv = QUALITY[R.v.quality];
  const errs = [R.h.error, R.v.error].filter(Boolean);
  P.innerHTML = `<h3>The link to the real world</h3>
   <div><span class="badge ${R.h.quality}">${esc(q.label)}</span> <span class="mu">horizontal</span></div>
   <div><span class="badge ${R.v.quality}">${esc(qv.label.replace('Not placed', 'Heights relative'))}</span> <span class="mu">heights</span></div>
   ${errs.map(e => `<div class="bad">${esc(e)}</div>`).join('')}${R.warnings.map(w => `<div class="bad">⚠ ${esc(w)}</div>`).join('')}
   ${R.h.placed && Number.isFinite(R.h.rmse) ? `<div>Typical error <b>${f2(R.h.rmse * 100, 1)} cm</b>, scale <b>${f2(R.h.scale, 4)}</b>, turned ${f2(R.h.rotation, 2)}°</div>` : ''}
   ${R.h.residuals?.length ? `<table><tr><th>Point</th><th>off by</th></tr>${R.h.residuals.map(r => `<tr><td>${esc(r.label)}</td><td class="${r.err > (num(g.tolerance) || 0.05) ? 'bad' : ''}">${f2(r.err * 100, 1)} cm</td></tr>`).join('')}</table>` : ''}
   ${R.v.residuals?.length > 1 ? `<div class="mu">Benchmarks agree within ${f2(R.v.spread * 100, 1)} cm. Height offset ${f2(R.v.dz, 3)} m.</div>` : (R.v.placed ? `<div class="mu">Height offset ${f2(R.v.dz, 3)} m.</div>` : '')}
   <h3>${S.type === 'finds' ? T.Finds : 'Levels'} (${g.points.length})</h3>
   ${g.points.length ? `<table><tr><th>Name</th><th>along</th><th>offset</th><th>${S.type === 'finds' ? 'height' : 'level'}</th><th>E, N</th><th></th></tr>${g.points.map((p, i) => { const w = toWorld(g, p, R); return `<tr><td>${esc(p.label)}</td><td>${nv(p.a)}</td><td>${nv(p.o)}</td><td>${nv(p.z)}</td><td class="mu">${w.placed ? `${f2(w.E, 2)}, ${f2(w.N, 2)}` : 'not placed'}</td><td><button class="x" data-delp="${i}">×</button></td></tr>`; }).join('')}</table>` : '<div class="mu">Click in the work area, or paste a list below.</div>'}
   <textarea id="ods-paste" placeholder="paste lines: along offset level name (spaces, tabs or ;)"></textarea><div class="row"><button id="ods-paste-go">Add pasted lines</button><span class="mu" id="ods-paste-msg"></span></div>
   <h3>Use the results</h3><div class="row"><button id="ods-layer">Add to the project as a layer</button><button id="ods-csv">Save as CSV</button></div><div class="mu">${esc(describeGrid(g, R))}</div>`;
  $('ods-paste-go').onclick = pasteLines; $('ods-layer').onclick = addLayer; $('ods-csv').onclick = saveCsv;
  $('ods-hint').textContent = `Click where a point is: a box opens next to it for the numbers. Drag to move, wheel to zoom. The baseline runs along the horizontal axis from 0; positive offsets are to the ${g.hand}. Numbers are in ${UNIT_NAMES[g.units]}.`;
}

// ---- events ---------------------------------------------------------------------------------------------------------------
function onChange(e) {
  const t = e.target, g = grid(); if (!g) return;
  if (t.name === 'ods-type' && t.value === 'plan') { closeEntry(); ov.hidden = true; renderLeft(); D.openPlans?.(); return; }       // plans and drawings: the existing plan tools, for now
  if (t.name === 'ods-type') { S.type = t.value; g.dataType = t.value; D.changed(); return renderAll(); }
  if (t.name === 'ods-setup') { g.setup = t.value; if (t.value === 'shift') g.controls = g.controls.slice(0, 1); if (g.setup === 'points' && g.controls.length < 2) while (g.controls.length < 2) g.controls.push({ label: '', a: '', o: '', E: '', N: '' }); if (g.setup === 'shift' && !g.controls.length) g.controls.push({ label: '', a: '', o: '', E: '', N: '' }); D.changed(); return renderAll(); }
  const k = t.dataset;
  if (k.g) { g[k.g] = t.type === 'checkbox' ? t.checked : (k.g === 'tolerance' ? num(t.value) : t.value); }
  else if (k.b) { g.bearing[k.b] = k.b === 'kind' ? t.value : (t.value.trim() === '' ? '' : num(t.value)); }
  else if (k.c) { g.controls[+k.i][k.c] = k.c === 'label' ? t.value : (t.value.trim() === '' ? '' : num(t.value)); }
  else if (k.v) { g.vertical[k.v] = k.v === 'mode' ? t.value : (t.value.trim() === '' ? NaN : num(t.value)); if (k.v === 'mode') { if (t.value === 'benchmarks' && !g.vertical.benchmarks.length) g.vertical.benchmarks.push({ label: '', z: '', Z: '' }); D.changed(); renderLeft(); renderRight(); draw(); return; } }
  else if (k.bm) { g.vertical.benchmarks[+k.i][k.bm] = k.bm === 'label' ? t.value : (t.value.trim() === '' ? '' : num(t.value)); }
  else return;
  D.changed(); renderRight(); draw(); if (k.g === 'units' || k.g === 'hand') renderLeft();
}
function onClick(e) {
  const b = e.target.closest('button'), g = grid(); if (!b || !g) return;
  if (b.id === 'ods-addp') { g.controls.push({ label: '', a: '', o: '', E: '', N: '' }); D.changed(); $('ods-ctrl').innerHTML = controlsHtml(g); return pickFor(`Real-world position of point ${g.controls.length}`, (r) => { const c = g.controls[g.controls.length - 1]; c.E = +r.E.toFixed(3); c.N = +r.N.toFixed(3); }, 'ctrl'); }
  if (b.dataset.pickc !== undefined) { const c = g.controls[+b.dataset.pickc]; return pickFor(`Real-world position of ${c.label || 'point ' + (+b.dataset.pickc + 1)}`, (r) => { c.E = +r.E.toFixed(3); c.N = +r.N.toFixed(3); }, 'ctrl'); }
  if (b.dataset.pickb !== undefined) return pickFor('Real-world position of the bearing point', (r) => { g.bearing.E = +r.E.toFixed(3); g.bearing.N = +r.N.toFixed(3); }, 'ctrl');
  if (b.dataset.pickbm !== undefined) { const bm = g.vertical.benchmarks[+b.dataset.pickbm]; return pickFor('Real height of the benchmark (click a place with a known height)', (r) => { if (Number.isFinite(r.Z)) bm.Z = +r.Z.toFixed(3); else status('That place has no height.', true); }, 'vert'); }
  if (b.id === 'ods-addc') { g.controls.push({ label: '', a: '', o: '', E: '', N: '' }); D.changed(); $('ods-ctrl').innerHTML = controlsHtml(g); }
  else if (b.dataset.delc !== undefined) { g.controls.splice(+b.dataset.delc, 1); D.changed(); $('ods-ctrl').innerHTML = controlsHtml(g); renderRight(); draw(); }
  else if (b.id === 'ods-addb') { g.vertical.benchmarks.push({ label: '', z: '', Z: '' }); D.changed(); $('ods-vert').innerHTML = vertHtml(g); }
  else if (b.dataset.delb !== undefined) { g.vertical.benchmarks.splice(+b.dataset.delb, 1); D.changed(); $('ods-vert').innerHTML = vertHtml(g); renderRight(); }
  else if (b.dataset.delp !== undefined) { g.points.splice(+b.dataset.delp, 1); D.changed(); renderRight(); draw(); }
}

/** The studio steps aside, the person picks a point in the viewer, the studio comes back with it. */
async function pickFor(title, apply, where) {
  if (!D.pickPoint) return;
  closeEntry(); ov.hidden = true;
  let r = null; try { r = await D.pickPoint(title); } finally { ov.hidden = false; resize(); }
  const g = grid();
  if (r && g) { apply(r); D.changed(); if (where === 'ctrl') $('ods-ctrl').innerHTML = controlsHtml(g); else $('ods-vert').innerHTML = vertHtml(g); renderRight(); draw(); status(`Took E ${f2(r.E, 3)}, N ${f2(r.N, 3)}${Number.isFinite(r.Z) ? `, height ${f2(r.Z, 3)}` : ''} from ${r.what}.`); }
  else status('No point taken.');
}

// ---- the canvas: the local frame, x along the baseline, y the offset (in the grid's own units) ----------------------------------
function resize() { const cv = $('ods-cv'); if (!cv) return; const r = cv.getBoundingClientRect(); dpr = window.devicePixelRatio || 1; cv.width = Math.max(1, Math.round(r.width * dpr)); cv.height = Math.max(1, Math.round(r.height * dpr)); }
const scr = (x, y) => { const cv = $('ods-cv'), v = S.view; return [(x - v.cx) * v.s + cv.width / dpr / 2, cv.height / dpr / 2 - (y - v.cy) * v.s]; };
const unscr = (px, py) => { const cv = $('ods-cv'), v = S.view; return [(px - cv.width / dpr / 2) / v.s + v.cx, (cv.height / dpr / 2 - py) / v.s + v.cy]; };
function fit() {
  const g = grid(), cv = $('ods-cv'); if (!g || !cv) return; const W = cv.width / dpr || 800, H = cv.height / dpr || 600;
  const pts = [...g.points, ...g.controls].map(p => [num(p.a), num(p.o)]).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const f = g.units === 'm' ? 1 : g.units === 'cm' ? 100 : 3.2808;
  const xs = pts.map(p => p[0]).concat([0, 10 * f]), ys = pts.map(p => p[1]).concat([-3 * f, 3 * f]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  S.view = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, s: Math.min(W / Math.max(1e-9, x1 - x0), H / Math.max(1e-9, y1 - y0)) * 0.8 };
}
function niceStep(range) { const raw = range / 8, p = 10 ** Math.floor(Math.log10(raw)), m = raw / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; }
function draw() {
  if (!ov || ov.hidden) return; const cv = $('ods-cv'), c = cv.getContext('2d'), g = grid(); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, cv.width, cv.height);
  if (!g) { c.fillStyle = '#888'; c.font = '15px system-ui'; c.fillText('Make a grid with “New grid” on the left.', 24, 60); return; }
  const W = cv.width / dpr, H = cv.height / dpr, [xa, yb] = unscr(0, H), [xb, ya] = unscr(W, 0), st = niceStep(Math.max(xb - xa, 1e-9));
  c.lineWidth = 1; c.font = '11px system-ui'; c.fillStyle = '#999'; c.strokeStyle = '#e2e2dc';
  for (let x = Math.ceil(xa / st) * st; x <= xb; x += st) { const [a] = scr(x, 0); c.beginPath(); c.moveTo(a, 0); c.lineTo(a, H); c.stroke(); c.fillText(+x.toFixed(6), a + 2, H - 3); }
  for (let y = Math.ceil(yb / st) * st; y <= ya; y += st) { const [, b] = scr(0, y); c.beginPath(); c.moveTo(0, b); c.lineTo(W, b); c.stroke(); c.fillText(+y.toFixed(6), 3, b - 2); }
  const [bx0, by0] = scr(0, 0); c.strokeStyle = '#222'; c.lineWidth = 2; c.beginPath(); c.moveTo(bx0, by0); c.lineTo(W, by0); c.stroke();
  c.fillStyle = '#222'; c.font = 'bold 12px system-ui'; c.fillText('baseline from A (0) →', bx0 + 10, by0 + 16); c.fillText(g.hand === 'left' ? '+ offset' : '− offset', 6, 16); c.fillText(g.hand === 'left' ? '− offset' : '+ offset', 6, H - 16);
  // the picture always shows the real left side of the baseline at the top; a positive offset goes up when offsets are to the left, down when to the right
  const mark = (p, col, txt) => { const a = num(p.a), o = num(p.o); if (!Number.isFinite(a) || !Number.isFinite(o)) return; const [sx, sy] = scr(a, o * (g.hand === 'left' ? 1 : -1)); c.fillStyle = col; c.beginPath(); c.arc(sx, sy, 5, 0, 6.3); c.fill(); c.font = '12px system-ui'; c.fillText(txt, sx + 8, sy - 6); };
  g.controls.forEach((p, i) => mark(p, '#d32f2f', p.label || `P${i + 1}`));
  g.points.forEach(p => mark(p, '#2e7d32', `${p.label ? p.label + ' ' : ''}${Number.isFinite(+p.z) && p.z !== '' ? p.z : ''}`));
}
function wire(cv) {
  cv.addEventListener('pointerdown', (e) => { S.down = { x: e.clientX, y: e.clientY, cx: S.view.cx, cy: S.view.cy, moved: false }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', (e) => { const d = S.down; if (!d) return; const dx = e.clientX - d.x, dy = e.clientY - d.y; if (Math.hypot(dx, dy) > 4) d.moved = true; if (d.moved) { S.view.cx = d.cx - dx / S.view.s; S.view.cy = d.cy + dy / S.view.s; draw(); } });
  cv.addEventListener('pointerup', (e) => { const d = S.down; S.down = null; if (!d || d.moved || e.button !== 0) return; const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top; clickAt(px, py); });
  cv.addEventListener('wheel', (e) => { e.preventDefault(); const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top, [bx, by] = unscr(px, py), k = Math.exp(-e.deltaY * 0.0015); S.view.s *= k; const [ax, ay] = scr(bx, by); S.view.cx += (ax - px) / S.view.s; S.view.cy -= (ay - py) / S.view.s; draw(); }, { passive: false });
}

// ---- click, then a box beside the point asks for the numbers ------------------------------------------------------------------------
async function clickAt(px, py) {
  const g = grid(); if (!g || S.type === 'baulk' || S.type === 'plan') return;
  const [x, yv] = unscr(px, py), a = x, o = yv * (g.hand === 'left' ? 1 : -1), dp = g.units === 'cm' ? 0 : g.units === 'ft' ? 1 : 2, r = (v) => (+v.toFixed(dp)).toString();
  const finds = S.type === 'finds', fields = [{ key: 'label', label: finds ? `${T.Find} / sample number` : 'Name (optional)', value: '' }, { key: 'z', label: finds ? 'Height (optional)' : 'Level', value: '' }, { key: 'a', label: 'Along the baseline', value: r(a) }, { key: 'o', label: `Offset (+ = ${g.hand})`, value: r(o) }];
  const v = await askAt({ host: $('ods-cv').parentElement, x: px, y: py, title: finds ? `New ${T.find}` : 'New level', fields: [fields[1], fields[0], fields[2], fields[3]], okText: 'OK',
    check: (v) => (!Number.isFinite(num(v.a)) || !Number.isFinite(num(v.o)) ? 'Along and offset must be numbers.' : (!finds && !Number.isFinite(num(v.z)) ? 'Type the level.' : null)) });
  if (!v) return;
  g.points.push({ a: num(v.a), o: num(v.o), z: v.z.trim() === '' ? '' : num(v.z), label: v.label.trim() }); D.changed(); renderRight(); draw(); status(`${g.points.length} point${g.points.length === 1 ? '' : 's'} on ${g.name}.`);
}
function pasteLines() {
  const g = grid(); let n = 0, bad = 0;
  for (const line of $('ods-paste').value.split(/\r?\n/)) { const t = line.trim(); if (!t) continue; const p = t.split(/[\t;]|\s+/).filter(Boolean), v = p.slice(0, 3).map(num); if (!(Number.isFinite(v[0]) && Number.isFinite(v[1]) && (S.type === 'finds' || Number.isFinite(v[2])))) { bad++; continue; } g.points.push({ a: v[0], o: v[1], z: Number.isFinite(v[2]) ? v[2] : '', label: p.slice(3).join(' ') }); n++; }
  D.changed(); renderRight(); draw(); $('ods-paste-msg').textContent = `${n} added${bad ? `, ${bad} line(s) not understood` : ''}`;
}

// ---- results --------------------------------------------------------------------------------------------------------------------
function rows() { const g = grid(); return g.points.map((p, i) => { const w = toWorld(g, p, R), f = unitFactor(g.units); return { p, w, id: i + 1, z_m: Number.isFinite(num(p.z)) ? num(p.z) * f : NaN }; }); }
async function addLayer() {
  const g = grid(); if (!R.h.placed) return status('This grid is not placed yet, so its points have no real-world position. Add real-world points under question 3, or save the CSV (local numbers).', true);
  const out = rows().filter(r => r.w.placed); if (!out.length) return status('Nothing to add yet.', true);
  const f = out.map((r, k) => ({ type: 'Feature', id: k + 1, properties: { label: r.p.label || '', along: r.p.a, offset: r.p.o, level_m: Number.isFinite(r.w.Z) ? +r.w.Z.toFixed(3) : null, height_is: R.v.placed ? 'real-world height' : 'local level (datum unknown)', grid: g.name, units: g.units, position_quality: QUALITY[R.h.quality].label, height_quality: R.v.placed ? QUALITY[R.v.quality].label : 'Relative' }, geometry: { type: 'Point', coordinates: [r.w.E, r.w.N, Number.isFinite(r.w.Z) ? r.w.Z : 0] } }));
  try { await D.addLayers([{ name: `${S.type === 'finds' ? `Old ${T.finds}` : 'Old levels'}: ${g.name}`, features: f, fields: ['label', 'along', 'offset', 'level_m', 'height_is', 'grid', 'units', 'position_quality', 'height_quality'], geomType: 'point', notes: [`Records on the local grid “${g.name}” (${UNIT_NAMES[g.units]}), placed with: ${describeGrid(g, R)}. The local numbers are kept on the grid.`] }]); status(`Added ${f.length} points to the project.`); }
  catch (e) { status(`Could not add the layer: ${e.message}`, true); }
}
function saveCsv() {
  const g = grid(), q = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = ['name,along,offset,level_local,E,N,Z,units,grid,position_quality,height_quality'];
  for (const r of rows()) lines.push([r.p.label, r.p.a, r.p.o, r.p.z, r.w.placed ? r.w.E.toFixed(3) : '', r.w.placed ? r.w.N.toFixed(3) : '', Number.isFinite(r.w.Z) && r.w.placed ? r.w.Z.toFixed(3) : '', g.units, g.name, QUALITY[R.h.quality].label, R.v.placed ? QUALITY[R.v.quality].label : 'Relative'].map(q).join(','));
  D.download(`${g.name.replace(/[^\w.-]+/g, '_')}_${S.type}.csv`, lines.join('\r\n'), 'text/csv');
}
