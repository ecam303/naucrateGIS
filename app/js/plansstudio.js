// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Plans & Levels Studio (first, rough version): turn a legacy plan (scan or drawing) into 3D data. Load the plan, put it on the ground with
// control points, outline contexts, give levels and finds, and let every outline get a top surface from the levels inside it.
// The results are added to the project as layers (and a CSV), each value saying where it came from and how sure it is.
// Reads: JPEG / PNG / WebP / BMP / GIF, TIFF, SVG, DXF, PDF (each page a picture) and DWG (lines, shapes and texts). .ai and .psd are not read yet (see docs/PLANS.md).
// Several plans can be open at once (a list in the left panel): each keeps its own control points and marks, plans that are on the ground can be overlaid and stacked
// with a see-through setting, and any plan's view can be turned (a scan that was drawn sideways or upside down) without changing the numbers recorded on it.
// The calculations are in plans.js.
import { fitTransform, reduceLevel, baselinePoint, ringArea, ringCentroid, surfaceFor, confidenceOf, parseDXF, byLayer, looksLikeLevel, levelValue } from './plans.js';
import { pointInRing } from './lasso.js';
import { fromBlob } from '../vendor/geotiff.js';
import { askAt, closeEntry } from './entrybox.js';
import { readPDF, readDWG } from './cadread.js';
import { clipPolyline, cropBox } from './cropmath.js';

import { T, say, TW } from './profile.js';                  // the words of this project (context, find, sub-unit); say() for texts fixed at start-up
let D = null, ov = null;
const DEF_LAYER = 'Contexts';                                                          // the layer an outline goes on unless another is named; its outlines get surfaces, volumes and finds' heights
const layerCol = (n) => { if (n === DEF_LAYER) return '#1565c0'; let h = 0; for (const c of n) h = (h * 31 + c.charCodeAt(0)) % 360; return `hsl(${h} 65% 38%)`; };
// The plans of this session, in list order (the top of the list is drawn on top). Each keeps its own control points and marks. S reads and writes the ACTIVE
// plan, so the tools below work on "the plan" exactly as they did when there was only one.
const W = { plans: [], ai: -1, pending: new Map(), seq: 0 };
const A = () => W.plans[W.ai] || null;
const mkPlan = (data) => ({ id: ++W.seq, name: data.name, data, method: 'similarity', cps: [], outlines: [], levels: [], sfs: [], hidden: new Set(), ohide: new Set(), trench: '', rot: 0, opacity: 1, visible: true, view: null });
const own = (k, dflt) => ({ get() { return A() ? A()[k] : dflt(); }, set(v) { if (A()) A()[k] = v; }, enumerable: true });
const S = { baseline: { A: [NaN, NaN], B: [NaN, NaN] }, mode: 'pan', cur: [], view: { cx: 0, cy: 0, s: 1 } };
Object.defineProperties(S, { plan: { get() { return A()?.data ?? null; }, set(v) { if (A()) A().data = v; }, enumerable: true }, method: own('method', () => 'similarity'),
  cps: own('cps', () => []), outlines: own('outlines', () => []), levels: own('levels', () => []), sfs: own('sfs', () => []), hidden: own('hidden', () => new Set()), ohide: own('ohide', () => new Set()), trench: own('trench', () => '') });
let R = null;                                       // the last calculation
const $ = (id) => document.getElementById(id);
const num = (v) => parseFloat(String(v ?? '').trim().replace(',', '.'));
const f2 = (v, d = 2) => Number.isFinite(v) ? v.toFixed(d) : '–';
export function initPlansStudio(deps) { D = deps; }
/** For tests: the opacity (0-255) of a picture plan at its top-left corner and at its middle. */
function probeAlpha(p) { if (p?.kind !== 'image') return null; const c = document.createElement('canvas'); c.width = p.w; c.height = p.h; const g = c.getContext('2d'); g.drawImage(p.bitmap, 0, 0); return [g.getImageData(0, 0, 1, 1).data[3], g.getImageData(p.w >> 1, p.h >> 1, 1, 1).data[3]]; }
export const plansState = () => ({ plans: W.plans.map(r => r.name), active: W.ai, rot: A()?.rot ?? 0, placed: W.plans.map(r => !!Tof(r)), visible: W.plans.map(r => r.visible), opacity: W.plans.map(r => r.opacity), plan: S.plan && { name: S.plan.name, kind: S.plan.kind, w: S.plan.w, h: S.plan.h, bounds: S.plan.bounds, lines: S.plan.polys?.length, texts: S.plan.texts?.length, alpha: probeAlpha(S.plan) }, layers: [...new Set(S.outlines.map(o => o.layer || DEF_LAYER))], trench: A()?.trench || '', outlineTrenches: S.outlines.map(o => o.trench), cps: S.cps.length, outlines: S.outlines.length, levels: S.levels.length, sfs: S.sfs.length, mode: S.mode,
  rms: R?.T?.rms, kind: R?.T?.kind, tops: R?.outlines.map(o => [o.o.id, o.surf.method, +f2(o.surf.z, 3), o.surf.n, +f2(o.area, 2)]), sfz: R?.sfs.map(s => [s.sf.id, +f2(s.z, 3), s.src]) });
export function openPlansStudio() { build(); ov.hidden = false; resize(); calc(); renderPlans(); draw(); }

