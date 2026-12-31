// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Micromorphology: thin-section blocks on the section face, and the Micromorphology tab.
//
// A micromorphology block is cut out of a section face (usually the End of Season model), so
// its place is a patch of that face. Here a sample is one record in the project
// (project.micro.slabs): its name, the context it came from, the scanned thin-section image,
// and (when it has been put on the model) where on the face it lies. The slab (slab.js) is
// drawn at its real size, flush with the face and pushed in by the depth you set; with
// "recess" on, the model is hidden inside the block's box (recess.js), so the block sits in
// a hole in the face instead of floating in front of it. The model files are never changed.
//
// Two places use these records:
//   - the right-hand pane "Place on model" (size, fit by clicking, depth, recess);
//   - the Micromorphology tab (a gallery like Objects): the sections, their context from the
//     database, notes, pins and measurements on the picture.
//
// Pictures: a scan (JPG, PNG or TIFF) is imported once, shrunk to at most 2048 px and kept
// in the project's micro/ folder; the original file is not touched. Scale: if the picture
// has a scale bar, click its two ends and give its length; otherwise the scale comes from the
// size of the block on the model (the outline's width in pixels divided by the slab width).

import * as THREE from 'three';
import { fromBlob } from '../vendor/geotiff.js';
import { buildSlab, disposeSlab, recessBox, slabCorners, fitTwoCorners, fitFourCorners } from './slab.js';
import { setRecesses } from './recess.js';
import { buildLayout } from './sectionlayout.js';
import { recordsOfKind } from './datalinks.js';
import { openLinkDialog, loadContexts } from './linkui.js';
import { addTables } from './tablespane.js';

import { T, applyProfile } from './profile.js';                       // the words of this project (context, find, sub-unit)
let D = null;
export const slabGroup = new THREE.Group();
slabGroup.name = 'micro-slabs';
const images = new Map();         // record id -> canvas (the picture, <= 2048 px)
const textures = new Map();       // record id -> THREE.CanvasTexture
const thumbs = new Map();
let dbList = null;                // /api/micromorph answer
let current = null;               // record id shown in the tab
let selected = null;              // record id shown in the placement pane
let fit = null;                   // { id, mode, pts, normals } while the user is clicking corners
let view = { s: 1, x: 0, y: 0 }, mode = 'pan', tmp = [], viewImg = null;
let kindView = 'thin';            // 'thin' = thin sections / blocks, 'section' = field section drawings and orthos
let selAnn = -1;                  // annotation chosen in the list

export function initMicro(deps) {
  D = deps;
  D.scene.add(slabGroup);
  buildTab();
}

const micro = () => { const p = D.project(); if (p && !p.micro) p.micro = { slabs: [] }; if (p && !p.micro.slabs) p.micro.slabs = []; return p?.micro; };
export const records = () => micro()?.slabs || [];
// The Sections tab has three sub-tabs, one record kind each. Only micromorphology blocks go on the model.
const KINDS = {
  thin:    { tab: 'Micromorphology', one: 'sample', add: 'Add sample', hint: 'Thin sections of soil blocks, and the blocks taken from the model', none: 'samples' },
  petro:   { tab: 'Petrography', one: 'thin section', add: 'Add thin section', hint: 'Thin sections of ceramics: fabric, inclusions, measurements', none: 'thin sections' },
  section: { tab: 'Baulk sections', one: 'baulk section', add: 'Add baulk section', get hint() { return `Drawings and orthophotos of baulk (trench) sections, with the ${T.contexts} drawn on them`; }, none: 'baulk sections' },
};
const kindOfRec = (r) => KINDS[r?.kind || 'thin'] || KINDS.thin;
const isSection = (r) => !!r && (r.kind === 'section' || r.kind === 'petro');   // no block on the model
const ofKind = () => records().filter(r => (r.kind || 'thin') === kindView);
const rec = (id) => records().find(r => r.id === id);
const newId = () => `ms${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const placed = (r) => !!(r.p0 && r.normal && r.right);
export const isMicroSlab = placed;

export function resetMicro() {
  for (const t of textures.values()) t.dispose();
  textures.clear(); images.clear(); thumbs.clear(); dbList = null; current = null; selected = null; fit = null;
  clearGroup();
}

function clearGroup() { for (const c of [...slabGroup.children]) { slabGroup.remove(c); disposeSlab(c); } }

// ---------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------
/** Scale stored in a TIFF, per pixel of the picture as kept here (k = how many file pixels make one kept pixel).
 *  1) GeoTIFF (ModelPixelScale or ModelTransformation): map units per pixel, units from the CRS (metre when the
 *     file does not say: nearly every projected CRS, and local grids, use metres). Degrees (geographic CRS) are
 *     not a length, so they are ignored.
 *  2) The resolution tags (dots per inch / per cm): often only a print default (72, 96, 300 dpi), so it is the
 *     weakest source and is labelled "check it".
 *  Returns { geo: { pxPerMm, how, ref }, dpi: { pxPerMm, how } } (either may be missing), or null. */
function tiffScale(img, k) {
  const out = {};
  try {
    const fd = img.getFileDirectory(); let keys = {}; try { keys = img.getGeoKeys() || {}; } catch { /* no geo keys */ }
    let sx = 0, sy = 0, ref = null;
    const ps = fd.ModelPixelScale, mt = fd.ModelTransformation, tp = fd.ModelTiepoint;
    if (ps?.length >= 2) { sx = Math.abs(ps[0]); sy = Math.abs(ps[1]); if (tp?.length >= 6) ref = { i: tp[0], j: tp[1], x: tp[3], y: tp[4] }; }
    else if (mt?.length >= 8) { sx = Math.hypot(mt[0], mt[4]); sy = Math.hypot(mt[1], mt[5]); ref = { i: 0, j: 0, x: mt[3], y: mt[7] }; }
    const geographic = keys.GTModelTypeGeoKey === 2 || (!keys.ProjectedCSTypeGeoKey && !keys.ProjLinearUnitsGeoKey && keys.GeographicTypeGeoKey && keys.GTModelTypeGeoKey !== 1);
    if (sx > 0 && sy > 0 && !geographic) {
      const u = keys.ProjLinearUnitsGeoKey, mmPer = u === 9002 ? 304.8 : u === 9003 ? 1200000 / 3937 : 1000;   // foot, US survey foot, else metre
      const mmPx = Math.sqrt(sx * sy) * mmPer;                                 // mm per file pixel
      if (mmPx > 0.0005 && mmPx < 1000) {
        const unit = u === 9002 ? 'feet' : u === 9003 ? 'US feet' : (u === 9001 || u == null) ? (u == null ? 'metres, assumed' : 'metres') : 'metres, assumed';
        out.geo = { pxPerMm: 1 / (mmPx * k), how: `read from the GeoTIFF (${unit})${Math.abs(sx - sy) / Math.max(sx, sy) > 0.02 ? ', pixels not square' : ''}`,
                    ref: ref && { ...ref, epsg: keys.ProjectedCSTypeGeoKey || null, k } };
      }
    }
    const xr = fd.XResolution, yr = fd.YResolution, ru = fd.ResolutionUnit;
    const num = (v) => v != null && typeof v === 'object' && v.length ? v[0] / (v[1] || 1) : +v;   // a rational comes as [numerator, denominator] (array or typed array)
    if (xr && ru > 1) {
      const dpu = (num(xr) + num(yr ?? xr)) / 2, perMm = ru === 3 ? dpu / 10 : dpu / 25.4;
      if (perMm > 0.5 && perMm < 400) out.dpi = { pxPerMm: perMm / k, how: `from the picture's resolution tag (${Math.round(dpu)} dots per ${ru === 3 ? 'cm' : 'inch'}): check it against a scale bar` };
    }
  } catch { /* unreadable tags: no scale */ }
  return out.geo || out.dpi ? out : null;
}

