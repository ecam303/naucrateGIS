// ---------------------------------------------------------------------------
// Draw new shapes (Analysis): click on the models to put points, lines or polygons into a layer
// of your own (a shapes layer saved in the project, like an imported shapefile). Heights come
// from the surface under each click. Export it from "Export a layer".
// ---------------------------------------------------------------------------
const drawGroup = new THREE.Group(); drawGroup.renderOrder = 999; scene.add(drawGroup);
let drawSt = null;                                        // { kind, pts: [[x, y, z] absolute], qid }
const drawnLayers = () => (project?.queries || []).filter(q => q.drawn && project.localLayers?.[q.id]);
function drawClearPreview() { for (const o of [...drawGroup.children]) { drawGroup.remove(o); o.geometry?.dispose(); o.material?.dispose(); } }
function drawPreview() {
  drawClearPreview();
  if (!drawSt?.pts.length || !manager.origin) { requestRender(); return; }
  const pts = drawSt.pts.map(toLocal);
  const pg = new THREE.BufferGeometry().setFromPoints(pts);
  const dots = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0xffd23f, size: 9, sizeAttenuation: false, depthTest: false })); dots.renderOrder = 999; drawGroup.add(dots);
  if (pts.length > 1) {
    const ln = new (drawSt.kind === 'polygon' && pts.length > 2 ? THREE.LineLoop : THREE.Line)(pg.clone(), new THREE.LineBasicMaterial({ color: 0xffd23f, depthTest: false }));
    ln.renderOrder = 999; drawGroup.add(ln);
  }
  requestRender();
}
/** The shapes of the chosen drawn layer, each with its name and note to change afterwards, and a delete button. */
function renderDrawShapes(q) {
  const box = $('dr-shapes'); if (!box) return;
  if (!q) { box.innerHTML = ''; return; }
  const L = project.localLayers[q.id], fs = L.features;
  box.innerHTML = `<div class="small muted">Shapes in this layer: change a name or note here, or delete a shape.</div>`
    + fs.map(f => `<div class="dr-row" data-id="${esc(f.id)}"><span class="muted small">#${esc(f.id)}</span><input data-k="name" value="${esc(f.properties?.name || '')}" placeholder="name"><input data-k="note" value="${esc(f.properties?.note || '')}" placeholder="note"><a href="#" data-del title="Delete this shape">✕</a></div>`).join('');
  box.querySelectorAll('.dr-row').forEach(row => {
    const f = fs.find(x => String(x.id) === row.dataset.id);
    row.querySelectorAll('input').forEach(inp => {
      inp.onchange = () => { f.properties = { ...(f.properties || {}), [inp.dataset.k]: inp.value.trim() }; markDirty(); logChange('shape edited', `${q.name}: #${f.id} ${inp.dataset.k}`); runQuery(q).then(() => { requestRender(); }).catch(() => {}); };
    });
    row.querySelector('[data-del]').onclick = async (ev) => {
      ev.preventDefault();
      if (fs.length < 2) { setMsg('That is the last shape: use "Delete layer" to remove the whole layer.'); return; }
      L.features = fs.filter(x => x !== f); await runQuery(q);
      logChange('shape deleted', `${q.name}: #${f.id}`); markDirty(); renderQueries?.(); renderDrawPane(); requestRender();
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Attribute tables: every layer's records as a table (Layers → right-click → Open attribute table).
// A layer of your own (shapes, drawn layers) is editable: type in a cell, add / rename / delete a field.
// Database layers are shown read-only (the database is never written from here). Field types
// ("text" / "number") of your own layers are kept in q.fieldTypes in the project.
// ---------------------------------------------------------------------------------------------
const atSt = { qid: null, sort: null, desc: false, filter: '', page: 0 };
const AT_PAGE = 300;
const atHidden = (c) => /^_/.test(c);                                       // internal columns (_fid, _ctxkey …)
function atLayers() { return (project?.queries || []).filter(q => q.mode === 'points' && (project.localLayers?.[q.id] || queryRuntime.get(q.id)?.features)); }
const atFeatures = (q) => project.localLayers?.[q.id]?.features || queryRuntime.get(q.id)?.features || [];
function atColumns(q) {
  const feats = atFeatures(q), seen = new Set(q.local ? (q.fields || []) : []);
  for (const f of feats.slice(0, 200)) for (const k of Object.keys(f.properties || {})) seen.add(k);
  return [...seen].filter(c => !atHidden(c));
}
/** Field types of your own layers: text, integer, number (decimal), boolean, date. */
const FIELD_TYPES = [['text', 'Text (string)'], ['integer', 'Whole number (integer)'], ['number', 'Decimal number (float)'], ['boolean', 'Yes / No'], ['date', 'Date (YYYY-MM-DD)']];
const isNumType = (t) => t === 'number' || t === 'integer';
/** Text typed for a field -> its value by type: { v } or { bad: 'why' }. Empty = null. */
function coerceField(type, raw) {
  const t = String(raw ?? '').trim();
  if (type === 'text') return { v: String(raw ?? '') };
  if (t === '') return { v: null };
  if (type === 'number' || type === 'integer') {
    const n = Number(t.replace(',', '.'));
    if (!Number.isFinite(n)) return { bad: 'is not a number' };
    if (type === 'integer' && !Number.isInteger(n)) return { bad: 'is not a whole number' };
    return { v: n };
  }
  if (type === 'boolean') {
    if (/^(yes|y|true|t|1|ja|oui|nai)$/i.test(t)) return { v: true };
    if (/^(no|n|false|f|0|nee|non|ochi)$/i.test(t)) return { v: false };
    return { bad: 'is not yes or no' };
  }
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(t) ? { v: t } : { bad: 'is not a date written as YYYY-MM-DD' };
  return { v: raw };
}
function atTypeOf(q, col) {
  if (q.fieldTypes?.[col]) return q.fieldTypes[col];
  const v = atFeatures(q).slice(0, 200).map(f => f.properties?.[col]).filter(x => x !== null && x !== undefined && x !== '');
  return v.length && v.every(x => typeof x === 'number' || (typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x)))) ? 'number' : 'text';
}
/** Open the table for a layer (from the layer's right-click menu or the Draw pane). */
function openAttrTable(q) { atSt.qid = q?.id || atSt.qid; atSt.page = 0; atSt.filter = ''; openPane('attrs'); }
function atRefreshLayer(q, restyleToo) {
  markDirty();
  if (restyleToo) restyle(q); else renderLegend(q);
  renderQueries?.();
}
function atBox(f) {
  const box = new THREE.Box3(); if (!f?.geometry || !manager.origin) return box;
  const pts = []; flatten(f.geometry, c => pts.push(c), l => l.forEach(c => pts.push(c)));
  for (const c of pts) box.expandByPoint(toLocal([c[0], c[1], c[2] ?? manager.origin[2]]));
  return box;
}
function renderAttrPane() {
  const sel = $('at-layer'); if (!sel || !project) return;
  const qs = atLayers();
  if (!qs.some(q => q.id === atSt.qid)) atSt.qid = qs[0]?.id || null;
  sel.innerHTML = qs.length ? qs.map(q => `<option value="${esc(q.id)}" ${q.id === atSt.qid ? 'selected' : ''}>${esc(q.name)}${q.local ? '' : ' (database, read-only)'}</option>`).join('') : '<option value="">(no layers with records yet)</option>';
  const q = qs.find(x => x.id === atSt.qid), box = $('at-table');
  $('at-csv').disabled = !q; $('at-filter').disabled = !q;
  if (!q) { box.innerHTML = '<div class="muted small">Add or tick a layer first: its records appear here.</div>'; $('at-info').textContent = ''; return; }
  const edit = !!q.local, feats = atFeatures(q), cols = atColumns(q);
  if (atSt.sort && !cols.includes(atSt.sort)) atSt.sort = null;
  const fl = atSt.filter.trim().toLowerCase();
  let rows = feats.map((f, i) => ({ f, i }));
  if (fl) rows = rows.filter(r => cols.some(c => String(r.f.properties?.[c] ?? '').toLowerCase().includes(fl)));
  if (atSt.sort) {
    const num = isNumType(atTypeOf(q, atSt.sort)), k = (r) => r.f.properties?.[atSt.sort];
    rows.sort((a, b) => { const x = k(a), y = k(b), nx = x === null || x === undefined || x === '', ny = y === null || y === undefined || y === '';
      if (nx || ny) return nx === ny ? 0 : nx ? 1 : -1;
      const c = num ? Number(x) - Number(y) : String(x).localeCompare(String(y), undefined, { numeric: true }); return atSt.desc ? -c : c; });
  }
  const pages = Math.max(1, Math.ceil(rows.length / AT_PAGE)); atSt.page = Math.min(atSt.page, pages - 1);
  const show = rows.slice(atSt.page * AT_PAGE, (atSt.page + 1) * AT_PAGE);
  $('at-info').textContent = `${fmtNum(rows.length)}${fl ? ` of ${fmtNum(feats.length)}` : ''} record${rows.length === 1 ? '' : 's'}, ${cols.length} field${cols.length === 1 ? '' : 's'}${edit ? ' · type in a cell to change it' : ' · read-only: from the database'}`;
  const th = cols.map(c => `<th data-c="${esc(c)}" title="Click to sort">${esc(c)}${atSt.sort === c ? (atSt.desc ? ' ▼' : ' ▲') : ''}
      ${edit ? `<span class="at-hb"><button class="at-ren" data-c="${esc(c)}" title="Rename this field">✎</button><button class="at-del" data-c="${esc(c)}" title="Delete this field">×</button></span>` : ''}</th>`).join('');
  const cell = (r, c) => {
    const v = r.f.properties?.[c], t = atTypeOf(q, c), txt = v === null || v === undefined ? '' : String(v);
    return edit ? `<td><input data-i="${r.i}" data-c="${esc(c)}" value="${esc(txt)}" ${isNumType(t) ? 'inputmode="decimal" class="num"' : ''} ${t === 'boolean' ? 'placeholder="yes / no"' : t === 'date' ? 'placeholder="YYYY-MM-DD"' : ''}></td>` : `<td title="${esc(txt)}">${esc(txt.length > 80 ? txt.slice(0, 80) + '…' : txt)}</td>`;
  };
  box.innerHTML = `<div class="at-scroll"><table class="al-table at-tab"><tr><th class="at-n">#</th>${th}</tr>`
    + show.map(r => `<tr data-i="${r.i}"><td class="at-n"><button class="at-z" data-i="${r.i}" title="Zoom to this record">${r.i + 1}</button></td>${cols.map(c => cell(r, c)).join('')}</tr>`).join('') + '</table></div>'
    + (pages > 1 ? `<div class="small at-pages"><button class="small-btn" id="at-prev" ${atSt.page ? '' : 'disabled'}>◀</button> page ${atSt.page + 1} of ${pages} <button class="small-btn" id="at-next" ${atSt.page < pages - 1 ? '' : 'disabled'}>▶</button></div>` : '');
  $('at-prev')?.addEventListener('click', () => { atSt.page--; renderAttrPane(); });
  $('at-next')?.addEventListener('click', () => { atSt.page++; renderAttrPane(); });
  box.querySelectorAll('th[data-c]').forEach(h => h.onclick = (e) => { if (e.target.closest('.at-hb')) return; const c = h.dataset.c; atSt.desc = atSt.sort === c ? !atSt.desc : false; atSt.sort = c; renderAttrPane(); });
  box.querySelectorAll('.at-z').forEach(b => b.onclick = () => { const bx = atBox(feats[+b.dataset.i]); if (bx.isEmpty()) { setMsg('This record has no position to zoom to'); return; } if (bx.getSize(new THREE.Vector3()).length() < 1) bx.expandByScalar(0.5); setSelection(bx); zoomToBox(bx); });
  box.querySelectorAll('.at-ren').forEach(b => b.onclick = () => atRenameField(q, b.dataset.c));
  box.querySelectorAll('.at-del').forEach(b => b.onclick = () => atDeleteField(q, b.dataset.c));
  box.querySelectorAll('input[data-i]').forEach(inp => inp.onchange = () => atSetCell(q, +inp.dataset.i, inp.dataset.c, inp.value, inp));
  $('at-types').hidden = !edit;
}
function atSetCell(q, i, col, text, inp) {
  const f = atFeatures(q)[i]; if (!f) return;
  let v = text;
  const ty = atTypeOf(q, col);
  if (ty !== 'text') {
    const r = coerceField(ty, text);
    if (r.bad) { setMsg(`"${text}" ${r.bad}: the field "${col}" is ${ty === 'number' ? 'a decimal number' : ty === 'integer' ? 'a whole number' : ty === 'boolean' ? 'yes / no' : 'a date'}`); inp.value = f.properties[col] ?? ''; return; }
    v = r.v;
  }
  (f.properties ||= {})[col] = v;
  const st = q.local ? styleOf(q) : null;
  atRefreshLayer(q, !!st && (st.field === col));
  logChange('attribute edited', `${q.name} #${i + 1}: ${col} = ${v ?? '(empty)'}`);
}
function atAddField(q, name, type) {
  name = String(name || '').trim().replace(/^_+/, '');
  if (!q?.local) return 'Only your own layers can have fields added';
  if (!name) return 'Give the field a name';
  if (atColumns(q).some(c => c.toLowerCase() === name.toLowerCase())) return `There is already a field "${name}"`;
  for (const f of atFeatures(q)) (f.properties ||= {})[name] = null;
  q.fields = [...(q.fields || []).filter(c => c !== '_fid'), name, ...((q.fields || []).includes('_fid') ? ['_fid'] : [])];
  (q.fieldTypes ||= {})[name] = FIELD_TYPES.some(([k]) => k === type) ? type : 'text';
  atRefreshLayer(q, false); logChange('field added', `${q.name}: ${name} (${q.fieldTypes[name]})`);
  return '';
}
function atRenameField(q, col) {
  const n = (window.prompt(`New name for the field "${col}"`, col) || '').trim().replace(/^_+/, ''); if (!n || n === col) return;
  if (atColumns(q).some(c => c.toLowerCase() === n.toLowerCase())) { setMsg(`There is already a field "${n}"`); return; }
  for (const f of atFeatures(q)) if (f.properties && col in f.properties) { f.properties[n] = f.properties[col]; delete f.properties[col]; }
  q.fields = (q.fields || []).map(c => c === col ? n : c);
  if (q.fieldTypes?.[col]) { q.fieldTypes[n] = q.fieldTypes[col]; delete q.fieldTypes[col]; }
  const st = styleOf(q); if (st.field === col) st.field = n;
  if (q.label === col) q.label = n;
  atRefreshLayer(q, true); logChange('field renamed', `${q.name}: ${col} → ${n}`); renderAttrPane();
}
function atDeleteField(q, col) {
  if (!window.confirm(`Delete the field "${col}" and its values from "${q.name}"?\n\n(Undo with Ctrl+Z.)`)) return;
  for (const f of atFeatures(q)) if (f.properties) delete f.properties[col];
  q.fields = (q.fields || []).filter(c => c !== col); if (q.fieldTypes) delete q.fieldTypes[col];
  const st = styleOf(q); const was = st.field === col; if (was) { st.field = null; st.mode = 'single'; st.classes = []; }
  atRefreshLayer(q, true); logChange('field deleted', `${q.name}: ${col}`); renderAttrPane();
}
function atCSV(q) {
  const cols = atColumns(q), qt = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [cols.map(qt).join(',')].concat(atFeatures(q).map(f => cols.map(c => qt(f.properties?.[c])).join(','))).join('\r\n') + '\r\n';
}
$('dr-tbl')?.addEventListener('click', () => { const q = drawnLayers().find(x => x.id === $('dr-into').value); if (q) openAttrTable(q); });
$('at-layer')?.addEventListener('change', (e) => { atSt.qid = e.target.value; atSt.page = 0; atSt.sort = null; renderAttrPane(); });
$('at-filter')?.addEventListener('input', (e) => { atSt.filter = e.target.value; atSt.page = 0; renderAttrPane(); });
$('at-addfield')?.addEventListener('click', () => {
  const q = atLayers().find(x => x.id === atSt.qid), err = atAddField(q, $('at-newname').value, $('at-newtype').value);
  $('at-msg').textContent = err; if (!err) { $('at-newname').value = ''; renderAttrPane(); }
});
$('at-csv')?.addEventListener('click', () => { const q = atLayers().find(x => x.id === atSt.qid); if (q) download(`${q.name.replace(/[^\w\-]+/g, '_')}_attributes.csv`, '﻿' + atCSV(q), 'text/csv'); });

/** The attributes (name + type) set up for a NEW drawn layer: rows in the Draw pane, + to add another. */
var drFields = [];
function drawExtraSpec() {
  const seen = new Set(['name', 'note']), out = [];
  for (const f of drFields) {
    const name = String(f.name || '').trim().replace(/^_+/, '');
    if (!name || seen.has(name.toLowerCase())) continue; seen.add(name.toLowerCase());
    out.push({ name, type: FIELD_TYPES.some(([k]) => k === f.type) ? f.type : 'text' });
  }
  return out;
}
function renderDrawFieldRows() {
  const box = $('dr-fieldrows'); if (!box) return;
  box.innerHTML = drFields.map((f, i) => `<div class="row dr-frow"><input data-i="${i}" class="dr-fn" value="${esc(f.name)}" placeholder="attribute name" style="flex:1;min-width:0"><select data-i="${i}" class="dr-ft">${FIELD_TYPES.map(([k, t]) => `<option value="${k}" ${f.type === k ? 'selected' : ''}>${t}</option>`).join('')}</select><button type="button" class="small-btn dr-fx" data-i="${i}" title="Remove this attribute">×</button></div>`).join('');
  box.querySelectorAll('.dr-fn').forEach(el => { el.oninput = () => { drFields[+el.dataset.i].name = el.value; renderDrawPane(); }; });
  box.querySelectorAll('.dr-ft').forEach(el => { el.onchange = () => { drFields[+el.dataset.i].type = el.value; renderDrawPane(); }; });
  box.querySelectorAll('.dr-fx').forEach(el => { el.onclick = () => { drFields.splice(+el.dataset.i, 1); renderDrawFieldRows(); renderDrawPane(); }; });
}
$('dr-addfield')?.addEventListener('click', () => { drFields.push({ name: '', type: 'text' }); renderDrawFieldRows(); renderDrawPane(); box_focus(); });
function box_focus() { const l = [...document.querySelectorAll('#dr-fieldrows .dr-fn')].at(-1); l?.focus(); }
function renderDrawPane() {
  if (!$('dr-into')) return;
  const keep = $('dr-into').value, ls = drawnLayers();
  $('dr-into').innerHTML = `<option value="">(a new layer)</option>` + ls.map(q => `<option value="${esc(q.id)}">${esc(q.name)} (${q.drawnKind}, ${fmtNum(project.localLayers[q.id].features.length)})</option>`).join('');
  if ([...$('dr-into').options].some(o => o.value === keep)) $('dr-into').value = keep;
  const q = ls.find(x => x.id === $('dr-into').value);
  $('dr-w-lname').hidden = !!q; $('dr-w-fields').hidden = !!q;
  { const specs = q ? (q.fields || []).filter(c => !['name', 'note', '_fid'].includes(c) && !atHidden(c)).map(c => ({ name: c, type: atTypeOf(q, c) })) : drawExtraSpec();
    const keepV = Object.fromEntries([...document.querySelectorAll('#dr-extra [data-c]')].map(i => [i.dataset.c, i.value]));
    const inputFor = (x) => x.type === 'boolean' ? `<select data-c="${esc(x.name)}">${['', 'yes', 'no'].map(o => `<option value="${o}" ${keepV[x.name] === o ? 'selected' : ''}>${o || '(empty)'}</option>`).join('')}</select>`
      : `<input data-c="${esc(x.name)}" ${x.type === 'date' ? 'type="date"' : isNumType(x.type) ? 'inputmode="decimal"' : ''} value="${esc(keepV[x.name] ?? '')}" placeholder="optional">`;
    $('dr-extra').innerHTML = specs.map(x => `<label class="block">${esc(x.name)} <span class="muted small">${(FIELD_TYPES.find(([k]) => k === x.type) || [0, x.type])[1]}</span> ${inputFor(x)}</label>`).join('');
    $('dr-tbl').hidden = !q; }
  $('dr-kind').disabled = !!q || tool === 'draw'; if (q) $('dr-kind').value = q.drawnKind;
  const on = tool === 'draw';
  $('dr-start').textContent = on ? 'Stop drawing' : 'Start drawing';
  $('dr-finish').disabled = !on || !drawSt || drawSt.pts.length < (drawSt.kind === 'polygon' ? 3 : 2) || drawSt.kind === 'point';
  $('dr-del').disabled = !q;
  const n = drawSt?.pts.length || 0;
  renderDrawShapes(q);
  document.querySelectorAll('.dr-mode').forEach(b => b.classList.toggle('active', on && b.dataset.m === drMode));
  $('dr-addctl').hidden = drMode !== 'add' && on;
  if (typeof sed !== 'undefined' && sed) { edValidate(); edDraw(); renderEditPanel(); }
  $('dr-msg').textContent = on && drMode !== 'add' ? '' : on ? (drawSt?.kind === 'point' ? 'Click on a model: each click makes a point.' : n ? `${n} point${n > 1 ? 's' : ''}: keep clicking; Enter or double-click finishes, Backspace takes the last point back, Esc cancels.` : 'Click on a model to start the shape.') : '';
}
function drawCancel() { drawSt = null; drawClearPreview(); requestRender(); }
function drawBegin() {
  if (!project || !manager.origin) { setMsg('Open a project with models first'); return; }
  const q = drawnLayers().find(x => x.id === $('dr-into').value);
  drMode = 'add'; sed.sel.clear(); sed.v = null;
  drawSt = { kind: q ? q.drawnKind : $('dr-kind').value, pts: [], qid: q?.id || null };
  setTool('draw'); renderDrawPane();
}
function drawAddAbs(p) {
  if (!drawSt) return;
  const last = drawSt.pts.at(-1);
  if (last && Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) < 0.001) return;      // a double-click's second click
  drawSt.pts.push(p);
  if (drawSt.kind === 'point') drawFinish(); else { drawPreview(); renderDrawPane(); }
}
function drawUndoPoint() { if (drawSt?.pts.length) { drawSt.pts.pop(); drawPreview(); renderDrawPane(); } }
async function drawFinish() {
  if (!drawSt) return;
  const { kind, pts } = drawSt;
  if (pts.length < (kind === 'point' ? 1 : kind === 'line' ? 2 : 3)) return;
  const props = { name: $('dr-label').value.trim(), note: $('dr-note').value.trim() };
  const q0 = project.queries.find(x => x.id === drawSt.qid);
  const extra = q0 ? (q0.fields || []).filter(c => !['name', 'note', '_fid'].includes(c) && !atHidden(c)) : drawExtraSpec().map(x => x.name);
  for (const c of extra) {                                   // the other fields of the layer: values typed in the Draw pane, or empty to fill in the table
    const inp = document.querySelector(`#dr-extra [data-c="${CSS.escape(c)}"]`), t = q0 ? atTypeOf(q0, c) : (drawExtraSpec().find(x => x.name === c)?.type || 'text');
    const raw = inp ? inp.value.trim() : ''; const r = coerceField(t, raw);
    if (r.bad) { setMsg(`"${raw}" ${r.bad}: the field "${c}" is left empty for this shape`); props[c] = null; } else props[c] = t === 'text' ? raw : r.v;
  }
  const geometry = kind === 'point' ? { type: 'Point', coordinates: pts[0] }
    : kind === 'line' ? { type: 'LineString', coordinates: pts.map(p => [...p]) }
    : { type: 'Polygon', coordinates: [[...pts.map(p => [...p]), [...pts[0]]]] };
  drawSt.pts = []; drawClearPreview();
  try {
    let q = project.queries.find(x => x.id === drawSt.qid);
    if (!q) {
      const nm = ($('dr-lname').value.trim() || 'Drawn shapes');
      const f = { type: 'Feature', id: 1, properties: { ...props, _fid: 1 }, geometry };
      const ex = drawExtraSpec();
      await addShapeLayer(nm, { features: [f], fields: ['name', 'note', ...ex.map(x => x.name)], hasZ: true, geomType: kind, notes: [] }, 'drawn in the viewer', { noZoom: true });
      q = project.queries.at(-1); q.drawn = true; q.drawnKind = kind; drawSt.qid = q.id;
      renderDrawPane(); $('dr-into').value = q.id;            // the next shapes go into this layer, which can now be edited
      q.fieldTypes = { name: 'text', note: 'text', ...Object.fromEntries(ex.map(x => [x.name, x.type])) };
      logChange('shape drawn', `${nm}: new ${kind} layer`);
    } else {
      const L = project.localLayers[q.id], id = Math.max(0, ...L.features.map(x => +x.id || 0)) + 1;
      L.features.push({ type: 'Feature', id, properties: { ...props, _fid: id }, geometry });
      await runQuery(q);
      logChange('shape drawn', `${q.name}: ${kind} ${id}`);
    }
    markDirty(); renderQueries?.(); renderGeotoolsPane();
  } catch (e) { setMsg(`Could not add the shape: ${e.message}`); }
  renderDrawPane();
}
async function drawDeleteLast() {
  const q = drawnLayers().find(x => x.id === $('dr-into').value); if (!q) return;
  const L = project.localLayers[q.id]; if (L.features.length <= 1) { setMsg('That is the only shape: remove the layer in Contents instead'); return; }
  L.features.pop(); await runQuery(q); markDirty(); renderQueries?.(); renderGeotoolsPane();
}
function drawKey(e) {
  if (tool !== 'draw' || !drawSt || e.target.closest?.('input, textarea, select, [contenteditable=true]')) return;
  if (e.key === 'Enter') { e.preventDefault(); drawFinish(); }
  else if (e.key === 'Escape') { e.preventDefault(); drawCancel(); renderDrawPane(); }
  else if (e.key === 'Backspace') { e.preventDefault(); drawUndoPoint(); }
}
window.addEventListener('keydown', drawKey);
canvas.addEventListener('dblclick', () => { if (tool === 'draw' && drawSt && drawSt.kind !== 'point') drawFinish(); });
$('dr-start').onclick = () => { if (tool === 'draw') { drawCancel(); setTool('select'); } else drawBegin(); };
$('dr-finish').onclick = drawFinish;
$('dr-del').onclick = drawDeleteLast;
$('dr-into').onchange = $('dr-kind').onchange = renderDrawPane;

// ---------------------------------------------------------------------------------------------
// Shape editor (Draw pane): like the digitizing tools of QGIS. Select shapes, move vertices (drag, or type E N Z),
// add a vertex (drag the small square on an edge), delete a vertex or a shape, move shapes, snap heights to the models.
// Source: tool set and behaviour modelled on the QGIS vector digitizing toolbar (Vertex Tool, Select, Move Feature, Delete, Undo / Redo); no QGIS code used (docs/SOURCES.md).
// It edits the layer chosen in "Into" (a layer of your own). Undo / Redo are the project's own (Ctrl+Z / Ctrl+Y).
// ---------------------------------------------------------------------------------------------
var drMode = 'add';                                        // 'add' | 'select' | 'vertex' | 'move'
var sed = { sel: new Set(), v: null, drag: null, handled: false, handles: [], surf: true };
var editGroup = new THREE.Group(); editGroup.renderOrder = 1000; scene.add(editGroup);
const edQ = () => drawnLayers().find(x => x.id === $('dr-into')?.value) || null;
const edFeats = (q) => project.localLayers[q.id].features;
/** Every vertex of a geometry: { c: the coordinate (edited in place), ring, idx, closed, n }. */
function edVerts(g) {
  const out = [];
  const addRing = (ring, closed) => { const n = closed ? ring.length - 1 : ring.length; for (let i = 0; i < n; i++) out.push({ c: ring[i], ring, idx: i, closed, n }); };
  if (g.type === 'Point') out.push({ c: g.coordinates, ring: null, idx: 0, closed: false, n: 1 });
  else if (g.type === 'MultiPoint' || g.type === 'LineString') addRing(g.coordinates, false);
  else if (g.type === 'MultiLineString') g.coordinates.forEach(r => addRing(r, false));
  else if (g.type === 'Polygon') g.coordinates.forEach(r => addRing(r, true));
  else if (g.type === 'MultiPolygon') g.coordinates.forEach(p => p.forEach(r => addRing(r, true)));
  return out;
}
const edRings = (g) => g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : [];
function edSetV(v, x, y, z) {
  const c = v.c; c[0] = x; c[1] = y; if (z !== undefined) c[2] = z; else if (c.length < 3) c[2] = 0;
  if (v.closed && v.idx === 0) { const l = v.ring[v.ring.length - 1]; if (l !== c) { l[0] = c[0]; l[1] = c[1]; l[2] = c[2] ?? 0; } }
}
/** Take a vertex out. Returns '' or why not. */
function edDelV(f, k) {
  const v = edVerts(f.geometry)[k]; if (!v) return 'No vertex chosen';
  if (!v.ring) return 'A point has no vertices to delete: delete the whole shape instead';
  const min = v.closed ? 3 : f.geometry.type === 'MultiPoint' ? 1 : 2;
  if (v.n <= min) return `A ${v.closed ? 'polygon needs at least 3 vertices' : f.geometry.type === 'MultiPoint' ? 'multipoint keeps one point' : 'line needs at least 2 vertices'}: delete the whole shape instead`;
  v.ring.splice(v.idx, 1);
  if (v.closed && v.idx === 0) v.ring[v.ring.length - 1] = v.ring[0].slice();
  return '';
}
/** A new vertex in the middle of the edge after vertex k; returns the index of the new vertex. */
function edInsV(f, k) {
  const vs = edVerts(f.geometry), v = vs[k]; if (!v?.ring) return k;
  const a = v.c, b = v.ring[(v.idx + 1) % (v.closed ? v.n : v.ring.length)] || a;
  v.ring.splice(v.idx + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, ((a[2] || 0) + (b[2] || 0)) / 2]);
  return k + 1;
}
function edValidate() {
  const q = edQ(); if (!q) { sed.sel.clear(); sed.v = null; return; }
  const ids = new Set(edFeats(q).map(f => f.id));
  for (const id of [...sed.sel]) if (!ids.has(id)) sed.sel.delete(id);
  if (sed.v && (!ids.has(sed.v.fid) || !sed.sel.has(sed.v.fid))) sed.v = null;
}
function edDraw() {
  for (const o of [...editGroup.children]) { editGroup.remove(o); o.geometry?.dispose(); o.material?.dispose(); }
  sed.handles = []; sed.arrow = null;
  const q = edQ();
  if (!q || !manager.origin || tool !== 'draw' || drMode === 'add' || !project?.localLayers?.[q.id]) { requestRender(); return; }
  const feats = edFeats(q).filter(f => sed.sel.has(f.id));
  const seg = [], vp = [], vc = [], mp = [], big = [];
  for (const f of feats) {
    const g = f.geometry;
    for (const r of edRings(g)) for (let i = 0; i + 1 < r.length; i++) { const a = toLocal([r[i][0], r[i][1], r[i][2] || 0]), b = toLocal([r[i + 1][0], r[i + 1][1], r[i + 1][2] || 0]); seg.push(a.x, a.y, a.z, b.x, b.y, b.z); }
    if (g.type === 'Point' || g.type === 'MultiPoint') for (const v of edVerts(g)) { const p = toLocal([v.c[0], v.c[1], v.c[2] || 0]); big.push(p.x, p.y, p.z); }
    if (drMode !== 'vertex') continue;
    const vs = edVerts(g);
    vs.forEach((v, k) => {
      const p = toLocal([v.c[0], v.c[1], v.c[2] || 0]), on = sed.v && sed.v.fid === f.id && sed.v.k === k;
      vp.push(p.x, p.y, p.z); vc.push(on ? 1 : 1, on ? 0.82 : 1, on ? 0.1 : 1);
      sed.handles.push({ kind: 'v', f, k, pos: p });
      if (v.ring && (v.closed || v.idx < v.n - 1)) {
        const nb = v.ring[(v.idx + 1) % (v.closed ? v.n : v.ring.length)], q2 = toLocal([(v.c[0] + nb[0]) / 2, (v.c[1] + nb[1]) / 2, ((v.c[2] || 0) + (nb[2] || 0)) / 2]);
        mp.push(q2.x, q2.y, q2.z); sed.handles.push({ kind: 'm', f, k, pos: q2 });
      }
    });
  }
  const add = (o) => { o.renderOrder = 1000; editGroup.add(o); };
  if (seg.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3)); add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x19d3ff, depthTest: false, transparent: true }))); }
  if (big.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(big, 3)); add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x19d3ff, size: 13, sizeAttenuation: false, depthTest: false, map: handleTex, transparent: true, alphaTest: 0.3 }))); }
  if (mp.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(mp, 3)); add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xcfe9ff, size: 7, sizeAttenuation: false, depthTest: false, map: handleTex, transparent: true, alphaTest: 0.3 }))); }
  if (vp.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(vp, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(vc, 3)); add(new THREE.Points(g, new THREE.PointsMaterial({ size: 12, sizeAttenuation: false, depthTest: false, vertexColors: true, map: handleTex, transparent: true, alphaTest: 0.3 }))); }
  edMakeArrow(q, feats);
  requestRender();
}
/** The "raise / lower" arrow: stands on the selected shapes (Move) or on the chosen vertex (Vertices); drag it up or down to change the height. */
function edMakeArrow(q, feats) {
  let pts = null;
  if (drMode === 'move' && feats.length) pts = feats.flatMap(f => edVerts(f.geometry).map(v => v.c));
  else if (drMode === 'vertex' && sed.v) { const f = feats.find(x => x.id === sed.v.fid), v = f && edVerts(f.geometry)[sed.v.k]; if (v) pts = [v.c]; }
  if (!pts?.length) return;
  const n = pts.length, c = [0, 1, 2].map(i => pts.reduce((a, p) => a + (p[i] || 0), 0) / n);
  if (drMode === 'move') c[2] = Math.max(...pts.map(p => p[2] || 0));
  const a = toLocal(c), grp = new THREE.Group(), mat = new THREE.MeshBasicMaterial({ color: 0xff7a00, depthTest: false, transparent: true });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.75, 8), mat); shaft.rotation.x = Math.PI / 2; shaft.position.z = 0.375;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.25, 12), mat); head.rotation.x = Math.PI / 2; head.position.z = 0.875;
  const down = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.16, 12), mat); down.rotation.x = -Math.PI / 2; down.position.z = -0.08;
  grp.add(shaft, head, down); grp.renderOrder = 1001; grp.traverse(o => { o.renderOrder = 1001; });
  grp.position.copy(a); editGroup.add(grp); sed.arrow = { obj: grp, a }; edArrowScale();
}
/** Keep the arrow the same size on screen. */
function edArrowScale() {
  const A = sed.arrow; if (!A) return;
  const d = camera.isOrthographicCamera ? (camera.top - camera.bottom) / camera.zoom * 2.2 : camera.position.distanceTo(A.a);
  A.obj.scale.setScalar(Math.max(0.01, d * (camera.isOrthographicCamera ? 0.07 : 0.16))); A.len = A.obj.scale.x;
}
controls.addEventListener('change', () => { if (sed.arrow) { edArrowScale(); } });
/** Is the pointer on the arrow (its shaft or head, within 10 px)? */
function edArrowHit(e) {
  const A = sed.arrow; if (!A) return false;
  const r = canvas.getBoundingClientRect(), p0 = A.a.clone(), p1 = A.a.clone().add(new THREE.Vector3(0, 0, A.len));
  const s = (v) => { const q = v.clone().project(camera); return [(q.x + 1) / 2 * r.width, (1 - q.y) / 2 * r.height]; };
  const [x0, y0] = s(p0), [x1, y1] = s(p1), px = e.clientX - r.left, py = e.clientY - r.top, dx = x1 - x0, dy = y1 - y0, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / l)) : 0;
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy)) <= 11;
}
/** Height along the vertical line through `a` that is nearest to the mouse ray (the arrow is dragged along that line). */
function edArrowT(e, a) {
  const ray = edRay(e).ray, d = ray.direction, w0 = ray.origin.clone().sub(a), b = d.z, den = 1 - b * b;
  if (den < 1e-4) return null;                                     // looking straight down the arrow: no height can be read
  const dd = d.dot(w0), ee = w0.z;
  return (ee - b * dd) / den * 1;                                  // parameter t along (0,0,1) of the closest point
}
/** The drawn shape under the pointer: { q, f } (the real feature of the layer). */
function edFeatureAt(x, y) {
  const hit = pickAt(x, y); if (!hit) return null;
  let rt = null, f = null;
  if (hit.kind === 'point') { rt = hit.layer; f = rt.pointFeatures?.[hit.index]; }
  else if (hit.kind === 'line') { rt = hit.layer; f = rt.segFeatures?.[hit.segment]; }
  else if (hit.kind === 'fill') { rt = [...queryRuntime.values()].find(r => r.fill === hit.object); f = hit.object.userData.featureOf?.(hit.faceIndex); }
  if (!rt || !f) return null;
  const qid = [...queryRuntime.entries()].find(([, r]) => r === rt)?.[0], q = drawnLayers().find(x => x.id === qid); if (!q) return null;
  const real = edFeats(q).find(x => String(x.id) === String(f.id)); return real ? { q, f: real } : null;
}
function edClick(x, y) {
  if (sed.handled) { sed.handled = false; return; }
  const hit = edFeatureAt(x, y), add = sed.shift;
  if (hit) {
    if ($('dr-into').value !== hit.q.id) { $('dr-into').value = hit.q.id; sed.sel.clear(); sed.v = null; }
    if (add) { if (sed.sel.has(hit.f.id)) sed.sel.delete(hit.f.id); else sed.sel.add(hit.f.id); }
    else { sed.sel.clear(); sed.sel.add(hit.f.id); }
    if (!sed.sel.has(sed.v?.fid)) sed.v = null;
  } else if (!add) { sed.sel.clear(); sed.v = null; }
  renderDrawPane();
}
async function edCommit(q, what) {
  await runQuery(q); markDirty(); logChange('shape edited', `${q.name}: ${what}`);
  renderQueries?.(); renderDrawPane(); requestRender();
}
const edRay = (e) => { const r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera); return ray; };
const edPlaneHit = (e, zLocal) => edRay(e).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -zLocal), new THREE.Vector3());
function edHandleAt(e) {
  const r = canvas.getBoundingClientRect(), v = new THREE.Vector3(); let best = null, bd = 11;
  for (const h of sed.handles) {
    v.copy(h.pos).project(camera);
    const d = Math.hypot((v.x + 1) / 2 * r.width - (e.clientX - r.left), (1 - v.y) / 2 * r.height - (e.clientY - r.top)) + (h.kind === 'm' ? 3 : 0);
    if (d < bd) { bd = d; best = h; }
  }
  return best;
}
canvas.addEventListener('pointerdown', (e) => {
  sed.shift = e.shiftKey;
  if (tool !== 'draw' || (drMode !== 'vertex' && drMode !== 'move') || e.button !== 0 || !manager.origin) return;
  const q = edQ(); if (!q) return;
  if (sed.arrow && edArrowHit(e)) {                                  // the raise / lower arrow
    const a0 = sed.arrow.a.clone(), t0 = edArrowT(e, a0); if (t0 === null) return;
    e.stopImmediatePropagation(); e.preventDefault(); sed.handled = true;
    const feats = edFeats(q).filter(f => sed.sel.has(f.id));
    sed.drag = drMode === 'vertex'
      ? { kind: 'z', q, a: a0, vertex: true, f: feats.find(x => x.id === sed.v.fid), k: sed.v.k, z0: (edVerts(feats.find(x => x.id === sed.v.fid).geometry)[sed.v.k].c[2] || 0), t0, moved: false, what: 'vertex raised' }
      : { kind: 'z', q, a: a0, snap: feats.map(f => [f, JSON.parse(JSON.stringify(f.geometry))]), t0, moved: false, what: `${feats.length} shape${feats.length === 1 ? '' : 's'} raised` };
    controls.enabled = false; try { canvas.setPointerCapture(e.pointerId); } catch { /* */ }
    return;
  }
  if (drMode === 'vertex') {
    const h = edHandleAt(e); if (!h) return;
    e.stopImmediatePropagation(); e.preventDefault(); sed.handled = true;
    let k = h.k; if (h.kind === 'm') k = edInsV(h.f, k);
    sed.v = { fid: h.f.id, k };
    const v = edVerts(h.f.geometry)[k];
    sed.drag = { kind: 'v', q, f: h.f, k, z: (v.c[2] || 0) - manager.origin[2], moved: h.kind === 'm', what: h.kind === 'm' ? 'vertex added' : 'vertex moved' };
  } else {
    const hit = edFeatureAt(e.clientX, e.clientY); if (!hit) return;
    e.stopImmediatePropagation(); e.preventDefault(); sed.handled = true;
    if ($('dr-into').value !== hit.q.id) { $('dr-into').value = hit.q.id; sed.sel.clear(); }
    if (!sed.sel.has(hit.f.id)) { if (!e.shiftKey) sed.sel.clear(); sed.sel.add(hit.f.id); }
    const feats = edFeats(q).filter(f => sed.sel.has(f.id));
    const zs = feats.flatMap(f => edVerts(f.geometry).map(v => v.c[2] || 0)), z0 = (zs.reduce((a, b) => a + b, 0) / (zs.length || 1)) - manager.origin[2];
    const start = edPlaneHit(e, z0); if (!start) return;
    sed.drag = { kind: 'f', q, z: z0, start, snap: feats.map(f => [f, JSON.parse(JSON.stringify(f.geometry))]), moved: false, what: `${feats.length} shape${feats.length === 1 ? '' : 's'} moved` };
  }
  controls.enabled = false; try { canvas.setPointerCapture(e.pointerId); } catch { /* */ }
  edDraw(); renderEditPanel();
}, true);
canvas.addEventListener('pointermove', (e) => {
  const d = sed.drag; if (!d) return;
  e.stopImmediatePropagation();
  const o = manager.origin;
  if (d.kind === 'z') {
    const t = edArrowT(e, d.a); if (t === null) return;
    const dz = Math.round((t - d.t0) * 100) / 100;                   // to the centimetre
    if (d.vertex) { const v = edVerts(d.f.geometry)[d.k]; edSetV(v, v.c[0], v.c[1], d.z0 + dz); }
    else for (const [f, g0] of d.snap) { const g = JSON.parse(JSON.stringify(g0)); for (const v of edVerts(g)) v.c[2] = (v.c[2] || 0) + dz; edCopyGeom(f, g); }
    d.dz = dz; d.moved = true; d.what = `${d.vertex ? 'vertex' : 'shapes'} ${dz >= 0 ? 'raised' : 'lowered'} by ${Math.abs(dz).toFixed(2)} m`;
    const el = $('ed-msg'); if (el) el.textContent = `${dz >= 0 ? 'Raised' : 'Lowered'} by ${Math.abs(dz).toFixed(2)} m`;
    edDraw();                                                         // the handles and the arrow ride with the shape; the height is read against the arrow's first position
    return;
  }
  if (d.kind === 'v') {
    const v = edVerts(d.f.geometry)[d.k]; if (!v) return;
    let p = null;
    if (sed.surf) { const h = pickAt(e.clientX, e.clientY, { noSlab: true }); if (h && (h.kind === 'mesh' || h.kind === 'sectionface') && h.point) p = h.point; }
    if (p) edSetV(v, p.x + o[0], p.y + o[1], p.z + o[2]);
    else { const hh = edPlaneHit(e, d.z); if (!hh) return; edSetV(v, hh.x + o[0], hh.y + o[1]); }
  } else {
    const hh = edPlaneHit(e, d.z); if (!hh) return;
    const dx = hh.x - d.start.x, dy = hh.y - d.start.y;
    for (const [f, g0] of d.snap) { const g = JSON.parse(JSON.stringify(g0)); for (const v of edVerts(g)) { v.c[0] += dx; v.c[1] += dy; } edCopyGeom(f, g); }
  }
  d.moved = true; edDraw();
}, true);
canvas.addEventListener('pointerup', (e) => {
  const d = sed.drag; if (!d) return;
  sed.drag = null; controls.enabled = true; try { canvas.releasePointerCapture(e.pointerId); } catch { /* */ }
  if (d.moved) edCommit(d.q, d.what); else renderDrawPane();
}, true);
function edCopyGeom(f, g) { f.geometry.coordinates = g.coordinates; }
/** The panel under the tool row: what is selected, typed coordinates, move by, delete, snap to models. */
function renderEditPanel() {
  const box = $('ed-panel'); if (!box) return;
  const on = tool === 'draw' && drMode !== 'add', q = edQ();
  box.hidden = !on; if (!on) return;
  const hint = { select: 'Click a shape in the 3D view (Shift+click adds more).', vertex: 'Click a shape, then drag a vertex (white). Drag a small square on an edge to add a vertex. Delete takes the chosen vertex out.', move: 'Drag a shape, or type how far to move the selected shapes.' }[drMode];
  if (!q) { box.innerHTML = `<div class="muted small">Choose the layer to edit in "Into" above (a layer of your own).</div>`; return; }
  const feats = edFeats(q).filter(f => sed.sel.has(f.id)), n = feats.length;
  let h = `<div class="muted small">${hint}</div><div class="small"><b>${n}</b> shape${n === 1 ? '' : 's'} selected in <b>${esc(q.name)}</b> <button type="button" class="small-btn" id="ed-all">Select all</button> <button type="button" class="small-btn" id="ed-none" ${n ? '' : 'disabled'}>Clear</button></div>`;
  if (drMode === 'vertex') {
    h += `<label class="small"><input type="checkbox" id="ed-surf" ${sed.surf ? 'checked' : ''}> A dragged vertex follows the model surface (height too)</label>`;
    const v = sed.v && feats.find(f => f.id === sed.v.fid) ? edVerts(feats.find(f => f.id === sed.v.fid).geometry)[sed.v.k] : null;
    if (v) {
      h += `<div class="small"><b>Vertex ${sed.v.k + 1}</b> · type its coordinates (m, project grid):</div>
        <div class="row wrap small"><label>E <input id="ed-e" type="number" step="any" value="${(+v.c[0]).toFixed(3)}" style="width:8.5em"></label>
        <label>N <input id="ed-n" type="number" step="any" value="${(+v.c[1]).toFixed(3)}" style="width:8.5em"></label>
        <label>Z <input id="ed-z" type="number" step="any" value="${(+(v.c[2] || 0)).toFixed(3)}" style="width:6.5em"></label></div>
        <div class="row wrap"><button type="button" class="small-btn" id="ed-vapply">Apply coordinates</button><button type="button" class="small-btn" id="ed-vsnap" title="Put the vertex on the model surface below it (new height)">Snap to model</button><button type="button" class="small-btn" id="ed-vdel">Delete vertex</button></div>`;
    } else if (n) h += `<div class="muted small">Click a vertex to choose it and type its coordinates.</div>`;
  }
  if (drMode === 'move' && n) h += `<div class="small">Move the selected shapes by (m):</div>
    <div class="row wrap small"><label>E <input id="ed-dx" type="number" step="any" value="0" style="width:7em"></label><label>N <input id="ed-dy" type="number" step="any" value="0" style="width:7em"></label><label>Z <input id="ed-dz" type="number" step="any" value="0" style="width:6em"></label>
    <button type="button" class="small-btn" id="ed-mvapply">Move</button></div>`;
  if (n) h += `<div class="row wrap"><button type="button" class="small-btn" id="ed-snap" title="Give every vertex of the selected shapes the height of the model surface below it">Snap heights to the models</button><button type="button" class="small-btn" id="ed-zoom">Zoom to selection</button><button type="button" class="small-btn" id="ed-del" title="Delete the selected shapes (Delete key)">Delete shape${n === 1 ? '' : 's'}</button></div>`;
  h += `<div id="ed-msg" class="small muted"></div>`;
  box.innerHTML = h;
  const msg = (t, bad) => { const el = $('ed-msg'); if (el) el.innerHTML = bad ? `<span class="warn">${esc(t)}</span>` : esc(t); };
  const $e = (id) => box.querySelector('#' + id);
  $e('ed-all').onclick = () => { for (const f of edFeats(q)) sed.sel.add(f.id); renderDrawPane(); };
  $e('ed-none').onclick = () => { sed.sel.clear(); sed.v = null; renderDrawPane(); };
  if ($e('ed-surf')) $e('ed-surf').onchange = (ev) => { sed.surf = ev.target.checked; };
  if ($e('ed-vapply')) $e('ed-vapply').onclick = async () => {
    const f = feats.find(x => x.id === sed.v.fid), v = edVerts(f.geometry)[sed.v.k]; if (!v) return;
    const E = Number($e('ed-e').value), N = Number($e('ed-n').value), Z = Number($e('ed-z').value);
    if (![E, N, Z].every(Number.isFinite)) return msg('E, N and Z must be numbers', true);
    edSetV(v, E, N, Z); await edCommit(q, `vertex ${sed.v.k + 1} set to ${E.toFixed(2)} ${N.toFixed(2)} ${Z.toFixed(2)}`);
  };
  if ($e('ed-vsnap')) $e('ed-vsnap').onclick = async () => {
    const f = feats.find(x => x.id === sed.v.fid), v = edVerts(f.geometry)[sed.v.k];
    try { const r = drapeLayerOnModels([{ id: 1, properties: {}, geometry: { type: 'Point', coordinates: [v.c[0], v.c[1], 0] } }], 0, false); edSetV(v, v.c[0], v.c[1], r.out[0].geometry.coordinates[2]); if (r.miss) msg('That spot is outside every shown model: the median height was used', true); await edCommit(q, `vertex ${sed.v.k + 1} snapped to the model`); } catch (er) { msg(er.message, true); }
  };
  if ($e('ed-vdel')) $e('ed-vdel').onclick = async () => {
    const f = feats.find(x => x.id === sed.v.fid), why = edDelV(f, sed.v.k); if (why) return msg(why, true);
    const k = sed.v.k; sed.v = null; await edCommit(q, `vertex ${k + 1} deleted`);
  };
  if ($e('ed-mvapply')) $e('ed-mvapply').onclick = async () => {
    const dx = Number($e('ed-dx').value) || 0, dy = Number($e('ed-dy').value) || 0, dz = Number($e('ed-dz').value) || 0;
    for (const f of feats) for (const v of edVerts(f.geometry)) { v.c[0] += dx; v.c[1] += dy; v.c[2] = (v.c[2] || 0) + dz; }
    await edCommit(q, `${n} shape${n === 1 ? '' : 's'} moved by ${dx} ${dy} ${dz}`);
  };
  if ($e('ed-snap')) $e('ed-snap').onclick = async () => {
    try {
      const r = drapeLayerOnModels(feats, 0, false);
      feats.forEach((f, i) => { f.geometry = r.out[i].geometry; });
      await edCommit(q, `heights of ${n} shape${n === 1 ? '' : 's'} snapped to the models`);
      if (r.miss) msg(`${fmtNum(r.miss)} vertices were outside every shown model (median height used)`, true);
    } catch (er) { msg(er.message, true); }
  };
  if ($e('ed-zoom')) $e('ed-zoom').onclick = () => {
    const b = new THREE.Box3(); for (const f of feats) for (const v of edVerts(f.geometry)) b.expandByPoint(toLocal([v.c[0], v.c[1], v.c[2] || 0]));
    if (!b.isEmpty()) { b.expandByScalar(Math.max(1, b.getSize(new THREE.Vector3()).length() * 0.25)); zoomToBox(b); }
  };
  if ($e('ed-del')) $e('ed-del').onclick = edDeleteSelected;
}
async function edDeleteSelected() {
  const q = edQ(); if (!q) return;
  const all = edFeats(q), gone = all.filter(f => sed.sel.has(f.id));
  if (!gone.length) return;
  if (gone.length >= all.length) { setMsg('That would delete every shape of the layer: remove the layer in Contents instead'); const el = $('ed-msg'); if (el) el.innerHTML = '<span class="warn">That would delete every shape of the layer: remove the layer in Contents instead</span>'; return; }
  project.localLayers[q.id].features = all.filter(f => !sed.sel.has(f.id)); sed.sel.clear(); sed.v = null;
  await edCommit(q, `${gone.length} shape${gone.length === 1 ? '' : 's'} deleted`);
}
function edSetMode(mode) {
  drMode = mode; sed.drag = null;
  if (mode === 'add') { drawBegin(); return; }
  drawCancel(); if (tool !== 'draw') setTool('draw');
  renderDrawPane();
}
document.querySelectorAll('.dr-mode').forEach(b => { b.onclick = () => edSetMode(b.dataset.m); });
$('ed-undo').onclick = async () => { if (tool === 'draw' && drMode === 'add' && drawSt?.pts.length) drawUndoPoint(); else { await undoStep(-1); renderDrawPane(); } };
$('ed-redo').onclick = async () => { await undoStep(1); renderDrawPane(); };
window.addEventListener('keydown', (e) => {
  if (tool !== 'draw' || drMode === 'add' || e.target.closest?.('input, textarea, select, [contenteditable=true]')) return;
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    if (drMode === 'vertex' && sed.v) { $('ed-vdel')?.click(); } else edDeleteSelected();
  } else if (e.key === 'Escape') { sed.sel.clear(); sed.v = null; renderDrawPane(); }
});
// pick a vertex by clicking... (done in the pointerdown above); clicking a shape's number in the list selects it
document.addEventListener('click', (e) => {
  const n = e.target.closest?.('#dr-shapes .dr-row > .muted'); if (!n) return;
  const id = n.parentElement.dataset.id, q = edQ(); if (!q) return;
  const f = edFeats(q).find(x => String(x.id) === id); if (!f) return;
  sed.sel.clear(); sed.sel.add(f.id); sed.v = null;
  if (drMode === 'add' || tool !== 'draw') { drMode = 'select'; drawCancel(); if (tool !== 'draw') setTool('draw'); }
  renderDrawPane();
});

