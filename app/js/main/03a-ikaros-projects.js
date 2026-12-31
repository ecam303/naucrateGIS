// ---------------------------------------------------------------------------
// Projects kept in IKAROS (ikaros-mima#150): the hosted copy saves a project there, as a row of IKAROS's database,
// instead of in a folder (js/ikaros/projects.js talks to IKAROS; this part is the dialogs). Such a project is a project
// with no folder (noFolder) that carries `remote`, the row it is kept in. Save writes over that row if it is yours (or
// you are an IKAROS admin) and nobody saved it since you opened it; otherwise Save keeps your own copy. On start the
// hosted copy opens the project you chose, else the site's default, else the database's layers with no folder.
// ---------------------------------------------------------------------------
if (api.projects) { $('btn-ik-open').hidden = false; $('btn-ik-save').hidden = false; }

/** What this page keeps of a project's IKAROS row. */
function ikarosRemote(row) {
  return { uuid: row.uuid, name: row.name, description: row.description || '', scope: row.scope, siteDefault: !!row.site_default,
           mine: !!row.mine, canWrite: !!row.can_write, ownerName: row.owner_name || '', updatedAt: row.updated_at, updatedBy: row.updated_by_name || '' };
}
const ikWhen = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); };
const ikSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((n || 0) / 1024))} KB`);
/** "Ana saved this project at 14 Dec 2026, 10:00, after you opened it" (projects.js's ProjectConflict, in local time). */
const ikConflictText = (e) => (e.current ? `${e.current.updated_by_name || 'Someone'} saved this project in ${T.database} at ${ikWhen(e.current.updated_at)}, after you opened it` : e.message);
/** The project information line for a project kept in IKAROS. */
function ikarosInfoHTML(r) {
  const who = r.scope === 'shared' ? 'shared with everyone' : 'only for you';
  return `Kept in ${T.database}, ${who}${r.siteDefault ? ', the site\'s default' : ''}`
    + (r.canWrite ? '' : `. It is ${esc(r.ownerName || 'someone else')}'s: Save keeps your own copy`) + '.';
}
function ikarosHomeChanged() {
  const n = $('pi-name'); if (n) n.textContent = project.name;
  const h = $('pi-home');
  if (h) h.innerHTML = folder?.remote ? ikarosInfoHTML(folder.remote) : `No folder, not saved yet: Save keeps it in ${T.database}.`;
  document.title = `${project.name} — Naucrate GIS`;
}
/** After a save into IKAROS: the row as it is now, nothing left unsaved. */
function ikarosSaved(row) {
  folder.remote = ikarosRemote(row);
  folder.name = row.name; project.name = row.name;
  externalChange = false; dirty = false;
  lastSavedAt = row.updated_at || new Date().toISOString(); showSavedStamp();
  savePersonalView();                                   // under the project's own key from now on
  ikarosHomeChanged();
}

/** Open a project row (with its document). */
async function openIkarosRow(row) {
  if (!row?.document) throw new Error(`“${row?.name || 'the project'}” has no project in it`);
  await openFolder(noFolder(row.name, { document: { ...row.document, name: row.name }, remote: ikarosRemote(row) }));
}
async function openIkarosProject(uuid) {
  const row = await api.projects.load(uuid);
  if (!row) throw new Error(`that project is no longer in ${T.database}, or you can no longer see it`);
  await openIkarosRow(row);
}

/** The hosted copy's start: your project, else the site's, else the database's layers with no folder. */
async function startHosted() {
  if (api.projects) {
    try {
      const s = await api.projects.startProject();
      if (s) {
        await openIkarosRow(s.row);
        if (s.why === 'site') toast(`Opened “${s.row.name}”, this site's project.${s.row.can_write ? '' : ' Save keeps your own copy.'} Open from ${T.database}… for the others.`);
        return;
      }
    } catch (e) {
      console.warn('projects in IKAROS', e);
      toast(`The projects kept in ${T.database} could not be read (${e.message}): starting with a new one.`, 'warn');
    }
  }
  startWithoutFolder();
}