async function decodeFile(file, cap = 2048) {
  const name = file.name.toLowerCase();
  if (/\.tiff?$/.test(name)) {
    const tiff = await fromBlob(file);
    const img = await tiff.getImage();
    const w = img.getWidth(), h = img.getHeight();
    const k = Math.max(1, Math.ceil(Math.max(w, h) / cap));           // read at reduced size: scans are huge
    const scaleInfo = tiffScale(img, k);
    const ras = await img.readRGB({ width: Math.round(w / k), height: Math.round(h / k), interleave: true, enableAlpha: false });
    const c = document.createElement('canvas'); c.width = Math.round(w / k); c.height = Math.round(h / k);
    const ctx = c.getContext('2d'), id = ctx.createImageData(c.width, c.height);
    const src = ras.BYTES_PER_ELEMENT === 2 ? Uint8Array.from(ras, v => v >> 8) : ras;
    for (let i = 0, j = 0; i < src.length; i += 3, j += 4) { id.data[j] = src[i]; id.data[j + 1] = src[i + 1]; id.data[j + 2] = src[i + 2]; id.data[j + 3] = 255; }
    ctx.putImageData(id, 0, 0);
    c.scaleInfo = scaleInfo;
    return c;
  }
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, cap / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

async function saveImage(r, canvas) {
  const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.9));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const f = D.folder();
  if (f?.root) { await D.writeSidecar(f.root, 'micro', `${r.id}.jpg`, bytes); r.image = `micro/${r.id}.jpg`; }
  r.imgW = canvas.width; r.imgH = canvas.height;
  images.set(r.id, canvas); thumbs.delete(r.id);
  textures.get(r.id)?.dispose(); textures.delete(r.id);
}

export async function importImage(id, file) {
  const r = rec(id); if (!r || !file) return;
  try {
    D.setMsg(`Reading ${file.name}…`);
    const c = await decodeFile(file, isSection(r) ? 4096 : 2048);
    await saveImage(r, c);
    r.source = file.name;
    r.fileScale = c.scaleInfo || null;                         // scale read from the picture file itself
    const fs = c.scaleInfo?.geo || c.scaleInfo?.dpi;
    D.markDirty(); D.logChange('Micromorphology', `${r.name}: picture ${file.name} added`);
    D.toast(fs ? `Added the picture to ${r.name}; scale ${(1 / fs.pxPerMm).toFixed(3)} mm per pixel ${fs.how}` : `Added the picture to ${r.name} (no scale in the file: use Set scale, or fit the block)`);
    await rebuildSlabs(); renderTab(); renderPlacePane();
    if (current === id) { viewImg = await getImage(r); renderInfo(); fitView(); }
  } catch (e) { D.toast(`Could not read the picture: ${e.message || e}`, 'bad'); }
}

async function getImage(r) {
  if (images.has(r.id)) return images.get(r.id);
  if (!r.image || !D.folder()?.root) return null;
  try {
    const bytes = await D.readSidecar(D.folder().root, r.image);
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    images.set(r.id, c); return c;
  } catch { return null; }
}

async function getTexture(r) {
  if (textures.has(r.id)) return textures.get(r.id);
  const c = await getImage(r);
  if (!c) return null;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  textures.set(r.id, t); return t;
}

// ---------------------------------------------------------------------------
// Slabs in the site scene
// ---------------------------------------------------------------------------
let building = 0;
export async function rebuildSlabs() {
  const my = ++building;
  const p = D.project();
  if (!p || !D.manager.origin) { clearGroup(); setRecesses([]); D.requestRender(); return; }
  const list = records().filter(r => placed(r) && r.onSite !== false);
  const built = [];
  for (const r of list) {
    const tex = await getTexture(r);
    if (my !== building) return;                       // a newer rebuild started meanwhile
    built.push([r, buildSlab(r, D.toLocal, tex)]);
  }
  clearGroup();
  for (const [r, g] of built) { g.userData.slabId = r.id; slabGroup.add(g); g.traverse(o => { if (o.userData.part === 'edge') o.visible = r.id === selected; }); }
  setRecesses(list.filter(r => r.recess && (r.depth || 0) > 0).map(r => recessBox(r, D.toLocal)));
  D.refreshPickables?.();
  D.requestRender();
}

/** The meshes that a click can hit (the faces and bodies of the slabs). */
export function slabMeshes() {
  const out = [];
  slabGroup.traverse(o => { if (o.isMesh && o.userData.part !== 'edge') out.push(o); });
  return out;
}

export function setSelected(id) {
  selected = id;
  slabGroup.traverse(o => { if (o.userData.part === 'edge') o.visible = o.parent?.userData.slabId === id; });
  D.requestRender();
}

function touch(r, redo = true) { D.markDirty(); if (redo) rebuildSlabs(); }

// ---------------------------------------------------------------------------
// Fitting to the face
// ---------------------------------------------------------------------------
export const fitting = () => !!fit;
export function startFit(id, m) {
  const r = rec(id); if (!r) return;
  fit = { id, mode: m, pts: [], normals: [] };
  D.setTool?.('select');
  D.setMsg(m === 4 ? 'Click the four corners of the block on the model: top-left, top-right, bottom-right, bottom-left.'
                   : 'Click the TOP-LEFT and then the TOP-RIGHT corner of where the block was taken.');
  renderPlacePane();
}
export function cancelFit() { fit = null; renderPlacePane(); }

/** A click while fitting: hit = { point (scene), normal (scene) }. */
export function fitClick(hit) {
  if (!fit || !hit?.point) return;
  const r = rec(fit.id); if (!r) { fit = null; return; }
  fit.pts.push(hit.point.clone()); fit.normals.push(hit.normal ? hit.normal.clone() : new THREE.Vector3(0, 0, 1));
  const need = fit.mode === 4 ? 4 : 2;
  if (fit.pts.length < need) { D.setMsg(`Corner ${fit.pts.length} of ${need} set.`); renderPlacePane(); return; }
  const toward = D.camera.position.clone().sub(fit.pts[0]);
  const f = fit.mode === 4 ? fitFourCorners(fit.pts, fit.normals, toward) : fitTwoCorners(fit.pts[0], fit.pts[1], fit.normals, toward, r.w || 20, r.h || 30);
  fit = null;
  if (!f) { D.toast('Could not fit: the clicks were on top of each other', 'bad'); renderPlacePane(); return; }
  r.p0 = D.toAbs(f.p0); r.normal = f.normal.toArray(); r.right = f.right.toArray();
  r.w = Math.round(f.w * 10) / 10; r.h = Math.round(f.h * 10) / 10; r.onSite = true;
  r.depth = r.depth ?? 0;
  D.logChange('Micromorphology', `${r.name}: fitted on the model (${r.w} × ${r.h} mm)`);
  touch(r); setSelected(r.id); renderPlacePane(); renderTab();
  D.setMsg(`Fitted ${r.name}. Use the depth slider and the recess box in the pane; size and turn can be changed by hand.`);
}

