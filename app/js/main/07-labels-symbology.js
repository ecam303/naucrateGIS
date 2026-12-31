// ---------------------------------------------------------------------------
// Labels (Symbology tab): models (their context) and database layers (a chosen column),
// switched on and off as a whole or per layer. Section labels: see the Section tool.
// ---------------------------------------------------------------------------
// Labels are switched per layer: project.labels.off = { layerId: true }. An older project
// with the single switch off (labels.on === false) is converted the first time a layer is
// switched (all other layers stay off, the chosen one comes on).
const layerLabelsOn = (id) => project?.labels?.on !== false && !project?.labels?.off?.[id];
function updateLayerLabels(q) {
  const rt = queryRuntime.get(q.id);
  const field = project?.labels?.layers?.[q.id];
  if (!rt || !field || !q.visible || q.mode !== 'points') { labels.remove(`layer:${q.id}`); requestRender(); return; }
  const items = [], done = new Set();
  const text = (f) => { const v = f.properties?.[field]; return v == null || v === '' ? null : String(v); };
  rt.pointFeatures?.forEach((f, i) => {
    if (done.has(f) || !text(f)) return;
    done.add(f); items.push(labelItem(`layer:${q.layer}:${f.id}`, rt.local[i].clone().add(new THREE.Vector3(0, 0, q.size * 2.5)), text(f), 'map'));
  });
  rt.polys?.forEach((ps, fi) => {
    const f = rt.features[fi];
    if (!ps?.length || done.has(f) || !text(f) || trenchHidden(f.properties?.trench) || timeHides(f)) return;
    const ring = ps[0].rings[0];
    const x = ring.reduce((t, c) => t + c[0], 0) / ring.length, y = ring.reduce((t, c) => t + c[1], 0) / ring.length;
    const z = ps[0].zAt ? ps[0].zAt(x, y) : ring.reduce((t, c) => t + c[2], 0) / ring.length;
    done.add(f); items.push(labelItem(`layer:${q.layer}:${f.id}`, new THREE.Vector3(x, y, (isFinite(z) ? z : 0) + 0.05), text(f), 'map'));
  });
  if (rt.segFeatures && rt.segLocal) {
    const sgl = rt.segLocal;
    rt.segFeatures.forEach((f, i) => {
      if (done.has(f) || !text(f)) return;
      done.add(f); items.push(labelItem(`layer:${q.layer}:${f.id}`, new THREE.Vector3(sgl[i * 6], sgl[i * 6 + 1], sgl[i * 6 + 2] + 0.05), text(f), 'map'));
    });
  }
  labels.set(`layer:${q.id}`, items, layerLabelsOn(q.id));
  requestRender();
}
/** "Context 67" / "ASU 68*2" for a model. */
function modelLabel(r) {
  const asu = asuKeyOf(r);
  if (asu) return `${T.Unit} ${asu.split('/').pop()}`;
  const c = String(r.key || '').split('/').pop();
  return c ? `${T.Context} ${c}` : r.name;
}
function updateModelLabels() {
  if (!project?.labels?.models) { labels.remove('models'); requestRender(); return; }
  const items = [];
  for (const r of manager.models.values()) {
    if (!r.object3d?.visible) continue;
    const b = r.focus || r.bbox;
    if (!b) continue;
    const c = b.getCenter(new THREE.Vector3());
    items.push(labelItem(`model:${r.path}`, new THREE.Vector3(c.x, c.y, b.max.z + 0.05), modelLabel(r), 'map'));
  }
  labels.set('models', items, true);
  requestRender();
}
function applyLabelVisibility() {
  // Symbology → Labels switches the map labels only (model names, database layers); the
  // analyses (volumes, solids layers), the section and survey targets have their own switches
  for (const [k, set] of labels.sets) if (k.startsWith('layer:')) set.on = layerLabelsOn(k.slice(6));
  requestRender();
}
function renderLabelControls() {
  let q = null; try { q = symQ(); } catch { /* before the Symbology code has loaded */ }
  $('lbl-on').checked = !!q && layerLabelsOn(q.id);
  $('lbl-on').disabled = !q || !project;
  $('lbl-on').title = q ? `Show or hide the labels of ${q.name || 'this layer'} only` : 'Choose a layer first';
  $('lbl-models').checked = !!project?.labels?.models;
}
$('lbl-on').onchange = (e) => {
  const q = symQ(); if (!project || !q) return;
  const L = (project.labels ||= {});
  const off = (L.off ||= {});
  if (L.on === false) { L.on = true; for (const x of project.queries) off[x.id] = true; }   // older single switch, was off
  if (e.target.checked) delete off[q.id]; else off[q.id] = true;
  markDirty(); applyLabelVisibility();
};
$('lbl-reset').onclick = () => {
  if (!project?.labels?.moved || !Object.keys(project.labels.moved).length) { setMsg('No label has been moved.'); return; }
  project.labels.moved = {}; markDirty();
  for (const q of project.queries) updateLayerLabels(q);
  updateModelLabels(); restoreOverlays();
  setMsg('All labels are back in their own place.');
};
$('lbl-models').onchange = (e) => { if (!project) return; (project.labels ||= {}).models = e.target.checked; markDirty(); updateModelLabels(); };

/** Zoom box of a layer that ignores features far from the rest: each feature's box,
 *  kept only if it lies near the median of all features (same rule as for models, see
 *  clusterBox). One polygon with a vertex digitised kilometres away would otherwise make
 *  "Zoom to all" show nothing. */
function runtimeFocusBox(rt) {
  const boxes = new Map();
  const grow = (f, x, y, z) => { let b = boxes.get(f); if (!b) boxes.set(f, b = new THREE.Box3()); b.expandByPoint(new THREE.Vector3(x, y, z)); };
  rt?.local?.forEach((v, i) => grow(rt.pointFeatures[i], v.x, v.y, v.z));
  if (rt?.segLocal) { const s = rt.segLocal; rt.segFeatures.forEach((f, i) => { grow(f, s[i * 6], s[i * 6 + 1], s[i * 6 + 2]); grow(f, s[i * 6 + 3], s[i * 6 + 4], s[i * 6 + 5]); }); }
  return clusterBox([...boxes.values()]);
}

function applyModelQueries(...a) { if (tickDefer('applyModelQueries', applyModelQueriesNow, a)) return; return applyModelQueriesNow(...a); }
function applyModelQueriesNow() {
  if (!project) return;
  let filter = null;
  const hl = new Map();
  for (const q of project.queries) {
    const rt = queryRuntime.get(q.id);
    if (!q.visible || !rt?.keys) continue;
    if (q.mode === 'filter') filter = filter ? new Set([...filter].filter(k => rt.keys.has(k))) : new Set(rt.keys);
    if (q.mode === 'highlight') for (const k of rt.keys) hl.set(k, new THREE.Color(q.color));
  }
  manager.setFilter(filter);
  manager.setHighlight(hl.size ? hl : null);
}

