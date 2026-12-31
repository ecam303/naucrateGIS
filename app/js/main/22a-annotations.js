// ---------------------------------------------------------------------------
// Annotations (Annotations tab): notes pinned on the models, polygons, lines and finds, each with a title, the note,
// who wrote it and when, and what it is on (model, context, trench). "Add note": click the spot first, then a box asks
// for the note. The notes are ONE points layer of the project (as drawn shapes are), so they are saved with the
// project, are undone with Ctrl+Z, take symbology and labels, show in the attribute table and are exported from
// "Export a layer" (shapefile, GeoPackage, GeoJSON, CSV). The layer is marked q.annot; its fields are fixed below.
// Original to this project (design: Rosie Campbell, Nov 2026); pinned, authored, dated notes follow the usual
// comment / issue model (open or done), not any particular program's code.
// ---------------------------------------------------------------------------
const ANNOT_FIELDS = ['title', 'note', 'author', 'date', 'status', 'on', 'trench', 'context', 'target'];
const annotLayer = () => (project?.queries || []).find(q => q.annot && project.localLayers?.[q.id]) || null;
const annotNotes = () => { const q = annotLayer(); return q ? project.localLayers[q.id].features : []; };
let annotFilter = { text: '', status: 'all' }, annotSel = null;
const annotAuthor = () => { let a = ''; try { a = localStorage.getItem('web3dgis.author') || ''; } catch { /* private mode */ } return a || dbLoginUser || ''; };
const annotNow = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };

/** What a click hit, in words and as fields: a model (its trench and context from its link), or a polygon / line / point of a layer
 *  (trench and context read from that feature's own columns when it has them). */
function annotTargetOf(h) {
  const out = { on: '', trench: '', context: '', target: '' };
  if (!h) return out;
  if (h.ikModel) {                                   // a tiled model (10d): its name and trench; its contexts are in its pop-up
    out.on = 'model'; out.target = h.ikModel.name; out.trench = h.ikModel.trench ? trenchCode(h.ikModel.trench) : '';
    return out;
  }
  const path = h.kind === 'sectionface' ? h.path : h.mesh?.userData?.modelPath;
  if (path) {
    const r = manager.models.get(path), key = String(r?.key || '');
    out.on = h.kind === 'sectionface' ? 'section face' : 'model'; out.target = path;
    out.trench = modelTrenchOf(path) || (key.includes('/') ? key.split('/')[0] : '');
    out.context = key.includes('/') ? key.split('/').slice(1).join('/') : '';
    return out;
  }
  let rt = null, f = null;
  if (h.kind === 'point') { rt = h.layer; f = rt.pointFeatures?.[h.index]; out.on = 'point'; }
  else if (h.kind === 'line') { rt = h.layer; f = rt.segFeatures?.[h.segment]; out.on = 'line'; }
  else if (h.kind === 'fill' && !h.object.userData.bulkId) { rt = [...queryRuntime.values()].find(r => r.fill === h.object); f = rt && h.object.userData.featureOf?.(h.faceIndex); out.on = 'polygon'; }
  else { out.on = h.kind === 'solid' ? 'volume solid' : h.kind === 'fill' ? `${T.bulks}` : String(h.kind || ''); return out; }
  const qid = rt && [...queryRuntime.entries()].find(([, r]) => r === rt)?.[0], q = qid && project.queries.find(x => x.id === qid), pr = f?.properties || {};
  const pick = (...names) => { for (const n of names) for (const k of Object.keys(pr)) if (k.toLowerCase() === n && pr[k] != null && pr[k] !== '') return String(pr[k]); return ''; };
  out.target = `${q?.name || 'layer'}${f?.id != null ? ` #${f.id}` : ''}`;
  out.trench = pick('trench', 'trench_code'); out.context = pick('context', 'context_number', 'identifier', 'context_id');
  return out;
}