export function zoomToSlab(id) {
  const r = rec(id); if (!r || !placed(r)) return;
  const box = new THREE.Box3().setFromPoints(slabCorners(r, D.toLocal));
  box.expandByScalar(0.06);
  D.zoomToBox(box);
}

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------
export function addRecord(init = {}) {
  const r = { id: newId(), kind: init.kind || 'thin', name: init.name || `${({ section: 'Baulk section', petro: 'Thin section' })[init.kind] || 'Sample'} ${records().length + 1}`, anns: [], details: [], w: 63, h: 81, t: 5, depth: 0, recess: false, roll: 0,
              notes: '', pins: [], measures: [], ...init };
  micro().slabs.push(r); D.markDirty();
  return r;
}

export function removeRecord(id) {
  const m = micro(); m.slabs = m.slabs.filter(r => r.id !== id);
  images.delete(id); textures.get(id)?.dispose(); textures.delete(id);
  if (current === id) current = null; if (selected === id) selected = null;
  D.markDirty(); rebuildSlabs(); renderTab(); renderPlacePane();
}

/** Open the placement pane for a record (creating one when `id` is null). */
export function placeNew(init) { const r = addRecord(init); selected = r.id; D.openPane('microplace'); renderTab(); return r; }
export function openPlace(id) { selected = id; setSelected(id); D.openPane('microplace'); }