// ---- the screen -------------------------------------------------------------------------------------------------------------
function build() {
  if (ov) return;
  const st = document.createElement('style');
  st.textContent = `#pls-ov{position:fixed;inset:44px 12px 12px 12px;z-index:5000;background:#fff;border:2px solid #222;border-radius:10px;display:flex;flex-direction:column;box-shadow:0 8px 40px rgba(0,0,0,.35);font:13px system-ui,sans-serif;color:#222}
#pls-ov[hidden]{display:none}#pls-ov .pls-head{display:flex;gap:10px;align-items:center;padding:8px 12px;border-bottom:1px solid #ccc}#pls-ov .pls-head b{font-size:15px}#pls-status{flex:1;opacity:.75}
#pls-ov .pls-body{display:flex;flex:1;min-height:0}#pls-ov .pls-view{flex:1;position:relative;min-width:0;background:#f4f4f0}#pls-cv{width:100%;height:100%;display:block}
#pls-ov .pls-modes{position:absolute;top:8px;left:8px;display:flex;gap:4px;background:rgba(255,255,255,.92);padding:4px;border-radius:8px;border:1px solid #bbb}
#pls-ov .pls-modes button{padding:4px 9px}#pls-ov .pls-modes button.on{background:#222;color:#fff}
#pls-hint{position:absolute;left:8px;bottom:8px;right:8px;background:rgba(255,255,255,.92);padding:5px 9px;border-radius:6px;border:1px solid #bbb;pointer-events:none}
#pls-ov .pls-side{order:-1;width:420px;overflow:auto;border-right:1px solid #ccc;padding:6px 12px 20px}#pls-ov .pl{border:1px solid #ccc;border-radius:6px;padding:4px 6px;margin:4px 0}#pls-ov .pl.on{border-color:#1565c0;background:#e8f1fb}#pls-ov .pl-n{cursor:pointer;font-weight:600}#pls-ov .ok{color:#1b5e20}#pls-ov h3{margin:12px 0 4px;font-size:13px;border-bottom:1px solid #ddd;padding-bottom:2px}
#pls-ov .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:4px 0}#pls-ov input[type=text],#pls-ov select{padding:2px 4px;border:1px solid #aaa;border-radius:4px;font:inherit}
#pls-ov input.n{width:78px}#pls-ov table.pls-outs td:first-child{width:1%;padding-right:0}#pls-ov button.x{cursor:pointer}#pls-ov table{border-collapse:collapse;width:100%}#pls-ov td,#pls-ov th{padding:2px 4px;border-bottom:1px solid #eee;text-align:left;vertical-align:middle}#pls-ov .mu{opacity:.65}#pls-ov .bad{color:#b00020}
#pls-ov textarea{width:100%;height:64px;font:12px ui-monospace,monospace}#pls-ov .x{border:none;background:none;cursor:pointer;color:#b00020;font-size:15px}`;
  document.head.appendChild(st);
  ov = document.createElement('div'); ov.id = 'pls-ov'; ov.hidden = true;
  ov.innerHTML = `
  <div class="pls-head"><b>Plan Studio: plans &amp; levels</b><span id="pls-status">Add one or more plans to begin.</span><button id="pls-back" title="Back to the studio's three questions">← Plan Studio</button><button id="pls-close">Close</button></div>
  <div class="pls-body">
   <div class="pls-view"><canvas id="pls-cv"></canvas>
     <div class="pls-modes" id="pls-modes">
       <button data-m="pan" class="on" title="Drag to move the plan, wheel to zoom">Move</button><button data-m="cp" title="Click a point whose real position you know">Control point</button>
       <button data-m="outline" title="Click around ${T.aContext} to outline it">Outline</button><button data-m="level" title="Click where a level is written">Level</button><button data-m="sf" title="Click where ${T.aFind} is plotted">${T.Find}</button><button data-m="straighten" title="Click two points along something that should be horizontal: the plan turns to make it level">Straighten</button>
       <button id="pls-fit" title="Show the whole plan">Fit</button></div>
     <div id="pls-hint"></div></div>
   <div class="pls-side">
    <h3>1 · Plans in this session</h3>
    <div class="row"><input type="file" id="pls-file" multiple accept=".jpg,.jpeg,.png,.webp,.bmp,.gif,.tif,.tiff,.svg,.dxf,.pdf,.dwg,.ai,.ait,.psd"></div>
    <div class="mu">Pictures (JPEG, PNG, TIFF), SVG, DXF, DWG and PDF (each page becomes a plan). Add several: click a name to work on it, tick to show it, and overlay or stack the ones that are on the ground.</div>
    <div id="pls-plans"></div><div class="mu" id="pls-plan-info"></div>
    <div class="row"><label title="The trench this plan belongs to. Outlines you draw get it (and the ones with no trench yet get it now); it becomes part of their model key trench/context.">Assign to trench <input type="text" id="pls-trench" class="n" list="pls-trenches" placeholder="e.g. P" style="width:90px"></label><datalist id="pls-trenches"></datalist><button id="pls-trench-all" title="Give every outline of this plan this trench, replacing any it has">Apply to all outlines</button></div>
    <div class="row"><span class="mu">Turn the view</span><button id="pls-rot-l" title="A quarter turn anticlockwise">⟲ 90°</button><button id="pls-rot-r" title="A quarter turn clockwise">⟳ 90°</button><button id="pls-rot-180">180°</button><label class="mu">angle <input type="text" class="n" id="pls-rot-a" value="0" style="width:52px">°</label><button id="pls-rot-0">Reset</button></div>
    <div class="mu">Turning only changes how the plan is shown, so a sideways scan reads the right way up; control points and marks keep their own numbers. <i>Straighten</i> turns the plan so a line you click along becomes level.</div>
    <div class="row"><button id="pls-sess-save">Save session</button><label class="mu">Open session <input type="file" id="pls-sess-open" accept=".json" style="width:150px"></label></div>
    <h3>2 · Put it on the ground</h3>
    <div class="row"><label>Fit <select id="pls-method"><option value="similarity">move, turn, one scale (2+ points)</option><option value="affine">also stretch / shear (3+ points)</option></select></label></div>
    <div class="mu">Control points: places on the plan whose real position (E / X and N / Y, in the project's coordinates) you know. Click one on the plan in <i>Control point</i> mode, then type its E and N, or press <i>Choose from map</i> and click the place on a 3D model.</div>
    <div id="pls-cps"></div><div id="pls-fitinfo" class="mu"></div>
    <div id="pls-vec"></div>
    <h3>3 · ${T.Context} outlines</h3>
    <div class="row"><label>${T.Context} <input type="text" id="pls-o-id" class="n" placeholder="e.g. 102"></label><label>Trench <input type="text" id="pls-o-tr" class="n" placeholder="e.g. P"></label><label title="Height of the bottom of the ${T.context}, to get thickness and volume">Bottom level <input type="text" id="pls-o-bot" class="n" placeholder="m"></label></div>
    <div class="row"><label title="Outlines are kept on layers, like in a drawing: for example ${T.Contexts}, Trench outline, Baulk. Only the ${T.Contexts} layer gets surfaces and ${T.finds}' heights from levels. Each layer is added to the project as its own layer.">Layer <input type="text" id="pls-o-layer" class="n" list="pls-o-layers" value="Contexts" style="width:110px"></label><datalist id="pls-o-layers"></datalist></div>
    <div class="row"><button id="pls-o-fin">Finish outline</button><button id="pls-o-undo">Undo point</button></div>
    <div id="pls-olayers"></div>
    <div id="pls-outs"></div>
    <h3>4 · Levels</h3>
    <div class="mu">Click where a level is written in <i>Level</i> mode: a box opens beside the point asking for it.</div>
    <details><summary>Work out a level from a reading</summary>
     <div class="row"><select id="pls-c-mode"><option value="instrument">dumpy: benchmark + backsight − foresight</option><option value="below">depth below a datum</option></select></div>
     <div class="row"><label>Benchmark / datum <input type="text" id="pls-c-d" class="n"></label><label>Backsight <input type="text" id="pls-c-bs" class="n"></label><label>Foresight / depth <input type="text" id="pls-c-fs" class="n"></label><button id="pls-c-go">Use</button><span id="pls-c-out" class="mu"></span></div></details>
    <details><summary>Paste levels from a level book</summary>
     <div class="row"><select id="pls-p-fmt"><option value="bl">along baseline, offset, level</option><option value="en">E, N, level</option></select></div>
     <div class="row" id="pls-p-bl"><span class="mu">Baseline from A</span><input type="text" class="n" id="pls-a-e" placeholder="E"><input type="text" class="n" id="pls-a-n" placeholder="N"><span class="mu">to B</span><input type="text" class="n" id="pls-b-e" placeholder="E"><input type="text" class="n" id="pls-b-n" placeholder="N"></div>
     <textarea id="pls-p-txt" placeholder="one level per line: 2.5  1.2  12.345  optional-label&#10;(separate with spaces, tabs or ;)  offset: + left of the baseline, − right"></textarea>
     <div class="row"><button id="pls-p-go">Add these levels</button><span id="pls-p-msg" class="mu"></span></div></details>
    <div id="pls-lvls"></div>
    <h3>5 · ${T.Finds}</h3>
    <div class="mu">Click where ${T.aFind} is plotted in <i>${T.Find}</i> mode: a box opens beside the point asking for its number (and a level, if it has one).</div>
    <div id="pls-sfs"></div>
    <h3>6 · Result</h3>
    <div id="pls-res" class="mu"></div>
    <div class="row"><button class="primary" id="pls-out-layers">Add to layers</button><button id="pls-out-csv">Download table (CSV)</button></div>
   </div></div>`;
  document.body.appendChild(ov);
  $('pls-close').onclick = () => { closeEntry(); ov.hidden = true; };
  $('pls-back').onclick = () => { closeEntry(); ov.hidden = true; D.backToStudio?.(); };
  $('pls-modes').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; if (b.id === 'pls-fit') { fit(); return draw(); } setMode(b.dataset.m); };
  $('pls-file').onchange = async (e) => { const fs = [...e.target.files]; e.target.value = ''; await loadFiles(fs); };
  // Assign to trench: the plan's trench; outlines with none yet get it at once, 'Apply to all outlines' overwrites
  $('pls-trench').onchange = () => { const r = A(); if (!r) return; r.trench = $('pls-trench').value.trim().toUpperCase(); $('pls-trench').value = r.trench; $('pls-o-tr').value = r.trench; let n = 0; for (const o of r.outlines) if (!o.trench && r.trench) { o.trench = r.trench; n++; } refresh(); status(r.trench ? `Assigned to trench ${r.trench}${n ? `; ${n} outline${n === 1 ? '' : 's'} with no trench now ${n === 1 ? 'has' : 'have'} it` : ''}.` : 'No trench assigned.'); };
  $('pls-trench-all').onclick = () => { const r = A(); if (!r) return; if (!r.trench) return status('Type or choose a trench first.', true); for (const o of r.outlines) o.trench = r.trench; refresh(); status(`All ${r.outlines.length} outline${r.outlines.length === 1 ? '' : 's'} are now in trench ${r.trench}.`); };
  $('pls-rot-l').onclick = () => turnBy(90); $('pls-rot-r').onclick = () => turnBy(-90); $('pls-rot-180').onclick = () => turnBy(180); $('pls-rot-0').onclick = () => setRot(0);
  $('pls-rot-a').onchange = () => setRot(num($('pls-rot-a').value) || 0);
  $('pls-method').onchange = () => { S.method = $('pls-method').value; refresh(); };
  $('pls-o-fin').onclick = finishOutline; $('pls-o-undo').onclick = () => { S.cur.pop(); draw(); };
  $('pls-c-go').onclick = useCalc; $('pls-p-go').onclick = pasteLevels;
  $('pls-p-fmt').onchange = () => { $('pls-p-bl').hidden = $('pls-p-fmt').value !== 'bl'; };
  $('pls-out-layers').onclick = outLayers; $('pls-out-csv').onclick = outCsv;
  $('pls-sess-save').onclick = saveSession; $('pls-sess-open').onchange = async (e) => { const f = e.target.files[0]; if (f) openSession(JSON.parse(await f.text())); e.target.value = ''; };
  ov.addEventListener('change', onListChange); ov.addEventListener('click', onListClick);
  new ResizeObserver(() => { resize(); draw(); }).observe($('pls-cv').parentElement);
  const cv = $('pls-cv'); wire(cv); document.addEventListener('keydown', onKey);
  setMode('pan');
}
const HINTS = { pan: 'Drag to move the plan, wheel to zoom.', straighten: 'Click two points along something that should be level (a datum line, the top of a section). The plan turns to make that line horizontal.', cp: 'Click a point on the plan whose real position you know (a grid cross, a baseline end, a datum peg), then type its E and N on the right.',
  outline: 'Click around {aContext} to outline it. Enter, Finish outline or a double-click closes it; Backspace removes the last point.', level: 'Click where a level is written: a box opens beside the point asking for it.', sf: 'Click where {aFind} is plotted: a box opens for its number. It gets the {Find} number in the box on the right.' };
