// ---------------------------------------------------------------------------
// Opening projects
// ---------------------------------------------------------------------------
$('btn-open').onclick = async () => {
  // Browsers only open a file/folder chooser directly inside the click; an `await`
  // before it can make Firefox silently ignore the request. So confirm synchronously.
  if (dirty && !window.confirm('Discard unsaved changes to the current project?')) return;
  if (!hasFSA()) {
    // Firefox/Safari: read-only folder chooser; Save downloads the project file instead.
    setMsg('This browser cannot save into folders: use Chrome or Edge for full features.');
    $('input-folder').click();
    return;
  }
  try {
    const handle = await window.showDirectoryPicker({ id: 'web3dgis', mode: 'readwrite' });
    await rememberHandle(handle); lastHandle = handle;
    await openHandle(handle);
  } catch (e) { if (e.name !== 'AbortError') alertError(e); }
};
$('input-folder').onchange = async (ev) => {
  if (!ev.target.files.length) return;
  await openFolder(scanFileList(ev.target.files));
  ev.target.value = '';
};
// "Reopen last": the remembered folder is read when the page loads (so the click can ask for permission at once, as browsers
// require), and nothing about it is silent: no folder, no permission, or a folder that has gone each say so and fall back to the
// folder chooser, starting where the last project was.
// the start screen shows the project's own name (not only the folder's) on "Reopen": remembered per folder in this browser
const NAME_KEY = 'naucrate.projectName';
function rememberProjectName(folderName, name) { try { localStorage.setItem(NAME_KEY, JSON.stringify({ folder: folderName, name })); } catch {} }
function reopenLabel(h) { let n = h.name; try { const r = JSON.parse(localStorage.getItem(NAME_KEY) || 'null'); if (r && r.folder === h.name && r.name) n = r.name; } catch {} return `Reopen “${n}”`; }
let lastHandle = null;
$('btn-reopen').onclick = async () => {
  if (dirty && !window.confirm('Discard unsaved changes to the current project?')) return;
  const handle = lastHandle || await recallHandle();
  if (!handle) { setMsg('No earlier project is remembered in this browser: choose the project folder.'); $('btn-open').click(); return; }
  try {
    if (!(await ensurePermission(handle))) throw Object.assign(new Error('Access to the folder was not given.'), { name: 'NoAccess' });
    await openHandle(handle);
    await rememberHandle(handle);
  } catch (e) {
    if (e.name === 'AbortError') return;
    setMsg(`Could not reopen “${handle.name}” (${e.message || e.name}). Choose the project folder instead.`);
    try {
      const h2 = await window.showDirectoryPicker({ id: 'web3dgis', mode: 'readwrite', startIn: handle });
      lastHandle = h2; await rememberHandle(h2); await openHandle(h2);
    } catch (e2) { if (e2.name !== 'AbortError') alertError(e2); }
  }
};
(async () => {
  const h = hasFSA() && await recallHandle();
  if (h) { lastHandle = h; $('btn-reopen').hidden = false; $('btn-reopen').textContent = reopenLabel(h);
           $('st-reopen').hidden = false; $('st-reopen').textContent = reopenLabel(h); }
})();

// Start screen (no project open yet) and New project
$('st-open').onclick = () => $('btn-open').click();
$('st-reopen').onclick = () => $('btn-reopen').click();
$('st-new').onclick = () => $('btn-new').click();
$('st-nofolder').onclick = () => startWithoutFolder();
if (api.hosted) { $('st-nofolder').hidden = false; $('st-new').classList.remove('primary'); }
if (api.projects) { $('st-ikaros').hidden = false; $('st-nofolder').classList.remove('primary'); }
/** A project with no folder (NaucrateGIS#4, ikaros-mima#150): the database layers of [project_defaults], no models. The
 *  hosted copy opens one straight after sign-in, named after the installation ("Keros"), and its start screen offers it
 *  after Close. Its camera and shown layers are remembered in this browser, as any project's personal view is. Save
 *  moves it into a folder (Chrome / Edge), which is how models are added; elsewhere Save downloads the project file. */
