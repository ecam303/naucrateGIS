// ---------------------------------------------------------------------------
// Database: status, join layer, queries
// ---------------------------------------------------------------------------
// Database login box. The password goes only to the local server (127.0.0.1), which keeps
// it for this run, or saves it encrypted for this Windows account when "Remember" is ticked.
// It is never written into the project or config.toml, and never sent back to the page.
let loginSkipped = false;
async function openLogin(reason) {
  const dlg = $('login-dlg');
  if (dlg.open) return;
  let info;
  try { info = await api.loginInfo(); } catch { return; }
  if (!info.enabled) { setMsg(`No database: ${info.reason}`); return; }
  // Settings of the server: open (and empty) until a database is set up; otherwise folded away behind its name.
  $('login-server').textContent = info.configured ? `${info.dbname} on ${info.host}:${info.port}  (change)` : 'Server, port and database name (fill these in)';
  $('login-host').value = info.configured ? info.host : ''; $('login-port').value = info.port || 5432; $('login-db').value = info.dbname || '';
  $('login-ssl').value = info.sslmode || '';
  $('login-conn').open = !info.configured;
  $('login-useconfig').hidden = !info.from_box;
    $('login-user').value = info.user || '';
  $('login-pass').value = '';
  $('login-remember').checked = !!info.saved;
  $('login-remember').disabled = !info.can_save;
  $('login-remember-note').textContent = info.can_save
    ? `Saved encrypted: ${info.can_save}, outside the project.` : 'This computer has no safe place to save it; you will be asked each time.';
  $('login-forget').hidden = !info.saved;
  const wrong = reason && /password|authentication/i.test(reason) && !/no password/i.test(reason);
  $('login-msg').textContent = wrong ? 'The saved or configured login was refused. Please sign in again.' : '';
  dlg.showModal();
  (!info.configured ? $('login-host') : info.user ? $('login-pass') : $('login-user')).focus();
}
$('login-form').onsubmit = async (e) => {
  e.preventDefault();
  const go = $('login-go'); go.disabled = true; $('login-msg').textContent = 'Connecting…';
  try {
    const r = await api.login({ user: $('login-user').value, password: $('login-pass').value, remember: $('login-remember').checked,
      host: $('login-host').value, port: $('login-port').value, dbname: $('login-db').value, sslmode: $('login-ssl').value });
    if (!r.ok) {
      $('login-msg').textContent = /password|authentication/i.test(r.reason || '')
        ? 'Wrong user name or password.' : `Could not connect: ${r.reason}. Check the server address, port and database name, and that you are on the right network (VPN).`;
      if (!/password|authentication/i.test(r.reason || '')) $('login-conn').open = true;
      return;
    }
    $('login-pass').value = '';
    $('login-dlg').close();
    toast(r.saved ? 'Connected; login saved on this computer' : 'Connected to the database');
    await initDatabase();
  } catch (err) { $('login-msg').textContent = err.message; $('login-conn').open = true; }
  finally { go.disabled = false; }
};
$('login-useconfig').onclick = async (e) => {
  e.preventDefault();
  await api.login({ use_config: true });
  $('login-dlg').close(); toast('Back to the settings in config.toml');
  loginSkipped = false; initDatabase();
};
$('login-skip').onclick = () => { loginSkipped = true; $('login-pass').value = ''; $('login-dlg').close(); setMsg('Working without the database: Database → Database login… connects later.'); };
$('login-forget').onclick = async (e) => {
  e.preventDefault();
  await api.login({ forget: true });
  $('login-forget').hidden = true; $('login-remember').checked = false;
  $('login-msg').textContent = 'The saved login was deleted from this computer.';
};
$('db-login-btn').onclick = () => { loginSkipped = false; openLogin(); };
// The hosted copy (IKAROS, ikaros-mima#100): signed in through Ikaros before the page started, reading its API. The
// database login, describing tables, the offline copy, updates and the set-up kit are the desktop version's.
if (api.hosted) for (const id of ['db-login-btn', 'db-describe', 'off-box', 'upd-box', 'kit-box', 'st-kit']) { const el = $(id); if (el) el.hidden = true; }
installDescribe({ button: $('db-describe'), toast, words: { html: wordsFormHTML, fill: fillWordsForm, save: (id) => saveProjectWords(id), shown: () => !!project }, onSaved: async () => {
  await initDatabase();
  // the described contexts become the layer the models are joined to (their names are read by the rule that came with the description)
  if (project && dbLayers.some(l => l.name === 'contexts') && dbDefaults?.join_layer === 'contexts') {
    if (project.isNew) { project.defaultsApplied = false; applyProjectDefaults(); }
    project.joinLayer = 'contexts'; project.joinField = dbDefaults.join_field || 'model_key';
    renderJoinSelect(); markDirty();
  }
} });
$('db-use').onclick = () => { project.database = 'server'; markDirty(); logChange('database connected', 'project now uses the database'); loginSkipped = false; initDatabase().then(() => { if (document.getElementById('db-status').textContent === 'no database') openLogin(); }); };


// ---- Offline copy (Database panel): what the layers say, kept on this computer (server: snapshot.py)
const fmtWhen = (t) => t ? new Date(t * 1000).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'earlier';
async function refreshOffline() {
  const st = $('off-state'); if (!st) return;
  try {
    const i = await api.snapshot();
    $('off-use').checked = !!i.working_offline; $('off-use').disabled = !i.exists; $('off-del').hidden = !i.exists;
    st.textContent = i.exists ? `· made ${fmtWhen(i.taken)}, ${fmtNum(i.layer_answers)} layers, ${(i.bytes / 1048576).toFixed(1)} MB${i.reachable === 'offline' ? ' · server not reachable' : ''}` : '· none yet';
  } catch { st.textContent = ''; }
}
$('off-make').onclick = async () => {
  const b = $('off-make'), m = $('off-msg'); b.disabled = true; m.textContent = 'Reading every layer from the server…';
  try {
    const r = await api.snapshotDo({ action: 'make', srid: project?.noCrs ? 'none' : (project?.crs || undefined) });
    m.textContent = `Done: ${fmtNum(r.answers)} answers kept in ${r.seconds} s.${r.errors?.length ? ` ${r.errors.length} could not be read (e.g. ${r.errors[0]}).` : ''} From now on, what you look at while connected is added to the copy.`;
    toast('Offline copy made', 'ok');
  } catch (e) { m.textContent = e.message; toast(e.message, 'bad'); }
  finally { b.disabled = false; refreshOffline(); }
};
$('off-use').onchange = async (e) => {
  try { await api.snapshotDo({ action: 'offline', on: e.target.checked }); await initDatabase(); }
  catch (err) { e.target.checked = !e.target.checked; toast(err.message, 'bad'); }
  refreshOffline();
};
$('off-del').onclick = async () => {
  if (!window.confirm('Delete the offline copy from this computer? The database itself is not touched.')) return;
  try { await api.snapshotDo({ action: 'delete' }); $('off-msg').textContent = ''; toast('Offline copy deleted', 'ok'); } catch (e) { toast(e.message, 'bad'); }
  refreshOffline();
};