function setMode(m) { S.mode = m; S.cur = []; for (const b of ov.querySelectorAll('#pls-modes button[data-m]')) b.classList.toggle('on', b.dataset.m === m); $('pls-hint').textContent = say(HINTS[m]); $('pls-cv').style.cursor = m === 'pan' ? 'grab' : 'crosshair'; draw(); }
const status = (t, bad) => { const e = $('pls-status'); e.textContent = t; e.className = bad ? 'bad' : ''; };

// ---- loading a plan -----------------------------------------------------------------------------------------------------------
/** Read one file into one or more plans (a PDF gives one per page). Each is { kind: 'image' | 'vector', name, ... }. */
async function readPlanFile(file) {
  const ext = file.name.toLowerCase().split('.').pop();
  if (['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'].includes(ext)) { const bm = await createImageBitmap(file); return [{ kind: 'image', w: bm.width, h: bm.height, bitmap: bm, name: file.name }]; }
  if (ext === 'tif' || ext === 'tiff') return [{ ...(await readTiff(file)), name: file.name }];
  if (ext === 'svg') return [{ ...readSvg(await file.text()), name: file.name }];
  if (ext === 'dxf') { const d = parseDXF(await file.text()); return [{ ...vecPlan(d.polys, d.texts), name: file.name }]; }
  if (ext === 'dwg') { status(`Reading ${file.name} (the DWG reader loads the first time, a few seconds)…`); const d = await readDWG(await file.arrayBuffer()); return [{ ...vecPlan(d.polys, d.texts), name: file.name, units: d.units }]; }
  if (ext === 'pdf') { status(`Reading ${file.name}…`); const pages = await readPDF(await file.arrayBuffer()); return pages.map(pg => ({ ...pg, name: pg.pages > 1 ? `${file.name} p${pg.page}` : file.name })); }
  if (['ai', 'ait', 'psd'].includes(ext)) throw new Error(`.${ext} files cannot be read yet. Save the plan as PDF, SVG, DXF or an image (PNG / TIFF) and load that.`);
  throw new Error(`.${ext} is not a plan format this studio reads.`);
}
/** Add the chosen files as plans (the newest on top of the list); the last one added becomes the active plan. */
async function loadFiles(files) {
  let added = 0, bad = 0, lastErr = '';
  for (const file of files) {
    status(`Reading ${file.name}…`);
    try { for (const data of await readPlanFile(file)) { addPlan(data); added++; } } catch (e) { bad++; lastErr = `${file.name}: ${e.message || e}`; }
  }
  if (bad) status(`${added ? added + ' added; ' : ''}${lastErr}`, true); else if (added) status(added === 1 ? `Loaded ${W.plans[W.ai].name}.` : `Loaded ${added} plans.`);
}
function addPlan(data) {
  const old = A(); if (old) old.view = { ...S.view };
  const rec = mkPlan(data); const st = W.pending.get(rec.name); if (st) { W.pending.delete(rec.name); applyState(rec, st); }
  W.plans.unshift(rec); W.ai = 0; S.cur = [];
  $('pls-method').value = rec.method; if (!st?.view) fit(); syncRot(); refresh();
}
function setActive(i) {
  const old = A(); if (old) old.view = { ...S.view }; W.ai = i; S.cur = []; const r = A();
  if (r) { $('pls-method').value = r.method; if (r.view) S.view = { ...r.view }; else fit(); } syncRot(); refresh();
}
const normDeg = (d) => { d %= 360; if (d > 180) d -= 360; if (d <= -180) d += 360; return d; };
function syncRot() { const e = $('pls-rot-a'); if (e) e.value = String(+(A()?.rot ?? 0).toFixed(2)); }
function setRot(deg) { const r = A(); if (!r) return; r.rot = normDeg(deg); syncRot(); fit(); draw(); }
const turnBy = (d) => { if (A()) setRot(A().rot + d); };
/** The plan's own link to the ground (or null): the same fit the calculation uses, for any plan in the list. */
const Tof = (r) => { const v = r.cps.filter(c => Number.isFinite(c.E) && Number.isFinite(c.N)); return v.length >= (r.method === 'affine' ? 3 : 2) ? fitTransform(v, r.method) : null; };
const stateOf = (r) => ({ name: r.name, method: r.method, rot: r.rot, opacity: r.opacity, visible: r.visible, view: r.view, cps: r.cps, ohide: [...r.ohide], trench: r.trench || '', outlines: r.outlines.map(({ src, ...o }) => o), levels: r.levels.map(({ srcText, ...l }) => l), sfs: r.sfs });
function applyState(r, o) {
  const nz = (v) => (v === null || v === undefined ? NaN : v);
  r.method = o.method || 'similarity'; r.rot = Number.isFinite(o.rot) ? o.rot : 0; r.opacity = Number.isFinite(o.opacity) ? o.opacity : 1; r.visible = o.visible !== false; r.view = o.view || null;
  r.cps = (o.cps || []).map(c => ({ ...c, E: nz(c.E), N: nz(c.N) })); r.outlines = (o.outlines || []).map(x => ({ ...x, bottom: nz(x.bottom), layer: x.layer || DEF_LAYER })); r.ohide = new Set(o.ohide || []); r.trench = o.trench || '';
  r.levels = (o.levels || []).map(l => ({ ...l, z: nz(l.z) })); r.sfs = (o.sfs || []).map(q => ({ ...q, z: nz(q.z) }));
}
/** Run fn for each plan in turn with that plan active (so the calculation, R, is that plan's), then put things back. */
function forEachPlan(fn) {
  const keep = W.ai, view = { ...S.view };
  try { W.plans.forEach((r, i) => { if (!r.data) return; W.ai = i; calc(); fn(r); }); } finally { W.ai = keep; S.view = view; calc(); }
}
async function readTiff(file) {                                  // the picture is shown at most 4096 px wide; its coordinates stay in the file's own pixels
  const tiff = await fromBlob(file), img = await tiff.getImage(), w = img.getWidth(), h = img.getHeight(), k = Math.min(1, 4096 / Math.max(w, h));
  const dw = Math.max(1, Math.round(w * k)), dh = Math.max(1, Math.round(h * k));
  const rgb = await img.readRGB({ width: dw, height: dh, resampleMethod: 'bilinear', interleave: true });
  const c = document.createElement('canvas'); c.width = dw; c.height = dh; const x = c.getContext('2d'), id = x.createImageData(dw, dh), n = rgb.length / (dw * dh);
  for (let i = 0; i < dw * dh; i++) { id.data[i * 4] = rgb[i * n]; id.data[i * 4 + 1] = rgb[i * n + (n > 1 ? 1 : 0)]; id.data[i * 4 + 2] = rgb[i * n + (n > 1 ? 2 : 0)]; id.data[i * 4 + 3] = 255; }
  x.putImageData(id, 0, 0); return { kind: 'image', w, h, bitmap: c };
}
function vecPlan(polys, texts) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, n = 0;                // a loop, not Math.min(...all): a big drawing has far too many points to spread
  const see = (x, y) => { if (!Number.isFinite(x) || !Number.isFinite(y)) return; n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  for (const p of polys) for (const q of p.pts) see(q[0], q[1]); for (const t of texts) see(t.x, t.y);
  if (!n) throw new Error('No lines or texts found in the drawing.');
  return { kind: 'vector', polys, texts, layers: byLayer(polys, texts), bounds: [x0, y0, x1, y1], w: x1 - x0, h: y1 - y0 };
}
function readSvg(text) {                                         // sanitised first: no scripts, no handlers, no foreign content
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml'); if (doc.querySelector('parsererror')) throw new Error('The SVG file could not be read.');
  for (const el of doc.querySelectorAll('script,foreignObject,iframe,object,embed')) el.remove();
  for (const el of doc.querySelectorAll('*')) for (const a of [...el.attributes]) if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) el.removeAttribute(a.name);
  const host = document.createElement('div'); host.style.cssText = 'position:absolute;left:-99999px;top:0;width:1000px;height:1000px'; document.body.appendChild(host);
  try {
    const svg = document.importNode(doc.documentElement, true); host.appendChild(svg);
    const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number), vw = vb.length === 4 ? vb[2] : (parseFloat(svg.getAttribute('width')) || 1000);
    const polys = [], texts = [], layerOf = (el) => { let g = null; for (let p = el.parentNode; p && p !== svg; p = p.parentNode) if (p.nodeName === 'g') g = p; return g?.getAttribute('id') || g?.getAttribute('inkscape:label') || '(none)'; };
    const pt = (m, x, y) => [m.a * x + m.c * y + m.e, -(m.b * x + m.d * y + m.f)];
    for (const el of svg.querySelectorAll('path,polygon,polyline,rect,line,circle,ellipse')) {
      if (!el.getTotalLength || !el.getCTM) continue; const m = el.getCTM(), layer = layerOf(el);
      const subs = el.nodeName === 'path' && (el.getAttribute('d').match(/M/g) || []).length > 1 && !/m/.test(el.getAttribute('d')) ? el.getAttribute('d').split(/(?=M)/) : [null];
      for (const sd of subs) {
        let e2 = el; if (sd !== null) { e2 = el.cloneNode(); e2.setAttribute('d', sd); el.parentNode.appendChild(e2); }
        let len = 0; try { len = e2.getTotalLength(); } catch { /* not drawable */ } if (!(len > 0)) { if (e2 !== el) e2.remove(); continue; }
        const N = Math.min(400, Math.max(8, Math.ceil(len / (vw / 500)))), pts = [];
        for (let i = 0; i <= N; i++) { const q = e2.getPointAtLength(len * i / N); pts.push(pt(m, q.x, q.y)); }
        const closed = ['polygon', 'rect', 'circle', 'ellipse'].includes(el.nodeName) || /[zZ]\s*$/.test(sd ?? el.getAttribute('d') ?? '');
        if (closed && pts.length > 2) pts.pop();
        polys.push({ layer, pts, closed }); if (e2 !== el) e2.remove();
      }
    }
    for (const el of svg.querySelectorAll('text')) {
      const t = el.textContent.trim(); if (!t) continue; const m = el.getCTM(); let x = 0, y = 0;
      try { const b = el.getBBox(); x = b.x; y = b.y + b.height; } catch { x = parseFloat(el.getAttribute('x')) || 0; y = parseFloat(el.getAttribute('y')) || 0; }
      const [px, py] = pt(m, x, y); texts.push({ layer: layerOf(el), text: t, x: px, y: py });
    }
    return vecPlan(polys, texts);
  } finally { host.remove(); }
}

