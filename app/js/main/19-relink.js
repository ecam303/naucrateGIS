// ---------------------------------------------------------------------------
// Relink: models whose files moved or were renamed. Nothing is copied or renamed on disk;
// the project is pointed at where the files are now, and everything it remembers for those
// models (alignment, cuts, context links, opacity, work list, parts) follows them.
//  * A linked folder (Link in place / Bulk import) that is not found: choose its new place;
//    the entry keeps its key and paths, so nothing else has to change.
//  * Model files missing from the project folder: choose the folder where they are now. Files
//    are matched by FILE NAME (case-insensitive) among the model files below that folder; a
//    folder inside the project is used as it is, one outside it is linked in place.
// ---------------------------------------------------------------------------
/** Project changelog: what was done to the project and when (filled out further in the
 *  changelog task; kept in the project file). */
function logChange(action, detail) {
  if (!project) return;
  (project.changelog ||= []).push({ at: new Date().toISOString(), by: changeAuthor(), action, detail: String(detail || '') });
  if (currentPane === 'changelog') renderChangelog();
}
/** Who made a change: the name set in Settings, else the database login. Kept on this
 *  computer (not in the project), so each person who opens the project signs their own changes. */
let dbLoginUser = '';
function changeAuthor() {
  try { const n = localStorage.getItem('web3dgis.author'); if (n) return n; } catch { /* private mode */ }
  return dbLoginUser || '';
}
function renderChangelog() {
  const all = (project?.changelog || []).slice().reverse();
  const f = $('cl-filter').value.trim().toLowerCase();
  const list = f ? all.filter(e => `${e.action} ${e.detail} ${e.by}`.toLowerCase().includes(f)) : all;
  $('cl-count').textContent = `${list.length}${f ? ` of ${all.length}` : ''} change${all.length === 1 ? '' : 's'}`;
  $('cl-csv').disabled = !all.length;
  const LIMIT = 400;
  $('cl-list').innerHTML = list.length ? `<table class="cl-table"><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr>` +
    list.slice(0, LIMIT).map(e => `<tr><td>${esc(new Date(e.at).toLocaleString())}</td><td>${esc(e.by || '–')}</td><td>${esc(e.action)}</td><td>${esc(e.detail)}</td></tr>`).join('') +
    `</table>${list.length > LIMIT ? `<div class="muted">…and ${list.length - LIMIT} older (all are in the CSV).</div>` : ''}`
    : '<div class="muted">Nothing recorded yet. Alignments, cuts, saved parts, links, removed models, imports, relinks, geometry fixes and exports are recorded here as you make them.</div>';
}
$('btn-changelog').onclick = () => openPane('changelog');
$('cl-filter').oninput = renderChangelog;
$('cl-author').onchange = (e) => { try { localStorage.setItem('web3dgis.author', e.target.value.trim()); } catch { /* private mode */ } };
$('cl-csv').onclick = () => {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['when (UTC)', 'who', 'what', 'details'], ...(project.changelog || []).map(e => [e.at, e.by || '', e.action, e.detail])];
  const blob = new Blob(['\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `${(project.name || 'project').replace(/[^\w-]+/g, '_')}_changelog_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast(`Exported ${a.download}`);
};
async function pickFolder(id) {
  if (!hasFSA()) { setMsg('Relinking needs Chrome or Edge (folder access).'); return null; }
  try { return await window.showDirectoryPicker({ id }); }
  catch (e) { if (e.name !== 'AbortError') alertError(e); return null; }
}
async function relinkFolder(link) {
  const dir = await pickFolder('web3dgis-relink');
  if (!dir) return;
  try {
    setMsg(`Looking in ${dir.name}…`);
    const found = await scanModelFolders(dir);
    if (!found.length) { setMsg(`No model files in ${dir.name}: nothing relinked.`); return; }
    if (link.folders) {
      // a bulk link: the model folders it was made with should be below the new folder
      const have = new Set(found.map(c => c.rel));
      const missing = link.folders.filter(f => !have.has(f));
      if (missing.length === link.folders.length) {
        setMsg(`None of the ${link.folders.length} model folders of ${link.subdir} (e.g. ${link.folders[0] || '(top)'}) are in ${dir.name}. Choose the folder that holds them.`);
        return;
      }
      if (missing.length && !window.confirm(`${missing.length} of the ${link.folders.length} model folders are not in ${dir.name}:\n\n${missing.slice(0, 12).join('\n')}${missing.length > 12 ? '\n…' : ''}\n\nRelink anyway? The others will be found again; these stay missing.`)) return;
    }
    if (!(await ensurePermission(dir, 'read'))) return;
    await relinkHandle(link.key, dir);
    snapshot(); await applyProject(true); markDirty();
    logChange('relink', `${link.subdir} → ${dir.name}`);
    toast(`Relinked ${link.subdir} to ${dir.name}`);
    if (currentPane === 'health') renderHealth();
  } catch (e) { alertError(e); }
}
/** Remove a linked folder that cannot be found from the project (Relink's alternative).
 *  Everything the project remembers about the models in it goes too (alignment, cuts, keys,
 *  opacity, Work list, divide records): otherwise Project health would keep listing them as
 *  "Model files missing". The files themselves are never touched; nothing changes on disk
 *  until the project is saved. */
async function unlinkFolder(link) {
  const pre = link.subdir.endsWith('/') ? link.subdir : `${link.subdir}/`;
  const inLink = (p) => p === link.subdir || String(p).startsWith(pre);
  const paths = [...rememberedPaths()].filter(inLink);
  if (!window.confirm(`Remove the linked folder ${link.subdir} from the project?\n\n`
    + (paths.length ? `What the project holds for its ${paths.length} model${paths.length === 1 ? '' : 's'} (alignments, cuts, ${T.context} links) is removed too.\n` : '')
    + 'No files are deleted. To undo, close the project without saving.')) return;
  snapshot();
  const P = project;
  P.linkedModels = (P.linkedModels || []).filter(l => l.key !== link.key);
  for (const k of ['transforms', 'crops', 'modelKeys', 'modelOpacity', 'modelTrench', 'divideParts', 'divideDone'])
    if (P[k]) for (const p of Object.keys(P[k])) if (inLink(p)) delete P[k][p];
  for (const k of ['bulkQueue', 'hiddenModels', 'removedModels']) if (Array.isArray(P[k])) P[k] = P[k].filter(p => !inLink(p));
  if (P.divideParts) for (const o of Object.keys(P.divideParts)) P.divideParts[o] = P.divideParts[o].filter(p => !inLink(p));
  logChange('remove linked folder', `${link.subdir}${paths.length ? ` (${paths.length} model record${paths.length === 1 ? '' : 's'})` : ''}`);
  markDirty();
  try { await applyProject(true, { reuseLinked: true }); } catch (e) { alertError(e); }
  toast(`${link.subdir} removed from the project. No files were deleted.`);
  if (currentPane === 'health') renderHealth();
}
/** Every model path the project remembers something about. */
function rememberedPaths() {
  const P = project;
  return new Set([...Object.keys(P.transforms || {}), ...Object.keys(P.crops || {}), ...Object.keys(P.modelKeys || {}),
    ...Object.keys(P.modelOpacity || {}), ...(P.bulkQueue || []), ...(P.hiddenModels || []),
    ...Object.keys(P.divideParts || {}), ...Object.values(P.divideParts || {}).flat(), ...Object.keys(P.divideDone || {})]);
}
/** Move everything the project keeps for a model from its old path to its new one. */
function renameModelPaths(map) {
  const P = project, mv = (o) => { if (!o) return; for (const [a, b] of map) if (a in o) { o[b] = o[a]; delete o[a]; } };
  const arr = (a) => a && a.map(x => map.get(x) ?? x);
  mv(P.transforms); mv(P.crops); mv(P.modelKeys); mv(P.modelFixes); mv(P.modelOpacity); mv(P.divideParts); mv(P.divideDone);
  P.bulkQueue = arr(P.bulkQueue); P.hiddenModels = arr(P.hiddenModels); P.removedModels = arr(P.removedModels); P.fullRes = arr(P.fullRes);
  for (const k of Object.keys(P.divideParts || {})) P.divideParts[k] = arr(P.divideParts[k]);
}
async function relinkMissing() {
  const known = new Set(manager.models.keys()), removed = new Set(project.removedModels || []);
  const lost = [...rememberedPaths()].filter(p => !known.has(p) && !removed.has(p));
  if (!lost.length) { setMsg('No missing model files.'); return; }
  const dir = await pickFolder('web3dgis-relink');
  if (!dir) return;
  try {
    setMsg(`Looking in ${dir.name}…`);
    const found = await scanModelFolders(dir);
    // file name (lower case) -> folder(s) below `dir` holding it
    const byName = new Map();
    for (const c of found) for (const m of c.models) {
      const k = m.toLowerCase(); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(c.rel);
    }
    const inside = folder?.root?.resolve ? await folder.root.resolve(dir) : null;   // path inside the project, or null
    const map = new Map(), twice = [], none = [];
    const trenchOfPath = (p) => p.split('/').find(x => /^trench/i.test(x)) || p.split('/')[0];
    const linkSub = `${trenchOfPath(lost[0])}`;
    for (const old of lost) {
      const file = old.split('/').pop(), where = byName.get(file.toLowerCase());
      if (!where) { none.push(old); continue; }
      if (where.length > 1) { twice.push(`${file} (${where.length} places)`); continue; }
      const rel = where[0];
      const base = inside ? inside.join('/') : linkSub;
      map.set(old, [base, rel, file].filter(Boolean).join('/'));
    }
    if (!map.size) { setMsg(`None of the ${lost.length} missing model file(s) were found by name in ${dir.name}.`); return; }
    const msg = `Found ${map.size} of ${lost.length} missing model file(s) in ${dir.name}` +
      (inside ? ' (inside the project folder).' : ' (outside the project: it will be linked in place, not copied).') +
      (twice.length ? `\n\nFound in more than one place (left as they are): ${twice.slice(0, 8).join(', ')}` : '') +
      (none.length ? `\n\nNot found (still missing): ${none.length}` : '') +
      `\n\nTheir alignments, cuts and ${T.context} links move with them. Relink?`;
    if (!window.confirm(msg)) return;
    if (!inside) {
      if (!(await ensurePermission(dir, 'read'))) return;
      const rels = [...new Set([...map.values()].map(p => p.split('/').slice(1, -1).join('/')))];
      (project.linkedModels ||= []).push(await linkParent(dir, linkSub, rels));
    }
    snapshot();
    renameModelPaths(map);
    if (inside) folder = await scanHandle(folder.root);
    await applyProject(true);
    markDirty();
    // keep the alignment backup (alignments.3dgis) in step with the new paths
    for (const [a, b] of map) if (project.transforms?.[b]) { await persistAlignment(b, project.transforms[b], 'relink'); await persistAlignment(a, null, 'relink'); }
    const back = [...map.values()].filter(p => manager.models.has(p)).length;
    logChange('relink', `${back} model(s) from ${dir.name}`);
    toast(`Relinked ${back} model${back === 1 ? '' : 's'}`);
    if (back < map.size) setMsg(`${map.size - back} matched file(s) could not be opened after relinking; see Project health.`);
    if (currentPane === 'health') renderHealth();
  } catch (e) { alertError(e); }
}

/** The to-do list: each bulk-imported model with its stage (aligned? cut?) and a button per next step. */
/** Models with no database context (and not linked to a trench only, nor an end-of-season model). */
function renderUnlinked() {
  const box = $('bi-unlinked'); if (!box) return;
  const list = [...manager.models.values()].filter(r => !(r.key && r.key !== r.name) && !r.linked && !eosInfo(r) && !r.removed);
  if (!project || !list.length) { box.innerHTML = project ? `<div class="muted" style="margin-top:10px">Every model is linked to ${T.aContext}, a trench or an end-of-season group.</div>` : ''; return; }
  const LIMIT = 150;
  box.innerHTML = `<h3 style="margin-top:12px">Models not linked to ${T.aContext} <span class="muted">(${list.length})</span></h3>
    <div class="muted">Their file name did not give ${T.aContext}. <b>Reassign…</b> links one to ${T.aContext}, or to its trench only.</div>` +
    list.slice(0, LIMIT).map((r, i) => `<div class="bi-q" data-p="${esc(r.path)}"><b>${esc(r.name || r.stem)}</b> <span class="muted">${esc(modelTrenchOf(r.path) || '')}</span>
      <div class="row"><button class="small-btn" data-a="show">Show</button><button class="small-btn" data-a="move">Reassign…</button></div></div>`).join('') +
    (list.length > LIMIT ? `<div class="muted">…and ${list.length - LIMIT} more (use the filter in Contents).</div>` : '');
  box.querySelectorAll('.bi-q').forEach(row => {
    const p = row.dataset.p;
    row.querySelector('[data-a=show]').onclick = () => biStep(p, 'show');
    row.querySelector('[data-a=move]').onclick = (ev) => { const r = manager.models.get(p); if (r) reassignDialog(ev, r); };
  });
}
const biOpen = new Map();               // trench -> whether its group in the Work list is open (kept between redraws)
function renderBulkQueue() {
  renderUnlinked();
  const box = $('bi-queue');
  const q = (project?.bulkQueue || []).filter(p => manager.models.has(p));
  $('tab-worklist').textContent = q.length ? `Work list (${q.length})` : 'Work list';
  if (!q.length) { box.innerHTML = '<div class="muted">Nothing to work through. Models you import with Bulk import appear here, to align and divide one by one.</div>'; return; }
  // grouped by trench (a > to open or close each), trenches in natural order, the queue order kept inside each; what the person opened or closed is remembered
  const byT = new Map(); q.forEach((p, i) => { const t = modelTrenchOf(p) || ''; if (!byT.has(t)) byT.set(t, []); byT.get(t).push(i); });
  const trs = [...byT.keys()].sort((x, y) => (x === '') - (y === '') || x.localeCompare(y, undefined, { numeric: true }));
  const item = (p, i) => {
    const r = manager.models.get(p), al = !!project.transforms?.[p], cuts = project.crops?.[p]?.length || 0;
    return `<div class="bi-q" data-i="${i}"><b>${esc(r.name || r.stem)}</b>
      <span class="${al ? '' : 'muted'}">${al ? '✓ aligned' : '○ not aligned'}</span> · <span class="${cuts ? '' : 'muted'}">${cuts ? `✂ ${cuts} cut(s)` : '○ not divided'}</span>
      <div class="row"><button class="small-btn" data-a="show">Show</button><button class="small-btn" data-a="align">Align</button>
      <button class="small-btn" data-a="crop">Crop / divide</button><button class="small-btn" data-a="done" title="Take it off this list (the model stays in the project)">Done</button></div></div>`;
  };
  box.innerHTML = `<h3>Models to work through <span class="muted">(${q.length})</span></h3>` + trs.map(t => {
    const idx = byT.get(t), done = idx.filter(i => project.transforms?.[q[i]]).length, open = biOpen.has(t) ? biOpen.get(t) : q.length <= 12;
    return `<details class="bi-trench" data-t="${esc(t)}"${open ? ' open' : ''}><summary><b>${esc(t || '(no trench)')}</b> <span class="muted">${idx.length} model${idx.length === 1 ? '' : 's'}, ${done} aligned</span></summary>${idx.map(i => item(q[i], i)).join('')}</details>`;
  }).join('');
  box.querySelectorAll('details.bi-trench').forEach(d => d.addEventListener('toggle', () => biOpen.set(d.dataset.t, d.open)));
  box.querySelectorAll('.bi-q').forEach(row => {
    const p = q[+row.dataset.i];
    row.querySelectorAll('button').forEach(b => b.onclick = () => biStep(p, b.dataset.a));
  });
}
function biStep(path, act) {
  const r = manager.models.get(path);
  if (!r) return;
  if (act === 'done') { project.bulkQueue = project.bulkQueue.filter(x => x !== path); markDirty(); renderBulkQueue(); return; }
  // a model only loads when its folder is switched on; a trench folder can hold hundreds, so switch
  // on just this one (the others in the folder stay unticked until the user ticks them)
  const g = manager.groups.get(r.group);
  if (g && !g.visible) { for (const p of g.paths) if (p !== path) manager.models.get(p).hiddenByUser = true; manager.setGroupVisible(r.group, true); }
  manager.setModelVisible(path, true);                 // loads it if it is not loaded yet
  markDirty(); updateTree();
  const go = () => {
    if (act === 'show') { zoomToBox(manager.boxOf([path])); return; }
    if (act === 'align') { align.src = path; openPane('align'); return; }
    setCropTarget(r); openPane('crop'); zoomToBox(manager.boxOf([path]));
  };
  if (r.object3d) go();
  else {
    setMsg(`Loading ${r.name}…`);
    const t = setInterval(() => { if (r.object3d || r.state === 'error') { clearInterval(t); if (r.object3d) go(); } }, 300);
    setTimeout(() => clearInterval(t), 120000);
  }
}

function renderToolOptions() {
  const box = $('tool-options');
  if (!project) { box.innerHTML = ''; return; }
  let html = '';
  if (tool === 'measure') html += `<div class="muted">${pending.length ? 'Click the second point…' : 'Click the first point.'}</div>`;
  if (tool === 'section') html += `<div class="muted">${pending.length ? 'Click the second point…' : 'Click two points to cut a vertical section along them.'}</div>`;
  if (project.measurements.length) {
    html += '<h3>Measurements</h3>' + project.measurements.map((m, i) => {
      const dx = m.b[0] - m.a[0], dy = m.b[1] - m.a[1], dz = m.b[2] - m.a[2];
      const h = Math.hypot(dx, dy);
      return `<div class="measure-result">#${i + 1}  3D ${Math.hypot(h, dz).toFixed(3)} m · horiz ${h.toFixed(3)} m · ΔZ ${dz.toFixed(3)} m
        <button class="small-btn" data-del-m="${i}">×</button></div>`;
    }).join('');
  }
  if (project.section) {
    const S = project.section;
    const len = Math.hypot(S.b[0] - S.a[0], S.b[1] - S.a[1]);
    html += `<h3>Section A–B <span class="muted small">${len.toFixed(2)} m</span></h3>
      <label class="small">Slab thickness (m, 0 = cut away one side)
        <input type="number" id="sec-thick" min="0" step="0.05" value="${S.thickness}"></label>
      <div class="row wrap"><button class="small-btn" id="sec-flip">Flip side</button>
      <button class="small-btn" id="sec-view">View section face-on</button>
      <button class="small-btn" id="sec-save">Save section…</button>
      <button class="small-btn" id="sec-series" title="A whole series of sections made from this line (parallel copies, or sections across it) on one SVG sheet / DXF drawing">Profiles at intervals…</button>
      <button class="small-btn danger" id="sec-clear">Close section</button></div>
      <label class="small chk"><input type="checkbox" id="sec-line" ${S.showLine !== false ? 'checked' : ''}> See cut line</label>
      <label class="small chk" title="A scale bar in the corner of the view, true on the section face; it is also put on the exported JPG"><input type="checkbox" id="sec-scale" ${S.scaleBar !== false ? 'checked' : ''}> Insert scale bar</label>
      <label class="small chk"><input type="checkbox" id="sec-fill" ${S.fill ? 'checked' : ''}> Fill ${T.contexts} in the section face
        <input type="color" id="sec-color" value="${esc(S.fillColor || '#f5d33b')}" title="Fill colour" ${S.perContext ? 'disabled' : ''}></label>
      <div class="row sec-style" ${S.fill ? '' : 'hidden'}>
        <label class="small">Fill style <select id="sec-style">
          ${[['solid', 'Solid'], ['hatch', 'Hatched'], ['cross', 'Cross-hatched'], ['dots', 'Dotted'], ['outline', 'Outline only']]
            .map(([v, l]) => `<option value="${v}" ${(S.fillStyle || 'solid') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="small">Opacity <input type="range" id="sec-opacity" min="0.2" max="1" step="0.05" value="${S.fillOpacity ?? 0.9}"></label>
      </div>
      <label class="small chk sec-style" ${S.fill ? '' : 'hidden'}><input type="checkbox" id="sec-percontext" ${S.perContext ? 'checked' : ''}> A different colour for each ${T.context}</label>
      <label class="small chk"><input type="checkbox" id="sec-label" ${S.label ? 'checked' : ''}> Label ${T.contexts} (black on white)</label>
      <div class="muted small">Each ${T.context} is filled between its own surface and the surface of the ${T.context} below it, and labelled where it is thickest.</div>
      <div id="sec-info" class="muted small"></div>
      <div id="sec-legend" class="sec-legend"></div>
      <div class="row"><button class="small-btn" id="sec-jpg">Export JPG</button></div>`;
  }
  if (project.savedSections?.length) {
    html += `<h3>Saved sections</h3>` + project.savedSections.map((v, i) =>
      `<div class="saved-sec"><button class="link" data-open-sec="${i}">${esc(v.name)}</button>
        <span class="muted">${Math.hypot(v.section.b[0] - v.section.a[0], v.section.b[1] - v.section.a[1]).toFixed(2)} m</span>
        <button class="small-btn" data-del-sec="${i}" title="Delete this saved section">×</button></div>`).join('');
  }
  box.innerHTML = html;
  box.querySelectorAll('[data-open-sec]').forEach(b => b.onclick = () => openSavedSection(+b.dataset.openSec));
  box.querySelectorAll('[data-del-sec]').forEach(b => b.onclick = () => {
    project.savedSections.splice(+b.dataset.delSec, 1); markDirty(); renderToolOptions(); renderSectionRibbon();
  });
  box.querySelectorAll('[data-del-m]').forEach(b => b.onclick = () => {
    project.measurements.splice(+b.dataset.delM, 1); markDirty(); restoreOverlays(); renderToolOptions();
  });
  if (project.section) {
    $('sec-thick').onchange = (e) => { project.section.thickness = Math.max(0, +e.target.value || 0); markDirty(); restoreOverlays(); };
    $('sec-flip').onclick = () => { project.section.flip = !project.section.flip; markDirty(); restoreOverlays(); };
    $('sec-clear').onclick = closeSection;
    $('sec-save').onclick = saveSection;
    $('sec-view').onclick = viewSection;
    $('sec-series').onclick = () => profileDialog.open();
    const S = project.section;
    $('sec-line').onchange = (e) => { S.showLine = e.target.checked; markDirty(); restoreOverlays(); };
    $('sec-scale').onchange = (e) => { S.scaleBar = e.target.checked; markDirty(); syncScaleBar(); };
    $('sec-fill').onchange = (e) => { S.fill = e.target.checked; markDirty(); restoreOverlays(); };
    $('sec-color').oninput = (e) => { S.fillColor = e.target.value; markDirty(); restoreOverlays(); };
    $('sec-label').onchange = (e) => { S.label = e.target.checked; markDirty(); restoreOverlays(); };
    $('sec-style').onchange = (e) => { S.fillStyle = e.target.value; markDirty(); restoreOverlays(); };
    $('sec-opacity').onchange = (e) => { S.fillOpacity = +e.target.value; markDirty(); restoreOverlays(); };
    $('sec-percontext').onchange = (e) => { S.perContext = e.target.checked; markDirty(); restoreOverlays(); };
    $('sec-jpg').onclick = exportViewJPG;
    if (sectionInfo) $('sec-info').textContent = sectionInfo;
    renderSectionLegend();
  }
}

/** Close section: the models are whole again (the section settings are forgotten unless saved). */
function closeSection() {
  if (!project?.section) return;
  project.section = null;
  if (tool === 'section') setTool('select');
  markDirty(); restoreOverlays(); renderToolOptions();
}
$('btn-sec-close').onclick = closeSection;

/** Save section: the cut line, its fill / label settings and the current view, under a name. */
function saveSection() {
  if (!project?.section) return;
  const n = (project.savedSections ||= []).length + 1;
  const name = (window.prompt('Name of this section view:', `Section ${n}`) || '').trim();
  if (!name) return;
  project.savedSections.push({ name, section: JSON.parse(JSON.stringify(project.section)), camera: currentCamera() });
  markDirty(); renderToolOptions(); renderSectionRibbon();
  setMsg(`Saved section "${name}"`);
}
function openSavedSection(i) {
  const v = project?.savedSections?.[i];
  if (!v) return;
  project.section = JSON.parse(JSON.stringify(v.section));
  if (v.camera) applyCamera(v.camera);
  markDirty(); restoreOverlays(); openPane('tools');
}
/** Analysis ribbon: "Close section" while a section is on, and the saved sections list. */
/**
 * Section reminder. While a section cuts the models, a banner in the view says so (with View
 * face-on and Close section), so a cut-away view is never mistaken for the whole model.
 * Leaving it, i.e. picking another tool (Identify, Measure, Crop…) or another ribbon tab, asks
 * once "Close the section?": Close section / Keep it on. "Keep it on" is remembered for this
 * section (no more questions until a new one is drawn); "Don't ask again" stops the question
 * on this computer (Settings is not needed: the banner stays as the reminder).
 */
// While a section is on, the labels of the normal view (model names, database layer labels)
// are left out: only the section's own labels (contexts in the face, volumes, solids) show.
// With the section's own labelling ticked ("Label contexts"), the volume and solids labels
// (floating "Context 2 · 0.920 m³" boxes) are left out too: only the section's labels show.
labels.hide = (name) => !!project?.section && (name === 'models' || name.startsWith('layer:')
  || (!!project.section.label && (name === 'volumes' || name.startsWith('solids:'))));
let sectionAskedFor = null;
const secAskOff = () => { try { return localStorage.getItem('web3dgis.secAsk') === 'off'; } catch { return false; } };
function sectionKey() { const S = project?.section; return S ? [...S.a, ...S.b].map(x => x.toFixed(3)).join(',') : null; }
function askCloseSection(where) {
  const k = sectionKey();
  if (!k || secAskOff() || sectionAskedFor === k || $('sec-ask').open) return Promise.resolve('none');
  const S = project.section, len = Math.hypot(S.b[0] - S.a[0], S.b[1] - S.a[1]);
  $('sec-ask-txt').textContent = `The models are still cut along section A–B (${len.toFixed(2)} m)${where ? ` — you are going to ${where}` : ''}.`;
  $('sec-ask-never').checked = false;
  return new Promise(res => {
    const dlg = $('sec-ask');
    dlg.onclose = () => {
      if ($('sec-ask-never').checked) { try { localStorage.setItem('web3dgis.secAsk', 'off'); } catch { /* ignore */ } }
      if (dlg.returnValue === 'close') { closeSection(); res('close'); }
      else if (dlg.returnValue === 'keep') { sectionAskedFor = k; res('keep'); }
      else res('cancel');                       // Cancel / Esc: stay where you are
    };
    dlg.returnValue = ''; dlg.showModal();
  });
}
function renderSectionBanner() {
  const S = project?.section;
  $('sec-banner').hidden = !S;
  syncScaleBar();
  if (!S) return;
  $('sec-banner-txt').textContent = `A–B ${Math.hypot(S.b[0] - S.a[0], S.b[1] - S.a[1]).toFixed(2)} m${S.thickness ? ` · slab ${S.thickness} m` : ''}`;
}
$('sec-banner-close').onclick = () => closeSection();
$('sec-banner-view').onclick = () => viewSection();

function renderSectionRibbon() {
  renderSectionBanner();
  $('btn-sec-close').hidden = !project?.section;
  const sel = $('sec-saved-quick'), list = project?.savedSections || [];
  sel.hidden = !list.length;
  sel.innerHTML = '<option value="">Saved sections…</option>' + list.map((v, i) => `<option value="${i}">${esc(v.name)}</option>`).join('');
}
$('sec-saved-quick').onchange = (e) => { if (e.target.value !== '') openSavedSection(+e.target.value); e.target.value = ''; };

/** The contexts in the section and their colours; click one for its record. */
let sectionLegend = [];
function renderSectionLegend() {
  const box = $('sec-legend');
  if (!box) return;
  if (!sectionLegend.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<h3>In this section <span class="muted small">(click ${T.aContext} for its record, a volume to centre on it)</span></h3>` +
    sectionLegend.map((e, i) => `<button class="leg-row" data-leg="${i}"><span class="sw ${e.style}" style="--c:${e.color}"></span>${esc(e.label)}</button>`).join('');
  box.querySelectorAll('[data-leg]').forEach(b => b.onclick = () => {
    const e = sectionLegend[+b.dataset.leg], rec = e.path ? manager.models.get(e.path) : null;
    if (rec) showModelPopup(rec, e.at || null);
    else if (e.solid && e.at) { controls.target.copy(e.at); controls.update(); requestRender(); }
  });
}

/** A map pin (screen-sized, always on top) with a letter, for the section's end points. */
const pinTextures = new Map();
function makePin(local, letter) {
  if (!pinTextures.has(letter)) {
    const c = document.createElement('canvas'); c.width = 64; c.height = 96;
    const x = c.getContext('2d');
    x.fillStyle = '#d85a30'; x.strokeStyle = '#ffffff'; x.lineWidth = 4;
    x.beginPath(); x.arc(32, 32, 26, Math.PI * 0.85, Math.PI * 0.15); x.lineTo(32, 92); x.closePath(); x.fill(); x.stroke();
    x.fillStyle = '#ffffff'; x.font = 'bold 30px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(letter, 32, 33);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    pinTextures.set(letter, t);
  }
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: pinTextures.get(letter), depthTest: false, sizeAttenuation: false }));
  sp.center.set(0.5, 0);
  sp.scale.set(0.028, 0.042, 1);
  sp.position.copy(local);
  sp.renderOrder = 1001;
  return sp;
}

