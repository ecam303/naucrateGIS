// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Object model gallery (Objects tab).
//
// 3D models of single finds (a mould, a figurine...) are scanned on their own, in their
// own coordinates (usually millimetres), so they cannot sit in the georeferenced site
// scene. They live in the [objects] folder of config.toml (next to server.py, shared by
// every project), are listed by /api/objects, and are linked to their find from the file
// name: SFU177_mould.obj -> trench U, find 177 (see [objects] in config.toml).
//
// The gallery covers the map while its tab is open: the list of objects on the left, a
// separate small 3D viewer in the middle (its own renderer and camera, so nothing here
// touches the site scene), and the find's full record on the right: attributes,
// specialist evaluation, photos and its context, with a button to show the find on site.
//
// Parsing uses the same worker as site models (objworker.js), with the files fetched
// from the server as Blobs instead of read from disk.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { recordsOfKind } from './datalinks.js';
import { openLinkDialog, loadContexts } from './linkui.js';
import { addTables } from './tablespane.js';

// ---- Link your data: tables of the project linked as "Objects" (datalinks.js). A linked record belongs to an object model when
import { T } from './profile.js';                       // the words of this project (context, find, sub-unit)
// its find number is the model's: compared without spaces, punctuation, case or a leading "SF" (SF U177 = U177 = sfu-177). ----
let linkedObjs = [];
const objKey = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '').replace(/^SF(?=[A-Z]*\d)/, '').replace(/(^|[A-Z])0+(?=\d)/g, '$1');     // 007 = 7
export const linkedFor = (o) => { const keys = new Set([o.find?.identifier, o.trench && o.number ? `${o.trench}${o.number}` : null, String(o.name || '').split('_')[0]].filter(Boolean).map(objKey));
  return linkedObjs.filter(r => keys.has(objKey(r.name))); };
async function loadLinkedObjs() {
  const c = deps.linkCtx?.(); if (!c?.project?.()) { linkedObjs = []; return; }
  try { linkedObjs = (c.project().links || []).some(l => l.kind === 'object') ? recordsOfKind(c.project(), 'object', await loadContexts(c)) : []; } catch { linkedObjs = []; }
}
/** The linked records of an object as a block for the details panel: which table, its context, every other column of the row. */
function linkedHTML(o) {
  const { esc } = deps, recs = linkedFor(o); if (!recs.length) return '';
  return recs.map(r => `<div class="pp-block gal-linked"><div class="pp-head"><h4>${esc(r.name)}</h4><span class="muted small">from your table “${esc(r.from)}”</span></div>
    <table class="pp-table">${r.context ? `<tr><th>${T.Context}</th><td>${esc(r.context.trench)}/${esc(r.context.identifier)}${r.context.title ? ` · ${esc(r.context.title)}` : ''}</td></tr>` : r.contextText ? `<tr><th>${T.Context}</th><td>${esc(r.contextText)} <span class="muted">(not found among the ${T.contexts})</span></td></tr>` : ''}
    ${r.category ? `<tr><th>${esc(r.categoryLabel || 'Category')}</th><td>${esc(r.category)}</td></tr>` : ''}
    ${r.at ? `<tr><th>Position</th><td>E ${r.at[0]}, N ${r.at[1]}${r.at[2] != null ? `, Z ${r.at[2]}` : ''}</td></tr>` : ''}
    ${Object.entries(r.fields).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table></div>`).join('');
}

let deps = null;          // { api, esc, layerDef, recordBlockHTML, activateRecordBlock, showOnSite }
let list = null;          // /api/objects answer
let current = null;       // name of the object shown
let viewer = null;        // { renderer, scene, camera, controls, group, frame }
const records = new Map();   // find uuid -> record (or { __error })

export const objectsByFind = new Map();   // find uuid -> object entry (for "View 3D object")

export function initGallery(d) { deps = d; }

