// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// The "Build a reconstruction" section of the Architecture tab: the user interface for recon.js.
//
// A reconstruction here is a recipe stored in the project (project.architecture.builds): a name, a trench, a phase, evidence notes
// and a list of elements (walls made from segments of the End of Season model, roofs over walls). The recipe is the record;
// the 3D shapes are rebuilt from it each time, in the Architecture viewer (with drag handles) and, switched on, in the
// site scene at an adjustable transparency (default 60 %). Nothing is written to the model files or the database.

import * as R from './recon.js';
import { measureThickness } from './wallmeasure.js';

import { T } from './profile.js';                       // the words of this project (context, find, sub-unit)
let texOpen = false, pickHook = null;
// Texture packs (Poly Haven and the like) come as colour + displacement + normal + roughness files: only the colour map is used.
export const isColourMap = (n) => /\.(jpe?g|png|webp|bmp)$/i.test(n) && !/(^|[_\-. ])(disp|displacement|nor|normal|nor_gl|nor_dx|rough|roughness|ao|spec|specular|metal|metallic|height|bump|arm|opacity|mask)([_\-. ]|\d|$)/i.test(n.replace(/\.[^.]+$/, ''));
export const niceName = (stem) => stem.replace(/[_\- ](diff|diffuse|col|color|albedo|basecolor)(?=[_\- ]|$)/ig, '').replace(/[_\- ]?(1k|2k|4k|8k)$/i, '').replace(/[_-]+/g, ' ').trim();
const texOptions = (A, cur) => (A.textures || []).map(x => `<option value="${esc0(x.id)}"${cur === x.id ? ' selected' : ''}>${esc0(x.name)}</option>`).join('');
const esc0 = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
/** Texture choice for one element: its own, or the one of its kind. The size is live (metres per repeat). */
function texRow(A, e, what) {
  if (!(A.textures || []).length) return `<div class="small muted">Import textures (the Textures section) to texture this ${what}.</div>`;
  return `<div class="row small"><label>Texture <select data-etx><option value="">as its kind (set under Textures)</option>${texOptions(A, e.tex?.id)}</select></label>${e.tex ? `<label>size <input data-etile type="range" min="0.1" max="3" step="0.05" value="${e.tex.tile ?? 1}" style="width:7em"> <span data-etv>${(e.tex.tile ?? 1).toFixed(2)} m</span></label>` : ''}</div>`;
}
let selBuild = null, selEl = null;                // chosen reconstruction and element (ids)
// More than one layer chosen (shift-click for a range in the list, Ctrl/Cmd-click or shift-click on the model to add or remove one): selEl stays the main one,
// the others are in selExtra. The extras count only while selEl is the element they were chosen with, so any other change of selEl (a click, a new wall, a delete)
// ends the multiple choice by itself.
let selExtra = new Set(), selExtraFor = null;
const extras = () => (selExtra.size && selExtraFor === selEl ? selExtra : new Set());
/** Every chosen layer of the reconstruction under construction (the main one first). */
export const chosenSet = () => selEl ? new Set([selEl, ...extras()]) : new Set();
function chooseMany(b, id, mode) {            // mode 'range' (list: shift) or 'toggle' (list: Ctrl/Cmd; model: shift or Ctrl/Cmd)
  const ids = b.elements.map(e => e.id), cur = chosenSet();
  if (!selEl) { selEl = id; selExtra = new Set(); selExtraFor = id; return; }
  if (mode === 'range') {
    const a = ids.indexOf(selEl), z = ids.indexOf(id); if (a < 0 || z < 0) return;
    const r = new Set(ids.slice(Math.min(a, z), Math.max(a, z) + 1).filter(x => !b.elements.find(e => e.id === x)?.hidden || x === id)); r.delete(selEl);
    selExtra = r; selExtraFor = selEl; return;
  }
  if (cur.has(id)) {                           // taking one out; the main one going out hands the place to another
    cur.delete(id); if (!cur.size) { selEl = null; selExtra = new Set(); selExtraFor = null; return; }
    const main = id === selEl ? [...cur][0] : selEl; cur.delete(main); selEl = main; selExtra = cur; selExtraFor = main; return;
  }
  cur.delete(selEl); cur.add(id); selExtra = cur; selExtraFor = selEl;
}
let traceOn = false, traceKind = 'outline', pathWidth = 0.5, pathAuto = true, pathMeasured = null, pathTol = 0.15, tracePts = [], continueId = null, stairCtx = null;   // stairCtx: { edit: id } marking preserved slabs, or { street: id } picking the street level of a staircase
export function endTrace() { traceOn = false; tracePts = []; continueId = null; stairCtx = null; sliceView?.setTraceMode(false); }
let placeOn = null;                                // click-to-place: { tv } a new part of that type, or { move: id } an existing one
export function endPlace() { placeOn = null; sliceView?.setPlaceMode(false); }
let sliceOn = false, sliceFirst = null, sliceView = null, sliceRe = null;   // the slice tool: cuts across a footing
export function endSlice() { sliceOn = false; sliceFirst = null; sliceView?.setSliceMode(false); sliceView?.setCuts([], null); }
const ticked = new Set();                          // walls ticked for a roof
const num = (v, d = 0) => (Number.isFinite(+v) && v !== '' ? +v : d);
/** "9 slabs · 2 preserved" (or what is missing) for the list and the heading of a slab stair. */
const stairText = (e, b) => { const v = R.stairVolumes(e, b); return v.slabs ? `${v.slabs} slabs · ${v.kept} preserved` : R.stairReach(e, b) ? 'no slabs: check its extent' : 'needs its two walls'; };

export const buildsOf = (A) => (A.builds ||= []);
export const buildState = () => ({ selBuild, selEl });
export function selectBuildId(id) { selBuild = id; selEl = null; }
// ---- undo for the recipe: a snapshot of the whole recipe is kept before every committed change (typed value,
// button, end of a drag), per reconstruction, so Undo puts back exactly what was there before the last edit
// (e.g. a wall dragged from its old place goes back to that place). Live drag frames are not snapshots.
const undoStacks = new Map();            // build id -> [json, ...]
const redoStacks = new Map();            // build id -> [json, ...] (what Undo took away; cleared by the next new change)
let baseline = null, baselineId = null;  // json of the build as of the last commit
const snapKey = (b) => JSON.stringify(b);
let dirty = () => {};                    // set by bindBuild: marks the project as changed
function commit(b) {
  if (!b) return;
  if (baselineId !== b.id) { baselineId = b.id; baseline = snapKey(b); return; }
  const now = snapKey(b); if (now === baseline) return;
  const st = undoStacks.get(b.id) || []; st.push(baseline); if (st.length > 100) st.shift(); undoStacks.set(b.id, st); redoStacks.delete(b.id);
  baseline = now;
}
export function canUndoBuild(A) { const b = buildsOf(A).find(x => x.id === selBuild); return !!(b && undoStacks.get(b.id)?.length); }
export function undoBuild(ctx) {
  const b = buildsOf(ctx.A).find(x => x.id === selBuild), st = b && undoStacks.get(b.id); if (!st?.length) return false;
  const json = st.pop(), old = JSON.parse(json), rs = redoStacks.get(b.id) || []; rs.push(snapKey(b)); redoStacks.set(b.id, rs);
  for (const k of Object.keys(b)) delete b[k]; Object.assign(b, old); baseline = json; baselineId = b.id;
  if (selEl && !b.elements.some(e => e.id === selEl)) selEl = null;
  ctx.D.markDirty(); ctx.redraw(false, false); ctx.rerender(); return true;
}

export function canRedoBuild(A) { const b = buildsOf(A).find(x => x.id === selBuild); return !!(b && redoStacks.get(b.id)?.length); }
export function redoBuild(ctx) {
  const b = buildsOf(ctx.A).find(x => x.id === selBuild), rs = b && redoStacks.get(b.id); if (!rs?.length) return false;
  const json = rs.pop(), cur = snapKey(b), st = undoStacks.get(b.id) || []; st.push(cur); undoStacks.set(b.id, st);
  for (const k of Object.keys(b)) delete b[k]; Object.assign(b, JSON.parse(json)); baseline = json; baselineId = b.id;
  if (selEl && !b.elements.some(e => e.id === selEl)) selEl = null;
  ctx.D.markDirty(); ctx.redraw(false, false); ctx.rerender(); return true;
}