/** Repeating fill patterns for section faces: hatched, cross-hatched, dotted (a light tint
 *  of the colour behind the pattern, so the face reads as one area). */
const patternCache = new Map();
function fillPattern(style, color) {
  const key = `${style}|${color}`;
  if (patternCache.has(key)) return patternCache.get(key);
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = color; x.globalAlpha = 0.28; x.fillRect(0, 0, 64, 64); x.globalAlpha = 1;
  x.strokeStyle = color; x.fillStyle = color; x.lineWidth = 5;
  const diag = (flip) => { for (let o = -64; o <= 64; o += 32) { x.beginPath(); flip ? (x.moveTo(o, 64), x.lineTo(o + 64, 0)) : (x.moveTo(o, 0), x.lineTo(o + 64, 64)); x.stroke(); } };
  if (style === 'hatch') diag(false);
  if (style === 'cross') { diag(false); diag(true); }
  if (style === 'dots') for (const [px, py] of [[16, 16], [48, 48], [48, 16], [16, 48]]) { x.beginPath(); x.arc(px, py, 5, 0, Math.PI * 2); x.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  patternCache.set(key, t);
  return t;
}

/** Context fills, surface lines and labels in the section face (Section → Fill / Label). */
let sectionInfo = '';
function buildSectionFace(a, b) {
  const S = project.section;
  sectionInfo = '';
  sectionLegend = [];
  labels.remove('section');
  const dir = new THREE.Vector3(b.x - a.x, b.y - a.y, 0).normalize();
  const n = new THREE.Vector3(-dir.y, dir.x, 0);
  const models = [...manager.models.values()].filter(r => r.object3d?.visible && r.key);
  const nSolids = sectionSolids(a, dir, n, S.flip ? -1 : 1);
  const prof = sectionProfiles(models.map(r => ({ id: r.path, meshes: r.object3d.children })), a, dir, n, 0.01);
  if (!prof) { sectionInfo = nSolids ? `${nSolids} volume solid${nSolids === 1 ? '' : 's'} cut; no visible model is cut.` : 'No visible model is cut by this section.'; return; }
  // the model recording each context's bottom: closing context {1} of another model
  const byPath = new Map(models.map(r => [r.path, r]));
  const closeOf = (r) => nameParam('{1}', r.name, project.naming, keyContext(r.group, folder?.name, r.dir));
  const lowerOf = (path) => {
    const r = byPath.get(path), c = String(r.key).split('/').pop(), t = String(r.key).split('/')[0];
    const m = models.find(o => o !== r && closeOf(o) === c && String(o.key).split('/')[0] === t && prof.z.has(o.path));
    return m ? m.path : null;
  };
  const bands = sectionBands(prof, [...prof.z.keys()], lowerOf);
  const P = (u, z, off) => new THREE.Vector3(a.x + dir.x * u + n.x * off, a.y + dir.y * u + n.y * off, z);
  const sign = S.flip ? -1 : 1;           // the kept side: fills sit a hair on it
  const ctxLabel = (path) => String(byPath.get(path).key).split('/').pop()
    + (asuKeyOf(byPath.get(path)) ? ` (${T.Unit} ${asuKeyOf(byPath.get(path)).split('*').pop()})` : '');
  const legendStyle = S.fill ? (S.fillStyle || 'solid') : 'outline';
  bands.filter(bd => bd.tris.length).forEach((bd, bi) => {
    sectionLegend.push({ path: bd.id, label: ctxLabel(bd.id), color: S.perContext ? PALETTE[bi % PALETTE.length] : (S.fillColor || '#f5d33b'),
                         style: legendStyle, thickness: bd.thickness,
                         at: bd.label ? P(bd.label.u, bd.label.z, 0) : null });
  });
  {
    const lin = [];
    const style = S.fill ? (S.fillStyle || 'solid') : 'none', opacity = S.fillOpacity ?? 0.9;
    bands.filter(bd => bd.tris.length).forEach((bd, bi) => {
      if (style === 'outline' || style === 'none') {
        // invisible face: still clickable for the context's record
        const pos = [];
        for (let i = 0; i < bd.tris.length; i += 2) { const v = P(bd.tris[i], bd.tris[i + 1], 0.0008 * sign); pos.push(v.x, v.y, v.z); }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }));
        mesh.userData.kind = 'section'; mesh.userData.modelPath = bd.id; sectionScene.add(mesh);
        return;
      }
      const pos = [], uv = [];
      for (let i = 0; i < bd.tris.length; i += 2) {
        const v = P(bd.tris[i], bd.tris[i + 1], 0.0008 * sign); pos.push(v.x, v.y, v.z);
        uv.push(bd.tris[i] / 0.1, bd.tris[i + 1] / 0.1);          // one pattern tile = 10 cm
      }
      const color = S.perContext ? PALETTE[bi % PALETTE.length] : (S.fillColor || '#f5d33b');
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
        color: style === 'solid' ? color : 0xffffff, map: style === 'solid' ? null : fillPattern(style, color),
        transparent: opacity < 1 || style !== 'solid', opacity, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      mesh.userData.kind = 'section'; mesh.userData.modelPath = bd.id; sectionScene.add(mesh);
    });
    // the band outlines: the cut surfaces (top and bottom lines of every context)
    for (const bd of bands) {
      for (const l of bd.lines) for (let i = 0; i + 3 < l.length; i += 2) {
        const p1 = P(l[i], l[i + 1], 0.0012 * sign), p2 = P(l[i + 2], l[i + 3], 0.0012 * sign);
        lin.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
      }
    }
    if (lin.length && S.fill) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(lin, 3));
      const ls = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x111111 }));
      ls.userData.kind = 'section'; ls.renderOrder = 2; sectionScene.add(ls);
    }
  }
  if (S.label) {
    // a dragged section label stays in the section face; its position belongs to this section
    const face = new THREE.Plane().setFromNormalAndCoplanarPoint(n, P(0, 0, 0.002 * sign));
    const secKey = [...S.a.slice(0, 2), ...S.b.slice(0, 2)].map(x => x.toFixed(2)).join(',');
    const items = bands.filter(bd => bd.label).sort((x, y) => y.thickness - x.thickness)
      .map(bd => labelItem(`section:${secKey}:${bd.id}`, P(bd.label.u, bd.label.z, 0.002 * sign), ctxLabel(bd.id), 'section', face));
    labels.set('section', items, true);
  }
  const shown = bands.filter(bd => bd.tris.length).length;
  sectionInfo = `${prof.z.size} model${prof.z.size === 1 ? '' : 's'} cut; ${shown} ${shown === 1 ? T.context : T.contexts} with a face in the section.`
    + (nSolids ? ` ${nSolids} volume solid${nSolids === 1 ? '' : 's'} cut.` : '');
}