async function rerunQueries() {
  if (!project || (!dbLayers.length && !project.queries.some(q => q.local))) { renderQueries(); return; }
  for (const rt of queryRuntime.values()) disposeRuntime(rt);
  queryRuntime.clear();
  renderQueries();                                    // show "loading…" straight away
  // Only ticked layers are fetched; the rest load when first ticked. Shapefile layers need no database.
  await Promise.all(project.queries.filter(q => q.visible && (q.local || dbLayers.length)).map(runQuery));
  renderQueries();
  applyModelQueries();
}

// Layer order (≡ handle): drag a layer above or below another. The list order is the
// drawing order, top of the list drawn on top (as in ArcGIS Pro / QGIS); saved in the
// project with the layers.
let dragQ = null;
function wireDrag(item, q) {
  const h = item.querySelector('.drag');
  item.draggable = true;                                    // pick a layer up anywhere on its row (to drop into a group or reorder)
  h.onmousedown = () => { item.draggable = true; };
  item.ondragstart = (e) => { dragQ = q; item.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; };
  item.ondragend = () => { item.draggable = true; item.classList.remove('dragging'); dragQ = null;
                           document.querySelectorAll('.qitem.drag-over').forEach(x => x.classList.remove('drag-over')); };
  item.ondragover = (e) => { if (dragQ && dragQ !== q && !!dragQ.auto === !!q.auto) { e.preventDefault(); item.classList.add('drag-over'); } };
  item.ondragleave = () => item.classList.remove('drag-over');
  item.ondrop = (e) => { e.preventDefault(); if (dragQ && dragQ !== q) moveLayer(dragQ, q); };
}
/** Put layer `a` just above layer `b` in the list. */
function moveLayer(a, b) {
  const qs = project.queries;
  qs.splice(qs.indexOf(a), 1);
  qs.splice(qs.indexOf(b), 0, a);
  if (kindOfQ(a) === kindOfQ(b)) { if (b.group) a.group = b.group; else delete a.group; }       // dropped next to a layer: joins its group
  applyLayerOrder(); markDirty(); renderQueries();
}
/** Drawing order from the list order: first in the list = drawn last (on top). */
function applyLayerOrder() {
  const qs = project?.queries || [];
  qs.forEach((q, i) => {
    const rt = queryRuntime.get(q.id);
    const base = 10 + (qs.length - i) * 3;
    if (rt?.fill) rt.fill.renderOrder = base;
    if (rt?.lines) rt.lines.renderOrder = base + 1;
    if (rt?.mesh) rt.mesh.renderOrder = base + 2;
  });
  requestRender();
}