// ---- the canvas ---------------------------------------------------------------------------------------------------------------
let dpr = 1;
function resize() { const cv = $('pls-cv'); if (!cv) return; const r = cv.getBoundingClientRect(); dpr = window.devicePixelRatio || 1; cv.width = Math.max(1, Math.round(r.width * dpr)); cv.height = Math.max(1, Math.round(r.height * dpr)); }
const rotOf = () => (A()?.rot || 0) * Math.PI / 180;
// plan coordinates (y up) <-> canvas pixels. The view may be turned (the plan's rot): marks stay in the scan's own numbers, only the picture is turned.
const scr = (x, y) => { const cv = $('pls-cv'), v = S.view, th = rotOf(), c = Math.cos(th), s = Math.sin(th), dx = (x - v.cx) * v.s, dy = (y - v.cy) * v.s; return [cv.width / dpr / 2 + dx * c - dy * s, cv.height / dpr / 2 - (dx * s + dy * c)]; };
const unscr = (px, py) => { const cv = $('pls-cv'), v = S.view, th = rotOf(), c = Math.cos(th), s = Math.sin(th), X = px - cv.width / dpr / 2, Y = cv.height / dpr / 2 - py; return [v.cx + (X * c + Y * s) / v.s, v.cy + (-X * s + Y * c) / v.s]; };
/** What a movement of the pointer (pixels right, pixels down) is in plan units, with the turn undone. */
const planDelta = (dx, dy) => { const th = rotOf(), c = Math.cos(th), s = Math.sin(th), X = dx, Y = -dy; return [(X * c + Y * s) / S.view.s, (-X * s + Y * c) / S.view.s]; };
const extentOf = (p) => (p ? (p.kind === 'image' ? [0, 0, p.w, p.h] : p.bounds) : null);
const extent = () => extentOf(S.plan);
function fit() {
  const e = extent(), cv = $('pls-cv'); if (!e) return; const cw = cv.width / dpr, ch = cv.height / dpr, th = rotOf(), c = Math.abs(Math.cos(th)), s = Math.abs(Math.sin(th)), w = e[2] - e[0], h = e[3] - e[1];
  S.view = { cx: (e[0] + e[2]) / 2, cy: (e[1] + e[3]) / 2, s: Math.min(cw / Math.max(1e-9, w * c + h * s), ch / Math.max(1e-9, w * s + h * c)) * 0.94 };
}
/** One plan's picture or drawing, placed by map (plan coordinates -> canvas pixels). Another plan's map goes through the ground: its fit, then the active plan's fit back. */
function drawData(g, r, map, active) {
  const p = r.data; g.save(); g.globalAlpha = r.opacity;
  if (p.kind === 'image') {
    const P0 = map(0, p.h), P1 = map(1, p.h), P2 = map(0, p.h - 1);                                    // pixel (0,0), (1,0), (0,1)
    g.setTransform(dpr * (P1[0] - P0[0]), dpr * (P1[1] - P0[1]), dpr * (P2[0] - P0[0]), dpr * (P2[1] - P0[1]), dpr * P0[0], dpr * P0[1]); g.drawImage(p.bitmap, 0, 0, p.w, p.h);
  } else {
    const col = active ? '#444' : `hsl(${(r.id * 67) % 360} 60% 38%)`; g.lineWidth = 1; g.strokeStyle = col;
    for (const l of p.polys) { if (r.hidden.has(l.layer)) continue; g.beginPath(); l.pts.forEach(([x, y], i) => { const [a, b] = map(x, y); i ? g.lineTo(a, b) : g.moveTo(a, b); }); if (l.closed) g.closePath(); g.stroke(); }
    g.fillStyle = active ? '#7a4' : col; g.font = '11px system-ui'; for (const t of p.texts) { if (r.hidden.has(t.layer)) continue; const [a, b] = map(t.x, t.y); g.fillText(t.text, a, b); }
  }
  g.restore();
}
function draw() {
  if (!ov || ov.hidden) return; const cv = $('pls-cv'), g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, cv.width, cv.height);
  const act = A(); if (!act?.data) { g.fillStyle = '#888'; g.font = '15px system-ui'; g.fillText('Add a plan with the file box on the left.', 24, 90); return; }
  const Ta = R?.T || null; let skipped = 0;
  for (let i = W.plans.length - 1; i >= 0; i--) {                                                      // the bottom of the list is drawn first, the top last
    const r = W.plans[i]; if (!r.visible || !r.data) continue;
    if (r === act) { drawData(g, r, scr, true); continue; }
    const To = Tof(r); if (!Ta || !To) { skipped++; continue; }
    drawData(g, r, (x, y) => { const w = To.apply(x, y), q = Ta.inverse(w[0], w[1]); return scr(q[0], q[1]); }, false);
  }
  if (skipped) { g.fillStyle = '#b00020'; g.font = '12px system-ui'; g.fillText(`${skipped} other plan${skipped === 1 ? '' : 's'} not shown: ${Ta ? 'put it' : 'put this plan and it'} on the ground (2+ control points) to overlay.`, 12, cv.height / dpr - 44); }
  const T = R?.T, cross = (x, y, c, n) => { const [a, b] = scr(x, y); g.strokeStyle = c; g.lineWidth = 2; g.beginPath(); g.moveTo(a - 7, b); g.lineTo(a + 7, b); g.moveTo(a, b - 7); g.lineTo(a, b + 7); g.stroke(); if (n) { g.fillStyle = c; g.font = '12px system-ui'; g.fillText(n, a + 8, b - 6); } };
  S.cps.forEach((c, i) => cross(c.x, c.y, '#d32f2f', String(i + 1)));
  for (const o of S.outlines) { const ly = o.layer || DEF_LAYER; if (S.ohide.has(ly)) continue; poly(g, o.pts, layerCol(ly), true, o.id ? `${o.trench ? o.trench + '/' : ''}${o.id}` : (ly === DEF_LAYER ? '' : ly)); }
  if (S.cur.length) poly(g, S.cur, S.mode === 'straighten' ? '#ef6c00' : '#1565c0', false);
  for (const l of S.levels) { const q = l.w ? (T ? T.inverse(l.w[0], l.w[1]) : null) : [l.x, l.y]; if (!q) continue; const [a, b] = scr(q[0], q[1]); g.fillStyle = '#2e7d32'; g.beginPath(); g.arc(a, b, 4, 0, 6.3); g.fill(); g.font = '12px system-ui'; g.fillText(f2(l.z), a + 6, b - 5); }
  for (const s of S.sfs) { const [a, b] = scr(s.x, s.y); g.fillStyle = '#ef6c00'; g.beginPath(); g.moveTo(a, b - 6); g.lineTo(a + 6, b); g.lineTo(a, b + 6); g.lineTo(a - 6, b); g.fill(); g.font = '12px system-ui'; g.fillText(`${TW.Find} ${s.id}`, a + 8, b - 4); }
}
function poly(g, pts, col, closed, label) {
  if (!pts.length) return; g.beginPath(); pts.forEach(([x, y], i) => { const [a, b] = scr(x, y); i ? g.lineTo(a, b) : g.moveTo(a, b); }); if (closed) { g.closePath(); g.fillStyle = 'rgba(21,101,192,.13)'; g.fill(); }
  g.strokeStyle = col; g.lineWidth = 2; g.setLineDash(closed ? [] : [5, 4]); g.stroke(); g.setLineDash([]);
  if (!closed) for (const [x, y] of pts) { const [a, b] = scr(x, y); g.fillStyle = col; g.fillRect(a - 3, b - 3, 6, 6); }
  if (label && closed) { const c = ringCentroid(pts), [a, b] = scr(c[0], c[1]); g.fillStyle = '#0d47a1'; g.font = 'bold 12px system-ui'; g.fillText(label, a - 10, b); }
}
function wire(cv) {
  let down = null;
  cv.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, cx: S.view.cx, cy: S.view.cy, moved: false }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', (e) => { if (!down) return; const dx = e.clientX - down.x, dy = e.clientY - down.y; if (Math.hypot(dx, dy) > 4) down.moved = true; if (down.moved) { const [px, py] = planDelta(dx, dy); S.view.cx = down.cx - px; S.view.cy = down.cy - py; draw(); } });
  cv.addEventListener('pointerup', (e) => { const d = down; down = null; if (!d || d.moved || e.button !== 0) return; const r = cv.getBoundingClientRect(); click(...unscr(e.clientX - r.left, e.clientY - r.top), e.clientX - r.left, e.clientY - r.top); });
  cv.addEventListener('dblclick', () => { if (S.mode === 'outline') { S.cur.pop(); finishOutline(); } });
  cv.addEventListener('wheel', (e) => { e.preventDefault(); const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top, [bx, by] = unscr(px, py), k = Math.exp(-e.deltaY * 0.0015);
    S.view.s *= k; const [ax, ay] = scr(bx, by), [ex, ey] = planDelta(ax - px, ay - py); S.view.cx += ex; S.view.cy += ey; draw(); }, { passive: false });
}
function onKey(e) {
  if (!ov || ov.hidden || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.key === 'Enter' && S.mode === 'outline') finishOutline(); else if (e.key === 'Backspace' && S.mode === 'outline') { S.cur.pop(); draw(); } else if (e.key === 'Escape') { S.cur = []; draw(); }
}
// Click first, then a small box beside the point asks for what it needs (level, find number, E / X and N / Y): no typing into a box on the side first.
let nextZ = '';                                                   // the last level given or calculated: offered in the next box
/** Choose a real-world point on a 3D model: this window steps aside, the viewer's pick bar opens (zoom to a trench or layer, click a model), then the window comes back.
 *  Returns { E, N, Z } in the project's coordinates, or null when cancelled. */
