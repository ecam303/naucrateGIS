// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Architecture tab: a gallery of 3D architectural reconstructions, laid out like the Objects tab.
//
//   left   the reconstructions, grouped Island → Trench / Building, with a picture each;
//   middle a viewer (archview.js) showing the chosen reconstruction(s), with or without the End
//          of Season (EoS) model of the trench, the Structure / architectural polygons, and the
//          segments painted on the EoS model;
//   right  details of the reconstruction, the polygons and their attributes, and the segments
//          (phase, reconstruction event, notes).
//
// Reconstructions are interpretations, so they are kept apart from the recorded data: ordinary
// project models (already in the site's coordinates, e.g. "Phase I_Final.dae") that are marked
// as reconstructions here. Everything about them is a record in the project (project.architecture);
// the model files and the database are never changed. See archview.js for how segments work.

import * as THREE from 'three';
import { ArchView } from './archview.js';
import { layout as harrisLayout, reduce as harrisReduce } from './harris.js';
import * as RECON from './recon.js';
import * as ASSETS from './assets.js';
import { endTrace, endPlace, removeElement, removeElements, chosenSet, removeBuild, selectElementId, buildSection, bindBuild, showBuild, undoBuild, canUndoBuild, redoBuild, canRedoBuild, buildState, selectBuildId, removeOpening, openingsAt, endSlice } from './reconbuild.js';

import { T, TW } from './profile.js';                       // the words of this project (context, find, sub-unit)
let D = null;
let view = null;
const thumbs = new Map();          // model path -> data URL of its picture
let thumbRenderer = null;
let cur = null;                    // path of the reconstruction chosen in the list
const viewOn = new Set();          // paths shown in the viewer
let activeRegion = -1;
let adding = false;
const openGroups = new Set();
const polyCache = new Map();       // layer key -> features
const flags = { recon: true, eos: true, segs: true, polys: true, build: false };
let selKind = 'model';            // what the left list highlights: 'model' (a reconstruction model) or 'build' (a reconstruction made here)
let polyFeat = [];                 // features shown in the right-hand list
const phaseSel = new Map();        // trench -> Set of phases ticked in the left list (empty = show everything)
let eosFade = 0.12;                // how visible the EoS model stays behind the ticked phases
let sub = 'models';               // Architecture sub-tab: 'models' (reconstructions + segments) | 'build' (create a reconstruction) | 'harris'
let matrixOn = false;              // the architectural Harris matrix is shown over the viewer
const ctxCache = new Map();        // trench -> contexts of the database (for linking segments to Structures)
const REL = { later: 'is later than', abuts: 'abuts (butts against)', cuts: 'cuts / removes', fills: 'fills / blocks', same: 'is contemporary with (bonded)' };
const PHASE_COLOURS = ['#e63946', '#2a9d8f', '#e9c46a', '#457b9d', '#9b5de5', '#f4a261', '#06d6a0', '#8d6e63', '#ef476f', '#118ab2'];

export function initArchitecture(deps) {
  D = deps;
  D.manager.addEventListener('built', (e) => {
    if (isArch(e.rec.path)) thumbLater(e.rec.path);
    if (view && wanted().has(e.rec.path)) syncSoon();
  });
}
export function resetArchitecture() { pickTrench = ''; curEos = ''; eosAdding = false; eosMulti = false; siteBoxOn = false; document.getElementById('av-sitebox')?.remove(); thumbs.clear(); viewOn.clear(); cur = null; activeRegion = -1; phaseSel.clear(); ctxCache.clear(); sub = 'models'; matrixOn = false; spaceFrom = null; polyCache.clear(); view?.cache.clear(); view?.setModels([], []); }

const items = () => (D.project()?.architecture?.items) || {};
export const archItems = items;
/** The colour the Architecture tab gave a phase of this name, if it has one (so a phase looks the same in both). */
export const knownPhaseColour = (p) => D?.project()?.architecture?.phaseColors?.[p] || null;
export const isArch = (path) => !!items()[path] && !D.eosPathInfo?.(path);        // an End of Season model that was added as a 'reconstruction' is listed with the EoS models instead

function ensure() {
  const p = D.project();
  const a = (p.architecture ||= { items: {}, attrib: true, fade: 1, reconOff: true });
  a.items ||= {}; a.builds ||= []; a.assets ||= []; a.textures ||= []; RECON.setLibrary(a.assets); a.regions ||= []; a.renders ||= []; a.phaseColors ||= {}; a.polyLayers ||= [];
  a.eosHidden ||= {}; a.eosGroups ||= []; a.eosOpacity ||= {}; a.eosOff ||= {};
  a.matrix ||= { edges: [], phaseOrder: [], mode: 'levels' };
  a.matrix.edges ||= []; a.matrix.phaseOrder ||= []; a.matrix.order ||= []; a.matrix.mode ||= 'levels';
  return a;
}

export function guessMeta(rec) {
  const stem = rec.path.split('/').pop().replace(/\.[^.]+$/, '');
  const clean = stem.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
  const m = /^((?:phase|period|stage)\s*[\w.-]+)/i.exec(clean);
  const phase = m ? m[1].replace(/^(\w)(\w*)/, (_, a, b) => a.toUpperCase() + b.toLowerCase()) : '';
  const trench = D.trenchOf(rec.path) || '';
  return {
    title: clean.replace(/\s+(final|v\d+|model|reconstruction)$/i, '') || stem,
    phase, trench, island: D.islandOf?.(trench) || '', building: '', author: '', date: '', sources: '', notes: '',
  };
}

export function addModels(paths) {
  const a = ensure(); let n = 0;
  for (const p of paths) {
    const rec = D.manager.models.get(p);
    if (!rec || a.items[p] || D.eosPathInfo?.(p)) continue;                // an End of Season model is added with 'Add EoS model…'
    a.items[p] = guessMeta(rec); n++;
    if (!D.isEoS?.(p)) rec.hiddenByUser = true;          // (an end-of-season model stays with its trench) a reconstruction starts switched off in the project viewer (Contents > Reconstructions)
  }
  if (n) { D.markDirty(); D.logChange('Architecture', `${n} reconstruction${n === 1 ? '' : 's'} added`); D.renderTree?.() ?? D.updateTree(); }
  return n;
}
export function removeModel(path) {
  const a = ensure(); if (!a.items[path]) return;
  delete a.items[path]; thumbs.delete(path); viewOn.delete(path); if (cur === path) cur = null;
  D.markDirty(); D.renderTree?.() ?? D.updateTree();
}

export const phasesOf = () => [...new Set(Object.values(items()).map(i => i.phase || '(no phase)'))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

export function setFade(v) {
  const mo = (D.project().modelOpacity ||= {});
  for (const p of Object.keys(items())) { D.manager.setModelOpacity(p, v); if (v < 1) mo[p] = v; else delete mo[p]; }
  ensure().fade = v; view?.setOpacity(v); D.markDirty();
}

export function attributionLines() {
  const out = [];
  for (const [p, it] of Object.entries(items())) {
    const rec = D.manager.models.get(p);
    if (!rec?.object3d?.visible) continue;
    const who = [it.author, it.date].filter(Boolean).join(', ');
    out.push(`${it.title || rec.name}${it.phase && !String(it.title).includes(it.phase) ? ` (${it.phase})` : ''}${who ? ` — ${who}` : ''}`);
  }
  return out;
}
export const attributionText = () => { const l = attributionLines(); return l.length ? `Reconstruction: ${l.join('; ')}` : ''; };
export function updateAttribution() {
  const el = document.getElementById('arch-attrib-box'); if (!el) return;
  const a = D.project()?.architecture;
  const t = a && a.attrib !== false ? attributionText() : '';
  el.hidden = !t; el.textContent = t;
}

// ---------------------------------------------------------------------------
// Pictures for the list
// ---------------------------------------------------------------------------
function thumbLater(path) { if (!thumbs.has(path)) setTimeout(() => { if (makeThumb(path)) renderList(); }, 50); }
function makeThumb(path) {
  const rec = D.manager.models.get(path);
  if (!rec?.object3d) return null;
  try {
    if (!thumbRenderer) {
      thumbRenderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      thumbRenderer.setSize(300, 200, false); thumbRenderer.outputColorSpace = THREE.SRGBColorSpace;
    }
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xeeece6);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8678, 2.4));
    rec.object3d.updateWorldMatrix(true, false);
    const clone = rec.object3d.clone(true);
    clone.matrixAutoUpdate = false; clone.matrix.copy(rec.object3d.matrixWorld);
    clone.traverse(o => { o.visible = true; if (o.isMesh && o.material) o.material.side = THREE.DoubleSide; });
    scene.add(clone);
    const box = new THREE.Box3().setFromObject(clone);
    if (box.isEmpty()) return null;
    const c = box.getCenter(new THREE.Vector3()), r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.2);
    const cam = new THREE.PerspectiveCamera(32, 1.5, r / 100, r * 100);
    cam.up.set(0, 0, 1);
    cam.position.copy(c).addScaledVector(new THREE.Vector3(0.6, -0.9, 0.7).normalize(), r / Math.sin(THREE.MathUtils.degToRad(16)) * 1.05);
    cam.lookAt(c);
    thumbRenderer.render(scene, cam);
    thumbs.set(path, thumbRenderer.domElement.toDataURL('image/jpeg', 0.8));
    return thumbs.get(path);
  } catch (e) { console.warn('thumbnail', path, e); return null; }
}
export function startPictures() {
  for (const p of Object.keys(items())) {
    if (thumbs.has(p)) continue;
    const rec = D.manager.models.get(p); if (!rec) continue;
    if (rec.object3d) thumbLater(p); else D.manager.preload(p);
  }
}

// ---------------------------------------------------------------------------
// The tab
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const esc = (s) => D.esc(s);

function buildShell() {
  const el = $('arch');
  if (!el || el.dataset.built) return;
  el.dataset.built = '1';
  el.innerHTML = `<div class="ar-left" id="ar-list"></div>
    <div class="av-host" id="av-host"><canvas class="av-gl"></canvas><canvas class="av-lasso"></canvas>
      <div class="gal-tools av-tools" id="av-tools"></div>
      <div class="gal-tools av-seg" id="av-seg" hidden></div>
      <div class="gal-status" id="av-status"></div>
      <div class="av-matrix" id="av-matrix" hidden></div>
      <div class="av-matrix av-renders" id="av-renders" hidden></div>
      <div class="av-attrib small" id="av-attrib"></div></div>
    <div class="ar-right" id="ar-info"></div>
    <div class="ar-sub" id="ar-sub" role="tablist"></div>`;
}

export function showArchTab(on) {
  const el = $('arch'); if (!el) return;
  el.hidden = !on;
  if (!on) return;
  buildShell();
  if (!view) view = new ArchView($('av-host'), {
    manager: D.manager, changed: () => D.markDirty(), colorOf: (r) => regionColour(r),
  });
  view.regions = ensure().regions;
  view.onStrokeEnd = () => { try { renderTools(); } catch (e) { console.error(e); } };   // the segment toolbar is always redrawn when a lasso / brush stroke ends
  view.onPaintError = (e) => D.toast(`Painting failed: ${e.message || e}`, 'bad');
  let lastWarn = 0; view.onNoActive = () => { if (Date.now() - lastWarn > 3000) { lastWarn = Date.now(); D.toast('Choose or add a segment on the right first', 'bad'); } };
  view.setOpacity(ensure().fade ?? 1);
  startPictures();
  if (!cur && !curEos) { const first = Object.keys(items()).find(isArch); const e = eosEntries().find(x => !x.missing); if (first) selectItem(first); else if (e) selectEos(e.p); }
  renderAll(); syncView(true);
  setTimeout(() => view.resize(), 50);
}
export function openArchitecture() { renderAll(); }
export const renderArchitecturePane = () => renderAll();

function renderAll() { if (!$('arch') || $('arch').hidden || !D.project()) return; renderSub(); renderList(); renderTools(); renderInfo(); }
let renderOn = false, flagsBeforeRender = null, selRender = '';         // the Render view (Create reconstruction) and the render chosen in the Renders tab
const renderUrls = new Map();                                            // file -> object URL of a saved render
const SUBS = [['models', 'Phasing', 'The reconstruction models, the End of Season model and its segments'], ['build', 'Create reconstruction', 'Build walls, roofs and parts from the segments of a trench'], ['harris', 'Harris matrix', 'The architectural Harris matrix of the segments (M)'], ['renders', 'Renders', 'Pictures of your reconstructions, saved from the Render view']];
function renderSub() {
  const h = $('ar-sub'); if (!h) return;
  $('arch')?.classList.toggle('is-build', sub === 'build'); $('arch')?.classList.toggle('is-harris', sub === 'harris'); $('arch')?.classList.toggle('is-renders', sub === 'renders');
  if ($('av-renders')) $('av-renders').hidden = sub !== 'renders';
  h.innerHTML = SUBS.map(([k, n, tip]) => `<button class="ar-subtab${sub === k ? ' active' : ''}" role="tab" aria-selected="${sub === k}" data-sub="${k}" title="${tip}">${n}${k === 'harris' ? ' <kbd>M</kbd>' : ''}</button>`).join('');
  h.querySelectorAll('[data-sub]').forEach(b => { b.onclick = () => setSub(b.dataset.sub); });
}
const builtBySub = { models: false };            // the built reconstruction is off while phasing (it sits over the paint) and on elsewhere; each sub-tab remembers the choice
function setSub(k) {
  if (!SUBS.some(x => x[0] === k) || k === sub) return;
  if (renderOn && k !== 'build') setRenderMode(false);                 // the Render view belongs to Create reconstruction
  builtBySub[sub] = flags.build; flags.build = builtBySub[k] ?? true; view?.setFlags(flags);
  sub = k; matrixOn = k === 'harris';
  if (k !== 'build') { endSlice(); endTrace(); endPlace(); }
  if (view && view.tool !== 'orbit') view.setTool('orbit');   // painting belongs to the tab it was switched on in: leaving it switches the lasso / brush off
  renderSub(); renderList(); renderTools(); renderMatrix(); renderInfo();
}

function selectEos(p) {
  delete ensure().eosOff[p];                                    // choosing a model shows it
  curEos = p; cur = null; pickTrench = ''; selKind = 'model'; viewOn.clear(); activeRegion = -1;
  openGroups.delete('e:' + p);
  renderAll(); syncView(true); refreshSiteBox();
}
function selectItem(p, add = false) {
  cur = p; pickTrench = ''; selKind = 'model';
  if (!add) { const t = items()[p]?.trench; curEos = ''; if (t) { const e = eosEntries().filter(x => x.trench === String(t).toUpperCase() && !x.missing); if (e.length === 1) { curEos = e[0].p; delete ensure().eosOff[curEos]; } } }
  if (!add) viewOn.clear();
  viewOn.add(p);
  activeRegion = -1;
  renderAll(); syncView(true); refreshSiteBox();
}

// choosing a reconstruction made here: it becomes the highlighted one and the Create reconstruction tab opens on it
function pickBuild(id, trench) {
  selectBuildId(id); selKind = 'build';
  if (trenchOfCur() !== trench) { cur = null; pickTrench = trench; framed = null; viewOn.clear(); syncView(true); }
  if (sub !== 'build') { setSub('build'); renderList(); } else { renderInfo(); renderList(); syncView(false); }
}
// ---- which models the viewer needs ----------------------------------------
let pickTrench = '';              // trench chosen for building when no reconstruction model is chosen (a reconstruction can be built from the segments alone)
let curEos = '';                  // the End of Season model chosen in the list (its trench, segments and reconstructions are what the tab shows)
let eosAdding = false, eosMulti = false;        // 'Add EoS model…' picker open; Multi view on (a tick on every End of Season model)
const isMulti = () => eosMulti || (!!curEos && groupOf(curEos).length > 1);
const eosTrenchOf = (p) => String(D.eosPathInfo?.(p)?.trench || '').toUpperCase();
const trenchOfCur = () => items()[cur]?.trench || (curEos ? eosTrenchOf(curEos) : '') || pickTrench || '';
/** The End of Season models of the tab, as listed on the left: every project model that is one (named like one, or set by hand) and not taken off the tab,
 *  and any that an older project holds as an Architecture item whose file is not in the index now (listed so it can be seen and removed). */
