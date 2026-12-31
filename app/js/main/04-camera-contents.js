// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------
function currentCamera() {
  return { position: toAbs(camera.position), target: toAbs(controls.target) };
}
function applyCamera(c) {
  camera.position.copy(toLocal(c.position));
  controls.target.copy(toLocal(c.target));
  controls.update();
  requestRender();
}
function zoomToBox(box) {
  if (box.isEmpty()) return;
  const c = box.getCenter(new THREE.Vector3());
  const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.5);
  const dist = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.1;
  const dir = new THREE.Vector3(0.6, -0.9, 0.75).normalize();
  controls.target.copy(c);
  camera.position.copy(c).addScaledVector(dir, dist);
  camera.near = Math.max(0.005, dist / 5000);
  camera.far = Math.max(50000, dist * 40);
  camera.updateProjectionMatrix();
  controls.update();
  rescaleScreenMarkers();
  requestRender();
}
/** Everything visible: models near the main cluster, plus visible query results. */
function zoomAll() {
  const box = manager.visibleBox();
  for (const rt of queryRuntime.values()) if (rt.mesh?.visible || rt.lines?.visible) box.union(runtimeFocusBox(rt));
  if (box.isEmpty()) { setMsg('Nothing visible to zoom to: tick a folder in Models first.'); return; }
  zoomToBox(box);
}
// What was last clicked (model, find, ASU): "Zoom to selection" frames it.
let selectionBox = null;
function setSelection(box) { selectionBox = box && !box.isEmpty() ? box.clone() : null; $('vt-sel').disabled = !selectionBox; }
function zoomSelection() { if (selectionBox) zoomToBox(selectionBox); }
/** Look straight down on the current target (plan view), keeping the distance. */
function topView() {
  const d = camera.position.distanceTo(controls.target);
  camera.position.set(controls.target.x, controls.target.y - d * 0.001, controls.target.z + d);
  controls.update(); requestRender();
}
$('btn-zoom-all').onclick = zoomAll;
$('vt-all').onclick = zoomAll;
$('vt-sel').onclick = zoomSelection;
$('vt-top').onclick = topView;
window.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, [contenteditable=true]')) return;
  if (e.key === 'f' || e.key === 'F') zoomAll();
  if (e.key === 'z' || e.key === 'Z') zoomSelection();
});
// The automatic first framing must never override the user: once they orbit, pan or
// zoom, it is cancelled.
let userMoved = false;
controls.addEventListener('start', () => { userMoved = true; });

manager.addEventListener('origin', () => {
  project.origin = manager.origin;
  updateOriginInfo();
  markDirty();
  if (project.camera) applyCamera(project.camera);
  restoreOverlays();
  for (const q of project.queries) if (q.mode === 'points') buildFeatures(q);
  if (project.bulk?.length) rebuildBulkLayers(false);
  if (project.solidLayers?.length) buildAllSolids();
  rebuildSlabs(); startPictures();
});

function updateOriginInfo() {
  $('origin-info').textContent = manager.origin
    ? `Site origin: E ${manager.origin[0]}  N ${manager.origin[1]}  Z ${manager.origin[2]}`
    : 'Site origin: set by the first model loaded';
}

// ---------------------------------------------------------------------------
// Status bar (throttled: load events can arrive hundreds of times per second)
// ---------------------------------------------------------------------------
let statusPending = false;
manager.addEventListener('change', () => {
  if (manager.stats().loading > 0) requestLoadRender(); else requestRender();
  // First view of a new project: frame the first model as soon as it appears (so the
  // screen is never empty), then frame everything once loading finishes, unless the user
  // has moved the camera in the meantime. Saved projects keep their saved camera.
  const st = manager.stats();
  if (!firstFrameDone && !project?.camera && st.visible > 0) {
    if (!autoFramedOnce) { autoFramedOnce = true; userMoved = false; zoomToBox(manager.visibleBox()); }
    if (st.loading === 0) {
      firstFrameDone = true;
      if (!userMoved) zoomToBox(manager.visibleBox());
    }
  }
  if (statusPending) return;
  statusPending = true;
  setTimeout(() => { statusPending = false; updateStatus(); updateTree(); }, 150);
});
manager.addEventListener('queue', () => updateStatus());
manager.addEventListener('memlimit', (e) => {
  // say what is using the room, so the cause is plain (one model at full resolution can take over 1000 MB)
  const on = [...manager.models.values()].filter(r => r.object3d).sort((a, b) => (b.gpuBytes || 0) - (a.gpuBytes || 0)), mb = (b) => Math.round((b || 0) / 1048576);
  const used = on.reduce((s, r) => s + (r.gpuBytes || 0), 0), big = on[0];
  toast(`Memory limit reached (${fmtNum(e.limitMB)} MB): ${e.held} model${e.held === 1 ? '' : 's'} not loaded yet, to keep the browser from crashing. ${on.length} model${on.length === 1 ? ' is' : 's are'} loaded and take${on.length === 1 ? 's' : ''} ${fmtNum(mb(used))} MB${big ? `; the largest, ${big.stem || big.name}, ${fmtNum(mb(big.gpuBytes))} MB` : ''}. If this computer has the memory, raise "Models in memory" in Settings (0 = no limit); otherwise switch some models off or use a smaller texture size.`, 'warn');
  updateStatus(); });

// Draped layers depend on which models are visible: rebuild them (debounced) once loading
// settles and the set of visible models has changed since they were last draped.
let drapeSignature = '', drapeTimer = null;
manager.addEventListener('change', () => {
  clearTimeout(drapeTimer);
  drapeTimer = setTimeout(() => {
    if (!project || manager.stats().loading) return;
    const sig = [...manager.models.values()].filter(r => r.object3d?.visible).map(r => r.path).join('|');
    if (sig === drapeSignature) return;
    drapeSignature = sig;
    updateModelLabels();
    if (project.section && (project.section.fill || project.section.label)) restoreOverlays();
    for (const q of project.queries) {
      const d = layerDef(q.layer);
      if (q.mode === 'points' && (d?.drape || d?.estimate_z || queryRuntime.get(q.id)?.flatLayer) && !d?.estimate_xy && queryRuntime.get(q.id)) buildFeatures(q);
    }
    // finds placed inside ASU / context polygons: after those polygons were redraped
    for (const q of project.queries) if (q.mode === 'points' && layerDef(q.layer)?.estimate_xy && queryRuntime.get(q.id)) buildFeatures(q);
    if (project.bulk?.length) rebuildBulkLayers(false);
  }, 400);
});
// Magnifier icon for every "zoom to" button
const ZOOM = '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.5" cy="6.5" r="4.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M10 10l4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

// Progress bar (top of the map): models loading (with a percentage for the current
// batch) and database requests in flight (moving stripe, as their length is unknown).
let modelBatch = 0;
function updateProgress() {
  const s = manager.stats();
  if (!s.loading) modelBatch = 0; else modelBatch = Math.max(modelBatch, s.loading);
  const parts = [];
  let pct = null;
  if (s.loading) {
    const done = modelBatch - s.loading;
    pct = modelBatch ? done / modelBatch : 0;
    parts.push(`Loading models ${done}/${modelBatch}`);
  }
  if (busy.db) parts.push(`${busy.db} database request${busy.db > 1 ? 's' : ''}`);
  if (lassoBusy) parts.push(lassoBusy);
  const el = $('progress');
  el.hidden = !parts.length;
  el.querySelector('.lbl').textContent = parts.join(' · ');
  el.classList.toggle('indeterminate', pct === null);
  el.querySelector('.bar').style.width = pct === null ? '' : `${Math.round(Math.max(0.03, pct) * 100)}%`;
}
let lassoBusy = '';
window.addEventListener('web3dgis-busy', () => updateProgress());

