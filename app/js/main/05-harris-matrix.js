// ---------------------------------------------------------------------------
// Harris matrix view of a trench (see harris.js for the method). Spaces are the user's
// groups (rooms, areas, topsoil/subsoil), saved in project.spaces[trench].
// ---------------------------------------------------------------------------
const matrixCache = new Map();            // trench -> { data } | { error } | { loading }
const matrixSel = new Set();              // selected context uuids (shift+click)
const collapsedSpaces = new Set();
let matrixCtx = null;                     // { t, spaces } of the matrix being drawn (for moves)

/** Move contexts to a space (id), out of every space (null), or to a new space ('__new'). */
function moveToSpace(target, uuids) {
  if (!matrixCtx || !uuids.length) return;
  const { t } = matrixCtx;
  let spaces = project.spaces[t];
  if (target === '__new') {
    const n = window.prompt('Name of the new space (e.g. Room C02, Topsoil and subsoil)');
    if (!n || !n.trim()) return;
    spaces.push({ id: `sp${Date.now().toString(36)}`, name: n.trim(), contexts: [] });
    target = spaces[spaces.length - 1].id;
  }
  for (const sp of spaces) sp.contexts = sp.contexts.filter(u => !uuids.includes(u));
  const dest = spaces.find(sp => sp.id === target);
  if (dest) dest.contexts.push(...uuids);
  matrixSel.clear(); markDirty(); renderTree();
}

function spaceOptions(spaces) {
  return spaces.map(sp => `<option value="${esc(sp.id)}">${esc(sp.name)}</option>`).join('')
    + '<option value="__none">Not in a space</option><option value="__new">New space…</option>';
}

/** Right-click menu on a context: move it (or the selection it belongs to). */
function matrixMenu(e, uuids) {
  document.querySelector('.mx-menu')?.remove();
  const m = document.createElement('div');
  m.className = 'mx-menu';
  m.style.left = `${e.clientX}px`; m.style.top = `${e.clientY}px`;
  const spaces = matrixCtx.spaces;
  m.innerHTML = `<div class="muted small">Move ${uuids.length > 1 ? `${uuids.length} ${T.contexts}` : 'context'} to</div>`
    + spaces.map(sp => `<button data-to="${esc(sp.id)}">${esc(sp.name)}</button>`).join('')
    + '<button data-to="__none">Not in a space</button><button data-to="__new">+ New space…</button>';
  m.onclick = (ev) => { const b = ev.target.closest('button'); if (!b) return; m.remove(); moveToSpace(b.dataset.to === '__none' ? null : b.dataset.to, uuids); };
  document.body.appendChild(m);
  const close = (ev) => { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('pointerdown', close, true); } };
  setTimeout(() => document.addEventListener('pointerdown', close, true));
}

/**
 * Zoom to a space of the Harris matrix (room, area, topsoil…): the box around its contexts.
 *  1. Its models: those already loaded are used at once; models that are switched off are
 *     switched on first and the zoom waits for them (up to 60 s).
 *  2. Contexts without a model add the outline of their polygon from the database layers
 *     shown on the map (features whose trench and context match), so a room whose deposits
 *     have no 3D model yet can still be found.
 */
async function zoomToSpace(t, idents, recs, name) {
  const T = String(t).toUpperCase(), want = new Set(idents.map(String));
  const off = recs.filter(r => !r.object3d?.visible);
  if (off.length) {
    setModelsVisible(off, true); renderTree();
    setMsg(`Loading ${off.length} model${off.length === 1 ? '' : 's'} of ${name}…`);
    const t0 = performance.now();
    while (performance.now() - t0 < 60000 && recs.some(r => r.state !== 'error' && !r.object3d)) await new Promise(res => setTimeout(res, 250));
  }
  const box = manager.boxOf(recs.filter(r => r.object3d?.visible).map(r => r.path));
  // polygons of the contexts that have no model
  const withModel = new Set(recs.map(r => String(r.key || '').split('/').pop()));
  const zRef = box.isEmpty() ? controls.target.z : box.min.z;
  if (manager.origin) for (const rt of queryRuntime.values()) for (const f of rt.features || []) {
    const p = f.properties || {};
    if (String(p.trench ?? '').toUpperCase() !== T || p.asu != null || !want.has(String(p.context)) || withModel.has(String(p.context))) continue;
    const g = f.geometry;
    const rings = g?.type === 'Polygon' ? g.coordinates : g?.type === 'MultiPolygon' ? g.coordinates.flat() : [];
    for (const ring of rings) for (const c of ring) {
      const v = toLocal([c[0], c[1], c.length > 2 && Number.isFinite(c[2]) ? c[2] : zRef + manager.origin[2]]);
      box.expandByPoint(v);
    }
  }
  if (box.isEmpty()) { setMsg(`${name}: no model and no polygon on the map to zoom to.`); return; }
  zoomToBox(box);
  setMsg(`Zoomed to ${name}`);
}

