// ---------------------------------------------------------------------------
// Add 3D files (Project tab): copy an OBJ + MTL + textures into the project folder, in a
// trench / context folder, so the project stays self-contained and the model is linked
// like every other (its folder name gives the context key).
// ---------------------------------------------------------------------------
let addHandles = [];
let addDirHandle = null;          // the folder chosen with 'Choose model folder…' (what 'Link in place' remembers)
let linkIssues = [];              // linked model folders that could not be reached when the project opened
$('btn-add3d').onclick = () => { openPane('add3d'); renderAddPane(); };
function renderAddPane() {
  const trenchDirs = [...new Set([...manager.groups.values()].map(g => {
    const parts = g.dir.split('/'); const i = parts.findIndex(p => trenchCode(p)); return i >= 0 ? parts.slice(0, i + 1).join('/') : '';
  }).filter(Boolean))].sort();
  $('add-trench').innerHTML = trenchDirs.map(d => `<option>${esc(d)}</option>`).join('') +
    '<option value="__new">New trench folder…</option><option value="">(project folder itself)</option>';
  fillAddContexts();
  renderBulkQueue(); biCount();
  $('add-files').innerHTML = addHandles.length ? addHandles.map(h => `<div>${esc(h.name)}</div>`).join('') : '<div class="muted">No files chosen.</div>';
  const hasModel = addHandles.some(h => /\.(obj|dae|fbx|glb|gltf|ply|stl)$/i.test(h.name));
  $('add-copy').disabled = !hasModel;
  $('add-link').disabled = !hasModel || !addDirHandle;      // linking needs the folder itself, not loose files
  $('add-link').title = addDirHandle ? 'Read the model from its own folder; nothing is copied'
    : 'Use “Choose model folder…” to link: a folder can be remembered, loose files cannot';
}
/** Add 3D files: the contexts of the chosen trench, from the database; choosing them names
 *  the model's folder (20b27a = closes 20, opens 27), so the model is linked to its context. */
async function fillAddContexts() {
  const t = trenchCode($('add-trench').value || '') || '';
  const open = $('add-open'), close = $('add-close');
  if (open.dataset.t === t) return;
  open.dataset.t = t;
  const list = t ? await contextsOf(t) : [];
  const opts = list.map(c => `<option value="${esc(c.identifier)}">${esc(c.identifier)}${c.title ? `: ${esc(String(c.title).slice(0, 40))}` : ''}</option>`).join('');
  open.innerHTML = `<option value="">${list.length ? 'Choose…' : t ? '(none in the database)' : '(choose a trench folder)'}</option>` + opts;
  close.innerHTML = '<option value="">(none)</option>' + opts;
}
const addFolderFromContexts = () => {
  const o = $('add-open').value, c = $('add-close').value;
  if (o) $('add-folder').value = `${c ? `${c}b` : ''}${o}a`;
};
$('add-open').onchange = $('add-close').onchange = addFolderFromContexts;
$('add-trench').addEventListener('change', () => { $('add-open').dataset.t = ''; fillAddContexts(); });

/** The files of one model's folder (its OBJ, MTL, textures, georeference sidecars), so
 *  nothing is left behind (picking only the OBJ gives a grey model). */
