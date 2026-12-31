// ---------------------------------------------------------------------------
// Pop-ups
// ---------------------------------------------------------------------------
// Layout of every pop-up (as in ArcGIS Pro): title, record links, "Open context" button,
// related sections (photos, finds) and finally the attribute table.
// Clicking a model shows its context; clicking a find or ASU shows that record, and
// "Open context …" shows the context in a second panel beside it.
$('popup-close').onclick = () => { $('popup').hidden = true; $('popup2').hidden = true; manager.setTint(null); setIkTint(null); };
$('popup2-close').onclick = () => { $('popup2').hidden = true; };

const HIDDEN_FIELDS = new Set(['__ambiguous']);
function fmtValue(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);      // jsonb / arrays
  return String(v);
}
/** A value in a pop-up table: a web address or a DOI becomes a link that opens in a new tab; everything else is plain text. */
function valueHTML(v) {
  const t = fmtValue(v), href = typeof v === 'string' ? lsRefLink(v) : null;
  return href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(t)}</a>` : esc(t);
}
function table(obj) {
  return '<table>' + Object.entries(obj).filter(([k]) => !HIDDEN_FIELDS.has(k)).map(([k, v]) =>
    `<tr><td>${esc(k)}</td><td>${valueHTML(v)}</td></tr>`).join('') + '</table>';
}
const layerDef = (name) => dbLayers.find(l => l.name === name) || null;
/** Columns a layer can be classified / labelled by: the database layer's, or a shapefile's own. */
/** Every column the layer has: those of its definition plus any seen in the loaded records, so a column added to the
 *  layer's query shows up in Symbology and Labels without further setup. */
const fieldsOf = (q) => {
  const base = q.local ? (q.fields || []) : (layerDef(q.layer)?.fields || []), extra = new Set();
  for (const f of (queryRuntime.get(q.id)?.features || []).slice(0, 300)) for (const k of Object.keys(f.properties || {})) extra.add(k);
  return [...new Set([...base, ...extra])];
};

/** Related lookups for a pop-up kind: 'model' (a clicked model) or 'record'. */
const relatedFor = (def, where) =>
  (def?.related || []).map((r, i) => ({ r, i })).filter(({ r }) => (r.show_in || ['model', 'record']).includes(where));

/** One database record as a pop-up block:
 *    sticky head (title + "Open context" button), links, related photos/finds,
 *    the attribute table, and (for finds and ASUs) a short summary of their context.
 *  where: 'model' (clicked model) or 'record' (find / ASU / context panel) selects
 *  which related lookups are shown (show_in in config.toml).
 *  opts.kind: small label above the title ("ASU", "Context"); opts.contextInfo: false
 *  leaves out the context summary (used when the context follows anyway). */
function recordBlockHTML(def, rec, fallbackTitle, where = 'record', opts = {}) {
  const title = popupTitle(def?.popup, rec, fallbackTitle);
  const link = def?.context_link;
  const ctxValue = link && rec[link.from];
  const hasCtx = ctxValue != null && ctxValue !== '';
  const ctxLabel = hasCtx ? (renderTemplate(link.label || `Open ${T.context}`, rec) || `Open ${T.context}`) : '';
  const ctxBtn = hasCtx && opts.contextInfo !== false
    ? `<button class="pp-ctx small-btn" data-layer="${esc(link.layer)}" data-field="${esc(link.field || '')}"
         data-value="${esc(ctxValue)}">${esc(ctxLabel)}</button>` : '';
  const relBox = ({ r, i }) => `<div class="pp-related" data-i="${i}"><h3>${esc(r.label)}</h3><div class="muted small">Loading…</div></div>`;
  const related = relatedFor(def, where).filter(x => !x.r.after).map(relBox).join('');
  const relatedAfter = relatedFor(def, where).filter(x => x.r.after).map(relBox).join('');   // e.g. finds collected
  const method = rec.link_method === 'location'
    ? `<div class="pp-note">${T.Context} found from the ${T.find}'s position (it has no ` + T.unit + ' in the database).</div>'
    : rec.link_method === 'none' ? '<div class="pp-note error">No ' + T.unit + ` or ${T.context} linked to this record.</div>` : '';
  const zNote = rec.xy_estimated ? `<div class="pp-note xyest">◆ Position ${esc(rec.xy_estimated)}</div>`
    : rec.z_estimated ? `<div class="pp-note zest">Height (Z) estimated: ${esc(rec.z_estimated)}</div>` : '';
  const objModel = rec.uuid && objectsByFind.get(String(rec.uuid));
  const objBtn = objModel && opts.kind !== 'Object model'
    ? `<button class="small-btn pp-obj" data-name="${esc(objModel.name)}" title="This ${T.find} has a 3D model of the object">View 3D object</button>` : '';
  const ctxInfo = hasCtx && opts.contextInfo !== false
    ? `<div class="pp-ctxinfo" data-layer="${esc(link.layer)}" data-field="${esc(link.field || '')}" data-value="${esc(ctxValue)}">
         <h3>${T.Context}</h3><div class="muted small">Loading…</div></div>` : '';
  return `<div class="pp-block">
    <div class="pp-head">${opts.kind ? `<div class="pp-kind">${esc(opts.kind)}</div>` : ''}<h4>${esc(title)}</h4>${ctxBtn}${objBtn}</div>
    ${rec.__ambiguous ? `<div class="error small">${esc(rec.__ambiguous)}</div>` : ''}
    ${method}${zNote}${popupExtrasHTML(def?.popup, rec)}${related}${regPhotosBox(def, rec)}
    <h3>${esc(def?.label || 'Attributes')}</h3>${table(rec)}${relatedAfter}${ctxInfo}</div>`;
}

/** Fill the related placeholders, context summaries and buttons inside `container`. */
/** modelRec: the clicked model (model pop-ups), whose name supplies lookup parameters
 *  such as the closing context ("43B_61A" -> close = 43) for surface photos. */
function activateRecordBlock(container, def, rec, modelRec = null) {
  fillRegPhotos(container);                 // photos kept as files, from the photo register (20a)
  container.querySelectorAll('.pp-ctx').forEach(b => {
    b.onclick = () => openContextPanel(b.dataset.layer, b.dataset.field || null, b.dataset.value);
  });
  container.querySelectorAll('.pp-obj').forEach(b => {
    b.onclick = () => { showTab('objects'); openObject(b.dataset.name); };
  });
  container.querySelectorAll('.pp-related').forEach(async (el) => {
    if (el.dataset.done) return;
    el.dataset.done = '1';
    const r = def.related[+el.dataset.i];
    const value = rec[r.by];
    if (value === null || value === undefined) { el.innerHTML = relatedHTML(r, []); return; }
    const extra = {};
    if (modelRec) {
      for (const [k, tpl] of Object.entries(r.params || {})) {
        extra[k] = nameParam(tpl, modelRec.name, project.naming,
                             keyContext(modelRec.group, folder?.name, modelRec.dir));
      }
    }
    try { el.innerHTML = relatedHTML(r, await api.related(def.name, r.name, value, extra)); }
    catch (e) { el.innerHTML = `<h3>${esc(r.label)}</h3><div class="error small">${esc(e.message)}</div>`; }
  });
  // Context summary under a find / ASU: its title, description and dates, and a button
  // for the full context (photos, finds) in the second panel.
  container.querySelectorAll('.pp-ctxinfo').forEach(async (el) => {
    if (el.dataset.done) return;
    el.dataset.done = '1';
    const cdef = layerDef(el.dataset.layer);
    try {
      const c = await api.record(el.dataset.layer, el.dataset.value, el.dataset.field || cdef?.id);
      const keep = ['trench', 'identifier', 'context', 'opened', 'closed', 'excavation_period', 'phase', 'status'];
      const small = Object.fromEntries(Object.entries(c).filter(([k, v]) => keep.includes(k) && v !== null && v !== ''));
      el.innerHTML = `<h3>${T.Context}</h3><div><b>${esc(popupTitle(cdef?.popup, c, `${T.Context} ${el.dataset.value}`))}</b></div>
        ${c.description ? `<div class="desc">${esc(c.description)}</div>` : ''}${table(small)}
        <button class="small-btn pp-ctx2">Open full ${T.context} (photos, ${T.finds})</button>`;
      el.querySelector('.pp-ctx2').onclick = () => openContextPanel(el.dataset.layer, el.dataset.field || null, el.dataset.value);
    } catch (e) {
      el.innerHTML = `<h3>${T.Context}</h3><div class="muted small">${T.Context} record not found (${esc(e.message)}).</div>`;
    }
  });
}