// --- Layer lists (database layers, queries, shapes): active layer, highlighting, groups and sub-groups ---
// A group is a path "Group › Sub-group" in q.group; its folded state is kept in project.shapeGroups.collapsed. Each list has its own groups.
const SG = ' › ', shapeSel = new Set(), LISTS = ['dblayer-list', 'query-list', 'shape-list'], ALLROWS = LISTS.map(l => `#${l} .qitem`).join(', ');
let shapeAnchor = null, activeQId = null;
const kindOfQ = (q) => q.local ? 'shape-list' : q.auto ? 'dblayer-list' : 'query-list';
const shapeQs = (kind = 'shape-list') => (project?.queries || []).filter(q => kindOfQ(q) === kind);
const inGroup = (q, path) => !!q.group && (q.group === path || q.group.startsWith(path + SG));
const colKey = (kind, path) => kind === 'shape-list' ? path : `${kind}|${path}`;
function paintShapeSel() {
  for (const el of document.querySelectorAll(ALLROWS)) { el.classList.toggle('qsel', shapeSel.has(el.dataset.q)); el.classList.toggle('active', el.dataset.q === activeQId); }
  for (const b of document.querySelectorAll('.sg-make')) { const kind = b.dataset.kind, n = shapeQs(kind).filter(q => shapeSel.has(q.id)).length; b.hidden = !n; b.textContent = `Group highlighted (${n})…`; }
}
/** Click a layer: it becomes the active one (highlighted). Ctrl/Cmd+click adds or removes, Shift+click highlights a range (in the order shown). */
function shapeRowClick(e, q) {
  if (e.target.closest('input,button,.drag,.lg-tw')) return;
  const kind = kindOfQ(q);
  activeQId = q.id;
  if (q.mode === 'points' && symLayerId !== q.id) { symLayerId = q.id; if (currentPane === 'symbology') renderSymbologyPane(); }
  for (const id of [...shapeSel]) { const o = (project.queries || []).find(x => x.id === id); if (!o || kindOfQ(o) !== kind) shapeSel.delete(id); }
  const order = [...document.querySelectorAll(`#${kind} .qitem`)].filter(el => !el.closest('[hidden]')).map(el => el.dataset.q);
  if (e.shiftKey && shapeAnchor && order.includes(shapeAnchor)) {
    const i = order.indexOf(shapeAnchor), j = order.indexOf(q.id);
    if (!e.ctrlKey && !e.metaKey) shapeSel.clear();
    for (const id of order.slice(Math.min(i, j), Math.max(i, j) + 1)) shapeSel.add(id);
  } else if (e.ctrlKey || e.metaKey) { shapeSel.has(q.id) ? shapeSel.delete(q.id) : shapeSel.add(q.id); shapeAnchor = q.id; }
  else { const only = shapeSel.size === 1 && shapeSel.has(q.id); shapeSel.clear(); if (!only) shapeSel.add(q.id); shapeAnchor = q.id; }
  paintShapeSel();
}
/** Groups made with "Add group" that hold nothing yet are kept here, so they can be seen and filled: project.shapeGroups.empty = { <list>: [paths] }. */
// With no project open there are none (and nothing to keep them in): the lists are still drawn then, e.g. by a reset button.
const emptyGroups = (kind) => (project ? (((project.shapeGroups ||= {}).empty ||= {})[kind] ||= []) : []);
/** Every group path of a list, parents included, in the order they are first met. */
function groupPaths(kind) {
  const out = [];
  const add = (p) => { const parts = p.split(SG); for (let i = 1; i <= parts.length; i++) { const x = parts.slice(0, i).join(SG); if (!out.includes(x)) out.push(x); } };
  for (const q of shapeQs(kind)) if (q.group) add(q.group);
  for (const p of emptyGroups(kind)) add(p);
  return out;
}
const cleanGroupName = (n) => String(n || '').split(/\s*[›>]\s*/).map(x => x.trim()).filter(Boolean).join(SG);
/** "Add group": a new, empty group in a list (or a sub-group of `base`). */
function addEmptyGroup(kind, base = '') {
  const n = window.prompt(base ? `Name of the new sub-group of "${base.split(SG).pop()}"` : 'Name of the new group\nFor a sub-group write  Group › Sub-group', ''); if (n === null) return;
  const path = [base, cleanGroupName(n)].filter(Boolean).join(SG); if (!cleanGroupName(n)) return;
  if (!groupPaths(kind).includes(path)) emptyGroups(kind).push(path);
  markDirty(); logChange('Layers', `group "${path}" added`); renderQueries();
}
/** The "Move to group" entries of a right-click menu: one per group of the list, then a new group, then out of the group. */
const moveToGroupItems = (paths, current) => [...paths.filter(p => p !== current).map(p => [`mv:${p}`, `Move to group: ${p}`]), ['mvnew', 'Move to a new group…'], ...(current ? [['mvout', 'Take out of its group']] : [])];
function setShapeGroup(qs, path) {
  for (const q of qs) { if (path) q.group = path; else delete q.group; }
  markDirty(); logChange('Layers', path ? `grouped ${qs.length} layer(s) in "${path}"` : `took ${qs.length} layer(s) out of their group`);
  renderQueries();
}
function groupSelectedShapes(ev, base = '', kind = 'shape-list') {
  const qs = shapeQs(kind).filter(q => shapeSel.has(q.id)); if (!qs.length) return;
  const cur = qs.every(q => q.group === qs[0].group) ? (qs[0].group || '') : '';
  const n = window.prompt('Group name for the highlighted layers (leave empty to take them out of their group).\nFor a sub-group write  Group › Sub-group', base || cur);
  if (n === null) return;
  setShapeGroup(qs, n.split(/\s*[›>]\s*/).map(x => x.trim()).filter(Boolean).join(SG));
}
async function setGroupVisible(path, on, kind) {
  for (const q of shapeQs(kind).filter(x => inGroup(x, path))) {
    const el = document.querySelector(`#${kind} .qitem[data-q="${q.id}"] input[type=checkbox]`);
    if (el && el.checked !== on) { el.checked = on; await el.onchange?.({ target: el }); }
  }
  renderQueries();
}
function renameShapeGroup(path, kind) {
  const parts = path.split(SG), old = parts[parts.length - 1];
  const n = (window.prompt('Name of this group', old) || '').trim().replace(/[›>]/g, '-'); if (!n || n === old) return;
  const np = [...parts.slice(0, -1), n].join(SG), col = (project.shapeGroups ||= {}).collapsed ||= {};
  for (const q of shapeQs(kind)) if (inGroup(q, path)) q.group = np + q.group.slice(path.length);
  { const eg = emptyGroups(kind); eg.forEach((p, i) => { if (p === path || p.startsWith(path + SG)) eg[i] = np + p.slice(path.length); }); }
  for (const k of Object.keys(col)) { const kp = colKey(kind, path); if (k === kp || k.startsWith(kp + SG)) { col[colKey(kind, np) + k.slice(kp.length)] = col[k]; delete col[k]; } }
  markDirty(); renderQueries();
}
function ungroupShapes(path, kind) {
  const parent = path.split(SG).slice(0, -1).join(SG);
  { const eg = emptyGroups(kind), kept = eg.filter(p => p !== path).map(p => p.startsWith(path + SG) ? [parent, p.slice(path.length + SG.length)].filter(Boolean).join(SG) : p); eg.length = 0; eg.push(...new Set(kept)); }
  for (const q of shapeQs(kind)) if (q.group === path) { parent ? q.group = parent : delete q.group; }
    else if (q.group?.startsWith(path + SG)) q.group = [parent, q.group.slice(path.length + SG.length)].filter(Boolean).join(SG);
  markDirty(); renderQueries();
}
/** Lay the layers of one list out under their group headers (nested for sub-groups); layers without a group stay where they are. */
function arrangeShapes(list) {
  const kind = list.id;
  const items = [...list.querySelectorAll(':scope > .qitem')].map(el => ({ el, lg: list.querySelector(`:scope > .legend[data-q="${el.dataset.q}"]`), q: (project?.queries || []).find(x => x.id === el.dataset.q) })).filter(e => e.q);
  for (const id of [...shapeSel]) if (!(project?.queries || []).some(q => q.id === id)) shapeSel.delete(id);
  if (!list.dataset.sgWired) {            // one listener for the whole list: a click anywhere on a row makes it the active layer
    list.dataset.sgWired = '1';
    list.addEventListener('click', (ev) => {
      const el = ev.target.closest('.qitem'); if (!el || !list.contains(el)) return;
      const q = (project?.queries || []).find(x => x.id === el.dataset.q); if (q) shapeRowClick(ev, q);
    });
  }
  if (!items.some(e => e.q.group) && !emptyGroups(kind).length) return;
  const col = (project.shapeGroups ||= {}).collapsed ||= {}, frag = document.createDocumentFragment(), nodes = new Map();
  const bodyOf = (path) => {
    if (!path) return frag;
    if (nodes.has(path)) return nodes.get(path).body;
    const parts = path.split(SG), parent = bodyOf(parts.slice(0, -1).join(SG));
    const head = document.createElement('div'), body = document.createElement('div');
    head.className = 'sg-head'; body.className = 'sg-body'; head.style.marginLeft = `${(parts.length - 1) * 14}px`; body.style.marginLeft = `${(parts.length - 1) * 14 + 14}px`;
    parent.appendChild(head); parent.appendChild(body); nodes.set(path, { head, body, name: parts[parts.length - 1] });
    return body;
  };
  const keep = [...list.children].filter(c => !c.classList.contains('qitem') && !c.classList.contains('legend'));      // headings and buttons of the list stay at the top
  for (const p of emptyGroups(kind)) bodyOf(p);                                 // groups that hold nothing yet
  for (const e of items) { const b = bodyOf(e.q.group || ''); b.appendChild(e.el); if (e.lg) b.appendChild(e.lg); }
  list.replaceChildren(...keep, frag);
  for (const [path, { head, body, name }] of nodes) {
    const ck = colKey(kind, path), members = shapeQs(kind).filter(q => inGroup(q, path)), on = members.filter(q => q.visible).length;
    head.innerHTML = `<button class="sg-tw" title="Fold / unfold this group">${col[ck] ? '▸' : '▾'}</button><input type="checkbox" class="sg-cb" title="Show / hide every layer in this group"><span class="sg-name" title="Right-click for more: rename, ungroup, add the highlighted layers"></span><span class="meta"> ${members.length} layer${members.length === 1 ? '' : 's'}</span>`;
    head.querySelector('.sg-name').textContent = name;
    const cb = head.querySelector('.sg-cb'); cb.checked = on === members.length && on > 0; cb.indeterminate = on > 0 && on < members.length;
    cb.onchange = () => setGroupVisible(path, cb.checked, kind);
    body.hidden = !!col[ck];
    const fold = () => { col[ck] = !col[ck]; body.hidden = col[ck]; head.querySelector('.sg-tw').textContent = col[ck] ? '▸' : '▾'; markDirty(); };
    head.querySelector('.sg-tw').onclick = fold; head.querySelector('.sg-name').onclick = fold;
    head.ondragover = (ev) => { if (dragQ && kindOfQ(dragQ) === kind) { ev.preventDefault(); head.classList.add('drag-over'); } };
    head.ondragleave = () => head.classList.remove('drag-over');
    head.ondrop = (ev) => { ev.preventDefault(); head.classList.remove('drag-over'); if (dragQ && kindOfQ(dragQ) === kind) setShapeGroup(shapeSel.size > 1 && shapeSel.has(dragQ.id) ? shapeQs(kind).filter(q => shapeSel.has(q.id)) : [dragQ], path); };
    head.oncontextmenu = (ev) => { ev.preventDefault();
      popupMenu(ev, name, [['add', 'Add the highlighted layers to this group'], ['sub', 'New sub-group from the highlighted layers…'], ['subempty', 'Add an empty sub-group…'], ['rename', 'Rename this group…'], ['ungroup', 'Ungroup (keep the layers)']], (a) => {
        if (a === 'subempty') addEmptyGroup(kind, path);
        if (a === 'add') setShapeGroup(shapeQs(kind).filter(q => shapeSel.has(q.id)), path);
        if (a === 'sub') groupSelectedShapes(ev, path + SG, kind);
        if (a === 'rename') renameShapeGroup(path, kind);
        if (a === 'ungroup') ungroupShapes(path, kind);
      }); };
  }
}