function updateStatus() {
  updateProgress();
  const s = manager.stats();
  $('st-models').textContent = `Models ${s.visible} shown · ${s.loaded} in memory · ${s.total} total`;
  const drawn = manager.drawnTriangles();
  $('st-tris').textContent = `${(s.tris / 1e6).toFixed(2)} M triangles` + (drawn < s.tris * 0.95 ? ` · ${(drawn / 1e6).toFixed(2)} M drawn (far models simplified)` : '');
  $('st-tris').title = 'Detail by distance (Settings): models far away are drawn with fewer triangles; close up they are drawn in full. The files are not changed.';
  $('st-mem').textContent = `~${(s.bytes / 1048576).toFixed(0)} MB GPU`;
  $('st-queue').textContent = s.loading ? `Loading ${s.loading}… (${manager.workerCount} workers)` :
    (s.errors ? `${s.errors} failed` : '') + (s.warnings ? ` ⚠ ${s.warnings} not georeferenced` : '');
  $('model-count').textContent = s.total ? `${s.visible}/${s.total}` : '';
}

// ---------------------------------------------------------------------------
// Layer tree (group bodies are only built when expanded: thousands of rows stay cheap)
// ---------------------------------------------------------------------------
/** A Set that remembers itself on this computer (localStorage): the folds the user opens in Contents stay as they are after a tab
 *  change, a rebuild or a refresh. Everything starts closed. */
class KeptSet extends Set {
  constructor(key) {
    let init = []; try { init = JSON.parse(localStorage.getItem(key) || '[]'); } catch { /* none */ }
    super(Array.isArray(init) ? init : []); this.key = key;
  }
  _save() { try { localStorage.setItem(this.key, JSON.stringify([...this].slice(-1000))); } catch { /* private mode */ } }
  add(v) { const r = super.add(v); if (this.key) this._save(); return r; }
  delete(v) { const r = super.delete(v); if (this.key) this._save(); return r; }
  clear() { super.clear(); if (this.key) this._save(); }
}
const expanded = new KeptSet('web3dgis.open.folders');
let filterText = '';
$('tree-group').value = treeGroup;
$('tree-group').onchange = (e) => { treeGroup = e.target.value === 'area' ? 'area' : 'project'; try { localStorage.setItem('web3dgis.treeGroup', treeGroup); } catch { /* private */ } renderTree(); };
$('model-filter').oninput = (e) => { filterText = e.target.value.trim().toLowerCase(); renderTree(); };

// Contents tree: Project > Trench > context folders > models. The trench comes from the
// nearest folder named "Trench…" (TrenchP -> P); a badge says whether the database knows
// that trench. When the models sit directly in the trench folder, they are listed under
// the trench without an extra folder level.
const expandedTrench = new KeptSet('web3dgis.open.trenches');
const expandedTGroups = new KeptSet('web3dgis.open.groups'), collapsedTGroups = new Set();   // Project / Area groups opened or closed by hand
let dbTrenches = null;            // Set of trench codes in the database (contexts layer)
async function loadDbTrenches() {
  const join = joinLayerDef();
  if (!join || !(join.fields || []).includes('trench')) return;
  try { dbTrenches = new Set((await api.values(join.name, 'trench')).map(v => String(v).toUpperCase())); renderTree(); }
  catch { dbTrenches = null; }
}

function trenchOf(g) { return trenchCode(g.dir) || ''; }
let lastTrenchPaths = new Map();          // trench (as listed in Contents) -> model paths
/** The trench a model is listed under: moved by hand (project.modelTrench, '' = no trench),
 *  else an end-of-season model in a folder outside any trench goes to its own trench,
 *  else its folder's trench. */
function modelTrenchOf(path, g = manager.groups.get(manager.models.get(path)?.group)) {
  const o = project?.modelTrench?.[path];
  if (o !== undefined) return o;
  const t = g ? trenchOf(g) : '';
  if (!t || !trenchIsReal(g?.dir, t)) { const e = eosInfo(manager.models.get(path)); if (e?.trench) return e.trench; }
  return t;
}
/** Is the code read from a folder a real trench? Yes when a folder in the path is named "Trench…" or the database lists that code.
 *  A folder such as "EOS" or "End of season models" is only a folder: an end-of-season model in it belongs to the trench named in its
 *  FILE name (P_EoS_2026 -> P), so it is listed (and searched, and kept by Show only) under that trench, not under a "trench" EOS. */
function trenchIsReal(dir, t) {
  const T = String(t || '').toUpperCase();
  return /(^|\/)\s*trench/i.test(String(dir || '')) || dbTrenchInfo.has(T) || (dbTrenchList || []).includes(T);
}
/** The trench of a model that is only an index entry (not loaded yet): by hand, else the folder's, else (end-of-season model in a plain folder) the file name's. */
function trenchOfIndexed(m) {
  const o = project?.modelTrench?.[m.path]; if (o !== undefined) return o;
  const t = trenchCode(m.dir || '');
  if (t && trenchIsReal(m.dir, t)) return t;
  return eosInfoByName(m)?.trench || t;
}

/** End-of-season models: the empty trench at the end of excavation, the base the other
 *  models are aligned to; outside the Harris matrix. Named "End of season", "EoS" or "EOS"
 *  with the year: QEoS2026, P_EoS_2026, TrenchQ/EOS_2025, Q end of season 2026.
 *  "EoS"/"EOS" must stand apart (start, separator, or right after a trench letter, as in
 *  QEoS2026), so words that merely contain "eos" don't count. Returns { trench, year } or null.
 *  The trench is the letter(s) before EoS in the name, else the model's trench folder. */
function eosInfo(r) {
  // set by hand (Reassign → End-of-season model): true / a year, or false for "this is not one"
  const ov = r?.path !== undefined ? project?.eosModels?.[r.path] : undefined;
  if (ov === false) return null;
  if (ov !== undefined) {
    const t = project.modelTrench?.[r.path] ?? ((trenchIsReal(r.dir, trenchCode(r.dir || '')) ? trenchCode(r.dir || '') : '') || eosInfoByName(r)?.trench || trenchCode(r.dir || '') || '');
    return { trench: String(t).toUpperCase(), year: ov === true ? (eosInfoByName(r)?.year || '') : String(ov) };
  }
  return eosInfoByName(r);
}
/** By name: the file's name first, then the name of the folder it is in (TrenchP/…/P_EOS_2026/model.obj, T_EOS2025/scan.obj): many exports
 *  keep the model's own file name plain and say "EoS" and the trench only in the folder. */
function eosInfoByName(r) {
  const own = eosInfoOwn(r); if (own) return own;
  const parts = String(r?.dir || '').split('/').filter(Boolean);
  if (parts.length) { const viaDir = eosInfoOwn({ name: parts.at(-1), dir: parts.slice(0, -1).join('/') }); if (viaDir) return viaDir; }
  return null;
}
function eosInfoOwn(r) {
  // the file name first (in the one-folder-per-context layout `name` is the folder's)
  if (r?.stem && r.stem !== r.name) { const viaFile = eosInfoOwn({ name: r.stem, dir: r.dir }); if (viaFile) return viaFile; }
  const stem = String(r?.name || '');
  const m = /(?:^|[^A-Za-z])(?:EoS|EOS|eos)(?![a-z])|(?:^|[^A-Za-z])[A-Z]{1,2}(?:EoS|EOS)(?![a-z])|end[ _-]*of[ _-]*season/i.exec(stem);
  if (!m || (!/end/i.test(m[0]) && !/EoS|EOS|(?:^|[^A-Za-z])eos(?![a-z])/.test(m[0]))) return null;
  const tm = /(?:^|[^A-Za-z0-9])([A-Z]{1,2})[ _-]*(?:EoS|EOS|[Ee]nd[ _-]*of)/.exec(stem) || /^(?:Trench[ _-]*)?([A-Z]{1,2})[ _-]*(?:EoS|EOS)/.exec(stem);
  const ym = /(?:EoS|EOS|eos|season)[ _-]*((?:19|20)\d{2}|\d{2})(?!\d)/i.exec(stem) || /(?:^|\D)((?:19|20)\d{2})(?!\d)/.exec(stem);
  const year = ym ? (ym[1].length === 2 ? `20${ym[1]}` : ym[1]) : '';
  const trench = (tm?.[1] || trenchCode(r.dir || '') || '').toUpperCase();
  return { trench, year };
}
const isEoS = (r) => !!eosInfo(r);
/** The reconstruction models of the project: Architecture items that are NOT end-of-season models. An EoS model used as the base
 *  of the Phasing tab is the trench's recorded surface, so it stays under its trench in Contents, not in the Reconstructions layer. */