async function startWithoutFolder() {
  if (!(await confirmDiscard())) return;
  try { await openFolder(noFolder(profile.name || T.Database)); } catch (e) { alertError(e); }
}
let npHandle = null;
let dbSrid = 0, dbNoLayersTold = false;      // the grid most tables of the connected database are in (0 = unknown)
$('btn-new').onclick = () => {
  if (dirty && !window.confirm('Discard unsaved changes to the current project?')) return;
  if (!hasFSA()) { setMsg('New projects need Chrome or Edge (they save into a folder).'); return; }
  npHandle = null;
  fillCrsSelect($('np-crs'), profile.default_crs || dbSrid, true); npCrsOther();
  $('np-name').value = ''; $('np-msg').textContent = ''; $('np-go').disabled = true;
  $('np-lat').value = ''; $('np-lon').value = ''; $('np-ll-note').textContent = ''; $('np-ll-box').open = false;
  if (!project) useProjectWords();                                 // a new project starts from the installation's words
  fillWordsForm('np-words'); $('np-words-box').open = false;       // the box starts folded
  npTested = false; $('np-testmsg').textContent = ''; $('np-testmsg').className = 'np-testmsg'; $('np-pass').value = '';
  $('np-folder-name').textContent = 'The project file is saved in this folder. It can be empty, or already hold your models.';
  // A database that is already set up (and answering) is the usual choice; with none yet, "no database" is, and choosing
  // "A project database" shows the server, port, database name, user and password to fill in.
  const radio = (v) => { document.querySelector(`input[name=np-db][value=${v}]`).checked = true; npShowConn(); };
  radio('none');
  Promise.all([api.loginInfo().catch(() => null), api.health().catch(() => null)]).then(([i, h]) => {
    $('np-db-name').textContent = i?.configured ? `(${i.dbname} on ${i.host})` : '';
    $('np-host').value = i?.configured ? i.host : ''; $('np-port').value = i?.port || 5432; $('np-dbn').value = i?.dbname || '';
    $('np-ssl').value = i?.sslmode || ''; $('np-user').value = i?.user || '';
    if (h?.connected) { npTested = true; npSay(`Connected: ${h.db} · PostGIS ${h.postgis || '–'}`, true); }
    // no grid set for this installation: start from the grid the database's own tables are in
    if (h?.srid && !profile.default_crs && $('np-crs').value === 'other' && !$('np-crs-other').value) { dbSrid = h.srid; fillCrsSelect($('np-crs'), h.srid, true); npCrsOther(); }
    if (i?.configured) radio('server');
  });
  $('new-dlg').showModal(); $('np-name').focus();
};
let npTested = false;
/** New project, Coordinate system: "Other EPSG code…" shows a box for the number (any UTM zone, or the grid of the database). */
function npCrsOther() {
  const v = $('np-crs').value, o = v === 'other';
  $('np-crs-other-row').hidden = !o; if (!o) $('np-crs-other').value = '';
  $('np-crs-note').textContent = v === 'none' ? 'A site grid in metres that is not tied to the Earth: for a site surveyed from its own peg, or models that were never georeferenced. Measuring, sections and volumes work as always. Web maps, terrain from the web and data in longitude and latitude need a coordinate system: one can be given later, under Settings.' : '';
  if (o) crsSuggest($('np-crs-other'), $('np-crs-note'));
}
$('np-crs-other').oninput = () => crsSuggest($('np-crs-other'), $('np-crs-note'));
/** "Only have a latitude and longitude?": the UTM zone of a place, chosen in the list above. */
$('np-ll-use').onclick = () => {
  const num = (id) => parseFloat(String($(id).value).trim().replace(',', '.'));
  const lat = num('np-lat'), lon = num('np-lon'), code = utmCodeFor(lon, lat);
  if (!code) { $('np-ll-note').textContent = 'Type the latitude (−90 to 90) and the longitude (−180 to 180) in decimal degrees, for example 36.89 and 25.65. West and south are negative.'; return; }
  fillCrsSelect($('np-crs'), code, true); npCrsOther();
  $('np-ll-note').textContent = `Chosen: ${crsFromEpsg(code).name} (EPSG:${code}).${Math.abs(lat) > 84 ? ' So near a pole UTM is a poor fit: ask for a polar grid.' : ''}`;
};
$('np-crs').onchange = () => { npCrsOther(); if (!$('np-crs-other-row').hidden) $('np-crs-other').focus(); };
const npSay = (t, ok) => { const m = $('np-testmsg'); m.textContent = t; m.className = 'np-testmsg ' + (ok ? 'ok' : 'bad'); };
function npShowConn() { $('np-dbconn').hidden = document.querySelector('input[name=np-db]:checked').value !== 'server'; }
document.querySelectorAll('input[name=np-db]').forEach(r => { r.onchange = () => { npShowConn(); if (!$('np-dbconn').hidden) $('np-host').focus(); }; });
/** Try the typed database settings (server, port, name, user, password) and say whether they work. */
async function npTest() {
  const go = $('np-test'); go.disabled = true; npSay('Connecting…', false);
  try {
    await api.connect().catch(() => {});
    const r = await api.login({ user: $('np-user').value, password: $('np-pass').value, remember: $('np-remember').checked,
      host: $('np-host').value, port: $('np-port').value, dbname: $('np-dbn').value, sslmode: $('np-ssl').value });
    if (!r.ok) {
      npTested = false;
      npSay(/password|authentication/i.test(r.reason || '') ? 'Wrong user name or password.' : `Could not connect: ${r.reason}. Check the server address, port and database name, and that you are on the right network (VPN).`, false);
      return false;
    }
    npTested = true; npSay(`Connected: ${r.db} · PostGIS ${r.postgis || '–'}`, true); $('np-pass').value = '';
    // the grid this database's tables are in becomes the project's grid, unless one was already chosen
    if (r.srid && !profile.default_crs && $('np-crs').value === 'other' && !$('np-crs-other').value) { dbSrid = r.srid; fillCrsSelect($('np-crs'), r.srid, true); npCrsOther(); }
    return true;
  } catch (err) { npTested = false; npSay(err.message, false); return false; }
  finally { go.disabled = false; }
}
$('np-test').onclick = npTest;
$('np-cancel').onclick = () => $('new-dlg').close();
$('np-folder').onclick = async () => {
  try {
    npHandle = await window.showDirectoryPicker({ id: 'web3dgis', mode: 'readwrite' });
    let has = false;
    try { await npHandle.getFileHandle('project.3dgis.json'); has = true; } catch { /* none: good */ }
    $('np-folder-name').innerHTML = `<b>${esc(npHandle.name)}</b>` + (has ? ' <span class="bad-text">already has a project file: Create will ask before replacing it (or use Open folder to open it).</span>' : '');
    if (!$('np-name').value) $('np-name').value = npHandle.name;
    $('np-go').disabled = false;
  } catch (e) { if (e.name !== 'AbortError') $('np-msg').textContent = e.message; }
};
$('new-form').onsubmit = async (e) => {
  e.preventDefault();
  if (!npHandle) { $('np-msg').textContent = 'Choose a folder first.'; return; }
  const name = $('np-name').value.trim() || npHandle.name;
  const db = document.querySelector('input[name=np-db]:checked').value;
  // With a project database: the settings have to work before the project is made (an untested box is tested now).
  if (db === 'server' && !npTested && !(await npTest())) { $('np-msg').textContent = 'The database settings do not work yet: correct them, or choose "No database" (it can be connected later).'; return; }
  const crsNew = await readCrsChoice($('np-crs'), $('np-crs-other'));
  if (crsNew.error) { $('np-msg').textContent = crsNew.error; if (!$('np-crs-other-row').hidden) $('np-crs-other').focus(); return; }
  $('np-msg').textContent = '';
  // your own words first: a word that cannot be used is said here, before anything is written into the folder
  let npWords; try { npWords = readWordsForm('np-words'); } catch (e) { $('np-words-box').open = true; $('np-msg').textContent = e.message; return; }
  try {
    let exists = false;
    try { await npHandle.getFileHandle('project.3dgis.json'); exists = true; } catch { /* none */ }
    if (exists && !window.confirm(`${npHandle.name} already holds a project file. Replace it with a new, blank project?\n\n(Cancel, then Open folder, to open the existing project instead.)`)) return;
    if (!(await ensurePermission(npHandle))) { $('np-msg').textContent = 'The browser did not allow writing in that folder.'; return; }
    $('new-dlg').close();
    await rememberHandle(npHandle); lastHandle = null;
    setMsg('Scanning folder…');
    folder = await scanHandle(npHandle, n => setMsg(`Scanning… ${n} files`));
    project = newProject(name);
    project.words = npWords;                     // the words typed in this box; put in use when the project is applied
    project.isNew = true;
    project.database = db;                       // 'server' | 'none'
    project.crs = crsNew.code; if (crsNew.noCrs) project.noCrs = true;
    await applyProject(false);
    logChange('project created', `${name} (${db === 'none' ? 'no database' : 'with the database'}, ${crsText()})`);
    const ok = await save();
    document.title = `${project.name} — Naucrate GIS`;
    toast(ok ? `Project “${name}” created in ${npHandle.name}` : `Project “${name}” created (not saved yet)`);
    if (db === 'server') { loginSkipped = false; initDatabase(); } else updateDbPanel();
  } catch (err) { alertError(err); }
};
/** Database panel for a project that does not use the database. */
function updateDbPanel() {
  if (project?.database !== 'none') { $('db-use').hidden = true; return; }
  const pill = $('db-status'); pill.textContent = 'not used'; pill.className = 'pill'; pill.title = 'This project works without the database';
  $('db-use').hidden = false;
}