const mkBtn = (list, kind) => { const b = list.querySelector('.sg-make'); if (b) b.onclick = (e) => groupSelectedShapes(e, '', kind); const a = list.querySelector('.sg-add'); if (a) a.onclick = () => addEmptyGroup(kind); };
function renderQueries(...a) { if (tickDefer('renderQueries', renderQueriesNow, a)) return; return renderQueriesNow(...a); }
function renderQueriesNow() {
  const layerList = $('dblayer-list'), qlist = $('query-list'), shapeList = $('shape-list');
  layerList.innerHTML = ''; qlist.innerHTML = ''; shapeList.innerHTML = '';
  for (const q of project?.queries || []) {
    const rt = queryRuntime.get(q.id);
    const n = !rt ? (q.visible ? 'loading…' : 'not loaded yet') :
      rt.error ? `error: ${rt.error}` : `${rt.features.length}${rt.truncated ? '+' : ''} rows`;
    const mode = (q.local ? `shapefile · ${q.geomType || 'shapes'}${q.hasZ ? ' with Z' : ''}` : q.auto ? (layerDef(q.layer)?.label || q.layer) : (q.mode === 'points' ? 'features' : `${q.mode} models`)) + (q.xform ? ` · ↔ ${describeXform(q.xform)}` : '');
    const item = document.createElement('div');
    item.className = 'qitem';
    item.dataset.q = q.id;
    const hasClasses = q.mode === 'points' && (() => { const st = styleOf(q); return st.mode !== 'single' && st.classes.length > 0; })();
    const hasLeg = true;                                   // every layer can fold its symbology / layer info (the ▾ in front)
    if (!hasClasses) FOLD0.set(q, true);                  // info-only layers start folded (not stored in the project until the user clicks)
    item.innerHTML = `${legTwisty(q, hasLeg)}<span class="drag" title="Drag to change the drawing order (top = drawn on top)">≡</span>
      <input type="checkbox" ${q.visible ? 'checked' : ''} title="Show / hide">
      <input type="color" class="swatch-pick" value="${esc(q.color)}" title="Colour">
      <span class="name">${esc(q.name)}<br><span class="meta">${esc(mode)} · ${esc(n)}</span>
        ${q.auto && q.conditions?.length ? `<br><span class="filter" title="Only features matching this are shown">⧩ ${esc(condText(q.conditions))}
          <button class="cf" title="Clear filter: show all features again">×</button></span>` : ''}</span>
      <button class="z" title="Zoom to this layer">${ZOOM}</button>`;
    item.querySelector('.cf')?.addEventListener('click', () => clearLayerFilter(q));
    // features hidden because their trench is switched off in Contents: say so, never silently
    const nHidden = rt?.features ? rt.features.filter(f => trenchHidden(f.properties?.trench)).length : 0;
    if (rt?.estimatedXY?.placed || rt?.estimatedXY?.none) {
      item.querySelector('.name').insertAdjacentHTML('beforeend', `<br><span class="est-note" title="${T.Finds} recorded without coordinates">◆ ${fmtNum(rt.estimatedXY.placed)} at an estimated position (diamonds)${rt.estimatedXY.none ? ` · ${fmtNum(rt.estimatedXY.none)} without a polygon to place them in` : ''}</span>`);
    }
    if (nHidden) {
      item.querySelector('.name').insertAdjacentHTML('beforeend', `<br><span class="hidden-note">${fmtNum(nHidden)} hidden: their trench is switched off in Contents
        <button class="sa" title="Tick every trench">Show all trenches</button></span>`);
      item.querySelector('.sa').onclick = () => {
        for (const t of dbTrenchList || []) (project.trenchShow ||= {})[t] = true;
        markDirty(); rebuildAllFeatures(); renderTree(); renderQueries();
      };
    }
    wireDrag(item, q);
    item.title = q.auto ? 'Click to make this the active layer · right-click for more' : 'Click to make this the active layer · right-click for more (group, remove from project)';
    item.querySelector('input[type=checkbox]').onchange = async (e) => {
      q.visible = e.target.checked;
      markDirty();
      if (q.visible && !queryRuntime.get(q.id)) {      // first time on: fetch from the database
        renderQueries();
        await runQuery(q);
        renderQueries(); applyModelQueries(); requestRender();
        return;
      }
      const r = queryRuntime.get(q.id);
      for (const o of [r?.mesh, r?.lines, r?.fill]) if (o) o.visible = q.visible;
      updateLayerLabels(q);
      applyModelQueries(); requestRender();
    };
    item.querySelector('.swatch-pick').oninput = (e) => {
      q.color = e.target.value; markDirty();
      if (q.mode === 'highlight') applyModelQueries();
      else if (styleOf(q).mode === 'single') restyle(q);
    };
    item.querySelector('.z').onclick = () => {
      const box = runtimeFocusBox(rt);
      if (box.isEmpty() && rt?.keys) {
        for (const r of manager.models.values()) if (rt.keys.has(r.key) && r.focus && r.object3d) box.union(r.focus);
      }
      if (box.isEmpty()) { setMsg('Tick the layer first: it has not been loaded yet.'); return; }
      zoomToBox(box);
    };
    // Removing a layer needs a deliberate right-click (a small × is too easy to hit by accident)
    {
      item.oncontextmenu = (e) => {
      e.preventDefault();
      const kind = kindOfQ(q);
      if (!shapeSel.has(q.id)) { shapeSel.clear(); shapeSel.add(q.id); shapeAnchor = q.id; activeQId = q.id; paintShapeSel(); }
      popupMenu(e, q.name, [['zoom', 'Zoom to this layer'], ['table', 'Open attribute table'], ['group', `Create group from ${shapeSel.size > 1 ? shapeSel.size + ' highlighted layers' : 'this layer'}…`], ...moveToGroupItems(groupPaths(kind), q.group || '').filter(x => x[0] !== 'mvnew' && x[0] !== 'mvout'), ...(q.group ? [['ungroup', 'Take out of its group']] : []), ...(detectionCols(q).length ? [['detect', 'Make a layer of possible detections…']] : []), ...(q.auto ? [] : [['remove', 'Remove from project']])], (a) => {
        if (a === 'detect') makeDetectionsLayer(q);
        if (a === 'table') openAttrTable(q);
        if (a === 'zoom') item.querySelector('.z').click();
        if (a === 'group') groupSelectedShapes(e, '', kind);
        if (a.startsWith('mv:')) setShapeGroup(shapeQs(kind).filter(x => shapeSel.has(x.id)), a.slice(3));
        if (a === 'ungroup') setShapeGroup(shapeQs(kind).filter(x => shapeSel.has(x.id)), '');
        if (a !== 'remove') return;
        disposeRuntime(rt);
        queryRuntime.delete(q.id);
        project.queries = project.queries.filter(x => x !== q);
        if (q.local && project.localLayers) delete project.localLayers[q.id];
        renderQueries(); applyModelQueries(); markDirty(); requestRender();
      });
      };
    }
    const list = q.local ? shapeList : qlist;
    (q.auto ? layerList : list).appendChild(item);
    const lg = document.createElement('div');
    lg.className = 'legend'; lg.dataset.q = q.id;
    (q.auto ? layerList : list).appendChild(lg);
    renderLegend(q);
    wireTwisty(item, q, [lg]);
  }
  if (!layerList.children.length) layerList.innerHTML = '<div class="muted small">No database layers with geometry.</div>';
  if (qlist.children.length) { qlist.insertAdjacentHTML('afterbegin', '<h3>Queries <button class="link small sg-add" data-kind="query-list" title="Add an empty group for queries: then drag layers onto it, or right-click a layer → Move to group">＋ group</button><button class="sg-make" data-kind="query-list" hidden title="Put the highlighted queries in a group">Group highlighted…</button></h3>'); mkBtn(qlist, 'query-list'); }
  if (layerList.querySelector('.qitem')) { layerList.insertAdjacentHTML('afterbegin', '<div class="sg-dbbar"><button class="link small sg-add" data-kind="dblayer-list" title="Add an empty group for database layers: then drag layers onto it, or right-click a layer → Move to group">＋ group</button><button class="sg-make" data-kind="dblayer-list" hidden title="Put the highlighted database layers in a group">Group highlighted…</button></div>'); mkBtn(layerList, 'dblayer-list'); }
  paintShapeSel();
  arrangeShapes(shapeList); arrangeShapes(qlist); arrangeShapes(layerList);
  if (shapeList.children.length) { shapeList.insertAdjacentHTML('afterbegin', '<h3 class="ly-sub">Shapes <button class="link small sg-add" data-kind="shape-list" title="Add an empty group for layers: then drag layers onto it, or right-click a layer → Move to group">＋ group</button><button class="sg-make" data-kind="shape-list" hidden title="Put the highlighted layers in a group (or a sub-group: Group › Sub-group)">Group highlighted…</button></h3>'); mkBtn(shapeList, 'shape-list'); }
  if (project?.database === 'none') layerList.innerHTML = '<div class="muted small">This project does not use a database.</div>';
  $('panel-dblayers').hidden = false;
  if (currentPane === 'symbology') renderSymbologyPane();
}