/** Save (Ctrl+S, autosave) for a project with no folder in the hosted copy: over its IKAROS row when that is allowed,
 *  else the Save to IKAROS dialog (a new row). A row someone else saved since this page read it is not overwritten
 *  without asking. */
async function saveToIkaros(opts = {}) {
  const r = folder.remote;
  if (!r || !r.canWrite) {
    if (opts.auto) return false;
    return openIkarosSaveDialog({ note: r ? `“${r.name}” is ${r.ownerName || 'someone else'}'s, so this saves your own copy.` : '' });
  }
  try {
    ikarosSaved(await api.projects.save(r.uuid, snapshot(), r.updatedAt));
    setMsg(`Saved in ${T.database} (${new Date().toLocaleTimeString()})`);
    return true;
  } catch (e) {
    if (e.name !== 'ProjectConflict') {
      if (opts.auto) { setMsg(`Not saved in ${T.database}: ${e.message}`); return false; }
      alertError(e); return false;
    }
    externalChange = true;
    if (opts.auto) { setMsg(`Not saved automatically: someone else saved this project in ${T.database}. Press Ctrl+S to choose what to do.`); return false; }
    if (!e.current) return openIkarosSaveDialog({ asNew: true, note: `This project is no longer in ${T.database} (deleted, or no longer shared with you): save it as a new project.` });
    if (window.confirm(`${ikConflictText(e)}.\n\nOK = overwrite their changes with yours\nCancel = leave theirs as it is and save yours as a new project`)) {
      try { ikarosSaved(await api.projects.save(r.uuid, snapshot(), null)); setMsg(`Saved in ${T.database}`); return true; } catch (e2) { alertError(e2); return false; }
    }
    return openIkarosSaveDialog({ asNew: true, note: 'Theirs stays as it is; yours is saved as a new project.' });
  }
}