async function fromMap(title) {
  if (!D.pickPoint) return null; closeEntry(); ov.hidden = true;
  let r = null; try { r = await D.pickPoint(title); } finally { ov.hidden = false; resize(); draw(); }
  return r && Number.isFinite(r.E) && Number.isFinite(r.N) ? r : null;
}
async function click(x, y, px, py) {
  if (!S.plan) return;
  const host = $('pls-cv').parentElement;
  if (S.mode === 'cp') {
    const v = await askAt({ host, x: px, y: py, title: `Control point ${S.cps.length + 1}`, hint: 'The real position of this place, in the project\'s coordinates. Leave blank to type it later in the list.', extras: D.pickPoint ? [{ key: 'map', label: 'Choose from map', title: 'Hide this window, zoom to a trench or layer in the 3D viewer and click the real place on a model' }] : [], fields: [{ key: 'E', label: 'E / X (easting)', value: '' }, { key: 'N', label: 'N / Y (northing)', value: '' }],
      check: (v) => ((v.E.trim() !== '' || v.N.trim() !== '') && !(Number.isFinite(num(v.E)) && Number.isFinite(num(v.N))) ? 'Give both E / X and N / Y, or leave both blank.' : null) });
    if (!v) return;
    if (v._action === 'map') { const r = await fromMap(`Control point ${S.cps.length + 1}: click its real place on a model`); if (!r) return status('No point taken, so the control point was not added.', true); S.cps.push({ x, y, E: r.E, N: r.N }); refresh(); return status(`Control point ${S.cps.length}: took E / X ${f2(r.E, 3)}, N / Y ${f2(r.N, 3)} from the map.`); }
    S.cps.push({ x, y, E: v.E.trim() === '' ? NaN : num(v.E), N: v.N.trim() === '' ? NaN : num(v.N) }); refresh();
  } else if (S.mode === 'outline') { S.cur.push([x, y]); draw(); }
  else if (S.mode === 'straighten') {
    S.cur.push([x, y]); if (S.cur.length < 2) return draw();
    const [a, b] = S.cur, phi = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI, cands = [normDeg(-phi), normDeg(-phi + 180)], cur = A().rot, dist = (t) => Math.abs(normDeg(t - cur));
    S.cur = []; setRot(dist(cands[0]) <= dist(cands[1]) ? cands[0] : cands[1]); status(`Turned to ${f2(A().rot, 1)}° so the line you clicked is level.`);
  } else if (S.mode === 'level') {
    const v = await askAt({ host, x: px, y: py, title: 'Level at this point', fields: [{ key: 'z', label: 'Level (m)', value: nextZ }], check: (v) => (Number.isFinite(num(v.z)) ? null : 'Type the level as a number.') });
    if (!v) return; nextZ = String(num(v.z)); S.levels.push({ x, y, z: num(v.z), src: 'read from plan' }); refresh();
  } else if (S.mode === 'sf') {
    const v = await askAt({ host, x: px, y: py, title: `${T.Find}`, fields: [{ key: 'id', label: `${T.Find} number`, value: '' }, { key: 'z', label: 'Level (m), optional', value: '' }], hint: `Without a level the ${T.find} takes its height from the surface of the outline it lies in.`, check: (v) => (v.id.trim() ? null : `Type the ${T.find} number.`) });
    if (!v) return; const z = num(v.z); S.sfs.push({ x, y, id: v.id.trim(), z: Number.isFinite(z) ? z : NaN }); refresh();
  }
}
const curLayer = () => ($('pls-o-layer')?.value || '').trim() || DEF_LAYER;
function finishOutline() {
  if (S.cur.length < 3) return status('An outline needs at least 3 points.', true);
  S.outlines.push({ id: $('pls-o-id').value.trim(), trench: $('pls-o-tr').value.trim() || (A()?.trench || ''), bottom: num($('pls-o-bot').value), layer: curLayer(), pts: S.cur.slice() }); S.cur = []; refresh();
}

// ---- levels from a reading, and pasted level books -------------------------------------------------------------------------------
function useCalc() {
  const z = reduceLevel({ mode: $('pls-c-mode').value, datum: num($('pls-c-d').value), bs: num($('pls-c-bs').value), fs: num($('pls-c-fs').value), reading: num($('pls-c-fs').value) });
  $('pls-c-out').textContent = Number.isFinite(z) ? `= ${z.toFixed(3)} m: offered in the next Level box` : 'a number is missing'; if (Number.isFinite(z)) nextZ = z.toFixed(3);
}
function pasteLevels() {
  const fmt = $('pls-p-fmt').value, A = [num($('pls-a-e').value), num($('pls-a-n').value)], B = [num($('pls-b-e').value), num($('pls-b-n').value)];
  if (fmt === 'bl' && ![...A, ...B].every(Number.isFinite)) return ($('pls-p-msg').textContent = 'Fill in the baseline ends A and B (E, N).');
  let n = 0, bad = 0;
  for (const line of $('pls-p-txt').value.split(/\r?\n/)) {
    const t = line.trim(); if (!t) continue; const a = t.split(/[\t;]|\s+/).filter(Boolean), v = a.slice(0, 3).map(num);
    const w = v.every(Number.isFinite) ? (fmt === 'bl' ? baselinePoint(A, B, v[0], v[1]) : [v[0], v[1]]) : null;
    if (!w) { bad++; continue; } S.levels.push({ w, z: v[2], src: fmt === 'bl' ? 'baseline offset' : 'typed E, N', label: a.slice(3).join(' ') }); n++;
  }
  $('pls-p-msg').textContent = `${n} added${bad ? `, ${bad} line(s) not understood` : ''}`; if (n) $('pls-p-txt').value = ''; refresh();
}