/** The ASU a model records, from its name: "P_67asu2b_68asu2a" -> "P/68*2" (rule from
 *  config.toml asu_template). Empty for ordinary context models. */
function asuKeyOf(rec) {
  const a = project?.asuLink;
  if (!a?.template || !layerDef(a.layer)) return '';
  const k = nameParam(a.template, rec.name, project.naming, keyContext(rec.group, folder?.name, rec.dir));
  return k && !k.endsWith('*') && !k.includes('/*') ? k : '';
}

/** The model row last clicked (in Contents or in the 3D view) stays highlighted, so you can see which one you are working on. */
let selModelPath = null;
/** Models picked together in the list (Shift+click a range, Ctrl+click one more): ticking one of them ticks them all. */
const rowSel = new Set();
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && rowSel.size && !document.activeElement?.matches?.('input[type=text],input[type=search],input[type=number],textarea,select')) { rowSel.clear(); paintRowSel(); } });
const paintRowSel = () => document.querySelectorAll('#layer-tree .mdl').forEach(el => el.classList.toggle('msel', rowSel.has(el.dataset.path)));
function highlightModelRow(path) {
  selModelPath = path;
  manager.setTint(path);
  setIkTint(null);                                 // a tiled model's tint (10d) goes when a model from disk is chosen
  document.querySelectorAll('#layer-tree .mdl.sel').forEach(el => el.classList.remove('sel'));
  const row = [...document.querySelectorAll('#layer-tree .mdl')].find(el => el.dataset.path === path);
  if (row) { row.classList.add('sel'); row.scrollIntoView({ block: 'nearest' }); }
}
/** "Reproject / fix position": tell the viewer how the OBJ files of a folder are written, with a check of where they would land.
 *  The folder's models are loaded again with the choice; nothing in the files changes. */
// A point-pick / known-point alignment is a move applied ON TOP of how the file was placed, so changing the folder's placement would carry
// the aligned model away from where it was aligned. Before a folder-wide change, each aligned model is pinned to the folder settings it was aligned under.
function pinAlignedModels(g) {
  let n = 0;
  for (const p of g.paths) {
    const r = manager.models.get(p);
    if (!r || r.fix || !project.transforms?.[p]) continue;
    r.fix = { assumeCrs: g.assumeCrs || null, prjText: g.prjText || '', prjName: g.prjName || '', swapXY: !!g.swapXY, upAxis: g.upAxis || 'auto', offset: g.offset || null };
    n++;
  }
  return n;
}
/** The models a placement tool acts on: the highlighted models of the list when `rec` is one of them, otherwise `rec` alone.
 *  A whole folder is never redone because it was "the folder of" something: only what is highlighted. */