/** Load the list of objects from the server (once, or again with force). */
export async function loadObjects(force = false) {
  if (list && !force) return list;
  try { list = await deps.api.objects(); }
  catch (e) { list = { objects: [], note: e.message }; }
  await loadLinkedObjs();
  objectsByFind.clear();
  for (const o of list.objects || []) if (o.find?.uuid) objectsByFind.set(o.find.uuid, o);
  document.querySelector('#obj-count')?.replaceChildren(
    document.createTextNode(`${list.objects?.length || 0} object model${list.objects?.length === 1 ? '' : 's'}`));
  return list;
}

export function showGallery(on) {
  const el = document.getElementById('gallery');
  if (!el) return;
  el.hidden = !on;
  if (on) { loadObjects().then(renderList); viewer?.resize(); }
}

export async function openObject(name) {
  await loadObjects();
  current = name;
  renderList();
  const o = list.objects.find(x => x.name === name);
  if (!o) return;
  renderInfo(o);
  await showModel(o);
}

function renderList() {
  const { esc } = deps;
  const box = document.getElementById('gal-list');
  if (!box || !list) return;
  const objs = list.objects || [];
  box.innerHTML = `<div class="gal-head"><b>Object models</b>
      <button class="small-btn" id="gal-refresh" title="Read the Objects folder again">↻</button>
      <button class="small-btn" id="gal-linktable" title="Use a spreadsheet of your ${T.finds} (CSV, Excel…) for the records of these objects: the row whose ${T.find} number is the model's is shown beside it">Link a table…</button></div>
    ${linkedObjs.length ? `<div class="muted small">${linkedObjs.length} linked record${linkedObjs.length === 1 ? '' : 's'} from your tables · ${objs.filter(o => linkedFor(o).length).length} of ${objs.length} models have one</div>` : ''}
    <div class="muted small gal-folder">${list.folder ? esc(list.folder) : esc(list.note || '')}</div>
    ${list.note && list.folder ? `<div class="error small">${esc(list.note)}</div>` : ''}
    ${objs.length ? '' : '<div class="muted small">No OBJ files in the Objects folder yet. Put each object\'s OBJ, MTL and texture there, named like SFU177_mould.obj.</div>'}
    ${objs.map(o => {
      const rec = o.find && records.get(o.find.uuid);
      const sub = o.find ? `Find ${esc(o.find.identifier)}${rec?.category ? ` · ${esc(rec.category)}` : ''}${o.linked_by_hand ? ' · linked by hand' : ''}`
        : linkedFor(o).length ? `${esc(linkedFor(o)[0].name)} · from “${esc(linkedFor(o)[0].from)}”`
        : (o.trench ? `<span class="error">No ${T.find} ${esc(o.trench)}${esc(o.number)} in the database</span>` : '<span class="error">Name not recognised</span>');
      return `<button class="gal-item ${o.name === current ? 'on' : ''}" data-name="${esc(o.name)}">
        <span class="gal-name">${esc(o.label ? `${o.label[0].toUpperCase()}${o.label.slice(1)}` : o.name)}</span>
        <span class="gal-sub small">${sub}</span>
        <span class="gal-file muted small">${esc(o.name)}.obj · ${(o.bytes / 1e6).toFixed(o.bytes > 1e7 ? 0 : 1)} MB</span></button>`;
    }).join('')}`;
  box.querySelectorAll('.gal-item').forEach(b => { b.onclick = () => openObject(b.dataset.name); });
  box.querySelector('#gal-refresh').onclick = async () => { await loadObjects(true); renderList(); };
  box.querySelector('#gal-linktable').onclick = () => { const c = deps.linkCtx?.(); if (!c?.project?.()) { deps.toast?.('Open or create a project first: links are kept in the project.', 'bad'); return; }
    openLinkDialog({ ...c, addTables }, { kind: 'object', onDone: async () => { await loadLinkedObjs(); renderList(); const o = (list.objects || []).find(x => x.name === current); if (o) renderInfo(o); } }); };
  // categories for the list, fetched once per find
  for (const o of objs) {
    if (!o.find || records.has(o.find.uuid)) continue;
    records.set(o.find.uuid, null);
    deps.api.record(list.layer, o.find.uuid, 'uuid')
      .then(r => { records.set(o.find.uuid, r); renderList(); if (o.name === current) renderInfo(o); })
      .catch(e => records.set(o.find.uuid, { __error: e.message }));
  }
}