// ---------------------------------------------------------------------------
// The placement pane
// ---------------------------------------------------------------------------
export function renderPlacePane() {
  const root = document.getElementById('microplace-body');
  if (!root) return;
  const p = D.project();
  if (!p) { root.textContent = 'Open a project first.'; return; }
  const r = rec(selected);
  const list = records();
  const num = (k, label, step = 0.5, min = 0) => `<label class="mp-f">${label}<input type="number" data-k="${k}" step="${step}" min="${min}" value="${r[k] ?? ''}"></label>`;
  let body = `<div class="row"><select id="mp-pick"><option value="">Choose a sample…</option>${list.map(x => `<option value="${D.esc(x.id)}"${x.id === selected ? ' selected' : ''}>${D.esc(x.name)}${placed(x) ? ' ✓' : ''}</option>`).join('')}</select>
    <button id="mp-new">New sample…</button></div>`;
  if (r) {
    body += `<label class="mp-f">Name<input data-k="name" value="${D.esc(r.name)}"></label>
      <div class="row"><button id="mp-img">${r.image ? 'Replace picture…' : 'Import picture (JPG, PNG, TIFF)…'}</button><input type="file" id="mp-file" accept="image/*,.tif,.tiff" hidden></div>
      <div class="mp-sizes">${num('w', 'Width (mm)')}${num('h', 'Height (mm)')}${num('t', 'Thickness (mm)', 0.5, 0.5)}${num('roll', 'Turn (°)', 1, -360)}</div>
      <div class="small muted">Enter the size of the block, then fit it to the face: the size can be changed afterwards.</div>
      <div class="row"><button id="mp-fit2" class="${fit?.mode === 2 ? 'primary' : ''}" title="Click the top-left and top-right corners; the size you entered is used">Fit: 2 corners</button>
        <button id="mp-fit4" class="${fit?.mode === 4 ? 'primary' : ''}" title="Click all four corners; size and angle come from the clicks">Fit: 4 corners</button>
        ${fit ? '<button id="mp-fitx">Cancel</button>' : ''}</div>
      ${fit ? `<div class="small">Clicks so far: ${fit.pts.length} of ${fit.mode}. Click on the model's face (the End of Season model).</div>` : ''}
      <label class="mp-f">Depth: how far the block is pushed into the face <span id="mp-dv">${(r.depth || 0).toFixed(1)} mm</span>
        <input type="range" id="mp-depth" min="0" max="60" step="0.5" value="${r.depth || 0}"></label>
      <label class="small"><input type="checkbox" id="mp-recess" ${r.recess ? 'checked' : ''}> Recess: cut the model back where the block was taken</label>
      <label class="small"><input type="checkbox" id="mp-vis" ${r.onSite !== false ? 'checked' : ''}> Show on the site</label>
      <div class="row"><button id="mp-zoom" ${placed(r) ? '' : 'disabled'}>Zoom to it</button><button id="mp-open">Open in Micromorphology tab</button>
        <button id="mp-del" class="danger" title="Removes the record; the model files are untouched">Delete sample</button></div>
      ${placed(r) ? '' : '<div class="small muted">Not on the model yet.</div>'}`;
  } else body += '<div class="muted small">Choose a sample, or make a new one. A sample needs a name, its block size and (optionally) the picture of its thin section.</div>';
  root.innerHTML = body;
  const $ = (id) => root.querySelector('#' + id);
  $('mp-pick').onchange = (e) => { selected = e.target.value || null; setSelected(selected); renderPlacePane(); };
  $('mp-new').onclick = () => { const n = addRecord(); selected = n.id; renderPlacePane(); renderTab(); };
  if (!r) return;
  root.querySelectorAll('input[data-k]').forEach(i => {
    i.onchange = () => {
      const k = i.dataset.k;
      r[k] = i.type === 'number' ? (parseFloat(i.value) || 0) : i.value;
      if (k === 'w' || k === 'h') D.logChange('Micromorphology', `${r.name}: ${k === 'w' ? 'width' : 'height'} ${r[k]} mm`);
      touch(r); renderTab();
    };
  });
  $('mp-img').onclick = () => $('mp-file').click();
  $('mp-file').onchange = (e) => importImage(r.id, e.target.files[0]);
  $('mp-fit2').onclick = () => startFit(r.id, 2);
  $('mp-fit4').onclick = () => startFit(r.id, 4);
  $('mp-fitx')?.addEventListener('click', cancelFit);
  $('mp-depth').oninput = (e) => { r.depth = +e.target.value; $('mp-dv').textContent = `${r.depth.toFixed(1)} mm`; touch(r); };
  $('mp-recess').onchange = (e) => { r.recess = e.target.checked; D.logChange('Micromorphology', `${r.name}: recess ${r.recess ? 'on' : 'off'}`); touch(r); };
  $('mp-vis').onchange = (e) => { r.onSite = e.target.checked; touch(r); };
  $('mp-zoom').onclick = () => zoomToSlab(r.id);
  $('mp-open').onclick = () => openInTab(r.id);
  $('mp-del').onclick = () => { if (window.confirm(`Delete the sample “${r.name}” and its picture record? The model files are not touched.`)) removeRecord(r.id); };
}

/** Menu at the click when a slab is clicked in Identify. */
export function slabMenu(id, x, y) {
  const r = rec(id); if (!r) return;
  document.querySelectorAll('.mx-menu').forEach(m => m.remove());
  const m = document.createElement('div');
  m.className = 'mx-menu'; m.style.left = `${x}px`; m.style.top = `${y}px`;
  m.innerHTML = `<div class="muted small">${D.esc(r.name)}${r.context?.identifier ? ` · ${T.context} ${D.esc(r.context.identifier)}` : ''}</div>
    <button data-a="tab">Open in Micromorphology tab</button><button data-a="pane">Adjust fit, depth and recess…</button>
    <button data-a="zoom">Zoom to it</button>`;
  m.onclick = (e) => {
    const a = e.target.closest('button')?.dataset.a; if (!a) return;
    m.remove();
    if (a === 'tab') openInTab(id); if (a === 'pane') openPlace(id); if (a === 'zoom') zoomToSlab(id);
  };
  document.body.appendChild(m);
  const close = (e2) => { if (!m.contains(e2.target)) { m.remove(); document.removeEventListener('pointerdown', close, true); } };
  setTimeout(() => document.addEventListener('pointerdown', close, true));
}

// ---------------------------------------------------------------------------
// The Micromorphology tab
// ---------------------------------------------------------------------------
function buildTab() {
  const el = document.getElementById('micro');
  if (!el) return;
  el.innerHTML = `<div class="mi-list" id="mi-list"></div>
    <div class="mi-view"><canvas id="mi-canvas"></canvas>
      <div class="gal-tools">
        <button class="small-btn" data-mode="pan" title="Drag to move, wheel to zoom">Move</button>
        <button class="small-btn" data-mode="measure" title="Click two points: distance in mm">Measure</button>
        <button class="small-btn" data-mode="scale" title="Click the two ends of the scale bar in the picture, then enter its length">Set scale</button>
        <button class="small-btn" data-mode="pin" title="Click a spot and write a note about it">Note</button>
        <button class="small-btn" data-mode="poly" title="Draw a polygon on the picture (click the corners, double-click to finish): e.g. where {aContext} is">Polygon</button>
        <button class="small-btn" data-mode="line" title="Draw a line (click the points, double-click to finish): e.g. a boundary or a layer edge">Line</button>
        <button class="small-btn" data-mode="detail" title="Drag-free: click two opposite corners of the area to capture as a detailed view, with its own note. It is numbered on the layout and shown enlarged there">Detailed view</button>
        <button class="small-btn" data-mode="outline" id="mi-b-outline" title="Click the four corners of the block in the picture (top-left, top-right, bottom-right, bottom-left): only that part is drawn on the model">Block outline</button>
        <button class="small-btn" id="mi-reset">Reset view</button>
      </div>
      <div class="gal-hint small" id="mi-hint" hidden></div>
      <div class="gal-empty muted" id="mi-empty">Choose a record on the left, or add one.</div></div>
    <div class="mi-info" id="mi-info"></div>`;
  applyProfile(el);                 // built once, so its words are written as tokens ({aContext}) and filled, and filled again when the words change
  el.querySelectorAll('[data-mode]').forEach(b => { b.onclick = () => setMode(b.dataset.mode); });
  el.querySelector('#mi-reset').onclick = () => fitView();
  const cv = el.querySelector('#mi-canvas');
  let drag = null;
  cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }; };
  cv.onpointermove = (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (drag.moved && mode === 'pan') { view.x = drag.vx + dx; view.y = drag.vy + dy; draw(); }
  };
  cv.onpointerup = (e) => {
    const d = drag; drag = null;
    if (!d || d.moved) return;
    const b = cv.getBoundingClientRect();
    clickImage((e.clientX - b.left - view.x) / view.s, (e.clientY - b.top - view.y) / view.s);
  };
  cv.ondblclick = () => finishAnn();
  window.addEventListener('keydown', (e) => {
    if (el.hidden || (mode !== 'poly' && mode !== 'line' && mode !== 'outline')) return;
    if (e.target.closest?.('input,textarea')) return;
    if (e.key === 'Enter') finishAnn(); if (e.key === 'Escape') { tmp = []; setMode('pan'); }
  });
  cv.onwheel = (e) => {
    e.preventDefault();
    const b = cv.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top, k = Math.exp(-e.deltaY * 0.0015);
    view.x = mx - (mx - view.x) * k; view.y = my - (my - view.y) * k; view.s *= k; draw();
  };
  new ResizeObserver(() => { sizeCanvas(); draw(); }).observe(cv.parentElement);
}

function syncKind() { const b = document.getElementById('mi-b-outline'); if (b) b.hidden = kindView !== 'thin'; const pl = document.getElementById('btn-micro-place'); if (pl) pl.hidden = false; }

export function showMicroTab(on) {
  const el = document.getElementById('micro');
  if (!el) return;
  el.hidden = !on;
  if (on) { renderTab(); loadDb(); syncKind(); sizeCanvas(); if (current) openSample(current); }
}

export function openInTab(id) {
  current = id;
  document.querySelector('.tab[data-tab="micro"]')?.click();
  setTimeout(() => openSample(id), 50);
}

// The sample list has two sources, merged: the database (if it has a sample table) and every table the person linked as "samples"
// (Project -> Data -> Tables, or the button below). A row is never dropped; one that finds no context is listed without one.
const linkCtx = () => ({ project: () => D.project(), markDirty: () => D.markDirty(), trenches: () => D.trenches(), contextsOf: (t) => D.contextsOf(t), addTables });
async function loadDb(force = false) {
  if (dbList && !force) return dbList;
  try { dbList = await D.api.micromorph(D.project()?.noCrs ? 'none' : (D.project()?.crs || 32635)); /* 'none': no coordinate system, shapes as stored */ } catch (e) { dbList = { samples: [], note: e.message }; }
  const linked = (D.project()?.links || []).some(l => l.kind === 'sample');
  if (linked) {
    try { dbList = { ...dbList, samples: [...(dbList.samples || []), ...recordsOfKind(D.project(), 'sample', await loadContexts(linkCtx()))] }; } catch (e) { dbList.note = ((dbList.note || '') + ' ' + e.message).trim(); }
    if ((dbList.note || '').startsWith('No table with micromorph')) dbList.note = '';     // the person linked a table: the missing database table is not news
  }
  renderTab(); return dbList;
}

async function thumbOf(r) {
  if (thumbs.has(r.id)) return thumbs.get(r.id);
  const c = await getImage(r); if (!c) return null;
  const t = document.createElement('canvas'), k = 90 / Math.max(c.width, c.height);
  t.width = Math.round(c.width * k); t.height = Math.round(c.height * k);
  t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
  const u = t.toDataURL('image/jpeg', 0.7); thumbs.set(r.id, u); return u;
}

export async function renderTab() {
  const list = document.getElementById('mi-list');
  if (!list || !D.project()) return;
  const have = new Set(records().map(r => r.sample).filter(Boolean));
  const dbOnly = kindView === 'thin' ? (dbList?.samples || []).filter(s => !have.has(s.uuid)) : [];
  const items = await Promise.all(ofKind().map(async r => {
    const t = await thumbOf(r);
    return `<div class="gal-item${r.id === current ? ' on' : ''}" data-id="${D.esc(r.id)}">
      ${t ? `<img src="${t}" alt="" class="mi-th">` : '<span class="mi-th muted small">no picture</span>'}
      <div><b>${D.esc(r.name)}</b><div class="small muted">${[r.context?.trench && `trench ${r.context.trench}`, r.context?.identifier && `${T.context} ${r.context.identifier}`, placed(r) && 'on model'].filter(Boolean).map(D.esc).join(' · ') || '&nbsp;'}</div></div></div>`;
  }));
  list.innerHTML = `<div class="row mi-kind">${Object.entries(KINDS).map(([k, v]) => `<button class="small-btn${kindView === k ? ' active' : ''}" data-kind="${k}" title="${D.esc(v.hint)}">${v.tab}</button>`).join('')}</div>
    <div class="row"><button id="mi-add">${KINDS[kindView].add}</button>${kindView === 'thin' ? '<button id="mi-link" title="Link a table of samples (CSV, Excel, DBF) so they are listed here and found on the models">Link a table…</button><button id="mi-reload" title="Read the sample list again (database and linked tables)">↻</button>' : ''}</div>
    ${kindView === 'thin' && !(D.project()?.links || []).some(l => l.kind === 'sample') && !(dbList?.samples || []).length ? `<div class="small" style="border:1px dashed var(--border,#999);padding:6px;margin:4px 0"><b>Link your samples.</b> Have a spreadsheet of samples? Link it and each one is listed here, tied to its ${T.context}, and can be put on the model. Your files are not changed. <button id="mi-link2" class="small-btn">Link a table…</button></div>` : ''}
    ${kindView === 'thin' && dbList?.note ? `<div class="small muted">${D.esc(dbList.note)}</div>` : ''}
    ${items.join('') || `<div class="muted small">No ${KINDS[kindView].none} in this project yet.</div>`}
    ${dbOnly.length ? `<h4 class="small">In the database, not added yet (${dbOnly.length})</h4>${dbOnly.map(s => `<div class="gal-item db" data-db="${D.esc(s.uuid)}"><div><b>${D.esc(s.name || s.uuid)}</b><div class="small muted">${[s.context?.trench && `trench ${s.context.trench}`, s.context?.identifier && `${T.context} ${s.context.identifier}`].filter(Boolean).map(D.esc).join(' · ') || '&nbsp;'}</div></div></div>`).join('')}` : ''}`;
  list.querySelectorAll('[data-kind]').forEach(b => { b.onclick = () => { kindView = b.dataset.kind; current = null; viewImg = null; renderTab(); renderInfo(); document.getElementById('mi-empty').hidden = false; draw(); syncKind(); }; });
  list.querySelector('#mi-add').onclick = () => { const r = addRecord({ kind: kindView }); openSample(r.id); renderTab(); };
  list.querySelector('#mi-reload')?.addEventListener('click', () => loadDb(true));
  list.querySelectorAll('#mi-link, #mi-link2').forEach(b => b.addEventListener('click', () => openLinkDialog(linkCtx(), { kind: 'sample', onDone: () => loadDb(true) })));
  list.querySelectorAll('.gal-item[data-id]').forEach(i => { i.onclick = () => openSample(i.dataset.id); });
  list.querySelectorAll('.gal-item[data-db]').forEach(i => {
    i.onclick = () => {
      const s = dbOnly.find(x => x.uuid === i.dataset.db);
      const r = addRecord({ name: s.name || s.uuid, sample: s.uuid, context: s.context || null, dbFields: s.fields || {} });
      D.logChange('Micromorphology', `${r.name}: added from the database`); openSample(r.id); renderTab();
    };
  });
}

async function openSample(id) {
  current = id; selected = id; selAnn = -1;
  const r = rec(id);
  if (r && !r.trench && r.context?.trench) r.trench = r.context.trench;
  if (r && (r.kind || 'thin') !== kindView) { kindView = r.kind || 'thin'; renderTab(); }
  syncKind();
  document.querySelectorAll('#mi-list .gal-item').forEach(i => i.classList.toggle('on', i.dataset.id === id));
  document.getElementById('mi-empty').hidden = !!r;
  viewImg = r ? await getImage(r) : null;
  renderInfo(); sizeCanvas(); fitView();
}

function renderInfo() {
  const el = document.getElementById('mi-info'); const r = rec(current);
  if (!el) return;
  if (!r) { el.innerHTML = ''; return; }
  const sc = scaleOf(r);
  const fields = Object.entries(r.dbFields || {}).filter(([, v]) => v != null && v !== '');
  el.innerHTML = `<label class="mp-f">Name<input id="mi-name" value="${D.esc(r.name)}"></label>
    <div class="row"><button id="mi-img">${r.image ? 'Replace picture…' : 'Import picture (JPG, PNG, TIFF)…'}</button><input type="file" id="mi-file" accept="image/*,.tif,.tiff" hidden></div>
    <label class="mp-f">Trench<select id="mi-trench"><option value="">(choose the trench)</option>${trenchChoices(r).map(t => `<option${t === r.trench ? ' selected' : ''}>${D.esc(t)}</option>`).join('')}</select></label>
    <div class="small muted">${kindOfRec(r).tab}: ${r.kind === 'section' ? `draw polygons for the ${T.contexts} and lines where the layers change; polygons are linked to ${T.aContext} of the trench above.` : r.kind === 'petro' ? 'draw polygons round inclusions or fabric areas, lines where they change, and add notes and measurements.' : 'notes, measurements and polygons on the picture; the block can be placed on the model.'}</div>
    ${r.context ? `<div class="mi-ctx"><b>${T.Context}</b> ${D.esc(r.context.identifier || '')} <span class="muted">${D.esc(r.context.title || '')}</span>
       <div class="small muted">${[r.context.trench && `trench ${r.context.trench}`, r.context.model_key].filter(Boolean).map(D.esc).join(' · ')}</div>
       <button class="small-btn" id="mi-ctx-show">Show the ${T.context} on site</button></div>` : (isSection(r) ? '' : `<div class="small muted">No ${T.context} linked (a sample from the database is linked automatically).</div>`)}
    ${fields.length ? `<table class="small mi-tab">${fields.map(([k, v]) => `<tr><th>${D.esc(k)}</th><td>${D.esc(String(v))}</td></tr>`).join('')}</table>` : ''}
    <div class="small">Scale: ${sc ? `${(1 / sc.pxPerMm).toFixed(3)} mm per pixel <span class="muted">(${sc.how})</span>` : '<span class="muted">not set (none in the file): use Set scale on the scale bar, or fit the block to the model</span>'}</div>
    <label class="mp-f">Notes<textarea id="mi-notes" rows="5">${D.esc(r.notes || '')}</textarea></label>
    <div><b class="small">Pinned notes</b>${(r.pins || []).map((p, i) => `<div class="mi-pin"><span>${i + 1}</span><input data-pin="${i}" value="${D.esc(p.text || '')}" placeholder="Note…"><button data-pdel="${i}" class="small-btn">×</button></div>`).join('') || '<div class="small muted">Use Note, then click the picture.</div>'}</div>
    <div><b class="small">Measurements</b>${(r.measures || []).map((m, i) => `<div class="mi-pin"><span>${i + 1}</span><span>${fmtLen(r, m)}</span><button data-mdel="${i}" class="small-btn">×</button></div>`).join('') || '<div class="small muted">Use Measure, then click two points.</div>'}</div>
    ${annHTML(r)}
    ${detailsHTML(r)}
    <div><b class="small">Layout</b>
      <label class="small"><input type="checkbox" id="mi-lay-list" ${r.layoutList === false ? '' : 'checked'}> List the numbered notes beside the picture</label>
      <label class="small"><input type="checkbox" id="mi-lay-ins" ${r.layoutInsets === false ? '' : 'checked'}> Show the detailed views enlarged below it</label>
      <div class="row"><button id="mi-lay-save" ${viewImg ? '' : 'disabled'}>Save layout image</button><button id="mi-img-save" class="small-btn" ${viewImg ? '' : 'disabled'} title="The picture with its polygons, lines and numbers, nothing else">Picture only</button></div></div>
    <div class="row">${isSection(r) ? '' : `<button id="mi-place">${placed(r) ? 'Adjust on the model…' : 'Place on the model…'}</button>`}<button id="mi-del" class="danger">Delete ${kindOfRec(r).one}</button></div>`;
  const $ = (i) => el.querySelector('#' + i);
  $('mi-name').onchange = (e) => { r.name = e.target.value; D.markDirty(); renderTab(); };
  $('mi-img').onclick = () => $('mi-file').click();
  $('mi-file').onchange = async (e) => { await importImage(r.id, e.target.files[0]); openSample(r.id); };
  $('mi-notes').onchange = (e) => { r.notes = e.target.value; D.markDirty(); };
  $('mi-place')?.addEventListener('click', () => openPlace(r.id));
  bindAnn(el, r);
  $('mi-trench').onchange = (e) => { r.trench = e.target.value || undefined; D.markDirty(); renderInfo(); renderTab(); };
  $('mi-lay-list').onchange = (e) => { r.layoutList = e.target.checked; D.markDirty(); };
  $('mi-lay-ins').onchange = (e) => { r.layoutInsets = e.target.checked; D.markDirty(); };
  $('mi-lay-save').onclick = () => saveLayout(r, true);
  $('mi-img-save').onclick = () => saveLayout(r, false);
  bindDetails(el, r);
  $('mi-del').onclick = () => { if (window.confirm(`Delete the sample “${r.name}”? The model files are not touched.`)) removeRecord(r.id); };
  $('mi-ctx-show')?.addEventListener('click', () => D.showContext?.(r.context));
  el.querySelectorAll('[data-pin]').forEach(i => { i.onchange = () => { r.pins[+i.dataset.pin].text = i.value; D.markDirty(); draw(); }; });
  el.querySelectorAll('[data-pdel]').forEach(b => { b.onclick = () => { r.pins.splice(+b.dataset.pdel, 1); D.markDirty(); renderInfo(); draw(); }; });
  el.querySelectorAll('[data-mdel]').forEach(b => { b.onclick = () => { r.measures.splice(+b.dataset.mdel, 1); D.markDirty(); renderInfo(); draw(); }; });
}

// ---- annotations: polygons and lines on the picture, linked to contexts ----
const ANN_COL = ['#e63946', '#2a9d8f', '#e9c46a', '#457b9d', '#9b5de5', '#f4a261', '#06d6a0', '#ef476f'];
const annColour = (a, i) => a.type === 'line' ? '#ffb703' : a.micro ? '#ffffff' : ANN_COL[(a.context ? [...String(a.context)].reduce((h, c) => h + c.charCodeAt(0), 0) : i) % ANN_COL.length];
function finishAnn() {
  const r = rec(current); if (!r || (mode !== 'poly' && mode !== 'line')) return;
  const pts = tmp.filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1e-4);
  if (pts.length < (mode === 'poly' ? 3 : 2)) { tmp = []; draw(); return; }
  (r.anns ||= []).push({ type: mode, pts, label: '', context: '', micro: false, notes: '' });   // only polygons are linked to a context: a line only divides
  selAnn = r.anns.length - 1; tmp = []; D.markDirty();
  D.logChange('Micromorphology', `${r.name}: ${mode === 'poly' ? 'polygon' : 'line'} drawn`);
  setMode('pan'); renderInfo(); draw();
  setTimeout(() => document.querySelector('#mi-info [data-ak="label"]')?.focus(), 30);
}
function hitAnn(r, fx, fy) {
  const W = r.imgW || 1, H = r.imgH || 1, tol = 6 / view.s;
  for (let i = (r.anns || []).length - 1; i >= 0; i--) {
    const a = r.anns[i], P = a.pts.map(([x, y]) => [x * W, y * H]), px = fx * W, py = fy * H;
    for (let k = 0; k + 1 < P.length + (a.type === 'poly' ? 1 : 0); k++) {
      const [x1, y1] = P[k], [x2, y2] = P[(k + 1) % P.length], dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
      if (Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)) <= tol) return i;
    }
    if (a.type === 'poly') { let c = false; for (let k = 0, j = P.length - 1; k < P.length; j = k++) { const [xi, yi] = P[k], [xj, yj] = P[j]; if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) c = !c; } if (c) return i; }
  }
  return -1;
}
// Contexts of a trench come from the database's context table for that trench (not from the model list).
const ctxCache = new Map();                                   // trench -> [{ uuid, identifier, title }] once loaded
const trenchChoices = (r) => { const t = (D.trenches?.() || []).slice(); if (r?.trench && !t.includes(r.trench)) t.push(r.trench); return t; };
function ensureCtx(trench) {
  if (!trench || ctxCache.has(trench) || !D.contextsOf) return;
  ctxCache.set(trench, null);
  D.contextsOf(trench).then(list => { ctxCache.set(trench, (list || []).slice().sort((a, b) => String(a.identifier).localeCompare(String(b.identifier), undefined, { numeric: true }))); renderInfo(); }).catch(() => ctxCache.set(trench, []));
}
const ctxKey = (r, c) => `${r.trench}/${c.identifier}`;
function annHTML(r) {
  ensureCtx(r.trench);
  const list = r.trench ? ctxCache.get(r.trench) : null;
  const rows = (r.anns || []).map((a, i) => {
    const poly = a.type === 'poly';
    const ctxField = !poly ? `<span class="small muted">A line only divides where a change is seen: it is not linked to ${T.aContext}.</span>`
      : !r.trench ? `<span class="small muted">Choose the trench above to pick ${T.aContext}.</span>`
      : !list ? `<span class="small muted">Loading the trench’s ${T.contexts}…</span>`
      : `<select data-ak="context"><option value="">(no ${T.context})</option>${list.map(c => `<option value="${D.esc(ctxKey(r, c))}"${ctxKey(r, c) === a.context ? ' selected' : ''}>${D.esc(c.identifier)}${c.title ? ` · ${D.esc(String(c.title).slice(0, 40))}` : ''}</option>`).join('')}${a.context && !list.some(c => ctxKey(r, c) === a.context) ? `<option value="${D.esc(a.context)}" selected>${D.esc(a.context)}</option>` : ''}</select>`;
    return `<div class="rg${i === selAnn ? ' on' : ''}" data-ai="${i}">
    <div class="rg-head"><span class="ann-chip" style="background:${a.micro && poly ? '#fff' : annColour(a, i)};border:1px solid #555"></span><b>${poly ? 'Polygon' : 'Line'} ${i + 1}</b>
      ${poly && a.context ? `<span class="small muted">${T.context} ${D.esc(a.context)}</span>` : ''}${poly && a.micro ? '<span class="small muted">micro-context</span>' : ''}</div>
    <div class="row"><input data-ak="label" value="${D.esc(a.label || '')}" placeholder="${poly ? 'Label, e.g. burnt floor' : 'Label, e.g. change of fill'}">${ctxField}</div>
    ${poly ? `<label class="small"><input type="checkbox" data-ak="micro" ${a.micro ? 'checked' : ''}> A small micro-context not seen in excavation</label>` : ''}
    <textarea data-ak="notes" rows="2" placeholder="Observations…">${D.esc(a.notes || '')}</textarea>
    <div class="row">${poly ? `<button class="small-btn an-show" ${a.context ? '' : 'disabled'}>Show the ${T.context} on site</button>` : ''}<button class="small-btn an-del danger">Delete</button></div></div>`;
  }).join('');
  return `<div><b class="small">Polygons and lines</b>
    ${rows || `<div class="small muted">Use Polygon (links to ${T.aContext}) or Line (divides), then click the picture.</div>`}</div>`;
}
function detailsHTML(r) {
  const rows = (r.details || []).map((d, i) => `<div class="rg" data-di="${i}"><div class="rg-head"><b>Detail ${i + 1}</b></div>
    <textarea data-dk="text" rows="2" placeholder="What this area shows…">${D.esc(d.text || '')}</textarea>
    <div class="row"><button class="small-btn de-zoom">Zoom here</button><button class="small-btn de-del danger">Delete</button></div></div>`).join('');
  return `<div><b class="small">Detailed views</b>${rows || '<div class="small muted">Detailed view: click two opposite corners of an area to capture it with a note.</div>'}</div>`;
}
function bindDetails(el, r) {
  el.querySelectorAll('[data-di]').forEach(d => {
    const i = +d.dataset.di, x = r.details[i];
    d.querySelector('[data-dk=text]').oninput = (e) => { x.text = e.target.value; D.markDirty(); };
    d.querySelector('.de-del').onclick = () => { r.details.splice(i, 1); D.markDirty(); renderInfo(); draw(); };
    d.querySelector('.de-zoom').onclick = () => {
      const cv = document.getElementById('mi-canvas'); if (!cv || !viewImg) return;
      const W = cv.width / (window.devicePixelRatio || 1), H = cv.height / (window.devicePixelRatio || 1);
      const rw = Math.abs(x.x1 - x.x0) * viewImg.width, rh = Math.abs(x.y1 - x.y0) * viewImg.height;
      view.s = Math.min(W / rw, H / rh) * 0.9;
      view.x = W / 2 - ((x.x0 + x.x1) / 2) * viewImg.width * view.s; view.y = H / 2 - ((x.y0 + x.y1) / 2) * viewImg.height * view.s; draw();
    };
  });
}
/** Build the layout (or just the drawn picture) and download it as a PNG. */
function layoutCanvas(r, full) {
  return buildLayout(r, viewImg, { list: full && r.layoutList !== false, insets: full && r.layoutInsets !== false, title: full, colourOf: annColour, scale: scaleOf(r), trench: r.trench || r.context?.trench || '' });
}
function saveLayout(r, full) {
  if (!viewImg) return;
  const c = layoutCanvas(r, full), name = `${String(r.name || 'section').replace(/[^\w-]+/g, '_')}_${full ? 'layout' : 'picture'}.png`;
  c.toBlob((b) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    D.toast?.(`Saved ${name}`);
  }, 'image/png');
  D.logChange('Sections', `${r.name}: ${full ? 'layout image' : 'picture with drawings'} saved`);
}
function bindAnn(el, r) {
  el.querySelectorAll('[data-ai]').forEach(d => {
    const i = +d.dataset.ai, a = r.anns[i];
    d.onclick = (e) => { if (!e.target.closest('input,textarea,button') && selAnn !== i) { selAnn = i; renderInfo(); draw(); } };
    d.querySelectorAll('[data-ak]').forEach(inp => {
      // no re-render on a text change: it would swallow the click on the next field
      inp.onchange = () => { a[inp.dataset.ak] = inp.type === 'checkbox' ? inp.checked : inp.value; D.markDirty(); draw(); if (inp.type === 'checkbox') renderInfo(); else { const sb = d.querySelector('.an-show'); if (sb) sb.disabled = !a.context; } };
      if (inp.type !== 'checkbox') inp.oninput = () => { a[inp.dataset.ak] = inp.value; D.markDirty(); };
    });
    d.querySelector('.an-del').onclick = () => { r.anns.splice(i, 1); selAnn = -1; D.markDirty(); renderInfo(); draw(); };
    const sb = d.querySelector('.an-show'); if (sb) sb.onclick = () => D.showContext?.({ model_key: a.context, identifier: String(a.context).split('/').pop() });
  });
}

// ---- scale, measuring, drawing the picture -------------------------------
/** Pixels per millimetre: from a scale bar, or from the block's width on the model. */
export function scaleOf(r) {
  if (r.pxPerMm > 0) return { pxPerMm: r.pxPerMm, how: 'from the scale bar' };
  const fs = r.fileScale;
  if (fs?.geo?.pxPerMm > 0 && r.imgW) return { pxPerMm: fs.geo.pxPerMm, how: fs.geo.how };
  if (r.imgW && r.w > 0 && !isSection(r)) {                  // block width only means something for a thin-section block
    const o = r.outline?.length === 4 ? r.outline : [[0, 0], [1, 0], [1, 1], [0, 1]];
    const wpx = Math.hypot((o[1][0] - o[0][0]) * r.imgW, (o[1][1] - o[0][1]) * r.imgH);
    if (wpx > 0) return { pxPerMm: wpx / r.w, how: 'from the block width and its outline' };
  }
  if (fs?.dpi?.pxPerMm > 0 && r.imgW) return { pxPerMm: fs.dpi.pxPerMm, how: fs.dpi.how };
  return null;
}
const fmtLen = (r, m) => {
  const px = Math.hypot((m.b[0] - m.a[0]) * r.imgW, (m.b[1] - m.a[1]) * r.imgH), s = scaleOf(r);
  return s ? `${(px / s.pxPerMm).toFixed(2)} mm` : `${Math.round(px)} px (no scale)`;
};

function sizeCanvas() {
  const cv = document.getElementById('mi-canvas'); if (!cv || !cv.parentElement) return;
  const b = cv.parentElement.getBoundingClientRect(), d = window.devicePixelRatio || 1;
  cv.width = Math.max(10, b.width * d); cv.height = Math.max(10, b.height * d);
  cv.style.width = `${b.width}px`; cv.style.height = `${b.height}px`;
}
function fitView() {
  const cv = document.getElementById('mi-canvas'); const r = rec(current);
  if (!cv || !viewImg || !r) { draw(); return; }
  const W = cv.width / (window.devicePixelRatio || 1), H = cv.height / (window.devicePixelRatio || 1);
  view.s = Math.min(W / viewImg.width, H / viewImg.height) * 0.95;
  view.x = (W - viewImg.width * view.s) / 2; view.y = (H - viewImg.height * view.s) / 2;
  draw();
}
function setMode(m) {
  mode = m; tmp = [];
  document.querySelectorAll('#micro [data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
  const h = document.getElementById('mi-hint');
  const t = { measure: 'Click two points to measure.', scale: 'Click the two ends of the scale bar.', pin: 'Click the spot to write a note about.', detail: 'Click two opposite corners of the area to capture as a detailed view.', outline: 'Click the block’s four corners: top-left, top-right, bottom-right, bottom-left.', poly: 'Click the corners of the polygon; double-click (or Enter) to finish; Esc cancels.', line: 'Click the points of the line; double-click (or Enter) to finish; Esc cancels.' }[m];
  h.hidden = !t; h.textContent = t || '';
  draw();
}
function clickImage(x, y) {
  const r = rec(current); if (!r || !viewImg) return;
  const fx = x / viewImg.width, fy = y / viewImg.height;
  if (mode === 'pan') { const i = hitAnn(r, fx, fy); if (i !== selAnn) { selAnn = i; renderInfo(); draw(); } return; }
  if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return;
  if (mode === 'poly' || mode === 'line') { tmp.push([fx, fy]); draw(); return; }
  tmp.push([fx, fy]);
  if (mode === 'detail' && tmp.length === 2) { (r.details ||= []).push({ x0: tmp[0][0], y0: tmp[0][1], x1: tmp[1][0], y1: tmp[1][1], text: '' }); tmp = []; D.markDirty(); D.logChange('Sections', `${r.name}: detailed view added`); setMode('pan'); renderInfo(); setTimeout(() => document.querySelector(`#mi-info [data-di="${r.details.length - 1}"] textarea`)?.focus(), 30); }
  if (mode === 'pin') { (r.pins ||= []).push({ x: fx, y: fy, text: '' }); tmp = []; D.markDirty(); renderInfo(); setTimeout(() => document.querySelector(`#mi-info [data-pin="${r.pins.length - 1}"]`)?.focus(), 30); }
  if (mode === 'measure' && tmp.length === 2) { (r.measures ||= []).push({ a: tmp[0], b: tmp[1] }); tmp = []; D.markDirty(); renderInfo(); }
  if (mode === 'scale' && tmp.length === 2) {
    const px = Math.hypot((tmp[1][0] - tmp[0][0]) * r.imgW, (tmp[1][1] - tmp[0][1]) * r.imgH);
    const v = parseFloat(window.prompt('How long is this scale bar, in millimetres?', '10'));
    if (v > 0) { r.pxPerMm = px / v; D.logChange('Micromorphology', `${r.name}: scale set (${v} mm bar)`); D.markDirty(); }
    tmp = []; setMode('pan'); renderInfo();
  }
  if (mode === 'outline' && tmp.length === 4) { r.outline = tmp.slice(); tmp = []; D.markDirty(); D.logChange('Micromorphology', `${r.name}: block outline set`); setMode('pan'); rebuildSlabs(); renderInfo(); }
  draw();
}
function draw() {
  const cv = document.getElementById('mi-canvas'); if (!cv) return;
  const ctx = cv.getContext('2d'), d = window.devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
  const r = rec(current);
  if (!r || !viewImg) {
    if (r) { ctx.fillStyle = '#888'; ctx.font = `${14 * d}px sans-serif`; ctx.fillText('No picture yet: use “Import picture” on the right.', 20 * d, 30 * d); }
    return;
  }
  ctx.setTransform(d * view.s, 0, 0, d * view.s, d * view.x, d * view.y);
  ctx.drawImage(viewImg, 0, 0);
  const W = viewImg.width, H = viewImg.height, lw = 2 / view.s;
  const o = r.outline?.length === 4 ? r.outline : null;
  if (o) { ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = lw; ctx.setLineDash([8 / view.s, 5 / view.s]); ctx.beginPath(); o.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x * W, y * H)); ctx.closePath(); ctx.stroke(); ctx.setLineDash([]); }
  ctx.lineWidth = lw; ctx.font = `${13 / view.s}px sans-serif`;
  for (const m of r.measures || []) {
    ctx.strokeStyle = '#2bd1ff'; ctx.beginPath(); ctx.moveTo(m.a[0] * W, m.a[1] * H); ctx.lineTo(m.b[0] * W, m.b[1] * H); ctx.stroke();
    ctx.fillStyle = '#2bd1ff'; ctx.fillText(fmtLen(r, m), ((m.a[0] + m.b[0]) / 2) * W + 4 / view.s, ((m.a[1] + m.b[1]) / 2) * H - 4 / view.s);
  }
  (r.anns || []).forEach((a, i) => {
    const col = annColour(a, i), P = a.pts.map(([x, y]) => [x * W, y * H]);
    ctx.beginPath(); P.forEach(([x, y], k) => ctx[k ? 'lineTo' : 'moveTo'](x, y)); if (a.type === 'poly') ctx.closePath();
    if (a.type === 'poly') { ctx.globalAlpha = i === selAnn ? 0.4 : 0.25; ctx.fillStyle = col; ctx.fill(); ctx.globalAlpha = 1; }
    ctx.strokeStyle = col; ctx.lineWidth = (i === selAnn ? 4 : 2.5) / view.s; ctx.setLineDash(a.micro ? [6 / view.s, 4 / view.s] : []); ctx.stroke(); ctx.setLineDash([]);
    const t = [a.label, a.context && `(${a.context})`].filter(Boolean).join(' ');
    if (t) { ctx.font = `${13 / view.s}px sans-serif`; const [lx, ly] = P[0]; ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(lx, ly - 16 / view.s, ctx.measureText(t).width + 6 / view.s, 16 / view.s); ctx.fillStyle = '#fff'; ctx.fillText(t, lx + 3 / view.s, ly - 4 / view.s); }
  });
  (r.details || []).forEach((d, i) => { const x = Math.min(d.x0, d.x1) * W, y = Math.min(d.y0, d.y1) * H, w = Math.abs(d.x1 - d.x0) * W, h = Math.abs(d.y1 - d.y0) * H; ctx.strokeStyle = '#fff'; ctx.lineWidth = 4 / view.s; ctx.strokeRect(x, y, w, h); ctx.strokeStyle = '#1d3557'; ctx.lineWidth = 2 / view.s; ctx.setLineDash([6 / view.s, 4 / view.s]); ctx.strokeRect(x, y, w, h); ctx.setLineDash([]); ctx.fillStyle = '#1d3557'; ctx.font = `bold ${13 / view.s}px sans-serif`; ctx.fillText(`Detail ${i + 1}`, x + 3 / view.s, y - 4 / view.s); });
  if (tmp.length === 1 && mode === 'detail') { ctx.fillStyle = '#ffd23f'; ctx.beginPath(); ctx.arc(tmp[0][0] * W, tmp[0][1] * H, 5 / view.s, 0, 7); ctx.fill(); }
  if (tmp.length && (mode === 'poly' || mode === 'line')) { ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 2 / view.s; ctx.beginPath(); tmp.forEach(([x, y], k) => ctx[k ? 'lineTo' : 'moveTo'](x * W, y * H)); ctx.stroke(); }
  (r.pins || []).forEach((p, i) => { ctx.fillStyle = '#ff5a3c'; ctx.beginPath(); ctx.arc(p.x * W, p.y * H, 6 / view.s, 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillText(String(i + 1), p.x * W + 8 / view.s, p.y * H - 8 / view.s); });
  ctx.fillStyle = '#ffd23f'; for (const [x, y] of tmp) { ctx.beginPath(); ctx.arc(x * W, y * H, 5 / view.s, 0, 7); ctx.fill(); }
}

export const __micro = { buildLayoutFor: (id, full = true) => layoutCanvas(rec(id), full), setKind: (k) => { kindView = k; },  finishAnn, setMode, get kind() { return kindView; }, zoomToSlab, records, scaleOf, addRecord, importImage, get fit() { return fit; }, get current() { return current; }, slabMeshes, openInTab };