/** The box that asks for the note (after the click, or to change a note). Resolves to { title, note, author } or null. */
function annotAsk(init = {}, where = '') {
  return new Promise(res => {
    const dlg = $('annot-dlg');
    $('annot-where').textContent = where; $('annot-title').value = init.title || ''; $('annot-note').value = init.note || ''; $('annot-author').value = init.author ?? annotAuthor();
    $('annot-head').textContent = init.id ? `Note #${init.id}` : 'New note';
    const done = (v) => { dlg.close(); $('annot-ok').onclick = $('annot-cancel').onclick = dlg.oncancel = null; res(v); };
    $('annot-ok').onclick = (e) => { e.preventDefault();
      const v = { title: $('annot-title').value.trim(), note: $('annot-note').value.trim(), author: $('annot-author').value.trim() };
      if (!v.title && !v.note) { $('annot-title').focus(); return; }
      if (!v.title) v.title = v.note.split(/\n/)[0].slice(0, 40);
      try { if (v.author) localStorage.setItem('web3dgis.author', v.author); } catch { /* private mode */ }
      done(v); };
    $('annot-cancel').onclick = (e) => { e.preventDefault(); done(null); };
    dlg.oncancel = (e) => { e.preventDefault(); done(null); };
    dlg.showModal(); $('annot-title').focus();
  });
}

async function annotRedraw(q) { await runQuery(q); markDirty(); renderQueries?.(); renderAnnotPane(); requestRender(); }

/** A click with the Add note tool: where it lands, then the box, then the note is added to the Annotations layer (made on the first note). */
async function annotClick(x, y) {
  const h = pickAt(x, y, { noSlab: true });
  const p = h?.kind === 'point' ? h.layer.local[h.index] : h?.point;
  if (!p) { toast(`Nothing under that click: click on a model, a polygon, a line or ${T.aFind}.`, 'bad'); return; }
  const abs = toAbs(p), t = annotTargetOf(h);
  const where = `On ${t.on || 'the view'}${t.trench ? `, trench ${t.trench}` : ''}${t.context ? `, ${T.context} ${t.context}` : ''} · E ${abs[0].toFixed(2)}, N ${abs[1].toFixed(2)}, Z ${abs[2].toFixed(2)}`;
  const v = await annotAsk({}, where); if (!v) return;
  const props = { title: v.title, note: v.note, author: v.author, date: annotNow(), status: 'open', ...t };
  const geometry = { type: 'Point', coordinates: [abs[0], abs[1], abs[2]] };
  let q = annotLayer();
  try {
    if (!q) {
      await addShapeLayer('Annotations', { features: [{ type: 'Feature', id: 1, properties: { ...props, _fid: 1 }, geometry }], fields: [...ANNOT_FIELDS], hasZ: true, geomType: 'point', notes: [] }, 'notes written in the viewer', { noZoom: true });
      q = project.queries.at(-1); q.annot = true; q.fieldTypes = Object.fromEntries(ANNOT_FIELDS.map(f => [f, 'text']));
      ((project.labels ||= {}).layers ||= {})[q.id] = 'title';                       // each pin shows its title
      annotSel = 1; logChange('note added', `Annotations: #1 ${v.title}`); await annotRedraw(q);
    } else {
      const L = project.localLayers[q.id], id = Math.max(0, ...L.features.map(f => +f.id || 0)) + 1;
      L.features.push({ type: 'Feature', id, properties: { ...props, _fid: id }, geometry });
      annotSel = id; logChange('note added', `Annotations: #${id} ${v.title}`); await annotRedraw(q);
    }
    toast(`Note added${t.context ? ` on ${T.context} ${t.context}` : ''}`);
  } catch (e) { toast(`Could not add the note: ${e.message}`, 'bad'); }
}

function annotZoom(f) {
  const c = f.geometry.coordinates, p = toLocal(c), b = new THREE.Box3().setFromCenterAndSize(p, new THREE.Vector3(1.2, 1.2, 1.2));
  zoomToBox(b); flashBox(new THREE.Box3().setFromCenterAndSize(p, new THREE.Vector3(0.3, 0.3, 0.3)));
}
function annotCsv() {
  const cell = (v) => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [['id', ...ANNOT_FIELDS, 'E', 'N', 'Z'], ...annotNotes().map(f => [f.id, ...ANNOT_FIELDS.map(k => f.properties?.[k] ?? ''), ...f.geometry.coordinates.map(n => (+n).toFixed(3))])];
  return rows.map(r => r.map(cell).join(',')).join('\r\n');
}