function renderInfo(o) {
  const { esc, layerDef, recordBlockHTML, activateRecordBlock } = deps;
  const box = document.getElementById('gal-info');
  const def = layerDef(list.layer);
  const rec = o.find && records.get(o.find.uuid);
  if (!o.find) {
    box.innerHTML = `<div class="pp-block"><div class="pp-head"><h4>${esc(o.name)}</h4></div>
      ${linkedFor(o).length ? '' : `<div class="pp-note error">${o.error ? esc(o.error) : `No ${T.find} in the database matches this file name${o.trench ? ` (looked for trench ${esc(o.trench)}, number ${esc(o.number)})` : ''}`}.</div>`}
      </div>${linkedHTML(o)}<div class="pp-block">
      ${linkedFor(o).length ? `<div class="muted small">No ${T.find} in the database matches this file name; the record above comes from your linked table.</div>` : `<div class="muted small">No database, or the ${T.finds} are in a spreadsheet? Press <b>Link a table…</b> in the list on the left.</div>`}
      ${linkPickerHTML(o)}
      <div class="muted small">Or rename the file like <code>SF&lt;trench&gt;&lt;number&gt;_&lt;description&gt;.obj</code>, e.g. SFU177_mould.obj.</div></div>`;
    wireLinkPicker(box, o);
    return;
  }
  if (!rec) { box.innerHTML = `<div class="muted small">Loading the ${T.find}…</div>`; return; }
  if (rec.__error) { box.innerHTML = `<div class="error small">${esc(rec.__error)}</div>`; return; }
  box.innerHTML = `<div class="gal-actions"><button class="small-btn" id="gal-site">Show ${T.find} on site</button>
      <button class="small-btn" id="gal-relink" title="Link this object model to a different find">${o.linked_by_hand ? 'Change link…' : `Link to another ${T.find}…`}</button>
      ${o.linked_by_hand ? '<button class="small-btn" id="gal-unlink" title="Go back to matching by file name">Unlink</button>' : ''}</div>
    <div id="gal-relink-box" hidden>${linkPickerHTML(o)}</div>`
    + recordBlockHTML(def, rec, `Find ${o.find.identifier}`, 'record', { kind: 'Object model' })
    + linkedHTML(o);
  activateRecordBlock(box, def, rec);
  box.querySelector('#gal-relink').onclick = () => { box.querySelector('#gal-relink-box').hidden = false; wireLinkPicker(box, o); };
  const ul = box.querySelector('#gal-unlink');
  if (ul) ul.onclick = () => saveLink(o, null);
  box.querySelector('#gal-site').onclick = () => deps.showOnSite(list.layer, rec);
}

// --------------------------------------------------------------------------- linking by hand
// When the file name says nothing the database knows (SDS_SF013.obj: a special find of the
// South Special Deposit), search the finds and link the object to one. The link is kept in
// Objects/object_links.json by the local server (a local file, nothing is written to the
// database), so it holds for every project; Unlink goes back to matching by file name.