// Layers added from the list of database tables (Project → Tables → In the database). The server keeps them on this
// computer (layers.local.json); the project keeps the same short description (project.dbAdded: schema, table, geometry
// column, label), so a colleague who opens the project on the same database gets them too: they are registered again here.
async function registerProjectDbLayers() {
  const want = (project?.dbAdded || []).filter(d => d?.schema && d?.table && !dbLayers.some(l => l.name === d.name));
  let n = 0;
  for (const d of want) {
    try { const r = await api.dbTableLayer({ schema: d.schema, table: d.table, geom: d.geom, label: d.label, name: d.name }); if (r.name !== d.name) d.name = r.name; n++; }
    catch (e) { console.warn(`Layer "${d.label || d.table}" of this project is not in this database: ${e.message}`); }
  }
  return n > 0;
}
/** After a layer was added to or removed from the server's list: read the list again and make / drop its entry in Layers. */
async function dbLayersChanged({ show = null, removed = null, def = null } = {}) {
  if (removed && project) {
    project.dbAdded = (project.dbAdded || []).filter(d => d.name !== removed);
    for (const q of project.queries.filter(q => !q.local && q.layer === removed)) { disposeRuntime(queryRuntime.get(q.id)); queryRuntime.delete(q.id); }
    project.queries = project.queries.filter(q => q.local || q.layer !== removed);
    if (project.labels?.layers) delete project.labels.layers[`db_${removed}`];
    logChange('database layer removed', removed);
  }
  if (def && project && !(project.dbAdded ||= []).some(d => d.name === def.name)) { project.dbAdded.push(def); logChange('database layer added', `${def.label} (${def.schema}.${def.table})`); }
  dbLayers = await api.layers();
  refreshQueryLayers();
  ensureDatabaseLayers();
  const q = show && project?.queries.find(x => x.auto && x.layer === show);
  if (q) { q.visible = true; await runQuery(q); }
  markDirty(); renderQueries(); renderJoinSelect(); requestRender();
}

async function initDatabase() {
  const pill = $('db-status');
  if (project?.database === 'none') { updateDbPanel(); return; }
  $('db-use').hidden = true;
  try {
    // after Close project, or a closed tab / window, the server is disconnected: connect again
    try { await api.connect(); } catch { /* an older server without connect: nothing to do */ }
    const h = await api.health();
    if (!h.connected) {
      if (h.unconfigured) { pill.textContent = 'no database'; pill.className = 'pill'; pill.title = h.reason || ''; return; }   // nothing set up yet: not an error
      pill.textContent = h.login ? 'not signed in' : 'offline'; pill.className = 'pill bad'; pill.title = h.reason || '';
      // no password yet, or a wrong one: ask in the browser (no PowerShell needed)
      if (h.login && !loginSkipped) openLogin(h.reason);
      return;
    }
    pill.textContent = h.offline ? `offline copy · ${fmtWhen(h.taken)}` : h.hosted ? `${h.db}${h.user ? ` · ${h.user}` : ''}` : `${h.db} · PostGIS ${h.postgis || '–'}`;
    dbSrid = h.srid || 0;
    if (h.offline) toast(`The server cannot be reached: showing the offline copy made ${fmtWhen(h.taken)}. Nothing can be changed.`, 'warn');
    // config.toml without [layers]: the layers were read from the database itself; say what was found
    pill.title = h.layers_from && h.layers_from !== 'config' ? `Layers: ${h.layers_note}` : '';
    if (h.layers_from === 'database' && !h.layers && !dbNoLayersTold) { dbNoLayersTold = true; toast(`Connected, but ${h.layers_note}.`, 'warn'); }
    api.loginInfo().then(i => { dbLoginUser = i?.user || ''; }).catch(() => {});
    pill.className = h.offline ? 'pill warn' : 'pill ok';
    dbLayers = await api.layers();
    if (await registerProjectDbLayers()) dbLayers = await api.layers();
    try { dbDefaults = await api.defaults(); } catch { dbDefaults = null; }
    refreshQueryLayers();
    // A project opened before the database answered still gets its defaults now.
    const a = applyProjectDefaults(), b = ensureDatabaseLayers();
    if (a || b) { renderNaming(); await rerunQueries(); }
    renderJoinSelect();
    loadDbTrenches();
    loadTrenchList();
    loadBulkSources();
    refreshOffline();
  } catch (e) {
    pill.textContent = 'server unreachable'; pill.className = 'pill bad'; pill.title = e.message;
  }
}

// Join: which DB table describes each model, and which of its columns holds the
// values the OBJ files are named after. In the Keros CIF the table key is a uuid,
// so the match column is usually a code/identifier column, chosen here explicitly.
const JOIN_FIELD_GUESSES = ['model_key', 'identifier', 'context_id', 'context', 'code', 'name', 'label', 'number'];
function guessField(fields, wanted) {
  for (const w of wanted) { const f = fields.find(x => x.toLowerCase() === w); if (f) return f; }
  return null;
}
function joinLayerDef() { return dbLayers.find(l => l.name === project?.joinLayer) || null; }

function renderJoinSelect() {
  const sel = $('join-layer'), fsel = $('join-field');
  if (!dbLayers.length) {
    sel.innerHTML = '<option value="">(no database)</option>';
    fsel.innerHTML = '';
    return;
  }
  if (project && !joinLayerDef()) {
    // Default: first attribute-only layer (e.g. contexts), else the first layer.
    project.joinLayer = (dbLayers.find(l => !l.geom) || dbLayers[0]).name;
    project.joinField = null;
  }
  sel.innerHTML = dbLayers.map(l =>
    `<option value="${esc(l.name)}" ${project?.joinLayer === l.name ? 'selected' : ''}>${esc(l.label)}</option>`).join('');
  const join = joinLayerDef();
  const fields = join?.fields || [];
  if (project && join && !fields.includes(project.joinField)) {
    project.joinField = guessField(fields, JOIN_FIELD_GUESSES) || join.id;
  }
  fsel.innerHTML = fields.map(f =>
    `<option ${project?.joinField === f ? 'selected' : ''}>${esc(f)}</option>`).join('');
  renderLinkSelect();
}
$('join-layer').onchange = (e) => {
  if (!project) return;
  project.joinLayer = e.target.value; project.joinField = null;
  renderJoinSelect(); markDirty(); rerunQueries();
};
$('join-field').onchange = (e) => {
  if (!project) return;
  project.joinField = e.target.value; markDirty(); rerunQueries();
};