/**
 * Volume solids in the section: every visible solid (saved solids layers in Analyses, and the
 * Volume tool's current result) is a closed mesh, so the vertical section plane cuts it in
 * closed outlines. Each triangle crossing the plane gives one segment (the two edges whose
 * end points lie on opposite sides); the segments are joined end to end into rings (points
 * matched to 0.1 mm), and each ring is filled (ear-cut triangulation in the section's
 * (along, height) coordinates) in the solid's own colour, with a dark outline. The area of
 * the cut is in the legend: e.g. "Volume P/35 · 0.42 m² in section".
 * Returns the number of solids cut.
 */
function sectionSolids(a, dir, n, sign) {
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, a);
  const meshes = [];
  if (volGroup.visible) volGroup.traverse(o => { if (o.isMesh && o.visible) meshes.push({ mesh: o, label: o.userData.volContext || 'volume', layer: null }); });
  for (const l of project?.solidLayers || []) {
    const g = solidRT.get(l.id)?.group; if (!g?.visible) continue;
    for (const m of g.children) if (m.isMesh && m.visible) meshes.push({ mesh: m, label: m.userData.solidItem, layer: l });
  }
  const P = (u, z, off) => new THREE.Vector3(a.x + dir.x * u + n.x * off, a.y + dir.y * u + n.y * off, z);
  const uOf = (v) => (v.x - a.x) * dir.x + (v.y - a.y) * dir.y;
  let cut = 0;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  for (const { mesh, label, layer } of meshes) {
    mesh.updateMatrixWorld();
    const pos = mesh.geometry.attributes.position, idx = mesh.geometry.index;
    const nTri = (idx ? idx.count : pos.count) / 3, segs = [];
    const vtx = (k, out) => out.fromBufferAttribute(pos, idx ? idx.getX(k) : k).applyMatrix4(mesh.matrixWorld);
    for (let t = 0; t < nTri; t++) {
      vtx(3 * t, A); vtx(3 * t + 1, B); vtx(3 * t + 2, C);
      const d = [plane.distanceToPoint(A), plane.distanceToPoint(B), plane.distanceToPoint(C)], V = [A, B, C], hit = [];
      for (let e = 0; e < 3; e++) {
        const i = e, j = (e + 1) % 3;
        if ((d[i] > 0) === (d[j] > 0)) continue;
        const k = d[i] / (d[i] - d[j]);
        const p = V[i].clone().lerp(V[j], k);
        hit.push([uOf(p), p.z]);
      }
      if (hit.length === 2) segs.push(hit);
    }
    if (!segs.length) continue;
    // join segments into rings
    const key = (q) => `${Math.round(q[0] * 1e4)},${Math.round(q[1] * 1e4)}`;
    const ends = new Map();
    segs.forEach((sg, i) => { for (const q of sg) { const k = key(q); if (!ends.has(k)) ends.set(k, []); ends.get(k).push(i); } });
    const used = new Uint8Array(segs.length), rings = [];
    for (let i0 = 0; i0 < segs.length; i0++) {
      if (used[i0]) continue;
      used[i0] = 1;
      const ring = [segs[i0][0], segs[i0][1]];
      for (;;) {
        const last = ring[ring.length - 1], next = (ends.get(key(last)) || []).find(i => !used[i]);
        if (next === undefined) break;
        used[next] = 1;
        const sg = segs[next];
        ring.push(key(sg[0]) === key(last) ? sg[1] : sg[0]);
      }
      if (ring.length >= 4 && key(ring[0]) === key(ring[ring.length - 1])) { ring.pop(); rings.push({ pts: ring, closed: true }); }
      else rings.push({ pts: ring, closed: false });
    }
    const color = '#' + (mesh.material.color?.getHexString?.() || 'f5d33b');
    let area = 0;
    const pos3 = [], lin = [];
    for (const { pts, closed } of rings) {
      for (let i = 0; i + 1 < pts.length + (closed ? 1 : 0); i++) {
        const p1 = P(pts[i][0], pts[i][1], 0.0012 * sign), p2 = P(pts[(i + 1) % pts.length][0], pts[(i + 1) % pts.length][1], 0.0012 * sign);
        lin.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
      }
      if (!closed || pts.length < 3) continue;
      const v2 = pts.map(q => new THREE.Vector2(q[0], q[1]));
      area += Math.abs(THREE.ShapeUtils.area(v2));
      for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(v2, []))
        for (const q of [pts[i], pts[j], pts[k]]) { const v = P(q[0], q[1], 0.0008 * sign); pos3.push(v.x, v.y, v.z); }
    }
    if (pos3.length) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos3, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: project.section.fillOpacity ?? 0.9, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      m.userData.kind = 'section'; sectionScene.add(m);
    }
    if (lin.length) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(lin, 3));
      const ls = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x111111 }));
      ls.userData.kind = 'section'; ls.renderOrder = 2; sectionScene.add(ls);
    }
    let cu = 0, cz = 0, cn = 0;
    for (const r of rings) for (const q of r.pts) { cu += q[0]; cz += q[1]; cn++; }
    sectionLegend.push({ path: null, solid: true, label: `Volume ${label}${layer ? ` (${layer.name})` : ''} · ${area.toFixed(2)} m² in section`,
                         color, style: 'solid', area, at: cn ? P(cu / cn, cz / cn, 0) : null });
    cut++;
  }
  return cut;
}