function eosEntries() {
  const A = ensure(), seen = new Set(), out = [];
  const add = (p) => { if (seen.has(p) || A.eosHidden[p]) return; seen.add(p); const i = D.eosPathInfo(p); out.push({ p, trench: String(i?.trench || '').toUpperCase(), year: i?.year || '', missing: !D.manager.models.has(p), item: A.items[p] }); };
  for (const r of D.manager.models.values()) if (D.eosPathInfo(r.path)) add(r.path);
  for (const p of Object.keys(A.items)) if (D.eosPathInfo(p)) add(p);
  return out.sort((a, b) => a.trench.localeCompare(b.trench, undefined, { numeric: true }) || String(a.year).localeCompare(String(b.year)) || a.p.localeCompare(b.p));
}
/** End of Season models used together as ONE base, e.g. trenches C and P whose buildings overlap: project.architecture.eosGroups = [[path, path, …], …].
 *  Choosing any model of a group shows all of them, so a segment (and its lasso / brush) can run across both. A segment keeps its own trench. */
const groupOf = (p) => ensure().eosGroups.find(g => g.includes(p)) || [p];
function joinEos(p, q) {
  const A = ensure(), g = [...new Set([...groupOf(p), ...groupOf(q)])];
  A.eosGroups = A.eosGroups.filter(x => !x.includes(p) && !x.includes(q)); A.eosGroups.push(g);
}
function leaveEos(q) {
  const A = ensure(), g = A.eosGroups.find(x => x.includes(q)); if (!g) return;
  A.eosGroups = A.eosGroups.filter(x => x !== g);
  const rest = g.filter(x => x !== q); if (rest.length > 1) A.eosGroups.push(rest);
}
/** The End of Season models that belong with what is chosen (the base and the ones ticked with it), whether or not each is switched on. */
const eosPathsAll = () => {
  const t = trenchOfCur(); if (!t) return [];
  const A = ensure(), all = D.eosOf(t).filter(p => !A.eosHidden[p]);
  const chosen = !!curEos && all.includes(curEos), base = chosen ? [curEos] : all;
  const key = chosen ? curEos : (all.length === 1 ? all[0] : '');            // with no model chosen and several for the trench, all of them show, as before
  return key ? [...new Set([...base, ...groupOf(key).filter(p => !A.eosHidden[p])])] : base;
};
/** ...and those of them that are on show: any model, the base included, can be switched off with its tick (project.architecture.eosOff). */
const eosPaths = () => eosPathsAll().filter(p => !ensure().eosOff[p]);
/** The trenches whose segments are on show: the chosen one and those of the End of Season models shown together with it. */
const trenchesInPlay = () => [...new Set([trenchOfCur(), ...eosPathsAll().map(eosTrenchOf)].filter(Boolean))];
function wanted() { return new Set([...viewOn, ...(flags.eos ? eosPaths() : [])]); }
let syncT = null;
function syncSoon() { clearTimeout(syncT); syncT = setTimeout(() => syncView(false), 200); }
let framed = null;
function syncView(frame) {
  if (!view || (!cur && !pickTrench && !curEos)) { view?.setModels([], []); return; }
  const recon = [...viewOn].filter(isArch), eos = eosPaths();
  // Models shown here are never simplified: one that came in as a simplified preview (over the triangle
  // limit in Settings) is loaded again with all its triangles. (The map's distance detail does not reach
  // this viewer: see ArchView.copyOf.)
  let full = 0;
  for (const p of [...recon, ...eos]) {
    const r = D.manager.models.get(p); if (!r) continue;
    if (r.object3d && r.simplified && !r.fullDetail) { D.manager.loadFullDetail(p); full++; }
    else if (!r.object3d) D.manager.preload(p);
  }
  view.eosOpacity = ensure().eosOpacity;                      // each End of Season model's own see-through value (Multi view)
  const wait = view.setModels(recon, eos);
  // a model that is not in the project's index now (its linked folder is not available in this browser) or that could not be read must say so, not wait for ever
  const gone = [...new Set([...recon, ...(curEos ? [curEos] : []), ...eos])].filter(p => !D.manager.models.has(p));
  const bad = wait.filter(p => D.manager.models.get(p)?.state === 'error');
  if (gone.length || bad.length) {
    const nm = (p) => items()[p]?.title || p.split('/').pop();
    $('av-status').innerHTML = gone.length
      ? `<b>${esc(nm(gone[0]))}</b> is not in the project's model list now: its folder (${esc(gone[0].split('/')[0])}) is not linked in this browser. <a href="#" id="av-relink">Open Project → Relink</a>`
      : `<b>${esc(nm(bad[0]))}</b> could not be read: ${esc(D.manager.models.get(bad[0]).error || 'unknown error')}`;
    const rl = $('av-relink'); if (rl) rl.onclick = (e) => { e.preventDefault(); D.showTab?.('project'); };
  } else $('av-status').textContent = wait.length ? (full ? 'Loading full detail (no simplification in this tab)…' : `Loading ${wait.length} model${wait.length === 1 ? '' : 's'}…`) : (recon.length || eos.length || cur || pickTrench || curEos ? '' : 'Choose a reconstruction on the left.');
  const sig = recon.join('|') + '#' + eos.join('|');
  if (!wait.length && (frame || framed !== sig)) { view.frame(); framed = sig; }
  view.regions = ensure().regions;
  view.flags.segs = flags.segs; view.setFlags(flags);
  applyPhaseSel(true); trenchesInPlay().forEach(ensureCtx);
  loadPolygons(); renderAttrib(); showBuild(view, ensure(), trenchOfCur(), redrawBuild);
}
function renderAttrib() {
  const a = ensure();
  const t = [...viewOn].filter(isArch).map(p => { const it = items()[p]; return `${it.title || p}${it.phase ? ` (${it.phase})` : ''}${it.author ? ` — ${it.author}${it.date ? ', ' + it.date : ''}` : ''}`; });
  $('av-attrib').textContent = a.attrib !== false && t.length ? `Reconstruction: ${t.join('; ')}` : '';
}

// ---- left: the list --------------------------------------------------------