const OPS = ['=', '!=', '<', '<=', '>', '>=', 'contains', 'in', 'is null', 'not null'];
/** The layer list of the query form: database layers, then the library tables (a table can be asked questions too). */
function refreshQueryLayers() {
  const cur = $('q-layer').value, tb = project?.tables || [];
  $('q-layer').innerHTML = dbLayers.map(l => `<option value="${esc(l.name)}">${esc(l.label)}</option>`).join('')
    + (tb.length ? `<optgroup label="Tables (spreadsheets)">${tb.map(t => `<option value="tbl:${esc(t.id)}">${esc(t.name)}</option>`).join('')}</optgroup>` : '');
  if ([...$('q-layer').options].some(o => o.value === cur)) $('q-layer').value = cur;
  else $('q-layer').onchange();
}
const isTableLayer = (v) => String(v || '').startsWith('tbl:');
const tableOfLayer = (v) => project?.tables?.find(t => `tbl:${t.id}` === v) || null;
/** Columns a condition can use: the layer's own, plus those of a table joined to it (worked out in the browser). */
const queryFields = (layerName) => { const base = dbLayers.find(l => l.name === layerName)?.fields || [], extra = queryRuntime.get(`db_${layerName}`)?.joinAdded || []; return { base, extra }; };
$('q-layer').onchange = () => {
  const tbl = isTableLayer($('q-layer').value);
  for (const o of $('q-mode').options) o.disabled = tbl && ['layer', 'points'].includes(o.value);
  if (tbl && ['layer', 'points'].includes($('q-mode').value)) $('q-mode').value = 'highlight';
  if (!tbl && $('q-mode').value === '') $('q-mode').value = 'layer';
  $('q-conditions').innerHTML = ''; addConditionRow(); renderLinkSelect();
};
$('q-mode').onchange = () => renderLinkSelect();
$('q-add-cond').onclick = () => addConditionRow();

/** "Filter/Highlight models" from another layer (e.g. artefacts) needs the column of
 *  that layer whose values equal the join column (e.g. artefact.context -> identifier). */
function renderLinkSelect() {
  const layer = dbLayers.find(l => l.name === $('q-layer').value);
  const show = ['filter', 'highlight'].includes($('q-mode').value) && layer && layer.name !== project?.joinLayer;
  $('q-link-wrap').hidden = !show;
  if (!show) return;
  const fields = layer.fields || [];
  // Prefer columns named after contexts: a generic name shared with the join column
  // (e.g. 'identifier') is usually the row's OWN code (the find number), not the link.
  const guess = guessField(fields, ['context_key', 'context', 'context_id', 'context_identifier', 'context_code',
                                    'context_uuid', project?.joinField].filter(Boolean)) || fields[0];
  $('q-link').innerHTML = fields.map(f => `<option ${f === guess ? 'selected' : ''}>${esc(f)}</option>`).join('');
}