// ---------------------------------------------------------------------------
// Symbology (Symbology tab / pane) and legends (Contents)
// ---------------------------------------------------------------------------
/** The layer's style, created on first use (older projects have none). */
function styleOf(q) {
  if (!q.style) q.style = defaultStyle(q.color);
  if (!q.style.v041) { q.style.fill = true; q.style.v041 = true; }   // polygons filled by default
  q.style.color = q.color;
  return q.style;
}
/** Redraw a layer after its style changed (no new database request). */
function restyle(q) {
  if (queryRuntime.get(q.id) && q.mode === 'points') buildFeatures(q);
  renderLegend(q);
  markDirty();
  requestRender();
}

/** QGIS-like legend under the layer in Contents: one tick box per class. */
function renderLegend(q) {
  const el = document.querySelector(`.legend[data-q="${CSS.escape(q.id)}"]`);
  if (!el) return;
  const st = styleOf(q);
  const rt0 = queryRuntime.get(q.id);
  const nF = rt0?.features?.length;
  const info = `<div class="lg-info">`
    + (q.mode === 'points' && (st.mode === 'single' || !st.classes.length) ? `<div class="cls"><span class="sw" style="background:${esc(q.color)}"></span><span class="lab">One colour for ${nF != null ? fmtNum(nF) + ' ' : ''}features</span></div>`
       : q.mode !== 'points' ? `<div class="muted">${esc(q.mode)} models${q.conditions?.length ? '' : ''}</div>` : '')
    + `<div class="muted">${esc(q.local ? `Layer in this project${q.sourceName ? ` · from ${q.sourceName}` : ''}` : q.auto ? `Database layer: ${layerDef(q.layer)?.label || q.layer}` : 'Query on the database')}${q.geomType ? ` · ${esc(q.geomType)}${q.hasZ ? ' with Z' : ''}` : ''}</div>`
    + (q.conditions?.length ? `<div class="muted">Filter: ${esc(condText(q.conditions))}</div>` : '')
    + (q.xform ? `<div class="muted">Moved: ${esc(describeXform(q.xform))}</div>` : '')
    + (rt0?.truncated ? '<div class="muted">Showing only the first rows (the layer is longer).</div>' : '')
    + `</div>`;
  if (st.mode === 'single' || !st.classes.length || q.mode !== 'points') { el.innerHTML = info; return; }
  const field = st.field ? `<div class="muted">${esc(st.field)}</div>` : '';
  el.innerHTML = info + field + st.classes.slice(0, 60).map((c, i) => `
    <label class="cls"><input type="checkbox" data-i="${i}" ${c.visible ? 'checked' : ''}>
      ${c.image ? `<img class="sw-img" src="${c.image}" alt="">` : `<span class="sw" style="background:${esc(c.color)}"></span>`}<span class="lab" title="${esc(c.label)}">${esc(c.label)}</span>
      <span class="cnt">${c.count ?? ''}</span><button class="cls-zoom" data-z="${i}" title="Zoom to the features of this class">${ZOOM}</button></label>`).join('') +
    (st.classes.length > 60 ? `<div class="muted">…${st.classes.length - 60} more classes</div>` : '');
  el.querySelectorAll('.cls-zoom').forEach(b => { b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); zoomToClass(q, +b.dataset.z); }; });
  el.querySelectorAll('input[data-i]').forEach(cb => {
    cb.onchange = () => { st.classes[+cb.dataset.i].visible = cb.checked; restyle(q); if (currentPane === 'symbology') renderSymbologyPane(); };
  });
}

/** Does a record fall in class i of the style? (as colorOf, ignoring whether it is shown) */
function inClass(st, props, i) {
  const c = st.classes[i];
  if (st.mode === 'categories') { const v = props?.[st.field]; return (v === null || v === undefined || v === '' ? '' : String(v)) === c.value; }
  const v = Number(props?.[st.field]);
  return Number.isFinite(v) && v >= c.min && (v < c.max || i === st.classes.length - 1);
}
/** Zoom to the features of one legend class (e.g. trench = "V": that trench's polygons).
 *  Drawn outlines / points give the box with their real heights; for a class that is
 *  switched off, the polygon rings (heights from their fitted plane) are used. */