// ---- Create reconstruction: left = pick, layers, info, segments; right = tools, then the one selected layer -----------------
function archMenu(ev, title, items) {
  document.querySelector('.mx-menu')?.remove();
  const m = document.createElement('div'); m.className = 'mx-menu';
  m.style.left = `${Math.min(ev.clientX, innerWidth - 220)}px`; m.style.top = `${Math.min(ev.clientY, innerHeight - 40 - items.length * 28)}px`;
  m.innerHTML = `<div class="muted small">${esc(title)}</div>` + items.map((x, i) => `<button data-i="${i}"${x.danger ? ' class="danger"' : ''}>${esc(x.label)}</button>`).join('');
  const off = (e) => { if (e.type === 'keydown' && e.key !== 'Escape') return; if (e.type === 'pointerdown' && m.contains(e.target)) return; m.remove(); document.removeEventListener('pointerdown', off, true); document.removeEventListener('keydown', off, true); };
  m.onclick = (e) => { const i = e.target.closest('button')?.dataset.i; if (i == null) return; off({ type: 'x' }); items[+i].fn(); };
  document.body.appendChild(m);
  setTimeout(() => { document.addEventListener('pointerdown', off, true); document.addEventListener('keydown', off, true); });
}
/** Right-click on an End of Season model: take it off this tab. The model stays in the project and in the layers. */
function eosMenu(ev, p) {
  const e = eosEntries().find(x => x.p === p);
  archMenu(ev, e ? `End of Season model · ${p.split('/').pop()}` : p, [
    { label: 'Remove from the Architecture tab (it stays in the project layers)', danger: true, fn: () => eosHide(p) },
    ...(D.manager.models.has(p) ? [{ label: 'Zoom to it in the project', fn: () => D.zoomToPath?.(p) }] : [])]);
}
function eosHide(p) {
  const A = ensure(); A.eosHidden[p] = true;
  if (curEos === p) { curEos = ''; pickTrench = ''; viewOn.clear(); const n = eosEntries().find(x => !x.missing); if (n) { selectEos(n.p); } else { cur = null; renderAll(); syncView(true); } } else renderAll();
  D.markDirty(); D.logChange('Architecture', `End of Season model taken off the Architecture tab: ${p}`);
  D.toast?.('Taken off this tab. It is still in the project layers; "show again" brings it back.');
}
function eosUnhideMenu(ev) {
  const A = ensure(), list = Object.keys(A.eosHidden).filter(k => A.eosHidden[k] && D.eosPathInfo(k));
  archMenu(ev, 'Show again on this tab', list.map(p => ({ label: p, fn: () => { delete A.eosHidden[p]; D.markDirty(); renderAll(); syncView(false); } })));
}
const elementTitle = (b, id) => { const e = b?.elements.find(x => x.id === id); return e ? `${e.type === 'wall' ? 'Wall' : e.type === 'part' ? 'Part' : e.type === 'floor' ? 'Floor' : e.type === 'stair' ? 'Stair' : 'Roof'}${e.name ? ' · ' + e.name : ''}` : ''; };
function elementMenu(ev, id, pt) {
  const A = ensure(), b = A.builds.find(x => x.id === buildState().selBuild); const e = b?.elements.find(x => x.id === id); if (!e) return;
  ev.preventDefault();
  const many = chosenSet();
  if (many.size > 1 && many.has(id)) {                       // several layers chosen and this one is one of them: delete them all
    const n = many.size;
    archMenu(ev, `${n} layers chosen`, [{ label: `Delete the ${n} chosen layers (Ctrl+Z brings them back)`, danger: true, fn: () => { const k = removeElements(buildCtx(A), [...many]); D.logChange('Architecture', `${k} layers deleted from a reconstruction`); } },
      { label: 'Choose only this one', fn: () => { selectElementId(id); selKind = 'build'; renderBuildPanels(); redrawBuild(false); } }]);
    return;
  }
  const items = [];
  // on a wall: the openings (doorway, window, niche) under the cursor can go without touching the wall
  if (e.type === 'wall' && pt) for (const { i, o } of openingsAt(e, pt)) items.push({ label: `Delete this ${o.type} (the wall stays)`, danger: true, fn: () => removeOpening(buildCtx(A), id, i) });
  items.push({ label: 'Select to edit', fn: () => { selectElementId(id); selKind = 'build'; renderBuildPanels(); redrawBuild(false); } },
    { label: `Delete the whole ${e.type} (Ctrl+Z brings it back)`, danger: true, fn: () => removeElement(buildCtx(A), id) });
  archMenu(ev, elementTitle(b, id), items);
}
function openingMenu(ev, wallId, i) {
  const A = ensure(), b = A.builds.find(x => x.id === buildState().selBuild), w = b?.elements.find(x => x.id === wallId), o = w?.openings?.[i]; if (!o) return;
  ev.preventDefault(); archMenu(ev, `${o.type} at ${(+o.u).toFixed(2)} m`, [{ label: `Delete this ${o.type} (the wall stays)`, danger: true, fn: () => removeOpening(buildCtx(A), wallId, i) }]);
}
function buildMenu(ev, id) {
  const A = ensure(), b = A.builds.find(x => x.id === id); if (!b) return; ev.preventDefault();
  archMenu(ev, b.name || 'Reconstruction', [{ label: 'Open to edit', fn: () => pickBuild(b.id, b.trench) },
    { label: 'Delete this reconstruction…', danger: true, fn: () => { if (window.confirm(`Delete the reconstruction "${b.name || 'Reconstruction'}"? The models and segments are not changed.`)) removeBuild(buildCtx(A), id); } }]);
}
function renderBuildPanels() {
  const L = $('ar-list'), Rt = $('ar-info'); if (!L || !Rt) return;
  const A = ensure(), t = trenchOfCur();
  if (!t) {
    L.innerHTML = `<div class="ar-sec"><div class="ar-h">Reconstruction</div><div class="muted small">Choose a reconstruction, or open the End of Season model of a trench to build one from its segments.</div>
      <div class="row"><input id="bd-trench" placeholder="Trench, e.g. P" value="${esc(pickTrench)}" style="width:8em"><button id="bd-open" class="small-btn primary">Open this trench's End of Season model</button></div></div>`
      + (A.builds.length ? `<div class="ar-sec"><div class="ar-h">Existing reconstructions</div>${A.builds.map(buildItemHtml).join('')}</div>` : '');
    Rt.innerHTML = '<div class="muted">The tools for the reconstruction appear here.</div>';
    $('bd-open').onclick = () => { pickTrench = $('bd-trench').value.trim(); curEos = ''; framed = null; syncView(true); renderAll(); };
    L.querySelectorAll('.ar-bitem').forEach(e => { e.onclick = (ev) => { if (ev.target.classList.contains('ar-bvis')) return; pickBuild(e.dataset.b, e.dataset.bt); }; e.querySelector('.ar-bvis')?.addEventListener('click', (ev) => { ev.stopPropagation(); const bb = ensure().builds.find(x => x.id === e.dataset.b); if (bb) { bb.hidden = !ev.target.checked; D.markDirty(); redrawBuild(); } }); e.oncontextmenu = (ev) => buildMenu(ev, e.dataset.b); });
    return;
  }
  const P = buildSection({ A, trench: t, esc, activeRegion: () => activeRegion }), ph = phaseBlock(t);
  const it = A.items[cur];
  L.innerHTML = `<div class="ar-sec"><div class="ar-h">Reconstruction · trench ${esc(t)}</div>${P.pick}<div class="small muted">${it ? `Based on ${esc(it.title || cur)}${it.phase ? ' · ' + esc(it.phase) : ''}` : 'Built from the segments of the End of Season model'}</div>${P.intro}</div>`
    + (P.tools ? `<div class="ar-sec"><div class="ar-h">Layers &amp; assets</div>${P.layers}</div><div class="ar-sec"><div class="ar-h">Reconstruction info</div>${P.info}</div>` : '')
    + (ph ? `<div class="ar-sec"><div class="ar-h">End of Season model · trench ${esc(t)}</div>${ph}</div>` : '') + segmentSection();
  Rt.innerHTML = P.tools ? `<div class="ar-h">Reconstruction tools</div>${P.tools}<div class="ar-h">Selected layer</div>${P.editor}` : '<div class="muted">Press <b>New reconstruction</b> on the left to start. The tools appear here.</div>';
  bindBuild([L, Rt], buildCtx(A));
  const sel = $('bd-sel'); if (sel) { sel.onchange = () => { const b = A.builds.find(x => x.id === sel.value); if (b) pickBuild(b.id, b.trench); }; sel.parentElement.oncontextmenu = (ev) => buildMenu(ev, sel.value); }
  L.querySelectorAll('[data-el]').forEach(r => { r.oncontextmenu = (ev) => elementMenu(ev, r.dataset.el); });
  bindPhaseBlocks(L); bindSegments(L);
  view.onContextBuild = (id, x, y, pt) => elementMenu({ clientX: x, clientY: y, preventDefault() {} }, id, pt);
  Rt.querySelectorAll('[data-o]').forEach(r => { r.oncontextmenu = (ev) => { if (ev.target.closest('input:not([type=checkbox]),textarea')) return; const wid = Rt.querySelector('[data-eled]')?.dataset.eled; if (wid) openingMenu(ev, wid, +r.dataset.o); }; });
  if (matrixOn) renderMatrix();
}
function buildItemHtml(b) {
  return `<div class="gal-item ar-bitem${selKind === 'build' && buildState().selBuild === b.id ? ' on' : ''}" data-b="${esc(b.id)}" data-bt="${esc(b.trench)}" title="A reconstruction made here from the segments (right-click to delete)">
    <input type="checkbox" class="ar-bvis" ${b.hidden ? '' : 'checked'} title="Show or hide this reconstruction in the viewer and on the site view"><span class="mi-th muted">▦</span><div><b>${esc(b.name || 'Reconstruction')}</b><div class="small muted">Built · ${[b.phase, `${b.elements.length} element${b.elements.length === 1 ? '' : 's'}`].filter(Boolean).map(esc).join(' · ')}</div></div></div>`;
}
function renderList() {
  if (sub === 'build') return renderBuildPanels();
  if (sub === 'renders') return renderRendersList();
  if (sub === 'harris') return renderMatrix();                 // the matrix controls live in the left column, like the Create tab's
  const root = $('ar-list'); if (!root) return;
  const A = ensure(), eos = eosEntries(), eosT = new Set(eos.map(e => e.trench).filter(Boolean));
  const all = Object.entries(A.items).filter(([p]) => isArch(p));
  const rest = all.filter(([, it]) => !eosT.has(String(it.trench || '').toUpperCase()));       // reconstructions of a trench with a listed EoS model are shown under it
  const tree = new Map();
  for (const [p, it] of rest) {
    const isl = it.island || '(no island)', tb = [it.trench && `Trench ${it.trench}`, it.building].filter(Boolean).join(' · ') || '(no trench)';
    if (!tree.has(isl)) tree.set(isl, new Map());
    const m = tree.get(isl); if (!m.has(tb)) m.set(tb, []); m.get(tb).push(p);
  }
  const shownB = new Set();
  const buildItem = buildItemHtml;
  const reconRow = (p) => {
    const it = A.items[p], t = thumbs.get(p);
    return `<div class="gal-item ar-item${p === cur && selKind === 'model' ? ' on' : ''}" data-p="${esc(p)}">
          <input type="checkbox" class="ar-vis" ${viewOn.has(p) ? 'checked' : ''} title="Show in the viewer together with the others ticked">
          ${t ? `<img src="${t}" class="mi-th" alt="">` : '<span class="mi-th muted small">…</span>'}
          <div><b>${esc(it.title || p)}</b><div class="small muted">${[it.phase, it.author].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</div></div></div>`;
  };
  const grp = curEos ? groupOf(curEos) : [];                                   // the models shown together with the chosen one (the chosen one included)
  const multi = isMulti(), shownE = new Set(eosPaths()), ticks = multi || eosPathsAll().length > 1;     // a tick on each model whenever more than one is in play
  let html = `<div class="ar-h">End of Season models</div><div class="row"><button id="ar-eos-add" title="Choose a model of the project to use as an End of Season model here">Add EoS model…</button>
    <button id="ar-eos-multi" class="${multi ? 'primary' : ''}" aria-pressed="${multi}" title="Multi view: tick several End of Season models (e.g. trenches C and P) to see them in the same viewer and paint segments across all of them. Press again to go back to one model.">Multi view</button></div>`;
  if (multi) html += '<div class="small muted ar-multihint">Tick the models to show together; the one you click is the base (its segments are listed on the right). Slide <b>see-through</b> to look through the top one.</div>';
  if (eosAdding) {
    const q = ($('ar-eos-q')?.value || '').toLowerCase(), listed = new Set(eos.map(e => e.p));
    const cand = [...D.manager.models.values()].filter(r => !listed.has(r.path) && (!q || r.path.toLowerCase().includes(q)))
      .sort((a, b) => (D.eosPathInfo(b.path) ? 1 : 0) - (D.eosPathInfo(a.path) ? 1 : 0) || a.path.localeCompare(b.path)).slice(0, 80);
    html += `<div class="ar-add"><b class="small">Which project models are End of Season models?</b>
      <input id="ar-eos-q" type="search" placeholder="Filter by file name…" value="${esc(q)}">
      <div class="ar-addlist">${cand.map(r => `<label><input type="checkbox" value="${esc(r.path)}"> ${esc(r.path)}${D.eosPathInfo(r.path) ? ' <span class="muted small">(named like an EoS model; taken off this tab)</span>' : ''}</label>`).join('') || '<span class="muted small">No other models.</span>'}</div>
      <label class="small">Trench <input id="ar-eos-trench" placeholder="only if the name does not say, e.g. Q" style="width:12em"></label>
      <div class="row"><button id="ar-eos-go" class="primary">Add ticked</button><button id="ar-eos-cancel">Cancel</button></div></div>`;
  }
  if (!eos.length && !eosAdding) html += '<div class="muted small">No End of Season model yet. Models named like QEoS2026 or P_EoS_2026 appear here by themselves; <b>Add EoS model…</b> takes any other model of the project.</div>';
  for (const e of eos) {
    const open = !openGroups.has('e:' + e.p), on = e.p === curEos && selKind === 'model' && !cur;
    const label = e.item?.title || e.p.split('/').pop().replace(/\.[^.]+$/, '').replace(/_+/g, ' ');
    const tog = grp.length > 1 && grp.includes(e.p), isBase = e.p === curEos, inView = shownE.has(e.p), op = A.eosOpacity[e.p] ?? 1;
    html += `<div class="gal-item ar-eos${on ? ' on' : ''}${tog ? ' ar-tog' : ''}" data-eos="${esc(e.p)}" title="${esc(e.p)}${e.missing ? '\nNot in the project model list now: its folder is not linked in this browser' : ''}">
      <span class="ar-tw" data-tw>${open ? '▾' : '▸'}</span>${ticks ? `<input type="checkbox" class="ar-pick" data-pick="${esc(e.p)}" ${inView ? 'checked' : ''}${e.missing ? ' disabled' : ''} title="${inView ? 'Shown in the viewer: untick to hide this model' : 'Hidden: tick to show this model in the viewer'}">` : ''}<span class="mi-th ar-eosico">EoS</span>
      <div><b>${esc(label)}</b>${e.missing ? ' <span class="error small">not available</span>' : ''}${ticks && isBase ? ' <span class="ar-tag" title="The model you chose: its segments are listed on the right">base</span>' : ''}<div class="small muted">${[e.trench && `Trench ${e.trench}`, e.year].filter(Boolean).map(esc).join(' · ') || 'trench not set'}</div>${inView && multi ? `<label class="small ar-seethru" title="How much of this model you see: lower it to look through it at the model below">see-through <input type="range" class="ar-mop" data-mop="${esc(e.p)}" min="0.1" max="1" step="0.05" value="${op}"></label>` : ''}</div></div>`;
    if (open) {
      const kids = all.filter(([, it]) => e.trench && String(it.trench || '').toUpperCase() === e.trench);
      const builds = A.builds.filter(b => b.trench && String(b.trench).toUpperCase() === e.trench && !shownB.has(b.id));
      html += `<div class="ar-kids">${phaseBlock(e.trench) || '<div class="muted small">No phasing yet: choose this model, then add segments on the right.</div>'}`;
      for (const b of builds) { shownB.add(b.id); html += buildItem(b); }
      html += kids.map(([p]) => reconRow(p)).join('') || (builds.length ? '' : '<div class="muted small">No reconstructions of this trench yet.</div>');
      html += '</div>';
    }
  }
  const hiddenN = Object.keys(A.eosHidden).filter(k => A.eosHidden[k] && D.eosPathInfo(k)).length;
  if (hiddenN) html += `<div class="small muted">${hiddenN} taken off this tab: <a href="#" id="ar-eos-unhide">show again…</a></div>`;
  html += `<div class="ar-h" style="margin-top:12px">${eos.length ? 'Other reconstruction models' : 'Reconstruction models'}</div><div class="row"><button id="ar-add">Add models…</button></div>`;
  if (adding) {
    const q = ($('ar-add-q')?.value || '').toLowerCase();
    const cand = [...D.manager.models.values()].filter(r => !A.items[r.path] && (!q || r.path.toLowerCase().includes(q))).slice(0, 80);
    html += `<div class="ar-add"><b class="small">Which project models are reconstructions?</b>
      <input id="ar-add-q" type="search" placeholder="Filter by file name…" value="${esc(q)}">
      <div class="ar-addlist">${cand.map(r => `<label><input type="checkbox" value="${esc(r.path)}"> ${esc(r.path)}</label>`).join('') || '<span class="muted small">No other models.</span>'}</div>
      <div class="row"><button id="ar-add-go" class="primary">Add ticked</button><button id="ar-add-cancel">Cancel</button></div></div>`;
  }
  if (!rest.length && !eos.length) html += '<div class="muted small">No reconstructions yet. Use <b>Add models…</b> to mark project models as reconstructions.</div>';
  for (const [isl, m] of [...tree].sort((a, b) => a[0].localeCompare(b[0]))) {
    html += `<div class="ar-isl"><b>${esc(isl)}</b></div>`;
    for (const [tb, ps] of [...m].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))) {
      const k = `${isl}|${tb}`, open = !openGroups.has('c:' + k);
      html += `<div class="ar-tb" data-g="${esc(k)}">${open ? '▾' : '▸'} ${esc(tb)} <span class="muted">${ps.length}</span></div>`;
      if (open) html += phaseBlock(A.items[ps[0]]?.trench || '');
      if (open) for (const b of A.builds.filter(x => x.trench === A.items[ps[0]]?.trench && !shownB.has(x.id))) { shownB.add(b.id); html += buildItem(b); }
      if (open) for (const p of ps.sort((a, b) => (A.items[a].phase || '').localeCompare(A.items[b].phase || '', undefined, { numeric: true }))) html += reconRow(p);
    }
  }
  const orphan = A.builds.filter(b => !shownB.has(b.id));
  if (orphan.length) html += `<div class="ar-isl"><b>Built here</b></div>` + orphan.map(buildItem).join('');
  root.innerHTML = html;
  root.querySelectorAll('.ar-bitem').forEach(e => { e.onclick = (ev) => { if (ev.target.classList.contains('ar-bvis')) return; pickBuild(e.dataset.b, e.dataset.bt); }; e.querySelector('.ar-bvis')?.addEventListener('click', (ev) => { ev.stopPropagation(); const bb = ensure().builds.find(x => x.id === e.dataset.b); if (bb) { bb.hidden = !ev.target.checked; D.markDirty(); redrawBuild(); } }); e.oncontextmenu = (ev) => buildMenu(ev, e.dataset.b); });
  $('ar-add').onclick = () => { adding = !adding; renderList(); };
  // End of Season models: click to choose (opens its phasing and reconstructions), the arrow folds them, right-click takes the model off this tab
  $('ar-eos-add').onclick = () => { eosAdding = !eosAdding; renderList(); };
  $('ar-eos-multi').onclick = () => {
    if (isMulti()) {                                                  // back to one model: the others go back to being separate
      eosMulti = false; for (const q of (curEos ? groupOf(curEos) : [])) if (q !== curEos) leaveEos(q);
      D.markDirty(); D.logChange('Architecture', 'Multi view off'); framed = null; renderAll(); syncView(true);
    } else { eosMulti = true; eosAdding = false; renderList(); D.toast?.('Multi view: tick the End of Season models to show together.'); }
  };
  root.querySelectorAll('.ar-pick').forEach(c => {
    c.onclick = (ev) => ev.stopPropagation();
    c.onchange = () => {
      const q = c.dataset.pick, A = ensure();
      if (c.checked) { delete A.eosOff[q]; if (curEos && q !== curEos && multi) joinEos(curEos, q); }
      else if (curEos && q !== curEos && groupOf(curEos).includes(q)) leaveEos(q);     // a model shown together with the base: it just goes back to being separate
      else A.eosOff[q] = true;                                                           // the base itself (or a model of the trench with none chosen): switched off
      D.markDirty();
      D.logChange('Architecture', `End of Season model ${c.checked ? 'shown' : 'hidden'} in the viewer: ${q}`);
      framed = null; renderAll(); syncView(true);
    };
  });
  root.querySelectorAll('.ar-mop').forEach(r => {
    r.onclick = (ev) => ev.stopPropagation();
    r.oninput = () => { ensure().eosOpacity[r.dataset.mop] = +r.value; if (view) { view.eosOpacity = ensure().eosOpacity; view.applyEosFade(); view.draw(); } D.markDirty(); };
  });
  root.querySelectorAll('.ar-eos').forEach(e => {
    const p = e.dataset.eos;
    e.onclick = (ev) => { if (ev.target.closest('[data-tw]')) { const k = 'e:' + p; openGroups.has(k) ? openGroups.delete(k) : openGroups.add(k); renderList(); return; } selectEos(p); };
    e.oncontextmenu = (ev) => { ev.preventDefault(); eosMenu(ev, p); };
  });
  const un = $('ar-eos-unhide'); if (un) un.onclick = (ev) => { ev.preventDefault(); eosUnhideMenu(ev); };
  if (eosAdding) {
    $('ar-eos-q').oninput = () => { const v = $('ar-eos-q').value; renderList(); const q = $('ar-eos-q'); q.value = v; q.focus(); };
    $('ar-eos-cancel').onclick = () => { eosAdding = false; renderList(); };
    $('ar-eos-go').onclick = () => {
      const ps = [...root.querySelectorAll('.ar-addlist input:checked')].map(x => x.value), tr = $('ar-eos-trench').value.trim();
      eosAdding = false; let n = 0;
      for (const q of ps) { if (D.markEoS(q, tr)) { delete ensure().eosHidden[q]; delete ensure().items[q]; n++; } }       // (an EoS model that had been added as a reconstruction is listed only here now)
      if (n) { D.markDirty(); D.logChange('Architecture', `${n} End of Season model${n === 1 ? '' : 's'} added`); selectEos(ps[0]); } else renderAll();
    };
  }
  bindPhaseBlocks(root);
  root.querySelectorAll('.ar-tb').forEach(e => { e.onclick = () => { const k = 'c:' + e.dataset.g; openGroups.has(k) ? openGroups.delete(k) : openGroups.add(k); renderList(); }; });
  root.querySelectorAll('.ar-item').forEach(e => {
    e.onclick = (ev) => { if (ev.target.classList.contains('ar-vis')) return; selectItem(e.dataset.p, ev.ctrlKey || ev.metaKey); };
    e.querySelector('.ar-vis').onchange = (ev) => { ev.target.checked ? viewOn.add(e.dataset.p) : viewOn.delete(e.dataset.p); cur ||= e.dataset.p; syncView(true); };
  });
  if (adding) {
    $('ar-add-q').oninput = () => { const v = $('ar-add-q').value; renderList(); const q = $('ar-add-q'); q.value = v; q.focus(); };
    $('ar-add-cancel').onclick = () => { adding = false; renderList(); };
    $('ar-add-go').onclick = () => {
      const ps = [...root.querySelectorAll('.ar-addlist input:checked')].map(x => x.value);
      adding = false; addModels(ps); startPictures(); if (!cur && ps[0]) selectItem(ps[0]); else renderAll();
    };
  }
}

// ---- Show on site: a small box at the top right with a plan of the site and where the model lies ----------------
let siteBoxOn = false, siteSeq = 0;
const sitePaths = () => [...new Set([...[...viewOn].filter(isArch), ...eosPaths()])];
function toggleSiteBox() {
  if (siteBoxOn) { siteBoxOn = false; $('av-sitebox')?.remove(); return; }
  if (!sitePaths().length) { D.toast?.('Choose an End of Season model or a reconstruction first', 'bad'); return; }
  siteBoxOn = true; refreshSiteBox();
}
async function refreshSiteBox() {
  if (!siteBoxOn) return;
  const host = $('av-host'); if (!host) return;
  let box = $('av-sitebox');
  if (!box) {
    box = document.createElement('div'); box.id = 'av-sitebox'; box.className = 'av-sitebox';
    box.innerHTML = `<div class="av-sb-h"><b>Where it is on the site</b><button class="av-sb-x" title="Close" aria-label="Close">×</button></div>
      <div class="av-sb-pic"><img alt="Plan of the site with the model outlined in red" hidden><div class="av-sb-wait small muted">Drawing the site…</div></div>
      <div class="small muted av-sb-info"></div>
      <div class="row"><button class="small-btn" id="av-sb-go" title="Go to the project view and zoom to it">Open on the site</button></div>`;
    host.appendChild(box);
    box.querySelector('.av-sb-x').onclick = () => { siteBoxOn = false; box.remove(); };
    box.querySelector('#av-sb-go').onclick = () => { const p = sitePaths()[0]; D.showTab('project'); if (p) setTimeout(() => D.zoomToPath(p), 300); };
  }
  const my = ++siteSeq, ps = sitePaths();
  if (!ps.length) { box.querySelector('.av-sb-wait').hidden = false; box.querySelector('.av-sb-wait').textContent = 'Choose a model to see where it is.'; box.querySelector('img').hidden = true; return; }
  box.querySelector('.av-sb-wait').hidden = false; box.querySelector('.av-sb-wait').textContent = 'Drawing the site…';
  let r = null; try { r = await D.siteOverview(ps); } catch (e) { console.error('Show on site', e); }
  if (my !== siteSeq || !siteBoxOn) return;
  const img = box.querySelector('img'), wait = box.querySelector('.av-sb-wait');
  if (!r) { img.hidden = true; wait.hidden = false; wait.textContent = 'This model is not loaded, so its place on the site cannot be drawn yet (is its folder linked in this browser?).'; box.querySelector('.av-sb-info').textContent = ''; return; }
  img.src = r.url; img.hidden = false; wait.hidden = true; box.querySelector('.av-sb-info').textContent = r.info;
}