$('add-pick-dir').onclick = async () => {
  try {
    const dir = await window.showDirectoryPicker({ id: 'web3dgis-add-dir' });
    const hs = [];
    for await (const [name, h] of dir.entries()) {
      if (h.kind === 'file' && /\.(obj|dae|fbx|glb|gltf|ply|stl|bin|mtl|jpe?g|png|webp|bmp|tga|tiff?|wld3|xyz|json|prj)$/i.test(name)) hs.push(h);
    }
    const objs = hs.filter(h => /\.(obj|dae|fbx|glb|gltf|ply|stl)$/i.test(h.name));
    if (!objs.length) { $('add-error').textContent = `No 3D model (.obj, .dae, .fbx, .glb/.gltf, .ply, .stl) in ${dir.name}.`; return; }
    addHandles = hs; addDirHandle = dir;
    if (!$('add-folder').value) $('add-folder').value = objs.length === 1 ? objs[0].name.replace(/\.[^.]+$/i, '') : dir.name;
    const imgs = hs.filter(h => /\.(jpe?g|png|webp|bmp|tiff?)$/i.test(h.name));
    $('add-error').textContent = !imgs.length ? 'This folder has no texture image (jpg/png): the model will be grey.'
      : imgs.every(h => /\.tiff?$/i.test(h.name)) ? 'The texture is a TIFF, which browsers cannot show: export it as JPG or PNG.' : '';
    renderAddPane();
  } catch (e) { if (e.name !== 'AbortError') alertError(e); }
};
$('add-pick').onclick = async () => {
  try {
    addDirHandle = null;
    addHandles = await window.showOpenFilePicker({ multiple: true, id: 'web3dgis-add',
      types: [{ description: '3D model with materials and textures',
                accept: { 'application/octet-stream': ['.obj', '.dae', '.fbx', '.glb', '.gltf', '.bin', '.ply', '.stl', '.tga', '.mtl', '.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tif', '.tiff', '.wld3', '.xyz', '.json', '.prj'] } }] });
    const obj = addHandles.find(h => /\.(obj|dae|fbx|glb|gltf|ply|stl)$/i.test(h.name));
    if (obj && !$('add-folder').value) $('add-folder').value = obj.name.replace(/\.[^.]+$/i, '');
    const imgs = addHandles.filter(h => /\.(jpe?g|png|webp|bmp|tiff?)$/i.test(h.name));
    const mtl = addHandles.some(h => /\.mtl$/i.test(h.name));
    $('add-error').textContent = !obj ? 'Include the model file (.obj, .dae, .fbx, .glb/.gltf, .ply or .stl).'
      : !imgs.length ? 'No texture image chosen (jpg/png): the model will be grey. Choose the files again with the texture selected too.'
      : imgs.some(h => /\.tiff?$/i.test(h.name)) ? 'The texture is a TIFF, which browsers cannot show: export it as JPG or PNG.'
      : !mtl ? 'No .mtl chosen: the texture will be matched by name (works when there is one image, or it has the model\'s name).' : '';
    renderAddPane();
  } catch (e) { if (e.name !== 'AbortError') alertError(e); }
};
$('add-copy').onclick = async () => {
  let trench = $('add-trench').value;
  if (trench === '__new') {
    const code = (window.prompt('Trench code (e.g. P):') || '').trim();
    if (!code) return;
    trench = `Trench${code.toUpperCase()}`;
  }
  const sub = [trench, $('add-folder').value.trim().replace(/[\\/:*?"<>|]/g, '_')].filter(Boolean).join('/');
  try {
    if (!(await ensurePermission(folder.root))) throw new Error('No permission to write into the project folder');
    const res = await copyIntoFolder(folder.root, sub, addHandles);
    snapshot();                                 // keep unsaved state through the rescan
    folder = await scanHandle(folder.root);
    await applyProject(true);
    markDirty();
    $('add-error').textContent = res.skipped.length ? `Already there (not overwritten): ${res.skipped.join(', ')}` : '';
    setMsg(`Copied ${res.copied.length} file(s) into ${sub}`);
    addHandles = []; addDirHandle = null; $('add-folder').value = ''; renderAddPane();
  } catch (e) { $('add-error').textContent = e.message; }
};
/** Link in place: the model stays in its own folder. Only the folder handle is remembered
 *  (IndexedDB) and the project file gets { key, subdir }: the virtual place in the trench /
 *  context tree where the model appears, named exactly as for a copy. */
$('add-link').onclick = async () => {
  let trench = $('add-trench').value;
  if (trench === '__new') {
    const code = (window.prompt('Trench code (e.g. P):') || '').trim();
    if (!code) return;
    trench = `Trench${code.toUpperCase()}`;
  }
  const sub = [trench, $('add-folder').value.trim().replace(/[\\/:*?"<>|]/g, '_')].filter(Boolean).join('/');
  try {
    if (!addDirHandle) throw new Error('Choose the model folder first (loose files cannot be linked)');
    if (folder.models.some(m => m.dir === sub) || (project.linkedModels || []).some(l => l.subdir === sub))
      throw new Error(`${sub} already holds models: give the linked folder another name`);
    snapshot();
    (project.linkedModels ||= []).push(await linkFolder(addDirHandle, sub));
    await applyProject(true, { reuseLinked: true });      // folders read before are reused, the new one is read
    markDirty();
    $('add-error').textContent = '';
    setMsg(`Linked ${addDirHandle.name} as ${sub} (not copied)`);
    addHandles = []; addDirHandle = null; $('add-folder').value = ''; renderAddPane();
  } catch (e) { $('add-error').textContent = e.message; }
};


// ---------------------------------------------------------------------------
// Bulk import (Add 3D files → Bulk import): a parent folder with many model folders
// (Metashape exports), linked to a trench in one go; then a to-do list per model:
// align → crop / divide into contexts → name the parts (all existing tools).
// ---------------------------------------------------------------------------
let biParent = null;              // FileSystemDirectoryHandle of the chosen parent folder
let biFound = [];                 // [{rel, name, models, textures, tiffs, mtl, files, exists, on}]
const biTrenchFolder = () => `Trench${($('bi-trench').value || '').trim().toUpperCase()}`;
const biSafe = (x) => String(x).replace(/[\\/:*?"<>|]/g, '_');
$('bi-pick').onclick = async () => {
  try {
    const dir = await window.showDirectoryPicker({ id: 'web3dgis-bulk' });
    $('bi-scan').textContent = 'Searching…'; $('bi-msg').textContent = '';
    const found = await scanModelFolders(dir, n => { $('bi-scan').textContent = `Searching… ${n} model folder(s)`; });
    biParent = dir; biFound = found;
    $('bi-trench').value = trenchCode(dir.name) || '';
    $('bi-scan').textContent = found.length ? '' : `No 3D model found in ${dir.name} (searched ${3} levels down).`;
    $('bi-opts').hidden = !found.length;
    biMarkExisting(); biRender();
  } catch (e) { if (e.name !== 'AbortError') { $('bi-scan').textContent = ''; $('bi-msg').textContent = e.message; } }
};
/** Folders whose place in the project is already taken (imported before) are marked, but can be
 *  ticked again to RE-IMPORT them (e.g. a model re-exported from Metashape, or one removed from the project). */
function biMarkExisting() {
  const tf = biTrenchFolder();
  const removed = new Set(project?.removedModels || []);
  for (const c of biFound) {
    const dir = c.rel ? `${tf}/${c.rel}` : tf;
    const ms = (folder?.models || []).filter(m => m.dir === dir);
    const was = c.exists;
    c.exists = ms.length > 0;
    c.removed = c.exists && ms.every(m => removed.has(m.path));
    if (c.on === undefined || c.exists !== was) c.on = !c.exists;
  }
}
/** The database key a bulk-imported folder's model would get from its name ('' = the name gives no
 *  context): same rule as the project's naming (Models -> Grouping & linking), trench = the one typed. */
function biLinkOf(c) {
  try {
    const tf = biTrenchFolder();
    const dir = c.rel ? `${tf}/${c.rel}` : tf;
    const stem = String(c.models[0] || '').replace(/\.[^.]+$/, '');
    const naming = manager.naming || DEFAULT_NAMING;
    const d = describeModel({ dir, stem }, manager.layout || 'flat', naming, folder?.name || '', naming.layout === 'auto');
    return d.key && d.key !== d.name ? d.key : '';
  } catch { return ''; }
}
/** '' or a short text naming the model(s) already in the project that belong to the same context (other than this folder's own). */
function biTakenBy(c, link) {
  const tf = biTrenchFolder();
  const dir = c.rel ? `${tf}/${c.rel}` : tf;
  const others = [...(manager.models?.values?.() || [])].filter(m => m.key === link && m.dir !== dir);
  return others.length ? `Already in the project for ${link}: ${others.slice(0, 3).map(m => m.name || m.path).join(', ')}${others.length > 3 ? ` and ${others.length - 3} more` : ''}` : '';
}
function biRender() {
  $('bi-list').innerHTML = biFound.map((c, i) => {
    const bits = [`${c.models.length} model${c.models.length > 1 ? 's' : ''}`, c.textures ? `${c.textures} texture${c.textures > 1 ? 's' : ''}` : 'no texture',
                  c.tiffs.length ? `${c.tiffs.length} ortho TIFF skipped` : ''].filter(Boolean).join(' · ');
    const link = $('bi-tronly').checked ? biLinkOf(c) : '';
    const taken = link ? biTakenBy(c, link) : '';
    return `<label class="bi-row" style="display:block"><input type="checkbox" data-i="${i}" ${c.on ? 'checked' : ''}>
      <b>${esc(c.rel || c.name)}</b> <span class="muted">${esc(bits)}${$('bi-tronly').checked ? (link ? ` · → ${T.context} ${esc(link)}` : ' · → trench only') : ''}${taken ? ` <b class="bad-text" title="${esc(taken)}">! ${T.context} ${esc(link)} already has a model in the project</b>` : ''}${c.removed ? ' · removed from the project: tick to bring it back from this folder' : c.exists ? ' · already in the project: tick to re-import (replaces it; alignment and cuts are reset)' : ''}${!c.textures && !c.exists ? ' ⚠ grey model' : ''}</span></label>`;
  }).join('');
  $('bi-list').querySelectorAll('input').forEach(cb => cb.onchange = () => { biFound[+cb.dataset.i].on = cb.checked; biCount(); });
  biCount();
}
function biCount() {
  const n = biFound.filter(c => c.on).length;
  $('bi-count').textContent = `${n} of ${biFound.length} selected`;
  $('bi-go').disabled = !n || !project || !($('bi-trench').value || '').trim();
}
$('bi-all').onclick = () => { biFound.forEach(c => { c.on = !c.exists; }); biRender(); };
$('bi-none').onclick = () => { biFound.forEach(c => { c.on = false; }); biRender(); };
$('bi-trench').oninput = () => { biMarkExisting(); biRender(); };
$('bi-tronly').onchange = () => biRender();
$('bi-go').onclick = async () => {
  const chosen = biFound.filter(c => c.on);
  if (!chosen.length) return;
  const tf = biTrenchFolder(), copy = document.querySelector('input[name=bi-mode]:checked').value === 'copy';
  $('bi-go').disabled = true; $('bi-msg').textContent = '';
  try {
    // models that are already in the project (or were removed from it) are RE-imported: they are
    // brought back, and their old alignment / cuts / to-do entry are dropped (the file has changed)
    const dirOf = (c) => (c.rel ? `${tf}/${c.rel}` : tf);
    const again = chosen.filter(c => c.exists);
    const copiedBefore = again.filter(c => (folder.models || []).some(m => m.dir === dirOf(c) && !m.external));
    if (!copy && copiedBefore.length)
      throw new Error(`${copiedBefore.map(c => c.name).join(', ')} is a copy inside the project folder: use "Copy into project" to replace it`);
    snapshot();
    if (again.length) {
      const dirs0 = new Set(again.map(dirOf));
      const paths0 = (folder.models || []).filter(m => dirs0.has(m.dir)).map(m => m.path);
      project.removedModels = (project.removedModels || []).filter(x => !paths0.includes(x));
      for (const x of paths0) {
        if (project.transforms?.[x]) persistAlignment(x, null, 're-import');
        delete project.transforms?.[x]; delete project.crops?.[x];
        project.bulkQueue = (project.bulkQueue || []).filter(q => q !== x);
      }
    }
    if (copy) {
      if (!(await ensurePermission(folder.root))) throw new Error('No permission to write into the project folder');
      let i = 0;
      for (const c of chosen) {
        setMsg(`Copying ${++i}/${chosen.length}: ${c.name}`);
        await copyIntoFolder(folder.root, [tf, ...c.rel.split('/').filter(Boolean).map(biSafe)].join('/'), c.files, { overwrite: !!c.exists });
      }
      folder = await scanHandle(folder.root);
    } else {
      const fresh = chosen.filter(c => !c.exists);
      if (fresh.length) (project.linkedModels ||= []).push(await linkParent(biParent, tf, fresh.map(c => c.rel)));
    }
    await applyProject(true, { reuseLinked: true });
    // the new models: linked to the trench only (they cover several contexts), and put on the to-do list
    const dirs = new Set(chosen.map(c => (c.rel ? `${tf}/${c.rel}` : tf)));
    const mk = (project.modelKeys ||= {}), q = (project.bulkQueue ||= []);
    let n = 0, nNamed = 0;
    for (const [path, r] of manager.models) {
      if (!dirs.has(r.dir)) continue;
      // a name that gives a context (Q88b89a -> Q/89) links to it through the naming rule;
      // only models whose name gives none are linked to the trench alone
      const named = r.ruleKey && r.ruleKey !== r.name;
      if ($('bi-tronly').checked && !named && mk[path] === undefined) mk[path] = '';
      if (named) nNamed++;
      if (!q.includes(path)) q.push(path);
      n++;
    }
    manager.setKeyOverrides(mk);
    markDirty(); renderTree(); rerunQueries();
    biFound.forEach(c => { c.on = false; }); biMarkExisting(); biRender();
    $('bi-msg').textContent = '';
    logChange(again.length ? 're-import' : 'bulk import', `${n} model${n === 1 ? '' : 's'} into ${tf} (${copy ? 'copied' : 'linked'})`);
    setMsg(`${again.length ? 'Re-imported' : 'Imported'} ${n} model${n === 1 ? '' : 's'} ${again.length ? 'in' : 'into'} ${tf} (${copy ? 'copied' : 'linked, not copied'})${$('bi-tronly').checked ? `; ${nNamed} linked to ${T.aContext} from the name, ${n - nNamed} to the trench only` : ''}`);
    renderBulkQueue();
    showTab('worklist');                                   // the to-do list has its own tab
  } catch (e) { $('bi-msg').textContent = e.message; }
  biCount();
};

// ---------------------------------------------------------------------------
// Project health (Project → Project health): what still needs fixing, in one place.
// Every check reads the project as it is now and changes nothing; each line carries the
// button that goes and fixes it. Checks that need loaded geometry (textures, polygons) say
// how much they could not look at yet, rather than reporting "all fine".
// ---------------------------------------------------------------------------
let healthRun = 0;
function healthChecks() {
  const out = [];
  const models = [...manager.models.values()].filter(r => !r.removed);
  const name = (r) => r.name || r.stem || r.path;
  // 1. linked folders that could not be reached
  out.push({ id: 'links', title: 'Linked folders not reachable', level: 'bad',
    why: 'Models linked in place whose folder moved, was renamed, is on a drive that is not connected, or needs the browser\'s permission again.',
    rows: linkIssues.map(l => ({ label: l.subdir, note: l._needsAccess ? 'needs access' : l._noHandle ? 'no access in this browser yet' : 'not found',
      btns: l._needsAccess ? [['Allow access', () => allowLinked(l.key)]] : [['Relink…', () => relinkFolder(l)], ['Remove', () => unlinkFolder(l)]] })) });
  // 2. models the project remembers (alignment, cuts, links, work list) but whose files are gone
  // files still in the folder but left out by Settings → Show only are not missing
  const known = new Set([...manager.models.keys(), ...(folder?.models || []).map(m => m.path)]), removed = new Set(project.removedModels || []);
  const remembered = new Set([...Object.keys(project.transforms || {}), ...Object.keys(project.crops || {}),
    ...Object.keys(project.modelKeys || {}), ...(project.bulkQueue || [])]);
  const lost = [...remembered].filter(p => !known.has(p) && !removed.has(p)).sort();
  out.push({ id: 'lost', title: 'Model files missing', level: 'bad',
    why: 'The project holds alignments, cuts or links for these models, but their files are not in the folder any more (moved or renamed). Relink points a folder at where the files are now.',
    rows: lost.map(p => ({ label: p, note: [project.transforms?.[p] && 'aligned', project.crops?.[p]?.length && 'cut', project.modelKeys?.[p] !== undefined && 'linked'].filter(Boolean).join(', '),
      btns: [['Relink…', () => relinkMissing(p)]] })) });
  // 3. models that failed to load
  const failed = models.filter(r => r.state === 'error');
  out.push({ id: 'failed', title: 'Models that failed to load', level: 'bad', why: 'The file could not be read or ran out of memory; the reason is in the model\'s row in Contents.',
    rows: failed.map(r => ({ label: name(r), note: String(r.error || '').slice(0, 80), btns: [['Show', () => biStep(r.path, 'show')]] })) });
  // 4. textures
  const loaded = models.filter(r => r.object3d), untex = loaded.filter(r => /No texture/.test(r.warning || ''));
  out.push({ id: 'tex', title: 'Models without a texture', level: 'warn',
    why: 'Drawn grey: the MTL or image was not found, or the OBJ has no texture coordinates.' + (models.length > loaded.length ? ` Only loaded models can be checked: ${models.length - loaded.length} are not loaded yet.` : ''),
    rows: untex.map(r => ({ label: name(r), note: String(r.textureNote || '').slice(0, 80), btns: [['Show', () => biStep(r.path, 'show')]] })) });
  // 5. local coordinates, not placed
  const local = loaded.filter(r => /Local coordinates/.test(r.warningBase || r.warning || '') && !project.transforms?.[r.path]);
  out.push({ id: 'local', title: 'Models in local coordinates, not placed', level: 'bad',
    why: 'Exported with a shift and no georeference file: they sit far from the site. Align them, or enter the shift under Georeference offset.',
    rows: local.map(r => ({ label: name(r), btns: [['Show', () => biStep(r.path, 'show')], ['Align', () => biStep(r.path, 'align')]] })) });
  // 6. work list: not aligned / not divided
  const q = (project.bulkQueue || []).filter(p => manager.models.has(p));
  const unal = q.filter(p => !project.transforms?.[p]), undiv = q.filter(p => !project.crops?.[p]?.length);
  out.push({ id: 'unaligned', title: 'Imported models not aligned yet', level: 'warn', why: 'Bulk-imported models (Work list) with no alignment.',
    rows: unal.map(p => ({ label: name(manager.models.get(p)), btns: [['Align', () => biStep(p, 'align')]] })) });
  out.push({ id: 'undivided', title: 'Imported models not divided yet', level: 'warn', why: `Bulk-imported models (Work list) that have not been cut into ${T.contexts}.`,
    rows: undiv.map(p => ({ label: name(manager.models.get(p)), btns: [['Crop / divide', () => biStep(p, 'crop')]] })) });
  // 7. not linked to any context
  const unl = models.filter(r => !(r.key && r.key !== r.name) && !r.linked && !eosInfo(r));
  out.push({ id: 'unlinked', title: `Models not linked to ${T.aContext}`, level: 'warn', why: `Their name gives no ${T.context} and none was set by hand.`,
    rows: unl.map(r => ({ label: name(r), note: modelTrenchOf(r.path) || '', btns: [['Show', () => biStep(r.path, 'show')], ['Reassign…', (ev) => reassignDialog(ev, r)]] })) });
  // 8. polygons with a vertex far from the others (only layers already drawn)
  const badPoly = [];
  let polyLayers = 0;
  for (const qq of project.queries) {
    const rt = queryRuntime.get(qq.id);
    if (!rt?.features || qq.mode !== 'points') continue;
    let any = false;
    for (const f of rt.features) {
      if (!/Polygon|LineString/.test(f.geometry?.type || '')) continue;
      any = true;
      if (geoSuspects(f.geometry).size) badPoly.push({ q: qq, f });
    }
    if (any) polyLayers++;
  }
  out.push({ id: 'vertices', title: 'Polygons with a vertex far from the others', level: 'bad',
    why: `Probably a mistyped coordinate (a missing decimal place). Checked in the ${polyLayers} polygon / line layer${polyLayers === 1 ? '' : 's'} on the map.`,
    rows: badPoly.map(({ q: qq, f }) => { const p = f.properties || {};
      const lbl = p.asu || p.identifier || p.context || p.name || f.id || '?';
      return { label: `${p.trench ? p.trench + ' ' : ''}${lbl}`, note: dbLayers.find(l => l.name === qq.layer)?.label || qq.layer,
        btns: [['Edit geometry', () => { showTab('edit'); setTool('geomedit'); geoSelect(qq, f); renderGeoPane(); }]] }; }) });
  // 9. unsaved
  out.push({ id: 'unsaved', title: 'Unsaved changes', level: 'warn', why: 'Changes made since the project was last saved (Ctrl+S).',
    rows: dirty ? [{ label: 'The project file is not up to date', btns: [['Save now', () => save()]] }] : [] });
  return out;
}
/** Contexts of the database with no model, per trench that has models (asks the database). */
async function healthContextsWithoutModel() {
  if (!dbLayers.length) return null;
  const byTrench = new Map();
  for (const r of manager.models.values()) {
    if (r.removed) continue;
    const m = String(r.key || '').match(/^([^/]+)\/(\d+)/);
    const t = (modelTrenchOf(r.path) || (m && m[1]) || '').toUpperCase();
    if (!t) continue;
    if (!byTrench.has(t)) byTrench.set(t, new Set());
    if (m) byTrench.get(t).add(m[2]);
  }
  const rows = [];
  for (const [t, have] of [...byTrench].sort()) {
    const list = await contextsOf(t);
    for (const c of list) if (!have.has(String(c.identifier)))
      rows.push({ label: `${t}/${c.identifier}`, note: String(c.title || '').slice(0, 60), btns: [['Record', () => openContextPanel(project.joinLayer || 'contexts', 'model_key', `${t}/${c.identifier}`)]] });
  }
  return rows;
}
async function renderHealth() {
  if (!project) return;
  const run = ++healthRun;
  const checks = healthChecks();
  const ctx = { id: 'nomodel', title: `${T.Contexts} without a model`, level: 'warn',
    why: `${T.Contexts} in the database, in trenches that have models, with no model of their own (they may simply not have been recorded in 3D).`, rows: null };
  checks.splice(7, 0, ctx);
  const draw = () => {
    if (run !== healthRun) return;
    const n = (c) => c.rows?.length || 0;
    const issues = checks.filter(c => n(c));
    $('hl-summary').innerHTML = `<div class="hl-sum">${issues.length
      ? issues.map(c => `<span class="hl-${c.level}">${esc(c.title)}: ${n(c)}</span>`).join('')
      : '<span class="hl-ok">Nothing to fix</span>'}${ctx.rows === null ? '<span class="muted">asking the database…</span>' : ''}</div>`;
    const LIMIT = 100;
    $('hl-list').innerHTML = checks.map((c, ci) => `<details class="hl-check" data-c="${ci}" ${n(c) && c.level === 'bad' ? 'open' : ''}>
      <summary><span>${n(c) ? (c.level === 'bad' ? '✕' : '!') : '✓'} ${esc(c.title)}</span><span class="${n(c) ? 'hl-' + c.level : 'hl-ok'}" style="border-radius:10px;padding:0 7px">${c.rows === null ? '…' : n(c)}</span></summary>
      <div class="hl-why">${esc(c.why)}</div>
      ${(c.rows || []).slice(0, LIMIT).map((r, ri) => `<div class="hl-row"><span class="hl-name" title="${esc(r.label)}${r.note ? ' · ' + esc(r.note) : ''}">${esc(r.label)}${r.note ? ` <span class="muted">${esc(r.note)}</span>` : ''}</span>
        <span class="row">${(r.btns || []).map((b, bi) => `<button class="small-btn" data-r="${ri}" data-b="${bi}">${esc(b[0])}</button>`).join('')}</span></div>`).join('')}
      ${n(c) > LIMIT ? `<div class="muted">…and ${n(c) - LIMIT} more.</div>` : ''}</details>`).join('');
    $('hl-list').querySelectorAll('.hl-check').forEach(el => {
      const c = checks[+el.dataset.c];
      el.querySelectorAll('button[data-r]').forEach(b => b.onclick = (ev) => c.rows[+b.dataset.r].btns[+b.dataset.b][1](ev));
    });
    $('hl-when').textContent = `checked ${new Date().toLocaleTimeString()}`;
    const total = checks.filter(c => c.level === 'bad').reduce((a, c) => a + n(c), 0);
    $('btn-health').textContent = total ? `Project health (${total})` : 'Project health';
  };
  draw();
  try { ctx.rows = (await healthContextsWithoutModel()) ?? []; if (!dbLayers.length) ctx.why += ' (No database connection: not checked.)'; }
  catch (e) { ctx.rows = []; ctx.why += ` (Could not ask the database: ${e.message})`; }
  draw();
}

// ---------------------------------------------------------------------------
// Duplicate models (Project → Duplicate models): contexts that more than one model is linked to
// (e.g. folders 13 and L13). Reads the project as it is; each button does one thing the person chose:
// zoom / show alone, keep one (the others are left out of the project, files untouched), remove,
// reassign to another context, or "keep both" (remembered in project.dupKept).
// ---------------------------------------------------------------------------
function dupGroups(showKept = false) {
  const kept = new Set(project.dupKept || []);
  const by = new Map();
  for (const r of manager.models.values()) {
    if (r.removed || eosInfo(r) || !r.key || (r.key === r.name && !r.linked)) continue;
    const k = r.key.toUpperCase();
    (by.get(k) || by.set(k, []).get(k)).push(r);
  }
  const out = []; let nKept = 0;
  for (const [key, recs] of by) {
    if (recs.length < 2) continue;
    recs.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    const sig = recs.map(r => r.path).join('\n');
    if (kept.has(sig)) { nKept++; if (!showKept) continue; }
    out.push({ key: recs[0].key, recs, sig, kept: kept.has(sig) });
  }
  out.sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
  return { groups: out, nKept };
}
/** Two models that look like the same file: same triangle count, same size and place (only once both are loaded). */
function dupLooksSame(a, b) {
  if (!a.bbox || !b.bbox || !a.triangles || a.triangles !== b.triangles) return false;
  const c = (r) => r.bbox.getCenter(new THREE.Vector3()), s = (r) => r.bbox.getSize(new THREE.Vector3());
  return c(a).distanceTo(c(b)) < 0.05 && s(a).distanceTo(s(b)) < 0.05;
}
function renderDup() {
  if (!project) return;
  const { groups, nKept } = dupGroups($('dp-showkept').checked);
  const live = groups.filter(g => !g.kept);
  $('dp-summary').innerHTML = `<div class="hl-sum">${live.length ? `<span class="hl-warn">${T.Contexts} with several models: ${live.length}</span>` : `<span class="hl-ok">No ${T.context} has more than one model</span>`}${nKept ? `<span class="muted">${nKept} marked "keep both"</span>` : ''}</div>`;
  $('dp-list').innerHTML = groups.map((g, gi) => {
    const same = g.recs.some((a, i) => g.recs.some((b, j) => j > i && dupLooksSame(a, b)));
    return `<div class="dp-group" data-g="${gi}"><div class="dp-head"><b>${T.Context} ${esc(g.key)}</b> <span class="muted">${g.recs.length} models${g.kept ? ' · marked keep both' : ''}</span>${same ? ' <span class="hl-bad" style="border-radius:10px;padding:0 7px" title="Same number of triangles, same size and same place: probably the same file twice">looks like an exact copy</span>' : ''}</div>
      ${g.recs.map((r, ri) => {
        const sz = r.bbox ? r.bbox.getSize(new THREE.Vector3()) : null;
        const info = r.object3d ? `${(r.triangles || 0).toLocaleString()} triangles${sz ? ` · ${sz.x.toFixed(1)} × ${sz.y.toFixed(1)} × ${sz.z.toFixed(1)} m` : ''}` : (r.state === 'error' ? 'could not be loaded' : 'not loaded yet (Zoom loads it)');
        return `<div class="dp-row"><div class="dp-name" title="${esc(r.path)}"><b>${esc(r.stem || r.name)}</b><div class="muted">${esc(r.dir || r.path)} · ${esc(info)}</div></div>
          <span class="row"><button class="small-btn" data-g="${gi}" data-r="${ri}" data-a="zoom">Zoom</button><button class="small-btn" data-g="${gi}" data-r="${ri}" data-a="only">Only this</button><button class="small-btn" data-g="${gi}" data-r="${ri}" data-a="keep" title="Keep this model; leave the others of this ${T.context} out of the project">Keep this one</button><button class="small-btn" data-g="${gi}" data-r="${ri}" data-a="remove">Remove</button><button class="small-btn" data-g="${gi}" data-r="${ri}" data-a="move">Reassign…</button></span></div>`;
      }).join('')}
      <div class="row"><button class="small-btn" data-g="${gi}" data-a="all">Show all of them</button>${g.kept ? `<button class="small-btn" data-g="${gi}" data-a="unkeep">Review again</button>` : `<button class="small-btn" data-g="${gi}" data-a="both" title="They really are two models of this ${T.context}: stop listing them">Keep both</button>`}</div></div>`;
  }).join('');
  $('dp-list').querySelectorAll('button[data-a]').forEach(b => b.onclick = async (ev) => {
    const g = groups[+b.dataset.g], r = g.recs[+b.dataset.r], a = b.dataset.a;
    if (a === 'zoom') biStep(r.path, 'show');
    else if (a === 'only') {
      for (const o of g.recs) if (o !== r) manager.setModelVisible(o.path, false);
      biStep(r.path, 'show'); updateTree();
    } else if (a === 'all') {
      for (const o of g.recs) { const gr = manager.groups.get(o.group); if (gr && !gr.visible) manager.setGroupVisible(o.group, true); manager.setModelVisible(o.path, true); }
      updateTree(); zoomToBox(manager.boxOf(g.recs.map(o => o.path))); setTimeout(renderDup, 2000);
    } else if (a === 'keep') { await removeModels(g.recs.filter(o => o !== r).map(o => o.path)); renderDup(); }
    else if (a === 'remove') { await removeModels([r.path]); renderDup(); }
    else if (a === 'move') reassignDialog(ev, r);
    else if (a === 'both' || a === 'unkeep') {
      const set = new Set(project.dupKept || []);
      a === 'both' ? set.add(g.sig) : set.delete(g.sig);
      project.dupKept = [...set]; logChange('duplicate models', `${a === 'both' ? 'kept both' : 'review again'}: ${g.recs.map(o => o.path).join(', ')}`);
      markDirty(); renderDup();
    }
  });
}
$('btn-dupes').onclick = () => openPane('dupes');
$('dp-refresh').onclick = () => renderDup();
$('dp-showkept').onchange = () => renderDup();
$('btn-health').onclick = () => openPane('health');
$('hl-refresh').onclick = () => renderHealth();
async function allowLinked(key) {
  try {
    const h = await recallLinkedHandle(key);
    if (h && (await ensurePermission(h, 'read'))) { snapshot(); await applyProject(true); renderHealth(); }
  } catch (e) { alertError(e); }
}