// Save to IKAROS…: name, description and who sees it. For the project's own row (yours) the dialog changes those and
// saves; "Save as a new project" (and any project that is not yours, or not in IKAROS yet) makes a new row.
let ikSaveDone = null, ikSaveOk = false, ikSaveOver = false, ikStartWas = false;
function openIkarosSaveDialog({ note = '', asNew = false } = {}) {
  if (!project || !api.projects) return Promise.resolve(false);
  const r = folder?.remote;
  ikSaveOver = !!(r && r.canWrite && !asNew);
  const inFolder = folder?.kind !== 'none';
  $('ik-save-title').textContent = ikSaveOver ? `“${r.name}” in ${T.database}` : `Save to ${T.database}`;
  $('ik-save-note').textContent = note || (inFolder
    ? `A copy of this project\'s settings, layers and views. The 3D models and files stay in the folder, and this project stays a folder project: opened from ${T.database} the copy has the database layers, not the models.`
    : ikSaveOver ? 'Change the name, description or who sees it, and save.' : '');
  $('ik-name').value = ikSaveOver ? r.name : (r && !r.canWrite ? `${r.name} (my copy)` : project.name);
  $('ik-desc').value = ikSaveOver ? r.description : '';
  const scope = ikSaveOver ? r.scope : 'personal';
  document.querySelectorAll('input[name=ik-scope]').forEach((x) => { x.checked = x.value === scope; });
  $('ik-start').checked = false; ikStartWas = false;
  if (r) api.projects.myDefault().then((u) => { if (u === r.uuid) { ikStartWas = true; if (ikSaveOver) $('ik-start').checked = true; } }).catch(() => {});
  $('ik-go').textContent = ikSaveOver ? 'Save' : `Save to ${T.database}`;
  $('ik-as-new').hidden = !ikSaveOver;
  $('ik-folder').hidden = inFolder;
  $('ik-save-msg').textContent = '';
  ikSaveOk = false;
  $('ik-save-dlg').showModal(); $('ik-name').focus();
  return new Promise((done) => { ikSaveDone = done; });
}
$('ik-save-dlg').addEventListener('close', () => { const d = ikSaveDone; ikSaveDone = null; if (d) d(ikSaveOk); });
$('ik-cancel').onclick = () => $('ik-save-dlg').close();
$('ik-folder').onclick = async () => {
  ikSaveOk = await saveIntoFolder();                    // asks for the folder first, while the click still counts
  if (ikSaveOk) $('ik-save-dlg').close();
};
$('ik-as-new').onclick = () => ikarosSubmit(true);
$('ik-save-form').onsubmit = (e) => { e.preventDefault(); ikarosSubmit(false); };
async function ikarosSubmit(asNew) {
  const name = $('ik-name').value.trim();
  if (!name) { $('ik-save-msg').textContent = 'Give the project a name.'; $('ik-name').focus(); return; }
  const fields = { name, description: $('ik-desc').value.trim() || null, scope: document.querySelector('input[name=ik-scope]:checked')?.value || 'personal' };
  const r = folder.remote, over = ikSaveOver && !asNew, inFolder = folder.kind !== 'none';
  const btns = ['ik-go', 'ik-as-new', 'ik-folder'].map($); btns.forEach((b) => { b.disabled = true; });
  $('ik-save-msg').textContent = '';
  try {
    const doc = { ...snapshot(), name };
    let row;
    try {
      row = over ? await api.projects.save(r.uuid, doc, r.updatedAt, fields) : await api.projects.create({ ...fields, document: doc });
    } catch (e) {
      if (e.name !== 'ProjectConflict' || !e.current) throw e;
      if (!window.confirm(`${ikConflictText(e)}.\n\nOK = overwrite their changes with yours\nCancel = go back (Save as a new project keeps both)`)) return;
      row = await api.projects.save(r.uuid, doc, null, fields);
    }
    const start = $('ik-start').checked;
    if (start) await api.projects.setMyDefault(row.uuid).catch((e) => toast(`Saved, but not set as your start project: ${e.message}`, 'warn'));
    else if (over && ikStartWas) await api.projects.setMyDefault(null).catch(() => {});
    if (inFolder) toast(`A copy of “${row.name}” is kept in ${T.database}. This project stays in its folder.`);
    else { ikarosSaved(row); toast(over ? `Saved “${row.name}” in ${T.database}` : `“${row.name}” is kept in ${T.database}${row.scope === 'shared' ? ', shared with everyone' : ''}`); }
    ikSaveOk = true;
    $('ik-save-dlg').close();
  } catch (e) {
    $('ik-save-msg').textContent = e.message;
  } finally { btns.forEach((b) => { b.disabled = false; }); }
}
$('btn-ik-save').onclick = () => openIkarosSaveDialog();