// ---- middle: the toolbar -----------------------------------------------------
function renderTools() {
  const t = $('av-tools'), s = $('av-seg'); if (!t) return;
  const A = ensure();
  if (renderOn) {                                    // the Render view: a clean toolbar
    t.innerHTML = `<b class="small">Render view</b> <span class="small muted" title="Only the textures you applied are shown: no site model, segments, outlines or handles">drag to rotate · right-drag pans · wheel zooms</span>
      <button class="small-btn primary" id="av-rsave" title="Keep this view as a picture in the Renders tab">Save render</button>
      <button class="small-btn" id="av-rjpg" title="Download this view as a JPG">Download JPG</button>
      <button class="small-btn" id="av-rplan" title="The reconstruction seen straight from above, at true scale, laid on the site as a layer (Rasters): it shows in the project view, on maps and in layouts, and can be switched off or made see-through like any raster. Whatever view you have here, the picture is always a plan.">Plan as a map layer</button>
      <button class="small-btn" id="av-reset">Reset view</button><button class="small-btn" id="av-top">Top view</button>
      <button class="small-btn" id="av-rback">Back to editing</button>`;
    s.hidden = true;
    $('av-rsave').onclick = saveRender; $('av-rjpg').onclick = () => saveRender(true); $('av-rplan').onclick = savePlanLayer;
    $('av-reset').onclick = () => view.frameBuild() || view.frame(); $('av-top').onclick = () => view.topView(); $('av-rback').onclick = () => setRenderMode(false);
    return;
  }
  // a tick that has nothing to switch says so (greyed, with the reason) instead of seeming not to work
  const hasRecon = [...viewOn].some(isArch), hasSegs = A.regions.some(r => trenchesInPlay().includes(r.trench)), hasPoly = !!view?.polyG?.children.length;
  const tick = (f, label, ok, why, ttl = '') => `<label class="small${ok ? '' : ' av-off'}" title="${esc(ok ? ttl : why)}"><input type="checkbox" data-f="${f}" ${flags[f] ? 'checked' : ''}${ok ? '' : ' disabled'}> ${label}</label>`;
  t.innerHTML = `${tick('recon', 'Reconstruction', hasRecon, 'No reconstruction is shown: tick one in the list on the left', 'Show or hide the reconstruction models that are ticked on the left')}
    ${tick('eos', 'End of Season model' + (eosPaths().length > 1 ? `s (${eosPaths().length} together)` : eosPaths().length ? '' : ' (none)'), eosPaths().length > 0, 'No End of Season model for this trench: choose one in the list on the left, or Add EoS model…', 'The End of Season model of this trench')}
    ${A.builds.some(b => b.trench === trenchOfCur()) ? `<label class="small" title="The reconstruction built in this tab (walls, roofs, parts)"><input type="checkbox" data-f="build" ${flags.build ? 'checked' : ''}> Built reconstruction</label>` : ''}
    ${tick('segs', 'Segments', hasSegs, 'No segments on this trench yet: add one under "Segments of the End of Season model" on the right', 'The segments painted on the End of Season model')}
    ${tick('polys', 'Polygons', hasPoly, 'No polygons are shown: tick a layer under "Structures and architectural polygons" on the right', `The structure and ${TW.context} polygons next to the model`)}
    <label class="small" title="Fade the reconstruction to see the excavated remains through it (also on the site)">Opacity <input type="range" id="av-op" min="0.1" max="1" step="0.05" value="${A.fade ?? 1}"></label>
    <button class="small-btn" id="av-reset">Reset view</button><button class="small-btn" id="av-top">Top view</button>
    <button class="small-btn" id="av-jpg" title="The view as a JPG with the attribution and the segment legend">Save picture</button>
    <button class="small-btn" id="av-site" title="Switch the reconstruction on on the site view and go there">Show on site</button>
    ${sub === 'build' && currentBuild() ? `<button class="small-btn primary" id="av-render" title="Show only the textures you applied, move around the model and save the view to the Renders tab">Render</button>` : ''}`;
  { const rb = $('av-render'); if (rb) rb.onclick = () => setRenderMode(true); }
  t.querySelectorAll('[data-f]').forEach(c => { c.onchange = () => { flags[c.dataset.f] = c.checked; if (c.dataset.f === 'eos') syncView(false); else { view.setFlags(flags); } renderTools(); }; });
  $('av-op').oninput = (e) => setFade(+e.target.value);
  $('av-reset').onclick = () => view.frame(); $('av-top').onclick = () => view.topView();
  $('av-jpg').onclick = savePicture;
  $('av-site').onclick = () => toggleSiteBox();
  // segmenting tools
  s.hidden = !eosPaths().length || matrixOn || sub === 'renders';
  const T = view?.tool || 'orbit', ar = activeRegion >= 0 ? A.regions[activeRegion] : null;
  const tb = (id, ico, name, key, tip) => `<button class="av-tool${T === id ? ' active' : ''}" data-t="${id}" title="${tip}"><span class="ico">${ico}</span> ${name} <kbd>${key}</kbd></button>`;
  const need = T !== 'orbit' && !view?.erase && !ar;
  const badge = need ? 'Choose or add a segment first' : (T !== 'orbit' && view?.erase ? 'ERASING' : '');   // the how-to lives in each tool's hover text
  s.innerHTML = `<b class="small">Segment the EoS model</b>
    ${badge ? `<span class="av-badge${need ? ' warn' : ' erase'}">${esc(badge)}</span>` : ''}
    <span class="av-toolset">${tb('orbit', '✥', 'Navigate', 'N', 'Navigate. Left-drag rotates, right-drag pans, wheel zooms.')}${tb('lasso', '◌', 'Lasso', 'L', 'Drag a loop to paint it. Right-drag rotates, wheel zooms.')}${tb('brush', '●', 'Brush', 'B', 'Drag to paint. Right-drag rotates, wheel zooms. [ ] changes the size.')}</span>
    <label class="small"><input type="checkbox" id="av-erase" ${view?.erase ? 'checked' : ''}> Erase <kbd>E</kbd></label>
    <label class="small">Brush <kbd>[</kbd><kbd>]</kbd> <input type="range" id="av-size" min="0.01" max="0.5" step="0.01" value="${view?.size ?? 0.05}"> <span id="av-sv">${Math.round((view?.size ?? 0.05) * 100)} cm</span></label>
    <button class="small-btn" id="av-undo" title="Undo the last paint (Ctrl+Z)">Undo <kbd>Ctrl+Z</kbd></button><button class="small-btn" id="av-redo" title="Put back the paint Undo took away (Ctrl+Y or Ctrl+Shift+Z)">Redo <kbd>Ctrl+Y</kbd></button>
    <span class="small muted">${ar ? `into: <b>${esc(ar.phase || 'segment')}${ar.event ? ' · ' + esc(ar.event) : ''}</b>` : ''}<span title="N Navigate · L Lasso · B Brush · E Erase · [ ] brush size · Ctrl+Z undo · hold Space = Navigate while held · M Harris matrix"> · keys ⓘ</span></span>`;
  s.querySelectorAll('.av-tool').forEach(b => { b.onclick = () => { b.blur(); setToolKey(b.dataset.t); }; });
  $('av-erase').onchange = (e) => { view.erase = e.target.checked; renderTools(); };
  $('av-size').oninput = (e) => { view.size = +e.target.value; $('av-sv').textContent = `${Math.round(view.size * 100)} cm`; };
  $('av-undo').onclick = () => undoAny();
  $('av-redo').onclick = () => redoAny();
}

async function savePicture() {
  if (!view || !cur) return;
  const A = ensure(), it = items()[cur];
  const regs = A.regions.filter(r => r.trench === it.trench && Object.keys(r.faces || {}).length);
  const cap = [`${it.title || cur}${it.phase ? ` (${it.phase})` : ''} · ${D.project().name} · ${new Date().toISOString().slice(0, 10)}`,
               A.attrib !== false ? attributionText() || $('av-attrib').textContent : '',
               ...regs.map(r => `■ ${r.phase || 'segment'}${r.event ? ' — ' + r.event : ''}${(r.links || []).length ? ' [' + r.links.map(l => l.id).join(', ') + ']' : ''}`)];
  const blob = await view.toJPG(cap);
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `${(it.title || 'reconstruction').replace(/[^\w-]+/g, '_')}_${new Date().toISOString().slice(0, 10)}.jpg`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000); D.toast(`Saved ${a.download}`);
}

// ---- right: details, polygons, segments ---------------------------------------
export const regionColour = (r) => {
  const A = D.project().architecture; if (!r) return '#999999';
  const ph = r.phase || '';
  if (!A.phaseColors[ph]) A.phaseColors[ph] = PHASE_COLOURS[Object.keys(A.phaseColors).length % PHASE_COLOURS.length];
  return A.phaseColors[ph];
};

function renderHarrisInfo() {
  const root = $('ar-info'); if (!root) return;
  const A = ensure(), t = trenchOfCur(), r = A.regions[activeRegion];
  if (!r || r.trench !== t) { root.innerHTML = '<div class="ar-h">Selected segment</div><div class="muted">Click a segment in the matrix to see and edit its phase, event, notes and linked structures here.</div>'; return; }
  const phases = [...new Set([...Object.values(A.items).map(i => i.phase).filter(Boolean), ...A.regions.map(x => x.phase).filter(Boolean)])];
  root.innerHTML = `<div class="ar-h">Selected segment</div>${ctxDatalist(t)}<datalist id="ar-phases">${phases.map(p => `<option>${esc(p)}</option>`).join('')}</datalist>${regionCardHTML(r, activeRegion, t)}`;
  bindSegments(root);
}
function renderInfo() {
  if (sub === 'build') return renderBuildPanels();
  if (sub === 'renders') return renderRendersInfo();
  if (sub === 'harris') return renderHarrisInfo();
  const root = $('ar-info'); if (!root) return;
  const A = ensure(), it = A.items[cur];
  if (!it) {
    // no reconstruction model chosen: a reconstruction can still be built from the segments of a trench's End of Season model
    const t = trenchOfCur();
    const ce = curEos && eosEntries().find(x => x.p === curEos);
    if (ce) {                                                              // an End of Season model is chosen: its details, and the segments painted on it
      root.innerHTML = `<div class="ar-h">End of Season model</div><div class="ar-sec"><h3>${esc(ce.p.split('/').pop().replace(/\.[^.]+$/, '').replace(/_+/g, ' '))}</h3><div class="small muted">${esc(ce.p)}</div>
        <div class="small">${[ce.trench ? `Trench ${esc(ce.trench)}` : '<span class="error">trench not set: right-click the model in Contents → Reassign</span>', ce.year && esc(ce.year)].filter(Boolean).join(' · ')}</div>
        ${ce.missing ? '<div class="error small">Not in the project model list now: its folder is not linked in this browser (Project → Relink folders).</div>' : ''}
        ${groupOf(ce.p).length > 1 ? `<div class="small"><b>Shown together with:</b> ${groupOf(ce.p).filter(x => x !== ce.p).map(x => esc(x.split('/').pop().replace(/\.[^.]+$/, ''))).join(', ')} <span class="muted">(paint across them; use the button on the left to change)</span></div>` : ''}
        <div class="row"><button id="ar-eos-remove" class="danger" title="Takes it off the Architecture tab; the model stays in the project layers">Remove from this tab</button></div></div>` + importSection(ce) + polygonSection() + segmentSection();
      $('ar-eos-remove').onclick = () => eosHide(ce.p);
      bindImport(ce);
      bindPolygons(root);
      bindSegments(root);
      return;
    }
    root.innerHTML = `<div class="muted">Choose an End of Season model or a reconstruction on the left, or add one. Or open a trench's End of Season model by its code:</div>
      <div class="ar-sec"><div class="row"><input id="bd-trench" placeholder="Trench, e.g. P" value="${esc(t)}" style="width:8em"><button id="bd-open" class="small-btn primary">Open this trench's End of Season model</button></div></div>` +
      (t ? (sub === 'build' ? buildSection({ A, trench: t, esc, activeRegion: () => activeRegion }) + segmentSection() : segmentSection()) : '');
    $('bd-open').onclick = () => { pickTrench = $('bd-trench').value.trim(); curEos = ''; framed = null; syncView(true); renderAll(); };
    if (t) { bindSegments(root); if (sub === 'build') bindBuild(root, buildCtx(A)); }
    return;
  }
  const f = (k, label, area, list) => `<label class="ar-f">${label}${area ? `<textarea data-k="${k}" rows="3">${esc(it[k] || '')}</textarea>`
    : `<input data-k="${k}" value="${esc(it[k] || '')}"${list ? ` list="${list}"` : ''}>`}</label>`;
  const islands = [...new Set(Object.values(A.items).map(i => i.island).filter(Boolean))];
  const detailsHtml = `<div class="ar-h">Selected model</div><div class="ar-sec"><h3>${esc(it.title || cur)}</h3><div class="small muted">${esc(cur)}</div>
    <details open><summary>Details</summary>
      ${f('title', 'Title')}${f('island', 'Island', false, 'ar-islands')}${f('trench', 'Trench')}${f('building', 'Building / structure')}${f('phase', 'Phase (from the file name; change if wrong)')}
      ${f('author', 'Made by')}${f('date', 'Date')}${f('sources', 'Evidence it is based on', true)}${f('notes', 'Notes', true)}
      <datalist id="ar-islands">${islands.map(i => `<option>${esc(i)}</option>`).join('')}</datalist>
      <div class="row"><label class="small"><input type="checkbox" id="ar-attrib" ${A.attrib !== false ? 'checked' : ''}> Show who made it on screen and in exports</label></div>
      <div class="row"><button id="ar-remove" class="danger" title="Takes it out of Architecture; the model stays in the project">Not a reconstruction</button></div></details></div>`;
  const html = sub === 'build' ? `<div class="ar-sec"><b>${esc(it.title || cur)}</b> <span class="small muted">${esc(it.phase || '')}</span></div>` + buildSection({ A, trench: trenchOfCur(), esc, activeRegion: () => activeRegion }) + segmentSection()
    : detailsHtml + polygonSection() + segmentSection();
  root.innerHTML = html;
  root.querySelectorAll('[data-k]').forEach(inp => {
    inp.oninput = () => { it[inp.dataset.k] = inp.value; D.markDirty(); updateAttribution(); renderAttrib(); };
    inp.onchange = () => { renderList(); if (inp.dataset.k === 'trench') { syncView(true); renderTools(); renderInfo(); } };
  });
  if (sub !== 'build') {
    $('ar-attrib').onchange = (e) => { A.attrib = e.target.checked; D.markDirty(); updateAttribution(); renderAttrib(); };
    $('ar-remove').onclick = () => { removeModel(cur); const n = Object.keys(items())[0]; if (n) selectItem(n); else { cur = null; renderAll(); syncView(true); } };
    bindPolygons(root);
  }
  bindSegments(root);
  if (sub === 'build') bindBuild(root, buildCtx(A));
  if (matrixOn) renderMatrix();
}