/** HTML of the section. ctx: { A, trench, esc, activeRegion } */
/** The reconstruction panels as separate pieces: { intro, pick, layers, info, tools, editor }. */
export function buildSection(ctx) {
  const { A, trench, esc } = ctx, mine = buildsOf(A).filter(b => b.trench === trench);
  let b = buildsOf(A).find(x => x.id === selBuild && x.trench === trench); if (!b) { b = mine[0] || null; selBuild = b?.id || null; }
  if (b && baselineId !== b.id) { baselineId = b.id; baseline = snapKey(b); }
  const intro = `<details class="bd-help"><summary>How this works</summary><div class="small muted">Pick a wall segment painted on the End of Season model and it snaps: position, direction, width and length come from the segment. Set the total height (measured from the wall's base) by typing or by dragging the red ball on top of the wall; openings are added to a wall; a roof goes over ticked walls. What is preserved and what is reconstructed are shown in different colours. The recipe is saved in the project; nothing in the models or the database changes.</div></details>`;
  const pick = `<div class="row"><select id="bd-sel">${buildsOf(A).map(x => `<option value="${esc(x.id)}"${x.id === b?.id ? ' selected' : ''}>${x.trench ? 'Trench ' + esc(x.trench) + ' · ' : ''}${esc(x.name || 'Reconstruction')}${x.phase ? ' · ' + esc(x.phase) : ''}</option>`).join('') || '<option value="">(none yet)</option>'}</select>
      <button id="bd-new" class="small-btn primary">New reconstruction</button>${b ? '<button id="bd-del" class="small-btn danger">Delete</button>' : ''}</div>`;
  if (!b) return { intro, pick, layers: '', info: '', tools: '', editor: '' };
  const walls = b.elements.filter(e => e.type === 'wall'), roofs = b.elements.filter(e => e.type === 'roof'), stairs = b.elements.filter(e => e.type === 'stair');
  const sv = stairs.reduce((a, st) => { const v = R.stairVolumes(st, b); a.n += v.slabs; a.k += v.kept; a.v += v.preserved + v.reconstructed; return a; }, { n: 0, k: 0, v: 0 });
  const vol = walls.reduce((a, w) => { const v = R.wallVolumes(w); a.p += v.preserved; a.r += v.reconstructed; for (const [m, x] of Object.entries(v.byMaterial)) a.m[m] = (a.m[m] || 0) + x; return a; }, { p: 0, r: 0, m: {} });
  const el = b.elements.find(e => e.id === selEl) || null;
  const info = `<div class="row"><input data-bk="name" value="${esc(b.name || '')}" placeholder="Name, e.g. Building A, Phase II"><input data-bk="phase" value="${esc(b.phase || '')}" placeholder="Phase" list="ar-phases"></div>
    <textarea data-bk="evidence" rows="2" placeholder="Evidence and reasoning for this reconstruction (kept with it and in the export)">${esc(b.evidence || '')}</textarea>
    <div class="row small"><label><input type="checkbox" id="bd-site" ${b.site ? 'checked' : ''}> Show on the site view</label>
      <label title="How see-through the reconstruction is, here and on the site view: more transparent shows the excavated remains and the depth of recesses">Transparency <input type="range" id="bd-op" min="0" max="0.9" step="0.05" value="${(1 - (b.opacity ?? 0.6)).toFixed(2)}"> <span id="bd-opv">${Math.round((1 - (b.opacity ?? 0.6)) * 100)}%</span></label></div>`;
  const rgn = A.regions[ctx.activeRegion?.()], nCuts = rgn?.cuts?.length || 0;
  const tools = `<div class="row small bd-slice"><b>1</b><button id="bd-slice" class="small-btn${sliceOn ? ' primary' : ''}" title="Click two points across the footing, one on each side of a wall, where one wall ends and the next begins. The red line cuts the segment there. Make as many cuts as you need.">${sliceOn ? (sliceFirst ? 'Click the other side of the wall…' : 'Click one side of a wall…') : 'Slice the segment into walls'}</button><button id="bd-cutundo" class="small-btn"${nCuts ? '' : ' disabled'}>Undo cut</button><button id="bd-cutclear" class="small-btn"${nCuts ? '' : ' disabled'}>Clear cuts</button><span class="muted">${nCuts} cut${nCuts === 1 ? '' : 's'} in the chosen segment${nCuts ? '' : ' (optional: without cuts, rectangular plans are traced for you)'}</span></div>
    <div class="row"><b class="small">2</b><button id="bd-addwall" class="small-btn${sliceOn || traceOn ? '' : ' primary'}" title="Uses the segment chosen under 'Build from this'. Reads the plan: a [ ] shaped footing becomes three walls, a room four.">Add walls from the chosen segment</button>
    <button id="bd-addwall1" class="small-btn" title="Ignore the plan shape: one straight wall fitted to the whole segment">as 1 straight wall</button>
      <button id="bd-tracewall" class="small-btn${traceOn && traceKind === 'outline' ? ' primary' : ''}" title="For a wall that is roughly a straight rectangle (or an L, T or room plan): click ROUND the wall, at its corners along the top (at least 4; more points follow its shape), then double-click the last one to finish. For a jagged or curved wall use 'Wall along a line' instead. Backspace takes the last point back, Esc cancels.">${traceOn && traceKind === 'outline' ? `Click round the wall… ${tracePts.length} point${tracePts.length === 1 ? '' : 's'} · double-click to finish (Esc cancels)` : 'Wall from corners (click round it)'}</button>
      <button id="bd-tracepath" class="small-btn${traceOn && traceKind === 'path' ? ' primary' : ''}" title="For a curved or jagged wall: click ALONG the wall, one line of points down the MIDDLE of the wall top, as many as it needs (not round its corners). The points are fitted with as few walls as possible: points on a circle become ONE curved wall, points on a line ONE straight wall, and where the line bends the walls are cut at the bend (set how closely under 'fit within'). Each wall takes the height of its points. Double-click the last point to finish. Backspace takes the last point back, Esc cancels.">${traceOn && traceKind === 'path' ? `Click along the wall's middle… ${tracePts.length} point${tracePts.length === 1 ? '' : 's'} · double-click to finish (Esc cancels)` : 'Wall along a line (curved / irregular)'}</button>
      <label class="small" title="Wall along a line reads the thickness of the wall from the model itself: at places along your line it looks left and right for the two faces of the wall (where the surface drops away from the wall top) and takes the middle value. If the wall does not stand clear of the ground the number beside this is used instead."><input id="bd-pathauto" type="checkbox" ${pathAuto ? 'checked' : ''}> measure the thickness from the model</label>
      <label class="small" title="Thickness of the walls made by 'Wall along a line' when it is not measured (the box before this is unticked, or the wall's faces could not be found). Each wall can still be changed afterwards.">${pathAuto ? 'or, if it cannot be measured,' : 'thickness'} <input id="bd-pathw" type="number" step="0.05" min="0.05" value="${pathWidth}" style="width:4.5em"> m</label>
      <label class="small" title="How far the points may lie from a straight line or a circle and still count as ONE wall. Higher: fewer, longer, rounder walls. Lower: follows the points more closely.">fit within <input id="bd-pathtol" type="number" step="1" min="1" value="${Math.round(pathTol * 100)}" style="width:4em"> cm</label>
      <button id="bd-addroof" class="small-btn" title="A roof over the walls ticked below">Add roof over ticked walls</button><button id="bd-addfloor" class="small-btn" title="A floor inside the walls ticked below, its top at the lowest wall base">Add floor in ticked walls</button><button id="bd-addstair" class="small-btn" title="A staircase of stone slabs between TWO walls that run side by side (straight or curved). Choose the two walls first (Shift- or Ctrl-click them in the list or on the model), then press this: the stair follows the line half way between them, climbing towards the higher ground, from the ground at its foot up to the wall tops. Then set how steep it is, how far along the walls it goes, the street it climbs to, and the preserved slabs, in its panel.">Add staircase between 2 walls</button><button id="bd-undo" class="small-btn" title="Undo the last change to this reconstruction (Ctrl+Z)"${canUndoBuild(A) ? '' : ' disabled'}>Undo <kbd>Ctrl+Z</kbd></button><button id="bd-redo" class="small-btn" title="Put back what Undo took away (Ctrl+Y or Ctrl+Shift+Z)"${canRedoBuild(A) ? '' : ' disabled'}>Redo <kbd>Ctrl+Y</kbd></button><button id="bd-obj" class="small-btn">Export OBJ</button><button id="bd-views" class="small-btn" title="One PNG with the plan and the four elevations, scale bars and the attribution line">Export views</button><button id="bd-glb" class="small-btn" title="Binary glTF, Y-up as glTF requires; coordinates are the project's local site metres">Export GLB</button></div>
    <div class="row small"><select id="bd-ptype"><optgroup label="Decorative: place anywhere on the model">${Object.entries(R.PART_TYPES).filter(([, v]) => v.role === 'decor').map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}${(A.assets || []).filter(a => a.role !== 'arch').map(a => `<option value="asset:${esc(a.id)}">${esc(a.name)}</option>`).join('')}</optgroup><optgroup label="Architectural: attached to a wall or roof">${Object.entries(R.PART_TYPES).filter(([, v]) => v.role === 'arch').map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}${(A.assets || []).filter(a => a.role === 'arch').map(a => `<option value="asset:${esc(a.id)}">${esc(a.name)}</option>`).join('')}</optgroup></select>
      <button id="bd-addpart" class="small-btn" title="Decorative: where the camera is looking. Architectural: on the chosen wall or roof (select it, or tick a wall)">Add part</button><button id="bd-placepart" class="small-btn${placeOn && !placeOn.move ? ' primary' : ''}" title="Decorative parts only: click on the model to put it there, as many times as you like (Esc stops)">${placeOn && !placeOn.move ? 'Click the model… (Esc)' : 'Place on model'}</button>
      <button id="bd-impassets" class="small-btn" title="Import real models (OBJ with MTL and textures, or GLB) of pots, baskets, doors... into this project's library">Import assets…</button></div>
    ${(A.assets || []).length ? `<details class="bd-tex"><summary>Asset library (${A.assets.length})</summary><div class="small muted">Decorative assets (pots, hearths, baskets) go anywhere on the model. Architectural assets (doors, beams, roof pieces) are attached to a wall or a roof and follow it when it changes.</div>${A.assets.map(a => `<div class="row small"><span style="min-width:7.5em" title="${esc(a.file)}">${esc(a.name)}</span><select data-arole="${esc(a.id)}"><option value="decor"${a.role !== 'arch' ? ' selected' : ''}>decorative</option><option value="arch"${a.role === 'arch' ? ' selected' : ''}>architectural</option></select></div>`).join('')}</details>` : ''}
    <details class="bd-tex"${texOpen ? ' open' : ''}><summary>Textures</summary>
      <div class="small muted">Lay an imported image over a kind of surface (stone for walls, wood for timber, a roof...). The size is how many metres one repeat covers. Preserved and reconstructed parts keep a slight tint so they stay apart.</div>
      <div class="row"><button id="bd-imptex" class="small-btn" title="Import jpg / png images into this project's library">Import textures…</button><span class="small muted">${(A.textures || []).length} in the library</span></div>
      ${(A.textures || []).length ? R.TEX_KEYS.map(([k, label]) => { const t = (b.textures || {})[k]; return `<div class="row small"><span style="min-width:7.5em">${label}</span><select data-tx="${k}"><option value="">plain colour</option>${A.textures.map(x => `<option value="${esc(x.id)}"${t?.id === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>${t ? `<input data-txt="${k}" type="number" step="0.1" min="0.05" value="${t.tile ?? 1}" style="width:4.2em" title="metres per repeat"> m` : ''}</div>`; }).join('') : ''}
      ${(A.textures || []).length && (A.assets || []).length ? `<div class="small"><b>Imported assets</b> <span class="muted">(replaces the model's own texture; for models that came without one)</span></div>` + A.assets.map(a => `<div class="row small"><span style="min-width:7.5em" title="${esc(a.file)}">${esc(a.name)}</span><select data-ta="${esc(a.id)}"><option value="">the model's own</option>${A.textures.map(x => `<option value="${esc(x.id)}"${a.tex?.id === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>${a.tex ? `<input data-tat="${esc(a.id)}" type="number" step="0.05" min="0.02" value="${a.tex.tile ?? 0.3}" style="width:4.2em" title="metres per repeat (only for models without UV coordinates)"> m` : ''}</div>`).join('') : ''}
    </details>
    <div class="small muted">${walls.length} wall${walls.length === 1 ? '' : 's'}, ${roofs.length} roof${roofs.length === 1 ? '' : 's'} · wall volume ${vol.p.toFixed(2)} m³ preserved + ${vol.r.toFixed(2)} m³ reconstructed${Object.keys(vol.m).length ? ' (' + Object.entries(vol.m).map(([m, x]) => `${m} ${x.toFixed(2)} m³`).join(', ') + ')' : ''}${stairs.length ? ` · ${stairs.length} slab stair${stairs.length === 1 ? '' : 's'}: ${sv.k} of ${sv.n} slabs preserved, ${sv.v.toFixed(2)} m³` : ''}</div>`;
  let lay = '', ed = '';
  for (const e of b.elements) {
    const on = e.id === selEl, inSet = !on && chosenSet().has(e.id);
    lay += `<div class="bd-el${on ? ' on' : ''}${inSet ? ' on multi' : ''}" data-el="${esc(e.id)}"><div class="bd-head"><input type="checkbox" class="bd-vis" ${e.hidden ? '' : 'checked'} title="Show or hide this layer (hidden layers stay in the reconstruction and in exports)">${e.type === 'wall' ? `<input type="checkbox" class="bd-tick" ${ticked.has(e.id) ? 'checked' : ''} title="Include in a roof">` : ''}
      <b>${e.type === 'wall' ? 'Wall' : e.type === 'part' ? 'Part' : e.type === 'floor' ? 'Floor' : e.type === 'stair' ? 'Stair' : 'Roof'}${e.name ? ' · ' + esc(e.name) : ''}</b>
      <span class="small muted">${e.type === 'wall' ? R.heightText(e) : e.type === 'part' ? e.part : e.type === 'floor' ? 'floor' : e.type === 'stair' ? stairText(e, b) : `${e.kind}${e.kind !== 'flat' ? ' ' + e.pitch + '°' : ''}`}</span></div>`;
    if (on && e.type === 'wall') {
      const seg = A.regions.find(r => r.id === e.segId);
      ed += `<div class="small muted">From segment: ${seg ? esc((seg.phase || 'segment') + (seg.event ? ' · ' + seg.event : '')) : 'none'} · length ${e.length.toFixed(2)} m · width ${e.width.toFixed(2)} m · base z ${e.zBase.toFixed(2)} m${e.slope ? ` at the middle, rising ${(Math.atan(e.slope) * 180 / Math.PI).toFixed(1)}° along the wall (follows the slope of the ground)` : ''}</div>
        <div class="row"><input data-ek="name" value="${esc(e.name || '')}" placeholder="Name, e.g. north wall">
          <label class="small">Total height (m) <input data-en="height" type="number" step="0.05" min="0.05" value="${R.wallHeight(e).toFixed(2)}" style="width:5em"></label></div>
        <div class="small"><b id="bd-read">${esc(R.heightText(e))}</b></div>
        ${R.isPath(e) ? `<div class="small muted">One wall along a line of points: ${e.legs.length} pieces joined (${e.legs.filter(l => l.t === 'a').length} curved, ${e.legs.filter(l => l.t === 'l').length} straight), ${e.length.toFixed(2)} m long</div>
        <div class="row small"><label>Width <input data-en="width" type="number" step="0.01" min="0.05" value="${e.width.toFixed(2)}" style="width:5em"> m</label>
          <label title="How much the wall rises along its direction, in degrees; 0 makes it flat">Slope <input data-en="slopedeg" type="number" step="0.5" value="${(Math.atan(e.slope || 0) * 180 / Math.PI).toFixed(1)}" style="width:4.5em">°</label></div>
        <div class="row small">${e.pts ? '<button class="small-btn bd-continue" title="Click more points at the end of this wall: it stays one wall, its doors and layers are kept">Continue wall…</button>' : ''}<button class="small-btn bd-straight" title="Replace this wall by one straight wall from its start to its end">Make straight</button></div>`
        : R.isArc(e) ? `<div class="small muted">A curved wall (an arc of a circle)</div>
        <div class="row small"><label>Radius <input data-en="r" type="number" step="0.05" min="0.2" value="${e.r.toFixed(2)}" style="width:5em"> m</label>
          <label>Width <input data-en="width" type="number" step="0.01" min="0.05" value="${e.width.toFixed(2)}" style="width:5em"> m</label></div>
        <div class="row small"><label>Starts at <input data-en="a0deg" type="number" step="5" value="${(e.a0 * 180 / Math.PI).toFixed(0)}" style="width:5em">°</label>
          <label>Sweep <input data-en="sweepdeg" type="number" step="5" min="5" max="360" value="${((e.a1 - e.a0) * 180 / Math.PI).toFixed(0)}" style="width:5em">°</label>
          <span class="muted">arc length ${e.length.toFixed(2)} m</span></div>
        <div class="row small">${e.pts ? '<button class="small-btn bd-continue" title="Click more points at the end of this wall: it becomes one wall along all the points">Continue wall…</button>' : ''}<button class="small-btn bd-straight" title="Replace this curved wall by a straight one fitted to the same footing">Make straight</button></div>`
        : `<div class="row small"><label>Length <input data-en="length" type="number" step="0.05" min="0.1" value="${e.length.toFixed(2)}" style="width:5em"> m</label>
          <label>Width <input data-en="width" type="number" step="0.01" min="0.05" value="${e.width.toFixed(2)}" style="width:5em"> m</label>
          <label title="Direction of the wall in plan, degrees counter-clockwise from east; turns it about its middle (the orange balls turn it by hand)">Turn <input data-en="angdeg" type="number" step="1" value="${(((e.ang * 180 / Math.PI) % 360 + 360) % 360).toFixed(1)}" style="width:5em">°</label>
          <label title="How much the wall rises along its direction, in degrees. Walls made from a segment follow the slope of the ground; 0 makes the wall flat">Slope <input data-en="slopedeg" type="number" step="0.5" value="${(Math.atan(e.slope || 0) * 180 / Math.PI).toFixed(1)}" style="width:4.5em">°</label>
          ${e.pts ? '<button class="small-btn bd-continue" title="Click more points at the end of this wall: the wall keeps its doors and layers and becomes one wall along all the points">Continue wall…</button>' : ''}
          ${e.fromPiece ? '' : '<button class="small-btn bd-resnap" title="Take position, direction and width again from the segment (keeps the total height)">Re-snap to segment</button>'}</div>`}
        <b class="small">Materials by height</b> <span class="small muted">(none = one material; add layers from the base up, e.g. a stone socle with mudbrick above)</span>
        ${(e.layers || []).map((l, i, all) => `<div class="row small" data-l="${i}"><select data-lk="material">${Object.keys(R.MATERIALS).map(m => `<option${l.material === m ? ' selected' : ''}>${m}</option>`).join('')}</select>
          ${i < all.length - 1 ? `<label>up by <input data-lk="h" type="number" step="0.05" min="0.05" value="${(l.h ?? 0.5).toFixed(2)}" style="width:4.5em"> m</label>` : '<span class="muted">to the top</span>'}<button class="small-btn bd-ldel danger">×</button></div>`).join('')}
        <div class="row"><button class="small-btn bd-ladd">+ Layer</button><button class="small-btn bd-lpreset" title="A stone socle as high as what is preserved, mudbrick above it">Stone socle + mudbrick</button></div>
        <b class="small">Openings</b> <span class="small muted">(position = metres from the start of the wall; an opening that overlaps another is ignored)</span>
        ${(e.openings || []).map((o, i) => `<div class="row small" data-o="${i}"><select data-ok="type"><option${o.type === 'door' ? ' selected' : ''}>door</option><option${o.type === 'window' ? ' selected' : ''}>window</option><option${o.type === 'niche' ? ' selected' : ''}>niche</option></select>
          <label>at <input data-ok="u" type="number" step="0.05" value="${o.u.toFixed(2)}" style="width:4.5em"></label><label>wide <input data-ok="w" type="number" step="0.05" min="0.1" value="${o.w.toFixed(2)}" style="width:4.5em"></label>
          <label>high <input data-ok="h" type="number" step="0.05" min="0.1" value="${o.h.toFixed(2)}" style="width:4.5em"></label><label title="${o.type === 'door' ? 'Height of the threshold (the floor of the doorway) above the base of the wall' : 'Height of the bottom of the opening above the base of the wall'}">${o.type === 'door' ? 'threshold' : 'sill'} <input data-ok="sill" type="number" step="0.05" min="0" value="${(o.sill || 0).toFixed(2)}" style="width:4.5em"></label>
          ${o.type === 'niche' ? `<label>deep <input data-ok="depth" type="number" step="0.02" min="0.02" value="${(o.depth ?? 0.2).toFixed(2)}" style="width:4.5em"></label>` : ''}<button class="small-btn bd-odel danger" title="Delete this opening only; the wall stays (right-click the row or the opening on the model also works)">Delete</button>
          ${o.type === 'niche' ? '' : `<span class="row small" style="flex-basis:100%;margin:0">${o.type === 'door' ? `<label><input data-ok="leaf" type="checkbox"${o.leaf ? ' checked' : ''}> door leaf</label>${o.leaf && (A.textures || []).length ? `<select data-oex><option value="">as Door leaf (Textures)</option>${texOptions(A, o.tex?.id)}</select>` : ''}` : ''}<label><input data-ok="lintel" type="checkbox"${o.lintel ? ' checked' : ''}> lintel</label>${o.lintel ? `<select data-ok="lm"><option${(o.lm || 'timber') === 'timber' ? ' selected' : ''}>timber</option><option${o.lm === 'stone' ? ' selected' : ''}>stone</option></select><label>thick <input data-ok="lt" type="number" step="0.02" min="0.03" value="${(o.lt ?? 0.15).toFixed(2)}" style="width:4.2em"></label>` : ''}</span>`}${o.type !== 'niche' && o.lintel && (o.sill || 0) + o.h > (e.zTop - e.zBase) - (o.lt ?? 0.15) + 1e-6 ? `<div class="small muted" style="flex-basis:100%">The opening is as high as the wall (${(e.zTop - e.zBase).toFixed(2)} m), so the lintel sits at the top of the wall and takes ${(o.lt ?? 0.15).toFixed(2)} m from the opening. Raise the wall or lower the opening to keep the full height.</div>` : ''}</div>`).join('')}
        <div class="row"><button class="small-btn bd-oadd" data-ot="door">+ Door</button><button class="small-btn bd-oadd" data-ot="window">+ Window</button><button class="small-btn bd-oadd" data-ot="niche">+ Niche</button></div>
        ${texRow(A, e, 'wall')}
        <textarea data-ek="evidence" rows="2" placeholder="Evidence for the reconstructed part of this wall">${esc(e.evidence || '')}</textarea>
        <div class="row"><button class="small-btn bd-edel danger">Delete wall</button></div>`;
    } else if (on && e.type === 'part') {
      const P = e.params || {}, nf = (k, label, step = 0.05, min = 0.02) => `<label>${label} <input data-ep="${k}" type="number" step="${step}" min="${min}" value="${(P[k] ?? 0).toFixed(2)}" style="width:4.5em"></label>`;
      ed += `<div class="row small"><input data-ek="name" value="${esc(e.name || '')}" placeholder="Name"></div>
        <div class="row small"${e.host ? ' hidden' : ''}><label>x <input data-en="x" type="number" step="0.05" value="${e.x.toFixed(2)}" style="width:6em"></label><label>y <input data-en="y" type="number" step="0.05" value="${e.y.toFixed(2)}" style="width:6em"></label>
          <label>floor z <input data-en="z" type="number" step="0.05" value="${e.z.toFixed(2)}" style="width:5em"></label><label>turn° <input data-en="rot" type="number" step="5" value="${e.rot || 0}" style="width:4em"></label><label>scale <input data-en="scale" type="number" step="0.05" min="0.1" value="${e.scale || 1}" style="width:4em"></label></div>
        ${e.host ? (() => { const hs = b.elements.filter(x => x.type === 'wall' || x.type === 'roof'); return `<div class="row small"><label>attached to <select data-ek="host">${hs.map(h => `<option value="${esc(h.id)}"${h.id === e.host ? ' selected' : ''}>${h.type === 'wall' ? 'Wall' : 'Roof'}${h.name ? ' · ' + esc(h.name) : ''}</option>`).join('')}</select></label></div>
          <div class="row small"><label>along (m) <input data-en="u" type="number" step="0.05" value="${(e.u || 0).toFixed(2)}" style="width:5em"></label><label>across (m) <input data-en="off" type="number" step="0.05" value="${(e.off || 0).toFixed(2)}" style="width:5em"></label><label>height above base (m) <input data-en="sill" type="number" step="0.05" value="${(e.sill || 0).toFixed(2)}" style="width:5em"></label><label>turn° <input data-en="turn" type="number" step="5" value="${e.turn || 0}" style="width:4em"></label><label>scale <input data-en="scale" type="number" step="0.05" min="0.1" value="${e.scale || 1}" style="width:4em"></label></div>
          <div class="row small"><button class="small-btn bd-detach" title="Make it a free decorative part that stays where it is now">Detach (free)</button></div>`; })() : `<div class="small muted">Drag the red / green / blue balls to move it along x / y / z, or click the model.</div>
        <div class="row small"><button class="small-btn bd-moveto${placeOn?.move === e.id ? ' primary' : ''}" title="Click a point on the model to put this part there">${placeOn?.move === e.id ? 'Click the model… (Esc)' : 'Move to a clicked point'}</button></div>`}
        ${e.part === 'asset' ? '' : texRow(A, e, 'part')}
        <div class="row small">${e.part === 'pot' ? `<select data-epk="profile">${Object.keys(R.POT_PROFILES).map(k => `<option${P.profile === k ? ' selected' : ''}>${k}</option>`).join('')}</select>${nf('height', 'height')}${nf('d', 'diameter')}`
          : e.part === 'hearth' ? `<select data-epk="shape"><option${P.shape === 'round' ? ' selected' : ''}>round</option><option${P.shape === 'rect' ? ' selected' : ''}>rect</option></select>${nf('d', P.shape === 'rect' ? 'length' : 'diameter')}${P.shape === 'rect' ? nf('w', 'width') : ''}${nf('h', 'height', 0.01)}`
          : e.part === 'asset' ? `${nf('h', 'height (m)', 0.01, 0.01)}<span class="muted">${esc((A.assets || []).find(a => a.id === e.asset)?.name || 'asset')}</span>`
          : `${nf('d', 'diameter', 0.01)}${nf('h', 'height')}`}</div>
        <textarea data-ek="evidence" rows="2" placeholder="Evidence for this part (${T.find}, parallel, source)">${esc(e.evidence || '')}</textarea><div class="row"><button class="small-btn bd-edel danger">Delete part</button></div>`;
    } else if (on && e.type === 'stair') {
      const v = R.stairVolumes(e, b), S = R.stairReach(e, b), deg = Math.atan2(e.rise, e.tread) * 180 / Math.PI, wl = b.elements.filter(x => x.type === 'wall'),
        wopt = (id) => wl.map(w => `<option value="${esc(w.id)}"${w.id === id ? ' selected' : ''}>${esc(w.name || 'Wall')} · ${w.length.toFixed(1)} m</option>`).join(''),
        nf = (k, label, val, tip, step = 0.01, min = 0.02, unit = 'm', ph = '') => `<label title="${tip}">${label} <input data-en="${k}" type="number" step="${step}" min="${min}" value="${val}"${ph ? ` placeholder="${ph}"` : ''} style="width:5em"> ${unit}</label>`, has = Number.isFinite(e.from) || Number.isFinite(e.to);
      ed += `<div class="small muted">${v.slabs ? `${v.slabs} slabs: ${v.kept} preserved + ${v.slabs - v.kept} restored · ${(v.preserved + v.reconstructed).toFixed(2)} m³ of stone (${v.preserved.toFixed(2)} m³ preserved) · the walls face each other for ${S.toFixed(1)} m` : S ? `No slabs fit (the walls face each other for ${S.toFixed(1)} m: check the extent and levels)` : 'The two walls do not run side by side: no stair can follow them'}</div>
        <div class="row small"><input data-ek="name" value="${esc(e.name || '')}" placeholder="Name, e.g. Stair to the street"></div>
        <div class="row small"><label>between <select data-ek="hostA">${wopt(e.hostA)}</select></label><label>and <select data-ek="hostB">${wopt(e.hostB)}</select></label></div>
        <b class="small">How steep</b>
        <div class="row small">${nf('tread', 'Tread', e.tread.toFixed(3), 'Depth of one slab along the climb (the step spacing)', 0.01, 0.1)}${nf('rise', 'Rise', e.rise.toFixed(3), 'Height of one step', 0.01, 0.04)}${nf('stairdeg', 'Angle', deg.toFixed(1), 'Steepness of the stair: the angle of the line through the slab edges', 0.5, 5, '°')}</div>
        <b class="small">How far it goes</b> <span class="small muted">(metres along the walls, from the foot)</span>
        <div class="row small">${nf('from', 'from', Number.isFinite(e.from) ? e.from.toFixed(2) : '', 'Where the stair starts, measured from its foot along the walls. Empty: at the foot (or the lowest preserved slab).', 0.1, 0, 'm', 'foot')}${nf('to', 'to', Number.isFinite(e.to) ? e.to.toFixed(2) : '', `Where the stair stops, measured from its foot along the walls (the walls face each other for ${S.toFixed(1)} m). Empty: the whole way, or up to the level it climbs to.`, 0.1, 0, 'm', 'the whole way')}${has ? '<button class="small-btn bd-sextent" title="The whole way again">×</button>' : ''}</div>
        <b class="small">Levels</b>
        <div class="row small">${nf('zFoot', 'Foot z', Number.isFinite(e.zFoot) ? e.zFoot.toFixed(2) : '', 'Ground at the foot: the first slab is one rise above it (used when no slab is preserved; preserved slabs fix the levels themselves)', 0.05, -1000)}${nf('zTop', 'Climbs to z', Number.isFinite(e.zTop) ? e.zTop.toFixed(2) : '', 'The street or landing the stair climbs to: the highest slab is one rise below it, and no slab is put higher. Changing it refits the rise.', 0.05, -1000)}</div>
        <div class="row small">${nf('thick', 'Slab thickness', (e.thick ?? 0.12).toFixed(2), 'Thickness of each slab', 0.01, 0.02)}${nf('embed', 'built into walls', (e.embed || 0).toFixed(2), 'How far each slab runs into the wall at either end (0 = ends at the wall face)', 0.02, 0)}</div>
        <b class="small">Landing and fill</b>
        <div class="row small"><label title="A landing is one step made long: give the number of the step, counted from the foot (2 = the second step), and how long it is. The steps above start after it. Empty: no landing.">Landing at step <input class="bd-slandn" type="number" step="1" min="1" value="${e.landings?.[0]?.step || ''}" placeholder="none" style="width:4.5em"></label><label title="Length of the landing along the stair">long <input class="bd-slandl" type="number" step="0.1" min="0.3" value="${e.landings?.[0]?.length || 1}" style="width:4.5em"> m</label>
          <label title="Fill the space under every slab down to the ground at the foot: a solid, built-up stair. Unticked: slabs spanning between the two walls, open underneath. The fill is counted in the stone volume."><input class="bd-sfill" type="checkbox" ${e.fill ? 'checked' : ''}> fill under the slabs</label>${v.fill ? `<span class="muted">fill ${v.fill.toFixed(2)} m³</span>` : ''}</div>
        <div class="row small"><button class="small-btn bd-sflip" title="Climb the other way (towards the other end of the walls)">Flip direction</button><button class="small-btn bd-srefit" title="Work the steps out again: from the preserved slabs and the street level, or (none preserved) to fill the walls from the ground up to their tops">Refit the steps</button></div>
        <div class="row small"><button class="small-btn bd-sstreet${traceOn && stairCtx?.street === e.id ? ' primary' : ''}" title="Click a point on the street (or landing) the stair climbs to: its level becomes 'Climbs to', and the stair climbs towards it">${traceOn && stairCtx?.street === e.id ? 'Click the street… (Esc cancels)' : 'Pick the street level…'}</button><button class="small-btn bd-smore${traceOn && stairCtx?.edit === e.id ? ' primary' : ''}" title="Click each preserved slab on the model, then double-click the last one: the steps are laid out from them">${traceOn && stairCtx?.edit === e.id ? `Click the slabs… ${tracePts.length} · double-click to finish (Esc)` : 'Mark preserved slabs…'}</button></div>
        <b class="small">Preserved slabs</b> <span class="small muted">(top of the slab; a restored slab is never put where a real one is)</span>
        ${(e.pres || []).length ? (e.pres || []).map((q, i) => `<div class="row small"><span>slab ${i + 1}</span><label>top z <input data-spz="${i}" type="number" step="0.01" value="${q[2].toFixed(2)}" style="width:5em"></label><button class="small-btn danger" data-spdel="${i}" title="Not a preserved slab after all: remove it from the stair">×</button></div>`).join('') : '<div class="small muted">none marked: the whole stair is a reconstruction</div>'}
        ${texRow(A, e, 'stair')}
        <textarea data-ek="evidence" rows="2" placeholder="Evidence for the restored slabs (parallels, the number of steps from the levels...)">${esc(e.evidence || '')}</textarea><div class="row"><button class="small-btn bd-edel danger">Delete stair</button></div>`;
    } else if (on && e.type === 'floor') {
      ed += `<div class="row small"><input data-ek="name" value="${esc(e.name || '')}" placeholder="Name, e.g. Room 1 floor"></div>
        <div class="row small"><label>Top of floor z <input data-en="z" type="number" step="0.05" value="${e.z.toFixed(2)}" style="width:5.5em"></label><label>Thickness <input data-en="thickness" type="number" step="0.01" min="0.02" value="${e.thickness}" style="width:4.5em"></label></div>
        ${texRow(A, e, 'floor')}
        <textarea data-ek="evidence" rows="2" placeholder="Evidence for this floor">${esc(e.evidence || '')}</textarea><div class="row"><button class="small-btn bd-edel danger">Delete floor</button></div>`;
    } else if (on) {
      ed += `<div class="row small"><select data-ek="kind"><option value="flat"${e.kind === 'flat' ? ' selected' : ''}>flat</option><option value="pitched"${e.kind === 'pitched' ? ' selected' : ''}>pitched (gable)</option><option value="reed"${e.kind === 'reed' ? ' selected' : ''}>reed thatch (gable)</option></select>
        <label>Underside z <input data-en="z" type="number" step="0.05" value="${e.z.toFixed(2)}" style="width:5.5em"></label><label>Thickness <input data-en="thickness" type="number" step="0.01" min="0.02" value="${e.thickness}" style="width:4.5em"></label>
        <label>Overhang <input data-en="overhang" type="number" step="0.05" min="0" value="${e.overhang}" style="width:4.5em"></label>${e.kind !== 'flat' ? `<label>Pitch <input data-en="pitch" type="number" step="1" min="5" max="60" value="${e.pitch}" style="width:4em">°</label>` : ''}</div>
        ${texRow(A, e, 'roof')}
        <textarea data-ek="evidence" rows="2" placeholder="Evidence for this roof">${esc(e.evidence || '')}</textarea><div class="row"><button class="small-btn bd-edel danger">Delete roof</button></div>`;
    }
    lay += '</div>';
  }
  if (el) {
    const kind = el.type === 'wall' ? 'Wall' : el.type === 'part' ? 'Part' : el.type === 'floor' ? 'Floor' : el.type === 'stair' ? 'Stair' : 'Roof';
    ed = `<div class="bd-el on" data-eled="${esc(el.id)}"><div class="bd-edhead"><b>${kind}${el.name ? ' · ' + esc(el.name) : ''}</b> <span class="small muted">${el.type === 'wall' ? R.heightText(el) : el.type === 'part' ? el.part : el.type === 'floor' ? 'floor' : el.type === 'stair' ? stairText(el, b) : `${el.kind}${el.kind !== 'flat' ? ' ' + el.pitch + '°' : ''}`}</span></div>${ed}</div>`;
  } else ed = `<div class="muted small">${b.elements.length ? 'Select a layer on the left (or click it on the model) to edit it here.' : 'Nothing yet: add walls from a segment, then roofs, floors and parts, with the tools above.'}</div>`;
  if (chosenSet().size > 1) ed = `<div class="small"><b>${chosenSet().size} layers chosen</b> <span class="muted">(Shift-click a range in the list, Ctrl-click adds or removes one). Press <kbd>Delete</kbd>, use the red button above the list, or right-click one of them to delete them all; Ctrl+Z brings them back.</span></div>` + ed;
  const nChosen = chosenSet().size, nTicked = [...ticked].filter(id => b.elements.some(e => e.id === id)).length;
  const bar = b.elements.length > 1 ? `<div class="row small bd-selbar"><button class="small-btn" id="bd-selall" title="Choose every layer (then Delete, or right-click, removes them all)">Select all</button>${nChosen > 1 ? `<button class="small-btn" id="bd-selnone">Clear</button><button class="small-btn danger" id="bd-delchosen" title="Delete the chosen layers (Ctrl+Z brings them back)">Delete the ${nChosen} chosen</button>` : ''}${nTicked > 0 && nChosen < 2 ? `<button class="small-btn danger" id="bd-delticked" title="Delete the walls with a tick in the list (Ctrl+Z brings them back)">Delete the ${nTicked} ticked</button>` : ''}<span class="muted">Shift-click a range, Ctrl-click adds one; <kbd>Delete</kbd> removes the chosen</span></div>` : '';
  return { intro, pick, layers: bar + (lay || '<div class="muted small">No layers yet.</div>'), info, tools: `<div class="bd-tools">${tools}</div>`, editor: ed };
}

/** Wire the section. ctx: { A, view, D, trench, activeRegion, rerender, redraw } */
export function bindBuild(roots, ctx) {
  roots = [].concat(roots);
  const root = { querySelector: (q) => roots.map(r => r.querySelector(q)).find(Boolean) || null, querySelectorAll: (q) => roots.flatMap(r => [...r.querySelectorAll(q)]) };
  const { A, view, D } = ctx, sel = root.querySelector('#bd-sel'); if (!sel) return;
  const cur = () => buildsOf(A).find(b => b.id === selBuild);
  const curEl = () => cur()?.elements.find(e => e.id === selEl);
  dirty = () => D.markDirty();
  pickHook = (id, mod) => { if (mod?.shift || mod?.ctrl) chooseMany(cur(), id, 'toggle'); else { selEl = id; selExtra = new Set(); } ctx.rerender(); ctx.redraw(); };
  const changed = () => { commit(cur()); D.markDirty(); ctx.redraw(); };
  sel.onchange = () => { selBuild = sel.value; selEl = null; ctx.rerender(); };
  root.querySelector('#bd-new').onclick = () => {
    const b = { id: `bd${Date.now().toString(36)}`, trench: ctx.trench, name: `Reconstruction ${buildsOf(A).filter(x => x.trench === ctx.trench).length + 1}`, phase: '', evidence: '', site: false, opacity: 0.6, elements: [] };
    buildsOf(A).push(b); selBuild = b.id; selEl = null; D.logChange('Architecture', `reconstruction recipe started for trench ${ctx.trench}`); changed(); ctx.rerender();
  };
  const b = cur(); if (!b) return;
  root.querySelector('#bd-del').onclick = () => { if (!window.confirm('Delete this reconstruction recipe? The models and segments are not changed.')) return; A.builds.splice(A.builds.indexOf(b), 1); selBuild = null; selEl = null; changed(); ctx.rerender(); };
  root.querySelectorAll('[data-bk]').forEach(i => { i.oninput = () => { b[i.dataset.bk] = i.value; D.markDirty(); }; i.onchange = () => { ctx.rerender(); ctx.redraw(); }; });
  root.querySelector('#bd-site').onchange = (e) => { b.site = e.target.checked; changed(); D.renderTree?.(); };
  const opIn = root.querySelector('#bd-op');
  opIn.oninput = (e) => { b.opacity = +(1 - +e.target.value).toFixed(2); root.querySelector('#bd-opv').textContent = `${Math.round((1 - b.opacity) * 100)}%`; D.markDirty(); ctx.redraw(); };
  opIn.onchange = () => changed();
  const addWalls = (trace) => {
    if (traceOn) endTrace(); if (sliceOn) { endSlice(); }          // making walls from the segment ends any tool that was on
    const i = ctx.activeRegion();
    if (i < 0) { D.toast('Choose a segment first (Build from this, under Segments)', 'bad'); return; }
    const r = trace ? wallsFromRegion(view, A, i) : (() => { const w = wallFromRegion(view, A, i); return w && { walls: [w], traced: false }; })();
    if (!r) { D.toast('That segment has no painted part of the End of Season model yet', 'bad'); return; }
    b.elements.push(...r.walls); r.walls.forEach(w => ticked.add(w.id)); selEl = r.walls[0].id; changed(); ctx.rerender();
    D.toast(r.walls.length > 1 ? `Made ${r.walls.length} walls${r.walls.some(R.isArc) ? ' (' + r.walls.filter(R.isArc).length + ' curved)' : ''} from the plan (all ticked, ready for a roof or floor)` : (trace ? 'The plan is one straight run (or not made of straight walls): added one wall' : 'Added one straight wall'));
  };
  sliceView = view; sliceRe = ctx.rerender; view.setSliceMode(sliceOn);
  const reg = () => A.regions[ctx.activeRegion()];
  view.onSlicePoint = (p) => {
    const r = reg(); if (!r) { D.toast('Choose a segment first (Build from this, under Segments)', 'bad'); return; }
    if (!sliceFirst) sliceFirst = [p.x, p.y, p.z];
    else { (r.cuts ||= []).push([...sliceFirst, p.x, p.y, p.z]); sliceFirst = null; D.markDirty(); }
    view.setCuts(r.cuts || [], sliceFirst); ctx.rerender();
  };
  root.querySelector('#bd-slice').onclick = () => { if (!reg()) { D.toast('Choose a segment first (Build from this, under Segments)', 'bad'); return; } if (!sliceOn) { endPlace(); endTrace(); } sliceOn = !sliceOn; sliceFirst = null; view.setSliceMode(sliceOn); view.setCuts(reg()?.cuts || [], null); ctx.rerender(); };
  root.querySelector('#bd-cutundo').onclick = () => { const r = reg(); if (r?.cuts?.length) { r.cuts.pop(); D.markDirty(); view.setCuts(r.cuts, null); ctx.rerender(); } };
  root.querySelector('#bd-cutclear').onclick = () => { const r = reg(); if (r?.cuts?.length) { r.cuts = []; D.markDirty(); view.setCuts([], null); ctx.rerender(); } };
  root.querySelector('#bd-addwall').onclick = () => addWalls(true);
  root.querySelector('#bd-addwall1').onclick = () => addWalls(false);
  const wallFromTrace = () => {
    const pts = tracePts, poly = pts.map(p => [p[0], p[1]]), zs = pts.map(p => p[2]).sort((a, b) => a - b), top = zs[Math.floor(zs.length / 2)];
    const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), st = Math.max(0.02, Math.max(x1 - x0, y1 - y0) / 160);
    const inPoly = (x, y) => { let c = false; for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) { const [xi, yi] = poly[a], [xj, yj] = poly[b]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
    const dense = []; for (let x = x0; x <= x1; x += st) for (let y = y0; y <= y1; y += st) if (inPoly(x, y)) dense.push([x, y, top]);
    let fps = dense.length >= 20 ? R.footprintsFromPlan(dense) : null;                 // L, T and room plans give several walls
    if (!fps || fps.length < 2) { const r = R.orientedRect(poly); if (!r || !(r.long > 0.1)) return null; fps = [{ cx: r.cx, cy: r.cy, ang: r.ang, length: r.long, width: Math.max(r.short, 0.05) }]; }
    // Heights, wall by wall. The top comes from the picked points that lie on that wall, and a clear slope along the wall is taken out of them (a wall on falling ground
    // then slopes with it instead of being a flat box). The base is the ground read along the wall's own line every 1.5 m, with the same slope taken out, so the foot
    // follows the ground rather than being one low level for the whole outline (a long wall on a slope used to reach far below the model at its high end).
    const g = view.groundNear(poly), flatBase = g == null ? top - 0.3 : Math.min(g, top - 0.1);
    return fps.map((fp, k) => {
      const c = Math.cos(fp.ang), s = Math.sin(fp.ang), L = fp.length, m = 0.3;
      const mine = pts.map(p => [(p[0] - fp.cx) * c + (p[1] - fp.cy) * s, -(p[0] - fp.cx) * s + (p[1] - fp.cy) * c, p[2]]).filter(q => Math.abs(q[0]) <= L / 2 + m && Math.abs(q[1]) <= fp.width / 2 + m);
      const tr = mine.length >= 4 ? R.trendOf(mine.map(q => q[0]), mine.map(q => q[2])) : { slope: 0, mid: top };
      const wTop = tr.slope ? tr.mid : (mine.length >= 2 ? mine.map(q => q[2]).sort((a, b) => a - b)[Math.floor(mine.length / 2)] : top);
      const n = Math.max(2, Math.min(40, Math.ceil(L / 1.5) + 1)), gs = [];
      for (let i = 0; i < n; i++) { const u = -L / 2 + L * i / (n - 1), gz = view.groundNear([[fp.cx + u * c, fp.cy + u * s]], Math.max(0.35, fp.width / 2 + 0.15)); if (gz != null) gs.push(gz - tr.slope * u); }
      gs.sort((a, b) => a - b);
      const base = gs.length ? Math.min(gs[Math.floor(0.1 * (gs.length - 1))], wTop - 0.1) : Math.min(flatBase, wTop - 0.1);
      fp.zBase = base; fp.zPres = wTop; if (tr.slope) fp.slope = tr.slope;
      return R.newWall(fp, { name: fps.length > 1 ? `Wall ${k + 1} (traced)` : 'Wall (traced)', total: Math.max(wTop - base, 0.1) + 1 });
    });
  };
  /** A wall that follows every picked point: one straight length of wall between each pair of points (the points are the middle of the wall top),
   *  each as long as its pair plus half a thickness at the points it shares with a neighbour so the corners close, each with the height of
   *  its two points (an irregular wall top gives different heights); the base is the ground beside it. A curve is made by clicking points close together. */
  /** The thickness for a new wall along the clicked line: measured on the model when asked for and possible (pathMeasured says how it went). */
  const pathThickness = () => {
    pathMeasured = null;
    if (!pathAuto) return pathWidth;
    try { const m = measureThickness(tracePts, view.pointsAlong(tracePts, 1.5)); pathMeasured = m || { failed: true }; return m ? m.width : pathWidth; }
    catch { pathMeasured = { failed: true }; return pathWidth; }
  };
  const wallsFromPath = (W = pathWidth) => { const w = R.wallAlongPath(tracePts, W, (a, b, Wd) => view.groundNear([[a[0], a[1]], [b[0], b[1]]], Math.max(0.3, Wd)), pathTol); return w ? [w] : null; };
  view.onTracePoint = (p) => {
    if (!traceOn) return; tracePts.push([p.x, p.y, p.z]); view.setTrace(tracePts, traceKind === 'outline');
    if (traceKind === 'stair') {
      if (stairCtx?.street) { finishStair(); return; }                       // the street is one click
      const n = tracePts.length, st = document.getElementById('av-status'); if (st) st.textContent = `Preserved slabs: ${n} clicked · double-click the last one to finish`;
      const bt = root.querySelector('.bd-smore'); if (bt) bt.textContent = `Click the slabs… ${n} · double-click to finish (Esc)`;
      return;
    }
    const path = traceKind === 'path', need = path ? 2 : 4;
    const st = document.getElementById('av-status'); if (st) st.textContent = `${path ? 'Wall line' : 'Wall outline'}: ${tracePts.length} point${tracePts.length === 1 ? '' : 's'}${tracePts.length < need ? ` (at least ${need})` : ' · double-click to finish'}${path ? ' · click along the MIDDLE of the wall top' : ' · click round the corners of the wall'}`;
    const bt = root.querySelector(path ? '#bd-tracepath' : '#bd-tracewall'); if (bt) bt.textContent = `${path ? 'Click along the wall\'s middle…' : 'Click round the wall…'} ${tracePts.length} point${tracePts.length === 1 ? '' : 's'} · double-click to finish (Esc cancels)`;
  };
  const finishStair = () => {
    const sc = stairCtx, pts = tracePts.slice(), e0 = b.elements.find(x => x.id === (sc?.edit || sc?.street));
    if (!e0 || !pts.length) { if (e0) D.toast('Click at least one point, then double-click', 'bad'); return; }
    endTrace(); view.setTrace([]); selEl = e0.id;
    if (sc.street) {                                                        // one click on the street: its level is where the stair climbs to, and it climbs towards it
      e0.zTop = pts[0][2]; R.stairTowards(e0, b, pts[0][0], pts[0][1]); R.refitStair(e0, b, true); changed(); ctx.rerender();
      const v = R.stairVolumes(e0, b); D.toast(`The stair climbs to z ${e0.zTop.toFixed(2)}: ${v.slabs} slabs, rise ${(e0.rise * 100).toFixed(0)} cm`); return;
    }
    e0.pres.push(...pts); R.refitStair(e0, b); changed(); ctx.rerender();      // more preserved slabs: the steps are laid out from them
    const v = R.stairVolumes(e0, b); D.toast(`${pts.length} preserved slab${pts.length === 1 ? '' : 's'} marked: ${v.slabs} slabs in all (${v.kept} preserved), rise ${(e0.rise * 100).toFixed(0)} cm, tread ${(e0.tread * 100).toFixed(0)} cm`);
  };
  view.onTraceClose = () => {
    if (!traceOn) return;
    const n = tracePts.length; if (n > 1 && Math.hypot(tracePts[n - 1][0] - tracePts[n - 2][0], tracePts[n - 1][1] - tracePts[n - 2][1]) < 0.05) tracePts.pop();   // the second click of the double-click
    if (traceKind === 'stair') { finishStair(); return; }
    const path = traceKind === 'path';
    if (tracePts.length < (path ? 2 : 4)) { view.setTrace(tracePts, !path); D.toast(path ? 'Click at least 2 points along the wall, then double-click' : 'Click at least 4 corners along the wall top, then double-click', 'bad'); return; }
    const cid = continueId, old = cid ? b.elements.find(x => x.id === cid) : null;
    const ws = path ? wallsFromPath(old?.width ?? pathThickness()) : wallFromTrace(); endTrace(); view.setTrace([]);
    if (!ws) { D.toast('Could not make a wall from those points', 'bad'); ctx.rerender(); return; }
    if (old) {                                                              // Continue wall: the same wall (name, openings, layers, texture, height) along all the points
      const nw = ws[0], keepK = ['id', 'name', 'segId', 'openings', 'layers', 'tex', 'evidence', 'hidden'], kept = {}, total = R.wallHeight(old);
      for (const k of keepK) if (k in old) kept[k] = old[k];
      for (const k of Object.keys(old)) delete old[k];
      Object.assign(old, nw, kept); R.setTotalHeight(old, total); selEl = old.id; changed(); ctx.rerender();
      D.toast(`Wall continued: now ${old.length.toFixed(2)} m long${R.isPath(old) ? `, ${old.legs.length} pieces` : ''}`); return;
    }
    b.elements.push(...ws); ws.forEach(w => ticked.add(w.id)); selEl = ws[0].id; changed(); ctx.rerender();
    if (path) { const w0 = ws[0], pm = pathMeasured, how = !pathAuto ? '' : pm && !pm.failed ? ` Thickness measured from the model: ${pm.width.toFixed(2)} m (${pm.stations} of ${pm.of} places agreed, ${pm.lo.toFixed(2)}–${pm.hi.toFixed(2)} m).` : ` The wall's faces could not be found on the model, so the thickness is the ${pathWidth} m you gave: change it in the wall's panel.`;
      D.toast((R.isPath(w0) ? `Made ONE wall through the points (${w0.legs.length} pieces joined).` : R.isArc(w0) ? 'Made ONE curved wall through the points.' : 'Made one straight wall along the points.') + how, pm?.failed ? 'warn' : undefined); return; }
    D.toast(ws.length > 1 ? `Made ${ws.length} walls from the outline` : 'Made a wall from the outline: its base is the ground beside it; set the height with the red ball');
  };
  view.setTraceMode(traceOn); if (traceOn) view.setTrace(tracePts, traceKind === 'outline');
  root.querySelector('#bd-tracewall').onclick = () => {
    if (traceOn) { endTrace(); ctx.rerender(); return; }
    endPlace(); sliceOn = false; view.setSliceMode(false); sliceFirst = null; traceOn = true; traceKind = 'outline'; tracePts = []; view.setTraceMode(true); ctx.rerender();
  };
  root.querySelector('#bd-tracepath').onclick = () => {
    if (traceOn && traceKind === 'path') { endTrace(); ctx.rerender(); return; }
    endPlace(); sliceOn = false; view.setSliceMode(false); sliceFirst = null; traceOn = true; traceKind = 'path'; tracePts = []; view.setTraceMode(true); ctx.rerender();
  };
  root.querySelector('#bd-pathauto').onchange = (e) => { pathAuto = e.target.checked; ctx.rerender(); };
  root.querySelector('#bd-pathw').onchange = (e) => { pathWidth = Math.max(0.05, +e.target.value || 0.5); e.target.value = pathWidth; };
  root.querySelector('#bd-pathtol').onchange = (e) => { pathTol = Math.max(0.01, (+e.target.value || 15) / 100); e.target.value = Math.round(pathTol * 100); };
  root.querySelector('#bd-addroof').onclick = () => {
    const ws = b.elements.filter(e => e.type === 'wall' && ticked.has(e.id)); if (ws.length < 2) { D.toast('Tick at least two walls to put a roof over', 'bad'); return; }
    const r = R.newRoof(R.outlineOfWalls(ws), Math.max(...ws.map(R.wallTopMax))); b.elements.push(r); selEl = r.id; changed(); ctx.rerender();
  };
  root.querySelector('#bd-addfloor').onclick = () => {
    const ws = b.elements.filter(e => e.type === 'wall' && ticked.has(e.id)); if (ws.length < 2) { D.toast('Tick at least two walls to put a floor in', 'bad'); return; }
    const f = R.newFloor(R.outlineOfWalls(ws), Math.min(...ws.map(R.wallBaseMin))); b.elements.push(f); selEl = f.id; changed(); ctx.rerender();
  };
  root.querySelector('#bd-addstair').onclick = () => {
    let ws = [...chosenSet()].map(id => b.elements.find(x => x.id === id)).filter(x => x?.type === 'wall'); if (ws.length !== 2) ws = b.elements.filter(x => x.type === 'wall' && ticked.has(x.id));
    if (ws.length !== 2) { D.toast('Choose exactly two walls first (Shift- or Ctrl-click them in the list or on the model), then Add staircase', 'bad'); return; }
    const r = R.stairBetween(ws[0], ws[1]); if (r.error) { D.toast(r.error, 'bad'); return; }
    endTrace(); b.elements.push(r.stair); selEl = r.stair.id; changed(); ctx.rerender();
    const v = R.stairVolumes(r.stair, b); D.toast(`Staircase: ${v.slabs} slabs, rise ${(r.stair.rise * 100).toFixed(0)} cm, tread ${(r.stair.tread * 100).toFixed(0)} cm, climbing from the ground up to the wall tops. Set how steep and how far in its panel; Flip direction if it climbs the wrong way`);
  };
  root.querySelector('#bd-undo').onclick = () => undoBuild(ctx);
  root.querySelector('#bd-redo').onclick = () => redoBuild(ctx);
  root.querySelectorAll('#bd-selall').forEach(x => { x.onclick = () => { const ids = b.elements.map(e => e.id); if (!ids.length) return; selEl = ids[0]; selExtra = new Set(ids.slice(1)); selExtraFor = selEl; ctx.rerender(); ctx.redraw(); }; });
  root.querySelectorAll('#bd-selnone').forEach(x => { x.onclick = () => { selEl = null; selExtra = new Set(); selExtraFor = null; ctx.rerender(); ctx.redraw(); }; });
  root.querySelectorAll('#bd-delchosen').forEach(x => { x.onclick = () => { const k = removeElements(ctx, [...chosenSet()]); if (k) D.toast(`${k} layers deleted (Ctrl+Z brings them back)`); }; });
  root.querySelectorAll('#bd-delticked').forEach(x => { x.onclick = () => { const k = removeElements(ctx, [...ticked].filter(id => b.elements.some(e => e.id === id))); if (k) D.toast(`${k} ticked layers deleted (Ctrl+Z brings them back)`); }; });
  root.querySelector('#bd-obj').onclick = () => exportOBJ(b, D);
  root.querySelector('#bd-glb').onclick = () => exportGLB(b, D);
  root.querySelector('#bd-views').onclick = () => exportViews(b, D);
  const tdet = root.querySelector('.bd-tex'); tdet.ontoggle = () => { texOpen = tdet.open; };
  root.querySelector('#bd-imptex').onclick = async () => {
    try {
      const names = await D.assetPick('images', isColourMap);
      if (!names.length) { D.toast('No colour map among those (files named disp, normal, rough, ao... are skipped)', 'bad'); return; }
      A.textures ||= []; for (const f of names) { const stem = f.replace(/\.[^.]+$/, ''), id = `tx_${stem.replace(/[^\w-]+/g, '_')}`; const old = A.textures.find(t => t.id === id); if (old) old.file = f; else A.textures.push({ id, name: niceName(stem) || stem, file: f }); }
      D.markDirty(); texOpen = true; ctx.rerender(); D.toast(`Imported ${names.length} texture${names.length === 1 ? '' : 's'}`);
    } catch (e) { if (e.name !== 'AbortError') D.toast(e.message || String(e), 'bad'); }
  };
  root.querySelectorAll('[data-tx]').forEach(sl => { sl.onchange = () => { b.textures ||= {}; const k = sl.dataset.tx; if (!sl.value) delete b.textures[k]; else b.textures[k] = { id: sl.value, tile: b.textures[k]?.tile ?? 1 }; changed(); ctx.rerender(); }; });
  root.querySelectorAll('[data-txt]').forEach(i => { i.onchange = () => { const k = i.dataset.txt; if (b.textures?.[k]) { b.textures[k].tile = num(i.value, b.textures[k].tile); changed(); } }; });
  root.querySelectorAll('[data-ta]').forEach(sl => { sl.onchange = () => { const a = A.assets.find(x => x.id === sl.dataset.ta); if (!sl.value) delete a.tex; else a.tex = { id: sl.value, tile: a.tex?.tile ?? 0.3 }; D.markDirty(); ctx.redraw(); ctx.rerender(); }; });
  root.querySelectorAll('[data-tat]').forEach(i => { i.onchange = () => { const a = A.assets.find(x => x.id === i.dataset.tat); if (a?.tex) { a.tex.tile = num(i.value, a.tex.tile); D.markDirty(); ctx.redraw(); } }; });
  root.querySelector('#bd-impassets').onclick = async () => {
    try {
      const names = await D.assetPick(), models = names.filter(n => /\.(obj|glb|gltf)$/i.test(n)); if (!models.length) { D.toast('No model (.obj, .glb) among the files', 'bad'); return; }
      A.assets ||= []; let n = 0;
      for (const f of models) { const stem = f.replace(/\.[^.]+$/, ''), id = `as_${stem.replace(/[^\w-]+/g, '_')}`; const old = A.assets.find(a => a.id === id); if (old) { old.file = f; } else { A.assets.push({ id, name: stem, file: f }); n++; } }
      D.markDirty(); ctx.rerender();
      for (const f of models) { const id = `as_${f.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_')}`; ctx.loadAsset(id).then(() => ctx.rerender()); }
      D.toast(`Imported ${models.length} asset${models.length === 1 ? '' : 's'}${n ? '' : ' (updated)'}`);
    } catch (e) { if (e.name !== 'AbortError') D.toast(e.message || String(e), 'bad'); }
  };
  const partRole = (tv) => tv.startsWith('asset:') ? ((A.assets || []).find(a => a.id === tv.slice(6))?.role === 'arch' ? 'arch' : 'decor') : (R.PART_TYPES[tv]?.role || 'decor');
  const makePart = (tv, x, y, z) => {
    const as = tv.startsWith('asset:') ? (A.assets || []).find(a => a.id === tv.slice(6)) : null;
    return as ? { type: 'part', part: 'asset', asset: as.id, id: `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e3)}`, name: as.name, x, y, z, rot: 0, scale: 1, params: { h: as.h || 0.4 }, evidence: '' } : R.newPart(tv, x, y, z);
  };
  root.querySelector('#bd-addpart').onclick = () => {
    const tv = root.querySelector('#bd-ptype').value, t = view.controls.target;
    if (partRole(tv) === 'arch') {   // attached: to the selected wall or roof, else the first ticked wall
      const sel = b.elements.find(x => x.id === selEl && (x.type === 'wall' || x.type === 'roof')), host = sel || b.elements.find(x => x.type === 'wall' && ticked.has(x.id));
      if (!host) { D.toast('Architectural parts are attached: select a wall or roof (or tick a wall) first', 'bad'); return; }
      const pt = makePart(tv, 0, 0, 0); pt.host = host.id; pt.u = host.type === 'wall' ? (host.length || 1) / 2 : 0; pt.off = 0; pt.sill = 0; pt.turn = 0;
      b.elements.push(pt); selEl = pt.id; changed(); ctx.rerender(); return;
    }
    const ws = b.elements.filter(x => x.type === 'wall' && ticked.has(x.id));
    let x = t.x, y = t.y, z = t.z;
    if (ws.length >= 2) { const o = R.outlineOfWalls(ws); x = o.reduce((a, q) => a + q[0], 0) / o.length; y = o.reduce((a, q) => a + q[1], 0) / o.length; z = Math.min(...ws.map(R.wallBaseMin)); }
    const pt = makePart(tv, x, y, z); b.elements.push(pt); selEl = pt.id; changed(); ctx.rerender();
  };
  view.onPlacePoint = (p) => {
    if (!placeOn) return;
    if (placeOn.move) { const e = b.elements.find(x => x.id === placeOn.move); if (e) { e.x = p.x; e.y = p.y; e.z = p.z; delete e.host; } endPlace(); changed(); ctx.rerender(); ctx.redraw(); return; }
    const pt = makePart(placeOn.tv, p.x, p.y, p.z); b.elements.push(pt); selEl = pt.id; changed(); ctx.rerender(); ctx.redraw();
  };
  view.setPlaceMode(!!placeOn); sliceView = view; sliceRe = ctx.rerender;
  root.querySelector('#bd-placepart').onclick = () => {
    const tv = root.querySelector('#bd-ptype').value;
    if (placeOn) { endPlace(); ctx.rerender(); return; }
    if (partRole(tv) === 'arch') { D.toast('Architectural parts attach to a wall or roof: use Add part', 'bad'); return; }
    endTrace(); sliceOn = false; view.setSliceMode(false); placeOn = { tv }; view.setPlaceMode(true); ctx.rerender();
  };
  root.querySelectorAll('[data-arole]').forEach(sl => { sl.onchange = () => { const a = A.assets.find(x => x.id === sl.dataset.arole); if (a) { a.role = sl.value; D.markDirty(); ctx.rerender(); } }; });
  root.querySelectorAll('[data-el]').forEach(row => {
    const id = row.dataset.el;
    row.querySelector('.bd-head').onclick = (ev) => { if (ev.target.classList.contains('bd-vis')) { const el0 = b.elements.find(x => x.id === id); if (el0) { el0.hidden = !ev.target.checked; changed(); } return; } if (ev.target.classList.contains('bd-tick')) { ev.target.checked ? ticked.add(id) : ticked.delete(id); ctx.rerender(); return; } if (ev.shiftKey || ev.ctrlKey || ev.metaKey) { chooseMany(cur(), id, ev.shiftKey ? 'range' : 'toggle'); ctx.rerender(); ctx.redraw(); return; }
      const many = chosenSet(); if (many.size > 1 && many.has(id)) selEl = id; else selEl = selEl === id ? null : id;     // a click on one of several chosen: just that one
      selExtra = new Set(); ctx.rerender(); ctx.redraw(); };
    row.oncontextmenu = (ev) => { ev.preventDefault(); ctx.elementMenu?.(ev, id); };
  });
  const e = curEl(); if (!e) return;
  const row = root.querySelector(`[data-eled="${e.id}"]`);
  row.querySelectorAll('[data-ek]').forEach(i => { i.oninput = () => { e[i.dataset.ek] = i.value; D.markDirty(); }; i.onchange = () => { changed(); ctx.rerender(); }; });
  const etx = row.querySelector('[data-etx]');
  if (etx) etx.onchange = () => { if (!etx.value) delete e.tex; else e.tex = { id: etx.value, tile: e.tex?.tile ?? 1 }; changed(); ctx.rerender(); };
  const etl = row.querySelector('[data-etile]');
  if (etl) { etl.oninput = () => { e.tex.tile = +etl.value; row.querySelector('[data-etv]').textContent = `${e.tex.tile.toFixed(2)} m`; D.markDirty(); ctx.redraw(); }; etl.onchange = () => changed(); }
  row.querySelectorAll('[data-ep]').forEach(i => { i.onchange = () => { const v = num(i.value, NaN); if (Number.isFinite(v)) { e.params[i.dataset.ep] = v; changed(); ctx.rerender(); } }; });
  row.querySelectorAll('[data-epk]').forEach(i => { i.onchange = () => { e.params[i.dataset.epk] = i.value; changed(); ctx.rerender(); }; });
  row.querySelectorAll('[data-en]').forEach(i => { i.onchange = () => {
    const v = num(i.value, NaN); if (!Number.isFinite(v)) return;
    const k = i.dataset.en;
    if (k === 'height') R.setTotalHeight(e, v); else if (k === 'length') R.setLength(e, v, 1);
    else if (k === 'angdeg') e.ang = v * Math.PI / 180;
    else if (k === 'slopedeg') { if (Math.abs(v) < 0.05) delete e.slope; else e.slope = Math.tan(Math.max(-35, Math.min(35, v)) * Math.PI / 180); }
    else if (k === 'r') { e.r = Math.max(0.2, v); e.length = e.r * (e.a1 - e.a0); }
    else if (k === 'a0deg') { const sw = e.a1 - e.a0; e.a0 = v * Math.PI / 180; e.a1 = e.a0 + sw; }
    else if (e.type === 'stair' && (k === 'zTop' || k === 'zFoot')) { e[k] = v; R.refitStair(e, b, true); }
    else if (e.type === 'stair' && k === 'stairdeg') e.rise = Math.max(0.04, e.tread * Math.tan(Math.max(5, Math.min(60, v)) * Math.PI / 180));
    else if (k === 'sweepdeg') { e.a1 = e.a0 + Math.min(360, Math.max(5, v)) * Math.PI / 180; e.length = e.r * (e.a1 - e.a0); }
    else e[k] = v;
    changed(); ctx.rerender();
  }; });
  const RECON_hosted = (pt) => R.hostedPart(pt, b);
  row.querySelector('.bd-detach')?.addEventListener('click', () => { const q = RECON_hosted(e); Object.assign(e, { x: q.x, y: q.y, z: q.z, rot: q.rot }); for (const k of ['host', 'u', 'off', 'sill', 'turn']) delete e[k]; changed(); ctx.rerender(); });
  row.querySelector('.bd-moveto')?.addEventListener('click', () => { if (placeOn?.move === e.id) endPlace(); else { endTrace(); sliceOn = false; view.setSliceMode(false); placeOn = { move: e.id }; view.setPlaceMode(true); } ctx.rerender(); });
  row.querySelector('.bd-straight')?.addEventListener('click', () => {
    const p0 = R.curvePoint(e, 0), p1 = R.curvePoint(e, e.length), mid = R.curvePoint(e, e.length / 2);
    const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]); for (const k of ['shape', 'r', 'a0', 'a1', 'legs', 'pts', 'slope']) delete e[k];
    Object.assign(e, { cx: (p0[0] + p1[0]) / 2, cy: (p0[1] + p1[1]) / 2, ang: Math.atan2(p1[1] - p0[1], p1[0] - p0[0]), length: Math.max(L, 0.2) }); void mid; e.openings = []; changed(); ctx.rerender();
  });
  row.querySelector('.bd-continue')?.addEventListener('click', () => {
    if (!e.pts?.length) return;
    endPlace(); sliceOn = false; view.setSliceMode(false); sliceFirst = null;
    traceOn = true; traceKind = 'path'; tracePts = e.pts.map(q => [q[0], q[1], q[2]]); continueId = e.id; view.setTraceMode(true); view.setTrace(tracePts, false);
    D.toast('Click more points at the end of the wall, then double-click to finish (Esc cancels)'); ctx.rerender();
  });
  row.querySelectorAll('[data-spz]').forEach(i => { i.onchange = () => { const v = num(i.value, NaN); if (Number.isFinite(v)) { e.pres[+i.dataset.spz][2] = v; R.refitStair(e, b); changed(); ctx.rerender(); } }; });
  row.querySelectorAll('[data-spdel]').forEach(btn => { btn.onclick = () => { e.pres.splice(+btn.dataset.spdel, 1); R.refitStair(e, b); changed(); ctx.rerender(); }; });
  row.querySelector('.bd-sflip')?.addEventListener('click', () => { R.flipStair(e, b); changed(); ctx.rerender(); });
  const setLanding = () => { const n = Math.round(+row.querySelector('.bd-slandn').value), L = +row.querySelector('.bd-slandl').value; if (n >= 1 && L > 0) e.landings = [{ step: n, length: Math.max(L, (e.tread || 0.3) + 0.01) }]; else delete e.landings; changed(); ctx.rerender(); };
  row.querySelector('.bd-slandn')?.addEventListener('change', setLanding); row.querySelector('.bd-slandl')?.addEventListener('change', () => { if (+row.querySelector('.bd-slandn').value >= 1) setLanding(); });
  row.querySelector('.bd-sfill')?.addEventListener('change', (ev) => { if (ev.target.checked) e.fill = true; else delete e.fill; changed(); ctx.rerender(); });
  row.querySelector('.bd-srefit')?.addEventListener('click', () => { R.refitStair(e, b); changed(); ctx.rerender(); });
  row.querySelector('.bd-sextent')?.addEventListener('click', () => { delete e.from; delete e.to; changed(); ctx.rerender(); });
  row.querySelector('.bd-sstreet')?.addEventListener('click', () => {
    if (traceOn && stairCtx?.street === e.id) { endTrace(); ctx.rerender(); return; }
    endPlace(); sliceOn = false; view.setSliceMode(false); sliceFirst = null; traceOn = true; traceKind = 'stair'; tracePts = []; stairCtx = { street: e.id }; view.setTraceMode(true);
    D.toast('Click a point on the street (or landing) the stair climbs to (Esc cancels)'); ctx.rerender();
  });
  row.querySelector('.bd-smore')?.addEventListener('click', () => {
    if (traceOn && stairCtx?.edit === e.id) { endTrace(); ctx.rerender(); return; }
    endPlace(); sliceOn = false; view.setSliceMode(false); sliceFirst = null; traceOn = true; traceKind = 'stair'; tracePts = []; stairCtx = { edit: e.id }; view.setTraceMode(true);
    D.toast('Click each preserved slab on the model, then double-click the last one (Esc cancels)'); ctx.rerender();
  });
  row.querySelector('.bd-resnap')?.addEventListener('click', () => {
    const i = A.regions.findIndex(r => r.id === e.segId); const fp = i >= 0 && R.footprintFromPoints(view.regionPoints(i));
    if (!fp) { D.toast('The segment has no painted part to snap to', 'bad'); return; }
    const total = R.wallHeight(e); Object.assign(e, { cx: fp.cx, cy: fp.cy, ang: fp.ang, length: fp.length, width: fp.width, zBase: fp.zBase, zPres: fp.zPres }); if (fp.slope) e.slope = fp.slope; else delete e.slope; R.setTotalHeight(e, total); changed(); ctx.rerender();
  });
  const ladd = row.querySelector('.bd-ladd'); if (ladd) ladd.onclick = () => {
    const ls = e.layers ||= []; if (!ls.length) ls.push({ material: 'stone', h: Math.max(0.1, R.wallPreserved(e)) }, { material: 'mudbrick' });
    else { const last = ls.at(-1); last.h = 0.5; ls.push({ material: last.material === 'stone' ? 'mudbrick' : 'stone' }); }
    changed(); ctx.rerender();
  };
  const lpre = row.querySelector('.bd-lpreset'); if (lpre) lpre.onclick = () => { e.layers = [{ material: 'stone', h: Math.max(0.1, R.wallPreserved(e)) }, { material: 'mudbrick' }]; changed(); ctx.rerender(); };
  row.querySelectorAll('[data-l]').forEach(lr => {
    const l = e.layers?.[+lr.dataset.l]; if (!l) return;
    lr.querySelectorAll('[data-lk]').forEach(i => { i.onchange = () => { l[i.dataset.lk] = i.dataset.lk === 'material' ? i.value : num(i.value, l.h); changed(); ctx.rerender(); }; });
    lr.querySelector('.bd-ldel').onclick = () => { e.layers.splice(+lr.dataset.l, 1); if (e.layers.length < 2) e.layers = []; else delete e.layers.at(-1).h; changed(); ctx.rerender(); };
  });
  row.querySelectorAll('.bd-oadd').forEach(btn => { btn.onclick = () => {
    const t = btn.dataset.ot; e.openings.push({ type: t, u: e.length / 2, w: t === 'door' ? 0.9 : 0.5, h: t === 'door' ? 1.9 : 0.5, sill: t === 'door' ? 0 : 1.1, ...(t === 'niche' ? { depth: 0.2 } : {}) }); changed(); ctx.rerender();
  }; });
  row.querySelectorAll('[data-o]').forEach(or => {
    const o = e.openings[+or.dataset.o];
    or.querySelectorAll('[data-ok]').forEach(i => { i.onchange = () => { const k = i.dataset.ok; o[k] = k === 'type' || k === 'lm' ? i.value : k === 'lintel' || k === 'leaf' ? i.checked : num(i.value, o[k]); changed(); ctx.rerender(); }; });
    const oex = or.querySelector('[data-oex]'); if (oex) oex.onchange = () => { if (!oex.value) delete o.tex; else o.tex = { id: oex.value, tile: o.tex?.tile ?? 1 }; changed(); ctx.rerender(); };
    or.querySelector('.bd-odel').onclick = () => { e.openings.splice(+or.dataset.o, 1); changed(); ctx.rerender(); };
  });
  row.querySelector('.bd-edel').onclick = () => { b.elements.splice(b.elements.indexOf(e), 1); ticked.delete(e.id); selEl = null; changed(); ctx.rerender(); };
}

/** A wall from segment i: footprint from its painted triangles; total height = the preserved height + 1 m to start with. */
export function wallFromRegion(view, A, i) {
  const fp = R.footprintFromPoints(view.regionPoints(i)); if (!fp) return null;
  return R.newWall(fp, { segId: A.regions[i]?.id, name: A.regions[i]?.event || A.regions[i]?.phase || '', total: Math.max(fp.zPres - fp.zBase, 0.1) + 1 });
}
/** The plan of the segment traced into one wall per straight run ([ ] shape = 3 walls); one straight wall when the plan is not made of rectangles. */
export function wallsFromRegion(view, A, i) {
  const pts = view.regionPoints(i), cuts = A.regions[i]?.cuts || [], nm = (A.regions[i]?.links?.[0] && `${A.regions[i].links[0].title || 'Structure'} ${A.regions[i].links[0].id}`) || A.regions[i]?.event || A.regions[i]?.phase || '';
  let fps = null;
  if (cuts.length) fps = R.piecesFromCuts(pts, cuts).map(R.fitPiece).filter(Boolean);        // the pieces between the cuts: straight or curved
  else fps = R.footprintsFromPlan(pts);
  if (!fps || (fps.length < 2 && !cuts.length)) { const w = wallFromRegion(view, A, i); return w ? { walls: [w], traced: false } : null; }
  if (!fps.length) return null;
  return { traced: true, walls: fps.map((fp, k) => R.newWall(fp, { segId: A.regions[i]?.id, name: nm ? `${nm} ${k + 1}` : `Wall ${k + 1}`, total: Math.max(fp.zPres - fp.zBase, 0.1) + 1, fromPiece: !!cuts.length })) };
}

/** The reconstruction under construction in the Architecture viewer: its shapes and the drag handles of the chosen wall. */
export function showBuild(view, A, trench, draw) {
  view.setCuts(A.regions[view.active]?.cuts || [], sliceFirst);
  const b = buildsOf(A).find(x => x.id === selBuild && x.trench === trench);
  if (!b || b.hidden) { view.setBuild(null); view.setHandles([]); view.onHandle = null; return; }
  view.onPickBuild = (id, mod) => pickHook?.(id, mod);
  view.setBuild(R.buildGroup(b, b.opacity ?? 0.6, { edges: true, selected: chosenSet() }));
  if (chosenSet().size > 1) { view.setHandles([]); view.onHandle = null; return; }        // several chosen: no drag handles (they belong to one layer)
  const sel = b.elements.find(x => x.id === selEl);
  if (sel?.type === 'part' && sel.host) { view.setHandles([]); view.onHandle = null; return; }
  if (sel?.type === 'part') {
    view.setHandles([{ id: 'px', kind: 'px', pos: [sel.x, sel.y, sel.z], origin: [sel.x, sel.y, sel.z], dir: [1, 0, 0], colour: 0xe63946 }, { id: 'py', kind: 'py', pos: [sel.x, sel.y, sel.z], origin: [sel.x, sel.y, sel.z], dir: [0, 1, 0], colour: 0x2a9d8f },
      { id: 'pz', kind: 'pz', pos: [sel.x, sel.y, sel.z], origin: [sel.x, sel.y, sel.z], dir: [0, 0, 1], colour: 0x457b9d }]);
    view.onHandle = (h, t) => {
      h.t0 ??= t; h.start ??= { x: sel.x, y: sel.y, z: sel.z }; const d = t - h.t0, S = h.start;
      if (h.kind === 'px') sel.x = S.x + d; else if (h.kind === 'py') sel.y = S.y + d; else sel.z = S.z + d;
      const st = document.getElementById('av-status'); if (st) st.textContent = `${sel.name || sel.part}: x ${sel.x.toFixed(2)} · y ${sel.y.toFixed(2)} · floor z ${sel.z.toFixed(2)}`;
      view.setBuild(R.buildGroup(b, b.opacity ?? 0.6, { edges: true, selected: sel.id })); view.handleG.children.forEach(m => m.position.set(sel.x, sel.y, sel.z)); draw(true);
    };
    view.onHandleEnd = () => { commit(b); dirty(); draw(false, true); }; return;
  }
  const e = sel?.type === 'wall' ? sel : null;
  if (!e) { view.setHandles([]); view.onHandle = null; return; }
  if (R.isCurved(e)) {   // a curved wall: the height ball at the middle of the arc / path, two slide balls beside it; the rest is typed in the panel
    const mid = () => { const am = (e.a0 + e.a1) / 2, mp = R.isPath(e) ? R.pathAt(e, e.length / 2) : null;
      return mp ? { x: mp.x, y: mp.y, tx: mp.dx, ty: mp.dy } : { x: e.cx + e.r * Math.cos(am), y: e.cy + e.r * Math.sin(am), tx: -Math.sin(am), ty: Math.cos(am) }; };
    const geoC = () => { const m = mid(), nx = -m.ty, ny = m.tx, d = 0.9; return { h: [m.x, m.y, e.zTop], mvU: [m.x - d * m.tx, m.y - d * m.ty, e.zTop], mvN: [m.x + d * nx, m.y + d * ny, e.zTop], t: [m.tx, m.ty], n: [nx, ny] }; };
    const C0 = geoC();
    view.setHandles([{ id: 'h', kind: 'height', pos: C0.h, origin: C0.h, dir: [0, 0, 1], colour: 0xe63946 },
      { id: 'mvU', kind: 'move', pos: C0.mvU, origin: C0.mvU, dir: [C0.t[0], C0.t[1], 0], mv: [C0.t[0], C0.t[1]], colour: 0x7b5ea7 },
      { id: 'mvN', kind: 'move', pos: C0.mvN, origin: C0.mvN, dir: [C0.n[0], C0.n[1], 0], mv: [C0.n[0], C0.n[1]], colour: 0x7b5ea7 }]);
    view.onHandle = (h, t) => {
      h.t0 ??= t; h.start ??= { zTop: e.zTop, done: 0 }; const d = t - h.t0;
      if (h.kind === 'move') { R.moveWall(e, (d - h.start.done) * h.mv[0], (d - h.start.done) * h.mv[1]); h.start.done = d; const st = document.getElementById('av-status'); if (st) st.textContent = `Wall moved ${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(2)} m ${h.id === 'mvU' ? 'along' : 'across'}`; }
      else R.setTotalHeight(e, h.start.zTop + d - e.zBase);
      const out = document.getElementById('bd-read'); if (out) out.textContent = R.heightText(e);
      view.setBuild(R.buildGroup(b, b.opacity ?? 0.6, { edges: true, selected: e.id }));
      const G = geoC(); view.handleG.children.forEach(m => { const q = m.userData.handle, p = q.kind === 'move' ? G[q.id] : G.h; m.position.set(p[0], p[1], p[2]); }); draw(true);
    };
    view.onHandleEnd = () => { commit(b); dirty(); draw(false, true); }; return;
  }
  // handle positions from the wall as it is now (they are re-placed on every move; a drag keeps the line it started on)
  const geo = () => { const c = Math.cos(e.ang), s = Math.sin(e.ang), hl = e.length / 2, off = e.width / 2 + 0.55, mo = Math.max(hl / 2, 0.4), P = (u, v, z) => [e.cx + (u - 0) * c - v * s, e.cy + u * s + v * c, z];
    const k = e.slope || 0;                                              // on a slope the handles ride on the sloping top
    return { c, s, hl, h: [e.cx, e.cy, e.zTop], e1: [e.cx + hl * c, e.cy + hl * s, e.zTop + k * hl], e0: [e.cx - hl * c, e.cy - hl * s, e.zTop - k * hl],
      rotM: P(0, off, e.zTop), rotA: P(hl, off, e.zTop + k * hl), rotB: P(-hl, off, e.zTop - k * hl), mvU: P(-mo, -off, e.zTop - k * mo), mvN: P(mo, -off, e.zTop + k * mo), pivA: [e.cx - hl * c, e.cy - hl * s], pivB: [e.cx + hl * c, e.cy + hl * s],
      op: (o) => [e.cx + (o.u - hl) * c, e.cy + (o.u - hl) * s, e.zBase + k * (o.u - hl) + (o.sill || 0) + o.h / 2] }; };
  const G0 = geo(), rotSpec = (id, at, pivot) => { const lx = at[0] - pivot[0], ly = at[1] - pivot[1], R0 = Math.hypot(lx, ly) || 1;
    return { id, kind: 'rot', pivot, R: R0, pos: at, origin: at, dir: [-ly / R0, lx / R0, 0], colour: 0xf4a261 }; };
  view.setHandles([
    { id: 'h', kind: 'height', pos: G0.h, origin: G0.h, dir: [0, 0, 1], colour: 0xe63946 },
    { id: 'e1', kind: 'end1', pos: G0.e1, origin: G0.e1, dir: [G0.c, G0.s, 0], colour: 0x2a9d8f },
    { id: 'e0', kind: 'end0', pos: G0.e0, origin: G0.e0, dir: [G0.c, G0.s, 0], colour: 0x2a9d8f },
    rotSpec('rotM', G0.rotM, [e.cx, e.cy]), rotSpec('rotA', G0.rotA, G0.pivA), rotSpec('rotB', G0.rotB, G0.pivB),
    { id: 'mvU', kind: 'move', pos: G0.mvU, origin: G0.mvU, dir: [G0.c, G0.s, 0], mv: [G0.c, G0.s], colour: 0x7b5ea7 },
    { id: 'mvN', kind: 'move', pos: G0.mvN, origin: G0.mvN, dir: [-G0.s, G0.c, 0], mv: [-G0.s, G0.c], colour: 0x7b5ea7 },
    ...(e.openings || []).map((o, i) => { const q = G0.op(o); return { id: `o${i}`, kind: 'open', idx: i, pos: q, origin: q, dir: [G0.c, G0.s, 0], colour: 0x457b9d }; })]);
  view.onHandle = (h, t) => {
    // t = where on the handle's line the pointer is; the first value is taken as zero so the handle does not jump
    h.t0 ??= t; h.start ??= { length: e.length, cx: e.cx, cy: e.cy, zTop: e.zTop, ang: e.ang, u: e.openings?.[h.idx]?.u }; const d = t - h.t0, S = h.start;
    const c = Math.cos(S.ang), s = Math.sin(S.ang);
    let note = '';
    if (h.kind === 'move') { h.moved ??= 0; R.moveWall(e, (d - h.moved) * h.mv[0], (d - h.moved) * h.mv[1]); h.moved = d; note = ` · moved ${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(2)} m ${h.id === 'mvU' ? 'along' : 'across'}`; }
    else if (h.kind === 'open') { const o = e.openings[h.idx]; o.u = Math.min(e.length - o.w / 2, Math.max(o.w / 2, S.u + d)); }
    else if (h.kind === 'height') R.setTotalHeight(e, S.zTop + d - e.zBase);
    else if (h.kind === 'rot') {   // turn the wall in plan about the pivot (the middle, or the far end)
      const a = Math.atan2(d, h.R), [px, py] = h.pivot, ca = Math.cos(a), sa = Math.sin(a);
      e.ang = S.ang + a; e.cx = px + (S.cx - px) * ca - (S.cy - py) * sa; e.cy = py + (S.cx - px) * sa + (S.cy - py) * ca;
      note = ` · turned to ${(((e.ang * 180 / Math.PI) % 360 + 360) % 360).toFixed(1)}°`;
    }
    else { const L = Math.max(0.1, S.length + (h.kind === 'end1' ? d : -d)), moved = (L - S.length) / 2 * (h.kind === 'end1' ? 1 : -1); e.length = L; e.cx = S.cx + moved * c; e.cy = S.cy + moved * s; }
    const out = document.getElementById('bd-read'); if (out) out.textContent = R.heightText(e);
    const st = document.getElementById('av-status'); if (st) st.textContent = `Wall ${R.heightText(e)} · length ${e.length.toFixed(2)} m${note}`;
    view.setBuild(R.buildGroup(b, b.opacity ?? 0.6, { edges: true, selected: e.id }));
    const G = geo();
    view.handleG.children.forEach(m => { const q = m.userData.handle; const p = q.kind === 'open' ? G.op(e.openings[q.idx]) : q.kind === 'height' ? G.h : q.kind === 'end1' ? G.e1 : q.kind === 'end0' ? G.e0 : (q.kind === 'rot' || q.kind === 'move') ? G[q.id] : null; if (p) m.position.set(p[0], p[1], p[2]); });
    draw(true);
  };
  view.onHandleEnd = () => { commit(b); dirty(); draw(false, true); };
}

/** Export views: a sheet with the plan and the four elevations of the reconstruction (orthographic, white ground, scale bars,
 *  the attribution line), as one PNG for a report or a figure. North elevation = the north face, seen from the north. */
export async function exportViews(b, D) {
  const THREE = await import('three');
  const g = R.buildGroup(b, 1, { all: true });
  g.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(g);
  if (box.isEmpty()) { D.toast('Nothing to draw yet: add a wall first', 'bad'); R.disposeGroup(g); return null; }
  const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0xffffff);
  scene.add(g, new THREE.AmbientLight(0xffffff, 0.75));
  const sun = new THREE.DirectionalLight(0xffffff, 0.9); sun.position.set(-1, -2, 3); scene.add(sun);
  const views = [
    { name: 'Plan', dir: [0, 0, 1], up: [0, 1, 0], w: size.x, h: size.y },
    { name: 'North elevation', dir: [0, 1, 0], up: [0, 0, 1], w: size.x, h: size.z },
    { name: 'East elevation', dir: [1, 0, 0], up: [0, 0, 1], w: size.y, h: size.z },
    { name: 'South elevation', dir: [0, -1, 0], up: [0, 0, 1], w: size.x, h: size.z },
    { name: 'West elevation', dir: [-1, 0, 0], up: [0, 0, 1], w: size.y, h: size.z },
  ];
  const CELL = 700, PAD = 60, TOP = 40, cols = 2, rows = Math.ceil(views.length / cols);
  const sheet = document.createElement('canvas'); sheet.width = cols * CELL; sheet.height = rows * CELL + 60;
  const c2 = sheet.getContext('2d'); c2.fillStyle = '#fff'; c2.fillRect(0, 0, sheet.width, sheet.height);
  const rend = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); rend.setPixelRatio(1);
  const nice = (m) => { const e = Math.pow(10, Math.floor(Math.log10(m))), f = m / e; return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * e; };
  const pos = [];
  views.forEach((v, k) => {
    const room = CELL - 2 * PAD, scale = room / Math.max(v.w, v.h, 0.01);          // pixels per metre, the same on both axes
    const W = Math.max(40, Math.round(v.w * scale)), H = Math.max(40, Math.round(v.h * scale));
    rend.setSize(W, H);
    const cam = new THREE.OrthographicCamera(-v.w / 2, v.w / 2, v.h / 2, -v.h / 2, 0.01, 1000);
    cam.up.set(...v.up); cam.position.copy(mid).addScaledVector(new THREE.Vector3(...v.dir), 200); cam.lookAt(mid); cam.updateProjectionMatrix();
    rend.render(scene, cam);
    const x0 = (k % cols) * CELL + (CELL - W) / 2, y0 = Math.floor(k / cols) * CELL + TOP + (CELL - TOP - PAD - H) / 2;
    c2.drawImage(rend.domElement, x0, y0);
    c2.strokeStyle = '#bbb'; c2.strokeRect(x0 - 0.5, y0 - 0.5, W + 1, H + 1);
    c2.fillStyle = '#222'; c2.font = 'bold 20px sans-serif'; c2.fillText(v.name, (k % cols) * CELL + 20, Math.floor(k / cols) * CELL + 28);
    const bar = nice(Math.max(v.w, v.h) / 4), bw = bar * scale, by = y0 + H + 26;
    c2.fillStyle = '#222'; c2.fillRect(x0, by, bw, 5); c2.font = '15px sans-serif'; c2.fillText(`${bar >= 1 ? bar : bar.toFixed(2)} m`, x0 + bw + 8, by + 6);
    pos.push({ name: v.name, scale });
  });
  c2.fillStyle = '#555'; c2.font = '15px sans-serif';
  const credit = `${b.name || 'Reconstruction'}: an interpretation made with web3dgis. ${b.evidence ? 'Evidence: ' + b.evidence : ''}`.slice(0, 190);
  c2.fillText(credit, 20, sheet.height - 22);
  rend.dispose(); R.disposeGroup(g);
  const blob = await new Promise(res => sheet.toBlob(res, 'image/png'));
  const name = (b.name || 'reconstruction').replace(/[^\w-]+/g, '_'), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `${name}_views.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  D.toast(`Saved ${name}_views.png (plan and four elevations)`);
  return { width: sheet.width, height: sheet.height, views: pos };
}
async function exportGLB(b, D) {
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js'), THREE = await import('three');
  const g = R.buildGroup(b, 1, { all: true }), root = new THREE.Group(); root.rotation.x = -Math.PI / 2; root.add(g); root.updateMatrixWorld(true);   // glTF is Y-up, the site is Z-up
  const note = `${b.name || 'Reconstruction'}: an interpretation made with web3dgis. ${b.evidence || ''}`.trim(); root.userData.description = note;
  const buf = await new Promise((res, rej) => new GLTFExporter().parse(root, res, rej, { binary: true, onlyVisible: false }));
  const name = (b.name || 'reconstruction').replace(/[^\w-]+/g, '_'), a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([buf], { type: 'model/gltf-binary' })); a.download = `${name}.glb`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  R.disposeGroup(g); D.toast(`Saved ${name}.glb`);
}
function exportOBJ(b, D) {
  const name = (b.name || 'reconstruction').replace(/[^\w-]+/g, '_'), { obj, mtl } = R.toOBJ(b, `${name}.mtl`);
  const dl = (text, file) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = file; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
  dl(obj, `${name}.obj`); setTimeout(() => dl(mtl, `${name}.mtl`), 300); D.toast(`Saved ${name}.obj and ${name}.mtl`);
}

/** Remove one element (wall, roof, floor, part) of the chosen reconstruction; Ctrl+Z brings it back. ctx: the buildCtx. */
export function removeElement(ctx, id) {
  const b = buildsOf(ctx.A).find(x => x.id === selBuild), e = b?.elements.find(x => x.id === id); if (!e) return false;
  b.elements.splice(b.elements.indexOf(e), 1); ticked.delete(id); if (selEl === id) selEl = null;
  commit(b); ctx.D.markDirty(); ctx.redraw(); ctx.rerender(); return true;
}
/** Remove several elements at once (the chosen layers); one Ctrl+Z brings them all back. Returns how many went. */
export function removeElements(ctx, ids) {
  const b = buildsOf(ctx.A).find(x => x.id === selBuild); if (!b) return 0;
  const gone = new Set(ids), n = b.elements.filter(e => gone.has(e.id)).length; if (!n) return 0;
  b.elements = b.elements.filter(e => !gone.has(e.id)); for (const id of gone) ticked.delete(id);
  selEl = null; selExtra = new Set(); selExtraFor = null;
  commit(b); ctx.D.markDirty(); ctx.redraw(); ctx.rerender(); return n;
}
/** Remove a whole reconstruction recipe (models and segments are untouched). */
export function removeBuild(ctx, id) {
  const A = ctx.A, b = buildsOf(A).find(x => x.id === id); if (!b) return false;
  A.builds.splice(A.builds.indexOf(b), 1); undoStacks.delete(id); redoStacks.delete(id); if (selBuild === id) { selBuild = null; selEl = null; }
  ctx.D.markDirty(); ctx.redraw(); ctx.rerender(); return true;
}
export const selectElementId = (id) => { selEl = id; };
export const chosenElementId = () => selEl;

/** Remove one opening (door, window, niche) of a wall; the wall stays. Ctrl+Z brings it back. */
export function removeOpening(ctx, wallId, index) {
  const b = buildsOf(ctx.A).find(x => x.id === selBuild), w = b?.elements.find(x => x.id === wallId); if (!w?.openings?.[index]) return false;
  w.openings.splice(index, 1); commit(b); ctx.D.markDirty(); ctx.redraw(); ctx.rerender(); return true;
}
/** The openings of a wall that cover the point (site metres), as [{ i, o }]: the ones the wall's active openings clip to. */
export function openingsAt(w, pt) {
  const c = Math.cos(w.ang), s = Math.sin(w.ang), u = R.isCurved(w) ? R.curveU(w, pt.x, pt.y) : (pt.x - w.cx) * c + (pt.y - w.cy) * s + w.length / 2;
  return (w.openings || []).map((o, i) => ({ i, o })).filter(({ o }) => u >= o.u - o.w / 2 - 0.02 && u <= o.u + o.w / 2 + 0.02);
}

// Escape leaves the slice tool (a half-drawn cut is dropped)
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sliceOn) { endSlice(); sliceRe?.(); } if (e.key === 'Escape' && placeOn) { endPlace(); sliceRe?.(); } if (traceOn && e.key === 'Escape') { endTrace(); sliceRe?.(); } if (traceOn && e.key === 'Backspace' && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) { tracePts.pop(); sliceView?.setTrace(tracePts, traceKind === 'outline'); e.preventDefault(); sliceRe?.(); } });