async function openHandle(handle) {
  busyOn('Scanning folder…');
  try {
    setMsg('Scanning folder…');
    const f = await scanHandle(handle, n => setMsg(`Scanning… ${n} files`));
    await openFolder(f);
  } finally { busyOff(); }
}

async function confirmDiscard() {
  return !dirty || window.confirm('Discard unsaved changes to the current project?');
}

async function openFolder(f) {
  busyOn('Reading the project…');
  try { await openFolderInner(f); } finally { busyOff(); }
}
async function openFolderInner(f) {
  savePersonalView();                                      // the project being left
  folder = f;
  await projectLock.acquire(f);
  let saved = null;
  try { saved = await f.readProject(); } catch (e) { alertError(new Error(`Project file unreadable: ${e.message}`)); }
  project = saved ? validate(saved) : newProject(f.name);
  if (f.kind !== 'none') rememberProjectName(f.name, project.name);
  // your own camera / shown groups / hidden models, not the last editor's; a project with no folder starts where you left it
  if (saved || f.kind === 'none') applyPersonalView(project);
  // a folder opened without a project file: start in this installation's grid, else the grid of the connected database
  if (!saved) {
    const crs0 = profile.default_crs || dbSrid;
    if (crs0) project.crs = crs0;
    else setTimeout(() => toast(`No project file here yet: the coordinate system starts as EPSG:${project?.crs}. Change it in Settings if your data are in another grid.`, 'warn'), 1500);
  }
  project.isNew = !saved;               // runtime flag (not meaningful in the saved file)
  await applyProject(!!saved);
  if (project.database === 'none') updateDbPanel();
  else if (['not used', 'disconnected'].includes($('db-status').textContent)) initDatabase();
  dirty = false;
  lastSavedAt = saved ? (project.savedAt || null) : null; showSavedStamp();
  document.title = `${project.name} — Naucrate GIS`;
  setMsg(f.remote ? `Opened “${project.name}” from ${T.database}` : saved ? 'Project restored' : f.kind === 'none' ? `${project.name}: ${T.database}'s layers, no folder` : 'Folder indexed');
}