// Undo: in the Create reconstruction tab it first undoes the last change to the recipe (wall dragged, height typed,
// opening moved...); when there is none, or in the other tabs, it undoes the last paint stroke.
// a part made from a library model: load its template when a recipe first needs it, then redraw
const assetPending = new Set();
async function loadAsset(id) {
  if (assetPending.has(id) || RECON.hasAsset(id)) return;
  const as = ensure().assets.find(a => a.id === id); if (!as) return;
  assetPending.add(id);
  try {
    const { tpl, size } = await ASSETS.loadTemplate(as, await D.assetFiles(), () => redrawAssets());
    RECON.registerAsset(id, tpl, size); if (!as.h) as.h = size.z <= 2 ? +size.z.toFixed(2) : 0.4;
  } catch (e) { console.warn('asset', id, e); } finally { assetPending.delete(id); }
  redrawAssets();
}
function redrawAssets() { if (!D.project()) return; if (view) showBuild(view, ensure(), trenchOfCur(), redrawBuild); D.drawBuilds?.(); }
RECON.setAssetNeeded((id) => { setTimeout(() => loadAsset(id), 0); });
const texPending = new Set();
async function loadTexture(id) {
  if (texPending.has(id) || RECON.hasTexture(id)) return;
  const t = ensure().textures.find(x => x.id === id); if (!t) return;
  texPending.add(id);
  try {
    const f = (await D.assetFiles()).get(t.file.toLowerCase()); if (!f) throw new Error(`texture ${t.file} is not in the project's .assets folder`);
    const url = URL.createObjectURL(f);
    await new Promise((res, rej) => new THREE.TextureLoader().load(url, (tex) => { RECON.registerTexture(id, tex); res(); }, undefined, rej));
  } catch (e) { console.warn('texture', id, e); } finally { texPending.delete(id); }
  redrawAssets();
}
RECON.setTextureNeeded((id) => { setTimeout(() => loadTexture(id), 0); });
export { loadAsset };
function redoAny() {
  if (sub === 'build' && canRedoBuild(ensure()) && redoBuild(buildCtx(ensure()))) { D.toast('Redid the change to the reconstruction'); return true; }
  if (!view.redoLast()) { D.toast('Nothing to redo', 'bad'); return false; }
  renderInfo(); return true;
}
function undoAny() {
  if (sub === 'build' && canUndoBuild(ensure()) && undoBuild(buildCtx(ensure()))) { D.toast('Undid the last change to the reconstruction'); return true; }
  if (!view.undoLast()) { D.toast('Nothing to undo', 'bad'); return false; }
  renderInfo(); return true;
}
// reconstruction builder (reconbuild.js) ------------------------------------------
const buildCtx = (A) => ({ A, view, D, trench: trenchOfCur(), elementMenu: (ev, id) => elementMenu(ev, id), activeRegion: () => activeRegion, assetLib: () => ensure().assets, loadAsset, rerender: () => { if (sub === 'build') selKind = 'build'; renderInfo(); renderList(); renderTools(); },
  redraw: (live, end) => { if (!live) showBuild(view, A, trenchOfCur(), redrawBuild); D.drawBuilds?.(); if (end) renderInfo(); } });
function redrawBuild(live, end) { const A = ensure(); if (!live) showBuild(view, A, trenchOfCur(), redrawBuild); D.drawBuilds?.(); if (end) renderInfo(); }

// polygons -------------------------------------------------------------------
function polyLayerList() {
  const out = [];
  for (const l of D.layers()) {
    if (l.name === 'structure_polygons') { out.push({ key: 'struct:structure_polygons', label: 'Structure polygons', local: false, name: l.name, hot: true, structOf: 'db:structure_polygons' }); continue; }
    out.push({ key: `db:${l.name}`, label: l.label || l.name, local: false, name: l.name, hot: /struct|archit|wall|build|room|feature|polygon/i.test(`${l.name} ${l.label}`) });
    // the context polygons, reduced to contexts whose type is Structure
    if (/context.*polygon/i.test(`${l.name} ${l.label}`) && !D.layers().some(x => x.name === 'structure_polygons')) out.push({ key: `struct:${l.name}`, label: 'Structure polygons', local: false, name: l.name, hot: true, structOf: `db:${l.name}` });
  }
  for (const q of D.project().queries || []) if (q.local && /polygon|line|shape/.test(q.geomType || '')) out.push({ key: `local:${q.id}`, label: `${q.name} (file)`, local: true, name: q.id, hot: true });
  return out;
}
function polygonSection() {
  const A = ensure(), layers = polyLayerList();
  const row = (l) => `<label class="small ar-pl"><input type="checkbox" data-pl="${esc(l.key)}" ${A.polyLayers.includes(l.key) ? 'checked' : ''}> ${esc(l.label)}</label>`;
  const hot = layers.filter(l => l.hot), more = layers.filter(l => !l.hot);
  const diag = polyDiag && A.polyLayers.some(k => k.startsWith('struct:')) ? `<div class="small ${polyDiag.after ? 'muted' : 'ar-warn'}" id="ar-polydiag">Structure polygons: ${polyDiag.before} ${T.context} polygon${polyDiag.before === 1 ? '' : 's'} near this building, ${polyDiag.after} of them belong to a Structure (the database lists ${polyDiag.structs} Structure ${polyDiag.structs === 1 ? T.context : T.contexts}).${polyDiag.after ? '' : (polyDiag.structs ? ` The outlines of the Structures are probably kept in another table, not in the ${T.context} polygons: run <code>py server.py --structures</code> and send me the whole output, and I will point this layer at them.` : ` No Structure ${T.contexts} were found for this trench.`)}</div>` : '';
  const list = polyFeat.length ? `<div class="small muted">${polyFeat.length} shape${polyFeat.length === 1 ? '' : 's'} near this building</div>` : '';
  return `<div class="ar-sec"><details open><summary>Structures and architectural polygons</summary>
    <div class="small muted">Tick the layers to draw next to the model; only shapes near this building are drawn.</div>
    ${hot.map(row).join('') || '<div class="muted small">No polygon layers found in the configuration.</div>'}
    ${more.length ? `<details><summary class="small">More layers (${more.length})</summary>${more.map(row).join('')}</details>` : ''}
    <div class="row"><button id="ar-pfile" class="small-btn" title="A shapefile (.shp with .dbf and .prj) or GeoPackage: it becomes a layer of the project, then appears in this list">Load from file…</button><input type="file" id="ar-pfile-in" multiple accept=".shp,.dbf,.prj,.cpg,.gpkg" hidden></div>
    ${polyFeat.length && A.regions[activeRegion] ? `<div class="row"><button id="ar-split" class="small-btn" title="Each polygon takes the painted triangles inside it as a segment of its own, linked to its Structure ${T.context}">Split painted segment by polygon</button></div>` : ''}
    ${diag}${list}</details></div>`;
}
function bindPolygons(root) {
  root.querySelectorAll('[data-pl]').forEach(c => { c.onchange = () => {
    const a = ensure(); a.polyLayers = a.polyLayers.filter(k => k !== c.dataset.pl); if (c.checked) a.polyLayers.push(c.dataset.pl);
    D.markDirty(); loadPolygons();
  }; });
  const sp = root.querySelector('#ar-split'); if (sp) sp.onclick = () => splitByPolygons();
  const fi = root.querySelector('#ar-pfile-in');
  root.querySelector('#ar-pfile').onclick = () => fi.click();
  fi.onchange = async () => { await D.addShapefiles([...fi.files], { stay: true }); renderInfo(); };
}
/** The rings of a polygon feature, as lists of [x, y] (absolute coordinates). */
const ringsOf = (g) => !g ? [] : g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : [];
/** Which Structure context a polygon belongs to (matched by uuid, else trench + context number, else the key). */
function structOfFeature(f, t) {
  const p = f.properties || {}, pool = structPool(t);
  return pool.find(c => p.uuid != null && String(c.uuid) === String(p.uuid))
    || pool.find(c => [`${t}/${c.identifier}`].includes(String(p.context_key)) || (p.context != null && String(c.identifier) === String(p.context) && (p.trench == null || String(p.trench) === String(t))))
    || (p.identifier != null && pool.find(c => String(c.identifier) === String(p.identifier))) || null;
}
/** Cut the painted segment along the Structure polygons: each polygon takes the triangles inside it as a segment of its own,
 *  linked to that Structure; what lies outside every polygon stays in the original segment. */
function splitByPolygons() {
  const A = ensure(), r = A.regions[activeRegion]; if (!r) { D.toast('Choose the segment to split first (Build from this)'); return 0; }
  const t = r.trench || trenchOfCur(), structs = polyFeat.filter(f => f.__layer === 'Structure polygons'), feats = structs.length ? structs : polyFeat;
  if (!feats.length) { D.toast('Tick Structure polygons first so there is something to split by'); return 0; }
  const o = D.toLocal([0, 0, 0]), off = [-o.x, -o.y, -o.z], base = A.regions.length;
  const shapes = feats.map((f, k) => ({ f, rings: ringsOf(f.geometry), code: base + k })).filter(x => x.rings.length);
  shapes.forEach(sh => A.regions.push({ id: `rg${Date.now().toString(36)}${sh.code}`, trench: t, phase: r.phase || '', event: r.event || '', notes: '', faces: {}, tri: {}, links: [] }));
  const counts = view.splitRegion(activeRegion, shapes, off), keep = [];
  let made = 0;
  shapes.forEach((sh, k) => {
    const reg = A.regions[sh.code];
    if (!counts[k]) { reg.drop = true; return; }
    const c = structOfFeature(sh.f, t), p = sh.f.properties || {}, id = c ? String(c.identifier) : (p.context ?? p.identifier ?? '');
    if (c) reg.links.push({ uuid: c.uuid, id, title: c.title || '', type: c.context_type || '' }); else if (id !== '') reg.links.push({ id: String(id), typed: true });
    if (id !== '') reg.event = [r.event, `Structure ${id}`].filter(Boolean).join(' · ');
    made++;
  });
  for (let i = A.regions.length - 1; i >= base; i--) if (A.regions[i].drop) { view.dropRegion(i); A.regions.splice(i, 1); }
  view.persist(); view.rebuildOverlay(); D.markDirty();
  if (made) D.logChange('Architecture', `segment ${r.phase || ''} ${r.event || ''} split into ${made} by Structure polygons`);
  D.toast(made ? `Split into ${made} segment${made === 1 ? '' : 's'} by polygon, each linked to its Structure` : 'No painted triangles lie inside the polygons on show');
  renderInfo(); renderTools(); renderList(); renderMatrix();
  return made;
}
let polyDiag = null;     // what the Structure polygons layer found: { before, after, structs } (shown under the layer list)
const structCount = () => [...ctxCache.values()].reduce((n, c) => n + (c || []).filter(isStructType).length, 0);
async function loadPolygons() {
  if (!view) return;
  const A = ensure(), layers = polyLayerList().filter(l => A.polyLayers.includes(l.key));
  const box = areaBox();
  const groups = [], feats = [];
  for (const [i, l] of layers.entries()) {
    let fs = polyCache.get(l.structOf || l.key);
    if (!fs) {
      try { fs = l.local ? (D.project().localLayers?.[l.name]?.features || []) : (await D.api.features(l.name, [], D.project().crs)).features || []; }
      catch (e) { D.toast(`${l.label}: ${e.message}`, 'bad'); fs = []; }
      polyCache.set(l.structOf || l.key, fs);
    }
    let near = box ? fs.filter(f => touches(f.geometry, box)) : fs;
    if (l.structOf) { const before = near.length; near = await onlyStructures(near); polyDiag = { before, after: near.length, structs: structCount(near, before, box) }; }
    for (const f of near) f.__layer = l.label;
    groups.push({ color: l.structOf ? '#7a3b00' : ['#d9381e', '#1e6fd9', '#1ea35a', '#b8860b', '#8e44ad'][i % 5], features: near, structOf: l.structOf }); feats.push(...near);
  }
  for (const g of groups) if (g.structOf) {                                  // a shape is drawn once: Structure polygons win over the plain context polygons
    const mine = new Set(g.features), base = groups.find(x => !x.structOf && x.features.some(f => mine.has(f)));
    if (base) base.features = base.features.filter(f => !mine.has(f));
  }
  if (!layers.some(l => l.structOf)) polyDiag = null;
  polyFeat = feats;
  view.setPolygons(groups, D.toLocal, box ? box.zMid : 0);
  renderTools();
  if ($('ar-info') && layers.length) renderInfo();
}
/** Keep the context polygons whose context is of type Structure (matched by uuid, else trench + context number). */
async function onlyStructures(fs) {
  const trenches = [...new Set(fs.map(f => String(f.properties?.trench ?? String(f.properties?.context_key || '').split('/')[0])).filter(Boolean))];
  const ids = new Set(), keys = new Set();
  for (const t of trenches) {
    let c = ctxCache.get(t);
    if (!c) { try { c = (await D.api.matrix(t)).contexts || []; } catch { c = []; } ctxCache.set(t, c); }
    for (const x of c.filter(isStructType)) { ids.add(String(x.uuid)); keys.add(`${t}/${x.identifier}`); }
  }
  return fs.filter(f => { const p = f.properties || {}; if (p.context_type != null) return isStructType(p); return ids.has(String(p.uuid)) || keys.has(`${p.trench}/${p.context}`) || keys.has(String(p.context_key)); });
}
/** XY box (absolute coordinates) of what is on show, with a margin. */
function areaBox() {
  if (!view) return null;
  const b = new THREE.Box3();
  for (const g of [view.reconG, view.eosG]) if (g.children.length) b.union(new THREE.Box3().setFromObject(g));
  if (b.isEmpty()) return null;
  const o = D.manager.origin, m = 3;
  return { x0: b.min.x + o[0] - m, x1: b.max.x + o[0] + m, y0: b.min.y + o[1] - m, y1: b.max.y + o[1] + m, zMid: (b.min.z + b.max.z) / 2 + o[2] };
}
function touches(g, b) {
  let hit = false;
  const pt = (q) => { if (q[0] >= b.x0 && q[0] <= b.x1 && q[1] >= b.y0 && q[1] <= b.y1) hit = true; };
  const walk = (c) => { if (hit || !c) return; if (typeof c[0] === 'number') pt(c); else for (const x of c) walk(x); };
  walk(g?.coordinates); return hit;
}