/** A first guess to search for: the number in the file name, without leading zeros. */
function guessQuery(o) {
  const m = String(o.name).match(/(\d+)(?!.*\d)/);
  return m ? String(+m[1]) : '';
}
function linkPickerHTML(o) {
  const { esc } = deps;
  return `<div class="gal-link">
    <label class="small"><b>Link to ${T.aFind} in the database</b>
      <input type="search" class="gl-q" placeholder="${T.Find} number, e.g. SF 13" value="${esc(guessQuery(o))}"></label>
    <div class="muted small">Type part of the ${T.find}'s number (words are matched separately: "SDS 13").</div>
    <select class="gl-res" size="8"></select>
    <div class="row"><button class="primary small-btn gl-go" disabled>Link</button><span class="gl-msg small muted"></span></div>
  </div>`;
}
function wireLinkPicker(box, o) {
  const { esc } = deps;
  const q = box.querySelector('.gl-q'), res = box.querySelector('.gl-res'), go = box.querySelector('.gl-go'), msg = box.querySelector('.gl-msg');
  let timer = null, seq = 0;
  const run = async () => {
    const my = ++seq;
    msg.textContent = 'Searching…';
    try {
      const rows = await deps.api.search(list.layer, list.link_field || 'identifier', q.value);
      if (my !== seq) return;
      res.innerHTML = rows.map(r => `<option value="${esc(r.identifier)}">${esc(r.identifier)}${
        [r.trench, r.category || r.type, r.description].filter(v => v && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(v)).map(v => ` · ${esc(String(v).slice(0, 40))}`).join('')}</option>`).join('');
      msg.textContent = rows.length ? `${rows.length}${rows.length >= 40 ? '+' : ''} found: choose one` : 'Nothing found: try fewer characters';
    } catch (e) { msg.textContent = e.message; }
    go.disabled = !res.value;
  };
  q.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 250); };
  res.onchange = () => { go.disabled = !res.value; };
  res.ondblclick = () => res.value && saveLink(o, res.value);
  go.onclick = () => saveLink(o, res.value);
  run();
}
async function saveLink(o, identifier) {
  try {
    await deps.api.linkObject(o.path, identifier);
    await loadObjects(true);
    renderList();
    openObject(o.name);
  } catch (e) { window.alert(e.message); }
}

// --------------------------------------------------------------------------- viewer
function ensureViewer() {
  if (viewer) return viewer;
  const canvas = document.getElementById('gal-canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf4f3ef);
  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1e6);
  camera.up.set(0, 0, 1);
  // Lighting modes (Light menu):
  //  soft   - sky light + a light that moves with the camera: even, the default
  //  raking - dim sky light + one strong light fixed to the object at a chosen direction and
  //           height; low light grazes the surface and brings out relief, tool marks, incisions
  //  flat   - no shading: the photo texture as captured (MeshBasicMaterial)
  const hemi = new THREE.HemisphereLight(0xffffff, 0x888877, 2.2);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  camera.add(sun); sun.position.set(1, 2, 3);
  scene.add(camera);
  const rake = new THREE.DirectionalLight(0xffffff, 3.2);
  scene.add(rake); scene.add(rake.target); rake.visible = false;
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = false;
  const group = new THREE.Group();
  scene.add(group);
  let pending = false;
  const frame = () => { if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; renderer.render(scene, camera); updateOverlay(); }); };
  controls.addEventListener('change', frame);
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix(); frame();
  };
  new ResizeObserver(resize).observe(canvas);
  const marks = new THREE.Group();            // measurement lines and annotation pins
  scene.add(marks);
  viewer = { renderer, scene, camera, controls, group, frame, resize, lit: true, light: 'soft', hemi, sun, rake, marks,
             tool: null, measures: [], pending: null, notes: [] };
  const $g = (id) => document.getElementById(id);
  $g('gal-light').onchange = (e) => setLight(e.target.value);
  $g('gal-az').oninput = $g('gal-el').oninput = () => placeRake();
  $g('gal-reset').onclick = () => fit();
  $g('gal-measure').onclick = () => setTool(viewer.tool === 'measure' ? null : 'measure');
  $g('gal-annotate').onclick = () => setTool(viewer.tool === 'annotate' ? null : 'annotate');
  $g('gal-clear-m').onclick = () => { viewer.measures = []; viewer.pending = null; drawMarks(); };
  // a click (not a drag) on the object, while Measure or Annotate is on
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointerup', (e) => {
    if (!viewer.tool || !down || e.button !== 0 || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
    const p = pickPoint(e.clientX, e.clientY);
    if (p) viewer.tool === 'measure' ? addMeasurePoint(p) : addNote(p);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && viewer.tool) setTool(null); });
  return viewer;
}