const reconModelPaths = () => Object.keys(project?.architecture?.items || {}).filter(p => !isEoS(manager.models.get(p)));

// Every trench of the database ([trench_list] in config.toml) is listed in Contents, also
// those without models. A trench's tick box also shows/hides its database features
// (finds, ASUs... whose `trench` column is that code). Trenches without models start
// switched off; the choice is saved in project.trenchShow.
let dbTrenchList = null;           // trench codes from the database, or null (not configured)
let scopeHiddenModels = 0;         // models left out by Settings → Show only
let dbTrenchInfo = new Map();      // code -> { project, area, year } (Contents groups)
// The year of a project for ordering: the `year` column of [trench_list] when there is one, else the
// year written in the project's name ("Keros Project 2025-29" -> 2025, "Dhaskalio 2018" -> 2018). 0 = unknown (listed last).
const projectYear = (i) => { const hand = parseInt(project?.projectYears?.[i?.project], 10); if (hand > 1800 && hand < 2200) return hand; const y = parseInt(i?.year, 10); if (y > 1800 && y < 2200) return y; const m = String(i?.project || '').match(/\b(1[89]\d\d|20\d\d)\b/); return m ? +m[1] : 0; };
async function loadTrenchList() {
  try {
    const rows = await api.trenches();
    dbTrenchList = rows.length ? rows.map(r => String(r.code).toUpperCase()) : null;
    dbTrenchInfo = new Map(rows.map(r => [String(r.code).toUpperCase(), { project: r.project || null, area: r.area || null, year: r.year ?? null }]));
    try { localStorage.setItem('web3dgis.trenchInfo', JSON.stringify([...dbTrenchInfo])); } catch { /* full / private */ }
  } catch { dbTrenchList = null; dbTrenchInfo = new Map(); }
  // a scope by project / area could not be applied to the models before this list arrived
  if (scopeActive() && project && scopeNeedsReindex()) { await reapplyScope(); return; }
  renderTree();
  rebuildAllFeatures();
  if (currentPane === 'settings') renderScope();
}
function trenchHasModels(t) {
  for (const p of manager.models.keys()) if (modelTrenchOf(p).toUpperCase() === t) return true;
  return false;
}
function trenchShown(t) {
  const v = project?.trenchShow?.[t];
  if (v !== undefined) return v;
  // trenches without models: shown unless Settings says they start hidden
  return !dbTrenchList || !manager.models.size || trenchHasModels(t) || !project?.hideEmptyTrenches;
}
function trenchHidden(code) {
  if (code == null || code === '' || !project) return false;
  if (!inScope(code)) return true;
  if (!dbTrenchList) return false;
  return !trenchShown(String(code).toUpperCase());
}