// segments -------------------------------------------------------------------
function regionCardHTML(r, i, t) {                       // t = the trench of this segment (its Structures are offered for the link)
  const A = ensure();
  const count = (r) => Object.values(r.tri || {}).length ? Object.entries(r.faces || {}).reduce((n, [, a]) => n + a.filter((_, k) => k % 2).reduce((x, y) => x + y, 0), 0) : 0;
  return `<div class="rg${i === activeRegion ? ' on' : ''}" data-i="${i}">
      <div class="rg-head"><input type="color" class="rg-col" value="${regionColour(r)}" title="Colour of this phase"><b>${esc(r.phase || 'no phase')}</b>${r.trench && r.trench !== trenchOfCur() ? ` <span class="ar-tag" title="This segment belongs to another trench shown together with this one">Trench ${esc(r.trench)}</span>` : ''}<span class="muted small">${esc(r.event || '')}</span>
        <span class="small muted">${count(r).toLocaleString()} triangles${r.stale ? ' · the model changed: re-paint' : ''}</span>${(() => { const si = r.stale && view?.staleInfo?.get(r.id); return si ? `<div class="small error" title="The paint is kept in the project and is NOT erased by saving. It was made on a model of ${si.saved ?? '?'} triangles; the model on show now has ${si.now}. A model above the size limit in Settings loads as a simplified preview: raise the limit (0 = no limit) and use Load full detail in the model's info, and the paint comes back.">Painted on ${Number(si.saved || 0).toLocaleString()} triangles, the model now has ${si.now.toLocaleString()}: if it is a simplified preview, load its full detail and the paint returns.</div>` : ''; })()}</div>
      <div class="row"><input data-rk="phase" list="ar-phases" value="${esc(r.phase || '')}" placeholder="Phase"><input data-rk="event" value="${esc(r.event || '')}" placeholder="Event"></div>
      <textarea data-rk="notes" rows="3" placeholder="Observations: what shows this phase / event, evidence, ideas for the reconstruction…">${esc(r.notes || '')}</textarea>
      ${linksHTML(r, t)}
      <div class="row"><button class="small-btn rg-use">${i === activeRegion ? 'Building from this' : 'Build from this'}</button><button class="small-btn rg-del danger">Delete</button></div></div>`;
}
function segmentSection() {
  const A = ensure(), t = trenchOfCur();
  if (!eosPathsAll().length) return `<div class="ar-sec"><details open><summary>Segments of the End of Season model</summary><div class="muted small">No End of Season model found for trench ${esc(t) || '(not set)'}. Set the trench in Details; the EoS model must be named like QEoS2026, P_EoS_2026 or “end of season”.</div></details></div>`;
  const phases = [...new Set([...Object.values(A.items).map(i => i.phase).filter(Boolean), ...A.regions.map(r => r.phase).filter(Boolean)])];
  const inPlay = trenchesInPlay(), rows = A.regions.map((r, i) => ({ r, i })).filter(x => inPlay.includes(x.r.trench));
  const count = (r) => Object.values(r.tri || {}).length ? Object.entries(r.faces || {}).reduce((n, [, a]) => n + a.filter((_, k) => k % 2).reduce((x, y) => x + y, 0), 0) : 0;
  return `<div class="ar-sec"><details open><summary>Segments of the End of Season model (trench ${esc(t)})</summary>
    <div class="small muted">Colour parts of the EoS model to attribute them to a phase or reconstruction event, and write what you observe: it is kept to build future reconstructions from. Choose a segment, then use Lasso or Brush above the view.</div>
    ${inPlay.map(ctxDatalist).join('')}<datalist id="ar-phases">${phases.map(p => `<option>${esc(p)}</option>`).join('')}</datalist>
    ${inPlay.length > 1 ? `<div class="small muted">Shown together: ${inPlay.map(x => `trench ${esc(x)}`).join(' + ')}. A new segment can be painted across all of the models on show.</div>` : ''}
    <div class="row"><input id="rg-phase" list="ar-phases" placeholder="Phase, e.g. Phase I"><input id="rg-event" placeholder="Event, e.g. wall rebuilt">${inPlay.length > 1 ? `<select id="rg-trench" title="The trench the new segment belongs to">${inPlay.map(x => `<option value="${esc(x)}">Trench ${esc(x)}</option>`).join('')}</select>` : ''}<button id="rg-new" class="primary">New segment</button><button id="rg-mx" class="small-btn" title="Order the segments: what is later than what (M)">Harris matrix…</button></div>
    ${rows.map(({ r, i }) => regionCardHTML(r, i, r.trench || t)).join('') || '<div class="muted small">No segments yet: type a phase and event, then New segment.</div>'}
    </details></div>`;
}
function bindSegments(root) {
  const A = ensure();
  const nb = root.querySelector('#rg-new');
  if (nb) root.querySelector('#rg-mx').onclick = () => toggleMatrix(true);
  if (nb) nb.onclick = () => {
    A.regions.push({ id: `rg${Date.now().toString(36)}`, trench: root.querySelector('#rg-trench')?.value || trenchOfCur(), phase: root.querySelector('#rg-phase').value.trim() || items()[cur]?.phase || '', event: root.querySelector('#rg-event').value.trim(), notes: '', faces: {}, tri: {} });
    activeRegion = A.regions.length - 1; view.active = activeRegion; D.markDirty();
    D.logChange('Architecture', `segment added to the EoS model of trench ${A.regions[A.regions.length - 1].trench}`);
    if (view.tool === 'orbit') view.setTool('lasso');
    renderInfo(); renderTools(); renderList();
  };
  root.querySelectorAll('.rg').forEach(el => {
    const i = +el.dataset.i, r = A.regions[i];
    el.querySelectorAll('[data-unlink]').forEach(a => { a.onclick = (ev) => { ev.preventDefault(); r.links.splice(+a.dataset.unlink, 1); D.markDirty(); renderInfo(); renderMatrix(); }; });
    el.querySelector('.rg-link').onchange = (e) => addLink(r, e.target.value);
    el.querySelector('.rg-use').onclick = () => { activeRegion = i; view.active = i; view.rebuildOverlay(); renderInfo(); renderTools(); };
    el.querySelector('.rg-del').onclick = () => {
      if (!window.confirm('Delete this segment and its notes? The EoS model is not changed.')) return;
      view.dropRegion(i); view.shiftCodes(i); A.regions.splice(i, 1);
      if (activeRegion === i) activeRegion = -1; else if (activeRegion > i) activeRegion--;
      view.active = activeRegion; view.regions = A.regions; view.rebuildOverlay(); view.persist(); renderInfo(); renderTools(); renderList();
    };
    el.oncontextmenu = (ev) => { if (ev.target.closest('input,textarea,select')) return; ev.preventDefault();
      archMenu(ev, `Segment · ${r.phase || 'no phase'}${r.event ? ' · ' + r.event : ''}`, [{ label: 'Build from this', fn: () => el.querySelector('.rg-use').click() }, { label: 'Delete this segment…', danger: true, fn: () => el.querySelector('.rg-del').click() }]); };
    el.querySelector('.rg-col').oninput = (e) => { A.phaseColors[r.phase || ''] = e.target.value; D.markDirty(); view.rebuildOverlay(); };
    el.querySelectorAll('[data-rk]').forEach(inp => {
      inp.oninput = () => { r[inp.dataset.rk] = inp.value; D.markDirty(); };
      inp.onchange = () => { if (inp.dataset.rk !== 'notes') { view.rebuildOverlay(); renderInfo(); renderTools(); renderList(); } };
    });
  });
  view.active = activeRegion;
}

// ---- phases ticked in the left list: show only those segments, EoS very faded ----------------
const naturalCmp = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
/** Phases that have segments in this trench, earliest first (order set in the matrix panel, else by name). */
function phaseList(t) {
  const A = ensure(), ord = A.matrix.phaseOrder;
  const ph = [...new Set(A.regions.filter(r => r.trench === t).map(r => r.phase || ''))];
  const ix = (p) => { const i = ord.indexOf(p); return i < 0 ? 1e6 : i; };
  return ph.sort((a, b) => (ix(a) - ix(b)) || naturalCmp(a, b));
}
// ---- import a reconstruction from a file onto an End of Season model's trench and a phase ----
const MODEL_RE = /\.(obj|dae|fbx|glb|gltf|ply|stl)$/i;
let impPhase = '';
function importSection(ce) {
  const A = ensure(), t = ce.trench;
  const phs = [...new Set([...phaseList(t), ...Object.values(A.items).filter(i => i.trench === t).map(i => i.phase), ...(A.matrix?.phaseOrder || [])].filter(Boolean))];
  return `<div class="ar-sec"><h3>Reconstruction from a file</h3>
    <div class="small muted">Bring in a reconstruction made elsewhere (an OBJ with its MTL and texture images, or a GLB, PLY, …). It is copied into this trench's folder in the project and listed under this End of Season model, in the phase you give.</div>
    <label class="ar-f">Phase <input id="ar-imp-phase" list="ar-imp-phases" placeholder="e.g. Phase 2" value="${esc(impPhase)}" autocomplete="off"></label><datalist id="ar-imp-phases">${phs.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
    <div class="row"><button id="ar-imp" class="small-btn primary" ${t ? '' : 'disabled'} title="${t ? 'Choose the model file together with its .mtl and the texture images' : 'The trench of this model is not set: right-click it in Contents → Reassign'}">Import reconstruction from file…</button></div>
    <div id="ar-imp-msg" class="small"></div></div>`;
}
async function pickModelFiles() {
  if (window.showOpenFilePicker) {
    try { return await window.showOpenFilePicker({ multiple: true, id: 'web3dgis-add', types: [{ description: '3D model with materials and textures', accept: { 'application/octet-stream': ['.obj', '.dae', '.fbx', '.glb', '.gltf', '.bin', '.ply', '.stl', '.mtl', '.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tga', '.json'] } }] }); }
    catch (e) { if (e.name === 'AbortError') return []; throw e; }
  }
  return new Promise(res => { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.onchange = () => res([...i.files]); i.oncancel = () => res([]); i.click(); });
}
function bindImport(ce) {
  const b = $('ar-imp'); if (!b) return;
  $('ar-imp-phase').oninput = (e) => { impPhase = e.target.value; };
  b.onclick = async () => {
    const msg = $('ar-imp-msg'), say = (t, bad) => { if (msg) { msg.textContent = t; msg.className = 'small' + (bad ? ' error' : ''); } };
    try {
      const phase = ($('ar-imp-phase').value || '').trim(), handles = await pickModelFiles(); if (!handles.length) return;
      const obj = handles.find(h => MODEL_RE.test(h.name));
      if (!obj) return say('Include the model file (.obj, .dae, .fbx, .glb/.gltf, .ply or .stl), with its .mtl and texture images.', true);
      const stem = obj.name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '_'), top = ce.p.includes('/') ? ce.p.split('/')[0] : `Trench${ce.trench}`;
      const grey = !handles.some(h => /\.(jpe?g|png|webp|bmp)$/i.test(h.name));
      say('Copying into the project…');
      const r = await D.importModelFiles(handles, `${top}/${stem}`);
      const ps = r.paths.filter(p => MODEL_RE.test(p));
      if (!ps.length) return say(r.skipped.length ? `Already in the project, not overwritten: ${r.skipped.join(', ')}` : 'Nothing new was added.', true);
      addModels(ps); const A = ensure(), made = ps.filter(p => A.items[p]);
      if (!made.length) return say('The file name looks like an End of Season model, so it was not listed as a reconstruction: rename it and import again.', true);
      for (const p of made) { const it = A.items[p]; it.trench = ce.trench; it.island = D.islandOf?.(ce.trench) || it.island; if (phase) it.phase = phase; }
      impPhase = phase; D.markDirty(); D.logChange('Architecture', `reconstruction imported from file: ${stem}${phase ? `, ${phase}` : ''}`);
      D.toast?.(`Imported ${stem} as a reconstruction of trench ${ce.trench}${phase ? `, ${phase}` : ''}${grey ? ' (no texture image: it will be grey)' : ''}`);
      startPictures(); selectItem(made[0]);
    } catch (e) { console.error(e); say(e.message || String(e), true); }
  };
}
function phaseBlock(t) {
  if (!t) return '';
  const A = ensure(), phs = phaseList(t); if (!phs.length) return '';
  const sel = phaseSel.get(t) || new Set();
  const n = (p) => A.regions.filter(r => r.trench === t && (r.phase || '') === p).length;
  return `<div class="ar-ph" data-t="${esc(t)}"><div class="small"><b>Show segmented phases</b> <a href="#" data-ph-all>all</a> · <a href="#" data-ph-none>none</a></div>
    ${phs.map(p => `<label class="ar-phl"><input type="checkbox" data-ph="${esc(p)}" ${sel.has(p) ? 'checked' : ''}><span class="ar-sw" style="background:${regionColour({ phase: p })}"></span>${esc(p || 'no phase')} <span class="muted small">${n(p)}</span></label>`).join('')}
    ${sel.size ? `<label class="small ar-fadeEos" title="How much of the End of Season model stays visible behind the ticked phases">EoS behind <input type="range" class="ar-eosfade" min="0" max="1" step="0.02" value="${eosFade}"></label>` : ''}</div>`;
}
function bindPhaseBlocks(root) {
  root.querySelectorAll('.ar-ph').forEach(el => {
    const t = el.dataset.t;
    const setSel = (set) => {
      if (set.size && !(phaseSel.get(t)?.size)) Object.assign(flags, { recon: false, eos: true, segs: true });   // showing phases: the segments over a faded EoS model (the boxes above can change it afterwards)
      if (!set.size && phaseSel.get(t)?.size) Object.assign(flags, { recon: true, eos: true, segs: true });   // no phase ticked: everything again
      phaseSel.set(t, set);
      if (trenchOfCur() !== t) { const e = eosEntries().find(x => x.trench === String(t).toUpperCase() && !x.missing), first = Object.keys(items()).find(p => isArch(p) && items()[p].trench === t); if (e) { selectEos(e.p); return; } if (first) { selectItem(first); return; } }
      applyPhaseSel(true); renderList();
    };
    el.querySelectorAll('[data-ph]').forEach(c => { c.onchange = () => { const set = new Set(phaseSel.get(t) || []); c.checked ? set.add(c.dataset.ph) : set.delete(c.dataset.ph); setSel(set); }; });
    el.querySelector('[data-ph-all]').onclick = (e) => { e.preventDefault(); setSel(new Set(phaseList(t))); };
    el.querySelector('[data-ph-none]').onclick = (e) => { e.preventDefault(); setSel(new Set()); };
    const f = el.querySelector('.ar-eosfade'); if (f) f.oninput = () => { eosFade = +f.value; applyPhaseSel(false); };
  });
}
function applyPhaseSel(redraw = true) {
  if (!view) return;
  const s = phaseSel.get(trenchOfCur());
  view.phaseOnly = s && s.size ? new Set(s) : null; view.eosFade = eosFade;
  view.setFlags(flags); renderTools(); if (redraw) view.rebuildOverlay();
}

// ---- Structures / contexts of the database, to link segments to ---------------------------
function ensureCtx(t) {
  if (!t || ctxCache.has(t) || !D.api) return;
  ctxCache.set(t, null);                                                   // null = loading
  D.api.matrix(t).then(d => d.contexts || []).catch(() => []).then(c => { ctxCache.set(t, c); if (trenchesInPlay().includes(t)) renderInfo(); });
}
// Only contexts whose context type is "Structure" can be linked (the same type column that
// says Fill / Deposit, Surface ...); deposits and other contexts are not offered.
const isStructType = (c) => /^\s*structure/i.test(c?.context_type || '');
const structPool = (t) => (ctxCache.get(t) || []).filter(isStructType);
function linksHTML(r, t) {
  const cx = ctxCache.get(t), pool = structPool(t);
  return `<div class="rg-links"><div class="small"><b>Structure</b></div>
    <div class="rg-chips">${(r.links || []).map((l, k) => `<span class="rg-chip" title="${esc([l.title, l.type].filter(Boolean).join(' · ') || (l.typed ? 'typed, not found in the database list' : ''))}">${esc(l.id)}${l.title ? ' · ' + esc(l.title) : ''} <a href="#" data-unlink="${k}" title="Remove the link">✕</a></span>`).join('')}</div>
    <input class="rg-link" list="${ctxListId(t)}" placeholder="${cx ? (pool.length ? `Add: pick a Structure number (${pool.length} in trench ${esc(t)})` : `No ${T.contexts} of type Structure in trench ${esc(t)}`) : (cx === null ? `Loading the ${T.contexts}…` : `No ${T.context} list from the database: type the Structure number`)}"></div>`;
}
const ctxListId = (t) => (t === trenchOfCur() ? 'ar-ctx' : `ar-ctx-${t}`);        // one list per trench on show
const ctxDatalist = (t) => `<datalist id="${ctxListId(t)}">${structPool(t).map(c => `<option value="${esc(c.identifier)}">${esc([c.title, c.context_type].filter(Boolean).join(' · '))}</option>`).join('')}</datalist>`;
function addLink(r, v) {
  v = String(v || '').trim(); if (!v) return;
  const tr = r.trench || trenchOfCur(), list = ctxCache.get(tr), c = structPool(tr).find(x => String(x.identifier) === v);
  if (list?.length && !c) { D.toast(`${v} is not a Structure in trench ${tr}: only ${T.contexts} of type Structure can be linked`); return; }
  r.links ||= [];
  if (r.links.some(l => l.id === (c ? String(c.identifier) : v))) return;
  r.links.push(c ? { uuid: c.uuid, id: String(c.identifier), title: c.title || '', type: c.context_type || '' } : { id: v, typed: true });
  D.markDirty(); D.logChange('Architecture', `segment ${r.phase || ''} ${r.event || ''} linked to ${v}`);
  if (!c) D.toast(`${v} is not in the database list for trench ${tr}: kept as typed`);
  renderInfo(); renderMatrix();
}