// ---- the calculation ----------------------------------------------------------------------------------------------------------
function calc() {
  const valid = S.cps.filter(c => Number.isFinite(c.E) && Number.isFinite(c.N)); const T = fitTransform(valid, S.method);
  const toW = (x, y) => (T ? T.apply(x, y) : null);
  const lv = []; for (const l of S.levels) { const w = l.w || toW(l.x, l.y); if (w && Number.isFinite(l.z)) lv.push({ x: w[0], y: w[1], z: l.z }); }
  const outlines = S.outlines.map(o => {
    const ring = T ? o.pts.map(([x, y]) => T.apply(x, y)) : null; if (!ring) return { o, ring: null, area: NaN, surf: { method: 'none', n: 0, z: NaN, slopePct: NaN, at: () => NaN } };
    const surf = (o.layer || DEF_LAYER) === DEF_LAYER ? surfaceFor(ring, lv) : { method: 'none', n: 0, z: NaN, slopePct: NaN, at: () => NaN }, area = ringArea(ring), thick = Number.isFinite(o.bottom) && Number.isFinite(surf.z) ? surf.z - o.bottom : NaN;
    return { o, ring, area, surf, thick, volume: Number.isFinite(thick) ? thick * area : NaN, conf: confidenceOf(surf.method, surf.n) };
  });
  const sfs = S.sfs.map(sf => {
    const w = toW(sf.x, sf.y); if (!w) return { sf, w: null, z: NaN, src: 'no georeference' };
    if (Number.isFinite(sf.z)) return { sf, w, z: sf.z, src: 'level given', conf: 'level given' };
    const o = outlines.find(q => q.ring && q.surf.method !== 'none' && pointInRing(w[0], w[1], q.ring));
    return o ? { sf, w, z: o.surf.at(w[0], w[1]), src: `from the surface of ${o.o.trench ? o.o.trench + '/' : ''}${o.o.id || 'an outline'}`, conf: `estimated (from the ${TW.context} surface)` } : { sf, w, z: NaN, src: 'no level and not inside a levelled outline', conf: 'no height' };
  });
  R = { T, valid, outlines, sfs, levels: lv };
}
const esc = (s) => (D?.esc ? D.esc(s) : String(s));
function refresh() { calc(); lists(); draw(); }
/** Outline layers of the active plan: show / hide, how many, and Crop to layer. */
function renderOLayers() {
  const box = $('pls-olayers'); if (!box) return; const cnt = new Map(); for (const o of S.outlines) { const l = o.layer || DEF_LAYER; cnt.set(l, (cnt.get(l) || 0) + 1); }
  const dl = $('pls-o-layers'); if (dl) dl.innerHTML = [...new Set([DEF_LAYER, ...cnt.keys()])].map(l => `<option value="${esc(l)}">`).join('');
  box.innerHTML = cnt.size ? `<table><tr><th colspan="2">Outline layers</th><th></th></tr>${[...cnt].map(([l, n]) => `<tr><td><input type="checkbox" data-oh="${esc(l)}"${S.ohide.has(l) ? '' : ' checked'} title="Show or hide this layer"></td><td><span style="color:${layerCol(l)}">■</span> ${esc(l)} <span class="mu">(${n})</span></td><td><button data-crop="${esc(l)}" title="Cut the plan down to the outlines of this layer: a new plan in the list, on the ground at once. The pictures or lines outside are left out.">Crop to layer</button></td></tr>`).join('')}</table>
    <label class="mu"><input type="checkbox" id="pls-crop-clear" checked> make the outside of the outline see-through (pictures)</label>` : '';
}
/** Crop the active plan to each outline of a layer: a picture is cut to the outline's box and (if asked) made see-through outside it; a drawing keeps only the parts of its lines and the texts inside.
 *  Each result is a new plan in the list with the same turn and control points (the plan's own coordinates are kept for a drawing and shifted by the cut for a picture), so it is on the ground at once.
 *  Marks other than control points are not copied: they stay on the plan they were made on, so nothing is exported twice. */