/** Export JPG: the current view (e.g. a section seen face-on) at twice the screen
 *  resolution, with its labels and a caption. */
function exportViewJPG() {
  const pr = renderer.getPixelRatio();
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setPixelRatio(2); renderer.setSize(w, h, false);
  renderFrame();
  const out = document.createElement('canvas');
  out.width = renderer.domElement.width; out.height = renderer.domElement.height;
  const ctx = out.getContext('2d');
  ctx.drawImage(renderer.domElement, 0, 0);
  const k = out.width / w;
  labels.drawTo(ctx, k);
  scaleBar3d.drawTo(ctx, k, out.height);
  const S = project?.section;
  const cap = [project?.name, S ? `Section A–B, ${Math.hypot(S.b[0] - S.a[0], S.b[1] - S.a[1]).toFixed(2)} m` : null,
               new Date().toISOString().slice(0, 10), project?.architecture?.attrib === false ? '' : attributionText()].filter(Boolean).join(' · ');
  ctx.font = `${Math.round(12 * k)}px system-ui, sans-serif`;
  const tw = ctx.measureText(cap).width;
  ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillRect(8 * k, out.height - 28 * k, tw + 12 * k, 20 * k);
  ctx.fillStyle = '#222'; ctx.textBaseline = 'middle'; ctx.fillText(cap, 14 * k, out.height - 18 * k);
  renderer.setPixelRatio(pr); renderer.setSize(w, h, false); requestRender();
  out.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(project?.name || 'view').replace(/[^\w-]+/g, '_')}_${S ? 'section' : 'view'}_${new Date().toISOString().slice(0, 10)}.jpg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setMsg(`Exported ${a.download}`);
  }, 'image/jpeg', 0.92);
  window.__lastExport = out;          // (tests)
}