function renderAnnotPane() {
  const box = $('annot-list'); if (!box) return;
  const q = annotLayer(), all = annotNotes(), on = tool === 'annot';
  $('annot-add').classList.toggle('primary', on); $('annot-add').textContent = on ? 'Click the spot on the model… (Esc to stop)' : 'Add note';
  $('annot-show').checked = !q || q.visible !== false; $('annot-show').disabled = !q;
  $('annot-csv').disabled = $('annot-export').disabled = !all.length;
  const t = annotFilter.text.toLowerCase();
  const list = all.filter(f => (annotFilter.status === 'all' || (f.properties.status || 'open') === annotFilter.status)
    && (!t || ANNOT_FIELDS.some(k => String(f.properties[k] ?? '').toLowerCase().includes(t)))).sort((a, b) => (+b.id) - (+a.id));
  $('annot-count').textContent = !project ? 'Open a project to write notes.' : !all.length ? 'No notes yet. Press Add note, then click the spot on a model or polygon.'
    : `${list.length} of ${all.length} note${all.length === 1 ? '' : 's'} · ${all.filter(f => (f.properties.status || 'open') === 'open').length} open`;
  box.innerHTML = list.map(f => { const p = f.properties, done = p.status === 'done';
    return `<div class="an-item${done ? ' done' : ''}${annotSel === f.id ? ' on' : ''}" data-id="${esc(f.id)}">
      <div class="an-head"><b>#${esc(f.id)} ${esc(p.title || '')}</b><span class="muted small">${esc(p.author || 'no name')} · ${esc(p.date || '')}</span></div>
      ${p.note ? `<div class="an-note">${esc(p.note).replace(/\n/g, '<br>')}</div>` : ''}
      <div class="muted small">${esc([p.on && `on ${p.on}`, p.trench && `trench ${p.trench}`, p.context && `${T.context} ${p.context}`].filter(Boolean).join(' · '))}</div>
      <div class="row an-btns"><button class="small-btn" data-a="zoom">Zoom to</button><button class="small-btn" data-a="edit">Edit</button><button class="small-btn" data-a="done">${done ? 'Reopen' : 'Mark done'}</button><button class="small-btn danger" data-a="del">Delete</button></div></div>`; }).join('');
  box.querySelectorAll('.an-item').forEach(el => {
    const f = all.find(x => String(x.id) === el.dataset.id);
    el.onclick = (ev) => { if (ev.target.closest('button')) return; annotSel = f.id; annotZoom(f); renderAnnotPane(); };
    el.querySelector('[data-a=zoom]').onclick = () => { annotSel = f.id; annotZoom(f); renderAnnotPane(); };
    el.querySelector('[data-a=edit]').onclick = async () => {
      const v = await annotAsk({ id: f.id, ...f.properties }, `Written ${f.properties.date || ''}`); if (!v) return;
      Object.assign(f.properties, v, { edited: annotNow() }); logChange('note edited', `Annotations: #${f.id} ${v.title}`); await annotRedraw(q); };
    el.querySelector('[data-a=done]').onclick = async () => { f.properties.status = f.properties.status === 'done' ? 'open' : 'done'; logChange('note ' + (f.properties.status === 'done' ? 'marked done' : 'reopened'), `Annotations: #${f.id}`); await annotRedraw(q); };
    el.querySelector('[data-a=del]').onclick = async () => {
      if (!window.confirm(`Delete note #${f.id} "${f.properties.title || ''}"? (Ctrl+Z brings it back.)`)) return;
      const L = project.localLayers[q.id];
      if (L.features.length < 2) { const i = project.queries.indexOf(q); project.queries.splice(i, 1); delete project.localLayers[q.id]; disposeRuntime?.(queryRuntime.get(q.id)); queryRuntime.delete(q.id); markDirty(); renderQueries?.(); renderAnnotPane(); requestRender(); }
      else { L.features = L.features.filter(x => x !== f); await annotRedraw(q); }
      logChange('note deleted', `Annotations: #${f.id}`); };
  });
}
$('annot-add').onclick = () => { if (!project) { toast('Open or create a project first.', 'bad'); return; } setTool(tool === 'annot' ? 'select' : 'annot'); renderAnnotPane(); };
$('annot-show').onchange = async (e) => { const q = annotLayer(); if (!q) return; q.visible = e.target.checked; await runQuery(q).catch(() => {}); markDirty(); renderQueries?.(); requestRender(); };
$('annot-q').oninput = (e) => { annotFilter.text = e.target.value; renderAnnotPane(); };
$('annot-status').onchange = (e) => { annotFilter.status = e.target.value; renderAnnotPane(); };
$('annot-csv').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + annotCsv()], { type: 'text/csv' })); a.download = 'annotations.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); logChange('notes exported', `${annotNotes().length} notes as CSV`); };
$('annot-export').onclick = () => { openPane('export'); const q = annotLayer(), s = $('ex-layer'); if (q && s) { s.value = q.id; s.dispatchEvent(new Event('change')); } };
// Esc ends Add note like any other tool (the general key handler goes back to Identify; setTool redraws this pane).