/** Linked model folders (Add 3D files → Link in place) that could not be read on opening:
 *  either the browser wants the read permission confirmed again (one click), or the folder
 *  moved / was renamed / is on a drive that is not connected (re-link it from Add 3D files). */
function linkIssuesHTML() {
  if (!linkIssues.length) return '';
  return '<div class="error small link-issues">' + linkIssues.map(l =>
    l._needsAccess ? `Linked models in <b>${esc(l.subdir)}</b> need access again: <button class="small-btn" data-link-allow="${esc(l.key)}">Allow access</button>`
                   : l._noHandle ? `Linked models in <b>${esc(l.subdir)}</b>: this browser has no access to the folder yet (access is remembered per browser, so a new browser or a cleared browser profile starts empty): <button class="small-btn" data-link-relink="${esc(l.key)}">Choose folder…</button> <button class="small-btn" data-link-remove="${esc(l.key)}">Remove from project</button>`
                   : `Linked models in <b>${esc(l.subdir)}</b> were not found (folder moved, renamed or drive not connected): <button class="small-btn" data-link-relink="${esc(l.key)}">Relink…</button> <button class="small-btn" data-link-remove="${esc(l.key)}">Remove from project</button>`).join('<br>')
    + (linkIssues.some(l => !l._needsAccess) ? '<br><button class="small-btn primary" data-link-wizard title="Choose one folder (for example the NAS disk) and let the program find every missing linked folder below it">Find all the missing folders in one go…</button>' : '') + '</div>';
}
function wireLinkIssues() {
  $('project-info').querySelectorAll('[data-link-wizard]').forEach(b => b.onclick = () => openRelinkWizard('missing'));
  $('project-info').querySelectorAll('[data-link-relink]').forEach(b => b.onclick = () => {
    const l = (project.linkedModels || []).find(x => x.key === b.dataset.linkRelink); if (l) relinkFolder(l);
  });
  $('project-info').querySelectorAll('[data-link-remove]').forEach(b => b.onclick = () => {
    const l = (project.linkedModels || []).find(x => x.key === b.dataset.linkRemove); if (l) unlinkFolder(l);
  });
  $('project-info').querySelectorAll('[data-link-allow]').forEach(b => b.onclick = async () => {
    try {
      const h = await recallLinkedHandle(b.dataset.linkAllow);
      if (h && (await ensurePermission(h, 'read'))) { snapshot(); await applyProject(true); }
    } catch (e) { alertError(e); }
  });
}

/** Build the scene from `folder` + `project`. Also used to rebuild after the folder
 *  layout setting changes, so it must not discard unsaved project state. */
/** One rebuild at a time: applyProject awaits files and the database, so two calls close
 *  together (two quick ticks in Settings → Show only, a remove while a relink finishes) would
 *  otherwise interleave and index models twice. Calls queue up and run in order. */