function placementTargets(rec) {
  const hl = [...rowSel].filter(p => manager.models.get(p));
  return hl.length > 1 && rowSel.has(rec.path) ? hl : [rec.path];
}
/** What is highlighted now: the Shift/Ctrl selection of the list, or the one model last clicked. */
const highlightedModels = () => { const hl = [...rowSel].filter(p => manager.models.get(p)); return hl.length ? hl : (selModelPath && manager.models.get(selModelPath) ? [selModelPath] : []); };
function openReprojectDialog(rec, targetPaths = null) {
  document.getElementById('rp-modal')?.remove();
  const g = manager.groups.get(rec.group); if (!g) return;
  const targets = (Array.isArray(targetPaths) && targetPaths.length ? targetPaths : placementTargets(rec)).filter(p => manager.models.get(p));
  const single = true, many = targets.length > 1;                // always model by model; `single` keeps the one-model code paths below
  const o = manager.origin || [0, 0, 0], raw = rec.rawBox;
  const el = document.createElement('div'); el.id = 'rp-modal'; el.className = 'rp-modal';
  const crsOpts = [['', "no projection: use the project's own coordinate system"], [2100, 'GGRS87 / Greek Grid (EPSG:2100)'], [32634, 'WGS 84 / UTM 34N (EPSG:32634)'], [32635, 'WGS 84 / UTM 35N (EPSG:32635)'], [32636, 'WGS 84 / UTM 36N (EPSG:32636)']];
  const base = rec.fix ? rec.fix : g;                             // the settings the boxes start from
  const off = base.offset || [0, 0, 0];
  el.innerHTML = `<div class="rp-box" role="dialog" aria-label="Reproject / fix position">
    <h3>Reproject / fix position</h3>
    <div class="muted small">${many
      ? `For the <b>${targets.length} highlighted models</b> only (${esc(targets.slice(0, 3).map(p => manager.models.get(p).name).join(', '))}${targets.length > 3 ? ', …' : ''}). Nothing else in their folders is changed. The files are not changed: they are read again with these settings.`
      : `For <b>this model only</b>: <b>${esc(rec.name)}</b>. The other models of its folder are not changed. The file is not changed: it is read again with these settings.`}${targets.some(p => manager.models.get(p).fix) ? ' <button id="rp-back" class="small-btn" type="button">Back to the folder\'s settings</button>' : ''}
      ${many ? '' : '<br>To change several, highlight them in the list first (Shift/Ctrl-click) and open this again.'}</div>
    <div class="small rp-raw">${raw ? `As written in <b>${esc(rec.name)}</b>: X ${fmtNum(Math.round(raw[0][0]))} to ${fmtNum(Math.round(raw[1][0]))} · Y ${fmtNum(Math.round(raw[0][1]))} to ${fmtNum(Math.round(raw[1][1]))} · Z ${fmtNum(Math.round(raw[0][2] * 100) / 100)} to ${fmtNum(Math.round(raw[1][2] * 100) / 100)}` : 'Load the model first to see its coordinates.'}<br>Site origin of the project: E ${fmtNum(o[0])} · N ${fmtNum(o[1])} (project grid EPSG:${projCrs()}).</div>
    <label class="block small">The file's coordinates are in <select id="rp-crs">${crsOpts.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')}<option value="x">another EPSG code…</option></select>
      <input id="rp-crs-x" type="number" placeholder="EPSG" style="width:6em" hidden></label>
    <div class="small rp-prj">Or use your own <b>.prj</b> file for ${many ? 'these models' : 'this model'}: <button id="rp-prj" class="small-btn" type="button">Choose .prj…</button>
      <span id="rp-prj-name" class="muted"></span> <button id="rp-prj-clear" class="small-btn" type="button" hidden>Clear</button>
      <input id="rp-prj-file" type="file" accept=".prj,.txt" hidden><div id="rp-prj-msg" class="bad-text"></div>
      <div class="muted">It wins over any .prj beside the files and over the choice above. It is saved in the project.</div></div>
    <label class="block small">Axes <select id="rp-swap"><option value="0">X = Easting, Y = Northing (normal)</option><option value="1">X = Northing, Y = Easting (swapped)</option></select></label>
    <label class="block small">Up axis <select id="rp-up"><option value="auto">Auto (ArcGIS exports are Y-up)</option><option value="z">Z up</option><option value="y">Y up</option></select></label>
    <div class="small">Offset added afterwards (m): <input id="rp-e" type="number" step="any" value="${off[0]}" style="width:8em" placeholder="E"> <input id="rp-n" type="number" step="any" value="${off[1]}" style="width:8em" placeholder="N"> <input id="rp-z" type="number" step="any" value="${off[2]}" style="width:6em" placeholder="Z"></div>
    <div id="rp-where" class="rp-where small"></div>
    <div class="row"><button id="rp-go" class="primary">${many ? `Apply to the ${targets.length} models and reload them` : 'Apply and reload the model'}</button><button id="rp-cancel" class="small-btn">Cancel</button>
      <button id="rp-reset" class="small-btn" type="button" title="${single ? 'Read the file exactly as it is: no chosen .prj, no coordinate system, axes as written, automatic up axis, no offset. Only the highlighted model(s)' : 'Clear the folder\'s chosen .prj, coordinate system, axes, up axis and offset. Models with their own placement (Reproject mesh) keep it'}">${single ? 'Reset to original' : 'Reset folder to original'}</button></div>
    <div class="muted small">${single ? 'Reset to original: this model is read as its file says (own .prj beside it or .wld3, if any), whatever its folder is set to.' : 'Reset folder to original: back to how the files load with no hand settings.'}</div>
  </div>`;
  document.body.appendChild(el);
  const $r = (id) => el.querySelector('#' + id);
  $r('rp-crs').value = base.assumeCrs && crsOpts.some(([v]) => +v === +base.assumeCrs) ? String(base.assumeCrs) : (base.assumeCrs ? 'x' : '');
  if ($r('rp-crs').value === 'x') { $r('rp-crs-x').hidden = false; $r('rp-crs-x').value = base.assumeCrs; }
  $r('rp-swap').value = base.swapXY ? '1' : '0'; $r('rp-up').value = base.upAxis || 'auto';
  let prj = base.prjText ? { text: base.prjText, name: base.prjName || 'chosen.prj' } : null;       // a .prj chosen by hand
  const prjUi = () => {
    $r('rp-prj-name').textContent = prj ? `${prj.name}${prj.def?.name ? ` (${prj.def.name})` : ''}` : '';
    $r('rp-prj-clear').hidden = !prj; $r('rp-crs').disabled = !!prj; $r('rp-crs-x').disabled = !!prj;
  };
  $r('rp-prj').onclick = () => $r('rp-prj-file').click();
  $r('rp-prj-clear').onclick = () => { prj = null; $r('rp-prj-msg').textContent = ''; prjUi(); preview(); };
  $r('rp-prj-file').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const text = await f.text(), P = await import('./proj.js'), def = await P.crsFromPrjWithBook(text);
    if (def.error) { $r('rp-prj-msg').textContent = `${f.name}: ${def.error}`; return; }
    $r('rp-prj-msg').textContent = ''; prj = { text, name: f.name, def }; prjUi(); preview();
  };
  const code = () => { const v = $r('rp-crs').value; return v === 'x' ? +$r('rp-crs-x').value || null : (v ? +v : null); };
  const preview = async () => {
    $r('rp-crs-x').hidden = $r('rp-crs').value !== 'x';
    const box = $r('rp-where');
    if (!raw) { box.textContent = ''; return; }
    let X = (raw[0][0] + raw[1][0]) / 2, Y = (raw[0][1] + raw[1][1]) / 2;
    if ($r('rp-swap').value === '1') [X, Y] = [Y, X];
    X += +$r('rp-e').value || 0; Y += +$r('rp-n').value || 0;
    let note = '';
    try {
      const c = code();
      if (prj) {
        const P = await import('./proj.js'), src = prj.def || await P.crsFromPrjWithBook(prj.text), dst = await P.needCrs(projCrs());
        if (src.error || !dst) note = ` (${src.error || 'the project grid cannot be projected into'})`; else [X, Y] = P.projectPoint(src, dst, X, Y);
      } else if (c && c !== (projCrs())) {
        const P = await import('./proj.js'), src = await P.needCrs(c), dst = await P.needCrs(projCrs());
        if (!projCrs()) note = ' The project has no coordinate system, so nothing is projected.';
        else if (!src || !dst) note = ` EPSG:${c} is not a projected grid of the EPSG register.`;
        else { [X, Y] = P.projectPoint(src, dst, X, Y); }
      }
    } catch (e) { note = ` (${e.message})`; }
    const d = Math.hypot(X - o[0], Y - o[1]);
    box.className = 'rp-where small ' + (d < 20000 ? 'rp-ok' : 'rp-bad');
    box.textContent = `Its centre would land at E ${fmtNum(Math.round(X))} · N ${fmtNum(Math.round(Y))}, ${d < 1000 ? fmtNum(Math.round(d)) + ' m' : fmtNum(Math.round(d / 1000)) + ' km'} from the site origin.${d < 20000 ? ' That is near the site.' : ' Far from the site: try another choice.'}${note}`;
  };
  el.addEventListener('input', preview); el.addEventListener('change', preview); prjUi(); preview();
  $r('rp-cancel').onclick = () => el.remove();
  el.addEventListener('pointerdown', (e) => { if (e.target === el) el.remove(); });
  $r('rp-go').onclick = () => {
    const fix = { assumeCrs: prj ? null : code(), prjText: prj ? prj.text : '', prjName: prj ? prj.name : '', swapXY: $r('rp-swap').value === '1', upAxis: $r('rp-up').value, offset: [+$r('rp-e').value || 0, +$r('rp-n').value || 0, +$r('rp-z').value || 0] };
    snapshot(); for (const q of targets) manager.setModelFix(q, { ...fix, offset: fix.offset ? [...fix.offset] : null }); markDirty();
    logChange(many ? 'models reprojected' : 'model reprojected', `${many ? targets.length + ' models' : rec.path}: ${fix.prjText ? `own .prj ${fix.prjName}` : fix.assumeCrs ? `EPSG:${fix.assumeCrs}` : 'project CRS'}${fix.swapXY ? ', X = northing' : ''}, up ${fix.upAxis}${fix.offset.some(Boolean) ? `, offset ${fix.offset.join(' ')}` : ''}`);
    el.remove(); toast(many ? `${targets.length} models are being read again with the new placement` : `${rec.name} is being read again with the new placement`);
  };
  $r('rp-reset').onclick = () => {
    if (single) {
      // one model, or every model of the list selection when this one is part of a multi-selection
      const all = targets;
      const many = all.filter(q => !project.transforms?.[q]), kept = all.length - many.length;      // an aligned model stays where it was aligned
      snapshot();
      for (const q of many) manager.setModelFix(q, {});          // {} = no hand settings at all (not even the folder's)
      markDirty(); logChange('model reset', `${many.length === 1 ? many[0] : many.length + ' models'}: back to the original placement${kept ? `; ${kept} aligned model(s) left where they were aligned` : ''}`);
      el.remove(); toast(!many.length ? 'Nothing reset: the model is aligned (point pick), so it stays where it was aligned. Undo its alignment first (Edit → Align) to reset it.'
        : (many.length === 1 ? `${rec.name} is being read again as its file says` : `${many.length} models are being read again as their files say`) + (kept ? `. ${kept} aligned model${kept === 1 ? '' : 's'} left where aligned.` : ''));
    } else {
      const pinned = pinAlignedModels(g);                      // aligned models keep the placement they were aligned under
      manager.setGroupFix(g.dir, { assumeCrs: null, prjText: '', prjName: '', swapXY: false, upAxis: 'auto', offset: null });
      markDirty(); logChange('models reset', `${g.label || g.dir || 'project folder'}: folder settings cleared${pinned ? `; ${pinned} aligned model(s) kept where aligned` : ''}`);
      el.remove(); toast(`Folder settings cleared: the models of this folder are being read again as their files say${pinned ? `. ${pinned} aligned model${pinned === 1 ? '' : 's'} left exactly where aligned.` : ''}`);
    }
  };
  $r('rp-back')?.addEventListener('click', () => { snapshot(); for (const q of targets) manager.setModelFix(q, null); markDirty(); logChange('model reprojected', `${many ? targets.length + ' models' : rec.path}: back to the folder's settings`); el.remove(); toast(many ? `${targets.length} models follow their folders' settings again` : `${rec.name} follows its folder's settings again`); });
}