function setLight(mode) {
  const v = viewer;
  v.light = mode; v.lit = mode !== 'flat';
  document.getElementById('gal-rake').hidden = mode !== 'raking';
  v.hemi.intensity = mode === 'raking' ? 0.35 : 2.2;
  v.sun.visible = mode === 'soft';
  v.rake.visible = mode === 'raking';
  placeRake();
  styleMeshes();
}
/** The raking light sits on a sphere around the object: Direction = azimuth (0 = north,
 *  clockwise), Height = elevation above the object's horizontal plane. */
function placeRake() {
  const v = viewer;
  const box = new THREE.Box3().setFromObject(v.group);
  if (box.isEmpty()) return v.frame();
  const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() || 1;
  const az = THREE.MathUtils.degToRad(+document.getElementById('gal-az').value);
  const el = THREE.MathUtils.degToRad(+document.getElementById('gal-el').value);
  v.rake.position.set(c.x + r * Math.cos(el) * Math.sin(az), c.y + r * Math.cos(el) * Math.cos(az), c.z + r * Math.sin(el));
  v.rake.target.position.copy(c);
  v.frame();
}

function setTool(t) {
  viewer.tool = t;
  document.getElementById('gal-measure').classList.toggle('on', t === 'measure');
  document.getElementById('gal-annotate').classList.toggle('on', t === 'annotate');
  document.getElementById('gal-canvas').style.cursor = t ? 'crosshair' : '';
  const hint = document.getElementById('gal-hint');
  hint.hidden = !t;
  hint.textContent = t === 'measure' ? 'Measure: click two points on the object (Esc to stop).'
    : t === 'annotate' ? 'Annotate: click the spot to annotate, then type the note (Esc to stop).' : '';
  if (!t) viewer.pending = null;
  drawMarks();
}

function pickPoint(x, y) {
  const r = viewer.renderer.domElement.getBoundingClientRect();
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, 1 - (y - r.top) / r.height * 2), viewer.camera);
  return ray.intersectObjects(viewer.group.children, false)[0]?.point.clone() || null;
}

// --------------------------------------------------------------------------- measuring
// Distances are in the units of the OBJ file (object scans are usually in millimetres;
// the size readout below the view shows the same units).
function addMeasurePoint(p) {
  const v = viewer;
  if (!v.pending) { v.pending = p; }
  else { v.measures.push([v.pending, p]); v.pending = null; }
  drawMarks();
}

// --------------------------------------------------------------------------- annotations
// A note is pinned at a point of the model (in the file's own coordinates, so it stays put
// whatever the view) and saved through the local server in Objects/object_annotations.json,
// next to the models, so every project and every user of the folder sees it.
let allNotes = null;
async function loadNotes() {
  try { allNotes = await deps.api.objectNotes(); } catch { allNotes = {}; }
}
async function saveNotes() {
  if (!shown) return;
  try { await deps.api.saveObjectNotes(shown.path, viewer.notes); allNotes[shown.path] = viewer.notes.slice(); }
  catch (e) { window.alert(`The note could not be saved: ${e.message}`); }
}
async function addNote(p) {
  const text = (window.prompt('Note for this spot:') || '').trim();
  if (!text) return;
  viewer.notes.push({ p: p.toArray(), text, at: new Date().toISOString() });
  drawMarks(); renderNotes();
  await saveNotes();
}
function renderNotes() {
  const box = document.getElementById('gal-notes'), { esc } = deps;
  const notes = viewer?.notes || [];
  box.hidden = !notes.length;
  box.innerHTML = `<b>Notes</b>` + notes.map((n, i) => `<div class="gal-note"><span class="gal-pin-n">${i + 1}</span>
      <span class="gal-note-t">${esc(n.text)}</span>
      <button class="small-btn" data-edit="${i}" title="Edit">✎</button><button class="small-btn" data-del="${i}" title="Delete">×</button></div>`).join('');
  box.querySelectorAll('[data-edit]').forEach(b => b.onclick = async () => {
    const n = viewer.notes[+b.dataset.edit];
    const t = window.prompt('Note:', n.text);
    if (t === null) return;
    n.text = t.trim(); drawMarks(); renderNotes(); await saveNotes();
  });
  box.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    viewer.notes.splice(+b.dataset.del, 1); drawMarks(); renderNotes(); await saveNotes();
  });
}