let applyChain = Promise.resolve();
function applyProject(fromSaved, opts = {}) {
  const run = applyChain.then(() => applyProjectNow(fromSaved, opts));
  applyChain = run.catch(() => {});
  return run;
}
async function applyProjectNow(fromSaved, opts = {}) {
  const f = folder;
  if (!f || !project) return;
  undoSt.proj = null;                                   // a fresh baseline is taken once this project is built
  // the project's own words before anything is drawn; layer labels written with a word are asked for again
  if (useProjectWords() && dbLayers.length) { dbLayers = await api.layers().catch(() => dbLayers); dbDefaults = await api.defaults().catch(() => dbDefaults); }
  clearOverlay();
  for (const rt of queryRuntime.values()) disposeRuntime(rt);   // previous project's points/lines
  queryRuntime.clear();
  for (const id of bulkRuntime.keys()) disposeBulk(id);
  bulkRuntime.clear();
  for (const id of [...solidRT.keys()]) disposeSolid(id);
  solidRT.clear(); volResults = []; volPolyCache = null; volCutCache = null; volRelCache.clear(); ctxRecs.clear(); ctxPending.clear(); ctxUuidMap = null;
  cropTarget = null;
  firstFrameDone = false;
  autoFramedOnce = false;

  lightRelease();                                  // the previous project's own four values first, so they cannot leak into this one
  Object.assign(settings, project.settings);
  // a project saved before 0.9.52 has no choice recorded: 2000 MB (or nothing) was the built-in value, any other number was chosen by hand
  if (!project.settings || !('visibleAuto' in project.settings)) settings.visibleAuto = !(project.settings?.visibleMB && project.settings.visibleMB !== 2000);
  applyAutoMemory();
  if (lightPref()) lightApply();
  settings.noTint = !tintPref(); settings.lodMode = lodPref();
  await needCrs(projCrs());             // a grid that is not built in: its table is read before anything is placed in it
  if ([...(project.queries || []), ...(project.rasters || [])].some((x) => x?.xform?.kind === 'crs')) await crsBook();   // a layer re-placed from another grid
  settings.crs = projCrs();             // models with a .prj are projected into this while loading (0: no coordinate system)
  syncSettingsUI();
  manager.origin = project.origin;
  manager.overrides = { ...(project.modelKeys || {}) };
  buildAllSolids();
  // "Link in place" models (Add 3D files → Link in place): folders outside the project that
  // are never copied in. Each needs its remembered handle re-resolved (and, the first time in
  // a browser session, its read permission re-granted) before its files can join the index.
  setMsg('Checking the linked model folders…');
  await f.mergeLinked(project.linkedModels, recallLinkedHandle, (t) => setMsg(t), { reuse: !!opts.reuseLinked });
  linkIssues = (project.linkedModels || []).filter(l => l._missing || l._needsAccess);
  // models removed from this project (right-click → Remove from project) are left out of the
  // index altogether: not loaded, not listed, not in the matrix. Their files stay on disk.
  const removed = new Set(project.removedModels || []);
  // Settings → Show only: models of trenches outside this computer's scope are left out too
  const outOfScope = (m) => scopeActive() && !inScope(trenchOfIndexed(m));
  scopeIndexedWith = dbTrenchInfo.size;
  const fIndex = removed.size || scopeActive() ? Object.assign(Object.create(f), { models: f.models.filter(m => !removed.has(m.path) && !outOfScope(m)) }) : f;
  scopeHiddenModels = f.models.length - fIndex.models.length - [...removed].filter(p => f.models.some(m => m.path === p)).length;
  setMsg('Indexing the models…');
  manager.index(fIndex, project.naming);
  await restoreAlignments(fIndex.models);          // alignments kept in alignments.3dgis, if the project file lost them

  // Restore group and model state. New projects with many models start with
  // everything switched off, so opening a 1,700-model archive costs nothing.
  const autoShow = !fromSaved && f.models.length <= 60;
  for (const g of manager.groups.values()) {
    const s = project.groups[g.dir];
    g.opacity = s?.opacity ?? 1;
    g.offset = s?.offset ?? null;
    g.upAxis = s?.upAxis || 'auto';
    g.assumeCrs = s?.assumeCrs || null;
    g.prjText = s?.prjText || ''; g.prjName = s?.prjName || '';
    g.swapXY = !!s?.swapXY;
    g.visible = s ? !!s.visible : autoShow;
  }
  const hidden = new Set(project.hiddenModels);
  for (const r of manager.models.values()) { r.fix = project.modelFixes?.[r.path] || null; r.hiddenByUser = hidden.has(r.path); r.opacity = project.modelOpacity?.[r.path] ?? 1; }
  // reconstructions live in their own layer (Contents) and start switched off; once per project, then the choices are kept
  if (project.architecture && !project.architecture.reconOff) {
    for (const pth of reconModelPaths()) { const r = manager.models.get(pth); if (r) r.hiddenByUser = true; }
    project.architecture.reconOff = true;
  }
  manager.setReconPaths(new Set(reconModelPaths()));
  for (const g of manager.groups.values()) manager.setGroupVisible(g.dir, g.visible);

  if (project.camera && project.origin) applyCamera(project.camera);
  restoreOverlays();
  resetMicro(); resetArchitecture(); rebuildSlabs(); startPictures(); drawSiteBuilds();
  if (project.architecture?.fade < 1) for (const pth of Object.keys(project.architecture.items || {})) manager.setModelOpacity(pth, project.architecture.fade);
  $('btn-save').disabled = false; $('btn-close').disabled = false; $('btn-ik-save').disabled = false;
  $('model-filter').disabled = false;
  $('hint').hidden = f.models.length > 0;
  $('start').hidden = true;
  if (!f.models.length) $('hint').textContent = f.remote
    ? `Kept in ${T.database}, with no folder: ${T.database}'s layers, no 3D models. To add models, save it into a folder (Save to ${T.database}… → Into a folder instead), or open a project folder.`
    : f.kind === 'none'
    ? `No folder: ${T.database}'s layers only. To add 3D models, save the project into a folder (Save), or open a project folder.`
    : 'No 3D models (.obj, .dae, .fbx, .glb, .ply, .stl) found in this folder.';
  $('project-info').innerHTML =
    `<b id="pi-name">${esc(project.name)}</b> · ${f.models.length} model${f.models.length === 1 ? '' : 's'} in ${manager.groups.size} group${manager.groups.size === 1 ? '' : 's'}` +
    (fromSaved ? ` · saved ${esc((project.savedAt || '').slice(0, 16).replace('T', ' '))}` : ' · new project') +
    (f.canWrite ? '' : f.remote ? `<br><span class="muted" id="pi-home">${ikarosInfoHTML(f.remote)}</span>`
      : f.kind === 'none'
      ? `<br><span class="muted" id="pi-home">No folder${api.projects ? `, not saved yet: Save keeps it in ${T.database}` : hasFSA() ? ': Save asks for one and moves the project into it' : ': Save downloads the project file'}.</span>`
      : '<br><span class="error">Read-only folder access: Save will download the project file.</span>') +
    linkIssuesHTML();
  wireLinkIssues();
  renderTree();
  applyProjectDefaults();
  if (dbLayers.length && await registerProjectDbLayers().catch(() => false)) dbLayers = await api.layers().catch(() => dbLayers);
  ensureDatabaseLayers();
  renderNaming();
  renderJoinSelect();
  if (dbLayers.length && !dbTrenches) loadDbTrenches();
  $('btn-add3d').disabled = !f.canWrite; $('btn-shapes').disabled = !project; $('btn-tables').disabled = !project; $('btn-archive').disabled = !project; $('btn-health').disabled = !project; $('btn-reproj-mesh').disabled = !project; $('btn-dupes').disabled = !project; $('btn-layout').disabled = !project; $('btn-layout-new').disabled = !project; $('btn-view-jpg').disabled = !project; $('btn-changelog').disabled = !project;
  await rerunQueries();
  await rebuildBulkLayers();
  applyAllCrops();
  restoreRasters();                                // DEMs / orthophotos from file (Project → Rasters)
  restoreIkModels();                               // 3D models streamed from IKAROS (hosted copy, 10d)
  updateOriginInfo();
  renderBulkQueue();                               // count on the Work list tab
  requestRender();
  undoBaseline();                                  // Ctrl+Z goes back no further than the project as it opened
}