// "Reproject mesh" (Layers: place · reproject · warp): pick ONE model, then the same dialog as Reproject / fix position, for it alone.
let lastPopupRec = null;
function openMeshPicker() {
  document.getElementById('rm-modal')?.remove();
  const recs = [...manager.models.values()].filter(r => !r.removed).sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  const el = document.createElement('div'); el.id = 'rm-modal'; el.className = 'rp-modal';
  el.innerHTML = `<div class="rp-box" role="dialog" aria-label="Reproject mesh: choose a model">
    <h3>Reproject mesh</h3>
    <div class="muted small">Choose the model(s) to fix (Shift/Ctrl-click for several). Their placement (coordinate system or your own .prj, axes, up axis, offset) is set for those models only; the rest of their folders is not touched. Tip: highlight models in the list first and this step is skipped.</div>
    <input id="rm-filter" type="text" placeholder="Type to filter (folder or file name)…" style="width:100%">
    <select id="rm-list" size="10" multiple style="width:100%"></select>
    <div class="row"><button id="rm-go" class="primary">Next…</button><button id="rm-cancel" class="small-btn">Cancel</button></div>
  </div>`;
  document.body.appendChild(el);
  const list = el.querySelector('#rm-list'), filter = el.querySelector('#rm-filter');
  const draw = () => {
    const q = filter.value.trim().toLowerCase(), keep = list.value || lastPopupRec?.path;
    list.innerHTML = recs.filter(r => !q || r.path.toLowerCase().includes(q)).slice(0, 500)
      .map(r => `<option value="${esc(r.path)}"${r.fix ? ' title="has its own placement"' : ''}>${esc(r.path)}${r.fix ? '  ● own placement' : ''}</option>`).join('');
    if ([...list.options].some(o => o.value === keep)) list.value = keep; else if (list.options.length) list.selectedIndex = 0;
  };
  filter.oninput = draw; draw();
  const go = () => { const ps = [...list.selectedOptions].map(o => o.value).filter(v => manager.models.get(v)); if (!ps.length) return; el.remove(); openReprojectDialog(manager.models.get(ps[0]), ps); };
  el.querySelector('#rm-go').onclick = go; list.ondblclick = go;
  el.querySelector('#rm-cancel').onclick = () => el.remove();
  el.addEventListener('pointerdown', (e) => { if (e.target === el) el.remove(); });
  filter.focus();
}
$('btn-reproj-mesh').onclick = () => {                        // highlighted models go straight to the dialog
  const hl = highlightedModels();
  if (hl.length) openReprojectDialog(manager.models.get(hl[0]), hl); else openMeshPicker();
};