// --------------------------------------------------------------------------- 3D marks + labels
const dotMat = new THREE.MeshBasicMaterial({ color: 0xff2d55, depthTest: false });
function drawMarks() {
  const v = viewer;
  for (const o of [...v.marks.children]) { o.geometry?.dispose(); v.marks.remove(o); }
  const box = new THREE.Box3().setFromObject(v.group);
  const r = box.isEmpty() ? 1 : box.getSize(new THREE.Vector3()).length() / 250;
  const dot = (p, color) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), color ? new THREE.MeshBasicMaterial({ color, depthTest: false }) : dotMat); m.position.copy(p); m.renderOrder = 10; v.marks.add(m); };
  for (const [a, b] of v.measures) {
    dot(a); dot(b);
    const g = new THREE.BufferGeometry().setFromPoints([a, b]);
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xff2d55, depthTest: false }));
    l.renderOrder = 10; v.marks.add(l);
  }
  if (v.pending) dot(v.pending);
  for (const n of v.notes) dot(new THREE.Vector3(...n.p), 0x1d4ed8);
  document.getElementById('gal-clear-m').hidden = !v.measures.length;
  v.frame();
}
/** HTML labels over the canvas: each measurement's length, each note's number + text. */
function updateOverlay() {
  const v = viewer, ov = document.getElementById('gal-overlay');
  if (!v || !ov) return;
  const cv = v.renderer.domElement, w = cv.clientWidth, h = cv.clientHeight;
  const at = (p) => { const q = p.clone().project(v.camera); return q.z > 1 ? null : [(q.x + 1) / 2 * w, (1 - q.y) / 2 * h]; };
  const f = (d) => (d >= 100 ? d.toFixed(0) : d >= 10 ? d.toFixed(1) : d.toFixed(2));
  const parts = [];
  for (const [a, b] of v.measures) {
    const s = at(a.clone().add(b).multiplyScalar(0.5));
    if (s) parts.push(`<div class="gal-lbl m" style="left:${s[0]}px;top:${s[1]}px">${f(a.distanceTo(b))}</div>`);
  }
  v.notes.forEach((n, i) => {
    const s = at(new THREE.Vector3(...n.p));
    if (s) parts.push(`<div class="gal-lbl n" style="left:${s[0]}px;top:${s[1]}px" title="${deps.esc(n.text)}"><b>${i + 1}</b> ${deps.esc(n.text.length > 40 ? n.text.slice(0, 40) + '…' : n.text)}</div>`);
  });
  ov.innerHTML = parts.join('');
}

function styleMeshes() {
  for (const m of viewer.group.children) {
    const u = m.userData, lit = viewer.lit || !u.map;
    if (lit && !m.geometry.attributes.normal) m.geometry.computeVertexNormals();
    m.material?.dispose();
    m.material = new (lit ? THREE.MeshLambertMaterial : THREE.MeshBasicMaterial)({
      map: u.map, color: u.map ? 0xffffff : u.color, side: THREE.DoubleSide });
  }
  viewer.frame();
}

function fit() {
  const box = new THREE.Box3().setFromObject(viewer.group);
  if (box.isEmpty()) return;
  const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
  const d = r / Math.sin(THREE.MathUtils.degToRad(viewer.camera.fov / 2)) * 1.1;
  viewer.camera.near = d / 1000; viewer.camera.far = d * 100; viewer.camera.updateProjectionMatrix();
  viewer.camera.position.copy(c).add(new THREE.Vector3(0.6, -1, 0.7).normalize().multiplyScalar(d));
  viewer.controls.target.copy(c);
  viewer.controls.update();
  viewer.frame();
}