function sectionGeometry() {
  const s = project.section;
  const a = toLocal(s.a), b = toLocal(s.b);
  const dir = new THREE.Vector3(b.x - a.x, b.y - a.y, 0).normalize();
  const n = new THREE.Vector3(-dir.y, dir.x, 0).multiplyScalar(s.flip ? -1 : 1);
  return { a, b, n };
}

/** Profiles at intervals (Section options): cut every line of a series through the visible models; returns the series profileseries.js draws. */
async function computeProfileSeries(lines) {
  const S = project.section, z0 = manager.origin[2];
  const models = [...manager.models.values()].filter(r => r.object3d?.visible && r.key);
  const ctxName = (r) => String(r.key).split('/').pop() + (asuKeyOf(r) ? ` (${T.Unit} ${asuKeyOf(r).split('*').pop()})` : '');
  const out = [];
  for (const L of lines) {
    const a = toLocal([L.a[0], L.a[1], S.a[2]]), b = toLocal([L.b[0], L.b[1], S.a[2]]);
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const dir = new THREE.Vector3(b.x - a.x, b.y - a.y, 0).normalize();
    const n = new THREE.Vector3(-dir.y, dir.x, 0);
    const prof = sectionProfiles(models.map(r => ({ id: r.path, meshes: r.object3d.children })), a, dir, n, 0.01);
    const ls = [];
    if (prof) for (const r of models) {
      const polys = polylinesOf(prof, r.path).map(p => p.map(([u, z]) => [u - (0), z + z0]));
      // keep only the part that lies on this section (u = 0..length)
      const kept = polys.map(p => p.filter(([u]) => u >= -1e-6 && u <= length + 1e-6)).filter(p => p.length > 1);
      if (kept.length) ls.push({ name: ctxName(r), polys: kept });
    }
    out.push({ label: L.label, note: L.note, length, lines: ls });
    await new Promise(r => setTimeout(r, 0));          // let the page breathe between sections
  }
  return out;
}
const profileDialog = installProfileDialog({
  toast: (m, k) => toast(m, k),
  getSection: () => project?.section,
  compute: computeProfileSeries,
  projectName: () => project?.name,
  save: (name, text, type) => downloadBytes(name, new TextEncoder().encode(text), type),
});