// ---------------------------------------------------------------------------
// Show only (Settings): a personal working scope, kept on this computer (localStorage), not in
// the project: "I only work on Kavos". Rules: projects, areas and trenches ticked in the tree,
// and words ("Dhaskalio") matching any project, area or trench name that contains them. A
// trench is in scope when any rule matches it (no rules = everything). Out-of-scope models are
// left out of the index when the project opens (like removed models: not loaded, not listed),
// and out-of-scope database features are not drawn (trenchHidden). Models with no trench stay.
// Project / area names come from [trench_list]; they are cached so the scope also applies
// before the database answers.
// ---------------------------------------------------------------------------
let scope = (() => { try { return JSON.parse(localStorage.getItem('web3dgis.scope') || 'null'); } catch { return null; } })();
try { if (!dbTrenchInfo.size) dbTrenchInfo = new Map(JSON.parse(localStorage.getItem('web3dgis.trenchInfo') || '[]')); } catch { /* none */ }
let scopeIndexedWith = 0;                 // dbTrenchInfo size when the models were last filtered
const scopeActive = () => !!scope && ['projects', 'areas', 'trenches', 'match'].some(k => scope[k]?.length);
const norm = (x) => String(x ?? '').trim().toLowerCase();
function inScope(code) {
  if (!scopeActive() || code == null || code === '') return true;
  const T = String(code).toUpperCase(), i = dbTrenchInfo.get(T) || {};
  if (scope.trenches?.includes(T)) return true;
  if (i.project && scope.projects?.includes(i.project)) return true;
  if (i.area && scope.areas?.includes(`${i.project || ''}\u0001${i.area}`)) return true;
  return (scope.match || []).some(w => [T, i.project, i.area].some(n => n && norm(n).includes(norm(w))));
}
const scopeNeedsReindex = () => scopeIndexedWith !== dbTrenchInfo.size;
function saveScope() {
  try { scopeActive() ? localStorage.setItem('web3dgis.scope', JSON.stringify(scope)) : localStorage.removeItem('web3dgis.scope'); } catch { /* ignore */ }
}
function scopeLabel() {
  if (!scopeActive()) return 'everything';
  const parts = [...(scope.projects || []), ...(scope.areas || []).map(a => a.split('\u0001').pop()), ...(scope.match || []).map(w => `“${w}”`)];
  if (scope.trenches?.length) parts.push(scope.trenches.length > 4 ? `${scope.trenches.length} trenches` : `Trench ${scope.trenches.join(', ')}`);
  return parts.join(', ');
}
let scopeBusy = false, scopeAgain = false;
async function reapplyScope() {
  saveScope(); renderScope();
  if (!project || !folder) return;
  // several quick ticks: one rebuild runs, and one more after it with the final choice
  if (scopeBusy) { scopeAgain = true; return; }
  scopeBusy = true;
  try {
    do {
      scopeAgain = false;
      snapshot();
      try { await applyProject(true, { reuseLinked: true }); } catch (e) { alertError(e); }
    } while (scopeAgain);
  } finally { scopeBusy = false; }
  rebuildAllFeatures();
  renderScope();
}
/** Every trench known: from the database list and from the model folders. */
function allTrenches() {
  const set = new Set([...dbTrenchInfo.keys()]);
  for (const m of folder?.models || []) { const t = String(trenchOfIndexed(m)).toUpperCase(); if (t) set.add(t); }
  return [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
const scopeOpen = new KeptSet('web3dgis.open.scope');
function renderScope() {
  const tree = $('scope-tree'); if (!tree) return;
  scope ||= {};
  const trenches = allTrenches();
  const byP = new Map();
  for (const t of trenches) {
    const i = dbTrenchInfo.get(t) || {}, p = i.project || '(no project)', a = i.area || '(no area)';
    if (!byP.has(p)) byP.set(p, new Map());
    if (!byP.get(p).has(a)) byP.get(p).set(a, []);
    byP.get(p).get(a).push(t);
  }
  const P = (p) => p === '(no project)' ? null : p, A = (p, a) => a === '(no area)' ? null : `${P(p) || ''}\u0001${a}`;
  const on = (t) => scopeActive() && inScope(t);
  // the find box narrows the list; projects and areas are folded (closed until opened, remembered) so a long list stays short
  const find = norm($('scope-find')?.value || '');
  const hit = (...names) => !find || names.some(n => n && norm(n).includes(find));
  const isOpen = (k) => scopeOpen.has(k) || !!find;
  tree.innerHTML = trenches.length ? [...byP].map(([p, areas]) => {
    const ts = [...areas.values()].flat(), n = ts.filter(on).length;
    const areaHtml = [...areas].map(([a, list]) => {
      const shownList = hit(p, a) ? list : list.filter(t => hit(t));
      if (!shownList.length) return '';
      const m = list.filter(on).length, ak = `${p}\u0001${a}`;
      return `<div class="sc-a"><label><span class="sc-tw" data-fold="${esc(ak)}" title="Open / close this area">${isOpen(ak) ? '▾' : '▸'}</span><input type="checkbox" data-p="${esc(p)}" data-a="${esc(a)}" ${m === list.length && m ? 'checked' : ''} ${m && m < list.length ? 'data-ind="1"' : ''}> ${esc(a)} <span class="muted">${m ? `${m}/` : ''}${list.length}</span></label>
          <div class="sc-t"${isOpen(ak) ? '' : ' hidden'}>${shownList.map(t => `<label><input type="checkbox" data-t="${esc(t)}" ${on(t) ? 'checked' : ''}> ${esc(t)}</label>`).join(' ')}</div></div>`;
    }).join('');
    if (!areaHtml) return '';
    return `<div class="sc-p"><label><span class="sc-tw" data-fold="${esc(p)}" title="Open / close this project">${isOpen(p) ? '▾' : '▸'}</span><input type="checkbox" data-p="${esc(p)}" ${n === ts.length && n ? 'checked' : ''} ${n && n < ts.length ? 'data-ind="1"' : ''}> <b>${esc(p)}</b> <span class="muted">${n ? `${n}/` : ''}${ts.length}</span></label>
      <div class="sc-pb"${isOpen(p) ? '' : ' hidden'}>${areaHtml}</div></div>`;
  }).join('') || '<div class="muted">Nothing matches.</div>' : '<div class="muted">Open a project (and connect the database for projects and areas) to choose.</div>';
  tree.querySelectorAll('.sc-tw').forEach(tw => tw.onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    const k = tw.dataset.fold; scopeOpen.has(k) ? scopeOpen.delete(k) : scopeOpen.add(k); renderScope();
  });
  tree.querySelectorAll('[data-ind]').forEach(i => { i.indeterminate = true; });
  $('scope-chips').innerHTML = (scope.match || []).map((w, k) => `<span class="chip">contains “${esc(w)}” <button data-rm="${k}" title="Remove">×</button></span>`).join('');
  $('scope-chips').querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { scope.match.splice(+b.dataset.rm, 1); reapplyScope(); });
  const shown = trenches.filter(t => inScope(t)).length;
  $('scope-sum').textContent = scopeActive() ? `${shown} of ${trenches.length} trenches` : 'everything';
  $('scope-note').textContent = scopeActive() ? `${trenches.length - shown} trench${trenches.length - shown === 1 ? '' : 'es'} left out on this computer.` : '';
  // ticking: a rule for that node; unticking a node inside a ticked parent keeps its siblings
  tree.querySelectorAll('input[type=checkbox]').forEach(cb => cb.onchange = () => {
    const S = scope; S.projects ||= []; S.areas ||= []; S.trenches ||= []; S.match ||= [];
    const { p, a, t } = cb.dataset;
    const areasOf = (pp) => [...byP.get(pp).keys()];
    const trenchesOf = (pp, aa) => byP.get(pp).get(aa);
    const del = (arr, v) => { const k = arr.indexOf(v); if (k >= 0) arr.splice(k, 1); };
    const explode = () => {     // turn every rule touching this tree into explicit trench ticks
      const keep = trenches.filter(x => inScope(x) && scopeActive());
      S.projects = []; S.areas = []; S.match = S.match || []; S.trenches = keep;
      return keep;
    };
    if (t) {
      if (cb.checked) S.trenches.push(t);
      else { explode(); del(S.trenches, t); }
    } else if (a !== undefined) {
      const key = A(p, a), list = trenchesOf(p, a);
      if (cb.checked) { if (key) S.areas.push(key); else S.trenches.push(...list); }
      else { explode(); for (const x of list) del(S.trenches, x); if (S.match.length) { S.trenches = S.trenches.filter(x => !list.includes(x)); } }
    } else if (p !== undefined) {
      const list = areasOf(p).flatMap(aa => trenchesOf(p, aa));
      if (cb.checked) { if (P(p)) S.projects.push(P(p)); else S.trenches.push(...list); }
      else { explode(); S.trenches = S.trenches.filter(x => !list.includes(x)); }
    }
    // a word rule would tick unticked trenches again: unticking drops word rules that match them
    if (!cb.checked) {
      const off = t ? [t] : a !== undefined ? trenchesOf(p, a) : areasOf(p).flatMap(aa => trenchesOf(p, aa));
      S.match = S.match.filter(w => !off.some(x => { const i = dbTrenchInfo.get(x) || {}; return [x, i.project, i.area].some(n => n && norm(n).includes(norm(w))); }));
    }
    S.trenches = [...new Set(S.trenches)]; S.areas = [...new Set(S.areas)]; S.projects = [...new Set(S.projects)];
    reapplyScope();
  });
}
$('scope-find').oninput = () => renderScope();
$('scope-only-found').onclick = () => {                       // every trench that matches the find box becomes the scope
  const f = norm($('scope-find').value); if (!f) return;
  const list = allTrenches().filter(t => { const i = dbTrenchInfo.get(t) || {}; return [t, i.project, i.area].some(n => n && norm(n).includes(f)); });
  if (!list.length) return;
  scope = { projects: [], areas: [], trenches: list, match: [] }; reapplyScope();
};
$('scope-fold').onclick = () => {
  const keys = [...document.querySelectorAll('#scope-tree [data-fold]')].map(x => x.dataset.fold);
  const anyOpen = keys.some(k => scopeOpen.has(k));
  anyOpen ? keys.forEach(k => scopeOpen.delete(k)) : keys.forEach(k => scopeOpen.add(k)); renderScope();
};
$('scope-add').onclick = () => {
  const w = $('scope-text').value.trim(); if (!w) return;
  scope ||= {}; (scope.match ||= []).push(w); $('scope-text').value = '';
  reapplyScope();
};
$('scope-text').onkeydown = (e) => { if (e.key === 'Enter') $('scope-add').click(); };
$('scope-all').onclick = () => { scope = null; reapplyScope(); };
function setTrenchShown(t, on) {
  (project.trenchShow ||= {})[t] = on;
  markDirty();
  rebuildAllFeatures();
}
function rebuildAllFeatures(...a) { if (tickDefer('rebuildAllFeatures', rebuildAllFeaturesNow, a)) return; return rebuildAllFeaturesNow(...a); }
function rebuildAllFeaturesNow() {
  if (!project) return;
  for (const q of project.queries) if (q.mode === 'points' && queryRuntime.get(q.id)) buildFeatures(q);
  if (project.bulk?.length) rebuildBulkLayers(false);
  renderQueries();
  requestRender();
}

/** Right-click on a model in Contents. */
/** Every pop-up menu (.mx-menu) is kept on the screen: moved up or left when it would run past the edge, and made scrollable
 *  (mouse wheel, touch) when it is taller than the window, e.g. the list of removed models. */