async function fetchBlob(url, onBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const total = Number(res.headers.get('Content-Length')) || 0;
  const reader = res.body.getReader();
  const chunks = []; let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length; onBytes?.(got, total);
  }
  return new Blob(chunks);
}

let loadSeq = 0;
let shown = null;           // the object (entry) whose model is in the viewer
async function showModel(o) {
  const v = ensureViewer();
  const seq = ++loadSeq;
  shown = o;
  v.measures = []; v.pending = null;
  if (!allNotes) await loadNotes();
  v.notes = (allNotes[o.path] || []).map(n => ({ ...n }));
  drawMarks(); renderNotes();
  const status = document.getElementById('gal-status');
  const dims = document.getElementById('gal-dims');
  dims.textContent = '';
  for (const m of [...v.group.children]) { m.geometry.dispose(); m.material?.dispose(); m.userData.map?.dispose(); v.group.remove(m); }
  v.frame();
  const base = 'objects/' + o.path.split('/').slice(0, -1).map(encodeURIComponent).concat('').join('/');
  try {
    status.textContent = 'Downloading…';
    const obj = await fetchBlob('objects/' + o.path.split('/').map(encodeURIComponent).join('/'), (g, t) => {
      if (seq === loadSeq) status.textContent = `Downloading ${(g / 1e6).toFixed(0)}${t ? ` of ${(t / 1e6).toFixed(0)}` : ''} MB…`;
    });
    const siblings = new Map();
    for (const f of o.files) {
      const name = f.split('/').pop();
      siblings.set(name.toLowerCase(), new File([await fetchBlob(base + encodeURIComponent(name))], name));
    }
    if (seq !== loadSeq) return;
    status.textContent = 'Reading the model…';
    const msg = await new Promise((resolve, reject) => {
      const w = new Worker(new URL('./objworker.js', import.meta.url), { type: 'module' });
      w.onmessage = (ev) => { w.terminate(); ev.data.ok ? resolve(ev.data) : reject(new Error(ev.data.error)); };
      w.onerror = (ev) => { w.terminate(); reject(new Error(ev.message || 'worker error')); };
      w.postMessage({ jobId: 1, objEntry: new File([obj], `${o.name}.obj`), stem: o.name, siblings,
                      origin: null, maxTex: 4096, manualOffset: null });
    });
    if (seq !== loadSeq) return;
    for (const part of msg.parts) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(part.positions, 3));
      if (part.uvs) geom.setAttribute('uv', new THREE.BufferAttribute(part.uvs, 2));
      geom.setIndex(new THREE.BufferAttribute(part.index, 1));
      let map = null;
      if (part.texture) {
        map = new THREE.Texture(part.texture);
        map.flipY = false; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8; map.needsUpdate = true;
      }
      const mesh = new THREE.Mesh(geom);
      mesh.userData = { map, color: new THREE.Color().fromArray(part.color) };
      v.group.add(mesh);
    }
    styleMeshes();
    fit();
    placeRake(); drawMarks();
    const size = new THREE.Box3().setFromObject(v.group).getSize(new THREE.Vector3());
    const f = (x) => x >= 100 ? x.toFixed(0) : x.toFixed(1);
    dims.textContent = `${f(size.x)} × ${f(size.y)} × ${f(size.z)} (units of the file, usually mm) · ${msg.triangles.toLocaleString()} triangles`;
    status.textContent = '';
  } catch (e) {
    if (seq === loadSeq) status.textContent = `Could not load ${o.name}: ${e.message}`;
  }
}

export const __gallery = { get viewer() { return viewer; }, get list() { return list; }, pickPoint, addMeasurePoint, addNote, setLight, setTool };