function viewSection() {
  const { a, b, n } = sectionGeometry();
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const len = Math.max(a.distanceTo(b), 2);
  controls.target.copy(mid);
  camera.position.copy(mid).addScaledVector(n, -len * 0.9);   // look from the removed side
  controls.update();
  scaleBar3d.update();
  requestRender();
}

function clearOverlay() {
  targetsOn = false; clearTargets();
  for (const o of [...overlay.children]) {
    if (o.userData.kind === 'annotation') { overlay.remove(o); o.geometry.dispose(); o.material.dispose(); }
  }
}

/** Rebuild measurement lines and the section clipping planes from the project. */
function restoreOverlays() {
  clearOverlay();
  syncScaleBar();   // a project has been opened or changed: the scale bar of the view follows
  for (const o of [...sectionScene.children]) { sectionScene.remove(o); o.geometry?.dispose(); if (!o.isSprite) o.material?.dispose(); else o.material.dispose(); }
  labels.remove('section');
  renderer.clippingPlanes = [];
  renderLabelControls();
  if (!project || !manager.origin) { renderBookmarks(); requestRender(); return; }
  const lineMat = () => new THREE.LineBasicMaterial({ color: 0xffd23f, depthTest: false });
  for (const m of project.measurements) {
    const g = new THREE.BufferGeometry().setFromPoints([toLocal(m.a), toLocal(m.b)]);
    const line = new THREE.Line(g, lineMat());
    line.renderOrder = 999;
    line.userData.kind = 'annotation';
    overlay.add(line);
  }
  if (project.section) {
    const { a, b, n } = sectionGeometry();
    const p1 = new THREE.Plane().setFromNormalAndCoplanarPoint(n, a);
    renderer.clippingPlanes = [p1];
    if (project.section.thickness > 0) {
      const far = a.clone().addScaledVector(n, project.section.thickness);
      renderer.clippingPlanes.push(new THREE.Plane().setFromNormalAndCoplanarPoint(n.clone().negate(), far));
    }
    if (project.section.showLine !== false) {
      const g = new THREE.BufferGeometry().setFromPoints([a, b]);
      const line = new THREE.Line(g, new THREE.LineDashedMaterial({ color: 0xd85a30, depthTest: false, dashSize: 0.1, gapSize: 0.05 }));
      line.computeLineDistances();
      line.renderOrder = 999;
      line.userData.kind = 'annotation';
      overlay.add(line);
      sectionScene.add(makePin(a, 'A'), makePin(b, 'B'));
    }
    buildSectionFace(a, b);
  }
  if (tool === 'section' && pending.length === 1) sectionScene.add(makePin(pending[0], 'A'));
  if (tool === 'measure' && pending.length === 1) sectionScene.add(makePin(pending[0], '1'));
  renderToolOptions();
  renderSectionRibbon();
  renderBookmarks();
  requestRender();
}