// Open from IKAROS…: your projects, the shared ones and (for admins) everyone else's, with what can be done to each.
let ikRows = [];
async function openIkarosList() {
  $('ik-open-msg').textContent = '';
  if (!$('ik-open-dlg').open) $('ik-open-dlg').showModal();
  $('ik-list').textContent = 'Reading the list…';
  try {
    const [rows, start] = await Promise.all([api.projects.list(), api.projects.myDefault().catch(() => null)]);
    ikRows = rows || [];
    renderIkarosList(start);
  } catch (e) { $('ik-list').textContent = ''; $('ik-open-msg').textContent = `The projects could not be read: ${e.message}`; }
}
function renderIkarosList(start) {
  const g = api.projects.group(ikRows), admin = api.projects.isAdmin();
  const cur = folder?.remote?.uuid;
  const rowHTML = (r) => {
    const badges = (r.uuid === start ? '<span class="ik-badge" title="Naucrate opens this project when you start it">you start with this</span>' : '')
      + (r.site_default ? '<span class="ik-badge site" title="Naucrate opens this for everyone who has not chosen their own">site default</span>' : '');
    const who = r.mine ? (r.scope === 'shared' ? 'yours, shared with everyone' : 'yours, only for you') : `${esc(r.owner_name || 'someone')}'s${r.scope === 'shared' ? '' : ', personal'}`;
    const acts = '<button type="button" class="small-btn primary" data-act="open">Open</button>'
      + `<button type="button" class="small-btn" data-act="start">${r.uuid === start ? 'Don\'t start with it' : 'Start with it'}</button>`
      + (admin && r.scope === 'shared' ? `<button type="button" class="small-btn" data-act="site">${r.site_default ? 'Not the site default' : 'Make site default'}</button>` : '')
      + (r.can_write ? '<button type="button" class="small-btn" data-act="delete">Delete</button>' : '');
    return `<div class="ik-row${r.uuid === cur ? ' current' : ''}" data-uuid="${esc(r.uuid)}"><div class="ik-main"><span class="ik-name">${esc(r.name)}</span>${badges}`
      + `<br><span class="muted">${who} · saved ${esc(ikWhen(r.updated_at))}${r.updated_by_name ? ` by ${esc(r.updated_by_name)}` : ''} · ${ikSize(r.size_bytes)}</span>`
      + (r.description ? `<br>${esc(r.description)}` : '') + `</div><div class="ik-acts">${acts}</div></div>`;
  };
  const part = (rows, title) => (rows.length ? `<h3>${title}</h3>${rows.map(rowHTML).join('')}` : '');
  const html = part(g.mine, 'Your projects') + part(g.shared, 'Shared with everyone')
    + part(g.others, `Other people\'s personal projects (you see them as an administrator of ${T.database})`);
  $('ik-list').innerHTML = html || `<p class="muted">No projects in ${T.database} yet. Save to ${T.database}… keeps the one you have open.</p>`;
  $('ik-list').dataset.start = start || '';
}
$('ik-list').onclick = async (ev) => {
  const b = ev.target.closest('button[data-act]'); if (!b) return;
  const uuid = b.closest('[data-uuid]')?.dataset.uuid, r = ikRows.find((x) => x.uuid === uuid); if (!r) return;
  const start = $('ik-list').dataset.start || null;
  $('ik-open-msg').textContent = '';
  try {
    if (b.dataset.act === 'open') {
      if (!(await confirmDiscard())) return;
      $('ik-open-dlg').close();
      busyOn(`Reading the project from ${T.database}…`);
      try { await openIkarosProject(uuid); } finally { busyOff(); }
      return;
    }
    b.disabled = true;
    if (b.dataset.act === 'start') {
      await api.projects.setMyDefault(start === uuid ? null : uuid);
      toast(start === uuid ? 'Naucrate starts with the site\'s project again' : `Naucrate starts with “${r.name}” from now on`);
    } else if (b.dataset.act === 'site') {
      await api.projects.setSiteDefault(r.site_default ? null : uuid);
      toast(r.site_default ? `“${r.name}” is no longer the site default` : `“${r.name}” opens for everyone who has not chosen their own project`);
    } else if (b.dataset.act === 'delete') {
      if (!window.confirm(`Delete “${r.name}” from ${T.database}?${r.scope === 'shared' ? '\n\nIt is shared: nobody can open it after this.' : ''}\n\n${T.database} keeps its last version, so an administrator of ${T.database} can bring it back.`)) { b.disabled = false; return; }
      await api.projects.remove(uuid);
      if (folder?.remote?.uuid === uuid) { folder.remote = null; markDirty(); ikarosHomeChanged(); }
      toast(`“${r.name}” deleted from ${T.database}`);
    }
    await openIkarosList();
  } catch (e) { b.disabled = false; $('ik-open-msg').textContent = e.message; }
};
$('ik-open-close').onclick = $('ik-open-done').onclick = () => $('ik-open-dlg').close();
$('ik-blank').onclick = () => { $('ik-open-dlg').close(); startWithoutFolder(); };
$('btn-ik-open').onclick = $('st-ikaros').onclick = () => openIkarosList();