function fitMenu(m) {
  m.style.maxHeight = `${innerHeight - 16}px`;
  const b = m.getBoundingClientRect();
  m.style.top = `${Math.max(8, Math.min(b.top, innerHeight - b.height - 8))}px`;
  m.style.left = `${Math.max(8, Math.min(b.left, innerWidth - b.width - 8))}px`;
}
new MutationObserver((muts) => { for (const mu of muts) for (const n of mu.addedNodes) if (n.nodeType === 1 && n.classList?.contains('mx-menu')) fitMenu(n); }).observe(document.body, { childList: true });
function modelMenu(ev, r) {
  document.querySelector('.mx-menu')?.remove();
  const targets = placementTargets(r), many = targets.length > 1;       // several highlighted: Remove acts on all of them
  const m = document.createElement('div');
  m.className = 'mx-menu';
  m.style.left = `${ev.clientX}px`; m.style.top = `${ev.clientY}px`;
  m.innerHTML = `<div class="muted small">${esc(r.stem || r.name)}</div>${many ? `<div class="small" style="color:#a15a00;padding:2px 10px">${targets.length} models are highlighted: Remove from project acts on all of them</div>` : ''}
    <button data-a="zoom" ${r.object3d ? '' : 'disabled'}>Zoom to model</button>
    <button data-a="info" ${r.object3d ? '' : 'disabled'}>Model and ${T.context} information</button>
    <button data-a="hide">${r.hiddenByUser ? 'Show' : 'Hide'}</button>
    <button data-a="fullres" ${r.object3d || r.state ? '' : 'disabled'} title="Load ${many ? 'the highlighted models' : 'this model'} again with the largest texture the graphics card allows (up to ${manager.gpuMaxTex || 8192} px) and every triangle. Needs more memory; kept when the project is saved.">${many ? `Load ${targets.length} highlighted models at full resolution` : 'Load full resolution (texture and triangles)'}</button>
    <button data-a="move" title="Put this model in another trench and/or ${T.context} (e.g. filed in the wrong folder), or link it to a trench only">Reassign to trench / ${T.context}…</button>
    <button data-a="remove" class="danger" title="Leave ${many ? 'the highlighted models' : 'this model'} out of the project (e.g. replaced by a cropped part). The files are not deleted.">${many ? `Remove ${targets.length} highlighted models from project…` : 'Remove from project…'}</button>`;
  m.onclick = async (e) => {
    const a = e.target.closest('button')?.dataset.a; if (!a) return;
    m.remove();
    if (a === 'zoom') zoomToBox(manager.boxOf([r.path]));
    if (a === 'info') showModelPopup(r, null);
    if (a === 'hide') { manager.setModelVisible(r.path, !!r.hiddenByUser); markDirty(); updateTree(); }
    if (a === 'fullres') fullResolution(targets);
    if (a === 'remove') await removeModels(targets);
    if (a === 'move') reassignDialog(ev, r);
  };
  document.body.appendChild(m);
  const close = (e2) => { if (!m.contains(e2.target)) { m.remove(); document.removeEventListener('pointerdown', close, true); } };
  setTimeout(() => document.addEventListener('pointerdown', close, true));
}

/** Load models again with their full texture (up to the graphics card's limit) and every triangle, and remember the choice. */
function fullResolution(paths) {
  const set = new Set(project.fullRes || []);
  const cap = manager.gpuMaxTex || 8192;
  for (const p of paths) { set.add(p); logChange('model set to full resolution', p); }
  project.fullRes = [...set]; markDirty();
  for (const p of paths) manager.loadFullDetail(p);
  const mb = Math.round(cap * cap * 4 * 1.33 / 1048576);
  toast(`Loading ${paths.length} model${paths.length === 1 ? '' : 's'} at full resolution (textures up to ${cap} px; one ${cap} px texture takes about ${mb} MB of graphics memory). If the tab runs short of memory, switch other models off first.`);
}

/** Remove models from the project (not from disk): kept in project.removedModels, so they
 *  stay out after reopening; "N removed…" at the top of Contents brings them back. */
let removingNow = false;
async function removeModels(paths, restore = false, quiet = false) {
  const names = paths.map(p => manager.models.get(p)?.stem || p.split('/').pop());
  if (!restore && !quiet && !window.confirm(`${paths.length > 1 ? `Several models are selected (${paths.length}). ` : ''}Remove ${names.length > 8 ? names.slice(0, 8).join(', ') + ` and ${names.length - 8} more` : names.join(', ')} from this project?\n\nThe file is not deleted: it is only left out of this project. You can bring it back with "removed…" at the top of Contents.`)) return;
  if (removingNow) return;                           // a second click while the first is still working does nothing
  removingNow = true;
  // the whole project is read again, which takes a moment: a cover with a spinner and a clock says so and blocks further clicks
  busyOn(names.length > 3 ? `${names.length} models` : names.join(', '), restore ? 'Restoring…' : 'Removing from the project…');
  await new Promise(r => setTimeout(r, 40));          // let the cover paint first
  try {
    const set = new Set(project.removedModels || []);
    for (const p of paths) { restore ? set.delete(p) : set.add(p); logChange(restore ? 'model restored' : 'model removed from project', p); }
    snapshot();                                       // keep everything else as it is
    project.removedModels = [...set];
    if (cropTarget && paths.includes(cropTarget.path)) cropTarget = null;
    await applyProject(true, { reuseLinked: true });      // the files did not change: the linked folders are not read again
    markDirty();
  } finally { busyOff(); removingNow = false; }
  setMsg(restore ? `Restored ${names.join(', ')}` : `Removed ${names.join(', ')} from the project`);
}
// ---- groups of the Models list: your own order (drag a group's heading) and "Hide group from project" (right-click) ----
// project.treeOrder    { "<grouping>|<parent group>": [names in your order] }: groups not named keep the built-in order, after the named ones
// project.hiddenGroups [{ key, name, trenches, paths }]: the group is left out of the list, its trenches are switched off and its models are
//                      taken out of the project the way "Remove from project" does (files untouched); "removed…" at the top brings it back.
const tgKey = (key) => `${treeGroup}|${key}`;
const tgHidden = (key) => (project?.hiddenGroups || []).some(g => g.key === tgKey(key));
async function hideTreeGroup(key, name, trenches, paths) {
  if (!window.confirm(`Hide the group "${name}" from this project?\n\n${trenches.length} trench${trenches.length === 1 ? '' : 'es'}${paths.length ? ` and ${paths.length} model${paths.length === 1 ? '' : 's'}` : ''} leave the list. No file is deleted and the database is not touched.\n\nBring it back with the link at the top of Models ("… hidden", "… removed").`)) return;
  (project.hiddenGroups ||= []).push({ key: tgKey(key), name, trenches: [...trenches], paths: [...paths] });
  for (const t of trenches) (project.trenchShow ||= {})[t.toUpperCase()] = false;
  logChange('group hidden from project', `${name}: ${trenches.length} trenches, ${paths.length} models`);
  if (paths.length) await removeModels(paths, false, true); else { markDirty(); rebuildAllFeatures(); renderTree(); }
  toast(`“${name}” is hidden from this project. The link at the top of Models brings it back.`);
}
async function showTreeGroup(i) {
  const g = (project.hiddenGroups || [])[i]; if (!g) return;
  project.hiddenGroups.splice(i, 1);
  for (const t of g.trenches || []) (project.trenchShow ||= {})[t.toUpperCase()] = true;
  logChange('group shown again', g.name);
  const back = (g.paths || []).filter(p => (project.removedModels || []).includes(p));
  if (back.length) await removeModels(back, true); else { markDirty(); rebuildAllFeatures(); renderTree(); }
  toast(`“${g.name}” is back in the list.`);
}
function treeGroupMenu(ev, key, name, trenches, paths) {
  document.querySelector('.mx-menu')?.remove();
  const m = document.createElement('div'); m.className = 'mx-menu'; m.style.left = `${ev.clientX}px`; m.style.top = `${ev.clientY}px`;
  m.innerHTML = `<div class="muted small">${esc(name)}</div><button data-a="hide" class="danger" title="Leave this group out of the project: its trenches leave the list and its models are not loaded. No file is deleted; the link at the top of Models brings it back.">Hide group from project</button>
    <div class="muted small" style="padding:2px 10px">Drag the group's name to move it up or down.</div>`;
  m.onclick = (e) => { if (e.target.closest('button')?.dataset.a === 'hide') { m.remove(); hideTreeGroup(key, name, trenches, paths); } };
  document.body.appendChild(m);
  const close = (e2) => { if (!m.contains(e2.target)) { m.remove(); document.removeEventListener('pointerdown', close, true); } };
  setTimeout(() => document.addEventListener('pointerdown', close, true));
}
let treeDrag = null;
/** Put the groups of every level in the saved order and make their headings draggable among their own siblings. */
function applyTreeOrder(tree) {
  for (const parent of [tree, ...tree.querySelectorAll('.tgroup > .tg-body')]) {
    const groups = [...parent.children].filter(c => c.classList.contains('tgroup') && c.dataset.gname);
    if (groups.length < 2) continue;
    const pk = tgKey(parent === tree ? '' : parent.parentElement.dataset.gkey || ''), saved = project?.treeOrder?.[pk] || [];
    const rank = (g) => { const i = saved.indexOf(g.dataset.gname); return i < 0 ? saved.length + groups.indexOf(g) : i; };
    const sorted = [...groups].sort((a, b) => rank(a) - rank(b));
    if (sorted.some((g, i) => g !== groups[i])) { const anchor = document.createComment('groups'); parent.insertBefore(anchor, groups[0]); for (const g of sorted) parent.insertBefore(g, anchor); anchor.remove(); }
    for (const g of sorted) {
      const head = g.querySelector(':scope > .tg-head'); head.draggable = true; head.title ||= 'Drag to move this group up or down; right-click to hide it from the project';
      const where = (e) => { const r = head.getBoundingClientRect(); return e.clientY < r.top + r.height / 2 ? 'before' : 'after'; };
      head.ondragstart = (e) => { treeDrag = { g, parent }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', g.dataset.gname); g.classList.add('tg-dragging'); };
      head.ondragend = () => { treeDrag = null; tree.querySelectorAll('.tg-dragging,.tg-drop-before,.tg-drop-after').forEach(x => x.classList.remove('tg-dragging', 'tg-drop-before', 'tg-drop-after')); };
      head.ondragover = (e) => { if (!treeDrag || treeDrag.parent !== parent || treeDrag.g === g) return; e.preventDefault(); g.classList.toggle('tg-drop-before', where(e) === 'before'); g.classList.toggle('tg-drop-after', where(e) === 'after'); };
      head.ondragleave = () => g.classList.remove('tg-drop-before', 'tg-drop-after');
      head.ondrop = (e) => { if (!treeDrag || treeDrag.parent !== parent || treeDrag.g === g) return; e.preventDefault(); moveTreeGroup(pk, sorted.map(x => x.dataset.gname), treeDrag.g.dataset.gname, g.dataset.gname, where(e)); };
    }
  }
}
/** names: the siblings in the order shown; put `moved` before / after `target` and keep that order in the project. */
function moveTreeGroup(pk, names, moved, target, side) {
  const o = names.filter(n => n !== moved), i = o.indexOf(target); if (i < 0) return;
  o.splice(side === 'before' ? i : i + 1, 0, moved);
  (project.treeOrder ||= {})[pk] = o; logChange('groups reordered', o.join(', ')); markDirty(); renderTree();
}
function removedMenu(ev) {
  document.querySelector('.mx-menu')?.remove();
  const list = project.removedModels || [], hg = project.hiddenGroups || [];
  const m = document.createElement('div');
  m.className = 'mx-menu';
  m.style.left = `${ev.clientX}px`; m.style.top = `${ev.clientY + 8}px`;
  m.innerHTML = (hg.length ? `<div class="muted small">Groups hidden from this project</div>` + hg.map((g, i) => `<button data-g="${i}" title="Show this group in the list again and bring its models back">↺ ${esc(g.name)} <span class="muted">(group${g.paths?.length ? `, ${g.paths.length} model${g.paths.length === 1 ? '' : 's'}` : ''})</span></button>`).join('') : '') +
    (list.length ? `<div class="muted small">Removed from this project (files not deleted)</div>` : '') +
    list.map((p, i) => `<button data-i="${i}" title="${esc(p)}">↺ ${esc(p)}</button>`).join('') +
    (list.length > 1 ? '<button data-i="all">↺ Restore all</button>' : '');
  m.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    m.remove();
    if (b.dataset.g != null) return showTreeGroup(+b.dataset.g);
    await removeModels(b.dataset.i === 'all' ? [...list] : [list[+b.dataset.i]], true);
  };
  document.body.appendChild(m);
  const close = (e2) => { if (!m.contains(e2.target)) { m.remove(); document.removeEventListener('pointerdown', close, true); } };
  setTimeout(() => document.addEventListener('pointerdown', close, true));
}