function zoomToClass(q, i) {
  const rt = queryRuntime.get(q.id), st = styleOf(q);
  if (!rt?.features) { setMsg(`${q.name} is not loaded yet`); return; }
  const want = new Set(rt.features.filter(f => inClass(st, f.properties, i)));
  const box = new THREE.Box3(), v = new THREE.Vector3();
  (rt.pointFeatures || []).forEach((f, k) => { if (want.has(f) && rt.local[k]) box.expandByPoint(rt.local[k]); });
  if (rt.segLocal) rt.segFeatures.forEach((f, k) => { if (want.has(f)) { const s = rt.segLocal; box.expandByPoint(v.set(s[k*6], s[k*6+1], s[k*6+2])); box.expandByPoint(v.set(s[k*6+3], s[k*6+4], s[k*6+5])); } });
  if (box.isEmpty()) rt.features.forEach((f, fi) => {
    if (!want.has(f)) return;
    for (const p of rt.polys?.[fi] || []) for (const [x, y, z] of p.rings[0]) box.expandByPoint(v.set(x, y, p.zAt ? p.zAt(x, y) : z));
  });
  if (box.isEmpty()) { setMsg(`No features of "${st.classes[i].label}" with a position to zoom to`); return; }
  if (box.getSize(v).length() < 1) box.expandByScalar(0.5);
  setSelection(box); zoomToBox(box);
  setMsg(`${q.name}: ${want.size} feature(s) of "${st.classes[i].label}"${st.classes[i].visible ? '' : ' (class switched off)'}`);
}