function addConditionRow() {
  const tblDef = tableOfLayer($('q-layer').value);
  const layer = tblDef ? { name: $('q-layer').value, fields: tblDef.columns.map(c => c.name), table: tblDef } : dbLayers.find(l => l.name === $('q-layer').value);
  if (!layer) return;
  const xf = tblDef ? { extra: [] } : queryFields(layer.name);
  const row = document.createElement('div');
  row.className = 'cond';
  const listId = `dl-${Math.random().toString(36).slice(2)}`;
  const first = !$('q-conditions').querySelector('.cond');
  row.innerHTML = `${first ? '' : '<select class="j" title="How this condition joins the one above"><option value="and">AND</option><option value="or">OR</option></select>'}
    <select class="f">${(layer.fields || []).map(f => `<option>${esc(f)}</option>`).join('')}${xf.extra.length ? `<optgroup label="From the joined table">${xf.extra.map(f => `<option>${esc(f)}</option>`).join('')}</optgroup>` : ''}</select>
    <select class="op">${OPS.map(o => `<option>${esc(o)}</option>`).join('')}</select>
    <input class="v" list="${listId}" placeholder="value"><datalist id="${listId}"></datalist>
    <button title="Remove">×</button>`;
  const fillValues = async () => {
    try {
      const fld = row.querySelector('.f').value;
      if (layer.table) { const i = layer.table.columns.findIndex(c => c.name === fld); row.querySelector('datalist').innerHTML = [...new Set(layer.table.rows.map(r => String(r[i] ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).slice(0, 300).map(v => `<option value="${esc(v)}">`).join(''); return; }
      if (xf.extra.includes(fld)) { const rt = queryRuntime.get(`db_${layer.name}`); row.querySelector('datalist').innerHTML = [...new Set((rt?.features || []).map(f => String(f.properties?.[fld] ?? '').trim()).filter(Boolean))].slice(0, 300).map(v => `<option value="${esc(v)}">`).join(''); return; }
      const vals = await api.values(layer.name, fld);
      row.querySelector('datalist').innerHTML = vals.map(v => `<option value="${esc(v)}">`).join('');
    } catch { /* suggestions are optional */ }
  };
  row.querySelector('.f').onchange = fillValues;
  row.querySelector('button').onclick = () => {
    row.remove();
    const top = $('q-conditions').querySelector('.cond .j');           // first row has no AND/OR
    if (top && top.closest('.cond') === $('q-conditions').querySelector('.cond')) top.remove();
  };
  $('q-conditions').appendChild(row);
  fillValues();
}

$('q-run').onclick = async () => {
  if (!project) { $('q-error').textContent = 'Open a project first.'; return; }
  const conditions = [...$('q-conditions').querySelectorAll('.cond')].map(r => ({
    join: r.querySelector('.j')?.value || 'and',
    field: r.querySelector('.f').value, op: r.querySelector('.op').value, value: r.querySelector('.v').value,
  })).filter(c => c.op.includes('null') || c.value !== '');
  const layer = $('q-layer').value;
  if (isTableLayer(layer) && ['layer', 'points'].includes($('q-mode').value)) { $('q-error').textContent = 'A table has no shapes of its own: choose Filter models or Highlight models, or join the table to a layer first (Data → Tables…).'; return; }
  if (!isTableLayer(layer) && $('q-mode').value !== 'layer' && conditions.some(c => queryFields(layer).extra.includes(c.field))) { $('q-error').textContent = 'Columns of a joined table can be used when filtering the layer itself ("Only matching features"), or ask the table directly: choose it in the Layer list.'; return; }
  if ($('q-mode').value === 'layer') return applyLayerFilter(layer, conditions);
  const q = {
    id: `q${Date.now().toString(36)}`, layer, conditions,
    name: $('q-name').value.trim() || `${layerDef(layer)?.label || tableOfLayer(layer)?.name || layer}: ${condText(conditions) || 'all'}`,
    mode: $('q-mode').value, color: $('q-color').value, visible: true, size: 0.04,
    linkField: $('q-link-wrap').hidden ? null : $('q-link').value,
  };
  $('q-error').textContent = '';
  $('q-run').disabled = true;
  try {
    await runQuery(q);
    const rt = queryRuntime.get(q.id);
    if (rt.error) throw new Error(rt.error);
    project.queries.push(q);
    markDirty();
    renderQueries();
    applyModelQueries();
  } catch (e) {
    disposeRuntime(queryRuntime.get(q.id));
    queryRuntime.delete(q.id);
    $('q-error').textContent = e.message;
  } finally { $('q-run').disabled = false; }
};

/** "trench = P AND asu contains 2" */
function condText(conds) {
  return (conds || []).map((c, i) => `${i ? ` ${(c.join || 'and').toUpperCase()} ` : ''}${c.field} ${c.op}${c.op.includes('null') ? '' : ` ${c.value}`}`).join('');
}

/** Definition query (as in ArcGIS Pro): the database layer itself shows only the
 *  matching features until the filter is cleared. */
async function applyLayerFilter(layer, conditions) {
  const q = project.queries.find(x => x.auto && x.layer === layer);
  if (!q) { $('q-error').textContent = `${layer} is not in the Database layers list`; return; }
  $('q-error').textContent = '';
  $('q-run').disabled = true;
  const before = q.conditions;
  q.conditions = conditions;
  q.visible = true;
  try {
    disposeRuntime(queryRuntime.get(q.id)); queryRuntime.delete(q.id);
    renderQueries();
    await runQuery(q);
    const rt = queryRuntime.get(q.id);
    if (rt.error) throw new Error(rt.error);
    if (q.style && q.style.mode !== 'single') { classify(q.style, rt.features.map(f => f.properties)); buildFeatures(q); }   // keeps each class's colour, picture and tick
    markDirty();
    if (project.bulk?.length) rebuildBulkLayers(false);
    setMsg(`${q.name}: ${rt.features.length} matching feature(s)`);
  } catch (e) {
    q.conditions = before;
    $('q-error').textContent = e.message;
  } finally { $('q-run').disabled = false; renderQueries(); requestRender(); }
}
async function clearLayerFilter(q) {
  q.conditions = [];
  disposeRuntime(queryRuntime.get(q.id)); queryRuntime.delete(q.id);
  if (q.visible) await runQuery(q);
  const rt2 = queryRuntime.get(q.id);
  if (q.style && q.style.mode !== 'single' && rt2) { classify(q.style, rt2.features.map(f => f.properties)); buildFeatures(q); }
  markDirty(); renderQueries(); requestRender();
}

function disposeRuntime(rt) {
  if (!rt) return;
  if (rt.queryId) labels.remove(`layer:${rt.queryId}`);
  if (rt.mesh) { for (const c of rt.mesh.children) c.material.dispose(); overlay.remove(rt.mesh); rt.mesh.material.dispose(); rt.mesh = null; }
  if (rt.lines) { overlay.remove(rt.lines); rt.lines.geometry.dispose(); rt.lines.material.dispose(); rt.lines = null; }
  if (rt.fill) { overlay.remove(rt.fill); rt.fill.geometry.dispose(); rt.fill.material.dispose(); rt.fill = null; }
}

/** A library table joined to a database layer by key: its columns are added to the features in memory each time the layer is read, so symbology,
 *  labels, pop-ups and the attribute table can use them. Shapes without a row stay (empty fields). Nothing is written to the database. */
function applyTableJoin(q, features, rt) {
  const t = project.tables?.find(x => x.id === q.tableJoin.tableId);
  if (!t) { rt.joinNote = 'The joined table is no longer in the project.'; return; }
  try {
    const plan = planJoin(features, q.tableJoin.keys, t, t.key), taken = new Set([...(layerDef(q.layer)?.fields || []), ...features.slice(0, 300).flatMap(f => Object.keys(f.properties || {}))]);
    const r = applyJoin(features, t, plan, [...taken]);
    rt.joinAdded = r.added; rt.joinTypes = r.types; rt.joinNote = describePlan(plan, features.length, t.name, t.rows.length);
  } catch (e) { rt.joinNote = `Table join: ${e.message}`; }
}
async function runQuery(q) {
  disposeRuntime(queryRuntime.get(q.id));
  const rt = { features: [], local: [], mesh: null, lines: null, keyField: null, error: null };
  queryRuntime.set(q.id, rt);
  try {
    if (isTableLayer(q.layer)) {                                       // a library table: which models belong to its matching rows
      const t = tableOfLayer(q.layer); if (!t) throw new Error('The table of this query is no longer in the project.');
      const rows = tableRowsMatching(t, q.conditions || []);
      rt.keys = modelKeysFor(t, rows, [...manager.models.values()].map(r => r.key)); rt.keyField = '(table)'; rt.tableRows = rows.length;
      requestRender(); return;
    }
    // a shapefile layer: its features are kept in the project, no database involved
    const dbCols = new Set(layerDef(q.layer)?.fields || []), clientSide = !q.local && q.tableJoin && (q.conditions || []).some(c => !dbCols.has(c.field));
    const fc = q.local ? { features: (project.localLayers?.[q.id]?.features || []), truncated: false }
                       : await api.features(q.layer, clientSide ? [] : q.conditions, project.crs);       // conditions on a joined table's columns are applied below, in the browser
    if (q.local && !fc.features.length) throw new Error('this shapefile layer has no features saved in the project: add the shapefile again');
    rt.centre0 = centreOfFeatures(fc.features);                       // of the ORIGINAL numbers (turning is about it)
    if (!q.local && q.tableJoin) applyTableJoin(q, fc.features, rt);      // columns of a library table, used like database columns (not stored in the database)
    if (clientSide) fc.features = fc.features.filter(f => testConditions(q.conditions, fld => f.properties?.[fld]));
    if (q.xform) fc.features = applyToFeatures(fc.features, makeXform(q.xform, projCrs()));
    rt.features = fc.features;
    rt.truncated = fc.truncated;
    if (q.mode === 'points') {
      if (!fc.features.some(f => f.geometry)) {
        throw new Error('No geometry in these rows: use "Filter models" or "Highlight models".');
      }
      buildFeatures(q);
    } else {
      const join = joinLayerDef();
      if (!join) throw new Error('Choose a model join layer first.');
      rt.keyField = q.layer === join.name ? project.joinField : q.linkField;
      if (!rt.keyField) throw new Error('Choose the column that links this layer to the models.');
      rt.keys = new Set(fc.features.map(f => f.properties[rt.keyField]).filter(v => v != null).map(String));
    }
  } catch (e) { rt.error = e.message; }
  requestRender();
}

// ---- feature geometry → GPU objects -----------------------------------------
// Point / MultiPoint          → instanced spheres (one draw call for tens of thousands)
// (Multi)LineString / Polygon → one LineSegments object (outlines; rings drawn closed)
// Coordinates are converted to the local frame in float64 before float32 upload.
function flatten(geom, onPoint, onLine) {
  if (!geom) return;
  const c = geom.coordinates;
  switch (geom.type) {
    case 'Point': onPoint(c); break;
    case 'MultiPoint': c.forEach(onPoint); break;
    case 'LineString': onLine(c); break;
    case 'MultiLineString': c.forEach(onLine); break;
    case 'Polygon': c.forEach(onLine); break;
    case 'MultiPolygon': c.forEach(poly => poly.forEach(onLine)); break;
    case 'GeometryCollection': geom.geometries.forEach(g => flatten(g, onPoint, onLine)); break;
  }
}

const sphere = new THREE.IcosahedronGeometry(1, 1);
const diamond = new THREE.OctahedronGeometry(1, 0);     // finds at an estimated position
/** estimate_xy (config.toml): finds recorded WITHOUT coordinates (typically sieve finds)
 *  are placed at a random point inside their ASU polygon (else their context polygon), just
 *  below its surface, so they can still be seen and counted where they came from. The point is
 *  random but repeatable (seeded by the find's id), drawn as a diamond, and the pop-up
 *  says ESTIMATED. The ASU / context polygon layers are loaded (not shown) if needed. */
function estimatePositions(q, rt, xyEst, [ox, oy, oz], flatXY = new Map()) {
  const missing = rt.features.filter(f => {
    let n = 0; flatten(f.geometry, () => n++, l => { n += l.length; });
    return !n;
  });
  for (const f of rt.features) if (f.properties) delete f.properties.xy_estimated;
  if (!missing.length) return;
  const sources = [['asus', 'asu_uuid', T.Unit, 'asu'], ['context_polygons', 'context_uuid', 'context', 'context_key']];
  const index = new Map();
  let waiting = false;
  for (const [layer] of sources) {
    const sq = project.queries.find(x => x.auto && x.layer === layer);
    if (!sq || !layerDef(layer)) continue;
    const srt = queryRuntime.get(sq.id);
    if (!srt) {                             // load the polygons once (stay hidden), then redo this layer
      waiting = true;
      if (!pendingEstimate.has(sq.id)) {
        pendingEstimate.add(sq.id);
        runQuery(sq).then(() => { pendingEstimate.delete(sq.id); renderQueries(); if (queryRuntime.get(q.id)) buildFeatures(q); });
      }
      continue;
    }
    if (!srt.polys) continue;
    const m = new Map();
    srt.features.forEach((sf, fi) => { if (srt.polys[fi]?.length) m.set(String(sf.id), srt.polys[fi]); });
    index.set(layer, m);
  }
  const inRing = (x, y, r) => {
    let inside = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  const seeded = (str) => { let h = 2166136261; for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; }; };
  let placed = 0, none = 0;
  const below = q.size || 0.04;
  for (const f of missing) {
    const p = f.properties || (f.properties = {});
    let polys = null, what = '';
    for (const [layer, key, label, name] of sources) {
      const ps = p[key] && index.get(layer)?.get(String(p[key]));
      if (ps) { polys = ps; what = `${label} ${p[layer === 'asus' ? 'asu' : 'context'] ?? p[name] ?? ''}`.trim(); break; }
    }
    if (!polys) {
      none++;
      p.xy_estimated = waiting ? 'not placed yet: loading the ' + T.unit + ` and ${T.context} polygons…`
        : 'none: no coordinates recorded, and its ' + T.unit + ` / ${T.context} has no polygon to place it in, so it is not drawn`;
      continue;
    }
    const rnd = seeded(String(f.id ?? p.uuid ?? p.identifier));
    // pick a polygon part by size, then a random point inside it (outer ring, not in holes)
    const area = (r) => Math.abs(r.reduce((s2, c, i) => { const d = r[(i + 1) % r.length]; return s2 + c[0] * d[1] - d[0] * c[1]; }, 0) / 2);
    const total = polys.reduce((s2, pp) => s2 + area(pp.rings[0]), 0);
    let pick = rnd() * total, part = polys[0];
    for (const pp of polys) { pick -= area(pp.rings[0]); if (pick <= 0) { part = pp; break; } }
    const r0 = part.rings[0];
    const xs = r0.map(c => c[0]), ys = r0.map(c => c[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    let pt = null;
    for (let k = 0; k < 300 && !pt; k++) {
      const x = x0 + rnd() * (x1 - x0), y = y0 + rnd() * (y1 - y0);
      if (inRing(x, y, r0) && !part.rings.slice(1).some(h => inRing(x, y, h))) pt = [x, y];
    }
    pt ||= [xs.reduce((a, b) => a + b, 0) / xs.length, ys.reduce((a, b) => a + b, 0) / ys.length];
    // the polygon's own surface (draped, or its 3D outline); a 2D outline (all Z = 0) has no
    // height to give, so the height is estimated like that of a find without Z
    const flat = !part.draped && r0.every(c => Math.abs(c[2] + oz) < 1e-6);
    const z = part.zAt ? part.zAt(pt[0], pt[1]) : r0.reduce((s2, c) => s2 + c[2], 0) / r0.length;
    // just BELOW the surface (by one point size): the diamond's tip sticks out of the
    // context it came from, so it reads as a find from within that deposit
    xyEst.set(f, [pt[0] + ox, pt[1] + oy, (isFinite(z) ? z : 0) - below + oz]);
    if (flat) flatXY.set(f, [pt[0] + ox, pt[1] + oy]);
    p.xy_estimated = `ESTIMATE: no coordinates were recorded (e.g. a sieve ${T.find}); placed at a random point inside ${what}, just below its surface`;
    placed++;
  }
  rt.estimatedXY = { placed, none };
}
const pendingEstimate = new Set();

/** estimate_z (config.toml): finds recorded without a height (Z empty or 0) get one from
 *  where they came from, in this order:
 *   1. the surface of their context's 3D model under the find (visible models only);
 *   2. the median height of the finds of the same ASU that have a recorded height;
 *   3. the median height of the finds of the same context;
 *   4. (rough) the median height of the finds of the same trench.
 *  The reason is written into the feature's z_estimated attribute, which the pop-up shows
 *  as a note. Without any source, the find stays at its recorded height (the note says so). */
function estimateHeights(rt, def, zEst, [ox, oy, oz], extra = new Map()) {
  // extra: finds placed by estimatePositions inside a polygon WITHOUT heights: [E, N] -> a height is wanted
  const by = def.estimate_z_by || 'context_key';
  const ptsOf = (f) => { if (extra.has(f)) return [[...extra.get(f), 0]];
    const a = []; flatten(f.geometry, p => a.push(p), l => l.forEach(p => a.push(p))); return a; };
  const asuK = (p) => (p.asu != null && p.asu !== '' ? `${p.trench}|${p.asu}` : null);
  const ctxK = (p) => (p[by] != null && p[by] !== '' ? String(p[by]) : null);
  const missing = [], byAsu = new Map(), byCtx = new Map(), byTrench = new Map();
  for (const f of rt.features) {
    const ps = ptsOf(f);
    if (!ps.length) continue;
    const zs = ps.map(p => p[2]).filter(z => z);
    const pr = f.properties || (f.properties = {});
    delete pr.z_estimated;
    if (!zs.length) { missing.push(f); continue; }
    const z = zs.reduce((a, b) => a + b, 0) / zs.length;
    for (const [m, k] of [[byAsu, asuK(pr)], [byCtx, ctxK(pr)], [byTrench, pr.trench ? String(pr.trench) : null]]) {
      if (!k) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(z);
    }
  }
  if (!missing.length) return;
  const median = (a) => { const v = [...a].sort((x, y) => x - y), n = v.length; return n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2; };
  const surf = new Map();                 // context key -> height map of its visible model(s)
  for (const key of new Set(missing.map(f => ctxK(f.properties)).filter(Boolean))) {
    const meshes = [];
    for (const r of manager.models.values()) if (r.key === key && r.object3d?.visible) meshes.push(...r.object3d.children);
    if (!meshes.length) continue;
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const f of missing) {
      if (ctxK(f.properties) !== key) continue;
      for (const p of ptsOf(f)) {
        b.minX = Math.min(b.minX, p[0] - ox - 0.1); b.maxX = Math.max(b.maxX, p[0] - ox + 0.1);
        b.minY = Math.min(b.minY, p[1] - oy - 0.1); b.maxY = Math.max(b.maxY, p[1] - oy + 0.1);
      }
    }
    const s = heightSampler(renderer, scene, meshes, b);
    if (s) surf.set(key, s);
  }
  for (const f of missing) {
    const pr = f.properties, ps = ptsOf(f);
    const x = ps.reduce((t, p) => t + p[0], 0) / ps.length, y = ps.reduce((t, p) => t + p[1], 0) / ps.length;
    const ck = ctxK(pr), ak = asuK(pr);
    let z = null, how = '';
    const hit = ck && surf.has(ck) ? surf.get(ck).sample(x - ox, y - oy) : null;
    if (hit != null) { z = hit + oz; how = `on the surface of the 3D model of ${T.context} ${ck}`; }
    else if (ak && byAsu.get(ak)?.length) {
      const a = byAsu.get(ak); z = median(a);
      how = `median height of ${a.length} ${a.length > 1 ? T.finds : T.find} with a recorded height in ${T.unit} ${pr.asu}`;
    } else if (ck && byCtx.get(ck)?.length) {
      const a = byCtx.get(ck); z = median(a);
      how = `median height of ${a.length} ${a.length > 1 ? T.finds : T.find} with a recorded height in ${T.context} ${ck}`;
    } else if (pr.trench && byTrench.get(String(pr.trench))?.length) {
      const a = byTrench.get(String(pr.trench)); z = median(a);
      how = `no ${T.unit} or ${T.context} to go by: median height of the ${a.length} ${T.finds} with a recorded height in trench ${pr.trench} (rough)`;
    }
    if (z != null) { zEst.set(f, z); pr.z_estimated = `${z.toFixed(2)} m, ${how}`; }
    else pr.z_estimated = `not possible: no height recorded, and no model or other ${T.find} of its ${T.context}, ` + T.unit + ' or trench has a height';
  }
}

const pictureTextures = new Map();                   // data URL -> THREE.Texture (shared by layers)
function pictureTexture(url) {
  if (!pictureTextures.has(url)) {
    const t = new THREE.TextureLoader().load(url, () => requestRender());
    t.colorSpace = THREE.SRGBColorSpace;
    pictureTextures.set(url, t);
  }
  return pictureTextures.get(url);
}
/** Rebuild every flat layer (after Settings → Drape changed, or a DEM was shown / hidden / replaced). */
let redrapeTimer = null;
function redrapeFlatLayers() {
  clearTimeout(redrapeTimer);
  redrapeTimer = setTimeout(() => {
    if (!project) return;
    for (const q of project.queries) { const rt = queryRuntime.get(q.id); if (rt?.flatLayer || q.local) buildFeatures(q); }
    if (project.bulk?.length) rebuildBulkLayers(false);
  }, 250);
}
/** The DEM meshes of the rasters switched on (Raster tab), and of DEMs switched off that a shown picture lies on: a
 *  surface to drape on where no model covers the spot. A DEM drawn from IKAROS's tiles (10c) has its Detail mesh hidden;
 *  it is still the one draped on (see drapeSampler). */
function demMeshes() {
  const out = [], rs = project?.rasters || [];
  // a DEM that is switched off still shapes the ground while a shown picture lies on it: outlines drape on it as the
  // picture does (they lay flat while the picture kept its relief)
  const under = new Set(rs.filter(r => r.visible !== false && r.onDem).map(r => r.onDem));
  for (const r of rs) { const m = rasterRT.get(r.id); if (m?.mesh && m.data?.kind === 'dem' && (r.visible !== false || under.has(r.id))) out.push(m.mesh); }
  return out;
}
/** Height sampler for draping: the models first (the excavated surface, which can lie BELOW an older
 *  DEM), the DEM where no model covers the spot. Returns the same { sample, median } as heightSampler. */
function drapeSampler(modelMeshes, bounds) {
  const ms = heightSampler(renderer, scene, modelMeshes, bounds);
  const dm = settings.drapeDem !== false ? demMeshes() : [];
  // heightSampler reads only meshes that are shown: a Detail mesh hidden under its tiles is shown while it is sampled
  // (the next frame's syncRasterTiles hides it again)
  const under = dm.filter((m) => !m.visible);
  under.forEach((m) => { m.visible = true; });
  const ds = dm.length ? heightSampler(renderer, scene, dm, bounds, 0.05, 1024) : null;
  under.forEach((m) => { m.visible = false; });
  if (!ds) return ms;
  if (!ms) return ds;
  return { sample: (x, y) => ms.sample(x, y) ?? ds.sample(x, y), median: ms.median, resolution: ms.resolution };
}
/** The radius of a point marker, in metres. Normally the layer's own size. A layer with screenSize (pixels) keeps its
 *  markers the same size on screen: the radius is that many pixels at the marker's distance from the eye, so sites spread
 *  over hundreds of kilometres can be seen from far out and do not swell into blobs close up. */
function markerSize(q, p) {
  if (!q.screenSize) return q.size;
  const h = renderer.domElement.clientHeight || 800, d = camera.position.distanceTo(p);
  return Math.max(1e-4, q.screenSize * 2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / h);
}
function rescaleScreenMarkers() {
  const m = new THREE.Matrix4(); let any = false;
  for (const q of project?.queries || []) {
    if (!q.screenSize) continue;
    const mesh = queryRuntime.get(q.id)?.mesh, sc = mesh?.userData.screen; if (!sc || !mesh.visible) continue;
    sc.pts.forEach((p, i) => { const sz = markerSize(q, p); m.makeScale(sz, sz, sz).setPosition(p); mesh.setMatrixAt(i, m); });
    mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); any = true;
  }
  if (any) requestRender();
}
function buildFeatures(q) {
  const rt = queryRuntime.get(q.id);
  if (!rt || q.mode !== 'points') return;
  disposeRuntime(rt);
  applyGeomEdits(q, rt);                 // polygons corrected in Edit → Edit geometry
  if (!manager.origin) {              // nothing loaded yet: the first coordinate defines the origin
    // Prefer a coordinate with a real height: 2D layers (ASUs, Z = 0) would otherwise put
    // the origin at sea level, metres away from the site.
    let first = null, first3d = null;
    for (const f of rt.features) {
      flatten(f.geometry, p => { first = first || p; if (p[2]) first3d = first3d || p; },
              l => { first = first || l[0]; const c = l.find(v => v[2]); if (c) first3d = first3d || c; });
      if (first3d) break;
    }
    first = first3d || first;
    if (!first) return;
    manager.origin = [Math.round(first[0] / 100) * 100, Math.round(first[1] / 100) * 100, Math.floor(first[2] || 0)];
    manager.dispatchEvent(new Event('origin'));
    return;                            // the origin handler rebuilds every feature layer
  }
  const [ox, oy, oz] = manager.origin;
  const def = q.local ? { drape: true, ...(q.drapeBy ? { drape_by: q.drapeBy } : {}) } : (layerDef(q.layer) || {});   // a 2D shapefile (no Z) is draped onto the models

  // single_point: a find stored as a MultiPoint (several recorded positions) is drawn as
  // ONE point at the 3D average of its positions, so each find is one clickable dot.
  const zEst = new Map();             // feature -> estimated height (estimate_z, below)
  const withZ = (g, z) => g.type === 'Point' ? { type: 'Point', coordinates: [g.coordinates[0], g.coordinates[1], z] }
    : g.type === 'MultiPoint' ? { type: 'MultiPoint', coordinates: g.coordinates.map(c => [c[0], c[1], z]) } : g;
  const xyEst = new Map();            // feature -> [E, N, Z] estimated position (estimate_xy, below)
  const geomOf = (f) => (xyEst.has(f) ? { type: 'Point', coordinates: xyEst.get(f) }
    : zEst.has(f) && f.geometry ? withZ(geomOf0(f), zEst.get(f)) : geomOf0(f));
  const geomOf0 = (f) => {
    const g = f.geometry;
    if (def.single_point && g?.type === 'MultiPoint' && g.coordinates.length) {
      const n = g.coordinates.length, m = [0, 0, 0];
      for (const c of g.coordinates) { m[0] += c[0]; m[1] += c[1]; m[2] += c[2] || 0; }
      return { type: 'Point', coordinates: m.map(v => v / n) };
    }
    return g;
  };

  // drape: 2D geometries (all Z = 0, e.g. ASU polygons) take their height from the top
  // surface of the visible models (height map, see drape.js). Lifted 2 cm so outlines
  // are not hidden inside the surface they lie on.
  let zOf = (p) => (p[2] || 0) - oz;
  rt.draped = false;
  const keyOfF = (f) => def.drape_by ? String(f.properties?.[def.drape_by] ?? '') : '';
  const samplersByKey = new Map();
  // Flat (no Z) layers are draped when the layer asks for it in config.toml (drape = true), or for
  // every flat layer when Settings → "Drape flat layers" is on (display only: no height is saved).
  const wantDrape = def.drape || (settings.drapeFlat !== false && !def.estimate_xy);
  // Per feature: a feature with no Z (all heights 0) is draped; one with its own Z keeps it, so a
  // layer where only SOME trenches lack Z still drapes those onto the models / the DEM.
  const isFlatF = (f) => {
    let flat = true;
    flatten(f.geometry, p => { if (p[2]) flat = false; }, l => { if (l.some(c => c[2])) flat = false; });
    return flat;
  };
  const flatFeats = new Set(rt.features.filter(isFlatF));
  if (wantDrape && flatFeats.size) {
    rt.flatLayer = true;                      // redraped when the visible models / the DEM change (below)
    // drape_by: each feature drapes onto the models whose join key equals its value in
    // that column (an ASU onto its own context's opening surface), so outlines don't
    // climb onto walls or later deposits. Features without a matching visible model use
    // all visible models. One height map is built per distinct key (usually few).
    const keyOf = keyOfF;
    const meshesFor = (key) => {
      if (!key) return manager.pickables;
      const own = [];
      for (const r of manager.models.values()) {
        if (r.key === key && r.object3d?.visible) own.push(...r.object3d.children);
      }
      return own.length ? own : manager.pickables;
    };
    const samplers = samplersByKey;           // key -> { sampler, fallback }
    for (const key of new Set(rt.features.map(keyOf))) {
      const feats = rt.features.filter(f => flatFeats.has(f) && keyOf(f) === key);
      if (!feats.length) continue;
      const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      const grow = (c) => { b.minX = Math.min(b.minX, c[0] - ox); b.maxX = Math.max(b.maxX, c[0] - ox);
                            b.minY = Math.min(b.minY, c[1] - oy); b.maxY = Math.max(b.maxY, c[1] - oy); };
      feats.forEach(f => flatten(f.geometry, grow, l => l.forEach(grow)));
      const sampler = isFinite(b.minX) ? drapeSampler(meshesFor(key), b) : null;
      if (!sampler) continue;
      // Fallback for vertices beyond the model's edge: the median height of the model
      // surface under this key's features (not of the polygon corners, which may all lie
      // off the model).
      samplers.set(key, { sampler, fallback: sampler.median });
    }
    if (samplers.size) {
      rt.draped = true;
      let current = null, last = null, curFlat = true;        // set per feature below
      rt.setDrapeKey = (f) => { current = samplers.get(keyOf(f)) || samplers.values().next().value; last = null; curFlat = flatFeats.has(f); };
      // Off the model, an outline continues level from the last height it had on the
      // model (no vertical steps at the model's edge); before any hit, the median is used.
      zOf = (p) => {
        if (!curFlat) return (p[2] || 0) - oz;       // this feature has its own heights
        const z = current.sampler.sample(p[0] - ox, p[1] - oy);
        if (z !== null) last = z;
        return (z ?? last ?? current.fallback) + 0.02;
      };
    } else {
      zOf = () => 0;                          // no models visible yet: site origin height for now
    }
  }

  const flatXY = new Map();           // estimated positions in polygons without heights
  if (def.estimate_xy) estimatePositions(q, rt, xyEst, [ox, oy, oz], flatXY);
  if (def.estimate_z || flatXY.size) estimateHeights(rt, def, zEst, [ox, oy, oz], flatXY);
  for (const f of flatXY.keys()) {
    const z = zEst.get(f);
    if (z != null) { xyEst.get(f)[2] = z - (q.size || 0.04); f.properties.xy_estimated += `; height ${f.properties.z_estimated}`; }
    zEst.delete(f);
    delete f.properties.z_estimated;
  }

  // Per-feature height function for fills and dots (see fills.js): the feature's own
  // height map when draped, else the mean height of its outline.
  const zAtFor = (f, ring) => {
    if (rt.draped && flatFeats.has(f)) {
      const s = samplersByKey.get(keyOfF(f)) || samplersByKey.values().next().value;
      return (x, y) => s.sampler.sample(x, y) ?? s.fallback;
    }
    // not draped: the plane that best fits the outline's corners (least squares), so a
    // sloping polygon is filled on its slope, not flat at its mean height
    const pts3 = ring.map(p => [p[0] - ox, p[1] - oy, (p[2] || 0) - oz]);
    const n = pts3.length || 1;
    const mx = pts3.reduce((t, p) => t + p[0], 0) / n, my = pts3.reduce((t, p) => t + p[1], 0) / n,
          mz = pts3.reduce((t, p) => t + p[2], 0) / n;
    let sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0;
    for (const [x, y, z] of pts3) {
      const dx = x - mx, dy = y - my, dz = z - mz;
      sxx += dx * dx; sxy += dx * dy; syy += dy * dy; sxz += dx * dz; syz += dy * dz;
    }
    const det = sxx * syy - sxy * sxy;
    if (Math.abs(det) < 1e-9) return () => mz;
    const a = (sxz * syy - syz * sxy) / det, b = (syz * sxx - sxz * sxy) / det;
    return (x, y) => mz + a * (x - mx) + b * (y - my);
  };

  // Colour of each feature from the layer's symbology (null = its class is switched off).
  const style = styleOf(q);
  if (style.mode !== 'single' && !style.classes.length) classify(style, rt.features.map(f => f.properties));
  const colOf = rt.features.map(f => (trenchHidden(f.properties?.trench) || guideHides(f) || timeHides(f) ? null : colorOf(style, f.properties, q.color)));
  const opacity = style.opacity ?? 1;

  // Draped lines are densified to a vertex every 10 cm, so an outline follows the
  // surface between its corners instead of cutting straight through bumps (where it
  // would be hidden, and could not be clicked).
  const STEP = rt.draped ? 0.10 : Infinity;
  const pts = [], ptFeat = [], segs = [], segFeat = [], segCol = [];
  rt.polys = rt.features.map(() => null);
  const draw3dOnly = false, allPts = [], allFeat = [];
  const tmp = new THREE.Color();
  rt.features.forEach((f, fi) => {
    if (rt.draped) rt.setDrapeKey(f);
    const g = geomOf(f);
    // polygon rings in the local frame, for fills / bulk finds / dots: kept for EVERY
    // feature, also when its class or trench is switched off (bulk finds draw on them)
    const polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
    if (polys.length) {
      rt.polys[fi] = polys.filter(p => p[0]?.length >= 3).map(p => ({
        rings: p.map(r => r.map(c => [c[0] - ox, c[1] - oy, (c[2] || 0) - oz])), zAt: zAtFor(f, p[0]),
        draped: rt.draped && flatFeats.has(f) }));
    }
    if (g && !draw3dOnly) flatten(g, (p) => { allPts.push(new THREE.Vector3(p[0] - ox, p[1] - oy, zOf(p))); allFeat.push(fi); }, () => {});   // every find, for analyses (not only those shown)
    if (!colOf[fi]) return;                        // class or trench switched off
    tmp.set(colOf[fi]);
    flatten(g,
      (p) => { pts.push(new THREE.Vector3(p[0] - ox, p[1] - oy, zOf(p))); ptFeat.push(fi); },
      (line) => {
        for (let i = 0; i + 1 < line.length; i++) {
          const a = line[i], b = line[i + 1];
          const n = Math.min(500, Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP)));
          let prev = a;
          for (let k = 1; k <= n; k++) {
            const t = k / n;
            const c = k === n ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (a[2] || 0) + ((b[2] || 0) - (a[2] || 0)) * t];
            segs.push(prev[0] - ox, prev[1] - oy, zOf(prev), c[0] - ox, c[1] - oy, zOf(c));
            segCol.push(tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b);
            segFeat.push(fi);
            prev = c;
          }
        }
      });
  });
  const material = (Mat, extra = {}) => new Mat({ transparent: opacity < 1, opacity, ...extra });
  if (pts.length) {
    // estimated positions (no coordinates recorded) are drawn as diamonds, not spheres
    const isEst = (i) => xyEst.has(rt.features[ptFeat[i]]);
    // picture symbols (Symbology → Picture…): drawn as image points instead of spheres, also for
    // finds at an ESTIMATED position (they used to stay diamonds); those pictures are drawn a
    // little fainter so an estimate is still recognisable, and the pop-up says ESTIMATE.
    const picOf = (i) => imageOf(style, rt.features[ptFeat[i]].properties);
    const pics = new Map();                              // image (+ estimated flag) -> [point index]
    pts.forEach((_, i) => { const im = picOf(i); if (im) { const k = `${isEst(i) ? 'e' : 'n'}|${im}`; if (!pics.has(k)) pics.set(k, []); pics.get(k).push(i); } });
    const normal = pts.map((_, i) => i).filter(i => !isEst(i) && !picOf(i)), est = pts.map((_, i) => i).filter(i => isEst(i) && !picOf(i));
    const mesh = new THREE.InstancedMesh(sphere, material(THREE.MeshLambertMaterial), normal.length);
    const m = new THREE.Matrix4();
    if (q.screenSize) mesh.userData.screen = { px: q.screenSize, pts: normal.map(pi => pts[pi]) };      // resized as the view moves (rescaleScreenMarkers)
    normal.forEach((pi, i) => {
      const sz = markerSize(q, pts[pi]);
      m.makeScale(sz, sz, sz).setPosition(pts[pi]); mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, tmp.set(colOf[ptFeat[pi]]));
    });
    if (est.length) {
      const dm = new THREE.InstancedMesh(diamond, material(THREE.MeshLambertMaterial), est.length);
      est.forEach((pi, i) => {
        m.makeScale(q.size * 1.5, q.size * 1.5, q.size * 2.2).setPosition(pts[pi]); dm.setMatrixAt(i, m);
        dm.setColorAt(i, tmp.set(colOf[ptFeat[pi]]));
      });
      dm.computeBoundingSphere();
      dm.userData.estimated = true;
      mesh.add(dm);
    }
    for (const [key, idx] of pics) {
      const estPic = key.startsWith('e|'), im = key.slice(2);
      // one Points object per picture: a camera-facing image the size of ~3 spheres
      // (sizeAttenuation: it shrinks with distance like the spheres do)
      const g = new THREE.BufferGeometry().setFromPoints(idx.map(i => pts[i]));
      const pm = new THREE.Points(g, new THREE.PointsMaterial({ map: pictureTexture(im), size: q.size * 6, sizeAttenuation: true,
        transparent: true, alphaTest: 0.35, opacity: estPic ? opacity * 0.6 : opacity, depthWrite: true }));
      pm.userData.picture = true; if (estPic) pm.userData.estimated = true;
      mesh.add(pm);
    }
    mesh.computeBoundingSphere();
    mesh.visible = q.visible;
    mesh.userData.queryId = q.id;
    rt.mesh = mesh;
    overlay.add(mesh);
  }
  rt.local = pts;
  rt.pointFeatures = ptFeat.map(i => rt.features[i]);
  rt.allLocal = allPts; rt.allPointFeatures = allFeat.map(i => rt.features[i]);
  if (segs.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(segCol, 3));
    g.computeBoundingSphere();
    const lines = new THREE.LineSegments(g, material(THREE.LineBasicMaterial, { vertexColors: true }));
    lines.visible = q.visible;
    lines.userData.queryId = q.id;
    rt.lines = lines;
    rt.segLocal = new Float64Array(segs);
    rt.segFeatures = segFeat.map(i => rt.features[i]);
    overlay.add(lines);
  }
  // Optional polygon fill (Symbology → Fill polygons). While dividing a model the guide polygons
  // are always filled (semi-transparent, so the surface being cut stays visible underneath).
  if (style.fill || divideGuide) {
    const items = [], itemFeat = [];
    rt.polys.forEach((ps, fi) => colOf[fi] && ps?.forEach(poly => { items.push({ poly, color: colOf[fi] }); itemFeat.push(fi); }));
    const fill = buildFillMesh(items, { opacity: divideGuide ? 0.4 : Math.min(0.85, opacity * 0.4), draped: rt.draped });
    if (fill) {
      fill.visible = q.visible;
      fill.userData.featureOf = (tri) => rt.features[itemFeat[fill.userData.triItem[tri]]];
      rt.fill = fill;
      overlay.add(fill);
    }
  }
  rt.queryId = q.id;
  updateLayerLabels(q);
  applyLayerOrder();
  renderLegend(q);
}