// ---------------------------------------------------------------------------
// Project defaults from config.toml [project_defaults]: a NEW project starts with the
// model key rule, the join and the database layers listed there (e.g. special finds and
// ASU polygons). Applied once; saved projects keep whatever the user set.
// ---------------------------------------------------------------------------
let dbDefaults = null;
function applyProjectDefaults() {
  if (project?.database === 'none') return false;
  if (!project?.isNew || project.defaultsApplied || !dbDefaults || !dbLayers.length) return false;
  const d = dbDefaults;
  if (d.key_template || d.key_pattern) {
    if (d.key_template) project.naming.template = d.key_template;
    if (d.key_pattern) project.naming.pattern = d.key_pattern;
    manager.rekey(project.naming);
  }
  if (d.join_layer && dbLayers.some(l => l.name === d.join_layer)) {
    project.joinLayer = d.join_layer;
    project.joinField = d.join_field || null;
  }
  project.defaultsApplied = true;
  return true;
}

// ---------------------------------------------------------------------------
// Database layers: every configured layer WITH geometry is listed with a tick box, like a
// layer in ArcGIS/QGIS, instead of having to build a query. Stored in project.queries with
// auto: true (all rows, shown as features), so they save, reopen and style like queries.
// Rows are fetched only when a layer is first ticked, so a long list costs nothing.
// Layers in [project_defaults] layers start ticked (new projects) with their name/colour.
// ---------------------------------------------------------------------------
const LAYER_COLOURS = ['#1d4ed8', '#0f766e', '#7c3aed', '#be185d', '#a16207', '#475569'];
function ensureDatabaseLayers() {
  if (!project || !dbLayers.length || project.database === 'none') return false;
  let changed = false;
  const defaults = new Map((dbDefaults?.layers || []).map(d => [d.layer, d]));
  dbLayers.filter(l => l.geom && !l.error).forEach((l, i) => {
    if (project.queries.some(q => q.auto && q.layer === l.name)) return;
    // An older project's plain "all rows" query of this layer becomes its layer entry.
    const old = project.queries.find(q => !q.auto && q.layer === l.name && q.mode === 'points' && !q.conditions.length);
    if (old) { old.auto = true; changed = true; return; }
    const d = defaults.get(l.name);
    const color = d?.color || LAYER_COLOURS[i % LAYER_COLOURS.length];
    const style = defaultStyle(color);
    const ds = dbDefaults?.styles?.[l.name];        // e.g. finds coloured by category
    if (ds?.by && (l.fields || []).includes(ds.by)) Object.assign(style, { mode: 'categories', field: ds.by, rules: ds.colors || {} });
    project.queries.push({ id: `db_${l.name}`, auto: true, layer: l.name, conditions: [], mode: 'points',
                           name: d?.name || l.label, color, style,
                           visible: !!(d && project.isNew), size: d?.size || 0.04 });
    changed = true;
  });
  // ASU models ("..._68asu2a"): which layer/column holds ASUs, from [project_defaults]
  if (!project.asuLink && dbDefaults?.asu_template && dbLayers.some(l => l.name === dbDefaults.asu_layer)) {
    project.asuLink = { layer: dbDefaults.asu_layer, field: dbDefaults.asu_field, template: dbDefaults.asu_template };
  }
  // keep layer entries first, in config order
  const order = new Map(dbLayers.map((l, i) => [l.name, i]));
  project.queries.sort((a, b) => (b.auto ? 1 : 0) - (a.auto ? 1 : 0) ||
                                 (a.auto && b.auto ? order.get(a.layer) - order.get(b.layer) : 0));
  return changed;
}