// ---- tool keys ---------------------------------------------------------------------------
let spaceFrom = null;                                   // tool to go back to when Space is let go
function setToolKey(t) { if (!view) return; view.setTool(t); renderTools(); }
// Keys are ignored while typing text (not for tick boxes, sliders or buttons). A drop-down list keeps its own
// letter-search, except that M and Esc always leave the matrix (so the matrix can never trap you).
const typingIn = (tg) => !!tg && (tg.tagName === 'TEXTAREA' || tg.isContentEditable || (tg.tagName === 'INPUT' && !/^(checkbox|radio|range|button|submit|color|file)$/.test(tg.type)));
function keyActive(e, allowSelect = false) {
  const el = $('arch'); if (!el || el.hidden || !view || !D.project()) return false;
  const tg = e.target; if (typingIn(tg) || (tg && tg.tagName === 'SELECT' && !allowSelect)) return false;
  return !e.altKey;
}
document.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (matrixOn && (k === 'm' || k === 'escape') && !e.ctrlKey && !e.metaKey && keyActive(e, true)) { e.preventDefault(); document.activeElement?.blur?.(); toggleMatrix(false); return; }
  if (!keyActive(e)) return;
  if ((e.ctrlKey || e.metaKey) && k === 'z' && e.shiftKey) { e.preventDefault(); if (!matrixOn) redoAny(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); if (!matrixOn) redoAny(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); if (!matrixOn) undoAny(); return; }
  if (k === 'delete' && !e.ctrlKey && !e.metaKey && sub === 'build' && chosenSet().size) { e.preventDefault(); const n = removeElements(buildCtx(ensure()), [...chosenSet()]); if (n) D.logChange('Architecture', `${n} layer${n === 1 ? '' : 's'} deleted from a reconstruction`); return; }
  if (e.ctrlKey || e.metaKey) return;
  if (k === 'm') { e.preventDefault(); toggleMatrix(); return; }
  if (sub === 'renders' || renderOn) return;                                                    // no painting keys in the Renders tab or the Render view
  if (matrixOn) { if (k.length === 1 && 'nlbe'.includes(k) && eosPaths().length) toggleMatrix(false); else return; }   // a tool key leaves the matrix and picks the tool
  if (k === ' ') { if (view.tool !== 'orbit' || spaceFrom) { e.preventDefault(); if (!e.repeat && !spaceFrom) { spaceFrom = view.tool; setToolKey('orbit'); } } return; }
  if (k === 'n') setToolKey('orbit');
  else if (k === 'l') setToolKey('lasso');
  else if (k === 'b') setToolKey('brush');
  else if (k === 'e') { view.erase = !view.erase; renderTools(); }
  else if (k === '[' || k === ']') { view.size = Math.min(0.5, Math.max(0.01, +(view.size + (k === ']' ? 0.01 : -0.01)).toFixed(2))); renderTools(); }
});
document.addEventListener('keyup', (e) => {
  if (e.key === ' ' && spaceFrom && view) { e.preventDefault(); const t = spaceFrom; spaceFrom = null; setToolKey(t); }
});

// ---- architectural Harris matrix -----------------------------------------------------------
// A Harris matrix of the *segments* of one trench's EoS model (each phase / reconstruction event), not of the
// recorded contexts: later segments are drawn above the ones they sit on, abut, cut or fill. Relationships are
// recorded by hand ("Wall B abuts Wall A") and may be suggested from segments that share a Structure across
// phases. Two layouts: by relationships (levels = longest path from the top, like the context matrix in
// harris.js: redundant lines dropped, loops from contradictory records broken and counted) or in bands by phase.
const segName = (r) => r.event || r.phase || 'segment';
function toggleMatrix(on = !matrixOn) { if (on) setSub('harris'); else if (sub === 'harris') setSub('models'); }
let mxSel = { a: '', k: 'later', b: '' };
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const xml = (s) => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
function buildMatrix() {
  const A = ensure(), M = A.matrix, t = trenchOfCur();
  const regs = A.regions.filter(r => r.trench === t), ids = regs.map(r => r.id), byId = new Map(regs.map(r => [r.id, r]));
  const edges = M.edges.filter(e => byId.has(e.a) && byId.has(e.b));
  const phases = phaseList(t), phIx = (r) => phases.indexOf(r.phase || '');
  const down = harrisReduce(edges.filter(e => e.k !== 'same').map(e => [e.a, e.b]));
  const same = edges.filter(e => e.k === 'same').map(e => [e.a, e.b]);
  let rows, kept, cycles = 0;
  if (M.mode === 'phases') {
    rows = [...phases].reverse().map(p => regs.filter(r => (r.phase || '') === p).sort((a, b) => naturalCmp(segName(a), segName(b))).map(r => r.id));
    kept = down;
  } else {
    const L = harrisLayout(ids, down, same, (id) => { const r = byId.get(id); return `${String(99 - phIx(r)).padStart(3, '0')} ${segName(r)}`; });
    rows = L.rows; kept = L.edges; cycles = L.cycles;
  }
  const rank = new Map((M.order || []).map((id, i) => [id, i]));                       // order set by dragging, left to right within a row
  rows = rows.map(row => row.map((id, i) => [id, rank.has(id) ? rank.get(id) : 1e6 + i]).sort((x, y) => x[1] - y[1]).map(x => x[0]));
  const NW = 142, NH = 46, GX = 16, RH = 84, PAD = 12, TOP = 30, GUT = M.mode === 'phases' ? 96 : 0;
  const width = GUT + Math.max(...rows.map(r => r.length), 1) * (NW + GX) + PAD * 2, height = TOP + rows.length * RH + PAD;
  const xy = new Map(), rowOf = new Map();
  rows.forEach((row, ri) => { const off = GUT + (width - GUT - row.length * (NW + GX)) / 2; row.forEach((id, i) => { xy.set(id, [off + i * (NW + GX) + GX / 2, TOP + ri * RH]); rowOf.set(id, ri); }); });
  const name = D.project().name || '';
  let svg = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Segoe UI, Arial, sans-serif"><rect width="${width}" height="${height}" fill="#fff"/>
    <text x="${PAD}" y="18" font-size="13" font-weight="600" fill="#222">Architectural Harris matrix · trench ${xml(t)} · ${xml(name)} · ${new Date().toISOString().slice(0, 10)}</text>`;
  if (M.mode === 'phases') [...phases].reverse().forEach((p, ri) => { svg += `<rect x="0" y="${TOP + ri * RH - 8}" width="${width}" height="${RH}" fill="${ri % 2 ? '#f6f6f2' : '#fbfbf8'}"/><text x="${PAD}" y="${TOP + ri * RH + NH / 2 + 4}" font-size="12" font-weight="600" fill="${regionColour({ phase: p })}">${xml(trunc(p || 'no phase', 12))}</text><rect data-band="${ri}" x="0" y="${TOP + ri * RH - 8}" width="${GUT}" height="${RH}" fill="#000" fill-opacity="0" style="cursor:grab"><title>Drag up or down to change the order of the phases</title></rect>`; });
  const bad = [];
  for (const [a, b] of kept) {
    const [x1, y1] = xy.get(a), [x2, y2] = xy.get(b), ax = x1 + NW / 2, bx = x2 + NW / 2;
    if (y2 > y1) { const ay = y1 + NH, my = ay + (RH - NH) / 2, e = edges.find(q => q.a === a && q.b === b); svg += `<path d="M${ax} ${ay} V${my} H${bx} V${y2}" fill="none" stroke="#444" stroke-width="1.5"/>${e && e.k !== 'later' ? `<text x="${(ax + bx) / 2 + 3}" y="${my - 3}" font-size="9" fill="#666">${xml(REL[e.k].split(' ')[0])}</text>` : ''}`; }
    else { bad.push([a, b]); const cy = Math.min(y1, y2) - 14; svg += `<path d="M${ax} ${y1} C${ax} ${cy} ${bx} ${cy} ${bx} ${y2}" fill="none" stroke="#c0392b" stroke-width="1.5" stroke-dasharray="5 3"><title>This relationship does not agree with the phase order</title></path>`; }
  }
  for (const [a, b] of same) { const [x1, y1] = xy.get(a), [x2, y2] = xy.get(b); if (y1 === y2) { const [l, r] = x1 < x2 ? [x1 + NW, x2] : [x2 + NW, x1 + 0]; svg += `<path d="M${l} ${y1 + NH / 2} H${r}" stroke="#444" stroke-width="1.5" stroke-dasharray="4 3"/>`; } else svg += `<path d="M${x1 + NW / 2} ${y1 + NH / 2} L${x2 + NW / 2} ${y2 + NH / 2}" stroke="#444" stroke-width="1.5" stroke-dasharray="4 3"/>`; }
  const act = activeRegion >= 0 ? A.regions[activeRegion]?.id : null;
  for (const r of regs) {
    const [x, y] = xy.get(r.id), col = regionColour(r), ls = (r.links || []).map(l => l.id).join(', ');
    svg += `<g data-id="${xml(r.id)}" transform="translate(${x},${y})" style="cursor:grab"><title>${xml(['Drag left or right to change the order within the row', `${r.phase || 'no phase'} · ${r.event || ''}`, ls && `Structure/context: ${ls}`, r.notes].filter(Boolean).join('\n'))}</title>
      <rect width="${NW}" height="${NH}" rx="6" fill="${col}" fill-opacity="0.35" stroke="${col}" stroke-width="${r.id === act ? 4 : 1.5}"/>
      <text x="${NW / 2}" y="19" text-anchor="middle" font-size="12" font-weight="600" fill="#222">${xml(trunc(segName(r), 20))}</text>
      <text x="${NW / 2}" y="35" text-anchor="middle" font-size="10" fill="#444">${xml(trunc([M.mode === 'phases' ? '' : r.phase, ls].filter(Boolean).join(' · '), 26))}</text></g>`;
  }
  svg += '</svg>';
  return { svg, width, height, cycles, bad: bad.length, n: regs.length, regs, edges, phases, t, rows, xy, NW, NH, RH, TOP, mode: M.mode };
}
function renderMatrix() {
  const host = $('av-matrix'); if (!host) return;
  host.hidden = !matrixOn; if (!matrixOn) return;
  const A = ensure(), M = A.matrix, t = trenchOfCur();
  const all = new Set(A.regions.map(r => r.id)); M.edges = M.edges.filter(e => all.has(e.a) && all.has(e.b));
  const m = buildMatrix(), lab = (r) => `${r.phase || 'no phase'} · ${r.event || 'segment'}`;
  const opt = (sel) => m.regs.map(r => `<option value="${esc(r.id)}"${r.id === sel ? ' selected' : ''}>${esc(lab(r))}</option>`).join('');
  if (!m.regs.some(r => r.id === mxSel.a)) mxSel.a = m.regs[0]?.id || '';
  if (!m.regs.some(r => r.id === mxSel.b)) mxSel.b = m.regs[1]?.id || m.regs[0]?.id || '';
  const byId = new Map(m.regs.map(r => [r.id, r]));
  const L = $('ar-list');
  if (L) L.innerHTML = `<div class="mx-side-l"><div><b>Architectural Harris matrix</b> <span class="muted small">trench ${esc(t)}</span></div>
      <div class="small muted">Later segments are drawn higher. Record how the segments relate; the matrix is drawn from that. Click a segment to select it; drag a segment left or right to order it within its row${M.mode === 'phases' ? ', and drag a phase name up or down to reorder the phases' : ''}.</div>
      <div class="row small"><label><input type="radio" name="mx-mode" value="levels" ${M.mode !== 'phases' ? 'checked' : ''}> from the relationships</label><label><input type="radio" name="mx-mode" value="phases" ${M.mode === 'phases' ? 'checked' : ''}> in bands by phase</label></div>
      ${m.regs.length < 2 ? '<div class="muted small">Make at least two segments first.</div>' : `<div class="mx-add"><select id="mx-a">${opt(mxSel.a)}</select>
        <select id="mx-k">${Object.entries(REL).map(([k, v]) => `<option value="${k}"${k === mxSel.k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>
        <select id="mx-b">${opt(mxSel.b)}</select><button id="mx-addbtn" class="primary">Add</button></div>`}
      <div class="mx-edges">${m.edges.map((e, i) => `<div class="mx-e small"><span>${esc(lab(byId.get(e.a)))}</span> <i>${esc(REL[e.k])}</i> <span>${esc(lab(byId.get(e.b)))}</span> <a href="#" data-del="${i}" title="Remove">✕</a></div>`).join('') || '<div class="muted small">No relationships yet.</div>'}</div>
      <div class="row"><button id="mx-suggest" class="small-btn" title="Segments linked to the same Structure in different phases: the later phase is later than the earlier one">Suggest from shared Structures</button></div>
      <details><summary class="small">Phase order (earliest first)</summary>${m.phases.map((p, i) => `<div class="mx-ph small" draggable="true" data-pi="${i}" title="Drag to reorder"><span class="ar-sw" style="background:${regionColour({ phase: p })}"></span> ${esc(p || 'no phase')} <a href="#" data-up="${i}">▲</a> <a href="#" data-dn="${i}">▼</a></div>`).join('')}</details>
      <div class="small ${m.cycles || m.bad ? 'warnline' : 'muted'}">${m.cycles ? `${m.cycles} contradictory relationship${m.cycles > 1 ? 's' : ''} left out (loop). ` : ''}${m.bad ? `${m.bad} red dashed line${m.bad > 1 ? 's disagree' : ' disagrees'} with the phase order.` : ''}</div>
      ${(M.order || []).length ? '<div class="row"><button id="mx-resetorder" class="small-btn" title="Back to the automatic order within the rows">Reset dragged order</button></div>' : ''}
      <div class="row"><button id="mx-svg" class="small-btn">Save SVG</button><button id="mx-png" class="small-btn">Save PNG</button></div></div>`;
  host.innerHTML = `<div class="mx-main" id="mx-main">${m.n ? m.svg : '<div class="muted" style="padding:20px">No segments in trench ' + esc(t) + ' yet.</div>'}</div>`;
  L.querySelectorAll('[name=mx-mode]').forEach(r => { r.onchange = () => { M.mode = r.value; D.markDirty(); renderMatrix(); }; });
  L.querySelectorAll('.mx-add select').forEach(s => { s.onchange = () => { mxSel = { a: $('mx-a').value, k: $('mx-k').value, b: $('mx-b').value }; }; });
  const ab = $('mx-addbtn');
  if (ab) ab.onclick = () => {
    mxSel = { a: $('mx-a').value, k: $('mx-k').value, b: $('mx-b').value };
    if (mxSel.a === mxSel.b) { D.toast('Choose two different segments', 'bad'); return; }
    if (M.edges.some(e => e.k === mxSel.k && ((e.a === mxSel.a && e.b === mxSel.b) || (mxSel.k === 'same' && e.a === mxSel.b && e.b === mxSel.a)))) { D.toast('That relationship is already recorded'); return; }
    M.edges.push({ a: mxSel.a, b: mxSel.b, k: mxSel.k }); D.markDirty(); D.logChange('Architecture', `matrix: ${mxSel.k} relationship added (trench ${t})`); renderMatrix();
  };
  L.querySelectorAll('[data-del]').forEach(a => { a.onclick = (ev) => { ev.preventDefault(); M.edges.splice(M.edges.indexOf(m.edges[+a.dataset.del]), 1); D.markDirty(); renderMatrix(); }; });
  const setOrder = (o) => { M.phaseOrder = o; D.markDirty(); renderMatrix(); renderList(); };
  const move = (i, d) => { const o = [...m.phases]; const j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; setOrder(o); };
  L.querySelectorAll('.mx-ph[data-pi]').forEach(el => {
    el.ondragstart = (ev) => { ev.dataTransfer.setData('text/plain', el.dataset.pi); ev.dataTransfer.effectAllowed = 'move'; };
    el.ondragover = (ev) => { ev.preventDefault(); el.classList.add('over'); }; el.ondragleave = () => el.classList.remove('over');
    el.ondrop = (ev) => { ev.preventDefault(); const from = +ev.dataTransfer.getData('text/plain'), to = +el.dataset.pi; if (from === to || isNaN(from)) return; const o = [...m.phases]; o.splice(to, 0, o.splice(from, 1)[0]); setOrder(o); };
  });
  const ro = $('mx-resetorder'); if (ro) ro.onclick = () => { M.order = []; D.markDirty(); renderMatrix(); };
  L.querySelectorAll('[data-up]').forEach(a => { a.onclick = (ev) => { ev.preventDefault(); move(+a.dataset.up, -1); }; });
  L.querySelectorAll('[data-dn]').forEach(a => { a.onclick = (ev) => { ev.preventDefault(); move(+a.dataset.dn, 1); }; });
  $('mx-suggest').onclick = () => {
    let n = 0; const ix = (r) => m.phases.indexOf(r.phase || '');
    for (const x of m.regs) for (const y of m.regs) {
      if (x === y || ix(x) <= ix(y)) continue;                                          // x = the later phase
      const ids = new Set((x.links || []).map(l => l.id)); if (!(y.links || []).some(l => ids.has(l.id))) continue;
      if (M.edges.some(e => (e.a === x.id && e.b === y.id) || (e.a === y.id && e.b === x.id))) continue;
      M.edges.push({ a: x.id, b: y.id, k: 'later' }); n++;
    }
    D.markDirty(); D.toast(n ? `Added ${n} relationship${n > 1 ? 's' : ''}: check them` : 'Nothing to suggest: link segments to the same Structure in different phases first'); renderMatrix();
  };
  $('mx-svg').onclick = () => saveMatrix('svg'); $('mx-png').onclick = () => saveMatrix('png');
  // Click selects a segment; dragging it sideways changes its place in the row, dragging a phase name changes the phase order.
  const svgEl = host.querySelector('#mx-main svg');
  const dragIt = (el, onMove, onDone) => {
    el.onpointerdown = (e) => {
      if (e.button !== 0) return;
      const x0 = e.clientX, y0 = e.clientY; let moved = false;
      el.setPointerCapture(e.pointerId);
      el.onpointermove = (ev) => { const dx = ev.clientX - x0, dy = ev.clientY - y0; if (!moved && Math.hypot(dx, dy) < 5) return; moved = true; onMove(dx, dy); };
      el.onpointerup = (ev) => { el.onpointermove = el.onpointerup = null; try { el.releasePointerCapture(ev.pointerId); } catch { /* already released */ } if (moved) { onDone(ev.clientX - x0, ev.clientY - y0); el._dragged = true; setTimeout(() => { el._dragged = false; }, 0); } };
    };
  };
  if (svgEl) {
    host.querySelectorAll('#mx-main g[data-id]').forEach(g => {
      const id = g.dataset.id, [x, y] = m.xy.get(id), row = m.rows.find(r => r.includes(id));
      g.onclick = () => { if (g._dragged) return; const i = A.regions.findIndex(r => r.id === id); if (i < 0) return; activeRegion = i; view.active = i; view.rebuildOverlay(); renderInfo(); renderTools(); };
      dragIt(g, (dx) => { g.setAttribute('transform', `translate(${x + dx},${y})`); g.setAttribute('opacity', '.7'); },
        (dx) => {
          const cx = x + dx, others = row.filter(o => o !== id), slot = others.filter(o => m.xy.get(o)[0] < cx).length;
          others.splice(slot, 0, id);
          M.order = (M.order || []).filter(o => !row.includes(o)).concat(others);                 // the whole row now has a fixed order
          D.markDirty(); renderMatrix();
        });
    });
    host.querySelectorAll('#mx-main rect[data-band]').forEach(rc => {
      const ri = +rc.dataset.band, n = m.phases.length;
      dragIt(rc, (dx, dy) => { rc.setAttribute('transform', `translate(0,${dy})`); rc.setAttribute('fill-opacity', '.12'); },
        (dx, dy) => {
          const to = Math.max(0, Math.min(n - 1, Math.round(ri + dy / m.RH)));
          if (to === ri) { renderMatrix(); return; }
          const shown = [...m.phases].reverse(); shown.splice(to, 0, shown.splice(ri, 1)[0]);   // top of the picture = latest
          setOrder(shown.reverse());
        });
    });
  }
}
async function saveMatrix(kind) {
  const m = buildMatrix(); if (!m.n) { D.toast('No segments to draw', 'bad'); return; }
  const svg = m.svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '), base = `harris_architecture_${m.t}_${new Date().toISOString().slice(0, 10)}`;
  const give = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); D.toast(`Saved ${name}`); };
  if (kind === 'svg') { give(new Blob([svg], { type: 'image/svg+xml' }), `${base}.svg`); return; }
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), img = new Image();
  await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
  const c = document.createElement('canvas'); c.width = m.width * 2; c.height = m.height * 2;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url); c.toBlob(b => give(b, `${base}.png`), 'image/png');
}