let symLayerId = null;
for (const name of Object.keys(RAMPS)) {
  $('sym-ramp').insertAdjacentHTML('beforeend', `<option>${esc(name)}</option>`);
  $('bk-ramp').insertAdjacentHTML('beforeend', `<option>${esc(name)}</option>`);
}
function symLayers() { return (project?.queries || []).filter(q => q.mode === 'points'); }
function renderSymbologyPane() {
  queueMicrotask(renderLabelControls);
  const layers = symLayers(), solids = project?.solidLayers || [];
  const dems = (project?.rasters || []).filter(r => rasterRT.get(r.id)?.data?.kind === 'dem');
  const opts = layers.map(q => `<option value="${esc(q.id)}">${esc(q.name)}</option>`).join('')
    + (dems.length ? `<optgroup label="Rasters (DEMs)">${dems.map(r => `<option value="raster:${esc(r.id)}">${esc(r.name)}</option>`).join('')}</optgroup>` : '')
    + (solids.length ? `<optgroup label="Volume solids">${solids.map(l => `<option value="solid:${esc(l.id)}">${esc(l.name)}</option>`).join('')}</optgroup>` : '');
  $('sym-layer').innerHTML = opts || '<option value="">(open a project with database layers)</option>';
  $('sym-layer-quick').innerHTML = opts;
  const solid = solids.find(l => `solid:${l.id}` === symLayerId);
  const dem = dems.find(r => `raster:${r.id}` === symLayerId);
  if (!solid && !dem && !layers.find(q => q.id === symLayerId)) symLayerId = layers[0]?.id || (dems[0] ? `raster:${dems[0].id}` : solids[0] ? `solid:${solids[0].id}` : null);
  $('sym-layer').value = $('sym-layer-quick').value = symLayerId || '';
  const sl = solids.find(l => `solid:${l.id}` === symLayerId);
  const rs = dems.find(r => `raster:${r.id}` === symLayerId);
  $('sym-points').hidden = !!sl || !!rs; $('sym-solid').hidden = !sl; $('sym-raster').hidden = !rs;
  if (rs) { renderRasterSym(rs); return; }
  if (sl) {                                                  // a volume solids layer: the same choices, per context
    const { legend } = solidColors(sl);
    $('sym-solid').innerHTML = `<div class="solid-sym">${solidSymInner(sl)}</div><div class="solid-legend">${legend.map(c => `<div><span class="vol-sw" style="background:${c.color}"></span>${esc(c.label)}</div>`).join('')}</div>
      <div class="muted small">Every column of the ${T.context} can be used: pick "${T.Context} column: …" (type, phase, status ...). Numbers are graded, anything else gets a colour per value.</div>`;
    bindSolidSym($('sym-solid').querySelector('.solid-sym'), sl, () => { renderSymbologyPane(); renderSolids(); });
    return;
  }
  const q = layers.find(x => x.id === symLayerId);
  if (!q) { $('sym-classes').innerHTML = ''; return; }
  const st = styleOf(q);
  const fields = fieldsOf(q);
  $('sym-mode').value = st.mode;
  $('sym-color').value = q.color;
  $('sym-field').innerHTML = fields.map(f => `<option ${f === st.field ? 'selected' : ''}>${esc(f)}</option>`).join('');
  $('sym-single').hidden = st.mode !== 'single';
  $('sym-field-wrap').hidden = st.mode === 'single';
  $('sym-grad').hidden = st.mode !== 'graduated';
  if (!$('sym-method').options.length) $('sym-method').innerHTML = Object.entries(BREAK_METHODS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  $('sym-n').value = st.nClasses || 5; $('sym-method').value = st.method || 'quantile'; $('sym-ramp').value = st.ramp || 'Yellow-red';
  const meth = st.method || 'quantile';
  $('sym-n').closest('label').hidden = ['stddev', 'defined', 'manual'].includes(meth);
  $('sym-interval-wrap').hidden = meth !== 'defined'; $('sym-breaks-wrap').hidden = st.mode !== 'graduated';
  $('sym-interval').value = st.interval || '';
  // the box always shows the cuts in use (inner ones only: the lowest and highest value are added), so they can be nudged or replaced
  $('sym-breaks').value = (meth === 'manual' && st.breaks?.length ? st.breaks : (st.classes || []).slice(1).map(c => Math.round(c.min * 1000) / 1000)).join(', ');
  renderBreakHistogram(q, st);
  $('sym-opacity').value = st.opacity ?? 1;
  $('sym-size').value = q.screenSize ? q.screenSize : (q.size || 0.04) * 100;
  $('sym-size-lab').textContent = q.screenSize ? 'Point size (pixels)' : 'Point size (cm)';
  $('sym-screen').checked = !!q.screenSize;
  const rt = queryRuntime.get(q.id);
  const hasPolys = rt?.polys?.some(Boolean);
  $('sym-fill-wrap').hidden = !hasPolys;
  $('sym-size-wrap').hidden = !!rt && !rt.local?.length;
  $('sym-screen-wrap').hidden = $('sym-size-wrap').hidden;
  $('sym-fill').checked = !!st.fill;
  const lf = project.labels?.layers?.[q.id] || '';
  $('sym-label').innerHTML = '<option value="">(no labels)</option>' + fields.map(f => `<option ${f === lf ? 'selected' : ''}>${esc(f)}</option>`).join('');
  $('sym-classes').innerHTML = st.mode === 'single' ? '' : st.classes.length ? st.classes.map((c, i) => `
    <div class="cls"><input type="checkbox" data-i="${i}" ${c.visible ? 'checked' : ''} title="Show / hide">
      <input type="color" data-c="${i}" value="${esc(c.color)}"><span title="${esc(c.label)}">${esc(c.label)}</span>
      ${picBtn(c.image, `data-p="${i}"`)}
      <span class="cnt">${c.count ?? ''}</span></div>`).join('')
    : `<div class="muted small">${rt ? 'No values in this column.' : 'Tick the layer in Contents to load it.'}</div>`;
  $('sym-classes').querySelectorAll('[data-i]').forEach(cb => {
    cb.onchange = () => { st.classes[+cb.dataset.i].visible = cb.checked; restyle(q); };
  });
  $('sym-classes').querySelectorAll('[data-c]').forEach(inp => {
    inp.oninput = () => { st.classes[+inp.dataset.c].color = inp.value; restyle(q); };
  });
  // picture symbols: per class, or for the whole layer (single symbol)
  $('sym-pic-single').innerHTML = picBtn(st.image, 'data-p="layer"') + ' <span class="muted small">Picture instead of a sphere</span>';
  for (const b of document.querySelectorAll('#sym-classes [data-p], #sym-pic-single [data-p]')) {
    const target = b.dataset.p === 'layer' ? st : st.classes[+b.dataset.p];
    b.onclick = () => choosePicture(target, q);
    b.oncontextmenu = (e) => { e.preventDefault(); if (target.image) { delete target.image; restyle(q); renderSymbologyPane(); } };
  }
}
/** The picture button of a class: its thumbnail, or "Picture…". Right-click removes it. */
function picBtn(image, attr) {
  return image
    ? `<button class="pic-btn has" ${attr} title="Change the picture (right-click: back to a sphere)"><img src="${image}" alt=""></button>`
    : `<button class="pic-btn" ${attr} title="Use a picture (PNG with transparency works best) instead of a sphere">Picture…</button>`;
}
function choosePicture(target, q) {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';
  inp.onchange = async () => {
    const f = inp.files?.[0]; if (!f) return;
    try { target.image = await pictureFromFile(f); restyle(q); renderSymbologyPane(); }
    catch (e) { alertError(new Error(`Could not read ${f.name} as an image: ${e.message}`)); }
  };
  inp.click();
}
/** Symbology of a DEM: pick the colour palette of its heights (and turn it round). Each palette is shown as its own colour strip. */
function renderRasterSym(r) {
  const d = rasterRT.get(r.id)?.data, cur = DEM_PALETTES_OK(r.palette), rev = !!r.palReverse;
  $('sym-raster').innerHTML = `<div class="muted small">Colours of the heights of <b>${esc(r.name)}</b>${d ? ` (${d.min.toFixed(1)} m low → ${d.max.toFixed(1)} m high)` : ''}. Click a palette.</div>
    <label class="small inline"><input type="checkbox" id="rs-rev" ${rev ? 'checked' : ''}> Turn the palette round (high ↔ low)</label>
    <div class="pal-list">${DEM_PALETTE_NAMES.map(n => `<button type="button" class="pal${n === cur ? ' on' : ''}" data-p="${esc(n)}" title="${esc(n)}"><span class="pal-name">${esc(n)}</span><span class="pal-bar" style="background:${demGradientCss(n, rev)}"></span></button>`).join('')}</div>
    <div class="muted small">Viridis, Magma, Inferno, Plasma and Cividis keep their steps even to the eye, and Viridis and Cividis stay readable with colour-blindness. Terrain is the original relief look. The legend in the Layout uses the palette you pick.</div>`;
  const apply = () => { buildRaster(r); for (const x of rasterList()) if (x.onDem === r.id) buildRaster(x); markDirty(); requestRender(); renderRasterSym(r); };
  $('sym-raster').querySelectorAll('.pal').forEach(b => { b.onclick = () => { r.palette = b.dataset.p; apply(); }; });
  $('rs-rev').onchange = (e) => { r.palReverse = e.target.checked; apply(); };
}
const DEM_PALETTES_OK = (n) => DEM_PALETTE_NAMES.includes(n) ? n : 'Terrain';
const symQ = () => symLayers().find(x => x.id === symLayerId);
$('sym-label').onchange = (e) => {
  const q = symQ(); if (!q) return;
  const L = ((project.labels ||= {}).layers ||= {});
  if (e.target.value) L[q.id] = e.target.value; else delete L[q.id];
  if (e.target.value) {
    if (project.labels.on === false) { project.labels.on = true; for (const x of project.queries) if (x.id !== q.id) (project.labels.off ||= {})[x.id] = true; }
    if (project.labels.off) delete project.labels.off[q.id];
    renderLabelControls();
  }
  markDirty(); updateLayerLabels(q);
};
const reclassify = () => {
  const q = symQ(); if (!q) return;
  const st = styleOf(q), rt = queryRuntime.get(q.id);
  st.classes = [];
  if (rt) classify(st, rt.features.map(f => f.properties));
  restyle(q); renderSymbologyPane();
};
$('sym-layer').onchange = $('sym-layer-quick').onchange = (e) => { symLayerId = e.target.value; renderSymbologyPane(); renderLabelControls(); };
$('sym-mode').onchange = (e) => {
  const q = symQ(); if (!q) return;
  const st = styleOf(q);
  st.mode = e.target.value;
  const fields = fieldsOf(q);
  if (st.mode !== 'single' && !fields.includes(st.field)) {
    st.field = st.mode === 'categories' ? (fields.find(f => /category|type|class|material|phase/i.test(f)) || fields[0])
                                        : (fields.find(f => /weight|length|count|quantity|z|height/i.test(f)) || fields[0]);
  }
  reclassify();
};
$('sym-field').onchange = (e) => { const q = symQ(); if (!q) return; styleOf(q).field = e.target.value; reclassify(); };
$('sym-n').onchange = (e) => { const q = symQ(); if (!q) return; styleOf(q).nClasses = Math.max(2, Math.min(9, +e.target.value || 5)); reclassify(); };
$('sym-method').onchange = (e) => {
  const q = symQ(); if (!q) return; const st = styleOf(q); st.method = e.target.value;
  // typing breaks starts from the ones in use now, so they can be nudged instead of typed from nothing
  if (st.method === 'manual' && !st.breaks?.length && st.classes?.length) st.breaks = [...st.classes.map(c => c.min), st.classes[st.classes.length - 1].max].map(v => Math.round(v * 1000) / 1000);
  if (st.method === 'defined' && !st.interval && st.classes?.length) st.interval = Math.round((st.classes[st.classes.length - 1].max - st.classes[0].min) / (st.nClasses || 5) * 100) / 100 || 1;
  reclassify();
};
$('sym-interval').onchange = (e) => { const q = symQ(); if (!q) return; styleOf(q).interval = +e.target.value > 0 ? +e.target.value : null; reclassify(); };
$('sym-breaks').onchange = (e) => {
  const q = symQ(); if (!q) return;
  const v = e.target.value.split(/[\s,;]+/).filter(Boolean).map(Number);
  if (!v.length || v.some(x => !Number.isFinite(x))) { toast('Breaks must be numbers separated by commas'); return; }
  const st = styleOf(q); st.breaks = [...new Set(v)].sort((x, y) => x - y); st.method = 'manual'; reclassify();
};
/** Class breaks the person saved: kept in the project (savedBreaks) and in this browser, so the next project can use them too. */
const SB_KEY = 'web3dgis.savedBreaks';
function savedBreakList() {
  let ls = []; try { ls = JSON.parse(localStorage.getItem(SB_KEY) || '[]'); } catch { ls = []; }
  const out = [...(project.savedBreaks || [])];
  for (const b of ls) if (!out.some(x => x.name === b.name)) out.push(b);
  return out;
}
function storeSavedBreaks(list) {
  project.savedBreaks = list;
  try { localStorage.setItem(SB_KEY, JSON.stringify(list)); } catch { /* private mode: the project copy still holds them */ }
}
function fillPresetSelect() {
  const sel = $('sym-preset'); if (!sel) return;
  sel.querySelector('optgroup')?.remove();
  const list = savedBreakList(); if (!list.length) return;
  const g = document.createElement('optgroup'); g.label = 'My saved breaks';
  list.forEach((b, i) => { const o = document.createElement('option'); o.value = `u:${i}`; o.textContent = `${b.name} (${b.breaks.length + 1} classes)`; g.appendChild(o); });
  sel.appendChild(g);
}
$('sym-preset').addEventListener('mousedown', fillPresetSelect);
$('sym-preset').addEventListener('focus', fillPresetSelect);
$('sym-savebreaks').onclick = () => {
  const q = symQ(); if (!q) return; const st = styleOf(q);
  const edges = st.mode === 'graduated' && st.classes?.length > 1 ? st.classes.slice(1).map(c => c.min) : null;
  if (!edges || edges.some(x => !Number.isFinite(x))) { toast('Colour this layer by a number column first (Graduated), then save its breaks'); return; }
  const n = (window.prompt(`Name for these ${edges.length + 1} classes (breaks: ${edges.map(fmtNum).join(', ')})`, `${st.field || q.name} breaks`) || '').trim();
  if (!n) return;
  const list = savedBreakList(), item = { name: n, breaks: edges, ramp: st.ramp || 'Yellow-red' }, at = list.findIndex(x => x.name === n);
  if (at >= 0) { if (!window.confirm(`"${n}" already exists. Replace it?`)) return; list[at] = item; } else list.push(item);
  storeSavedBreaks(list); fillPresetSelect(); markDirty();
  logChange('breaks saved', `${n}: ${edges.map(fmtNum).join(', ')}`);
  toast(`Saved "${n}": pick it from Saved breaks on any layer`);
};
$('sym-delbreaks').onclick = () => {
  const list = savedBreakList(); if (!list.length) { toast('No saved breaks yet'); return; }
  const n = (window.prompt(`Which saved breaks to remove?\n${list.map((b, i) => `${i + 1}. ${b.name}`).join('\n')}\n\nType its number`) || '').trim();
  const i = +n - 1; if (!(i >= 0 && i < list.length)) return;
  const gone = list.splice(i, 1)[0]; storeSavedBreaks(list); fillPresetSelect(); markDirty(); toast(`Removed "${gone.name}"`);
};
$('sym-preset').onchange = (e) => {
  if (String(e.target.value).startsWith('u:')) {
    const q = symQ(), b = savedBreakList()[+e.target.value.slice(2)]; if (!q || !b) return;
    const st = styleOf(q); st.breaks = [...b.breaks]; st.method = 'manual'; st.nClasses = b.breaks.length + 1; if (b.ramp) st.ramp = b.ramp; reclassify();
    toast(`${b.name}: ${b.breaks.length + 1} classes`); e.target.value = ''; return;
  }
  const q = symQ(); const P = BREAK_PRESETS[e.target.value]; if (!q || !P) return;
  const st = styleOf(q); st.breaks = [...P.edges.slice(0, -1), 1e6]; st.method = 'manual'; st.nClasses = P.labels.length; st.ramp = 'Yellow-red'; reclassify();
  toast(`${P.name}: ${P.labels.join(', ')}`); e.target.value = '';
};
$('sym-reset').onclick = () => {
  const q = symQ(); if (!q) return; const st = styleOf(q);
  st.method = 'quantile'; st.nClasses = 5; st.breaks = null; st.interval = null; reclassify();
  toast('Class breaks reset: 5 classes by quantile');
};
/** Histogram of the layer's values with the class breaks drawn on it (shows where the classes cut). */
function renderBreakHistogram(q, st) {
  const el = $('sym-hist'); if (!el) return;
  const rt = queryRuntime.get(q.id);
  const vals = st.mode === 'graduated' && st.field && rt?.features ? rt.features.map(f => Number(f.properties?.[st.field])).filter(Number.isFinite).sort((a, b) => a - b) : [];
  if (vals.length < 2 || !st.classes?.length) { el.innerHTML = ''; return; }
  const lo = vals[0], hi = vals[vals.length - 1], W = 300, H = 70, nb = 30, bins = new Array(nb).fill(0);
  for (const v of vals) bins[Math.min(nb - 1, Math.floor((v - lo) / ((hi - lo) || 1) * nb))]++;
  const mx = Math.max(...bins), bw = W / nb, X = (v) => ((v - lo) / ((hi - lo) || 1)) * W;
  const colorAt = (v) => st.classes.find((c, i) => v >= c.min && (v < c.max || i === st.classes.length - 1))?.color || '#ccc';
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H + 14}" width="100%" role="img" aria-label="Histogram of the values with class breaks">
    ${bins.map((c, i) => `<rect x="${i * bw + 0.5}" y="${H - (c / mx) * H}" width="${bw - 1}" height="${(c / mx) * H}" fill="${colorAt(lo + (i + 0.5) / nb * (hi - lo))}"/>`).join('')}
    ${st.classes.slice(1).map(c => `<line x1="${X(c.min)}" x2="${X(c.min)}" y1="0" y2="${H}" stroke="#222" stroke-width="1" stroke-dasharray="3 2"/>`).join('')}
    <text x="0" y="${H + 11}" font-size="9" fill="currentColor">${esc(fmtNum(lo))}</text><text x="${W}" y="${H + 11}" font-size="9" text-anchor="end" fill="currentColor">${esc(fmtNum(hi))}</text></svg>
    <div class="muted small">Bars = how many features have each value. Dashed lines = where the classes are cut.</div>`;
}
$('sym-ramp').onchange = (e) => { const q = symQ(); if (!q) return; styleOf(q).ramp = e.target.value; reclassify(); };
$('sym-color').oninput = (e) => { const q = symQ(); if (!q) return; q.color = e.target.value; restyle(q); renderQueries(); };
$('sym-opacity').oninput = (e) => { const q = symQ(); if (!q) return; styleOf(q).opacity = +e.target.value; restyle(q); };
$('sym-size').onchange = (e) => { const q = symQ(); if (!q) return; if (q.screenSize) q.screenSize = +e.target.value; else q.size = +e.target.value / 100; restyle(q); };
$('sym-screen').onchange = (e) => { const q = symQ(); if (!q) return; if (e.target.checked) q.screenSize = 5; else delete q.screenSize; $('sym-size').value = q.screenSize ? q.screenSize : (q.size || 0.04) * 100; $('sym-size-lab').textContent = q.screenSize ? 'Point size (pixels)' : 'Point size (cm)'; restyle(q); };
$('sym-fill').onchange = (e) => { const q = symQ(); if (!q) return; styleOf(q).fill = e.target.checked; restyle(q); };