function renderMatrix(t, groups) {
  const box = document.createElement('div');
  box.className = 'matrix';
  const cached = matrixCache.get(t);
  if (!cached) {
    matrixCache.set(t, { loading: true });
    api.matrix(t).then(data => matrixCache.set(t, { data }))
      .catch(e => matrixCache.set(t, { error: e.message })).finally(() => renderTree());
  }
  if (!cached || cached.loading) { box.innerHTML = '<div class="muted small">Loading the matrix…</div>'; return box; }
  if (cached.error) { box.innerHTML = `<div class="error small">${esc(cached.error)}</div>`; return box; }
  const { contexts, relations } = cached.data;
  const byId = new Map(contexts.map(c => [c.uuid, c]));
  const byNum = new Map(contexts.map(c => [String(c.identifier), c]));
  // models of this trench, by context
  const allRecs = groups.flatMap(g => g.paths.map(p => manager.models.get(p)));
  const eosRecs = allRecs.filter(isEoS);
  const recs = allRecs.filter(r => !isEoS(r));
  const modelsOf = new Map();
  for (const r of recs) {
    const c = byNum.get(String(r.key || '').split('/').pop());
    if (c && String(r.key).toUpperCase().startsWith(`${t}/`)) { if (!modelsOf.has(c.uuid)) modelsOf.set(c.uuid, []); modelsOf.get(c.uuid).push(r); }
  }
  // direction check with the model names (closing context {1} above opening {3})
  const pairs = [];
  for (const r of recs) {
    const close = nameParam('{1}', r.name, project.naming, keyContext(r.group, folder?.name, r.dir));
    const open = String(r.key || '').split('/').pop();
    if (close && byNum.get(close) && byNum.get(open)) pairs.push([byNum.get(close).uuid, byNum.get(open).uuid]);
  }
  const auto = checkDirection(relations, pairs);
  const flip = project.matrixFlip?.[t] ?? auto.flip;
  let { order: allOrder, same: allSame } = edgesFrom(relations, flip);
  // Relationships set by hand (drag a context onto another): they replace whatever the
  // database says about that pair. Kept in the project (project.matrixEdits), never written
  // to the database. rel: 'above' (a above b), 'same' (same level), 'none' (no link).
  const edits = ((project.matrixEdits ||= {})[t] ||= []).filter(e => byId.has(e.a) && byId.has(e.b));
  for (const e of edits) {
    const pair = ([x, y]) => (x === e.a && y === e.b) || (x === e.b && y === e.a);
    allOrder = allOrder.filter(x => !pair(x)); allSame = allSame.filter(x => !pair(x));
    if (e.rel === 'above') allOrder.push([e.a, e.b]);
    else if (e.rel === 'same') allSame.push([e.a, e.b]);
  }
  matrixRel = { t, byId, edits };
  // Phases of the contexts (from the database), shown as colour and / or dotted lines where the phase changes
  const PH = (project.matrixPhase ||= { mode: 'colour', colors: {} });
  const phOf = (u) => String(byId.get(u)?.phase ?? '').trim();
  const phases = [...new Set(contexts.map(c => String(c.phase ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const phColour = (p) => (PH.colors[p] ||= knownPhaseColour(p) || MX_PHASE_COLOURS[phases.indexOf(p) % MX_PHASE_COLOURS.length]);
  const phInfo = phases.length && PH.mode !== 'off' ? { mode: PH.mode, of: phOf, colour: phColour } : null;
  const showAll = project.matrixAll?.[t] !== false;
  // structures (walls): 'own' group (default), 'inline' in the matrix in their colour, or 'hidden'
  const structMode = project.matrixStructures?.[t] || 'own';
  const structs = new Set(contexts.filter(isStructure).map(c => c.uuid));
  const keepEdge = ([a, b]) => structMode === 'inline' || (!structs.has(a) && !structs.has(b));
  const order = allOrder.filter(keepEdge), same = allSame.filter(keepEdge);
  const visibleCtx = contexts.filter(c => (showAll || modelsOf.has(c.uuid)) && (structMode === 'inline' || !structs.has(c.uuid))).map(c => c.uuid);
  const structCtx = structMode === 'own' ? contexts.filter(c => structs.has(c.uuid) && (showAll || modelsOf.has(c.uuid))).map(c => c.uuid) : [];
  const spaces = (project.spaces ||= {})[t] ||= [];
  matrixCtx = { t, spaces };
  const assigned = new Set(spaces.flatMap(s => s.contexts));
  const dirNote = !relations.length ? 'No relationships recorded for this trench yet.'
    : `${relations.length} relationships · direction ${project.matrixFlip?.[t] !== undefined ? 'set by hand' : auto.agree + auto.disagree ? `checked against ${auto.agree + auto.disagree} model name${auto.agree + auto.disagree > 1 ? 's' : ''}${auto.flip ? ' (flipped)' : ''}` : 'as stored (no model name to check it)'}`;
  box.innerHTML = `
    <div class="mx-tools">
      <button class="small-btn mx-add" title="New space (room, area...)">+ Space</button>
      <button class="small-btn mx-suggest" title="Find rooms, areas and topsoil/subsoil in the ${T.context} titles and descriptions">Suggest spaces</button>
      <button class="small-btn mx-flip" title="Turn the matrix upside down if above/below is the wrong way round">↕ Flip</button>
      <label class="small"><input type="checkbox" class="mx-all" ${showAll ? 'checked' : ''}> ${T.contexts} without a model</label>
      ${phases.length ? `<label class="small" title="Phase of each ${T.context}, from the database">Phase
        <select class="mx-phase"><option value="off" ${PH.mode === 'off' ? 'selected' : ''}>not shown</option>
        <option value="colour" ${PH.mode === 'colour' ? 'selected' : ''}>colour</option>
        <option value="lines" ${PH.mode === 'lines' ? 'selected' : ''}>dotted lines where it changes</option>
        <option value="both" ${PH.mode === 'both' ? 'selected' : ''}>colour + dotted lines</option></select></label>` : ''}
      ${structs.size ? `<label class="small" title="Walls and other structures are related to many deposits and stretch the matrix">Structures (${structs.size})
        <select class="mx-struct"><option value="own" ${structMode === 'own' ? 'selected' : ''}>own group</option>
        <option value="inline" ${structMode === 'inline' ? 'selected' : ''}>in the matrix</option>
        <option value="hidden" ${structMode === 'hidden' ? 'selected' : ''}>hidden</option></select></label>` : ''}
    </div>
    ${phases.length && PH.mode !== 'off' ? `<div class="mx-phases small">${phases.map(p => `<label title="Colour of ${esc(p)}"><input type="color" data-ph="${esc(p)}" value="${phColour(p)}"> ${esc(p)} <span class="muted">${contexts.filter(c => String(c.phase ?? '').trim() === p).length}</span></label>`).join('')}
      ${contexts.some(c => !String(c.phase ?? '').trim()) ? `<span class="muted">no phase: ${contexts.filter(c => !String(c.phase ?? '').trim()).length}</span>` : ''}
      ${PH.mode !== 'colour' ? '<div class="muted">Dotted line: the phase of the row below differs from the row above (a row is given its commonest phase).</div>' : ''}</div>` : (!phases.length ? `<div class="muted small mx-note">No phases in the ${T.context} data for this trench.</div>` : '')}
    ${matrixSel.size ? `<div class="mx-selbar"><b>${matrixSel.size} selected</b>
      <select class="mx-to"><option value="">Move to…</option>${spaceOptions(spaces)}</select>
      <button class="small-btn mx-clear">Clear</button></div>` : ''}
    <div class="muted small mx-note">${esc(dirNote)}.${structs.size && structMode === 'own' ? ' Structures are drawn in their own group and left out of the deposits’ levels.' : ''} To move ${T.contexts} to a space, drag them onto it, right-click them,
      or Shift+click several and use “Move to”. <b>Drag ${T.aContext} onto another ${T.context}</b> to set which is above.
      Click ${T.aContext} to show or hide its model.</div>
    ${edits.length ? `<div class="mx-edits small"><b>${edits.length} relationship${edits.length > 1 ? 's' : ''} set by hand</b> (in this project only, the database is unchanged):
      ${edits.map((e, i) => `<span class="mx-edit">${esc(byId.get(e.a).identifier)} ${e.rel === 'above' ? 'above' : e.rel === 'same' ? '= same level as' : '— no link —'} ${esc(byId.get(e.b).identifier)}
        <button class="mx-undo" data-i="${i}" title="Back to the database's relationship">×</button></span>`).join(' ')}</div>` : ''}`;
  { const seen = new Set(); for (const sp of spaces) { if (!sp.id || seen.has(sp.id)) sp.id = `sp${Date.now().toString(36)}${seen.size}x`; seen.add(sp.id); } }   // missing or duplicate ids made two areas share one fold state
  const sections = [...spaces.map(s => ({ s, members: s.contexts.filter(u => byId.has(u) && visibleCtx.includes(u)) })),
                    { s: null, members: visibleCtx.filter(u => !assigned.has(u)) }];
  if (structCtx.length) sections.push({ s: null, struct: true, members: structCtx });
  if (eosRecs.length) sections.push({ s: null, eos: true, members: [] });
  for (const { s, members, struct, eos } of sections) {
    if (eos) { box.appendChild(eosSection(t, eosRecs)); continue; }
    if (!s && !struct && !members.length && spaces.length) continue;
    const key = `${t}:${struct ? '_struct' : s?.id || '_'}`;
    const collapsed = collapsedSpaces.has(key);
    const sec = document.createElement('div');
    sec.className = struct ? 'mx-space mx-structs' : 'mx-space';
    sec.dataset.space = struct ? '__struct' : (s?.id || '__none');
    const ms = members.flatMap(u => modelsOf.get(u) || []);
    const nOn = ms.filter(r => r.object3d?.visible).length;
    sec.innerHTML = `<div class="mx-head">
        <span class="mx-tw">${collapsed ? '▸' : '▾'}</span>
        <input type="checkbox" title="Show / hide the models of this space" ${ms.length ? '' : 'disabled'}>
        <span class="mx-name">${struct ? 'Structures (walls)' : s ? esc(s.name) : (spaces.length ? 'Not in a space yet' : `All ${T.contexts}`)}</span>
        <span class="muted small">${members.length} · ${ms.length} model${ms.length === 1 ? '' : 's'}</span>
        ${matrixSel.size && !struct ? `<button class="small-btn mx-move" title="Move the selected ${T.contexts} here">Move ${matrixSel.size} here</button>` : ''}
        ${members.length ? `<button class="mx-zoom" title="Zoom to this ${struct ? 'group' : 'space'}: its models (switched on if needed), else its ${T.context} polygons">${ZOOM}</button>` : ''}
        ${s ? `<button class="mx-ren" title="Rename">✎</button><button class="mx-del" title="Delete space (its ${T.contexts} go back to Not in a space)">×</button>` : ''}
      </div>`;
    const cb = sec.querySelector('input');
    cb.checked = ms.length && nOn === ms.length; cb.indeterminate = nOn > 0 && nOn < ms.length;
    cb.onchange = () => { setModelsVisible(ms, cb.checked); renderTree(); };
    sec.querySelector('.mx-head').onclick = (e) => { if (e.target.closest('input,button')) return; collapsed ? collapsedSpaces.delete(key) : collapsedSpaces.add(key); renderTree(); };
    sec.querySelector('.mx-move')?.addEventListener('click', () => {
      for (const sp of spaces) sp.contexts = sp.contexts.filter(u => !matrixSel.has(u));
      if (s) s.contexts.push(...matrixSel);
      matrixSel.clear(); markDirty(); renderTree();
    });
    sec.querySelector('.mx-zoom')?.addEventListener('click', () =>
      zoomToSpace(t, members.map(u => String(byId.get(u)?.identifier ?? '')).filter(Boolean), ms, struct ? 'Structures' : s?.name || `these ${T.contexts}`));
    sec.querySelector('.mx-ren')?.addEventListener('click', () => {
      const n = window.prompt('Name of this space', s.name); if (n && n.trim()) { s.name = n.trim(); markDirty(); renderTree(); }
    });
    sec.querySelector('.mx-del')?.addEventListener('click', () => {
      project.spaces[t] = spaces.filter(x => x !== s); markDirty(); renderTree();
    });
    // structures are ordered against each other through all relationships (deposits included)
    if (!collapsed && members.length) sec.appendChild(struct ? matrixSvg(members, allOrder, allSame, byId, modelsOf, structs, phInfo, t)
                                                              : matrixSvg(members, order, same, byId, modelsOf, structs, phInfo, t));
    box.appendChild(sec);
  }
  box.querySelector('.mx-add').onclick = () => {
    const n = window.prompt('Name of the new space (e.g. Room C02, Topsoil and subsoil)');
    if (!n || !n.trim()) return;
    spaces.push({ id: `sp${Date.now().toString(36)}`, name: n.trim(), contexts: [...matrixSel] });
    for (const sp of spaces.slice(0, -1)) sp.contexts = sp.contexts.filter(u => !matrixSel.has(u));
    matrixSel.clear(); markDirty(); renderTree();
  };
  box.querySelector('.mx-suggest').onclick = () => {
    const free = contexts.filter(c => !assigned.has(c.uuid) && (structMode === 'inline' || !structs.has(c.uuid)));
    const sug = suggestSpaces(free);
    if (!sug.size) { window.alert(`No rooms, areas or topsoil/subsoil found in the titles or descriptions of the ${T.contexts} not yet in a space.`); return; }
    const list = [...sug].map(([n, us]) => `${n}: ${us.map(u => byId.get(u).identifier).join(', ')}`).join('\n');
    if (!window.confirm(`Create these spaces? (you can rename, change or delete them afterwards)\n\n${list}`)) return;
    for (const [n, us] of sug) {
      const ex = spaces.find(x => x.name.toLowerCase() === n.toLowerCase());
      if (ex) ex.contexts.push(...us); else spaces.push({ id: `sp${Date.now().toString(36)}${spaces.length}`, name: n, contexts: us });
    }
    markDirty(); renderTree();
  };
  box.querySelector('.mx-flip').onclick = () => { (project.matrixFlip ||= {})[t] = !flip; markDirty(); renderTree(); };
  box.querySelector('.mx-all').onchange = (e) => { (project.matrixAll ||= {})[t] = e.target.checked; markDirty(); renderTree(); };
  box.querySelector('.mx-to')?.addEventListener('change', (e) => { const v = e.target.value; if (v) moveToSpace(v === '__none' ? null : v, [...matrixSel]); });
  box.querySelector('.mx-phase')?.addEventListener('change', (e) => { PH.mode = e.target.value; markDirty(); renderTree(); });
  box.querySelectorAll('.mx-phases input[type=color]').forEach(i => i.addEventListener('change', () => { PH.colors[i.dataset.ph] = i.value; markDirty(); renderTree(); }));
  box.querySelector('.mx-clear')?.addEventListener('click', () => { matrixSel.clear(); renderTree(); });
  box.querySelector('.mx-struct')?.addEventListener('change', (e) => { (project.matrixStructures ||= {})[t] = e.target.value; markDirty(); renderTree(); });
  box.querySelectorAll('.mx-undo').forEach(b => b.onclick = () => {
    const e = edits[+b.dataset.i];
    project.matrixEdits[t] = project.matrixEdits[t].filter(x => x !== e);
    markDirty(); renderTree();
  });
  return box;
}

/** End-of-season models of the trench: their own box at the base of the matrix (they are
 *  not contexts). Click shows / hides, double-click zooms. */
function eosSection(t, eosRecs) {
  const sec = document.createElement('div');
  sec.className = 'mx-space mx-eos';
  sec.innerHTML = `<div class="mx-head"><span class="mx-tw">${collapsedSpaces.has(t + ':_eos') ? '▸' : '▾'}</span><span class="mx-name">End of season</span>
    <span class="muted small">${eosRecs.length} model${eosRecs.length === 1 ? '' : 's'} · the base of the trench, outside the matrix</span></div>
    <div class="mx-eos-row"${collapsedSpaces.has(t + ':_eos') ? ' hidden' : ''}></div>`;
  sec.querySelector('.mx-head').onclick = () => { const k = t + ':_eos'; collapsedSpaces.has(k) ? collapsedSpaces.delete(k) : collapsedSpaces.add(k); renderTree(); };
  const row = sec.querySelector('.mx-eos-row');
  const sorted = [...eosRecs].sort((a, b) => String(eosInfo(b).year).localeCompare(String(eosInfo(a).year)));
  for (const r of sorted) {
    const b = document.createElement('button');
    const on = r.object3d?.visible && !r.hiddenByUser;
    b.className = `mx-eosnode${on ? ' on' : ''}`;
    b.title = `${r.stem || r.name}\nClick: show / hide · double-click: zoom`;
    b.textContent = `EoS ${eosInfo(r).year || ''}`.trim();
    b.onclick = () => { setModelsVisible([r], !(r.object3d?.visible && !r.hiddenByUser)); renderTree(); };
    b.ondblclick = (e) => { e.preventDefault(); if (r.object3d) zoomToBox(manager.boxOf([r.path])); };
    row.appendChild(b);
  }
  return sec;
}

/** Relationship menu after dropping context a onto context b. */
let matrixRel = null;
function relationMenu(ev, a, b) {
  const { t, byId } = matrixRel;
  const A = byId.get(a)?.identifier, B = byId.get(b)?.identifier;
  document.querySelector('.mx-menu')?.remove();
  const m = document.createElement('div');
  m.className = 'mx-menu';
  m.style.left = `${ev.clientX}px`; m.style.top = `${ev.clientY}px`;
  const has = (project.matrixEdits[t] || []).some(e => (e.a === a && e.b === b) || (e.a === b && e.b === a));
  m.innerHTML = `<div class="muted small">Relationship ${esc(A)} / ${esc(B)}</div>
    <button data-r="above">${esc(A)} is above ${esc(B)}</button>
    <button data-r="below">${esc(A)} is below ${esc(B)}</button>
    <button data-r="same">${esc(A)} and ${esc(B)}: same level</button>
    <button data-r="none">No relationship</button>
    ${has ? '<button data-r="reset">As in the database</button>' : ''}`;
  m.onclick = (e) => {
    const btn = e.target.closest('button'); if (!btn) return;
    m.remove();
    const list = (project.matrixEdits[t] ||= []).filter(x => !((x.a === a && x.b === b) || (x.a === b && x.b === a)));
    const r = btn.dataset.r;
    if (r === 'above') list.push({ a, b, rel: 'above' });
    else if (r === 'below') list.push({ a: b, b: a, rel: 'above' });
    else if (r === 'same') list.push({ a, b, rel: 'same' });
    else if (r === 'none') list.push({ a, b, rel: 'none' });
    project.matrixEdits[t] = list;
    markDirty(); renderTree();
  };
  document.body.appendChild(m);
  const close = (e2) => { if (!m.contains(e2.target)) { m.remove(); document.removeEventListener('pointerdown', close, true); } };
  setTimeout(() => document.addEventListener('pointerdown', close, true));
}

function setModelsVisible(recs, on) {
  for (const r of recs) {
    if (on) { const g = manager.groups.get(r.group); if (g && !g.visible) manager.setGroupVisible(r.group, true); }
    manager.setModelVisible(r.path, on);
  }
  markDirty();
}

/** One space as a small matrix (SVG): later contexts at the top, lines to the contexts
 *  directly below (through other spaces if needed), dashed = same level. */
const MX_PHASE_COLOURS = ['#e63946', '#2a9d8f', '#e9c46a', '#457b9d', '#9b5de5', '#f4a261', '#06d6a0', '#8d6e63', '#ef476f', '#118ab2'];
function matrixSvg(members, order, same, byId, modelsOf, structs = new Set(), phInfo = null, t = '') {   // t = the trench (its code), for the context key of a double-click
  const num = (u) => Number(byId.get(u)?.identifier ?? Infinity);
  const edges = reduce(spaceEdges(members, order));
  const L = layout(members, edges, same, num);
  const NW = 58, NH = 26, GX = 10, RH = 44, PAD = 4;
  const width = Math.max(...L.rows.map(r => r.length), 1) * (NW + GX) + PAD * 2;
  const height = L.rows.length * RH + PAD;
  const xy = new Map();
  L.rows.forEach((row, ri) => {
    const off = (width - row.length * (NW + GX)) / 2;
    row.forEach((u, i) => xy.set(u, [off + i * (NW + GX) + GX / 2, PAD + ri * RH]));
  });
  let svg = `<svg class="mx-svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`;
  for (const [a, b] of L.edges) {
    const [x1, y1] = xy.get(a), [x2, y2] = xy.get(b);
    const ax = x1 + NW / 2, ay = y1 + NH, bx = x2 + NW / 2, by = y2, my = ay + (RH - NH) / 2;
    svg += `<path class="mx-edge" d="M${ax} ${ay} V${my} H${bx} V${by}"/>`;
  }
  if (phInfo && phInfo.mode !== 'colour') {
    // dotted line in the gap above a row whose commonest phase differs from the last row that had a phase
    let prev = null;
    L.rows.forEach((row, ri) => {
      const n = new Map(); for (const u of row) { const p = phInfo.of(u); if (p) n.set(p, (n.get(p) || 0) + 1); }
      if (!n.size) return;
      const dom = [...n].sort((a, b) => b[1] - a[1])[0][0];
      if (prev && prev !== dom) {
        const y = PAD + ri * RH - (RH - NH) / 2;
        svg += `<path class="mx-phline" d="M2 ${y} H${width - 2}"/><text class="mx-phtxt" x="4" y="${y - 3}">${esc(prev)} ▲ ▼ ${esc(dom)}</text>`;
      }
      prev = dom;
    });
  }
  for (const [a, b] of same) {
    if (!xy.has(a) || !xy.has(b)) continue;
    const [x1, y1] = xy.get(a), [x2] = xy.get(b);
    const [l, r] = x1 < x2 ? [x1 + NW, x2] : [x2 + NW, x1];
    svg += `<path class="mx-same" d="M${l} ${y1 + NH / 2} H${r}"/>`;
  }
  for (const u of members) {
    const c = byId.get(u), [x, y] = xy.get(u);
    const ms = modelsOf.get(u) || [];
    const on = ms.some(r => r.object3d?.visible);
    const cls = ['mx-node', structs.has(u) ? 'struct' : '', ms.length ? 'has-model' : '', on ? 'on' : '', matrixSel.has(u) ? 'sel' : ''].join(' ');
    const ph = phInfo ? phInfo.of(u) : '';
    const tip = `${c.identifier}: ${c.title || ''}${c.context_type ? ` (${c.context_type})` : ''}${ph ? `\nPhase: ${ph}` : ''}${ms.length ? `\nModel: ${ms.map(r => r.name).join(', ')}` : '\nNo 3D model'}`;
    svg += `<g class="${cls}" data-u="${esc(u)}" transform="translate(${x},${y})"><title>${esc(tip)}</title>
      <rect width="${NW}" height="${NH}" rx="4"${ph && phInfo.mode !== 'lines' ? ` style="fill:${phInfo.colour(ph)};fill-opacity:.6"` : ''}/><text x="${NW / 2}" y="${NH / 2 + 4}" text-anchor="middle">${esc(c.identifier)}</text>
      ${ms.length ? `<circle cx="${NW - 7}" cy="7" r="3"/>` : ''}</g>`;
  }
  svg += '</svg>';
  const wrap = document.createElement('div');
  wrap.className = 'mx-wrap';
  wrap.innerHTML = svg + (L.cycles ? `<div class="error small">${L.cycles} contradictory relationship(s) (a loop) left out</div>` : '');
  wrap.querySelectorAll('.mx-node').forEach(g => {
    const u = g.dataset.u, ms = modelsOf.get(u) || [];
    const moving = () => (matrixSel.has(u) ? [...matrixSel] : [u]);
    g.oncontextmenu = (e) => { e.preventDefault(); matrixMenu(e, moving()); };
    // drag onto another space to move it there (with the rest of the selection, if selected)
    g.onpointerdown = (e) => {
      if (e.button !== 0) return;
      const x0 = e.clientX, y0 = e.clientY; let ghost = null, over = null, overNode = null;
      const mv = (ev) => {
        if (!ghost && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        if (!ghost) {
          ghost = document.createElement('div'); ghost.className = 'mx-ghost';
          const n = moving().length; ghost.textContent = n > 1 ? `${n} ${T.contexts}` : String(byId.get(u)?.identifier ?? '');
          document.body.appendChild(ghost);
        }
        ghost.style.left = `${ev.clientX + 10}px`; ghost.style.top = `${ev.clientY + 6}px`;
        const hit = document.elementFromPoint(ev.clientX, ev.clientY);
        // onto another context (one context dragged): set the relationship between the two
        const node = moving().length === 1 ? hit?.closest('.mx-node') : null;
        if (overNode && overNode !== node) overNode.classList.remove('drop-on');
        overNode = node && node !== g ? node : null;
        overNode?.classList.add('drop-on');
        const sec = overNode ? null : hit?.closest('.mx-space');
        if (over && over !== sec) over.classList.remove('drop');
        over = sec && !['__struct', '__eos'].includes(sec.dataset.space) ? sec : null;
        over?.classList.add('drop');
        ghost.textContent = overNode ? `${byId.get(u)?.identifier} ↔ ${byId.get(overNode.dataset.u)?.identifier}: set relationship…`
          : (moving().length > 1 ? `${moving().length} ${T.contexts}` : String(byId.get(u)?.identifier ?? ''));
      };
      let upEv = null;
      const up = (evUp) => {
        upEv = evUp;
        document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up);
        if (!ghost) return;
        ghost.remove(); over?.classList.remove('drop'); overNode?.classList.remove('drop-on');
        g.dataset.dragged = '1'; setTimeout(() => delete g.dataset.dragged, 0);
        if (overNode) relationMenu(upEv, u, overNode.dataset.u);
        else if (over) moveToSpace(over.dataset.space === '__none' ? null : over.dataset.space, moving());
      };
      document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
    };
    g.onclick = (e) => {
      if (g.dataset.dragged) return;
      if (e.shiftKey || e.ctrlKey || e.metaKey) { matrixSel.has(u) ? matrixSel.delete(u) : matrixSel.add(u); renderTree(); return; }
      if (ms.length) { setModelsVisible(ms, !ms.some(r => r.object3d?.visible && !r.hiddenByUser)); renderTree(); }
      else if (project.joinLayer) openContextPanel(project.joinLayer, 'uuid', u);
    };
    g.ondblclick = (e) => {
      e.preventDefault();
      const loaded = ms.filter(r => r.object3d);
      if (loaded.length) zoomToBox(manager.boxOf(loaded.map(r => r.path)));
      else if (project.joinLayer) {
        openContextPanel(project.joinLayer, 'uuid', u);
        const key = `${t}/${byId.get(u)?.identifier}`;                               // no model: show its outline if the database has one
        contextHasPolygon(key).then(has => { if (has) setContextPolygon(key, true, true); });
      }
    };
  });
  return wrap;
}

const filterPaths = (g) => filterText ? g.paths.filter(p => { const r = manager.models.get(p); return `${r.name} ${r.key}`.toLowerCase().includes(filterText); }) : g.paths;

function groupElement(g) {
  const matches = filterPaths(g);
  const el = document.createElement('div');
  el.className = 'grp';
  el.dataset.dir = g.dir;
  el.innerHTML = `
    <div class="grp-head">
      <input type="checkbox" class="vis" ${g.visible ? 'checked' : ''} title="Show/load this folder">
      <span class="name" title="${esc(g.dir)}">${expanded.has(g.dir) || filterText ? '▾' : '▸'} ${esc(g.dir.split('/').pop() || g.label)}</span>
      <span class="count">${g.paths.length}</span><span class="state"></span>
      <button class="zoom" title="Zoom to this folder (or double-click its name)">${ZOOM}</button>
    </div>`;
  const head = el.firstElementChild;
  head.querySelector('.vis').onchange = (e) => { manager.setGroupVisible(g.dir, e.target.checked); markDirty(); renderTree(); };
  head.querySelector('.name').onclick = () => { expanded.has(g.dir) ? expanded.delete(g.dir) : expanded.add(g.dir); renderTree(); };
  const zoomGroup = () => {
    const box = manager.visibleBox(g.paths);
    if (box.isEmpty()) { setMsg('Tick the folder first: its models are not loaded yet.'); return; }
    zoomToBox(box);
  };
  head.querySelector('.zoom').onclick = zoomGroup;
  head.querySelector('.name').ondblclick = (e) => { e.preventDefault(); zoomGroup(); };
  if (expanded.has(g.dir) || filterText) el.appendChild(groupBody(g, matches));
  return el;
}

function groupBody(g, paths, direct = false, groupOf = null) {
  const body = document.createElement('div');
  body.className = 'grp-body';
  body.dataset.dir = g.dir;
  if (direct) body.classList.add('grp');
  const off = g.offset || [0, 0, 0];
  body.innerHTML = `
    <div class="opacity">Opacity <input type="range" min="0.05" max="1" step="0.05" value="${g.opacity}"></div>
    <details class="small"><summary>Georeference offset (local models)</summary>
      <div class="row"><input type="number" step="any" placeholder="E" value="${off[0]}">
      <input type="number" step="any" placeholder="N" value="${off[1]}">
      <input type="number" step="any" placeholder="Z" value="${off[2]}"></div>
      <div class="muted">Added to coordinates of models in this folder that have no
      .wld3/.xyz/.json sidecar. Use for models exported in local coordinates.</div>
      <button class="small-btn apply-off">Apply offset</button> <button class="small-btn grp-reproj" title="Coordinate system, swap X and Y, up axis, offset, with a check of where the models would land. Acts on the models highlighted in this folder">Reproject highlighted models…</button> <button class="small-btn pp-reproj-one" title="Same, for this model only (the other models of the folder stay as they are)">Reproject this model only…</button>
      <div class="row up-row">Up axis <select class="up-axis">
        <option value="auto">Auto (ArcGIS exports are Y-up)</option><option value="z">Z up</option><option value="y">Y up</option></select></div>
      <div class="row up-row">No .prj: files are in <select class="assume-crs"><option value="">the project's CRS</option><option value="2100">GGRS87 / Greek Grid (EPSG:2100)</option>
        ${[34, 35, 36].map(z => `<option value="${32600 + z}">WGS 84 / UTM ${z}N (EPSG:${32600 + z})</option>`).join('')}</select></div>
      <div class="muted">A .prj next to a model (e.g. a local site grid) is projected into the project CRS while loading. For models with no .prj, say here which grid their coordinates are in and they are projected the same way.</div>
    </details>`;
  body.querySelector('.grp-reproj').onclick = () => {      // only the models highlighted in this folder, never the whole folder
    const inFolder = new Set(paths), hl = highlightedModels().filter(p => inFolder.has(p));
    if (!hl.length) { toast('Highlight the models to fix first (click one, Shift/Ctrl-click for several) and press this again. A whole folder is never changed at once.'); return; }
    openReprojectDialog(manager.models.get(hl[0]), hl);
  };
  body.querySelector('.up-axis').value = g.upAxis || 'auto';
  body.querySelector('.assume-crs').value = g.assumeCrs ? String(g.assumeCrs) : '';
  body.querySelector('.assume-crs').onchange = (e) => { manager.setGroupAssumeCrs(g.dir, e.target.value); markDirty(); };
  body.querySelector('.up-axis').onchange = (e) => { manager.setGroupUpAxis(g.dir, e.target.value); markDirty(); };
  body.querySelector('input[type=range]').oninput = (e) => { manager.setGroupOpacity(g.dir, +e.target.value); markDirty(); };
  body.querySelector('.apply-off').onclick = () => {
    const v = [...body.querySelectorAll('details input')].map(i => +i.value || 0);
    manager.setGroupOffset(g.dir, v);
    markDirty();
  };
  const LIMIT = 400;
  // Listed by opening context (the key's number: P/61 -> 61), then by name
  const ctxNum = (r) => { const m = /(\d+)\D*$/.exec(r.key || ''); return m ? +m[1] : Infinity; };
  // end-of-season models always first (newest season first), then by context
  const sorted = [...paths].sort((a, b) => {
    const ra = manager.models.get(a), rb = manager.models.get(b);
    const ea = eosInfo(ra), eb = eosInfo(rb);
    if (ea || eb) return (eb ? 1 : 0) - (ea ? 1 : 0) || String(eb?.year || '').localeCompare(String(ea?.year || ''));
    return ctxNum(ra) - ctxNum(rb) || ra.name.localeCompare(rb.name, undefined, { numeric: true });
  });
  for (const p of sorted.slice(0, LIMIT)) {
    const r = manager.models.get(p);
    const row = document.createElement('div');
    row.className = eosInfo(r) ? 'mdl eos' : 'mdl';
    if (groupOf) row.dataset.folder = groupOf(p)?.dir || '';
    row.dataset.path = p;
    if (p === selModelPath) row.classList.add('sel');
    // Bold: the context the model opens (and its ASU for "..asu2a" models); below: the file
    const linked = r.key && r.key !== r.name;
    const ctx = linked ? r.key.split('/').pop() : '';
    const asu = asuKeyOf(r);
    const eos = eosInfo(r);
    const label = eos ? `<b class="eos">End of season${eos.year ? ` ${esc(eos.year)}` : ''}</b><br><span class="file">${esc(r.stem || r.name)}</span>`
      : linked ? `<b>${T.Context} ${esc(ctx)}${asu ? ` · ${T.Unit} ${esc(asu.split('/').pop())}` : ''}</b><br><span class="file">${esc(r.name)}</span>`
               : r.linked ? `<b>Trench only</b><br><span class="file">${esc(r.name)} · no ${T.context}</span>`
               : `${esc(r.name)}<br><span class="file">no ${T.context} key</span>`;
    const op = r.opacity ?? 1;
    const folderOf = groupOf?.(p);          // several folders of one trench in one list: the tick also needs the folder switched on
    row.innerHTML = `<input type="checkbox" ${r.hiddenByUser || (folderOf && !folderOf.visible) ? '' : 'checked'}>
      <span class="name" title="${esc(p)} · database key: ${esc(r.key)}">${label}</span><span class="st"></span>
      <input type="range" class="mdl-op${op < 1 ? ' set' : ''}" min="0.05" max="1" step="0.05" value="${op}" title="Opacity of this model: ${Math.round(op * 100)}% (double-click: 100%)">
      <button class="zoom" title="Zoom to this model (or double-click its name)">${ZOOM}</button>`;
    if (rowSel.has(p)) row.classList.add('msel');
    row.addEventListener('mousedown', (e) => { if (e.shiftKey) e.preventDefault(); });      // Shift+click picks a range: no text selection
    row.querySelector('input').onchange = (e) => {
      const on = e.target.checked, many = rowSel.size > 1 && rowSel.has(p) ? [...rowSel] : [p];
      if (on && groupOf) {                  // switching a model on in a folder that is off: turn the folder on, but only this model
        for (const q of many) {
          const gq = groupOf(q);
          if (gq && !gq.visible) { for (const o of gq.paths) manager.setModelVisible(o, false); manager.setGroupVisible(gq.dir, true); }
        }
      }
      for (const q of many) manager.setModelVisible(q, on);
      if (many.length > 1) {
        document.querySelectorAll('#layer-tree .mdl').forEach(el => { if (rowSel.has(el.dataset.path)) el.querySelector('input[type=checkbox]').checked = on; });
        setMsg(`${many.length} models ${on ? 'switched on' : 'switched off'}`);
      }
      markDirty();
    };
    const opEl = row.querySelector('.mdl-op');
    const setOp = (v) => {
      manager.setModelOpacity(p, v);
      const mo = (project.modelOpacity ||= {});
      if (v < 1) mo[p] = v; else delete mo[p];
      opEl.title = `Opacity of this model: ${Math.round(v * 100)}% (double-click: 100%)`;
      opEl.classList.toggle('set', v < 1); markDirty();
    };
    opEl.oninput = (e) => setOp(+e.target.value);
    opEl.ondblclick = () => { opEl.value = 1; setOp(1); };
    row.oncontextmenu = (e) => { e.preventDefault(); highlightModelRow(p); modelMenu(e, r); };
    row.querySelector('.name').onclick = (e) => {
      if (e.shiftKey && selModelPath && selModelPath !== p) {                 // range from the last clicked model to this one (same list)
        const rows = [...row.parentElement.querySelectorAll(':scope > .mdl')], a = rows.findIndex(x => x.dataset.path === selModelPath), b = rows.indexOf(row);
        if (a >= 0) { rowSel.clear(); for (const x of rows.slice(Math.min(a, b), Math.max(a, b) + 1)) rowSel.add(x.dataset.path); paintRowSel(); setMsg(`${rowSel.size} models selected: tick or untick one of them to switch them all`); return; }
      }
      if (e.ctrlKey || e.metaKey) { if (!rowSel.size && selModelPath) rowSel.add(selModelPath); rowSel.has(p) ? rowSel.delete(p) : rowSel.add(p); selModelPath = p; paintRowSel(); return; }
      rowSel.clear(); paintRowSel();
      highlightModelRow(p); if (r.object3d) showModelPopup(r, null);
    };
    const zoomModel = () => {
      if (!r.object3d) { setMsg(`${r.name} is not loaded: tick it (and its folder) first.`); return; }
      zoomToBox(manager.boxOf([p]));
    };
    row.querySelector('.zoom').onclick = zoomModel;
    row.querySelector('.name').ondblclick = zoomModel;
    body.appendChild(row);
  }
  if (paths.length > LIMIT) {
    body.insertAdjacentHTML('beforeend', `<div class="muted small">…${paths.length - LIMIT} more: use the filter box</div>`);
  }
  return body;
}

/** Cheap refresh of counts and per-model states without rebuilding the DOM. */
function updateTree() {
  const count = (paths) => {
    let loaded = 0, loading = 0;
    for (const p of paths) {
      const r = manager.models.get(p);
      if (!r) continue;                              // removed or replaced since the tree was drawn
      if (r.object3d?.visible) loaded++;
      if (r.state === 'loading' || r.state === 'queued') loading++;
    }
    return loading ? `${loaded}…` : (loaded ? `${loaded}` : '');
  };
  for (const el of $('layer-tree').querySelectorAll('.trench')) {
    const paths = lastTrenchPaths.get(el.dataset.trench) || [];
    const n = count(paths);
    el.querySelector(':scope > .grp-head .state').textContent = `${n || 0}/${paths.length} on`;
  }
  for (const el of $('layer-tree').querySelectorAll('.grp')) {
    const g = manager.groups.get(el.dataset.dir);          // none for a trench's merged list of several folders: rows are still refreshed
    const st = el.querySelector(':scope > .grp-head .state');
    if (st && g) st.textContent = count(g.paths);
    for (const row of el.querySelectorAll('.mdl')) {
      const r = manager.models.get(row.dataset.path);
      if (!r) continue;                              // a row for something that is not (or no longer) a model
      row.classList.toggle('loading', r.state === 'loading' || r.state === 'queued');
      row.querySelector('.st').textContent = r.state === 'error' ? '✕' : (r.warning ? '⚠' : (project?.crops?.[r.path]?.length ? '✂' : ''));
      row.querySelector('.st').title = r.error || r.warning || (project?.crops?.[r.path]?.length ? 'cropped' : '');
    }
  }
}