// ---- Render view and the Renders tab ----------------------------------------------------------------------------------------
const currentBuild = () => { const A = ensure(); return A.builds.find(x => x.id === buildState().selBuild && x.trench === trenchOfCur()) || null; };
/** The Render view: only the reconstruction, with the textures you applied (no site model, segments, outlines or handles), on a white background. You can still orbit, pan and zoom. */
export function setRenderMode(on) {
  if (!view || on === renderOn) return;
  if (on) {
    const b = currentBuild(); if (!b) { D.toast('Choose or make a reconstruction first', 'bad'); return; }
    if (b.hidden) { D.toast('The reconstruction is switched off: tick it in the list first', 'bad'); return; }
    flagsBeforeRender = { ...flags }; Object.assign(flags, { recon: false, eos: false, segs: false, polys: false, build: true });
    // only walls of one phase: the reconstruction's own phase, else the phase most of its walls belong to (walls not tied to a segment always show)
    const A = ensure(), norm = (v) => String(v ?? '').trim().toLowerCase(), phaseOf = (e) => { const r = A.regions.find(x => x.id === e.segId); return r ? norm(r.phase) : null; };
    const walls = (b.elements || []).filter(e => e.type === 'wall' && !e.hidden), count = new Map();
    for (const e of walls) { const ph = phaseOf(e); if (ph !== null) count.set(ph, (count.get(ph) || 0) + 1); }
    let ref = norm(b.phase); if (!count.has(ref)) ref = [...count.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] || '';
    RECON.renderStyle.phase = ref; RECON.renderStyle.phaseOf = phaseOf;
    const other = walls.filter(e => { const ph = phaseOf(e); return ph !== null && ph !== ref; }).length;
    if (other) D.toast(`Render view shows the walls of phase ${ref || '?'} only (${other} wall${other === 1 ? '' : 's'} of other phases hidden)`);
  } else if (flagsBeforeRender) { Object.assign(flags, flagsBeforeRender); flagsBeforeRender = null; }
  renderOn = on; RECON.renderStyle.on = on;
  if (!on) { RECON.renderStyle.phase = ''; RECON.renderStyle.phaseOf = null; }
  endSlice(); endTrace(); endPlace(); if (view.tool !== 'orbit') view.setTool('orbit');
  view.setLook(on); view.setFlags(flags); syncView(false);
  if (on) view.frameBuild();
  renderTools();
}
const texSummary = (b) => { const A = ensure(); return RECON.TEX_KEYS.filter(([k]) => b.textures?.[k]?.id).map(([k, l]) => `${l}: ${A.textures.find(t => t.id === b.textures[k].id)?.name || b.textures[k].id}`); };
/** The reconstruction in plan as a raster layer of the project: a PNG with a clear background and its world file are written
 *  into the project's .renders folder and added to Rasters (so it is there again when the project is reopened). */
async function savePlanLayer() {
  const b = currentBuild(); if (!view || !b) return;
  try {
    const pic = await view.planPicture(); if (!pic) { D.toast('There is nothing built yet to make a plan of', 'bad'); return; }
    const o = D.manager.origin, bbox = [pic.box[0] + o[0], pic.box[1] + o[1], pic.box[2] + o[0], pic.box[3] + o[1]];
    const name = `${b.name || 'Reconstruction'} · plan`;
    const r = await D.addPlanRaster(name, pic.blob, bbox, pic.w, pic.h, pic.zTop + o[2] + 0.02);   // it lies just above the highest wall top, so it is seen from above
    D.logChange('Architecture', `plan of ${b.name || 'reconstruction'} added as a map layer`);
    D.toast(`“${r.name}” is now a layer in Rasters, lying at the height of the wall tops (${pic.w} × ${pic.h} px, ${(1 / pic.pxPerM * 100).toFixed(1)} cm a pixel). Make it again after changing the reconstruction.`, 'ok');
  } catch (e) { D.toast(e.message || String(e), 'bad'); }
}
async function saveRender(downloadOnly = false) {
  const A = ensure(), b = currentBuild(); if (!view || !b) return;
  const date = new Date().toISOString().slice(0, 10), cap = [`${b.name || 'Reconstruction'} · ${D.project().name} · ${date}`, A.attrib !== false ? attributionText() : ''];
  const { blob, w, h } = await view.renderPicture(2, cap);
  if (downloadOnly === true) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${(b.name || 'render').replace(/[^\w-]+/g, '_')}_${date}.jpg`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); D.toast(`Saved ${a.download}`); return;
  }
  const id = `rd_${Date.now().toString(36)}`, file = `${id}.jpg`;
  try { await D.renderWrite(file, blob); } catch (e) { D.toast(e.message || String(e), 'bad'); return; }
  renderUrls.set(file, URL.createObjectURL(blob));
  const n = A.renders.filter(r => r.buildId === b.id).length + 1;
  A.renders.push({ id, name: `${b.name || 'Reconstruction'} · render ${n}`, trench: b.trench, buildId: b.id, buildName: b.name || '', file, created: new Date().toISOString(), camera: view.getCamera(), w, h, textures: texSummary(b), note: '' });
  selRender = id; D.markDirty(); D.logChange('Architecture', `render saved (${b.name || 'reconstruction'})`);
  D.toast('Saved to the Renders tab');
}
async function renderUrl(file) {
  if (renderUrls.has(file)) return renderUrls.get(file);
  try { const u = URL.createObjectURL(new Blob([await D.renderFile(file)], { type: 'image/jpeg' })); renderUrls.set(file, u); return u; } catch { return ''; }
}
const rdDate = (r) => (r.created || '').slice(0, 10);
function renderRendersList() {
  const root = $('ar-list'); if (!root) return;
  const A = ensure(), list = [...A.renders].sort((a, b) => (b.created || '').localeCompare(a.created || ''));
  if (!A.renders.some(r => r.id === selRender)) selRender = list[0]?.id || '';
  const byT = new Map(); for (const r of list) { const k = r.trench ? `Trench ${r.trench}` : '(no trench)'; if (!byT.has(k)) byT.set(k, []); byT.get(k).push(r); }
  root.innerHTML = `<div class="ar-h">Renders</div>` + (list.length ? [...byT].map(([k, rs]) => `<div class="ar-tb2 small"><b>${esc(k)}</b></div>` + rs.map(r => `<div class="gal-item ar-ritem${r.id === selRender ? ' on' : ''}" data-r="${esc(r.id)}"><img class="ar-rth" data-file="${esc(r.file)}" alt=""><div><b>${esc(r.name)}</b><br><span class="muted small">${esc(rdDate(r))}</span></div></div>`).join('')).join('')
    : '<div class="muted small" style="padding:8px">No renders yet. In <b>Create reconstruction</b> press <b>Render</b>, move around the model to the view you want, then <b>Save render</b>.</div>');
  root.querySelectorAll('.ar-ritem').forEach(e => { e.onclick = () => { selRender = e.dataset.r; renderRendersList(); renderRendersInfo(); }; });
  root.querySelectorAll('img[data-file]').forEach(async im => { im.src = await renderUrl(im.dataset.file); });
  renderRendersView();
}
async function renderRendersView() {
  const host = $('av-renders'); if (!host) return; host.hidden = sub !== 'renders'; if (host.hidden) return;
  const r = ensure().renders.find(x => x.id === selRender);
  host.innerHTML = r ? `<div class="ar-rbig"><img alt="${esc(r.name)}"></div>` : '<div class="muted" style="padding:20px">Nothing saved yet.</div>';
  if (r) { const u = await renderUrl(r.file); const im = host.querySelector('img'); if (im && u) im.src = u; else if (im) im.replaceWith(Object.assign(document.createElement('div'), { className: 'muted', textContent: `The picture ${r.file} is not in the project's .renders folder.` })); }
}
function renderRendersInfo() {
  const root = $('ar-info'); if (!root) return;
  const A = ensure(), r = A.renders.find(x => x.id === selRender);
  if (!r) { root.innerHTML = '<div class="ar-h">Render</div><div class="muted">Select a render in the list.</div>'; return; }
  const b = A.builds.find(x => x.id === r.buildId);
  root.innerHTML = `<div class="ar-h">Render</div>
    <label class="small">Name <input id="rd-name" value="${esc(r.name)}"></label>
    <div class="small muted">${esc(r.buildName || 'Reconstruction')}${r.trench ? ` · trench ${esc(r.trench)}` : ''} · ${esc(rdDate(r))} · ${r.w} × ${r.h} px</div>
    ${(r.textures || []).length ? `<div class="ar-h">Textures used</div><ul class="small">${r.textures.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '<div class="small muted">No textures were applied: plain colours.</div>'}
    <label class="small">Notes <textarea id="rd-note" rows="3" placeholder="What this view shows, caption text…">${esc(r.note || '')}</textarea></label>
    <div class="row"><button class="small-btn primary" id="rd-open" ${b ? '' : 'disabled'} title="${b ? 'Go back to the Render view at this camera position' : 'The reconstruction was deleted'}">Open in editor</button>
      <button class="small-btn" id="rd-dl">Download JPG</button><button class="small-btn" id="rd-del">Delete</button></div>`;
  $('rd-name').onchange = (e) => { r.name = e.target.value.trim() || r.name; D.markDirty(); renderRendersList(); };
  $('rd-note').onchange = (e) => { r.note = e.target.value; D.markDirty(); };
  $('rd-open').onclick = () => { if (!b) return; setSub('build'); pickBuild(b.id, b.trench); setTimeout(() => { setRenderMode(true); view.setCamera(r.camera); }, 400); };
  $('rd-dl').onclick = async () => { const u = await renderUrl(r.file); if (!u) { D.toast('The picture file is missing', 'bad'); return; } const a = document.createElement('a'); a.href = u; a.download = `${r.name.replace(/[^\w-]+/g, '_')}.jpg`; a.click(); };
  $('rd-del').onclick = async () => {
    if (!window.confirm(`Delete the render "${r.name}"? The reconstruction itself is not changed.`)) return;
    try { await D.renderDelete(r.file); } catch { /* the file may already be gone */ }
    renderUrls.delete(r.file); A.renders.splice(A.renders.indexOf(r), 1); selRender = ''; D.markDirty(); D.logChange('Architecture', 'render deleted'); renderRendersList(); renderRendersInfo();
  };
}

export const __arch = { setRenderMode, saveRender, get renderOn() { return renderOn; }, get selRender() { return selRender; }, thumbs, makeThumb, setFade, addModels, guessMeta, attributionLines, selectItem, get view() { return view; }, get cur() { return cur; }, flags, ensure, regionColour, get activeRegion() { return activeRegion; }, polyCache };