/** The Reconstructions layer of Contents: the reconstruction models (marked in Architecture) and the reconstructions built there.
 *  Everything starts switched off in the project viewer; one tick for the layer, one for each. */
let reconOpen = false;
function renderReconLayer(tree, reconSet) {
  const A = project.architecture, builds = A?.builds || [], paths = [...reconSet];
  if (!paths.length && !builds.length) return;
  const mdls = paths.map(p => manager.models.get(p)).filter(Boolean);
  const isOn = (r) => !r.hiddenByUser, nOn = mdls.filter(isOn).length + builds.filter(b => b.site).length, nAll = mdls.length + builds.length;
  const el = document.createElement('div'); el.className = 'tgroup lvl0 recon-layer';
  el.innerHTML = `<div class="tg-head"><span class="tg-tw">${reconOpen ? '▾' : '▸'}</span><input type="checkbox" title="Show / hide every reconstruction in the project viewer (they start switched off)"><span class="tg-name">Reconstructions</span>
    <span class="muted small tg-count">${mdls.length} model${mdls.length === 1 ? '' : 's'}${builds.length ? ` · ${builds.length} built` : ''}</span></div><div class="tg-body"${reconOpen ? '' : ' hidden'}></div>`;
  const cb = el.querySelector('.tg-head input'); cb.checked = nAll > 0 && nOn === nAll; cb.indeterminate = nOn > 0 && nOn < nAll;
  el.querySelector('.tg-head').onclick = (e) => { if (e.target.closest('input,button')) return; reconOpen = !reconOpen; renderTree(); };
  cb.onchange = () => { for (const r of mdls) manager.setModelVisible(r.path, cb.checked); for (const b of builds) b.site = cb.checked; drawSiteBuilds(); markDirty(); renderTree(); };
  const body = el.querySelector('.tg-body');
  const row = (html, on, onTick) => { const d = document.createElement('div'); d.className = 'mdl'; d.innerHTML = `<input type="checkbox" ${on ? 'checked' : ''}><span class="name">${html}</span><span class="st"></span>`; d.querySelector('input').onchange = (e) => onTick(e.target.checked, d); body.appendChild(d); return d; };
  for (const b of builds) {
    const d = row(`<b>${esc(b.name || 'Reconstruction')}</b><br><span class="file">Built · trench ${esc(b.trench || '')}${b.phase ? ' · ' + esc(b.phase) : ''} · ${b.elements.length} element${b.elements.length === 1 ? '' : 's'}</span>`, !!b.site, (on) => { b.site = on; drawSiteBuilds(); markDirty(); renderTree(); });
    d.title = 'A reconstruction built in Architecture. Edit it there.';
  }
  for (const r of mdls) {
    const it = A.items[r.path] || {};
    const d = row(`<b>${esc(it.title || r.stem || r.name)}</b><br><span class="file">${esc([it.phase, it.trench && `trench ${it.trench}`].filter(Boolean).join(' · ') || r.name)}</span>`, isOn(r), (on) => { manager.setModelVisible(r.path, on); markDirty(); renderTree(); });
    d.dataset.path = r.path; d.insertAdjacentHTML('beforeend', `<button class="zoom" title="Zoom to this model">${ZOOM}</button>`);
    d.querySelector('.zoom').onclick = () => { if (!r.object3d) { setMsg('Tick it first: it is not loaded.'); return; } zoomToBox(manager.boxOf([r.path])); };
    d.oncontextmenu = (e) => { e.preventDefault(); modelMenu(e, r); };
  }
  tree.appendChild(el);
}
function renderTree(...a) { if (tickDefer('renderTree', renderTreeNow, a)) return; return renderTreeNow(...a); }
function renderTreeNow() {
  const tree = $('layer-tree');
  tree.innerHTML = '';
  renderRasterTree();
  if (!project) return;
  const byTrench = new Map();
  const add = (t, g) => { if (!byTrench.has(t)) byTrench.set(t, []); byTrench.get(t).push(g); };
  // Each model is listed under its effective trench (modelTrenchOf): moved by hand, else an
  // end-of-season model outside a trench folder under its own trench, else its folder's.
  // Models of one folder that end up in other trenches are shown there as a "view" of the
  // folder holding only those models.
  const keys = [...new Set([...manager.groups.values()].map(trenchOf))];
  const reconSet = new Set(reconModelPaths().filter(p => manager.models.has(p)));
  manager.setReconPaths(reconSet);
  for (const g0 of manager.groups.values()) {
    const gp = g0.paths.filter(p => !reconSet.has(p)); if (!gp.length) continue;     // reconstructions are listed in their own layer
    const g = gp.length === g0.paths.length ? g0 : Object.assign(Object.create(g0), { paths: gp });
    const t = trenchOf(g);
    const byT = new Map();
    for (const p of g.paths) { const T = modelTrenchOf(p, g); if (!byT.has(T)) byT.set(T, []); byT.get(T).push(p); }
    if (byT.size === 1 && byT.has(t)) { add(t, g); continue; }
    for (const [T, ps] of byT) {
      if (T === t) { const view = Object.create(g); view.paths = ps; add(t, view); continue; }
      const view = Object.create(g); view.paths = ps; view.eosView = true;     // same folder, these models only
      add(keys.find(k => k.toUpperCase() === T.toUpperCase()) || T, view);
    }
  }
  lastTrenchPaths = new Map([...byTrench].map(([t, gs]) => [t, gs.flatMap(g => g.paths)]));
  const nRemoved = (project.removedModels || []).length, nHiddenG = (project.hiddenGroups || []).length;
  tree.insertAdjacentHTML('beforeend', `<div class="proj-head">▾ ${esc(project.name)} <span class="muted">· ${manager.models.size} models</span>
    ${nRemoved || nHiddenG ? `<button class="link small removed-link" title="Models removed from this project and groups hidden from it (files not deleted): click to bring them back">${nHiddenG ? `${nHiddenG} group${nHiddenG === 1 ? '' : 's'} hidden${nRemoved ? ' · ' : '…'}` : ''}${nRemoved ? `${nRemoved} removed…` : ''}</button>` : ''}</div>`);
  tree.querySelector('.removed-link')?.addEventListener('click', (e) => removedMenu(e));
  for (const code of dbTrenchList || []) if (inScope(code) && ![...byTrench.keys()].some(k => k.toUpperCase() === code)) byTrench.set(code, []);
  if (scopeActive()) tree.insertAdjacentHTML('beforeend', `<div class="scope-note small">Showing only: ${esc(scopeLabel())}${scopeHiddenModels ? ` · ${scopeHiddenModels} model${scopeHiddenModels === 1 ? '' : 's'} left out` : ''} <button class="link small scope-edit">Change…</button></div>`);
  tree.querySelector('.scope-edit')?.addEventListener('click', () => openPane('settings'));
  {  // models that came in as blocky previews because they are over the triangle limit
    const prev = [...manager.models.values()].filter(r => r.simplified && !r.fullDetail);
    if (prev.length) {
      const full = prev.reduce((a, r) => a + r.simplified.from, 0);
      tree.insertAdjacentHTML('beforeend', `<div class="scope-note small prev-note"><b>${prev.length} model${prev.length === 1 ? ' is' : 's are'} a simplified preview</b> (over ${(settings.maxTris / 1e6).toFixed(0)} M triangles, so they look blocky). In full they have ${(full / 1e6).toFixed(1)} M triangles. <button class="link small prev-full">Load full detail for ${prev.length === 1 ? 'it' : 'all'}</button> <button class="link small prev-set">Triangle limit…</button></div>`);
      tree.querySelector('.prev-full')?.addEventListener('click', () => { for (const r of prev) manager.loadFullDetail(r.path); toast(`Loading ${prev.length} model${prev.length === 1 ? '' : 's'} in full detail; large ones need time and memory`); });
      tree.querySelector('.prev-set')?.addEventListener('click', () => openPane('settings'));
    }
  }
  renderReconLayer(tree, reconSet);
  for (const r of rasterList()) if (r.trench && ![...byTrench.keys()].some(k => k.toUpperCase() === r.trench.toUpperCase())) byTrench.set(r.trench, []);
  // tiled models from the database sit under their trench too (10d), so a trench with only those is listed
  const ikAll = project.ikarosModels || [], ikOf = (t) => ikModelsOf(ikAll, t);
  for (const t of ikModelTrenches(ikAll)) if (![...byTrench.keys()].some(k => k.toUpperCase() === t)) byTrench.set(t, []);
  // Project > Area > Trench groups (from [trench_list]); trenches the database doesn't know
  // (or without project/area) sit under "Other".
  const infoOf = (t) => dbTrenchInfo.get(t.toUpperCase()) || {};
  const grouped = [...dbTrenchInfo.values()].some(i => i.project || i.area);
  const byArea = treeGroup === 'area';
  const pathOf = (t) => {
    if (!grouped || !t) return [];
    const i = infoOf(t);
    if (byArea) return [i.area || (i.project ? 'No area' : 'Other'), i.project].filter(Boolean);
    return [i.project || (i.area ? 'No project' : 'Other'), i.area].filter(Boolean);
  };
  const cmp = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  // Area mode: areas A-Z; inside an area the projects newest first (year unknown last), then by name
  const yrOf = (t) => projectYear(infoOf(t));
  const trenches = [...byTrench.keys()].sort((a, b) => (a === '') - (b === '')
    || (byArea ? cmp(pathOf(a)[0] || '', pathOf(b)[0] || '') || (yrOf(a) === 0) - (yrOf(b) === 0) || yrOf(b) - yrOf(a) || cmp(pathOf(a)[1] || '', pathOf(b)[1] || '')
      : cmp(pathOf(a).join('\u0001'), pathOf(b).join('\u0001'))) || cmp(a, b));
  const withModels = new Set();
  for (const t of trenches) if (byTrench.get(t).length) pathOf(t).forEach((_, i) => withModels.add(pathOf(t).slice(0, i + 1).join('/')));
  const containers = new Map();
  const containerFor = (t) => {
    let parent = tree, key = '';
    pathOf(t).forEach((name, lvl) => {
      key = key ? `${key}/${name}` : name;
      if (!containers.has(key)) {
        const g = document.createElement('div');
        g.className = `tgroup lvl${lvl}`; g.dataset.gkey = key; g.dataset.gname = name;
        const open = expandedTGroups.has(key) || !!filterText;
        g.innerHTML = `<div class="tg-head"><span class="tg-tw">${open ? '▾' : '▸'}</span>
          <input type="checkbox" title="Show / hide every trench in this group"><span class="tg-name">${esc(name)}</span>
          <span class="muted small tg-count"></span>${byArea && lvl === 1 ? `<button class="link small tg-year" title="Year of this project, for ordering newest first (set by hand: the database has no year)">${projectYear({ project: name }) || 'set year'}</button>` : ''}</div><div class="tg-body"${open ? '' : ' hidden'}></div>`;
        const k = key;
        g.querySelector('.tg-head').oncontextmenu = (e) => { e.preventDefault(); const c = containers.get(k); treeGroupMenu(e, k, name, c.trenches, c.trenches.flatMap(t => byTrench.get(t).flatMap(x => x.paths))); };
        g.querySelector('.tg-year')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const cur = project?.projectYears?.[name] ?? '';
          const v = window.prompt(`Year of "${name}" (first year of the project, e.g. 2006), used to list projects newest first. Empty = take it from the name.`, cur);
          if (v === null) return;
          const y = parseInt(v, 10);
          if (y > 1800 && y < 2200) (project.projectYears ||= {})[name] = y; else if (project.projectYears) delete project.projectYears[name];
          markDirty(); renderTree();
        });
        g.querySelector('.tg-head').onclick = (e) => {
          if (e.target.closest('input,button')) return;
          if (open) { expandedTGroups.delete(k); collapsedTGroups.add(k); } else { collapsedTGroups.delete(k); expandedTGroups.add(k); }
          renderTree();
        };
        parent.appendChild(g);
        containers.set(key, { el: g, body: g.querySelector('.tg-body'), trenches: [] });
      }
      containers.get(key).trenches.push(t);
      parent = containers.get(key).body;
    });
    return parent;
  };
  for (const t of trenches) {
    if (project?.hiddenGroups?.length && pathOf(t).some((_, i) => tgHidden(pathOf(t).slice(0, i + 1).join('/')))) continue;     // in a group hidden from the project
    const groups = byTrench.get(t);
    const match = (g) => !filterText || g.paths.some(p => { const r = manager.models.get(p); return `${r.name} ${r.key}`.toLowerCase().includes(filterText); });
    const shown = groups.filter(match);
    const ik = ikOf(t), ikShown = ik.filter(m => !filterText || m.name.toLowerCase().includes(filterText));
    if (!shown.length && !ikShown.length && (groups.length || ik.length || filterText)) continue;
    const paths = groups.flatMap(g => g.paths);
    const T = t.toUpperCase(), shownT = !t || trenchShown(T);
    const open = expandedTrench.has(t) || !!filterText;
    const el = document.createElement('div');
    el.className = `trench${shownT ? '' : ' off'}${groups.length || ik.length ? '' : ' empty'}`;
    el.dataset.trench = t;
    const badge = !groups.length && !ik.length ? '<span class="dbbadge none" title="In the database, no 3D models in this project">no models</span>'
      : !t || !dbTrenches ? '' : dbTrenches.has(t.toUpperCase())
      ? '<span class="dbbadge ok" title="This trench is in the database">in database</span>'
      : `<span class="dbbadge no" title="No ${TW.context} in the database has this trench code">not in database</span>`;
    el.innerHTML = `
      <div class="grp-head">
        <input type="checkbox" class="vis" title="Show/load every model of this trench">
        <span class="name">${open ? '▾' : '▸'} ${t ? `Trench ${esc(t)}` : 'Other folders'}</span>
        ${badge}<span class="count" title="${paths.length + ik.length} model(s)${ik.length ? ` (${ik.length} tiled)` : ''}${rastersOf(t).length ? `, ${rastersOf(t).length} raster(s)` : ''}">${paths.length + ik.length}${rastersOf(t).length ? ` <span class="rcount">+${rastersOf(t).length} ▦</span>` : ''}</span><span class="state"></span>
        <button class="zoom" title="Zoom to this trench">${ZOOM}</button>
      </div>`;
    const head = el.firstElementChild;
    const cb = head.querySelector('.vis');
    const nVis = groups.filter(g => g.visible).length + ik.filter(m => m.visible !== false).length, nAll = groups.length + ik.length;
    // the box tells the truth: ticked only when the trench is shown AND all its models are; a model that is on while the trench is off
    // (ticked on its own, or left from an earlier session) makes it "partly on" instead of an empty box that hides why a model is showing
    if (nAll) { const full = shownT && nVis === nAll; cb.checked = full; cb.indeterminate = !full && nVis > 0; }
    else { cb.checked = shownT; cb.title = `Show this trench's ${TW.finds}, ` + TW.units + ' and other database features'; }
    cb.onchange = () => {
      // A trench that is off while some of its models are on (ticked on their own): switching the trench on only switches the trench on
      // (its database features). The models stay as they are; the others stay off until they are ticked one by one.
      if (cb.checked && t && nAll && !trenchShown(T) && nVis > 0) {
        setTrenchShown(T, true); markDirty(); renderTree(); return;
      }
      for (const g of groups) manager.setGroupVisible(g.dir, cb.checked);
      for (const m of ik) setIkModelVisible(m, cb.checked);
      if (t) setTrenchShown(T, cb.checked);
      markDirty(); renderTree();
    };
    head.querySelector('.name').onclick = () => { open ? expandedTrench.delete(t) : expandedTrench.add(t); renderTree(); };
    head.querySelector('.zoom').onclick = () => {
      const box = manager.visibleBox(paths);
      for (const m of ik) if (m.visible !== false) { const b = ikModelBox(m); if (b) box.union(b); }
      if (box.isEmpty()) { setMsg('Tick the trench first: its models are not loaded yet.'); return; }
      zoomToBox(box);
    };
    if (open) {
      const body = document.createElement('div');
      body.className = 'trench-body';
      // List | Matrix (Harris matrix of the trench, with spaces)
      const view = project.trenchView?.[t] || 'list';
      if (t && dbLayers.length && project.cfgMatrix !== false) {
        const vt = document.createElement('div');
        vt.className = 'viewtoggle';
        vt.innerHTML = `<button data-v="list" class="${view === 'list' ? 'on' : ''}">List</button><button data-v="matrix" class="${view === 'matrix' ? 'on' : ''}">Harris matrix</button>`;
        vt.querySelectorAll('button').forEach(b => { b.onclick = () => { (project.trenchView ||= {})[t] = b.dataset.v; markDirty(); renderTree(); }; });
        body.appendChild(vt);
      }
      if (view === 'matrix' && t) { body.appendChild(renderMatrix(t, groups)); el.appendChild(body); containerFor(t).appendChild(el); continue; }
      for (const r of rastersOf(t)) body.appendChild(rasterRow(r, true));
      for (const m of ikShown) body.appendChild(ikModelRow(m));
      if (!groups.length && !ik.length && !rastersOf(t).length) body.insertAdjacentHTML('beforeend', '<div class="muted small" style="padding:4px 6px">No 3D models of this trench in this project.</div>');
      if (t && shown.length > 1) {
        // Several folders of one trench (e.g. models with a georeference offset next to the others): ONE list in context order;
        // each folder's own settings (opacity, offset, up axis, CRS) sit in a "Folder settings" box under it.
        const groupOf = new Map(); for (const g of shown) for (const p of g.paths) groupOf.set(p, g);
        const all = shown.flatMap(g => filterPaths(g)), host = { dir: t, offset: [0, 0, 0], opacity: 1 };
        const list = groupBody(host, all, true, (p) => groupOf.get(p));
        list.querySelector(':scope > .opacity')?.remove(); list.querySelector(':scope > details')?.remove();
        body.appendChild(list);
        const fs = document.createElement('details'); fs.className = 'small folder-settings';
        fs.innerHTML = `<summary>Folder settings (${shown.length} folders)</summary>`;
        for (const g of shown) {
          const gb = groupBody(g, [], false);
          gb.insertAdjacentHTML('afterbegin', `<div class="small"><b>${esc(g.dir.split('/').pop() || g.label)}</b> <span class="muted">· ${g.paths.length} model${g.paths.length === 1 ? '' : 's'}</span></div>`);
          fs.appendChild(gb);
        }
        body.appendChild(fs);
      } else for (const g of shown) {
        // models directly in the trench folder: no extra folder level
        const direct = g.eosView || (t && trenchCode(g.dir.split('/').pop()) === t);
        body.appendChild(direct ? groupBody(g, filterPaths(g), true) : groupElement(g));
      }
      el.appendChild(body);
    }
    containerFor(t).appendChild(el);
  }
  // group tick boxes and counts
  for (const { el, trenches: ts } of containers.values()) {
    const on = ts.filter(t => trenchShown(t.toUpperCase())).length;
    const nModels = ts.reduce((n, t) => n + byTrench.get(t).reduce((m, g) => m + g.paths.length, 0) + ikOf(t).length, 0);
    const nRasters = ts.reduce((n, t) => n + rastersOf(t).length, 0);
    const cb = el.querySelector(':scope > .tg-head input');
    cb.checked = on === ts.length; cb.indeterminate = on > 0 && on < ts.length;
    el.querySelector(':scope > .tg-head .tg-count').textContent = `${ts.length} trench${ts.length === 1 ? '' : 'es'}${nModels ? ` · ${nModels} model${nModels === 1 ? '' : 's'}` : ''}${nRasters ? ` · ${nRasters} raster${nRasters === 1 ? '' : 's'}` : ''}`;
    cb.onchange = () => {
      for (const t of ts) {
        for (const g of byTrench.get(t)) manager.setGroupVisible(g.dir, cb.checked);
        (project.trenchShow ||= {})[t.toUpperCase()] = cb.checked;
      }
      markDirty(); rebuildAllFeatures(); renderTree();
    };
  }
  applyTreeOrder(tree);
  updateTree();
}