function cropToLayer(layer) {
  const src = A(); if (!src?.data) return; const rings = src.outlines.filter(o => (o.layer || DEF_LAYER) === layer && o.pts.length >= 3);
  if (!rings.length) return status(`No outline on the layer “${layer}”.`, true);
  const clear = $('pls-crop-clear')?.checked !== false, base = src.name.replace(/\.[^.]+$/, ''), made = []; let failed = 0;
  for (const o of rings.slice(0, 12)) {
    const p = src.data; let data, dx = 0, dy = 0;
    if (p.kind === 'image') {
      const box = cropBox(o.pts, p.w, p.h); if (!box) { failed++; continue; }
      const [x0, y0, x1, y1] = box, cv = document.createElement('canvas'); cv.width = x1 - x0; cv.height = y1 - y0; const g = cv.getContext('2d');
      if (clear) { g.beginPath(); o.pts.forEach(([x, y], i) => { const X = x - x0, Y = p.h - y - y0; i ? g.lineTo(X, Y) : g.moveTo(X, Y); }); g.closePath(); g.clip(); }
      g.drawImage(p.bitmap, -x0, -y0); dx = -x0; dy = -(p.h - y1);
      data = { ...p, w: cv.width, h: cv.height, bitmap: cv };
    } else {
      const polys = [], texts = p.texts.filter(t => pointInRing(t.x, t.y, o.pts));
      for (const l of p.polys) { const c = clipPolyline(l.pts, o.pts, l.closed); if (c.whole) polys.push({ ...l }); else for (const pc of c.pieces || []) polys.push({ ...l, pts: pc, closed: false }); }
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; const see = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
      for (const l of polys) for (const q of l.pts) see(q[0], q[1]); for (const t of texts) see(t.x, t.y);
      if (!Number.isFinite(x0)) { failed++; continue; }
      data = { ...p, polys, texts, layers: byLayer(polys, texts), bounds: [x0, y0, x1, y1], w: x1 - x0, h: y1 - y0 };
    }
    let nm = `${base} – ${layer}${o.id ? ' ' + o.id : ''}`, k = 1; while (W.plans.some(r => r.name === nm)) nm = `${base} – ${layer}${o.id ? ' ' + o.id : ''} (${++k})`;
    data.name = nm; addPlan(data); const r = A();
    r.method = src.method; r.trench = o.trench || src.trench || ''; r.rot = src.rot; r.cps = src.cps.map(c => ({ ...c, x: c.x + dx, y: c.y + dy })); r.hidden = new Set(src.hidden); r.opacity = src.opacity; made.push(nm);
    $('pls-method').value = r.method; syncRot(); fit();
  }
  refresh(); status(made.length ? `Cropped to “${layer}”: ${made.length} new plan${made.length === 1 ? '' : 's'} (${made.join('; ')})${rings.length > 12 ? '. Only the first 12 outlines were cropped.' : ''}${failed ? `. ${failed} outline${failed === 1 ? '' : 's'} had nothing of the plan inside.` : ''}` : `Nothing to crop: the outlines on “${layer}” do not touch the plan.`, !made.length);
}
/** The working list of plans (left panel): show / hide, see-through, order (top is drawn on top), remove. */
function renderPlans() {
  const box = $('pls-plans'); if (!box) return;
  box.innerHTML = W.plans.length ? W.plans.map((r, i) => { const placed = !!Tof(r);
    return `<div class="pl${i === W.ai ? ' on' : ''}"><input type="checkbox" data-pv="${i}"${r.visible ? ' checked' : ''} title="Show or hide this plan"> <span class="pl-n" data-pa="${i}" title="Work on this plan">${esc(r.name)}</span>
      <span class="${placed ? 'ok' : 'mu'}">${placed ? '✓ on the ground' : '○ not placed'}</span>
      <div class="row"><label class="mu" title="How see-through this plan is, to overlay it on others">see-through <input type="range" min="10" max="100" value="${Math.round(r.opacity * 100)}" data-po="${i}" style="width:90px"></label>
      <button data-pu="${i}" title="Move up: drawn above the plans below it"${i === 0 ? ' disabled' : ''}>↑</button><button data-pd="${i}" title="Move down"${i === W.plans.length - 1 ? ' disabled' : ''}>↓</button><button class="x" data-px="${i}" title="Remove this plan from the session">×</button></div></div>`; }).join('')
    : '<div class="mu">No plan yet. Choose one or more files above.</div>';
  const a = A(), p = a?.data;
  { const ts = new Set([...(D.trenches?.() || []), ...W.plans.map(r => r.trench).filter(Boolean), ...W.plans.flatMap(r => r.outlines.map(o => o.trench)).filter(Boolean)]); $('pls-trenches').innerHTML = [...ts].map(t => `<option value="${esc(t)}">`).join(''); const ti = $('pls-trench'); if (ti && document.activeElement !== ti) ti.value = a?.trench || ''; ti.disabled = !a; $('pls-trench-all').disabled = !a; const oi = $('pls-o-tr'); if (oi && a && document.activeElement !== oi && !oi.value) oi.value = a.trench || ''; }
  $('pls-plan-info').textContent = p ? (p.kind === 'image' ? `${a.name}: picture, ${p.w} × ${p.h} px${p.pdfPt ? `, page ${p.page} of ${p.pages}, ${f2(p.pdfPt[0] / 72 * 25.4, 0)} × ${f2(p.pdfPt[1] / 72 * 25.4, 0)} mm` : ''}` : `${a.name}: drawing (vector), ${p.polys.length} lines/shapes, ${p.texts.length} texts, ${Object.keys(p.layers).length} layers. Units are the drawing's own${p.units ? ` (the file says ${p.units})` : ''}.`) : '';
}
function lists() {
  renderPlans(); renderOLayers();
  const T = R.T; let i = -1;
  $('pls-cps').innerHTML = S.cps.length ? `<table><tr><th>#</th><th title="Easting: the east-west coordinate, also called X">E / X</th><th title="Northing: the north-south coordinate, also called Y">N / Y</th><th>off by</th><th></th></tr>${S.cps.map((c, k) => { const ok = Number.isFinite(c.E) && Number.isFinite(c.N); if (ok) i++; return `<tr><td>${k + 1}</td><td><input type="text" class="n" data-k="cp" data-i="${k}" data-f="E" value="${Number.isFinite(c.E) ? c.E : ''}"></td><td><input type="text" class="n" data-k="cp" data-i="${k}" data-f="N" value="${Number.isFinite(c.N) ? c.N : ''}"></td><td>${ok && T ? f2(T.residuals[i], 3) + ' m' : ''}</td><td>${D.pickPoint ? `<button data-pickcp="${k}" title="Choose from map: pick this point's real place on a 3D model">Map</button> ` : ''}<button class="x" data-del="cp" data-i="${k}">×</button></td></tr>`; }).join('')}</table>` : '';
  $('pls-fitinfo').innerHTML = T ? `${T.kind === 'affine' ? 'Stretch / shear fit' : 'Move, turn, one scale'} from ${T.n} points: <b>${f2(T.scale, 4)} m per plan unit</b>, turned ${f2(T.rotationDeg, 1)}°, typical error <b class="${T.rms > 0.1 ? 'bad' : ''}">${f2(T.rms, 3)} m</b>.${T.n === 2 ? ' (Two points fit exactly: add a third to see how good the plan is.)' : ''}` : 'Put at least 2 control points (with E / X and N / Y) on the plan to place it on the ground.';
  const sx = (m) => (m === 'none' ? 'no level inside' : m === 'plane' ? 'sloping plane' : m);
  $('pls-outs').innerHTML = (A()?.gone ? `<div class="mu" id="pls-gone">Removed the outline of ${TW.context} ${esc(A().gone.o.id || '(no number)')}. <button id="pls-o-back" title="Put the outline back where it was in the list">Put it back</button></div>` : '') + (S.outlines.length ? `<table class="pls-outs"><tr><th></th><th>${TW.Context}</th><th>Layer</th><th>Trench</th><th>Bottom</th><th>Result</th></tr>${R.outlines.map((q, k) => `<tr><td><button class="x" data-del="o" data-i="${k}" title="Remove this outline from the plan">×</button></td><td><input type="text" class="n" style="width:58px" data-k="o" data-i="${k}" data-f="id" value="${esc(q.o.id)}"></td><td><input type="text" class="n" style="width:72px" list="pls-o-layers" data-k="o" data-i="${k}" data-f="layer" value="${esc(q.o.layer || DEF_LAYER)}"></td><td><input type="text" class="n" style="width:44px" list="pls-trenches" data-k="o" data-i="${k}" data-f="trench" value="${esc(q.o.trench)}"></td><td><input type="text" class="n" style="width:48px" data-k="o" data-i="${k}" data-f="bottom" value="${Number.isFinite(q.o.bottom) ? q.o.bottom : ''}"></td><td class="mu">${q.ring ? `${f2(q.area, 2)} m² · top ${f2(q.surf.z, 3)} m (${sx(q.surf.method)}, ${q.surf.n} level${q.surf.n === 1 ? '' : 's'})${q.surf.method === 'plane' ? ` · slope ${f2(q.surf.slopePct, 1)} %` : ''}${Number.isFinite(q.thick) ? ` · ${f2(q.thick, 2)} m thick · ${f2(q.volume, 2)} m³` : ''}` : 'needs the georeference'}</td></tr>`).join('')}</table>` : '');
  $('pls-lvls').innerHTML = S.levels.length ? `<div class="mu">${S.levels.length} levels</div><table>${S.levels.map((l, k) => `<tr><td><input type="text" class="n" data-k="l" data-i="${k}" data-f="z" value="${l.z}"></td><td class="mu">${esc(l.label || '')} ${esc(l.src)}</td><td><button class="x" data-del="l" data-i="${k}">×</button></td></tr>`).join('')}</table>` : '';
  $('pls-sfs').innerHTML = S.sfs.length ? `<table><tr><th>${TW.Find}</th><th>Height</th><th></th><th></th></tr>${R.sfs.map((q, k) => `<tr><td>${esc(q.sf.id)}</td><td>${f2(q.z, 3)} m</td><td class="mu">${esc(q.src)}</td><td><button class="x" data-del="sf" data-i="${k}">×</button></td></tr>`).join('')}</table>` : '';
  const p = S.plan; $('pls-vec').innerHTML = p?.kind === 'vector' ? `<h3>Drawing layers</h3><table>${Object.entries(p.layers).map(([n, c]) => `<tr><td><label><input type="checkbox" data-lay="${esc(n)}" ${S.hidden.has(n) ? '' : 'checked'}> ${esc(n)}</label></td><td class="mu">${c.polys} lines (${c.closed} closed), ${c.texts} texts</td></tr>`).join('')}</table><div class="row"><button id="pls-v-out">Closed shapes of the ticked layers → outlines</button><button id="pls-v-lv">Texts that look like levels → levels</button></div>` : '';
  const done = R.outlines.filter(o => o.surf.method !== 'none').length;
  $('pls-res').innerHTML = `${S.outlines.length} outline${S.outlines.length === 1 ? '' : 's'} (${done} with a height), ${S.levels.length} level${S.levels.length === 1 ? '' : 's'}, ${S.sfs.length} ${S.sfs.length === 1 ? TW.find : TW.finds}.${T ? '' : ' <span class="bad">Not on the ground yet: add control points.</span>'}`;
}
function onListChange(e) {
  const t = e.target;
  if (t.dataset.oh !== undefined) { if (t.checked) S.ohide.delete(t.dataset.oh); else S.ohide.add(t.dataset.oh); return draw(); }
  if (t.dataset.pv !== undefined) { W.plans[+t.dataset.pv].visible = t.checked; renderPlans(); return draw(); }
  if (t.dataset.po !== undefined) { W.plans[+t.dataset.po].opacity = +t.value / 100; return draw(); }
  if (t.dataset.lay !== undefined) { t.checked ? S.hidden.delete(t.dataset.lay) : S.hidden.add(t.dataset.lay); return draw(); }
  if (t.dataset.k === undefined) return; const i = +t.dataset.i, f = t.dataset.f, v = t.value;
  if (t.dataset.k === 'cp') S.cps[i][f] = num(v); else if (t.dataset.k === 'o') S.outlines[i][f] = f === 'bottom' ? num(v) : v.trim(); else if (t.dataset.k === 'l') S.levels[i].z = num(v);
  refresh();
}
function onListClick(e) {
  const nm = e.target.closest('[data-pa]'); if (nm) return setActive(+nm.dataset.pa);
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.crop !== undefined) return cropToLayer(b.dataset.crop);
  if (b.dataset.pickcp !== undefined) { const k = +b.dataset.pickcp; return fromMap(`Control point ${k + 1}: click its real place on a model`).then(r => { if (!r || !S.cps[k]) return status('No point taken.', true); S.cps[k].E = r.E; S.cps[k].N = r.N; refresh(); status(`Control point ${k + 1}: took E / X ${f2(r.E, 3)}, N / Y ${f2(r.N, 3)} from the map.`); }); }
  if (b.dataset.pu !== undefined || b.dataset.pd !== undefined) {
    const i = +(b.dataset.pu ?? b.dataset.pd), j = b.dataset.pu !== undefined ? i - 1 : i + 1; if (j < 0 || j >= W.plans.length) return;
    const act = A(); [W.plans[i], W.plans[j]] = [W.plans[j], W.plans[i]]; W.ai = W.plans.indexOf(act); return refresh();
  }
  if (b.dataset.px !== undefined) {
    const i = +b.dataset.px, act = A(); W.plans.splice(i, 1); W.ai = W.plans.length ? Math.max(0, Math.min(W.plans.indexOf(act) < 0 ? Math.min(i, W.plans.length - 1) : W.plans.indexOf(act), W.plans.length - 1)) : -1;
    if (A()) { $('pls-method').value = A().method; if (A().view) S.view = { ...A().view }; else fit(); } syncRot(); return refresh();
  }
  if (b.id === 'pls-o-back') { const pl = A(); if (pl?.gone) { S.outlines.splice(Math.min(pl.gone.at, S.outlines.length), 0, pl.gone.o); delete pl.gone; } return refresh(); }
  if (b.dataset.del) {
    const arr = { cp: S.cps, o: S.outlines, l: S.levels, sf: S.sfs }[b.dataset.del], at = +b.dataset.i;
    // An outline is drawn by hand, point by point, so the last one removed can be put back (the × sits right beside
    // the boxes one types in). Control points, levels and finds are a click to place again and are simply removed.
    if (b.dataset.del === 'o' && A()) A().gone = { o: arr[at], at };   // on the plan it came from; left out when the session is saved
    arr.splice(at, 1); return refresh();
  }
  if (b.id === 'pls-v-out') {
    const p = S.plan; let n = 0; const labels = p.texts.filter(t => !looksLikeLevel(t.text) && t.text.length <= 12);
    for (const l of p.polys) { if (!l.closed || l.pts.length < 3 || S.hidden.has(l.layer)) continue; if (S.outlines.some(o => o.src === l)) continue;
      const lab = labels.find(t => pointInRing(t.x, t.y, l.pts)); S.outlines.push({ id: lab ? lab.text : '', trench: A()?.trench || '', bottom: NaN, layer: curLayer(), pts: l.pts.map(q => q.slice()), src: l }); n++; }
    status(`${n} outlines made from the drawing.`); refresh();
  } else if (b.id === 'pls-v-lv') {
    let n = 0; for (const t of S.plan.texts) { if (S.hidden.has(t.layer) || !looksLikeLevel(t.text)) continue; if (S.levels.some(l => l.srcText === t)) continue; S.levels.push({ x: t.x, y: t.y, z: levelValue(t.text), src: 'text in the drawing', srcText: t }); n++; }
    status(`${n} levels read from texts in the drawing.`); refresh();
  }
}