/** Rows of the Table library that belong to a clicked model (its context key) or shape (its attributes), with the rows of linked tables. */
function tableRecordsHTML(args) {
  const tb = project?.tables; if (!tb?.length) return '';
  const off = new Set(project.tableLinkOff || []);
  return tableBlocksHTML(tb, suggestLinks(tb).filter(l => !off.has(`${l.child}>${l.parent}`)), args);
}
async function showModelPopup(rec, point) {
  lastPopupRec = rec;
  highlightModelRow(rec.path);
  const body = $('popup-body');
  setSelection(manager.boxOf([rec.path]));
  if (tool === 'crop') { setCropTarget(rec); return; }
  const meta = { file: rec.path, 'database key': rec.key, triangles: rec.triangles.toLocaleString() + (rec.simplified ? ' (simplified preview)' : ''),
                 georeference: rec.georef || 'coordinates as written in OBJ',
                 ...(rec.texInfo?.length ? { texture: rec.texInfo.map(t => t.w0 > t.w ? `${t.w}×${t.h} (reduced from ${t.w0}×${t.h0})` : `${t.w}×${t.h} (full size)`).join('; ') } : {}),
                 ...(rec.rawBox ? { 'as written in the file': ['X', 'Y', 'Z'].map((n, i) => `${n} ${fmtNum(Math.round(rec.rawBox[0][i] * 100) / 100)} to ${fmtNum(Math.round(rec.rawBox[1][i] * 100) / 100)}`).join(' · ') } : {}),
                 ...(project.crops?.[rec.path]?.length ? { cropped: `${project.crops[rec.path].length} cut(s), see Edit → Crop / divide` } : {}),
                 ...(project.transforms?.[rec.path] ? { aligned: `RMS ${(project.transforms[rec.path].rms * 1000).toFixed(1)} mm to ${project.transforms[rec.path].ref === 'known points' ? 'known points' : manager.models.get(project.transforms[rec.path].ref)?.name || 'reference'} (Edit → Align)` } : {}) };
  const simpl = rec.simplified ? `<div class="pp-note">Simplified preview: ${rec.simplified.from.toLocaleString()} → ${rec.simplified.to.toLocaleString()} triangles (the file is not changed). <button class="small-btn pp-full" title="Load this model again with all its triangles; large models need more memory and draw slower">Load full detail</button></div>` : '';
  const lowTex = rec.texInfo?.some(t => t.w0 > t.w) && !(project.fullRes || []).includes(rec.path);
  const texNote = lowTex ? `<div class="pp-note">The texture is reduced to ${rec.texInfo.find(t => t.w0 > t.w).w} px for speed. <button class="small-btn pp-fullres" title="Load this model again with the largest texture the graphics card allows">Load full resolution</button></div>` : '';
  const modelInfo = `<button class="small-btn pp-zoom">${ZOOM} Zoom to this model</button> <button class="small-btn pp-reproj" title="Say which coordinate system the file is in (reprojects it), swap X and Y, up axis, offset">Reproject / fix position…</button>${simpl}${texNote}
    <h3>Model</h3>${table(meta)}
    ${point ? `<div class="coords">Clicked: ${fmt(toAbs(point))}</div>` : ''}`;
  const wireZoom = () => {
    body.querySelectorAll('.pp-zoom').forEach(b => { b.onclick = zoomSelection; });
    body.querySelectorAll('.pp-reproj').forEach(b => { b.onclick = () => openReprojectDialog(rec); });
    body.querySelectorAll('.pp-reproj-one').forEach(b => { b.onclick = () => openReprojectDialog(rec); });
    body.querySelectorAll('.pp-fullres').forEach(b => { b.onclick = () => { b.disabled = true; b.textContent = 'Loading…'; fullResolution([rec.path]); }; });
    body.querySelectorAll('.pp-full').forEach(b => { b.onclick = () => { b.disabled = true; b.textContent = 'Loading…'; manager.loadFullDetail(rec.path); }; });
  };
  const tableHtml = tableRecordsHTML({ modelKey: rec.key });
  body.innerHTML = `<div class="pp-head"><h4>${esc(rec.name)}${rec.key !== rec.name ? ` → ${T.context} ${esc(rec.key)}` : ''}</h4></div>
    ${rec.warning ? `<div class="error">${esc(rec.warning)}</div>` : ''}
    ${rec.textureNote && !String(rec.warning || '').includes('No texture') ? `<div class="muted small">Texture: ${esc(rec.textureNote)}</div>` : ''}
    <div id="pp-record" class="muted">${project.joinLayer ? 'Loading record…' : (tableHtml ? '' : 'No join layer selected.')}</div>
    ${tableHtml}${!project.joinLayer || !dbLayers.length ? regPhotosBox(null, rec) : ''}${modelInfo}`;
  wireZoom(); fillRegPhotos(body);          // no database: the model's context is known from its name, so its registered photos can be shown
  $('popup').hidden = false;
  $('popup2').hidden = true;
  if (!project.joinLayer || !dbLayers.length) return;
  const def = joinLayerDef();
  // A model of one ASU ("..._68asu2a"): the ASU's own record (polygon, photos, finds) on
  // top, then the whole context below.
  const asuKey = asuKeyOf(rec);
  const asuDef = asuKey ? layerDef(project.asuLink.layer) : null;
  const [ctxRes, asuRes] = await Promise.allSettled([
    api.record(project.joinLayer, rec.key, project.joinField),
    asuKey ? api.record(project.asuLink.layer, asuKey, project.asuLink.field) : Promise.reject(new Error(`no ${T.unit}`)),
  ]);
  let html = '';
  if (asuRes.status === 'fulfilled') {
    html += recordBlockHTML(asuDef, asuRes.value, `${T.Unit} ${asuKey}`, 'record', { kind: T.Unit, contextInfo: false });
  } else if (asuKey) {
    html += `<div class="pp-note">No ${T.unit} ${esc(asuKey)} in the database; showing the whole ${T.context}.</div>`;
  }
  if (ctxRes.status === 'fulfilled') {
    html += recordBlockHTML(def, ctxRes.value, `${rec.name} → ${T.context} ${rec.key}`, 'model',
                            { kind: asuRes.status === 'fulfilled' ? `Whole ${T.context}` : '' });
  } else {
    html += `<div class="muted">No ${esc(def?.label || project.joinLayer)} record with ${esc(project.joinField)} = "${esc(rec.key)}". ` +
            `Check Models → Grouping &amp; linking, or link it to its ${T.context} here:</div>` + linkContextHTML(rec);
  }
  if (rec.linked) html += `<div class="pp-note">Linked by hand to ${T.context} ${esc(rec.key)} <button class="small-btn pp-unlink">Undo link</button></div>`;
  body.innerHTML = html + tableHtml + `<div class="pp-sub">Model ${esc(rec.name)}</div>${modelInfo}`;
  const blocks = body.querySelectorAll('.pp-block');
  let bi = 0;
  if (asuRes.status === 'fulfilled') activateRecordBlock(blocks[bi++], asuDef, asuRes.value);
  if (ctxRes.status === 'fulfilled') activateRecordBlock(blocks[bi], def, ctxRes.value, rec);
  wireLinkContext(body, rec);
  wireZoom();
}