// ---------------------------------------------------------------------------
// Grouping & linking (folder layout + model-name -> database key rule)
// ---------------------------------------------------------------------------
function renderNaming() {
  const n = project.naming;
  $('nm-layout').value = n.layout;
  $('nm-layout').querySelector('option[value=auto]').textContent =
    `Auto (detected: ${manager.detectedLayout === 'context' ? `one folder per ${T.context}` : 'files in trench folders'})`;
  $('nm-pattern').value = n.pattern;
  $('nm-template').value = n.template;
  updateNamingPreview();
}
function updateNamingPreview() {
  const recs = [...manager.models.values()];
  const changed = recs.filter(r => r.key !== r.name).length;
  const ex = recs.slice(0, 3).map(r => `${esc(r.group ? r.group + '/' : '')}${esc(r.name)} → <b>${esc(r.key)}</b>`);
  $('nm-preview').innerHTML = recs.length
    ? `${ex.join('<br>')}<br><span class="muted">${changed} of ${recs.length} names matched the pattern</span>`
    : '';
}
$('nm-layout').onchange = async (e) => {
  if (!project) return;
  project.naming.layout = e.target.value;
  snapshot();                           // keep unsaved state through the rebuild
  await applyProject(true, { reuseLinked: true });      // only the naming changed: the linked folders are not read again
  markDirty();
};
const onRuleInput = () => {
  if (!project) return;
  project.naming.pattern = $('nm-pattern').value;
  project.naming.template = $('nm-template').value;
  try { new RegExp(project.naming.pattern); $('nm-error').textContent = ''; }
  catch { $('nm-error').textContent = 'Pattern is not a valid regular expression: names are used as they are.'; }
  manager.rekey(project.naming);
  updateNamingPreview();
  renderTree();
  markDirty();
};
$('nm-pattern').oninput = onRuleInput;
$('nm-template').oninput = onRuleInput;
$('nm-pattern').onchange = $('nm-template').onchange = () => rerunQueries();
$('nm-reset').onclick = () => {
  // the rule from config.toml [project_defaults] when there is one, else the built-in rule
  $('nm-pattern').value = dbDefaults?.key_pattern || DEFAULT_NAMING.pattern;
  $('nm-template').value = dbDefaults?.key_template || DEFAULT_NAMING.template;
  onRuleInput(); rerunQueries();
};

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------
// Personal view: camera, which groups are shown and how opaque, and the models you hid are yours, not the project's. They are kept in this browser
// (per project folder) so that several people can share one project without seeing each other's view. The project file still holds them as the
// starting view for someone opening the project for the first time.
const VIEW_KEY = () => folder?.remote ? `naucrate.view.(ikaros) ${folder.remote.uuid}` : `naucrate.view.${folder?.kind === 'none' ? '(no folder) ' : ''}${folder?.name || ''}`;
function savePersonalView() {
  if (!folder || !project || !manager.origin) return;
  try {
    const groups = {}; for (const g of manager.groups.values()) groups[g.dir] = { visible: g.visible, opacity: g.opacity };
    localStorage.setItem(VIEW_KEY(), JSON.stringify({ camera: currentCamera(), groups, hiddenModels: [...manager.models.values()].filter(r => r.hiddenByUser).map(r => r.path), at: new Date().toISOString() }));
  } catch { /* private mode or quota */ }
}
function applyPersonalView(pr) {
  let v = null; try { v = JSON.parse(localStorage.getItem(VIEW_KEY()) || 'null'); } catch { /* ignore */ }
  if (!v || !pr) return false;
  if (v.camera) pr.camera = v.camera;
  if (v.groups) { pr.groups = pr.groups || {}; for (const [d, g] of Object.entries(v.groups)) pr.groups[d] = { ...(pr.groups[d] || {}), visible: g.visible, opacity: g.opacity }; }
  if (Array.isArray(v.hiddenModels)) pr.hiddenModels = v.hiddenModels;
  return true;
}
window.addEventListener('pagehide', () => savePersonalView());
setInterval(() => { if (document.visibilityState === 'visible') savePersonalView(); }, 20000);
function snapshot() {
  const p = project;
  p.settings = { ...settings, ...(lightKept || {}) };
  p.origin = manager.origin;
  p.modelFixes = Object.fromEntries([...manager.models.values()].filter(r => r.fix).map(r => [r.path, r.fix]));
  p.groups = {};
  for (const g of manager.groups.values()) {
    p.groups[g.dir] = { visible: g.visible, opacity: g.opacity, ...(g.offset ? { offset: g.offset } : {}), ...(g.upAxis && g.upAxis !== 'auto' ? { upAxis: g.upAxis } : {}), ...(g.assumeCrs ? { assumeCrs: g.assumeCrs } : {}), ...(g.prjText ? { prjText: g.prjText, prjName: g.prjName } : {}), ...(g.swapXY ? { swapXY: true } : {}) };
  }
  p.hiddenModels = [...manager.models.values()].filter(r => r.hiddenByUser).map(r => r.path);
  if (manager.origin) p.camera = currentCamera();
  p.savedAt = new Date().toISOString();
  savePersonalView();
  return p;
}
// Shared project folder (NAS): who is editing (projectlock.js) and a check that nobody wrote the project file since this page read or wrote it.
function setReadOnlyUI(ro, who) {
  document.body.classList.toggle('ro', !!ro);
  const b = $('lock-banner'); if (!b) return;
  b.hidden = !ro; if (ro) $('lock-text').textContent = `Read-only: ${who || 'someone else'} is editing this project. You can look around, but nothing can be saved.`;
}
const projectLock = createProjectLock({
  getFolder: () => folder, isDirty: () => dirty, toast, setMsg, onReadOnly: setReadOnlyUI,
  saveCopyNow: async () => folder.saveCopy(snapshot(), 'mine'),
});
$('lock-takeover') && ($('lock-takeover').onclick = () => projectLock.takeOver());
window.addEventListener('pagehide', () => { try { projectLock.release(); } catch { /* ignore */ } });
let externalChange = false;
async function save(opts = {}) {
  if (!folder) return;
  if (folder.kind === 'none') return api.projects ? saveToIkaros(opts) : opts.auto ? false : saveIntoFolder();
  if (folder.readOnly) { if (!opts.auto) toast('This project is read-only: someone else is editing it. Use Take over in the banner if you need to.', 'bad'); return false; }
  try {
    if (folder.kind === 'fsa' && folder.stamp != null) {
      const cur = await folder.projectStamp();
      if (cur != null && cur !== folder.stamp) {                      // the file on disk changed after this page last read or wrote it
        externalChange = true;
        if (opts.auto) { setMsg('Not saved automatically: the project file was changed by someone else. Press Ctrl+S to choose what to do.'); return false; }
        if (!window.confirm('The project file was changed by someone else since you opened it.\n\nOK = overwrite their changes with yours\nCancel = keep their file and save yours as a separate copy next to it')) {
          const n = await folder.saveCopy(snapshot(), 'mine'); toast(`Your version was saved as ${n}. The project file was left as it is.`, 'warn'); return false;
        }
      }
      externalChange = false;
    }
    const how = await folder.writeProject(snapshot());
    dirty = false; lastSavedAt = new Date().toISOString(); showSavedStamp();
    document.title = `${project.name} — Naucrate GIS`;
    setMsg(how === 'saved' ? `Saved project.3dgis.json (${new Date().toLocaleTimeString()})`
                           : 'Project file downloaded: place it in the project folder');
    return how === 'saved';
  } catch (e) { alertError(e); return false; }
}
/** Save a project that has no folder: in Chrome / Edge into a folder the user chooses, which the project then moves into
 *  (its models, if the folder holds any, are indexed as when a folder is opened); elsewhere the project file is downloaded. */