// ---- results ------------------------------------------------------------------------------------------------------------------
const key = (o) => (o.trench && o.id ? `${o.trench}/${o.id}` : '');
function layerSet() {
  const nm = S.plan?.name || 'plan', plan = nm, out = [];
  const lv = S.levels.map((l, k) => { const w = l.w || (R.T ? R.T.apply(l.x, l.y) : null); return w && Number.isFinite(l.z) ? { type: 'Feature', id: k + 1, properties: { label: l.label || '', level_m: l.z, source: l.src, confidence: 'read from plan', plan }, geometry: { type: 'Point', coordinates: [w[0], w[1], l.z] } } : null; }).filter(Boolean);
  if (lv.length) out.push({ name: `Plan levels: ${nm}`, features: lv, fields: ['label', 'level_m', 'source', 'confidence', 'plan'], geomType: 'point', notes: [`Levels from the plan ${nm}, put on the ground with ${R.T?.n ?? 0} control points.`] });
  const isCtx = (q) => (q.o.layer || DEF_LAYER) === DEF_LAYER;
  const others = [...new Set(R.outlines.filter(q => q.ring && !isCtx(q)).map(q => q.o.layer))];
  for (const ly of others) { const feats = R.outlines.filter(q => q.ring && q.o.layer === ly).map((q, k) => ({ type: 'Feature', id: k + 1, properties: { layer: ly, context: q.o.id, trench: q.o.trench, model_key: key(q.o), area_m2: +f2(q.area, 3), plan }, geometry: { type: 'Polygon', coordinates: [[...q.ring.map(([x, y]) => [x, y, 0]), [...q.ring[0], 0]]] } }));
    out.push({ name: `Plan ${ly}: ${nm}`, features: feats, fields: ['layer', 'context', 'trench', 'model_key', 'area_m2', 'plan'], geomType: 'polygon', notes: [`Outlines on the layer “${ly}” from the plan ${nm} (flat, no height: only the ${T.Contexts} layer gets surfaces from levels).`] }); }
  const ctx = R.outlines.filter(q => q.ring && isCtx(q)).map((q, k) => { const z = (x, y) => (Number.isFinite(q.surf.z) ? q.surf.at(x, y) : (Number.isFinite(q.o.bottom) ? q.o.bottom : 0)); const ring = q.ring.map(([x, y]) => [x, y, z(x, y)]); ring.push(ring[0].slice());
    return { type: 'Feature', id: k + 1, properties: { context: q.o.id, trench: q.o.trench, model_key: key(q.o), area_m2: +f2(q.area, 3), top_z: Number.isFinite(q.surf.z) ? +f2(q.surf.z, 3) : null, slope_pct: q.surf.method === 'plane' ? +f2(q.surf.slopePct, 2) : null, levels_used: q.surf.n, surface: q.surf.method, bottom_z: Number.isFinite(q.o.bottom) ? q.o.bottom : null, thickness_m: Number.isFinite(q.thick) ? +f2(q.thick, 3) : null, volume_m3: Number.isFinite(q.volume) ? +f2(q.volume, 3) : null, confidence: q.conf, plan }, geometry: { type: 'Polygon', coordinates: [ring] } }; });
  if (ctx.length) out.push({ name: `Plan ${T.contexts}: ${nm}`, features: ctx, fields: ['context', 'trench', 'model_key', 'area_m2', 'top_z', 'slope_pct', 'levels_used', 'surface', 'bottom_z', 'thickness_m', 'volume_m3', 'confidence', 'plan'], geomType: 'polygon', notes: [`${T.Context} outlines from the plan ${nm}. The top surface is made from the levels inside each outline: derived or estimated, not surveyed.`] });
  const sf = R.sfs.filter(q => q.w && Number.isFinite(q.z)).map((q, k) => ({ type: 'Feature', id: k + 1, properties: { find: q.sf.id, level_m: +f2(q.z, 3), height_from: q.src, confidence: q.conf, plan }, geometry: { type: 'Point', coordinates: [q.w[0], q.w[1], q.z] } }));
  if (sf.length) out.push({ name: `Plan ${T.finds}: ${nm}`, features: sf, fields: ['find', 'level_m', 'height_from', 'confidence', 'plan'], geomType: 'point', notes: [`${T.Finds} plotted on the plan ${nm}.`] });
  return out;
}
/** The layers of every plan in the session that is on the ground (each plan's own layers carry its name). */
function allSets() { const out = []; forEachPlan(() => { if (R.T) out.push(...layerSet()); }); return out; }
const noneOnGround = () => !W.plans.some(r => r.data && Tof(r));
async function outLayers() {
  if (noneOnGround()) return status('Put at least 2 control points (with E / X and N / Y) on a plan first.', true);
  const set = allSets(); if (!set.length) return status(`Nothing to add yet: outline ${T.aContext}, or add levels or ${T.finds}.`, true);
  try { await D.addLayers(set); status(`Added ${set.length} layer${set.length === 1 ? '' : 's'} to the project: ${set.map(s => s.name).join('; ')}`); } catch (e) { status(`Could not add the layers: ${e.message}`, true); }
}
function outCsv() {
  if (noneOnGround()) return status('Put at least 2 control points (with E / X and N / Y) on a plan first.', true);
  const set = allSets(); if (!set.length) return status('Nothing to save yet.', true);
  const cols = ['type', 'label', 'trench', 'context', 'model_key', 'E', 'N', 'Z', 'area_m2', 'slope_pct', 'levels_used', 'surface', 'bottom_z', 'thickness_m', 'volume_m3', 'confidence', 'source', 'plan'];
  const q = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }, rows = [cols.join(',')];
  for (const l of set) for (const f of l.features) {
    const p = f.properties, c = f.geometry.type === 'Point' ? f.geometry.coordinates : ringCentroid(f.geometry.coordinates[0]), kind = l.name.startsWith('Plan levels') ? 'level' : l.name.startsWith('Plan contexts') ? `${T.context} outline` : p.layer ? `outline: ${p.layer}` : 'find';
    const r = { type: kind, label: p.label ?? p.find ?? '', trench: p.trench, context: p.context, model_key: p.model_key, E: c[0].toFixed(3), N: c[1].toFixed(3), Z: p.level_m ?? p.top_z, area_m2: p.area_m2, slope_pct: p.slope_pct, levels_used: p.levels_used, surface: p.surface, bottom_z: p.bottom_z, thickness_m: p.thickness_m, volume_m3: p.volume_m3, confidence: p.confidence, source: p.source ?? p.height_from, plan: p.plan };
    rows.push(cols.map(k => q(r[k])).join(','));
  }
  D.download(`${(W.plans.filter(r => Tof(r)).length > 1 ? 'plans' : (S.plan?.name || 'plan')).replace(/\.[^.]+$/, '')}_levels.csv`, rows.join('\r\n'), 'text/csv');
}
function saveSession() {
  const act = A(); if (act) act.view = { ...S.view };
  const ser = { v: 2, active: act?.name || '', plans: W.plans.map(stateOf) };
  D.download(`${(W.plans.length === 1 ? W.plans[0].name : 'plans').replace(/\.[^.]+$/, '')}_session.json`, JSON.stringify(ser), 'application/json');
}
/** Open a session (this version's, with several plans, or the earlier one-plan file). Each plan's marks go to the plan of the same name that is loaded;
 *  the others wait and are applied as soon as a plan with that name is loaded. */
function openSession(o) {
  const list = o.v === 2 ? o.plans : [{ name: o.plan, method: o.method, cps: o.cps, outlines: o.outlines, levels: o.levels, sfs: o.sfs }];
  let n = 0; const waiting = [];
  for (const st of list) { const r = W.plans.find(x => x.name === st.name); if (r) { applyState(r, st); n++; } else { W.pending.set(st.name, st); waiting.push(st.name); } }
  const act = A(); if (act) { $('pls-method').value = act.method; if (act.view) S.view = { ...act.view }; syncRot(); }
  refresh(); status(waiting.length ? `Session opened${n ? ` for ${n} loaded plan${n === 1 ? '' : 's'}` : ''}. Load ${waiting.map(w => `“${w}”`).join(', ')} to see the rest.` : 'Session opened.');
}