// ---------------------------------------------------------------------------
// Link a model to its context by hand (when its name doesn't give the context):
// trench + context chosen from the database; saved in the project (modelKeys), files
// are not renamed. Also used by Add 3D files to name the new model's folder.
// ---------------------------------------------------------------------------
const trenchContexts = new Map();          // trench -> Promise<[{ uuid, identifier, title }]>
function contextsOf(t) {
  if (!trenchContexts.has(t)) trenchContexts.set(t, api.matrix(t).then(d => d.contexts).catch(() => []));
  return trenchContexts.get(t);
}
function linkContextHTML(rec) {
  const trenches = (dbTrenchList || [...new Set([...manager.groups.values()].map(trenchOf).filter(Boolean))]);
  const t = (modelTrenchOf(rec.path) || '').toUpperCase();
  return `<div class="pp-linkctx"><label class="small">Trench <select class="lk-t">${trenches.map(x => `<option ${x === t ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
    <label class="small">${T.Context} it opens <select class="lk-c"><option value="">Loading…</option></select></label>
    <button class="small-btn primary lk-go" disabled>Link</button>
    <button class="small-btn lk-tonly" title="Reconstructions, end-of-season and overview models: belong to the trench, not to one ${T.context}">Trench only</button></div>`;
}
function wireLinkContext(body, rec) {
  body.querySelector('.pp-unlink')?.addEventListener('click', () => setModelKey(rec, null));
  const box = body.querySelector('.pp-linkctx');
  if (!box) return;
  const ts = box.querySelector('.lk-t'), cs = box.querySelector('.lk-c'), go = box.querySelector('.lk-go');
  const fill = async () => {
    cs.innerHTML = '<option value="">Loading…</option>'; go.disabled = true;
    const list = await contextsOf(ts.value);
    cs.innerHTML = list.length ? '<option value="">Choose…</option>' + list.map(c => `<option value="${esc(c.identifier)}">${esc(c.identifier)}${c.title ? `: ${esc(String(c.title).slice(0, 50))}` : ''}</option>`).join('')
      : `<option value="">(no ${T.contexts} found for this trench)</option>`;
  };
  ts.onchange = fill; cs.onchange = () => { go.disabled = !cs.value; };
  go.onclick = () => setModelKey(rec, `${ts.value}/${cs.value}`);
  box.querySelector('.lk-tonly')?.addEventListener('click', () => { reassignModel(rec, ts.value, ''); showModelPopup(rec); });
  fill();
}
/** Reassign a model: trench (any trench of the database or the project) + context of that
 *  trench, or "trench only" (reconstructions, end-of-season and overview models: no context).
 *  Saved in the project (modelTrench + modelKeys); files are not moved or renamed. */
function reassignDialog(ev, rec) {
  document.querySelector('.mx-menu')?.remove();
  const m = document.createElement('div');
  m.className = 'mx-menu reassign';
  m.style.left = `${Math.min(ev.clientX, innerWidth - 330)}px`; m.style.top = `${Math.min(ev.clientY, innerHeight - 240)}px`;
  const trenches = [...new Set([...(dbTrenchList || []), ...[...manager.groups.values()].map(trenchOf).filter(Boolean).map(t => t.toUpperCase())])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const cur = modelTrenchOf(rec.path).toUpperCase();
  const moved = project.modelTrench?.[rec.path] !== undefined || project.modelKeys?.[rec.path] !== undefined || project.eosModels?.[rec.path] !== undefined;
  m.innerHTML = `<div class="muted small">Reassign <b>${esc(rec.stem || rec.name)}</b> (now: ${esc(cur || 'no trench')}${rec.key ? `, ${esc(rec.key)}` : ''})</div>
    <label class="small">Trench <select class="rs-t"><option value="">(no trench)</option>${trenches.map(t => `<option ${t === cur ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
    <label class="small">${T.Context} <select class="rs-c"></select></label>
    <label class="small rs-eos" title="The recorded surface at the end of excavation: it stays under its trench in Contents, has no ${T.context}, and can be the base of the Phasing tab"><input type="checkbox" class="rs-e" ${eosInfo(rec) ? 'checked' : ''}> End-of-season model, season <input type="text" class="rs-y" size="5" placeholder="year" value="${esc(eosInfo(rec)?.year || '')}"></label>
    <div class="row"><button class="small-btn primary rs-go">Reassign</button>${moved ? '<button class="small-btn rs-reset" title="Back to where its folder and file name put it">Undo reassignment</button>' : ''}<button class="small-btn rs-x">Cancel</button></div>
    <div class="muted small">The file stays where it is; the change is saved with the project.</div>`;
  const ts = m.querySelector('.rs-t'), cs = m.querySelector('.rs-c');
  const fill = async () => {
    cs.innerHTML = '<option value="">Loading…</option>';
    const list = ts.value ? await contextsOf(ts.value) : [];
    const curCtx = rec.key && rec.key.toUpperCase().startsWith(`${ts.value}/`) ? rec.key.slice(ts.value.length + 1) : '';
    cs.innerHTML = `<option value="">(trench only, no ${T.context})</option>` +
      list.map(c => `<option value="${esc(c.identifier)}" ${String(c.identifier) === curCtx ? 'selected' : ''}>${esc(c.identifier)}${c.title ? `: ${esc(String(c.title).slice(0, 50))}` : ''}</option>`).join('');
  };
  const ec = m.querySelector('.rs-e'), ey = m.querySelector('.rs-y');
  const eosUi = () => { ey.disabled = !ec.checked; cs.disabled = ec.checked; };
  ec.onchange = eosUi; eosUi();
  ts.onchange = () => fill().then(eosUi); fill();
  const close = () => { m.remove(); document.removeEventListener('pointerdown', out, true); };
  const out = (e2) => { if (!m.contains(e2.target)) close(); };
  m.querySelector('.rs-x').onclick = close;
  m.querySelector('.rs-reset')?.addEventListener('click', () => { close(); reassignModel(rec, undefined, undefined); });
  m.querySelector('.rs-go').onclick = () => {
    close();
    const nameSays = !!eosInfoByName(rec), want = ec.checked, yr = ey.value.trim();
    const eos = (project.eosModels ||= {});
    if (want) { if (nameSays && (!yr || yr === eosInfoByName(rec).year)) delete eos[rec.path]; else eos[rec.path] = yr || true; }
    else if (nameSays) eos[rec.path] = false; else delete eos[rec.path];
    reassignModel(rec, ts.value, want ? '' : cs.value);
    manager.setReconPaths(new Set(reconModelPaths().filter(p => manager.models.has(p))));
  };
  document.body.appendChild(m);
  setTimeout(() => document.addEventListener('pointerdown', out, true));
}
/** Match models to trenches (temporary helper, Project → Match models to trenches…).
 *  Candidates: end-of-season models and models whose folder is not a real trench. For each, the trench is proposed from (1) the trench letter
 *  in an EoS file name, (2) the first part of its context key, (3) a word of the file name that is a known trench code. Several different
 *  known codes in one name = ambiguous: shown, not ticked. Applying only sets project.modelTrench (no file is moved or renamed). */
function matchProposals(all) {
  const known = new Set([...(dbTrenchList || []).map(t => t.toUpperCase())]);
  for (const r of manager.models.values()) { const t = trenchCode(r.dir || '').toUpperCase(); if (t && trenchIsReal(r.dir, t)) known.add(t); }
  const rows = [], recon = new Set(reconModelPaths());           // reconstructions are not excavation models: never proposed
  for (const r of manager.models.values()) {
    if (recon.has(r.path)) continue;
    const folderT = trenchCode(r.dir || '').toUpperCase(), real = trenchIsReal(r.dir, folderT);
    const hand = project.modelTrench?.[r.path];
    const cur = String(modelTrenchOf(r.path) || '').toUpperCase();
    const eos = isEoS(r);
    if (!all && (hand !== undefined || (real && !eos) || (eos && cur && known.has(cur)))) continue;
    const reasons = new Map();                                    // code -> why
    const e = eos ? eosInfoByName(r) : null; if (e?.trench && known.has(e.trench.toUpperCase())) reasons.set(e.trench.toUpperCase(), 'trench letter in the end-of-season file name');
    const k0 = String(r.key || '').split('/')[0].toUpperCase(); if (k0 && known.has(k0) && !reasons.has(k0)) reasons.set(k0, `trench part of its ${T.context} key`);
    if (!reasons.size) {                                          // the first word of the file name or of its folder's name (after a season code such as D26), or a word right after "Trench"
      // the first word, or the second when the first is only a season code (D26_P_61B_65A -> P; 2026_P_… -> P)
      const first = (x) => { const t = String(x || '').split(/[^A-Za-z0-9]+/).filter(Boolean); return t.length > 1 && /^[A-Za-z]?\d{2,4}$/.test(t[0]) ? t[1] : t[0]; }, dirLast = String(r.dir || '').split('/').filter(Boolean).at(-1);
      const words = [first(r.stem), first(r.name), first(dirLast), ...[...`${r.stem} ${dirLast || ''}`.matchAll(/trench[ _-]*([A-Za-z0-9]{1,3})(?![A-Za-z0-9])/gi)].map(m => m[1])];
      for (const w of words) { const W = String(w || '').toUpperCase(); if (W && known.has(W) && !reasons.has(W)) reasons.set(W, `“${w}” at the start of the name is a trench`); }
    }
    const codes = [...reasons.keys()];
    rows.push({ r, cur, eos, proposed: codes[0] || '', why: codes.length ? reasons.get(codes[0]) : 'no trench found in the name', ambiguous: codes.length > 1, alt: codes });
  }
  return { rows, known: [...known].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) };
}
function openMatchDialog() {
  document.getElementById('mt-modal')?.remove();
  if (!project || !manager.models.size) { setMsg('Open a project first'); return; }
  const el = document.createElement('div'); el.id = 'mt-modal'; el.className = 'rp-modal';
  const draw = (all) => {
    const { rows, known } = matchProposals(all);
    const opts = (sel) => `<option value="">(leave as is)</option>${known.map(t => `<option ${t === sel ? 'selected' : ''}>${esc(t)}</option>`).join('')}`;
    el.innerHTML = `<div class="rp-box" role="dialog" aria-label="Match models to trenches" style="max-width:860px">
      <h3>Match models to trenches</h3>
      <div class="muted small">Looks at ${all ? 'every model' : 'end-of-season models and models in a folder that is not a trench'} and proposes the trench from the file name. Tick what you agree with, change the trench if it is wrong, then <b>Move</b>. Only this project changes (no file is moved); <i>Reassign…</i> on a model undoes it.</div>
      <label class="small"><input type="checkbox" id="mt-all" ${all ? 'checked' : ''}> check every model, not only the unassigned ones</label>
      <div class="small" style="margin:6px 0"><b>${rows.length}</b> model${rows.length === 1 ? '' : 's'} · <b>${rows.filter(x => x.proposed).length}</b> with a proposal ${rows.some(x => x.ambiguous) ? `· <span title="More than one trench code in the name">${rows.filter(x => x.ambiguous).length} ambiguous (not ticked)</span>` : ''}
        <button class="small-btn" id="mt-allon" type="button">Tick all with a proposal</button> <button class="small-btn" id="mt-alloff" type="button">None</button></div>
      <div style="max-height:380px;overflow:auto;border:1px solid var(--line,#ddd);border-radius:8px">
        <table class="desc-table small" style="margin:0"><thead><tr><th></th><th>Model</th><th>Listed under now</th><th>Move to trench</th><th>Because</th></tr></thead><tbody>
        ${rows.map((x, i) => `<tr data-i="${i}"><td><input type="checkbox" class="mt-on" ${x.proposed && !x.ambiguous ? 'checked' : ''} ${x.proposed ? '' : 'disabled'}></td>
          <td title="${esc(x.r.path)}">${esc(x.r.stem || x.r.name)}${x.eos ? ' <span class="muted">(EoS)</span>' : ''}</td><td>${esc(x.cur || 'no trench')}</td>
          <td><select class="mt-t">${opts(x.proposed)}</select></td><td class="muted">${esc(x.why)}${x.ambiguous ? ` (also ${esc(x.alt.slice(1).join(', '))})` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nothing to match: every model already has a trench.</td></tr>'}
        </tbody></table></div>
      <div class="row" style="margin-top:8px"><button id="mt-go" class="primary" ${rows.length ? '' : 'disabled'}>Move ticked models</button> <button id="mt-close" class="small-btn">Close</button> <span id="mt-msg" class="muted small"></span></div></div>`;
    el.querySelector('#mt-all').onchange = (e) => draw(e.target.checked);
    el.querySelector('#mt-close').onclick = () => el.remove();
    el.querySelector('#mt-allon').onclick = () => el.querySelectorAll('.mt-on:not(:disabled)').forEach(c => { c.checked = true; });
    el.querySelector('#mt-alloff').onclick = () => el.querySelectorAll('.mt-on').forEach(c => { c.checked = false; });
    el.querySelectorAll('.mt-t').forEach(s => s.onchange = () => { const c = s.closest('tr').querySelector('.mt-on'); c.disabled = !s.value; if (!s.value) c.checked = false; });
    el.querySelector('#mt-go').onclick = () => {
      const picks = [...el.querySelectorAll('tbody tr[data-i]')].map(tr => ({ x: rows[+tr.dataset.i], on: tr.querySelector('.mt-on').checked, t: tr.querySelector('.mt-t').value })).filter(p => p.on && p.t);
      if (!picks.length) { el.querySelector('#mt-msg').textContent = 'Nothing ticked.'; return; }
      snapshot?.();
      const mt = (project.modelTrench ||= {});
      for (const { x, t } of picks) {
        const folderT = trenchCode(x.r.dir || '').toUpperCase();
        if (t === folderT && !x.eos && trenchIsReal(x.r.dir, folderT)) delete mt[x.r.path]; else mt[x.r.path] = t;
      }
      logChange('matched models to trenches', `${picks.length} model(s)`);
      manager.setReconPaths(new Set(reconModelPaths().filter(p => manager.models.has(p))));
      for (const { t } of picks) expandedTrench.add([...lastTrenchPaths.keys()].find(k => k.toUpperCase() === t) || t);
      markDirty(); renderTree(); rerunQueries();
      setMsg(`${picks.length} model${picks.length === 1 ? '' : 's'} moved to their trench`);
      draw(all);
      const m2 = el.querySelector('#mt-msg'); if (m2) m2.textContent = `${picks.length} moved.`;
    };
  };
  draw(false);
  document.body.appendChild(el);
}
/** trench: code or '' (no trench) or undefined (reset); context: identifier or '' (trench only). */
function reassignModel(rec, trench, context) {
  snapshot?.();
  const mt = (project.modelTrench ||= {}), mk = (project.modelKeys ||= {});
  if (trench === undefined) { delete mt[rec.path]; delete mk[rec.path]; if (project.eosModels) delete project.eosModels[rec.path]; }
  else {
    const folderT = trenchOf(manager.groups.get(rec.group)).toUpperCase();
    if (trench.toUpperCase() === folderT && !eosInfo(rec)) delete mt[rec.path]; else mt[rec.path] = trench;
    mk[rec.path] = trench && context ? `${trench}/${context}` : '';     // '' = linked to no context
    logChange('reassigned', `${rec.path} → ${trench}${context ? `/${context}` : ' (trench only)'}`);
  }
  manager.setKeyOverrides(mk);
  renderUnlinked();
  if (trench) expandedTrench.add([...lastTrenchPaths.keys()].find(k => k.toUpperCase() === trench.toUpperCase()) || trench);
  markDirty(); renderTree(); rerunQueries();
  try { if (typeof cropTarget !== 'undefined' && cropTarget === rec) fillDivideContexts(); } catch { /* the crop pane is not open */ }
  if (currentPane === 'dupes') renderDup();
  setMsg(trench === undefined ? `${rec.name}: back in its folder's trench and ${T.context}`
    : `${rec.name} → ${trench || 'no trench'}${context ? ` / ${T.context} ${context}` : trench ? ` (trench only, no ${T.context})` : ''}`);
}

function setModelKey(rec, key) {
  const m = (project.modelKeys ||= {});
  if (key) m[rec.path] = key; else delete m[rec.path];
  logChange(key ? `linked to ${T.context}` : `${T.context} link removed`, `${rec.path}${key ? ` → ${key}` : ''}`);
  manager.setKeyOverrides(m);
  markDirty(); renderTree(); rerunQueries();
  showModelPopup(rec);
  setMsg(key ? `${rec.name} linked to ${T.context} ${key}` : `${rec.name}: link removed (named by its file again)`);
}

/** Flash a yellow box around a feature (polygon, line, find) for about a second, so it is easy to spot after a zoom. */
let flashObj = null, flashTimer = null;
function flashBox(box) {
  if (flashTimer) { clearInterval(flashTimer); flashTimer = null; }
  if (flashObj) { overlay.remove(flashObj); flashObj.geometry.dispose(); flashObj.material.dispose(); flashObj = null; }
  if (!box || box.isEmpty()) { requestRender(); return; }
  const b = box.clone(); const sz = b.getSize(new THREE.Vector3());
  b.expandByVector(new THREE.Vector3(Math.max(0.15, sz.x * 0.05), Math.max(0.15, sz.y * 0.05), Math.max(0.15, sz.z * 0.05)));
  const h = new THREE.Box3Helper(b, 0xffd23f);
  h.material.depthTest = false; h.material.transparent = true; h.renderOrder = 1000; h.userData.kind = 'flash';
  overlay.add(h); flashObj = h;
  let n = 0;
  flashTimer = setInterval(() => {
    n++; h.visible = n % 2 === 0;
    if (n >= 8) { clearInterval(flashTimer); flashTimer = null; overlay.remove(h); h.geometry.dispose(); h.material.dispose(); if (flashObj === h) flashObj = null; }
    requestRender();
  }, 160);
  requestRender();
}

/** Title of a feature: the layer's chosen label column (CSV points), else the usual name guess. */
function featName(q, f, fallbackLabel) {
  const v = q?.labelField && f.properties?.[q.labelField];
  if (v != null && String(v).trim() !== '') return String(v);
  return recordName(f.properties, q?.name || fallbackLabel || 'Feature', f.id);
}
function showFeaturePopup(rt, f, local) {
  const q = project.queries.find(x => queryRuntime.get(x.id) === rt);
  const def = layerDef(q?.layer) || { name: q?.layer, related: [] };
  const body = $('popup-body');
  body.innerHTML = recordBlockHTML(def, f.properties, q?.gazetteer?.name && f.properties?.[q.gazetteer.name] ? String(f.properties[q.gazetteer.name]) : featName(q, f, def.label)) + lsSiteCardHTML(q, f) + tableRecordsHTML({ props: f.properties }) +
    `<button class="small-btn pp-zoom">${ZOOM} Zoom here</button>` +
    `<div class="coords">${local ? fmt(toAbs(local)) : ''}</div>`;
  activateRecordBlock(body, def, f.properties);
  // Selection = the clicked feature's extent (a point gets a 1 m box around it).
  const fb = new THREE.Box3();
  if (rt.local?.length) rt.pointFeatures.forEach((pf, i) => { if (pf === f) fb.expandByPoint(rt.local[i]); });
  if (rt.segLocal) rt.segFeatures.forEach((sf, i) => {
    if (sf === f) { const s = rt.segLocal; fb.expandByPoint(new THREE.Vector3(s[i*6], s[i*6+1], s[i*6+2])); }
  });
  if (!fb.isEmpty()) fb.expandByScalar(fb.getSize(new THREE.Vector3()).length() < 1 ? 0.5 : 0);
  setSelection(fb);
  flashBox(fb);
  body.querySelector('.pp-zoom').onclick = () => { zoomSelection(); flashBox(fb); };
  $('popup').hidden = false;
  $('popup2').hidden = true;
  $('popup').scrollTop = 0;
}

/** From the object gallery: back to the site, zoom to the find and open its pop-up. */
function showFindOnSite(layerName, rec) {
  showTab('project');
  for (const q of project?.queries || []) {
    const rt = queryRuntime.get(q.id);
    if (q.layer !== layerName || !rt?.pointFeatures) continue;
    const i = rt.pointFeatures.findIndex(f => String(f.id) === String(rec.uuid) || String(f.properties?.uuid) === String(rec.uuid));
    if (i < 0) continue;
    showFeaturePopup(rt, rt.pointFeatures[i], rt.local[i]);
    zoomSelection();
    return;
  }
  const t = rec.trench ? ` Tick trench ${rec.trench} in Contents if it is switched off.` : '';
  setMsg(project ? `Find ${rec.identifier} is not drawn on the site: add the ${layerDef(layerName)?.label || layerName} layer.${t}`
                 : `Open a project first to see the ${T.find} on the site.`);
}

// ---------------------------------------------------------------------------
// "Show polygon": a context with no 3D model (forgotten, or added after the season) can still be seen from its outline in the context_polygons
// layer. The outlines asked for are kept in ONE layer of the project ("Context polygons shown") that holds only those contexts, not the whole
// polygon layer; each context is shown or hidden from its record panel (opened from the Harris matrix), or by double-clicking its node.
// ---------------------------------------------------------------------------
const SHOWPOLY_ID = 'cpshow';
const shownPolyKeys = () => project?.queries.find(q => q.id === SHOWPOLY_ID)?.polyKeys || [];
const polyConds = (keys) => [{ join: 'and', field: 'context_key', op: 'in', value: keys.join(',') }];
/** Does the database have an outline for this context? (asked once per context) */
const polyExists = new Map();
async function contextHasPolygon(key) {
  if (!layerDef('context_polygons')) return false;
  if (!polyExists.has(key)) polyExists.set(key, api.features('context_polygons', polyConds([key]), project.crs).then(fc => fc.features.some(f => f.geometry)).catch(() => false));
  return polyExists.get(key);
}
async function setContextPolygon(key, on, zoom = false) {
  let q = project.queries.find(x => x.id === SHOWPOLY_ID);
  let keys = new Set(q?.polyKeys || []); on ? keys.add(key) : keys.delete(key);
  if (!keys.size) {
    if (q) { disposeRuntime(queryRuntime.get(q.id)); queryRuntime.delete(q.id); project.queries = project.queries.filter(x => x !== q); markDirty(); renderQueries(); }
    return;
  }
  if (!q) {
    const color = '#e4572e';
    q = { id: SHOWPOLY_ID, layer: 'context_polygons', mode: 'points', name: `${T.Context} polygons shown (${T.contexts} picked in the matrix)`, color, style: defaultStyle(color), visible: true, size: 0.04, conditions: [] };
    project.queries.push(q);
  }
  q.polyKeys = [...keys]; q.conditions = polyConds(q.polyKeys); q.visible = true;
  markDirty(); await runQuery(q); renderQueries();
  const rt = queryRuntime.get(q.id);
  if (rt?.error) { setMsg(`Could not show the polygon: ${rt.error}`); return; }
  if (zoom && on) { const bx = runtimeFocusBox(rt); if (!bx.isEmpty()) zoomToBox(bx); }
}
/** The "Show polygon" button under a context's record: drawn only when the database has an outline for it. */
async function addPolygonButton(body, key, hasModel) {
  if (!key || !project) return;
  const holder = document.createElement('div'); holder.className = 'pp-showpoly'; body.appendChild(holder);
  if (!(await contextHasPolygon(key))) { if (!hasModel) holder.innerHTML = `<div class="muted small">No 3D model, and no polygon recorded for this ${T.context}.</div>`; return; }
  const draw = () => {
    const on = shownPolyKeys().includes(key);
    holder.innerHTML = `${hasModel ? '' : `<div class="muted small">No 3D model for this ${T.context}.</div>`}<button class="small-btn pp-poly" title="Draws the outline of this ${T.context} only (not the whole polygon layer)">${on ? 'Hide polygon' : 'Show polygon'}</button>${on ? ' <button class="small-btn pp-poly-zoom">Zoom to it</button>' : ''}`;
    holder.querySelector('.pp-poly').onclick = async (e) => { e.target.disabled = true; await setContextPolygon(key, !on, true); draw(); };
    holder.querySelector('.pp-poly-zoom')?.addEventListener('click', () => { const bx = runtimeFocusBox(queryRuntime.get(SHOWPOLY_ID)); if (!bx.isEmpty()) zoomToBox(bx); });
  };
  draw();
}

/** Second panel: one record of `layerName` (e.g. the context of a find). */
async function openContextPanel(layerName, field, value) {
  const def = layerDef(layerName);
  const body = $('popup2-body');
  body.innerHTML = '<div class="muted" style="padding-top:10px">Loading…</div>';
  $('popup2').hidden = false;
  $('popup2').scrollTop = 0;
  if (!def) { body.innerHTML = `<div class="error">Layer "${esc(layerName)}" is not configured.</div>`; return; }
  try {
    const rec = await api.record(layerName, value, field || def.id);
    body.innerHTML = recordBlockHTML(def, rec, `${def.label} ${value}`);
    activateRecordBlock(body, def, rec);
    if (layerName === project.joinLayer) { const k = String(rec[project.joinField] ?? ''); addPolygonButton(body, k, [...manager.models.values()].some(r => r.key === k)); }
    // Highlight the matching model(s) briefly so the context is found in 3D too.
    const key = String(rec[project.joinField] ?? '');
    if (layerName === project.joinLayer && key) flashModels(key);
  } catch (e) {
    body.innerHTML = `<div class="error" style="padding-top:10px">No ${esc(def.label)} record found (${esc(e.message)}).</div>`;
  }
}

/** Briefly highlight models with this join key (does not change saved highlight queries). */
function flashModels(key) {
  const matches = [...manager.models.values()].filter(r => r.key === key && r.object3d?.visible);
  if (!matches.length && !ikModelsWithKey(key).length) return;     // tiled models linked to the context flash too (10d)
  const prev = manager.highlight;
  manager.setHighlight(new Map([[key, new THREE.Color(0xffd23f)]]));
  setTimeout(() => manager.setHighlight(prev || null), 1500);
}