function renderGeotoolsPane() {
  renderExportLayers(); renderDrawPane();
  const t = GT[$('gt-tool').value] || GT.buffer, keepA = $('gt-a').value, keepB = $('gt-b').value;
  const dems = rasterList().filter(r => rasterRT.get(r.id)?.data?.kind === 'dem'), lay = toolLayers();
  const kindOf = (q) => { const f = geoFeatures(q)[0]; return f ? G.geomKind(f.geometry) : ''; };
  const opt = (q) => `<option value="${esc(q.id)}">${esc(q.name)} (${kindOf(q)}, ${fmtNum(geoFeatures(q).length)})</option>`;
  const demOpts = dems.length ? dems.map(r => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('') : '<option value="">(no DEM: add one in Rasters)</option>';
  const layOpts = lay.length ? lay.map(opt).join('') : '<option value="">(no layer with shapes)</option>';
  const polyOpts = lay.filter(q => kindOf(q) === 'polygon').map(opt).join('') || '<option value="">(no polygon layer)</option>';
  const ptOpts = lay.filter(q => kindOf(q) === 'point').map(opt).join('') || '<option value="">(no point layer)</option>';
  const allRas = rasterList().filter(r => rasterRT.get(r.id)?.data);
  const rasOpts = allRas.length ? allRas.map(r => `<option value="${esc(r.id)}">${esc(r.name)} (${rasterRT.get(r.id).data.kind === 'dem' ? 'DEM' : 'picture'})</option>`).join('') : '<option value="">(no raster: add one in Rasters)</option>';
  $('gt-a-label').textContent = t.a; $('gt-b-label').textContent = t.b || '';
  $('gt-w-a').hidden = !!t.multi; $('gt-w-rlist').hidden = !t.multi;
  if (t.multi) {
    const on = new Set([...$('gt-rlist').querySelectorAll('input:checked')].map(x => x.value));
    $('gt-rlist').innerHTML = allRas.map(r => `<label class="block"><input type="checkbox" value="${esc(r.id)}" ${on.has(r.id) ? 'checked' : ''}> ${esc(r.name)} <span class="muted">(${rasterRT.get(r.id).data.kind === 'dem' ? 'DEM' : 'picture'}, ${rasterRT.get(r.id).data.width} × ${rasterRT.get(r.id).data.height})</span></label>`).join('') || '<div class="muted">No raster: add one in Rasters.</div>';
    $('gt-rlist').querySelectorAll('input').forEach(x => { x.onchange = updateGtRasterInfo; });
  }
  $('gt-a').innerHTML = t.ras ? rasOpts : t.dem ? demOpts : (t.a === 'Polygons' || $('gt-tool').value === 'dissolve' ? polyOpts : layOpts);
  $('gt-b').innerHTML = t.demB ? demOpts : t.bAny ? layOpts : $('gt-tool').value === 'count' ? ptOpts : polyOpts;
  if ([...$('gt-a').options].some(o => o.value === keepA)) $('gt-a').value = keepA;
  if ([...$('gt-b').options].some(o => o.value === keepB)) $('gt-b').value = keepB;
  $('gt-w-b').hidden = !t.b;
  for (const c of GT_CTRL) $(`gt-w-${c}`).hidden = !t.show.includes(c);
  $('gt-w-plyr').hidden = !t.show.includes('plyr') || $('gt-zsrc').value === 'model';
  $('gt-help').textContent = t.help;
  const ci = $('gt-cite'); ci.hidden = !t.cite; ci.innerHTML = t.cite ? `<b>Method and citation.</b> ${esc(RL.REFERENCES[t.cite])}<br>${esc(RL.REFERENCES.rvt)}` : '';
  fillGtFields(); updateGtRasterInfo();
  if (!$('gt-name').dataset.touched) $('gt-name').value = '';
}
/** The current cell size of the chosen raster(s), under the tool's boxes. */
function updateGtRasterInfo() {
  const t = GT[$('gt-tool').value] || {}, el = $('gt-rinfo'); if (!el) return;
  const ids = t.multi ? [...$('gt-rlist').querySelectorAll('input:checked')].map(x => x.value) : [$('gt-a').value];
  const ds = ids.map(id => rasterRT.get(id)?.data).filter(Boolean);
  el.textContent = !t.ras || !ds.length ? '' : ds.map(d => `${d.width} × ${d.height} cells of ${((d.bbox[2] - d.bbox[0]) / d.width).toFixed(3)} × ${((d.bbox[3] - d.bbox[1]) / d.height).toFixed(3)} m`).join(' · ');
}
// ---- "Only change some features": conditions on the attribute columns (Trench is R AND Context is one of 4, 7, 10-15 ...)
var gtFilt = [];                                           // [{ col, op, val }]
const FILT_OPS = { is: 'is', isnot: 'is not', in: 'is one of (4, 7, 10-15)', has: 'contains', starts: 'starts with' };
const fNorm = (v) => String(v ?? '').trim().toLowerCase();
function filtTest(c, props) {
  const raw = props?.[c.col], v = fNorm(raw), want = fNorm(c.val);
  if (!c.col || want === '') return true;                  // an unfinished condition does nothing
  const num = (s) => (s !== '' && Number.isFinite(Number(s))) ? Number(s) : null;
  if (c.op === 'is') return v === want || (num(v) !== null && num(v) === num(want));
  if (c.op === 'isnot') return !(v === want || (num(v) !== null && num(v) === num(want)));
  if (c.op === 'has') return v.includes(want);
  if (c.op === 'starts') return v.startsWith(want);
  if (c.op === 'in') {
    return want.split(/[,;\s]+/).filter(Boolean).some(tok => {
      const r = tok.match(/^(-?[\d.]+)\s*(?:-|\.\.|to)\s*(-?[\d.]+)$/);
      if (r && num(v) !== null) return num(v) >= Math.min(+r[1], +r[2]) && num(v) <= Math.max(+r[1], +r[2]);
      return v === tok || (num(v) !== null && num(v) === num(tok));
    });
  }
  return true;
}
const filtMask = (features) => features.map(f => gtFilt.every(c => filtTest(c, f.properties)));
function filtColumns(q) { const k = new Set(); for (const x of (q ? geoFeatures(q) : []).slice(0, 300)) for (const n of Object.keys(x.properties || {})) if (!n.startsWith('_')) k.add(n); return [...k]; }
function renderGtFilt() {
  const box = $('gt-filt-rows'); if (!box) return;
  const q = project?.queries.find(x => x.id === $('gt-a').value), cols = filtColumns(q), feats = q ? geoFeatures(q) : [];
  box.innerHTML = gtFilt.map((c, i) => {
    const vals = c.col ? [...new Set(feats.slice(0, 3000).map(f => String(f.properties?.[c.col] ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).slice(0, 300) : [];
    return `<div class="row wrap small" data-i="${i}"><select data-k="col" style="max-width:9em"><option value="">(column)</option>${cols.map(n => `<option ${n === c.col ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
      <select data-k="op">${Object.entries(FILT_OPS).map(([k, l]) => `<option value="${k}" ${k === c.op ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <input data-k="val" list="gt-fv-${i}" value="${esc(c.val)}" placeholder="value" style="width:8em"><datalist id="gt-fv-${i}">${vals.map(v => `<option value="${esc(v)}">`).join('')}</datalist>
      <button type="button" class="small-btn" data-del="${i}" title="Remove this condition">✕</button></div>`;
  }).join('');
  box.querySelectorAll('[data-k]').forEach(el => { el.onchange = el.oninput = () => { const i = +el.closest('[data-i]').dataset.i; if (!gtFilt[i]) return; gtFilt[i][el.dataset.k] = el.value; if (el.dataset.k === 'col') renderGtFilt(); else updateGtFiltCount(); }; });
  box.querySelectorAll('[data-del]').forEach(b => { b.onclick = () => { gtFilt.splice(+b.dataset.del, 1); renderGtFilt(); }; });
  updateGtFiltCount();
}
function updateGtFiltCount() {
  const el = $('gt-filt-n'); if (!el) return;
  const q = project?.queries.find(x => x.id === $('gt-a').value), feats = q ? geoFeatures(q) : [];
  const live = gtFilt.filter(c => c.col && fNorm(c.val) !== '');
  el.textContent = live.length ? `${fmtNum(filtMask(feats).filter(Boolean).length)} of ${fmtNum(feats.length)} features selected` : (feats.length ? `all ${fmtNum(feats.length)} features` : '');
}
$('gt-fcc').onclick = () => {                                  // Check: parse the formula and show its value for the first features
  const m = $('gt-fcm');
  try {
    const q = layerOf($('gt-a').value), fs = geoFeatures(q), tree = FC.parseExpression($('gt-fce').value), cols = new Set(); fs.forEach(f => Object.keys(f.properties || {}).forEach(k => { if (!k.startsWith('_')) cols.add(k); }));
    const bad = (function walk(n) { if (!n || typeof n !== 'object') return null; if (n.n === 'col' && !cols.has(n.v)) return n.v; for (const k of ['a', 'b']) { const r = walk(n[k]); if (r) return r; } for (const a of n.args || []) { const r = walk(a); if (r) return r; } return null; })(tree);
    if (bad) throw new Error(`There is no column "${bad}". Columns here: ${[...cols].slice(0, 12).join(', ')}${cols.size > 12 ? ', …' : ''}`);
    const blank = Object.fromEntries([...cols].map(c => [c, null]));
    const vals = fs.slice(0, 3).map(f => { const v = FC.evaluateFor(tree, { properties: { ...blank, ...(f.properties || {}) }, geometry: f.geometry }); return v === null ? '(empty)' : typeof v === 'string' ? `"${v}"` : String(v); });
    m.className = 'small'; m.textContent = `The formula reads correctly. First ${vals.length}: ${vals.join(' · ')}`;
  } catch (e) { m.className = 'small warn'; m.textContent = e.message; }
};
$('gt-filt-add').onclick = () => { gtFilt.push({ col: '', op: 'is', val: '' }); renderGtFilt(); };
/** Run `tool(subset)` on the selected features only and put the results back among the untouched ones. Returns { sel, merge(outSubset) }. */
function filtApply(fa) {
  const mask = filtMask(fa), n = mask.filter(Boolean).length;
  if (!n) throw new Error('No feature matches the conditions: check the column and the value (the list under the value box shows what the column holds).');
  const only = $('gt-filt-only').checked;
  return { subset: fa.filter((_, i) => mask[i]), n, mask, merge: (outSub, extra) => {
    let j = 0; const res = [];
    fa.forEach((f, i) => { if (mask[i]) res.push(outSub[j++]); else if (!only) res.push({ id: f.id, properties: { ...(f.properties || {}), ...(extra || {}) }, geometry: f.geometry }); });
    return res;
  } };
}
function fillGtFields() {
  const qa = project.queries.find(q => q.id === $('gt-a').value), qb = project.queries.find(q => q.id === $('gt-b').value);
  const names = (q) => { const f = q ? geoFeatures(q) : []; const k = new Set(); for (const x of f.slice(0, 200)) for (const n of Object.keys(x.properties || {})) if (!n.startsWith('_')) k.add(n); return [...k]; };
  $('gt-field').innerHTML = '<option value="">(all together)</option>' + names(qa).map(n => `<option>${esc(n)}</option>`).join('');
  const numeric = names(qb).filter(n => geoFeatures(qb).some(f => Number.isFinite(Number(f.properties?.[n])) && f.properties[n] !== '' && f.properties[n] !== null));
  $('gt-ctxf').innerHTML = '<option value="">(find it automatically)</option>' + names(qa).map(n => `<option>${esc(n)}</option>`).join('');
  renderGtFilt();
  { const keep = $('gt-plyr').value, polys = toolLayers().filter(q => geoFeatures(q).length && G.geomKind(geoFeatures(q)[0].geometry) === 'polygon');
    $('gt-plyr').innerHTML = (layerDef('context_polygons') ? `<option value="__db">${T.Context} polygons (database)</option>` : '') + polys.map(q => `<option value="${esc(q.id)}">${esc(q.name)}</option>`).join('') || '<option value="">(no polygon layer)</option>';
    if ([...$('gt-plyr').options].some(o => o.value === keep)) $('gt-plyr').value = keep; }
  $('gt-sum').innerHTML = '<option value="">(nothing)</option>' + numeric.map(n => `<option>${esc(n)}</option>`).join('');
}
/** Make an ordinary shapes layer from tool results (properties starting with _ are dropped). */
async function emitLayer(name, features, note) {
  if (!features.length) throw new Error('The result is empty: nothing to make a layer from.');
  const fields = []; features.forEach((f, i) => { f.id = i + 1; for (const k of Object.keys(f.properties || {})) if (!k.startsWith('_') && !fields.includes(k)) fields.push(k); });
  for (const f of features) for (const k of Object.keys(f.properties)) if (k.startsWith('_')) delete f.properties[k];
  let hasZ = false; const chk = (c) => { if (typeof c[0] === 'number') hasZ = hasZ || c.length > 2; else c.forEach(chk); }; for (const f of features) chk(f.geometry.coordinates);
  return addShapeLayer(name, { features, fields, hasZ, geomType: G.geomKind(features[0].geometry), notes: [note] }, 'tool');
}
const demData = (id) => { const d = rasterRT.get(id)?.data; if (!d || d.kind !== 'dem') throw new Error('Choose a loaded DEM.'); return d; };
const layerOf = (id) => { const q = project.queries.find(x => x.id === id); if (!q || !geoFeatures(q).length) throw new Error('Choose a layer with shapes.'); return q; };
/** Work out a derived raster again from its recipe: { op, from, from2?, params?, clip? (polygon geometries) }. */
const rasterDataOf = (id) => { const d = rasterRT.get(id)?.data; if (!d) throw new Error('A raster this one is made from is not loaded.'); return d; };
function computeDerived(dr) {
  const p = dr.params || {};
  if (dr.op === 'mosaic' || dr.op === 'resample' || dr.op === 'cliprast') return computeRasterOp(dr, p);
  const src = demData(dr.from);
  if (dr.op === 'hillshade') return G.hillshade(src, p);
  if (dr.op === 'slope') return G.slopeImage(src, p.zFactor || 1);
  if (dr.op === 'aspect') return G.aspectImage(src, p.zFactor || 1);
  if (dr.op === 'clipdem') return G.clipDemToPolygons(src, dr.clip.map(geometry => ({ geometry })));
  if (dr.op === 'diff') return G.demDifference(src, demData(dr.from2)).image;
  if (RELIEF_OPS[dr.op]) return RL[RELIEF_OPS[dr.op].fn](src, reliefArgs(dr));
  throw new Error(`unknown tool ${dr.op}`);
}
const RELIEF_OPS = { mhill: { fn: 'multiHillshade' }, svf: { fn: 'skyViewFactor' }, openpos: { fn: 'openness' }, openneg: { fn: 'openness' }, lrm: { fn: 'localRelief' }, vat: { fn: 'vat' }, vatflat: { fn: 'vat' }, vatsteep: { fn: 'vat' }, cvat: { fn: 'cvat' } };
const reliefArgs = (dr) => { const p = dr.params || {}; return { radius: p.radius, directions: p.directions, altitude: p.altitude, zFactor: p.zFactor, negative: dr.op === 'openneg', terrain: dr.op === 'vatflat' ? 'flat' : dr.op === 'vatsteep' ? 'steep' : 'general', weightFlat: p.weightFlat }; };
/** The same as computeDerived, but in a worker with the bar `t` showing real progress (used when a tool is run by hand). */
async function computeDerivedAsync(dr, t) {
  const p = dr.params || {};
  if (dr.op === 'mosaic') return gcalc(t, 'mosaicRasters', dr.froms.map(rasterDataOf), { cell: p.cell || 0 });
  if (dr.op === 'resample') return gcalc(t, 'resampleRaster', rasterDataOf(dr.from), { cell: p.cell, method: p.method });
  if (dr.op === 'cliprast') { const d = rasterDataOf(dr.from), polys = dr.clip.map(geometry => ({ geometry })); return gcalc(t, d.kind === 'dem' ? 'clipDemToPolygons' : 'clipImageToPolygons', d, polys); }
  const src = demData(dr.from);
  if (dr.op === 'hillshade') return gcalc(t, 'hillshade', src, p);
  if (dr.op === 'slope') return gcalc(t, 'slopeImage', src, p.zFactor || 1);
  if (dr.op === 'aspect') return gcalc(t, 'aspectImage', src, p.zFactor || 1);
  if (dr.op === 'clipdem') return gcalc(t, 'clipDemToPolygons', src, dr.clip.map(geometry => ({ geometry })));
  if (dr.op === 'diff') return (await gcalc(t, 'demDifference', src, demData(dr.from2))).image;
  if (RELIEF_OPS[dr.op]) return calc(t, './relief.js', RELIEF_OPS[dr.op].fn, [src, reliefArgs(dr)]);
  return computeDerived(dr);
}
function computeRasterOp(dr, p) {
  if (dr.op === 'mosaic') return G.mosaicRasters(dr.froms.map(rasterDataOf), { cell: p.cell || 0 });
  if (dr.op === 'resample') return G.resampleRaster(rasterDataOf(dr.from), { cell: p.cell, method: p.method });
  if (dr.op === 'cliprast') { const d = rasterDataOf(dr.from), polys = dr.clip.map(geometry => ({ geometry })); return d.kind === 'dem' ? G.clipDemToPolygons(d, polys) : G.clipImageToPolygons(d, polys); }
  throw new Error(`unknown tool ${dr.op}`);
}
/** The DEM a derived picture is laid on: its source when that is a DEM, else the DEM its (picture) source is laid on. */
function derivedOnDem(dr) {
  const id = dr.from || dr.froms?.[0], s = rasterList().find(x => x.id === id);
  if (!s) return null;
  return rasterRT.get(s.id)?.data?.kind === 'dem' ? s.id : (s.onDem || null);
}
function addDerivedRaster(name, dr, precomputed = null) {
  const data = precomputed || computeDerived(dr);
  const r = { id: crypto.randomUUID?.() || String(Date.now() + Math.random()), name, derived: dr, kind: data.kind, visible: true, opacity: data.kind === 'image' ? 0.7 : 1,
              z: null, onDem: data.kind === 'image' ? derivedOnDem(dr) : null, detail: 1024 };
  rasterRT.set(r.id, { data }); rasterList().push(r);
  buildRaster(r); logChange('raster made', `${name} (${dr.op})`); markDirty(); renderRasterPane(); renderTree();
  return r;
}
// Heights from the models -> fix list: the changed shapes of a database layer, as reviewed SQL updates.
let pendingFix = null;
function showFixRow() {
  const row = $('gt-fixrow'); if (!row) return;
  const p = pendingFix; pendingFix = null; row.hidden = true; $('gt-fixmsg').textContent = '';
  if (!p) { sendFix = null; return; }
  sendFix = p; const ed = layerDef(p.src.layer)?.edit, n = p.pairs.filter(x => x.changed).length;
  row.hidden = false; $('gt-tofix').disabled = !ed || !n;
  $('gt-tofix').textContent = `Send ${fmtNum(n)} changed shape${n === 1 ? '' : 's'} to the fix list`;
  $('gt-fixmsg').textContent = !ed ? `${p.src.name} is not a database layer that can be corrected (no [layers.…edit] in config.toml), so there is nothing to send.` : !n ? 'No shape needed new heights.' : 'Goes to Edit → Edit geometry → fix list for review; the database is not changed.';
}
let sendFix = null;
function sendHeightsToFixList() {
  const p = sendFix; if (!p) return;
  const q = p.src, ed = layerDef(q.layer)?.edit; if (!ed) return;
  const rows = p.pairs.filter(x => x.changed && x.src.properties?.[ed.key] !== undefined && x.src.properties?.[ed.key] !== null);
  const skipped = p.pairs.filter(x => x.changed).length - rows.length;
  let list = geomEdits().slice();
  for (const x of rows) {
    const keyValue = x.src.properties[ed.key];
    list = list.filter(e => !(e.layer === q.layer && String(e.keyValue) === String(keyValue)));
    list.push({ id: crypto.randomUUID?.() || String(Date.now() + Math.random()), layer: q.layer, layerLabel: q.name, label: geoLabel(q, x.src),
      table: ed.table, keyCol: ed.key, geomCol: ed.geom, keyValue, before: x.src._origGeometry || x.src.geometry, after: x.out.geometry,
      note: 'Z taken from the 3D models (Heights from the 3D models)', crs: project.settings?.crs || 32635, at: new Date().toISOString() });
  }
  project.geomEdits = list;
  logChange('geometry fix', `${rows.length} shape(s) of ${q.name} given heights from the models`);
  markDirty();
  for (const qq of project.queries.filter(x => x.layer === q.layer)) buildFeatures(qq);
  renderGeoList?.();
  $('gt-tofix').disabled = true; sendFix = null;
  $('gt-fixmsg').textContent = `${fmtNum(rows.length)} added to the fix list (Edit → Edit geometry).${skipped ? ` ${skipped} left out: no ${ed.key} on the record.` : ''}`;
}
/** uuid -> model key ("P/67") of every context, from the project's contexts layer (and the context outlines as a second source). */
let ctxUuidMap = null;
async function contextUuidMap() {
  if (ctxUuidMap) return ctxUuidMap;
  const map = new Map();
  const add = (u, k) => { if (u && k && !map.has(String(u).toLowerCase())) map.set(String(u).toLowerCase(), String(k)); };
  if (project?.database !== 'none') {
    try {
      const jl = joinLayerDef();
      if (jl) { const fc = await api.features(jl.name, [], project.crs); for (const f of fc.features) { const p = f.properties || {}; add(p.uuid ?? f.id, p[project.joinField || 'model_key'] ?? p.model_key); } }
    } catch { /* the outlines below may still do */ }
    try {
      if (layerDef('context_polygons')) { const fc = await api.features('context_polygons', [], project.crs); for (const f of fc.features) { const p = f.properties || {}; add(p.context_uuid, p.context_key); } }
    } catch { /* no outlines layer */ }
  }
  if (map.size) ctxUuidMap = map;
  return map;
}
const UUID_TXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How the points of a layer find their context: by uuid when a column holds context uuids (the safe way: numbers and trench letters
 *  can be mistyped), else by trench + context number. Returns { keyOf(props) -> model key or '', field, via }. */
async function contextLinkFor(feats, fields, column, trench) {
  const cols = fields.filter(c => !c.startsWith('_'));
  const asUuid = async (names) => {
    const map = await contextUuidMap(); if (!map.size) return null;
    let best = null;
    for (const c of names) {
      const keyOf = (props) => map.get(String(props?.[c] ?? '').trim().toLowerCase()) || '';
      let hit = 0; for (const f of feats) if (keyOf(f.properties)) hit++;
      if (hit && hit / feats.length >= 0.3 && (!best || hit > best.hit)) best = { field: c, keyOf, hit, via: 'uuid' };
    }
    return best;
  };
  if (column) {                                                                  // a column chosen by hand
    const looksUuid = feats.slice(0, 50).some(f => UUID_TXT.test(String(f.properties?.[column] ?? '').trim()));
    if (looksUuid) { const u = await asUuid([column]); if (u) return u; throw new Error(`The uuids in "${column}" match no ${T.context} of the database. Is this the uuid of the ${T.context} (not of the sample)?`); }
    const j = detectContextColumn(feats, fields, { column, trench });
    if (j) return { ...j, via: 'key' };
    throw new Error(`The values of "${column}" match no ${T.context} model (a model key looks like P/67: trench / ${T.context}). Give the trench in the second box, or choose a column with ${T.context} uuids.`);
  }
  const u = await asUuid(cols.filter(c => feats.slice(0, 50).some(f => UUID_TXT.test(String(f.properties?.[c] ?? '').trim()))));   // 1. by uuid
  if (u) return u;
  const j = detectContextColumn(feats, fields, { trench });                       // 2. by trench + number
  if (j) return { ...j, via: 'key' };
  throw new Error(`No column links these points to ${T.aContext}. Best is a column with the ${T.context} uuid (then nothing can be mistyped); otherwise ${T.aContext} column plus a Source / Trench column that matches the model keys (P/67).`);
}
/** Z of flat points from the opening surface of the model of their own context (else all shown models). Returns copies with the
 *  columns context_key and z_source added. */
function heightsByContext(fa, keyOf) {
  const [ox, oy, oz] = manager.origin;
  const own = new Map(), all = [];
  for (const r of manager.models.values()) if (r.object3d?.visible) { all.push(...r.object3d.children); if (r.key) (own.get(r.key) || own.set(r.key, []).get(r.key)).push(...r.object3d.children); }
  if (!all.length) throw new Error(`No 3D model is switched on: switch on the models of these ${T.contexts} first.`);
  const keys = fa.map(f => keyOf(f.properties || {}) || '');
  const groups = new Map();
  fa.forEach((f, i) => { const g = keys[i] && own.has(keys[i]) ? keys[i] : ''; (groups.get(g) || groups.set(g, []).get(g)).push(i); });
  const eachPt = (g, f) => { const t = (c) => { if (typeof c[0] === 'number') f(c); else c.forEach(t); }; t(g.coordinates); };
  const zOut = new Array(fa.length), src = new Array(fa.length);
  let nOwn = 0, nNoLink = 0, nNoModel = 0, nMedian = 0;
  for (const [g, idx] of groups) {
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const i of idx) eachPt(fa[i].geometry, p => { b.minX = Math.min(b.minX, p[0] - ox - 0.1); b.maxX = Math.max(b.maxX, p[0] - ox + 0.1); b.minY = Math.min(b.minY, p[1] - oy - 0.1); b.maxY = Math.max(b.maxY, p[1] - oy + 0.1); });
    const smp = heightSampler(renderer, scene, g ? own.get(g) : all, b);
    for (const i of idx) {
      const c = fa[i].geometry.type === 'Point' ? fa[i].geometry.coordinates : fa[i].geometry.coordinates[0];
      const z = smp ? smp.sample(c[0] - ox, c[1] - oy) : null;
      if (z !== null) { zOut[i] = z + oz; src[i] = g ? `own ${T.context} model` : (keys[i] ? `all shown models (${T.context} model not shown)` : `all shown models (no ${T.context} found)`); }
      else { zOut[i] = (smp ? smp.median : 0) + oz; src[i] = 'outside the model (median height)'; nMedian++; }
      if (g && z !== null) nOwn++; else if (!g) { if (keys[i]) nNoModel++; else nNoLink++; }
    }
  }
  const put = (g, z) => g.type === 'Point' ? { type: 'Point', coordinates: [g.coordinates[0], g.coordinates[1], z] } : { type: g.type, coordinates: g.coordinates.map(c => [c[0], c[1], z]) };
  const out = fa.map((f, i) => ({ id: f.id, properties: { ...(f.properties || {}), context_key: keys[i], z_source: src[i] }, geometry: put(f.geometry, zOut[i]) }));
  return { out, own: nOwn, nolink: nNoLink, nomodel: nNoModel, median: nMedian };
}

// ---- Heights from the polygons of the contexts -------------------------------------------------------------------------
// Method: every polygon carries a Z on its vertices (the context outline drawn on the model). A point of that context takes its
// height from the polygon it lies in (the nearest one of its context when it lies outside all of them): the height of the best-fit
// plane through the polygon's vertices when the polygon is close to flat or evenly tilted (rms of the fit <= 0.25 m), otherwise the
// inverse-distance-weighted (power 2) mean of the vertex heights. Polygons whose vertices are all at Z = 0 have no heights and are ignored.
async function contextPolygonSet(sel) {
  let feats;
  if (sel === '__db') feats = (await api.features('context_polygons', [], project.crs)).features;
  else feats = geoFeatures(layerOf(sel));
  const map = await contextUuidMap(), byKey = new Map();
  for (const f of feats) {
    const p = f.properties || {};
    const key = String(p.context_key ?? p.model_key ?? (p.context_uuid ? map.get(String(p.context_uuid).toLowerCase()) : '') ?? '') || (p.uuid ? map.get(String(p.uuid).toLowerCase()) : '') || '';
    if (!key || !f.geometry) continue;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
    for (const rings of polys) {
      const outer = rings[0]; if (!outer || outer.length < 4) continue;
      const verts = rings.flat().filter(c => Number.isFinite(c[0]));
      if (!verts.some(c => c[2])) continue;                                    // no heights on this polygon
      const n = verts.length, mx = verts.reduce((a, c) => a + c[0], 0) / n, my = verts.reduce((a, c) => a + c[1], 0) / n, mz = verts.reduce((a, c) => a + (c[2] || 0), 0) / n;
      let sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0;
      for (const c of verts) { const dx = c[0] - mx, dy = c[1] - my, dz = (c[2] || 0) - mz; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; sxz += dx * dz; syz += dy * dz; }
      const det = sxx * syy - sxy * sxy; let a = 0, b = 0;
      if (Math.abs(det) > 1e-9 * (sxx + syy + 1) ** 2) { a = (sxz * syy - syz * sxy) / det; b = (syz * sxx - sxz * sxy) / det; }
      let ss = 0; for (const c of verts) { const r = (c[2] || 0) - (mz + a * (c[0] - mx) + b * (c[1] - my)); ss += r * r; }
      const planeOk = Math.sqrt(ss / n) <= 0.25;
      (byKey.get(key) || byKey.set(key, []).get(key)).push({ rings, verts, mx, my, mz, a, b, planeOk });
    }
  }
  return byKey;
}
function ringContains(ring, x, y) { let ins = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const yi = ring[i][1], yj = ring[j][1]; if ((yi > y) !== (yj > y) && x < (ring[j][0] - ring[i][0]) * (y - yi) / (yj - yi) + ring[i][0]) ins = !ins; } return ins; }
function ringDist(ring, x, y) {
  let best = Infinity;
  for (let i = 0; i + 1 < ring.length; i++) { const [x1, y1] = ring[i], [x2, y2] = ring[i + 1], dx = x2 - x1, dy = y2 - y1, l = dx * dx + dy * dy; let t = l ? ((x - x1) * dx + (y - y1) * dy) / l : 0; t = Math.max(0, Math.min(1, t)); best = Math.min(best, Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy))); }
  return best;
}
function polyHeight(P, x, y) {
  if (P.planeOk) return P.mz + P.a * (x - P.mx) + P.b * (y - P.my);
  let sw = 0, sz = 0;
  for (const c of P.verts) { const d2 = (c[0] - x) ** 2 + (c[1] - y) ** 2; if (d2 < 1e-12) return c[2] || 0; const w = 1 / d2; sw += w; sz += w * (c[2] || 0); }
  return sz / sw;
}
/** Points -> heights from the polygon of their own context. fallbackToModel: points whose context has no polygon go to the model route. */
function heightsByPolygon(fa, keyOf, polys, fallbackToModel) {
  const keys = fa.map(f => keyOf(f.properties || {}) || '');
  const zOut = new Array(fa.length), src = new Array(fa.length); const need = [];
  let nIn = 0, nNear = 0, nNone = 0, nNoLink = 0, sumNear = 0;
  fa.forEach((f, i) => {
    const g = f.geometry, c = g.type === 'Point' ? g.coordinates : g.coordinates[0], cand = keys[i] ? polys.get(keys[i]) : null;
    if (!keys[i]) nNoLink++;
    if (!cand?.length) { need.push(i); nNone++; return; }
    let hit = cand.find(P => ringContains(P.rings[0], c[0], c[1]) && !P.rings.slice(1).some(r => ringContains(r, c[0], c[1])));
    if (hit) { zOut[i] = polyHeight(hit, c[0], c[1]); src[i] = `polygon of its own ${T.context}`; nIn++; return; }
    let bd = Infinity; for (const P of cand) { const d = ringDist(P.rings[0], c[0], c[1]); if (d < bd) { bd = d; hit = P; } }
    zOut[i] = polyHeight(hit, c[0], c[1]); src[i] = `nearest polygon of its ${T.context} (${bd.toFixed(2)} m outside it)`; nNear++; sumNear += bd;
  });
  const put = (g, z) => g.type === 'Point' ? { type: 'Point', coordinates: [g.coordinates[0], g.coordinates[1], z] } : { type: g.type, coordinates: g.coordinates.map(c => [c[0], c[1], z]) };
  const out = fa.map((f, i) => zOut[i] === undefined
    ? { id: f.id, properties: { ...(f.properties || {}), context_key: keys[i], z_source: keys[i] ? `its ${T.context} has no polygon with heights: kept as it was` : `no ${T.context} found: kept as it was` }, geometry: f.geometry }
    : { id: f.id, properties: { ...(f.properties || {}), context_key: keys[i], z_source: src[i] }, geometry: put(f.geometry, zOut[i]) });
  let viaModel = 0, rm = null;
  if (fallbackToModel && need.length) {
    rm = heightsByContext(need.map(i => fa[i]), (p) => keyOf(p));
    need.forEach((i, j) => { out[i] = rm.out[j]; }); viaModel = need.length;
  }
  return { out, polyIn: nIn, polyNear: nNear, meanNear: nNear ? sumNear / nNear : 0, none: nNone, nolink: nNoLink, viaModel, rm };
}
async function runGeotool() {
  const tool = $('gt-tool').value;
  const lbl = ($('gt-tool').selectedOptions?.[0]?.textContent || tool).trim();
  await tasks.run(lbl, (T) => runGeotoolBody(T), { cancel: true }).catch(() => {});
}
async function runGeotoolBody(T) {
  const msg = (m, bad) => { $('gt-msg').innerHTML = bad ? `<span class="warn">${esc(m)}</span>` : esc(m); };
  const tool = $('gt-tool').value, t = GT[tool];
  const mk = async (name, dr) => addDerivedRaster(name, dr, await computeDerivedAsync(dr, T));      // a derived picture/DEM, computed with the bar
  msg('Working…');
  try {
    const nameOr = (d) => $('gt-name').value.trim() || d;
    if (t.ras) {
      const byId = (id) => rasterList().find(r => r.id === id);
      if (tool === 'mosaic') {
        const ids = [...$('gt-rlist').querySelectorAll('input:checked')].map(x => x.value);
        if (ids.length < 2) throw new Error('Tick at least two rasters to merge.');
        const cell = +$('gt-cell').value || 0, names = ids.map(id => byId(id)?.name || '?');
        const r = await mk(nameOr(`Merged: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}`), { op: 'mosaic', froms: ids, params: { cell } });
        return msg(`Merged raster made: ${rasterRT.get(r.id).data.notes.join(' ')} It is in Rasters; Save as GeoTIFF there writes it to a file.`);
      }
      const a = byId($('gt-a').value), d = rasterDataOf($('gt-a').value);
      if (!a) throw new Error('Choose a raster.');
      if (tool === 'resample') {
        const cell = +$('gt-cell').value, method = $('gt-method').value;
        if (!(cell > 0)) throw new Error('Give the new cell size in metres.');
        const r = await mk(nameOr(`${a.name} at ${cell} m`), { op: 'resample', from: a.id, params: { cell, method } });
        return msg(`Resampled raster made: ${rasterRT.get(r.id).data.notes[0]}`);
      }
      if (tool === 'cropdraw') { rcStart(a.id); return; }         // the drawing takes over: see 11a-crop-raster.js
      if (tool === 'cliprast') {
        const q = layerOf($('gt-b').value), polys = geoFeatures(q).filter(f => G.geomKind(f.geometry) === 'polygon');
        if (!polys.length) throw new Error('The clip layer has no polygons.');
        const r = await mk(nameOr(`${a.name} clipped to ${q.name}`), { op: 'cliprast', from: a.id, clip: polys.map(f => f.geometry) });
        return msg(`Clipped raster made: ${rasterRT.get(r.id).data.notes[0]}`);
      }
    }
    if (t.dem) {
      const a = rasterList().find(r => r.id === $('gt-a').value), srcName = a?.name || '';
      const d = demData($('gt-a').value), zf = +$('gt-z').value || 1;
      if (tool === 'hillshade') { await mk(nameOr(`Hillshade of ${srcName}`), { op: 'hillshade', from: a.id, params: { azimuth: +$('gt-az').value, altitude: +$('gt-alt').value, zFactor: zf } }); return msg('Hillshade made: see Rasters (opacity and the DEM it lies on can be changed there).'); }
      if (tool === 'polygonize') {
        const PZ = await import('./polygonize.js'), breaks = PZ.breaksFrom(d, $('gt-brk').value), minCells = Math.max(1, Math.round(+$('gt-minc').value || 1));
        const res = await calc(T, './polygonize.js', 'polygonizeClasses', [d, { breaks, minCells }]);
        const note = await emitLayer(nameOr(`Height classes of ${srcName}`), res.features,
          `From ${srcName}: ${res.classes} height classes (breaks ${breaks.join(', ')} m), ${fmtNum(res.kept)} patches of at least ${minCells} cells (${fmtNum(res.patches - res.kept)} smaller ones left out).`);
        markDirty(); renderQueries(); requestRender(); renderExportLayers();
        return msg(`${note} Columns: class, lo, hi, cells, area_m2, mean_z.`);
      }
      if (tool in RELIEF_OPS) {
        const rad = +$('gt-rad').value, dirs = +$('gt-dirs').value || 16, nm = { mhill: 'Multi-direction hillshade', svf: 'Sky-view factor', openpos: 'Positive openness', openneg: 'Negative openness', lrm: 'Local relief model', vat: 'VAT (general terrain)', vatflat: 'VAT (flat terrain)', vatsteep: 'VAT (steep terrain)', cvat: 'Combined VAT' }[tool];
        if (!['mhill', 'vat', 'vatflat', 'vatsteep', 'cvat'].includes(tool) && !(rad > 0)) throw new Error('Give the search radius in metres.');
        const params = tool === 'mhill' ? { directions: dirs, altitude: +$('gt-alt').value || 35, zFactor: zf } : tool === 'lrm' ? { radius: rad } : tool === 'vat' || tool === 'vatflat' || tool === 'vatsteep' ? { directions: dirs } : tool === 'cvat' ? { directions: dirs, weightFlat: Math.min(100, Math.max(0, +$('gt-wflat').value || 50)) / 100 } : { radius: rad, directions: dirs };
        const r = await mk(nameOr(`${nm} of ${srcName}`), { op: tool, from: a.id, params });
        return msg(`${nm} made, laid on the DEM. ${rasterRT.get(r.id).data.notes[0].split('. ').slice(0, 1).join('')}. Citation: ${RL.REFERENCES[GT[tool].cite]}`);
      }
      if (tool === 'slope') { await mk(nameOr(`Slope of ${srcName}`), { op: 'slope', from: a.id, params: { zFactor: zf } }); return msg('Slope picture made, laid on the DEM.'); }
      if (tool === 'aspect') { await mk(nameOr(`Aspect of ${srcName}`), { op: 'aspect', from: a.id, params: { zFactor: zf } }); return msg('Aspect picture made, laid on the DEM.'); }
      if (tool === 'clipdem') {
        const q = layerOf($('gt-b').value), polys = geoFeatures(q).filter(f => G.geomKind(f.geometry) === 'polygon');
        if (!polys.length) throw new Error('The clip layer has no polygons.');
        const r = await mk(nameOr(`${srcName} clipped to ${q.name}`), { op: 'clipdem', from: a.id, clip: polys.map(f => f.geometry) });
        return msg(`Clipped DEM made: ${rasterRT.get(r.id).data.notes[0]}`);
      }
      if (tool === 'zonal') {
        const q = layerOf($('gt-b').value), polys = geoFeatures(q).filter(f => G.geomKind(f.geometry) === 'polygon');
        if (!polys.length) throw new Error('Choose a polygon layer.');
        const out = await gcalc(T, 'zonalStatistics', d, polys), none = out.filter(f => !f.properties.dem_count).length;
        const note = await emitLayer(nameOr(`${q.name} with heights from ${srcName}`), out, `Heights of ${srcName} inside each polygon.`);
        markDirty(); renderQueries(); requestRender();
        return msg(`${note}${none ? `\n${none} polygon${none === 1 ? '' : 's'} had no DEM cells (outside the DEM or on no data).` : ''} Columns: dem_count, dem_min, dem_max, dem_mean, dem_median, dem_std.`);
      }
      if (tool === 'diff') {
        const b = demData($('gt-b').value), res = await gcalc(T, 'demDifference', d, b);
        addDerivedRaster(nameOr(`${srcName} minus ${rasterList().find(r => r.id === $('gt-b').value)?.name}`), { op: 'diff', from: a.id, from2: $('gt-b').value }, res.image);
        const f = (v) => `${v >= 1000 ? Math.round(v).toLocaleString('en') : v.toFixed(2)} m³`;
        return msg(`Difference made (${fmtNum(res.stats.cells)} cells). A is higher than B by ${f(res.stats.gain)} and lower by ${f(res.stats.loss)}: net ${f(res.stats.net)}.`);
      }
    }
    const qa = layerOf($('gt-a').value), fa = geoFeatures(qa), nm = qa.name;
    let out, text;
    if (tool === 'buffer') {
      const dist = +$('gt-dist').value; out = await gcalc(T, 'bufferFeatures', fa, dist, { dissolve: $('gt-dissolve').checked }); text = `Buffer of ${nm}, ${dist} m.`;
      nameDefault = `Buffer ${dist} m: ${nm}`;
    } else if (tool === 'clip') {
      const qb = layerOf($('gt-b').value); out = await gcalc(T, 'clipFeatures', fa, geoFeatures(qb).filter(f => G.geomKind(f.geometry) === 'polygon')); text = `${nm} clipped to ${qb.name}.`; nameDefault = `${nm} clipped to ${qb.name}`;
    } else if (tool === 'dissolve') {
      out = await gcalc(T, 'dissolveFeatures', fa, $('gt-field').value || null); text = `Polygons of ${nm} merged${$('gt-field').value ? ` by ${$('gt-field').value}` : ''}.`; nameDefault = `Dissolved: ${nm}`;
    } else if (tool === 'centroids') {
      out = G.centroidFeatures(fa, { inside: $('gt-inside').checked }); text = `Centroids of ${nm}.`; nameDefault = `Centroids: ${nm}`;
    } else if (tool === 'merge') {
      const qb = layerOf($('gt-b').value); if (qb.id === qa.id) throw new Error('Choose two different layers.');
      const r = G.mergeFeatures(fa, geoFeatures(qb), qa.name, qb.name); out = r.features;
      text = `${fmtNum(r.counts[0])} shapes of ${nm} and ${fmtNum(r.counts[1])} of ${qb.name} in one layer; the column "layer" says where each came from.`; nameDefault = `${nm} + ${qb.name}`;
    } else if (tool === 'sjoin') {
      const qb = layerOf($('gt-b').value); if (qb.id === qa.id) throw new Error('Choose two different layers.');
      const r = await gcalc(T, 'spatialJoin', fa, geoFeatures(qb)); out = r.features;
      text = `${fmtNum(r.stats.matched)} of ${fmtNum(fa.length)} shapes of ${nm} lie in a polygon of ${qb.name} and took its columns (${r.added.slice(0, 6).join(', ')}${r.added.length > 6 ? '…' : ''}); ${fmtNum(r.stats.unmatched)} lie in none${r.stats.several ? `; ${fmtNum(r.stats.several)} lie in more than one (the smallest was taken)` : ''}.`; nameDefault = `${nm} joined to ${qb.name}`;
    } else if (tool === 'count') {
      const qb = layerOf($('gt-b').value); out = await gcalc(T, 'countPointsInPolygons', fa.filter(f => G.geomKind(f.geometry) === 'polygon'), geoFeatures(qb), $('gt-sum').value || null);
      text = `Points of ${qb.name} counted in ${nm}.`; nameDefault = `${nm} with counts of ${qb.name}`;
    } else if (tool === 'ctxz') {
      // Heights are ALWAYS recomputed from the context models: a layer that already has (wrong) heights is overwritten, so the tool can be re-run.
      const hadZ = fa.filter(f => { let z = false; flatten(f.geometry, p => { if (p[2]) z = true; }, l => { if (l.some(c => c[2])) z = true; }); return z; }).length;
      if (!manager.models.size && $('gt-zsrc').value !== 'polygon') throw new Error(`Open the project with its 3D models first: the heights come from each ${TW.context}'s model.`);
      const link = await contextLinkFor(fa, qa.fields || [], $('gt-ctxf').value || '', $('gt-ctxt').value.trim());
      if ($('gt-replace').checked && $('gt-filt-only').checked) throw new Error('"Replace" with "result holds only the selected features" would delete the other features: untick one of them.');
      const F = filtApply(fa), zsrc = $('gt-zsrc').value, byPoly = zsrc !== 'model';
      let rr, r, text;
      const via = link.via === 'uuid' ? `the ${TW.context} uuid (column "${link.field}")` : `trench and ${TW.context} number (column "${link.field}")`;
      const sel = `${fmtNum(F.n)}${F.n < fa.length ? ' selected' : ''}`;
      if (byPoly) {
        if (!$('gt-plyr').value) throw new Error(`Choose the layer with the ${TW.context} polygons (or load the database layer).`);
        const polys = await contextPolygonSet($('gt-plyr').value);
        if (!polys.size) throw new Error(`The chosen polygon layer has no polygon with heights (Z) that is linked to ${TW.aContext}: check the layer, or take the heights from the models instead.`);
        rr = heightsByPolygon(F.subset, link.keyOf, polys, zsrc === 'polygonmodel');
        r = { out: F.merge(rr.out, { z_source: 'not selected: kept as it was' }) };
        text = `${fmtNum(rr.polyIn)} of ${sel} points lie inside a polygon of their own ${TW.context} and took its height (linked by ${via})`;
        if (rr.polyNear) text += `; ${fmtNum(rr.polyNear)} lie outside it and took the height of the nearest polygon of their ${TW.context} (on average ${rr.meanNear.toFixed(2)} m away: check them)`;
        if (rr.viaModel) text += `; ${fmtNum(rr.viaModel)} have no polygon and were given a height from the model route (see z_source)`;
        else if (rr.none) text += `; ${fmtNum(rr.none)} have no polygon with heights for their ${TW.context} and kept their old height${rr.nolink ? ` (${fmtNum(rr.nolink)} of them match no ${TW.context} at all)` : ''}`;
      } else {
        rr = heightsByContext(F.subset, (p) => link.keyOf(p));
        r = { ...rr, out: F.merge(rr.out, { z_source: 'not selected: kept as it was' }) };
        text = `${fmtNum(rr.own)} of ${sel} points took their height from the model of their own ${TW.context}, linked by ${via}`;
        if (rr.nolink) text += `; ${fmtNum(rr.nolink)} have no matching ${TW.context} (taken from all shown models)`;
        if (rr.nomodel) text += `; ${fmtNum(rr.nomodel)} belong to ${TW.aContext} whose model is not switched on (taken from all shown models)`;
        if (rr.median) text += `; ${fmtNum(rr.median)} lie outside the model and got its median height: check them`;
      }
      if (hadZ) text += `; ${fmtNum(hadZ)} had a height already, which was replaced`;
      text += '. The column z_source says which for every point.';
      if ($('gt-replace').checked) {
        if (!qa.local || !project.localLayers?.[qa.id]) throw new Error('Only a layer kept in the project (an imported file) can be replaced: untick "Replace" to make a new layer.');
        project.localLayers[qa.id].features = r.out.map((f, i) => ({ type: 'Feature', id: f.id ?? (i + 1), properties: { ...f.properties }, geometry: f.geometry }));
        qa.hasZ = true; for (const c of ['context_key', 'z_source']) if (!(qa.fields || []).includes(c)) qa.fields = [...(qa.fields || []), c];
        await runQuery(qa);
        logChange(`heights by ${TW.context}`, `${qa.name}: ${text}`);
        markDirty(); renderQueries(); applyModelQueries(); requestRender(); renderExportLayers();
        return msg(`Heights written into ${nm} itself: ${text}`);
      }
      out = r.out; nameDefault = `${nm} with heights by ${TW.context}`; text = `Heights by ${TW.context}: ${text}`;
      const note = await emitLayer(nameOr(nameDefault), out, text);
      logChange(`heights by ${TW.context}`, `${nm}: ${text}`);
      markDirty(); renderQueries(); applyModelQueries(); requestRender(); renderExportLayers();
      return msg(`${note} The new layer is in the Shapes list of the Layers panel.`);
    } else if (tool === 'drapez') {
      const F = filtApply(fa), rr = drapeLayerOnModels(F.subset, Math.max(0, +$('gt-dens').value || 0), $('gt-onlymiss').checked);
      if ($('gt-replace').checked && $('gt-filt-only').checked) throw new Error('"Replace" with "result holds only the selected features" would delete the other features: untick one of them.');
      const srcAll = [], outAll = [], chAll = []; let jj = 0;
      fa.forEach((f, i) => {
        if (F.mask[i]) { srcAll.push(f); outAll.push(rr.out[jj]); chAll.push(rr.changed[jj]); jj++; }
        else if (!$('gt-filt-only').checked) { srcAll.push(f); outAll.push({ id: f.id, properties: { ...(f.properties || {}) }, geometry: f.geometry }); chAll.push(false); }
      });
      const r = { ...rr, out: outAll, changed: chAll };
      pendingFix = { src: layerOf($('gt-a').value), pairs: srcAll.map((f, i) => ({ src: f, out: outAll[i], changed: chAll[i] })) };
      if ($('gt-replace').checked) {                       // replace: the layer itself gets the heights (only a layer kept in the project can be changed; database layers are read-only)
        if (!qa.local || !project.localLayers?.[qa.id]) throw new Error('Only a layer kept in the project (imported or drawn shapes) can be replaced: a database layer stays as it is. Untick "Replace" to make a copy.');
        const L = project.localLayers[qa.id];
        L.features = r.out.map((f, i) => ({ type: 'Feature', id: srcAll[i].id, properties: { ...f.properties }, geometry: f.geometry }));
        qa.hasZ = true; qa.heightsFrom = 'models';
        await runQuery(qa);
        logChange('heights replaced', `${qa.name}: ${fmtNum(r.changed.filter(Boolean).length)} shapes got heights from the models`);
        markDirty(); renderQueries(); applyModelQueries(); requestRender(); renderExportLayers();
        return msg(`Heights from the models written into ${nm} itself: ${fmtNum(r.hit)} vertices on a surface${r.miss ? `, ${fmtNum(r.miss)} outside every shown model (given the median height: check them)` : ''}${r.kept ? `; ${fmtNum(r.kept)} vertices kept their height` : ''}.`);
      }
      out = r.out; text = `${F.n < fa.length ? `${fmtNum(F.n)} of ${fmtNum(fa.length)} features selected. ` : ''}Heights from the models added to a copy of ${nm}: ${fmtNum(r.hit)} vertices on a surface${r.miss ? `, ${fmtNum(r.miss)} outside every shown model (given the median height: check them)` : ''}${r.kept ? `; ${fmtNum(r.kept)} vertices kept their own height` : ''}${r.added ? `; ${fmtNum(r.added)} vertices added along edges` : ''}.`; nameDefault = `${nm} with heights from the models`;
    } else if (tool === 'fcalc') {
      const col = $('gt-fcn').value.trim(), res = await calc(T, './fieldcalc.js', 'fieldCalculate', [fa, col, $('gt-fce').value]);
      text = `Column "${col}" worked out for ${fmtNum(fa.length)} shapes of ${nm}: ${$('gt-fce').value.trim()}${res.nulls ? `. ${fmtNum(res.nulls)} came out empty` : ''}${res.errors ? `; ${fmtNum(res.errors)} could not be worked out (${res.firstError})` : ''}.`;
      if ($('gt-replace').checked) {
        if (!qa.local || !project.localLayers?.[qa.id]) throw new Error('Only a layer kept in the project (imported or drawn shapes) can be changed in place: untick "Replace the layer" to make a copy.');
        project.localLayers[qa.id].features = res.out.map((f, i) => ({ type: 'Feature', id: f.id ?? (i + 1), properties: { ...f.properties }, geometry: f.geometry }));
        if (!(qa.fields || []).includes(col)) qa.fields = [...(qa.fields || []), col];
        await runQuery(qa); logChange('field calculated', `${qa.name}: ${col} = ${$('gt-fce').value.trim()}`);
        markDirty(); renderQueries(); requestRender(); renderExportLayers();
        return msg(`Column "${col}" written into ${nm} itself. ${text}`);
      }
      out = res.out; nameDefault = `${nm} with ${col}`;
    } else { out = G.addGeometryColumns(fa); text = `Area / length columns added to a copy of ${nm}.`; nameDefault = `${nm} with area and length`; }
    const note = await emitLayer(nameOr(nameDefault), out, text);
    markDirty(); renderQueries(); applyModelQueries(); requestRender(); renderExportLayers();
    msg(note); showFixRow();
  } catch (e) { msg(e.message, true); T.fail(e.message); }
}
let nameDefault = '';
$('btn-geotools').onclick = () => openPane('geotools');
$('btn-tables').onclick = () => openPane('tables');
$('btn-draw').onclick = () => openPane('draw');
$('btn-export').onclick = () => openPane('export');
$('btn-export-shapes').onclick = () => openPane('export');
$('ex-go').onclick = exportLayer;
$('gt-tofix').onclick = sendHeightsToFixList;
$('gt-a').addEventListener('change', updateGtRasterInfo);
$('gt-tool').onchange = () => { gtFilt = []; $('gt-name').dataset.touched = ''; $('gt-name').value = ''; $('gt-msg').textContent = ''; renderGeotoolsPane(); };
$('gt-a').onchange = () => { gtFilt = []; fillGtFields(); };
$('gt-b').onchange = fillGtFields;
$('gt-zsrc').onchange = () => { $('gt-w-plyr').hidden = $('gt-zsrc').value === 'model'; };
$('gt-name').oninput = () => { $('gt-name').dataset.touched = '1'; };
$('gt-go').onclick = runGeotool;

/** A small right-click menu: items = [[id, label], ...]; onPick(id). Closes on the next click elsewhere. */
function popupMenu(ev, title, items, onPick) {
  document.querySelector('.mx-menu')?.remove();
  const m = document.createElement('div');
  m.className = 'mx-menu';
  m.style.left = `${ev.clientX}px`; m.style.top = `${ev.clientY}px`;
  m.innerHTML = `<div class="muted small">${esc(title)}</div>` + items.map(([id, label]) => `<button data-a="${id}">${esc(label)}</button>`).join('');
  m.onclick = (e) => { const a = e.target.closest('button')?.dataset.a; if (!a) return; m.remove(); onPick(a); };
  document.body.appendChild(m);
  const close = (e2) => { if (!m.contains(e2.target)) { m.remove(); document.removeEventListener('pointerdown', close, true); } };
  setTimeout(() => document.addEventListener('pointerdown', close, true));
}
/** Leave a raster out of the project (the file itself is never touched). */
function removeRaster(r) {
  const rt = rasterRT.get(r.id);
  const deps = (project.rasters || []).filter(x => x !== r && (x.derived && (x.derived.from === r.id || x.derived.from2 === r.id || (x.derived.froms || []).includes(r.id))));
  disposeRasterMesh(rt); rasterRT.delete(r.id);
  project.rasters = (project.rasters || []).filter(x => x !== r);
  for (const x of project.rasters) if (x.onDem === r.id) { x.onDem = null; buildRaster(x); }
  autoDrapePictures();                               // another DEM under them, if there is one
  markDirty(); renderRasterPane(); renderTree();
  toast(`Removed "${r.name}" from the project (the file is not deleted).${deps.length ? ` ${deps.length} raster${deps.length > 1 ? 's' : ''} made from it keep their picture but cannot be worked out again after the project is reopened.` : ''}`, deps.length ? 'bad' : 'ok');
}
function rasterMenu(ev, r) {
  document.querySelector('.mx-menu')?.remove();
  const m = document.createElement('div');
  m.className = 'mx-menu';
  m.style.left = `${ev.clientX}px`; m.style.top = `${ev.clientY}px`;
  m.innerHTML = `<div class="muted small">${esc(r.name)}</div>
    <button data-a="zoom">Zoom to raster</button>
    <button data-a="assign">Assign to trench / ${T.context}…</button>
    ${r.trench ? '<button data-a="unassign">Unassign</button>' : ''}
    <button data-a="props">Properties (height, lay on DEM, access)…</button>
    ${moveToGroupItems(rasterGroupPaths(), r.group || '').map(([id, label]) => `<button data-a="${esc(id)}">${esc(label)}</button>`).join('')}
    <button data-a="remove" class="danger" title="Leave this raster out of the project. The file is not deleted.">Remove from project</button>`;
  m.onclick = (e) => {
    const a = e.target.closest('button')?.dataset.a; if (!a) return;
    m.remove();
    if (a === 'zoom') zoomToRaster(r);
    if (a === 'props') openRasterProps(r);
    if (a.startsWith('mv:')) setRasterGroup([r], a.slice(3));
    if (a === 'mvnew') addRasterGroup('', r);
    if (a === 'mvout') setRasterGroup([r], '');
    if (a === 'unassign') { delete r.trench; delete r.context; markDirty(); renderTree(); }
    if (a === 'assign') assignRasterDialog(ev, r);
    if (a === 'remove') removeRaster(r);
  };
  document.body.appendChild(m);
  const close = (e2) => { if (!m.contains(e2.target)) { m.remove(); document.removeEventListener('pointerdown', close, true); } };
  setTimeout(() => document.addEventListener('pointerdown', close, true));
}
/** Assign a raster (e.g. a DEM of a context's surface, an orthophoto of a trench) to a
 *  trench and optionally one of its contexts: it is then listed and counted there. */
function assignRasterDialog(ev, r) {
  document.querySelector('.mx-menu')?.remove();
  const m = document.createElement('div');
  m.className = 'mx-menu reassign';
  m.style.left = `${Math.min(ev.clientX, innerWidth - 330)}px`; m.style.top = `${Math.min(ev.clientY, innerHeight - 220)}px`;
  const trenches = [...new Set([...(dbTrenchList || []), ...[...manager.groups.values()].map(trenchOf).filter(Boolean).map(t => t.toUpperCase())])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  m.innerHTML = `<div class="muted small">Assign raster <b>${esc(r.name)}</b></div>
    <label class="small">Trench <select class="rs-t"><option value="">(none)</option>${trenches.map(t => `<option ${t === (r.trench || '').toUpperCase() ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
    <label class="small">${T.Context} <select class="rs-c"></select></label>
    <div class="row"><button class="small-btn primary rs-go">Assign</button><button class="small-btn rs-x">Cancel</button></div>`;
  const ts = m.querySelector('.rs-t'), cs = m.querySelector('.rs-c');
  const fill = async () => {
    cs.innerHTML = '<option value="">Loading…</option>';
    const list = ts.value ? await contextsOf(ts.value) : [];
    cs.innerHTML = '<option value="">(whole trench)</option>' + list.map(c => `<option value="${esc(c.identifier)}" ${String(c.identifier) === String(r.context || '') ? 'selected' : ''}>${esc(c.identifier)}${c.title ? `: ${esc(String(c.title).slice(0, 50))}` : ''}</option>`).join('');
  };
  ts.onchange = fill; fill();
  const close = () => { m.remove(); document.removeEventListener('pointerdown', out, true); };
  const out = (e2) => { if (!m.contains(e2.target)) close(); };
  m.querySelector('.rs-x').onclick = close;
  m.querySelector('.rs-go').onclick = () => {
    close();
    if (ts.value) { r.trench = ts.value; if (cs.value) r.context = cs.value; else delete r.context; expandedTrench.add([...lastTrenchPaths.keys()].find(k => k.toUpperCase() === ts.value) || ts.value); }
    else { delete r.trench; delete r.context; }
    markDirty(); renderTree(); if (currentPane === 'rasters') renderRasterPane();
    setMsg(ts.value ? `${r.name} → Trench ${ts.value}${cs.value ? `, ${T.context} ${cs.value}` : ''}` : `${r.name}: not assigned`);
  };
  document.body.appendChild(m);
  setTimeout(() => document.addEventListener('pointerdown', out, true));
}
/** The Rasters section of Contents (below the models): every raster, assigned or not. */
function renderRasterTree() {
  const el = $('raster-tree');
  if (!el) return;
  el.innerHTML = '';
  if (!project) return;
  const list = rasterList();
  const n = list.filter(r => r.trench).length;
  // Rasters are layers like the database and shape layers (Layers panel), each with its tick
  // box, opacity and zoom; a raster assigned to a trench is also listed under that trench in
  // Contents. Right-click for assign / properties.
  el.insertAdjacentHTML('beforeend', `<h3 class="ly-sub rst-head">Rasters <span class="muted">· ${list.length}${n ? ` (${n} assigned to a trench)` : ''}</span>
    <button class="link small rst-addgroup" title="Add an empty group: then drag rasters onto it, or right-click a raster → Move to group">＋ group</button><button class="link small rst-add" title="Add a DEM or orthophoto from file">Add raster…</button></h3>`);
  el.querySelector('.rst-add').onclick = () => openPane('rasters');
  el.querySelector('.rst-addgroup').onclick = () => addRasterGroup();
  { const h = el.querySelector('.rst-head');                       // dropped on the heading: out of any group
    h.ondragover = (ev) => { if (dragR?.group) { ev.preventDefault(); h.classList.add('drag-over'); } }; h.ondragleave = () => h.classList.remove('drag-over');
    h.ondrop = (ev) => { ev.preventDefault(); h.classList.remove('drag-over'); if (dragR) setRasterGroup([dragR], ''); }; }
  if (!list.length) { el.insertAdjacentHTML('beforeend', '<div class="muted small" style="padding:2px 8px 6px">None yet. DEMs and orthophotos (GeoTIFF, or JPG/PNG with a world file) added from Import → Rasters appear here.</div>'); return; }
  arrangeRasters(el, list);
}
// ---- Groups and order of the rasters in the Layers panel -----------------------------------------------------------------
// The same idea as the groups of the layer lists (07-labels-symbology.js): a raster's group is a path "Group › Sub-group" in
// r.group; groups that hold nothing yet and folded groups are kept in project.rasterGroups = { empty: [paths], collapsed: {} }.
// Order: the rasters are listed in the order of project.rasters; dragging a raster onto another puts it just before that one
// (and into its group); dragging it onto a group's heading puts it in that group; onto the "Rasters" heading, out of any group.
let dragR = null;
const rgState = () => { const g = (project.rasterGroups ||= {}); g.empty ||= []; g.collapsed ||= {}; return g; };
function rasterGroupPaths() {
  const out = [], add = (p) => { const parts = p.split(SG); for (let i = 1; i <= parts.length; i++) { const x = parts.slice(0, i).join(SG); if (!out.includes(x)) out.push(x); } };
  for (const r of rasterList()) if (r.group) add(r.group);
  for (const p of rgState().empty) add(p);
  return out;
}
const rInGroup = (r, path) => !!r.group && (r.group === path || r.group.startsWith(path + SG));
function setRasterGroup(rs, path) {
  for (const r of rs) { if (path) r.group = path; else delete r.group; }
  markDirty(); logChange('Rasters', path ? `${rs.map(r => r.name).join(', ')} moved to group "${path}"` : `${rs.map(r => r.name).join(', ')} taken out of the group`); renderRasterTree();
}
function addRasterGroup(base = '', thenMove = null) {
  const n = window.prompt(base ? `Name of the new sub-group of "${base.split(SG).pop()}"` : 'Name of the new group\nFor a sub-group write  Group › Sub-group', ''); if (n === null) return;
  const name = cleanGroupName(n); if (!name) return;
  const path = [base, name].filter(Boolean).join(SG);
  if (!rasterGroupPaths().includes(path)) rgState().empty.push(path);
  if (thenMove) return setRasterGroup([thenMove], path);
  markDirty(); logChange('Rasters', `group "${path}" added`); renderRasterTree();
}
function renameRasterGroup(path) {
  const parts = path.split(SG), old = parts.at(-1), n = (window.prompt('Name of this group', old) || '').trim().replace(/[›>]/g, '-'); if (!n || n === old) return;
  const np = [...parts.slice(0, -1), n].join(SG), g = rgState(), swap = (p) => (p === path || p.startsWith(path + SG) ? np + p.slice(path.length) : p);
  for (const r of rasterList()) if (rInGroup(r, path)) r.group = swap(r.group);
  g.empty = g.empty.map(swap); for (const k of Object.keys(g.collapsed)) if (swap(k) !== k) { g.collapsed[swap(k)] = g.collapsed[k]; delete g.collapsed[k]; }
  markDirty(); renderRasterTree();
}
/** Remove a group and keep what is in it: its rasters and sub-groups move up one level. */
function removeRasterGroup(path) {
  const parent = path.split(SG).slice(0, -1).join(SG), g = rgState(), up = (p) => (p === path ? parent : p.startsWith(path + SG) ? [parent, p.slice(path.length + SG.length)].filter(Boolean).join(SG) : p);
  for (const r of rasterList()) if (rInGroup(r, path)) { const np = up(r.group); if (np) r.group = np; else delete r.group; }
  g.empty = [...new Set(g.empty.filter(p => p !== path).map(up).filter(Boolean))];
  markDirty(); logChange('Rasters', `group "${path}" removed (its rasters kept)`); renderRasterTree();
}
/** Put raster a just before raster b in the list, and into b's group. */
function moveRasterBefore(a, b) {
  const L = project.rasters; L.splice(L.indexOf(a), 1); L.splice(L.indexOf(b), 0, a);
  if (b.group) a.group = b.group; else delete a.group;
  markDirty(); renderRasterTree();
}
/** The rows of the Rasters list under their group headings (nested for sub-groups); rasters without a group come first, as before. */
function arrangeRasters(el, list) {
  const g = rgState(), nodes = new Map(), frag = document.createDocumentFragment();
  const bodyOf = (path) => {
    if (!path) return frag;
    if (nodes.has(path)) return nodes.get(path).body;
    const parts = path.split(SG), parent = bodyOf(parts.slice(0, -1).join(SG)), head = document.createElement('div'), body = document.createElement('div');
    head.className = 'sg-head rg-head'; body.className = 'sg-body rg-body'; head.dataset.rgroup = path; head.style.marginLeft = `${(parts.length - 1) * 14}px`; body.style.marginLeft = `${(parts.length - 1) * 14 + 14}px`;
    parent.appendChild(head); parent.appendChild(body); nodes.set(path, { head, body, name: parts.at(-1) });
    return body;
  };
  for (const r of list) if (!r.group) frag.appendChild(wireRasterDrag(rasterRow(r), r));
  for (const p of rasterGroupPaths()) bodyOf(p);
  for (const r of list) if (r.group) bodyOf(r.group).appendChild(wireRasterDrag(rasterRow(r), r));
  for (const [path, { head, body, name }] of nodes) {
    const members = list.filter(r => rInGroup(r, path)), on = members.filter(r => r.visible !== false).length;
    head.innerHTML = `<button class="sg-tw" title="Fold / unfold this group">${g.collapsed[path] ? '▸' : '▾'}</button><input type="checkbox" class="sg-cb" title="Show / hide every raster in this group"><span class="sg-name" title="Drag rasters onto this group. Right-click for more: add a sub-group, rename, remove"></span><span class="meta"> ${members.length ? members.length : 'empty'}</span>`;
    head.querySelector('.sg-name').textContent = name;
    const cb = head.querySelector('.sg-cb'); cb.checked = on === members.length && on > 0; cb.indeterminate = on > 0 && on < members.length; cb.disabled = !members.length;
    cb.onchange = () => { for (const r of members) setRasterVisible(r, cb.checked); renderRasterTree(); };
    body.hidden = !!g.collapsed[path];
    const fold = () => { g.collapsed[path] = !g.collapsed[path]; if (!g.collapsed[path]) delete g.collapsed[path]; body.hidden = !!g.collapsed[path]; head.querySelector('.sg-tw').textContent = body.hidden ? '▸' : '▾'; markDirty(); };
    head.querySelector('.sg-tw').onclick = fold; head.querySelector('.sg-name').onclick = fold;
    head.ondragover = (ev) => { if (dragR) { ev.preventDefault(); head.classList.add('drag-over'); } };
    head.ondragleave = () => head.classList.remove('drag-over');
    head.ondrop = (ev) => { ev.preventDefault(); head.classList.remove('drag-over'); if (dragR) setRasterGroup([dragR], path); };
    head.oncontextmenu = (ev) => { ev.preventDefault(); popupMenu(ev, name, [['sub', 'Add a sub-group…'], ['rename', 'Rename this group…'], ['remove', 'Remove this group (keep its rasters)']], (a) => {
      if (a === 'sub') addRasterGroup(path); if (a === 'rename') renameRasterGroup(path); if (a === 'remove') removeRasterGroup(path); }); };
  }
  el.appendChild(frag);
}
function wireRasterDrag(row, r) {
  row.draggable = true;
  row.ondragstart = (e) => { if (e.target.closest?.('input')) { e.preventDefault(); return; } dragR = r; row.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.name); };
  row.ondragend = () => { dragR = null; row.classList.remove('dragging'); document.querySelectorAll('#raster-tree .drag-over').forEach(x => x.classList.remove('drag-over')); };
  row.ondragover = (e) => { if (dragR && dragR !== r) { e.preventDefault(); row.classList.add('drag-over'); } };
  row.ondragleave = () => row.classList.remove('drag-over');
  row.ondrop = (e) => { e.preventDefault(); row.classList.remove('drag-over'); if (dragR && dragR !== r) moveRasterBefore(dragR, r); };
  return row;
}


/** One raster's block of settings (Rasters pane and the Properties window share it). */
function rasterItemHTML(r, dems) {
  const rt = rasterRT.get(r.id) || {}, d = rt.data;
  const state = rt.loading ? '<span class="muted">reading…</span>'
    : rt.needsAccess ? `<button class="small-btn" data-allow="${r.id}">Allow access</button> <span class="muted">(the browser asks again after reopening)</span>`
    : rt.error ? `<span class="error">${esc(rt.error)}</span>` : '';
  const info = d ? `${d.kind === 'dem' ? `DEM, ${d.min.toFixed(2)}–${d.max.toFixed(2)} m` : 'picture'} · ${d.width} × ${d.height} px${d.srcWidth > d.width ? ` (of ${d.srcWidth} × ${d.srcHeight})` : ''}` : '';
  return `<div class="rs-item" data-r="${r.id}">
    <div class="row"><input type="checkbox" data-vis ${r.visible !== false ? 'checked' : ''} title="Show / hide">
      <b class="rs-name" title="${esc(r.rel || r.name)}">${esc(r.name)}</b>
      <button class="small-btn" data-zoom title="Zoom to this raster">${ZOOM}</button>
      <button class="small-btn" data-info title="What this raster is: size, cell size, extent, coordinate system, heights, gaps, and a histogram">Info</button>
      <button class="small-btn" data-tif title="Save this raster as a GeoTIFF file (as it is held here: DEMs as heights, pictures as RGBA)">GeoTIFF</button>
      <button class="small-btn" data-del title="Remove from the project (the file is not deleted)">×</button></div>
    <div class="rs-info small" data-infobox hidden></div>
    <div class="muted small">${info}${r.worldName ? ` · world file ${esc(r.worldName)}` : ''}${r.session ? ' · this session only (browser without file handles)' : ''}</div>
    ${state ? `<div class="small">${state}</div>` : ''}
    ${(d?.notes || []).map(n => `<div class="small ${/wrong place|rotat/.test(n) ? 'error' : 'muted'}">${esc(n)}</div>`).join('')}
    <div class="row wrap small"><label>Opacity <input type="range" data-op min="0.1" max="1" step="0.05" value="${r.opacity ?? 1}"></label>
      ${r.kind === 'image' ? `<label>Lay on <select data-on><option value="">a flat height</option>${dems.map(x => `<option value="${x.id}" ${x.id === r.onDem ? 'selected' : ''}>DEM ${esc(x.name)}</option>`).join('')}</select></label>
        <label ${r.onDem ? 'hidden' : ''}>Height <input type="number" step="0.1" data-z value="${r.z ?? ''}" style="width:7em"> m</label>` : ''}
      ${r.kind === 'dem' ? `<label title="Raise or lower the surface, e.g. to sit just under the models">Shift <input type="number" step="0.05" data-dz value="${r.offsetZ || 0}" style="width:5em"> m</label>` : ''}</div>
  </div>`;
}
function wireRasterItem(el, r, list) {
  const rt = rasterRT.get(r.id);
    el.querySelector('[data-vis]').onchange = (e) => { r.visible = e.target.checked; if (rt?.mesh) rt.mesh.visible = r.visible; if (rt?.data?.kind === 'dem') redrapeFlatLayers(); markDirty(); requestRender(); };
  el.querySelector('[data-zoom]').onclick = () => zoomToRaster(r);
  el.querySelector('[data-info]').onclick = () => {
    const box = el.querySelector('[data-infobox]'), d = rasterRT.get(r.id)?.data;
    if (!box.hidden) { box.hidden = true; return; }
    box.innerHTML = d ? rasterInfoHTML(r, d, { projectCrs: project.crs }) : '<span class="muted">This raster is not loaded yet.</span>'; box.hidden = false;
  };
  el.querySelector('[data-tif]').onclick = () => {
    const d = rasterRT.get(r.id)?.data; if (!d) return toast('This raster is not loaded yet', 'bad');
    const bytes = writeGeoTiff(d, d.epsg || project.crs || 32635);
    downloadBytes(`${(r.name || 'raster').replace(/\.(tif|tiff)$/i, '').replace(/[^\w.-]+/g, '_')}.tif`, new Uint8Array(bytes), 'image/tiff');
  };
  el.querySelector('[data-del]').onclick = () => removeRaster(r);
  el.querySelector('[data-op]').oninput = (e) => { r.opacity = +e.target.value; if (rt?.mesh) { const m = rt.mesh.material; m.opacity = r.opacity; m.transparent = r.opacity < 1; m.depthWrite = r.opacity >= 1; m.needsUpdate = true; requestRender(); } markDirty(); };
  el.querySelector('[data-on]')?.addEventListener('change', (e) => { r.onDem = e.target.value || null; if (r.onDem) delete r.flat; else r.flat = true; buildRaster(r); markDirty(); renderRasterPane(); });   // flat by choice is remembered, so it is not laid on a DEM again by itself
  el.querySelector('[data-z]')?.addEventListener('change', (e) => { r.z = +e.target.value; buildRaster(r); markDirty(); });
  el.querySelector('[data-dz]')?.addEventListener('change', (e) => {
    r.offsetZ = +e.target.value; buildRaster(r);
    for (const x of list) if (x.onDem === r.id) buildRaster(x);
    markDirty();
  });
  el.querySelector('[data-allow]')?.addEventListener('click', () => loadRaster(r, true));
}
// ---- Properties of one raster (right-click a raster → Properties): its own window, with what the raster is (size, cell size, extent,
// coordinate system, heights, histogram) open at once and the same settings as its block in the Rasters pane.
let rasterPropId = null;
function drawRasterProps() {
  const dlg = $('rs-prop-dlg'), list = rasterList(), r = list.find(x => x.id === rasterPropId);
  if (!r) { dlg.close(); return; }
  const d = rasterRT.get(r.id)?.data, host = dlg.querySelector('#rs-prop-body');
  dlg.querySelector('#rs-prop-title').textContent = r.name;
  host.innerHTML = rasterItemHTML(r, list.filter(x => x.kind === 'dem' && x.id !== r.id)) + `<div class="small muted" style="margin-top:6px">${r.trench ? `Assigned to trench ${esc(r.trench)}${r.context ? `, ${T.context} ${esc(r.context)}` : ''}` : 'Not assigned to a trench'}${r.derived ? ` · made here (${esc(r.derived.op)}), worked out again when the project opens` : r.ikaros ? ` · from ${esc(T.database)}, read with your sign-in when the project opens` : r.rel ? ` · file in the project folder: ${esc(r.rel)}` : ' · file outside the project folder (the browser asks for access after reopening)'}</div>`;
  const el = host.querySelector('.rs-item'); wireRasterItem(el, r, list);
  const box = el.querySelector('[data-infobox]'); box.innerHTML = d ? rasterInfoHTML(r, d, { projectCrs: project.crs }) : '<span class="muted">This raster is not loaded yet: tick it in Rasters (or allow access) to read it.</span>'; box.hidden = false;
  el.querySelector('[data-info]').hidden = true;                                   // the information is already open here
  // a DEM in another height system (ellipsoidal heights from a drone against heights above sea level): measure it against another DEM
  const others = list.filter(x => x.kind === 'dem' && x.id !== r.id && rasterRT.get(x.id)?.data);
  if (r.kind === 'dem' && d && others.length) {
    host.insertAdjacentHTML('beforeend', `<details class="small" style="margin-top:8px"><summary><b>Compare heights with another DEM</b></summary>
      <div class="muted">For a DEM in a different height system (for example ellipsoidal heights from a drone, against heights above sea level): where the two overlap, how much higher is this one? Then Shift can take that off.</div>
      <div class="row wrap"><label>Other DEM <select id="rs-cmp-with">${others.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label><button type="button" class="small-btn" id="rs-cmp-go">Measure the difference</button></div>
      <div id="rs-cmp-msg" style="white-space:pre-wrap"></div></details>`);
    host.querySelector('#rs-cmp-go').onclick = () => {
      const o = rasterRT.get(host.querySelector('#rs-cmp-with').value)?.data, msg = host.querySelector('#rs-cmp-msg'), c = demOffset(d, o);
      if (!c) { msg.textContent = 'The two DEMs do not overlap (or have no heights where they do).'; return; }
      msg.innerHTML = `Over ${fmtNum(c.n)} places where both have a height, this DEM is <b>${c.median >= 0 ? '' : '−'}${Math.abs(c.median).toFixed(2)} m ${c.median >= 0 ? 'higher' : 'lower'}</b> (middle value; half of them lie between ${c.q1.toFixed(2)} and ${c.q3.toFixed(2)} m).${c.q3 - c.q1 > 1 ? ' The spread is wide: the two surfaces differ in shape too (other ground, plants, sea), so read the number as rough.' : ''}
        <div class="row wrap">${r.derived ? '' : `<button type="button" class="small-btn primary" id="rs-cmp-heights" title="Takes this amount off every height of this DEM, in the project (the file is not changed). Everything that uses the DEM then uses the corrected heights: contours, viewshed, volumes, pictures laid on it. It is written in the raster's notes and can be undone in Rasters → the ↔ re-place box (height shift).">Correct the heights by ${(-c.median).toFixed(2)} m</button>`}
        <button type="button" class="small-btn" id="rs-cmp-apply" title="Only moves how the DEM is drawn; its heights stay as they are for contours, viewshed and volumes.">Only move the drawing (Shift ${(-c.median).toFixed(2)} m)</button></div>${r.derived ? '<div class="muted">This raster was made here from another one: correct the heights of the original and this one follows.</div>' : ''}`;
      const hb = msg.querySelector('#rs-cmp-heights');
      if (hb) hb.onclick = async () => {
        hb.disabled = true;
        r.xform = { ...(r.xform || {}), dz: +(((r.xform?.dz) || 0) - c.median).toFixed(3) };
        logChange('raster heights corrected', `${r.name}: ${(-c.median).toFixed(2)} m, to match ${rasterList().find(x => x.id === host.querySelector('#rs-cmp-with').value)?.name || 'another DEM'}`);
        await loadRaster(r); for (const x of list) if (x.onDem === r.id || x.derived?.from === r.id) { if (x.derived) await loadRaster(x); else buildRaster(x); }
        markDirty(); renderRasterPane(); drawRasterProps(); requestRender();
        toast(`Heights of “${r.name}” corrected by ${(-c.median).toFixed(2)} m (the file is not changed).`, 'ok');
      };
      msg.querySelector('#rs-cmp-apply').onclick = () => { r.offsetZ = +(-c.median).toFixed(3); buildRaster(r); for (const x of list) if (x.onDem === r.id) buildRaster(x); markDirty(); logChange('raster shifted', `${r.name}: ${r.offsetZ} m to match another DEM`); drawRasterProps(); renderRasterPane(); requestRender(); };
    };
  }
}
/** How much higher DEM a is than DEM b where both have a height: the median of (a − b) at up to 40 000 of a's cell centres, with the quartiles. */
function demOffset(a, b) {
  if (!a || !b) return null;
  const step = Math.max(1, Math.ceil(Math.sqrt(a.width * a.height / 40000))), cx = (a.bbox[2] - a.bbox[0]) / a.width, cy = (a.bbox[3] - a.bbox[1]) / a.height, ds = [];
  for (let j = 0; j < a.height; j += step) for (let i = 0; i < a.width; i += step) {
    const za = a.values[j * a.width + i]; if (!Number.isFinite(za)) continue;
    const zb = demHeightAt(b, a.bbox[0] + (i + 0.5) * cx, a.bbox[3] - (j + 0.5) * cy); if (!Number.isFinite(zb)) continue;
    ds.push(za - zb);
  }
  if (ds.length < 10) return null;
  ds.sort((x, y) => x - y); const q = (p) => ds[Math.min(ds.length - 1, Math.floor(p * ds.length))];
  return { n: ds.length, median: q(0.5), q1: q(0.25), q3: q(0.75) };
}
function openRasterProps(r) { rasterPropId = r.id; drawRasterProps(); const dlg = $('rs-prop-dlg'); if (!dlg.open) dlg.show(); }
function renderRasterPane() {
  if (!project) return;
  renderRasterTree();
  const list = rasterList();
  const dems = list.filter(x => x.kind === 'dem');
  $('rs-list').innerHTML = list.length ? list.map(r => rasterItemHTML(r, dems)).join('') : '<div class="muted small">No rasters yet.</div>';
  for (const el of $('rs-list').querySelectorAll('.rs-item')) wireRasterItem(el, list.find(x => x.id === el.dataset.r), list);
  if ($('rs-prop-dlg')?.open) drawRasterProps();          // the Properties window shows the same raster: keep it in step
}