async function saveIntoFolder() {
  if (!hasFSA()) {
    try { await folder.writeProject(snapshot()); } catch (e) { alertError(e); return false; }
    dirty = false; showSavedStamp();
    setMsg('Project file downloaded: put it in a folder with your models and open that folder to use them');
    return false;
  }
  let h;
  try { h = await window.showDirectoryPicker({ id: 'web3dgis', mode: 'readwrite' }); }       // first, while the click still counts
  catch (e) { if (e.name !== 'AbortError') alertError(e); return false; }
  try {
    let exists = false;
    try { await h.getFileHandle('project.3dgis.json'); exists = true; } catch { /* none: good */ }
    if (exists && !window.confirm(`${h.name} already holds a project file. Replace it with this project?\n\n(Cancel, then Open folder, to open the project that is there instead.)`)) return false;
    if (!(await ensurePermission(h))) { setMsg('The browser did not allow writing in that folder.'); return false; }
    busyOn('Moving the project into the folder…');
    try {
      const view = snapshot();                             // the project as it is, before the folder changes
      const f = await scanHandle(h, n => setMsg(`Scanning… ${n} files`));
      folder = f;
      await projectLock.acquire(f);
      await f.writeProject(view);
      await rememberHandle(h); lastHandle = h;
      rememberProjectName(f.name, project.name);
      project.isNew = false;
      await applyProject(true);                            // index the models the folder holds
    } finally { busyOff(); }
    dirty = false; lastSavedAt = new Date().toISOString(); showSavedStamp();
    document.title = `${project.name} — Naucrate GIS`;
    toast(`Project “${project.name}” saved in ${h.name}`);
    return true;
  } catch (e) { alertError(e); return false; }
}
$('btn-save').onclick = save;
initFieldPack({ manager, settings, getFolder: () => folder, snapshot, openFolder, confirmDiscard, toast, setMsg, esc });
$('btn-field').onclick = () => openFieldDialog();
$('btn-match').onclick = () => openMatchDialog();
initRelinkWizard({ getProject: () => project, getIssues: () => linkIssues, ensurePermission, relinkHandle, applyProject: (a) => applyProject(a), markDirty, snapshot, logChange, toast, setMsg, esc, alertError });
$('btn-relink').onclick = () => openRelinkWizard((project?.linkedModels || []).some(l => linkIssues.includes(l)) ? 'missing' : 'all');
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
  if (e.key === 'Escape') { if (lasso || edActive()) cancelLasso(); else setTool('select'); }
  if (e.key === 'Enter' && lasso) { if (lasso.closed) applyLasso('keep'); else finishLasso(); }
});

// Search / command box (Ctrl+K): tabs and tools come from the ribbon; models are added here
// Records of the database layers (contexts, finds) are looked up as you type.
const PALETTE_DB = [['contexts', '{Context}', 'identifier'], ['artefacts', '{Find}', 'identifier']];
async function paletteSearch(q) {
  const out = [];
  for (const [layer, kindToken, field] of PALETTE_DB) {
    const kind = say(kindToken);
    if (!layerDef(layer)) continue;
    let rows; try { rows = await api.search(layer, field, q); } catch { continue; }
    for (const r of (rows || []).slice(0, 8)) out.push({ kind, label: `${kind} ${r.identifier}`, sub: [r.trench ? `trench ${r.trench}` : '', r.category || r.type || ''].filter(Boolean).join(' · '),
      run: () => { if (r.uuid) openContextPanel(layer, 'uuid', r.uuid); else openContextPanel(layer, field, r.identifier); } });
  }
  return out;
}
initPalette({ search: paletteSearch, extra: () => [...manager.models.values()].filter(r => r.path && !r.isGroup).map(r => ({
  kind: 'Model', label: r.stem || r.name, sub: [r.group, r.key && r.key !== r.name ? r.key : ''].filter(Boolean).join(' · '),
  run: () => {
    if (!r.object3d) { manager.setModelVisible(r.path, true); markDirty(); renderTree(); setMsg(`${r.name} switched on: it loads now; press Ctrl+K again to zoom to it.`); return; }
    zoomToBox(manager.boxOf([r.path]));
  } })) });

