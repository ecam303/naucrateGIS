// ---------------------------------------------------------------------------
// Volumes (Analysis → Calculate volume): the space between a context's opening surface (its
// model) and its closing surface (the model that closes it), by polygon or by photogrammetry,
// as a closed solid with its volume in m³ and cm³. The maths is in volume.js.
// ---------------------------------------------------------------------------
const volGroup = new THREE.Group(); volGroup.userData.kind = 'volumes'; overlay.add(volGroup);
const volWalls = new THREE.Group(); volWalls.userData.kind = 'volume-walls'; overlay.add(volWalls);   // the walls cut out of the solids, hatched
let volResults = [], volPolyCache = null;
const fmtM3 = (v) => v.toLocaleString('en', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const fmtCm3 = (v) => Math.round(v * 1e6).toLocaleString('en');

/** What lies above and below what: the Relationships table (the Harris matrix data, with its
 *  direction check and the relationships set by hand) as "context number -> numbers of the
 *  contexts directly below it". Walls are left out. Cached per trench. */
const volRelCache = new Map();
async function volRelLoad(t) {
  let cached = matrixCache.get(t);
  if (!cached?.data) {
    const data = await api.matrix(t);
    matrixCache.set(t, { data }); cached = { data };
  }
  const { contexts, relations } = cached.data;
  const byNum = new Map(contexts.map(c => [String(c.identifier), c]));
  const byId = new Map(contexts.map(c => [c.uuid, c]));
  const recs = [...manager.models.values()].filter(r => String(r.key || '').toUpperCase().startsWith(`${t.toUpperCase()}/`) && !isEoS(r));
  const pairs = [];
  for (const r of recs) {
    const close = nameParam('{1}', r.name, project.naming, keyContext(r.group, folder?.name, r.dir));
    const open = String(r.key || '').split('/').pop();
    if (close && byNum.get(close) && byNum.get(open)) pairs.push([byNum.get(close).uuid, byNum.get(open).uuid]);
  }
  const auto = checkDirection(relations, pairs);
  const flip = project.matrixFlip?.[t] ?? auto.flip;
  let { order } = edgesFrom(relations, flip);
  for (const e of (project.matrixEdits?.[t] || []).filter(e => byId.has(e.a) && byId.has(e.b))) {
    const same = ([x, y]) => (x === e.a && y === e.b) || (x === e.b && y === e.a);
    order = order.filter(x => !same(x));
    if (e.rel === 'above') order.push([e.a, e.b]);
  }
  const structs = new Set(contexts.filter(isStructure).map(c => c.uuid));
  const down = new Map();
  for (const [a, b] of order) {
    if (structs.has(a) || structs.has(b)) continue;
    const na = String(byId.get(a)?.identifier), nb = String(byId.get(b)?.identifier);
    if (!down.has(na)) down.set(na, new Set());
    down.get(na).add(nb);
  }
  const rel = { down, n: relations.length, flipped: flip };
  volRelCache.set(t, rel);
  return rel;
}
/** The nearest modelled contexts below context c (their opening surfaces are what c's removal uncovered). */
function volBelow(rel, modelled, c) {
  const out = new Set(), seen = new Set([c]), stack = [...(rel.down.get(c) || [])];
  while (stack.length) {
    const x = stack.pop();
    if (seen.has(x)) continue;
    seen.add(x);
    if (modelled.has(x)) out.add(x); else stack.push(...(rel.down.get(x) || []));
  }
  return [...out];
}

/** Contexts of each trench that have a model: { trench -> Map(context -> { top, bottoms }) }.
 *  top = the model that opens the context; bottoms = the models that close it. */
function volContexts() {
  const out = new Map();
  const recs = [...manager.models.values()].filter(r => r.key && String(r.key).includes('/') && !asuKeyOf(r));
  for (const r of recs) {
    const [t, c] = String(r.key).split('/');
    if (!c) continue;
    const m = out.get(t) || out.set(t, new Map()).get(t);
    const e = m.get(c) || m.set(c, { context: c, trench: t, tops: [], bottoms: [] }).get(c);
    e.tops.push(r);
  }
  for (const r of recs) {
    const t = String(r.key).split('/')[0];
    const close = nameParam('{1}', r.name, project.naming, keyContext(r.group, folder?.name, r.dir));
    if (close && out.get(t)?.has(close)) out.get(t).get(close).bottoms.push(r);
  }
  for (const m of out.values()) for (const e of m.values()) {
    e.top = e.tops.find(r => r.object3d) || e.tops[0];
    e.bottom = e.bottoms.find(r => r.object3d && r !== e.top) || e.bottoms.find(r => r !== e.top) || null;
  }
  // no model records its closing surface: take it from the relationships (what lies directly below)
  for (const [t, m] of out) {
    const rel = volRelCache.get(t);
    if (!rel) continue;
    const modelled = new Set(m.keys());
    for (const e of m.values()) {
      e.relBottoms = []; e.relFrom = [];
      if (e.bottom) continue;
      for (const c of volBelow(rel, modelled, e.context)) {
        const b = m.get(c); const rec = b?.top;
        if (rec && rec !== e.top) { e.relBottoms.push(rec); e.relFrom.push(c); }
      }
    }
  }
  // Still no closing surface: the context is not closed yet (still open at the end of the
  // season, to be dug further next year). The trench's end-of-season model is then the bottom
  // as dug so far: the latest season's, as listed under the trench in Contents.
  for (const [t, m] of out) {
    const eos = volEosOf(t);
    for (const e of m.values()) e.eosBottoms = !e.bottom && !e.relBottoms?.length ? eos.filter(r => r !== e.top) : [];
  }
  return out;
}
/** The end-of-season model(s) of a trench: those of the latest year, loaded ones first. */
function volEosOf(t) {
  const T = String(t).toUpperCase();
  const all = [...manager.models.values()].filter(r => isEoS(r) && String(modelTrenchOf(r.path) || eosInfo(r).trench || '').toUpperCase() === T);
  if (!all.length) return [];
  const yr = (r) => +eosInfo(r).year || 0, latest = Math.max(...all.map(yr));
  const list = all.filter(r => yr(r) === latest);
  return list.some(r => r.object3d) ? list.filter(r => r.object3d) : list;
}
const volHasBottom = (e) => !!e.bottom || !!e.relBottoms?.length || !!e.eosBottoms?.length;
const volSort = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });

function renderVolumePane() {
  { const has = !!layerDef('structure_polygons'), w = $('vol-walls');
    w.disabled = !has; w.parentElement.style.opacity = has ? '' : '0.55';
    if (!has) w.checked = false; else if (!w.dataset.seen) { w.dataset.seen = '1'; w.checked = true; } }
  if (!project) return;
  const all = volContexts();
  const tSel = $('vol-trench'), keep = tSel.value;
  tSel.innerHTML = [...all.keys()].sort(volSort).map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('') || `<option value="">(no models with ${T.aContext} yet)</option>`;
  if ([...tSel.options].some(o => o.value === keep)) tSel.value = keep;
  fillVolContexts();
  volStatFill();
}
function fillVolContexts() {
  const t0 = $('vol-trench').value;
  if (t0 && !volRelCache.has(t0)) volRelLoad(t0).then(() => { if ($('vol-trench').value === t0) fillVolContexts(); }).catch(() => volRelCache.set(t0, { down: new Map(), n: 0 }));
  const t = $('vol-trench').value, m = volContexts().get(t), cSel = $('vol-context'), keep = cSel.value;
  const rows = m ? [...m.values()].sort((a, b) => volSort(a.context, b.context)) : [];
  cSel.innerHTML = `<option value="*">All ${T.contexts} of trench ${esc(t || '?')} (${rows.filter(volHasBottom).length})</option>` + rows.map(e =>
    `<option value="${esc(e.context)}">${esc(e.context)}${volHasBottom(e) ? '' : ' (no closing surface)'}${!e.bottom && e.relBottoms?.length ? ' (closing from relationships)' : ''}${!e.bottom && !e.relBottoms?.length && e.eosBottoms?.length ? ' (still open: down to end of season)' : ''}${e.top?.object3d ? '' : ' (not loaded)'}</option>`).join('');
  if ([...cSel.options].some(o => o.value === keep)) cSel.value = keep;
}
$('btn-volume').onclick = () => { if (tool === 'crop') setTool('select'); openPane('volume'); };
$('btn-bulk').onclick = () => { if (tool === 'crop') setTool('select'); openPane('bulk'); };
$('vol-trench').onchange = fillVolContexts;

/** The context outlines of the project's polygon layer, as local X/Y rings, by trench/context. */
async function volPolygons() {
  if (volPolyCache) return volPolyCache;
  if (!layerDef('context_polygons')) throw new Error('This server has no "context_polygons" layer: use the photogrammetry method');
  const fc = await api.features('context_polygons', [], project.crs);
  const map = new Map(), [ox, oy] = manager.origin;
  for (const f of fc.features) {
    const g = f.geometry, p = f.properties || {};
    const polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
    if (!polys.length) continue;
    const key = `${String(p.trench ?? '').toUpperCase()}/${p.context}`;
    const list = map.get(key) || map.set(key, []).get(key);
    for (const poly of polys) if (poly[0]?.length >= 4) list.push({ rings: poly.map(r => r.map(c => [c[0] - ox, c[1] - oy])) });
  }
  return (volPolyCache = map);
}

let volCutCache = null;
/** Structure polygons (the walls) for the volume's wall cut-out: [{ rings }] in local X/Y, from the layer "structure_polygons". */
async function volCutPolys() {
  if (volCutCache) return volCutCache;
  if (!layerDef('structure_polygons')) throw new Error('This project has no "structure_polygons" layer: the walls cannot be cut out');
  const fc = await api.features('structure_polygons', [], project.crs);
  const [ox, oy] = manager.origin, out = [];
  for (const f of fc.features) {
    const g = f.geometry, polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
    for (const poly of polys) if (poly[0]?.length >= 4) out.push({ rings: poly.map(r => r.map(c => [c[0] - ox, c[1] - oy])) });
  }
  return (volCutCache = out);
}

/** Run fn with a model (and everything above it) switched on: the height map only sees visible models. */
function withShown(recs, fn) {
  const chain = []; for (const rec of [].concat(recs)) for (let o = rec.object3d; o; o = o.parent) if (!o.visible && !chain.includes(o)) { chain.push(o); o.visible = true; }
  try { return fn(); } finally { chain.forEach(o => { o.visible = false; }); }
}

function volumeOf(e, method, polys, cell, cut = null) {
  const viaEos = !e.bottom && !e.relBottoms?.length && !!e.eosBottoms?.length;
  const bots = e.bottom ? [e.bottom] : e.relBottoms?.length ? e.relBottoms : (e.eosBottoms || []);
  const row = { context: e.context, trench: e.trench, top: e.top?.name || '', bottom: bots.map(r => r.name).join(' + '),
                closing: e.bottom ? 'model name' : viaEos ? `end-of-season model (${T.context} still open: volume dug so far)` : bots.length ? `relationships (below: ${T.context} ${e.relFrom.join(', ')})` : '', method };
  if (!bots.length) return { ...row, error: `no closing surface: no model closes this ${T.context}, the relationships name no modelled ${T.context} below it, and the trench has no end-of-season model` };
  if (!e.top?.object3d || bots.some(r => !r.object3d)) return { ...row, error: 'model not loaded: switch the trench on in Contents' };
  let bounds, fp = null;
  if (method === 'polygon') {
    fp = polys.get(`${e.trench.toUpperCase()}/${e.context}`);
    if (!fp?.length) return { ...row, error: `no outline in the database for this ${T.context}` };
    bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const p of fp) for (const [x, y] of p.rings[0]) { bounds.minX = Math.min(bounds.minX, x); bounds.minY = Math.min(bounds.minY, y); bounds.maxX = Math.max(bounds.maxX, x); bounds.maxY = Math.max(bounds.maxY, y); }
    row.outlineArea = fp.reduce((s, p) => s + polygonArea(p.rings), 0);
  } else {
    const b = manager.boxOf([e.top.path]);
    if (!b || b.isEmpty()) return { ...row, error: 'the opening model has no extent' };
    bounds = { minX: b.min.x, minY: b.min.y, maxX: b.max.x, maxY: b.max.y };
  }
  const topS = withShown(e.top, () => heightSampler(renderer, scene, e.top.object3d.children, bounds, Math.min(cell, 0.05)));
  const botS = withShown(bots, () => heightSampler(renderer, scene, bots.flatMap(r => r.object3d.children), bounds, Math.min(cell, 0.05)));
  if (!topS || !botS) return { ...row, error: 'a surface does not reach the footprint' };
  const r = heightFieldVolume(fp, bounds, (x, y) => topS.sample(x, y), (x, y) => botS.sample(x, y), { cell, cut });
  return { ...row, ...r };
}

/**
 * Stacked volumes of a trench (method in volume.js: stackedVolumes). Surfaces: the opening
 * model of every context of the trench that is loaded, plus the trench's end-of-season
 * model(s) as the base. Each is sampled top-down on one common grid over all of them. A
 * context's recorded closing model (from the model names) and its database outline, when
 * there are any, settle which context owns the ground where two models show the same
 * surface. Returns the rows for the table (all contexts, or only `which`).
 */
async function volumeStack(t, m, which, cell, cut = null) {
  const entries = [...m.values()].filter(e => e.top?.object3d);
  const notLoaded = [...m.values()].filter(e => !e.top?.object3d).map(e => e.context);
  if (entries.length < 1) throw new Error(`No loaded models with ${TW.aContext} in this trench: switch the trench on in Contents.`);
  const T = String(t).toUpperCase();
  const bases = volEosOf(T).filter(r => r.object3d && !entries.some(e => e.top === r));
  // closing models that are not themselves the opening model of a context here: base surfaces too
  for (const e of entries) for (const b of [e.bottom, ...(e.bottoms || [])]) if (b?.object3d && !entries.some(x => x.top === b) && !bases.includes(b)) bases.push(b);
  if (entries.length + bases.length < 2) throw new Error(`The stack needs at least two surfaces (two ${TW.context} models, or one and the end-of-season model).`);
  const recs = [...entries.map(e => e.top), ...bases];
  const box = manager.boxOf(recs.map(r => r.path));
  if (!box || box.isEmpty()) throw new Error('the models have no extent');
  const bounds = { minX: box.min.x, minY: box.min.y, maxX: box.max.x, maxY: box.max.y };
  let polys = null;
  try { const all = await volPolygons(); polys = new Map(entries.map(e => [e.context, all.get(`${T}/${e.context}`)]).filter(([, v]) => v?.length)); } catch { /* no outlines: not needed */ }
  const surfaces = [];
  let i = 0;
  for (const r of recs) {
    setMsg(`Stacked volumes: reading surface ${++i}/${recs.length} (${r.name})…`);
    await new Promise(res => setTimeout(res, 0));
    const smp = withShown(r, () => heightSampler(renderer, scene, r.object3d.children, bounds, Math.min(cell, 0.05)));
    if (!smp) continue;
    const e = entries.find(x => x.top === r);
    surfaces.push({ id: r.path, name: r.name, ctx: e ? e.context : null, closedBy: e ? (e.bottoms || []).map(b => b.path) : [], at: (x, y) => smp.sample(x, y) });
  }
  setMsg(`Stacked volumes: dividing the ground between the ${TW.contexts}…`);
  await new Promise(res => setTimeout(res, 0));
  const tol = Math.max(0.001, (+$('vol-tol').value || 5) / 1000);
  const sT = tasks.start('Stacked volumes'); sT.set(null, `Dividing the ground between ${surfaces.length} surfaces`); await sT.tick(true);
  let st; try { st = stackedVolumes(surfaces, bounds, { cell, tol, polys, cut }); sT.done(); } catch (e) { sT.fail(e.message); throw e; }
  const nameOf = new Map(surfaces.map(sf => [sf.id, sf.name]));
  const rows = [];
  for (const e of [...m.values()].sort((a, b) => volSort(a.context, b.context))) {
    if (which !== '*' && e.context !== which) continue;
    const row = { context: e.context, trench: e.trench, top: e.top?.name || '', bottom: '', closing: 'next surface below (stacked)', method: 'stack' };
    const r = st.results.get(e.context);
    if (!e.top?.object3d) { rows.push({ ...row, error: 'model not loaded: switch the trench on in Contents' }); continue; }
    if (!r || !r.cells) { rows.push({ ...row, error: 'no ground of its own in the stack: its surface coincides with others, or nothing lies below it (no deeper model or end-of-season model)' }); continue; }
    const below = [...r.below].sort((a, b) => b[1] - a[1]);
    rows.push({ ...row, ...r, noData: 0, crossing: 0, below: undefined,
                bottom: below.slice(0, 3).map(([id, sh]) => `${nameOf.get(id) || id} ${Math.round(sh * 100)}%`).join(' + ') + (below.length > 3 ? ' + …' : '') });
  }
  const sum = [...st.results.values()].reduce((a, r) => a + r.volume, 0);
  volStackNote = `Stacked: ${surfaces.length} surfaces (${entries.length} ${TW.context} model${entries.length === 1 ? '' : 's'}${bases.length ? `, ${bases.length} base` : ', no end-of-season base'}), grid ${(st.cell * 100).toFixed(1)} cm. `
    + `All ${TW.contexts} ${fmtM3(sum)} m³ + unassigned ${fmtM3(st.unassigned)} m³ + thinner than ${Math.round(tol * 1000)} mm ${fmtM3(st.unresolved)} m³ = ${fmtM3(st.total)} m³ between the highest and lowest surface.`
    + (notLoaded.length ? ` Not loaded, left out: ${TW.context} ${notLoaded.join(', ')}.` : '');
  return rows;
}
let volStackNote = '';
document.querySelectorAll('input[name=vol-method]').forEach(r => r.addEventListener('change', () => {
  $('vol-tol-row').hidden = document.querySelector('input[name=vol-method]:checked').value !== 'stack';
}));

async function runVolume() {
  const method = document.querySelector('input[name=vol-method]:checked').value, cell = +$('vol-cell').value;
  const t = $('vol-trench').value, which = $('vol-context').value;
  try { await volRelLoad(t); } catch { volRelCache.set(t, { down: new Map(), n: 0 }); }   // no relationships: only model names are used
  const m = volContexts().get(t);
  if (!m) { $('vol-msg').textContent = `No models with ${T.aContext} to measure.`; return; }
  let cut = null;
  if ($('vol-walls').checked) { try { cut = await volCutPolys(); } catch (err) { $('vol-msg').textContent = err.message; return; } }
  if (method === 'stack') {
    $('vol-go').disabled = true; $('vol-msg').textContent = '';
    try {
      volResults = await volumeStack(t, m, which, cell, cut);
      volStatRows = null; $('vs-table').innerHTML = ''; $('vs-csv').disabled = true; $('vs-legend').textContent = '';
      fillColorOptions(); $('vs-color').value = 'ctx';
      drawVolumeSolids(); renderVolumeTable();
      $('vol-msg').textContent = volStackNote;
      const ok = volResults.filter(r => !r.error);
      setMsg(`Stacked volumes: ${ok.length} ${ok.length === 1 ? T.context : T.contexts} (${fmtM3(ok.reduce((s2, r) => s2 + r.volume, 0))} m³)`);
      logChange('volumes (stacked)', `trench ${t}: ${ok.length} ${T.contexts}`);
    } catch (err) { $('vol-msg').textContent = err.message; }
    $('vol-go').disabled = false;
    return;
  }
  const list = which === '*' ? [...m.values()].sort((a, b) => volSort(a.context, b.context)) : [m.get(which)].filter(Boolean);
  $('vol-go').disabled = true; $('vol-msg').textContent = '';
  try {
    const polys = method === 'polygon' ? await volPolygons() : null;
    volResults = [];
    let i = 0;
    const VT = tasks.start('Calculating volumes', { cancel: list.length > 1 });
    for (const e of list) {
      if (VT.cancelled) break;
      setMsg(`Volume ${++i}/${list.length}: ${T.context} ${e.context}…`);
      VT.set((i - 1) / list.length, `${T.Context} ${e.context} (${i} of ${list.length})`); await VT.tick(true);
      try { volResults.push(volumeOf(e, method, polys, cell, cut)); }
      catch (err) { volResults.push({ context: e.context, trench: e.trench, top: e.top?.name || '', bottom: '', error: err.message }); }
    }
    VT.cancelled ? VT.fail(`Stopped after ${volResults.length} of ${list.length} ${T.contexts}`) : VT.done();
    volStatRows = null; $('vs-table').innerHTML = ''; $('vs-csv').disabled = true; $('vs-legend').textContent = '';
    fillColorOptions(); $('vs-color').value = 'ctx';
    drawVolumeSolids();
    renderVolumeTable();
    const ok = volResults.filter(r => !r.error);
    setMsg(`Volume: ${ok.length} of ${list.length} ${list.length === 1 ? T.context : T.contexts} calculated (${fmtM3(ok.reduce((s, r) => s + r.volume, 0))} m³)`);
  } catch (err) { $('vol-msg').textContent = err.message; }
  $('vol-go').disabled = false;
}
$('vol-go').onclick = runVolume;

function clearVolumeSolids() {
  for (const o of [...volGroup.children]) { volGroup.remove(o); o.geometry.dispose(); o.material.dispose(); }
  for (const o of [...volWalls.children]) { volWalls.remove(o); o.geometry.dispose(); o.material.dispose(); }
}
function drawVolumeSolids() {
  clearVolumeSolids();
  volResults.filter(r => !r.error && r.positions.length).forEach((r, i) => {
    r.color = r.baseColor = PALETTE[i % PALETTE.length];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(r.positions, 3));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: r.color, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
    mesh.userData.volContext = `${r.trench}/${r.context}`;
    volGroup.add(mesh);
  });
  // walls cut out of the solids: the same ground, hatched in dark stripes so the stone reads differently from the deposit
  volResults.filter(r => !r.error && r.wallPositions?.length).forEach(r => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(r.wallPositions, 3));
    const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, side: THREE.DoubleSide, uniforms: { c: { value: new THREE.Color('#3b2f2f') } },
      vertexShader: 'varying vec3 w; void main() { w = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }',
      fragmentShader: 'uniform vec3 c; varying vec3 w; void main() { if (fract((w.x + w.y + w.z) * 12.0) > 0.45) discard; gl_FragColor = vec4(c, 0.95); }' }));
    mesh.userData.volWall = `${r.trench}/${r.context}`;
    mesh.raycast = () => {};
    volWalls.add(mesh);
  });
  volGroup.visible = volWalls.visible = $('vol-show').checked;
  updateVolumeLabels();
  requestRender();
}
/** One label per solid: context number and volume, above the middle of its top surface. */
function volText(r) { return `${T.Context} ${r.context} · ${fmtM3(r.volume)} m³`; }
function updateVolumeLabels() {
  const items = [];
  if (volResults.length) for (const m of volGroup.children) {
    const r = volResults.find(x => `${x.trench}/${x.context}` === m.userData.volContext);
    if (!r) continue;
    items.push(labelItem(`vol:${m.userData.volContext}`, solidAnchor(m.geometry.attributes.position.array), volText(r), 'section'));
  }
  if (items.length) labels.set('volumes', items, $('vol-label').checked && volGroup.visible); else labels.remove('volumes');
  requestRender();
}
$('vol-show').onchange = () => { volGroup.visible = volWalls.visible = $('vol-show').checked; updateVolumeLabels(); if (project?.section) restoreOverlays(); requestRender(); };
$('vol-label').onchange = () => updateVolumeLabels();
$('vol-label-reset').onclick = () => resetSolidLabels('vol:');
$('vol-clear').onclick = () => { clearVolumeSolids(); labels.remove('volumes'); volResults = []; $('vol-table').innerHTML = ''; $('vol-csv').disabled = true; $('vol-save').disabled = true; $('vs-table').innerHTML = ''; $('vs-legend').textContent = ''; volStatRows = null; fillColorOptions(); $('vs-csv').disabled = true; $('vs-go').disabled = true; requestRender(); };

const volSwatch = (r) => `<span class="vol-sw" style="background:${r.color || 'transparent'}"></span>`;
function renderVolumeTable() {
  const ok = volResults.filter(r => !r.error);
  const tot = ok.reduce((s, r) => s + r.volume, 0), area = ok.reduce((s, r) => s + r.area, 0);
  $('vol-table').innerHTML = `<table class="al-table"><tr><th>${T.Context}</th><th>Area m²</th><th>Mean thickness cm</th><th>Volume m³</th><th>Volume cm³</th></tr>` +
    volResults.map(r => r.error
      ? `<tr><td>${esc(r.context)}</td><td colspan="4" class="muted">${esc(r.error)}</td></tr>`
      : `<tr title="${esc(`top: ${r.top} · closing: ${r.bottom} (${r.closing}) · grid ${(r.cell * 100).toFixed(1)} cm`)}"><td class="nowrap">${volSwatch(r)}${esc(r.context)}</td><td>${r.area.toFixed(2)}</td><td>${(r.meanThickness * 100).toFixed(1)}</td>
          <td>${fmtM3(r.volume)}</td><td>${fmtCm3(r.volume)}</td></tr>
        ${r.wallArea > 0 ? `<tr><td></td><td colspan="4" class="muted small">Walls cut out (structure polygons, drawn hatched): ${fmtM3(r.wallVolume)} m³ over ${r.wallArea.toFixed(2)} m², not counted above.</td></tr>` : ''}
        ${r.noData > 0.05 || r.crossing > 0.05 || r.closing !== 'model name' ? `<tr><td></td><td colspan="4" class="muted small">${r.closing !== 'model name' ? `Closing surface from the ${esc(r.closing)}. ` : ''}${r.noData > 0.05 ? `${Math.round(r.noData * 100)}% of the outline has no surface under it. ` : ''}${r.crossing > 0.05 ? `${Math.round(r.crossing * 100)}% of it: the closing surface is above the opening one (counted as 0).` : ''}</td></tr>` : ''}`).join('') +
    (ok.length > 1 ? `<tr class="total"><td><b>Total (${ok.length})</b></td><td><b>${area.toFixed(2)}</b></td><td></td><td><b>${fmtM3(tot)}</b></td><td><b>${fmtCm3(tot)}</b></td></tr>` : '') + '</table>';
  $('vol-csv').disabled = !ok.length; $('vol-save').disabled = !ok.some(r => r.positions?.length);
  volStatsButtons();
}

// --- Statistics per volume: finds (from the Bulk finds sources) divided by each context's volume ---
let volStatSpecs = [], volStatRows = null;
const volStatLabel = (sp) => `${sp.label}: ${sp.measure === 'count' ? 'records' : sp.measure.slice(4)}${sp.category ? ` by ${sp.category}` : ''}`;
function volStatFill() {
  const sel = $('vs-source'); if (!sel) return;
  $('vs-divex').value = (project?.divExclude || []).join(', ');
  const keep = sel.value;
  sel.innerHTML = bulkSources.length ? bulkSources.filter(b => !b.error).map(b => `<option value="${esc(b.name)}">${esc(String(b.label).replace(/^Bag totals:\s*/i, 'Bags: '))}</option>`).join('')
    : '<option value="">(no [bulk] sources in config.toml)</option>';
  if (keep && [...sel.options].some(o => o.value === keep)) sel.value = keep;
  volStatSource();
  volStatList();
}
function volStatSource() {
  const src = bulkSources.find(b => b.name === $('vs-source').value);
  $('vs-measure').innerHTML = '<option value="count">Number of records</option>' + (src?.numeric || []).map(c => `<option value="sum:${esc(c)}">Sum of ${esc(c)}</option>`).join('');
  $('vs-measure').value = src?.measure || 'count';
  $('vs-category').innerHTML = '<option value="">(no split)</option>' + (src?.fields || []).filter(f => !/^(uuid|link|bag|created_|updated_|sherd$|piece$|find$|identifier$|description$|comment$)/i.test(f)).map(c => `<option>${esc(c)}</option>`).join('');
  $('vs-category').value = '';                       // always starts unsplit; the source's usual split is one click away
  $('vs-add').disabled = !src;
}
$('vs-source').onchange = volStatSource;
$('vs-add').onclick = () => {
  const src = bulkSources.find(b => b.name === $('vs-source').value); if (!src) return;
  const sp = { source: src.name, label: String(src.label).replace(/^Bag totals:\s*/i, ''), measure: $('vs-measure').value, category: $('vs-category').value || null };
  if (!volStatSpecs.some(x => x.source === sp.source && x.measure === sp.measure && x.category === sp.category)) volStatSpecs.push(sp);
  volStatList();
};
function volStatList() {
  $('vs-list').innerHTML = volStatSpecs.map((sp, i) => `<div class="vs-chip">${esc(volStatLabel(sp))} <button class="small-btn" data-vs-del="${i}" title="Remove">×</button></div>`).join('');
  $('vs-list').querySelectorAll('[data-vs-del]').forEach(b => b.onclick = () => { volStatSpecs.splice(+b.dataset.vsDel, 1); volStatList(); });
  volStatsButtons();
}
function volStatsButtons() { $('vs-go').disabled = !volStatSpecs.length || !volResults.some(r => !r.error); }

/** Trench as written in a context key: "Trench V", "trench v" and "V" are the same trench. */
const volTrenchKey = (t) => String(t ?? '').replace(/^\s*trench\s*/i, '').trim().toUpperCase();
/** Context key "TRENCH/label" of an ASU or context uuid, from the polygon layers. */
function volStatKeyOf(links, link) {
  const a = links.asu.get(link);
  const cu = a ? a.ctx : (links.ctx.has(link) ? link : null);
  const c = cu && links.ctx.get(cu);
  return c && c.label != null ? `${volTrenchKey(c.trench || a?.trench)}/${String(c.label).trim()}` : null;
}
async function runVolStats(links0) {
  $('vs-go').disabled = true; $('vs-msg').textContent = '';
  try {
    const links = links0 || (bulkLinkCache = await bulkLinks());
    volStatRows = [];
    for (const sp of volStatSpecs) {
      setMsg(`Statistics: ${volStatLabel(sp)}…`);
      const rows = await api.bulk(sp.source, sp.measure, sp.category);
      const by = new Map();                      // context key -> { total, cats }
      let unplaced = 0;
      for (const r of rows) {
        const k = volStatKeyOf(links, r.link);
        if (!k) { unplaced += r.value; continue; }
        const t = by.get(k) || by.set(k, { total: 0, cats: new Map() }).get(k);
        t.total += r.value;
        const c = r.category ?? '(none)'; t.cats.set(c, (t.cats.get(c) || 0) + r.value);
      }
      const catTot = new Map();
      for (const t of by.values()) for (const [c, v] of t.cats) catTot.set(c, (catTot.get(c) || 0) + v);
      // only the contexts of this trench count towards the ranking of categories
      const allCats = [...catTot.entries()].sort((x, y) => y[1] - x[1]).map(([c]) => c);
      // where the source's numbers went (shown under the table when a column is all zero)
      const here = new Set(volResults.filter(r => !r.error).map(r => `${volTrenchKey(r.trench)}/${String(r.context).trim()}`));
      let inHere = 0, elsewhere = 0; for (const [k, t] of by) (here.has(k) ? (inHere += t.total) : (elsewhere += t.total));
      const labelsHere = new Set([...here].map(k => k.split('/').slice(1).join('/'))), perTrench = new Map(), near = [];
      for (const [k, t] of by) { const tr = k.split('/')[0]; perTrench.set(tr, (perTrench.get(tr) || 0) + t.total); if (!here.has(k) && labelsHere.has(k.split('/').slice(1).join('/'))) near.push([k, t.total]); }
      const trHere = [...new Set([...here].map(k => k.split('/')[0]))];
      volStatRows.push({ sp, by, cats: allCats.slice(0, 6), allCats, unplaced, diag: { rows: rows.length, inHere, elsewhere, trHere, trenches: [...perTrench].sort((a, b) => b[1] - a[1]).slice(0, 8), near: near.sort((a, b) => b[1] - a[1]).slice(0, 8) } });
    }
    fillColorOptions(); fillCoverage(); renderVolStats();
    setMsg('Statistics calculated');
  } catch (err) { $('vs-msg').textContent = err.message; }
  volStatsButtons();
}
$('vs-go').onclick = () => runVolStats();
const fmtN = (v, d = 1) => v.toLocaleString('en', { maximumFractionDigits: d });
/** Coverage column: statistic A (its total or one category) as % of statistic B, per context. */
function volCovPart(v) { const [i, ...c] = String(v || '').split('|'); const st = volStatRows?.[+i]; return v !== '' && st ? { st, cat: c.length ? c.join('|') : null } : null; }
function volCovValue(part, key) { const e = part.st.by.get(key); return !e ? 0 : part.cat == null ? e.total : (e.cats.get(part.cat) ?? 0); }
const volCovName = (part) => `${part.st.sp.label}${part.cat != null ? `: ${part.cat}` : ''}`;
function fillCoverage() {
  const rows = volStatRows || [], show = rows.length >= 2 || rows.some(st => st.sp.category);
  $('vs-cov-row').hidden = !show;
  const opts = '<option value="">(none)</option>' + rows.map((st, i) => `<option value="${i}">${esc(volStatLabel(st.sp))}: total</option>`
    + (st.sp.category ? st.allCats.slice(0, 30).map(c => `<option value="${i}|${esc(c)}">${esc(st.sp.label)}: ${esc(c)}</option>`).join('') : '')).join('');
  for (const id of ['vs-cov-num', 'vs-cov-den']) { const sel = $(id), keep = sel.value; sel.innerHTML = opts; if ([...sel.options].some(o => o.value === keep)) sel.value = keep; }
}
$('vs-cov-num').onchange = $('vs-cov-den').onchange = () => { if (volStatRows) renderVolStats(); };
$('vs-divex').onchange = () => {
  if (!project) return;
  project.divExclude = $('vs-divex').value.split(',').map(x => x.trim()).filter(Boolean); markDirty();
  if (volStatRows) { recolorSolids(); }
  for (const b of project.bulk || []) if (b.shade?.startsWith('div:')) buildBulk(b, false).then(renderBulkList);
};
function volStatTable() {
  const ok = volResults.filter(r => !r.error);
  const rows = ok.map(r => ({ r, key: `${volTrenchKey(r.trench)}/${String(r.context).trim()}` }));
  const head1 = [T.Context, 'Volume m³'], head2 = ['', ''], body = rows.map(x => [`${volSwatch(x.r)}${esc(x.r.context)}`, fmtM3(x.r.volume)]);
  const totV = ok.reduce((s, r) => s + r.volume, 0), foot = ['<b>Total</b>', `<b>${fmtM3(totV)}</b>`];
  const csvHead = ['trench', 'context', 'volume_m3'], csvRows = rows.map(x => [x.r.trench, x.r.context, x.r.volume.toFixed(5)]);
  for (const st of volStatRows) {
    const name = volStatLabel(st.sp), isW = /weight|gram/i.test(st.sp.measure + st.sp.label);
    const unit = st.sp.measure === 'count' ? 'n' : st.sp.measure.slice(4);
    const div = !!st.sp.category;                       // a split statistic also gets its diversity
    head1.push(name, '', ...st.cats.map(c => '')); head2.push(`total ${unit}`, `${unit} / m³`, ...st.cats.map(c => `${c} / m³`), ...(div ? ['kinds', 'Shannon H′', 'Simpson'] : []));
    csvHead.push(`${name} total`, `${name} per_m3`, ...st.cats.map(c => `${name} ${c} per_m3`), ...(div ? [`${name} richness`, `${name} shannon`, `${name} simpson`, `${name} evenness`, `${name} n_named`] : []));
    const allC = new Map();
    let sumT = 0; const sumC = st.cats.map(() => 0);
    rows.forEach((x, i) => {
      const t = st.by.get(x.key), tot = t?.total ?? 0, v = x.r.volume;
      sumT += tot; st.cats.forEach((c, j) => { sumC[j] += t?.cats.get(c) ?? 0; });
      const d = (n) => v > 0 ? fmtN(n / v) : '–';
      const dv = div ? diversityOf(t?.cats || []) : null, f2 = (x) => x == null ? '–' : x.toFixed(2);
      if (div && t) for (const [c, n] of t.cats) allC.set(c, (allC.get(c) || 0) + n);
      const small = dv && dv.n > 0 && dv.n < DIV_SMALL ? '<span class="muted" title="Small sample: under 30 counted">*</span>' : '';
      body[i].push(fmtN(tot, 1), d(tot), ...st.cats.map(c => d(t?.cats.get(c) ?? 0)), ...(div ? [dv.S ? `${dv.S}${small}` : '–', f2(dv.H), f2(dv.D)] : []));
      csvRows[i].push(tot, v > 0 ? (tot / v).toFixed(3) : '', ...st.cats.map(c => v > 0 ? ((t?.cats.get(c) ?? 0) / v).toFixed(3) : ''),
        ...(div ? [dv.S, dv.H?.toFixed(4) ?? '', dv.D?.toFixed(4) ?? '', dv.J?.toFixed(4) ?? '', dv.n] : []));
    });
    const dvA = div ? diversityOf(allC) : null;
    foot.push(`<b>${fmtN(sumT, 1)}</b>`, `<b>${totV > 0 ? fmtN(sumT / totV) : '–'}</b>`, ...sumC.map(c => `<b>${totV > 0 ? fmtN(c / totV) : '–'}</b>`),
      ...(div ? [`<b>${dvA.S || '–'}</b>`, `<b>${dvA.H == null ? '–' : dvA.H.toFixed(2)}</b>`, `<b>${dvA.D == null ? '–' : dvA.D.toFixed(2)}</b>`] : []));
  }
  const num = volCovPart($('vs-cov-num').value), den = volCovPart($('vs-cov-den').value);
  if (num && den) {
    const pc = (a, b) => b > 0 ? 100 * a / b : null, f = (x) => x == null ? '–' : `${x.toFixed(0)}%`;
    head1.push('cov'); head2.push(`${volCovName(num)} as % of ${volCovName(den)}`); csvHead.push(`${volCovName(num)} pct_of ${volCovName(den)}`);
    let A = 0, B = 0;
    rows.forEach((x, i) => { const a = volCovValue(num, x.key), b = volCovValue(den, x.key); A += a; B += b; body[i].push(f(pc(a, b))); csvRows[i].push(pc(a, b)?.toFixed(1) ?? ''); });
    foot.push(`<b>${f(pc(A, B))}</b>`);
  }
  return { head1, head2, body, foot, csvHead, csvRows, cov: !!(num && den) };
}
function renderVolStats() {
  const t = volStatTable();
  // group header: a source name spans its columns
  let g = '<tr><th></th><th></th>';
  for (const st of volStatRows) g += `<th colspan="${2 + st.cats.length + (st.sp.category ? 3 : 0)}" class="vs-group">${esc(volStatLabel(st.sp))}</th>`;
  if (t.cov) g += '<th class="vs-group">Coverage</th>';
  g += '</tr>';
  $('vs-table').innerHTML = `<table class="al-table vs-tab">${g}<tr>${t.head2.map((h, i) => `<th>${i < 2 ? [T.Context, 'Volume m³'][i] : esc(h)}</th>`).join('')}</tr>` +
    t.body.map(r => `<tr>${r.map((c, i) => `<td${i ? '' : ' class="nowrap"'}>${c}</td>`).join('')}</tr>`).join('') +
    `<tr class="total">${t.foot.map(c => `<td>${c}</td>`).join('')}</tr></table>` +
    (volStatRows.some(st => st.sp.category) ? `<div class="muted small">Diversity of the split (kinds = how many are present; Shannon H′ = −Σ p ln p; Simpson = 1 − Σ p², the chance two picked at random differ). They rise with sample size: compare ${T.contexts} with similar totals; * = under ${DIV_SMALL} counted. "(none)"${project.divExclude?.length ? ` and ${esc(project.divExclude.join(', '))}` : ''} left out. To colour the solids by one kind or by diversity, use "Colour the solids by".</div>` : '') +
    volStatRows.filter(st => st.diag && !(st.diag.inHere > 0)).map(st => `<div class="error small">${esc(volStatLabel(st.sp))}: nothing in these ${T.contexts}. ${
      !st.diag.rows ? 'The source returned no rows at all (check its SQL in config.toml).'
      : `The source has ${fmtN(st.diag.elsewhere, 0)} in other ${T.contexts} and ${fmtN(st.unplaced, 0)} not linked to any ${T.context} or ${T.unit}${st.diag.elsewhere > 0 ? `: so the source works, and these ${T.contexts} have none recorded in it (or their ${T.bags} are linked to another ` + T.unit + ` / ${T.context})` : ': its "link" values match no ' + T.unit + ` or ${T.context} polygon`}.`}
      <br>Looked for trench ${esc((st.diag.trHere || []).join(', ') || '?')}. The source's counts sit in trench${(st.diag.trenches || []).length === 1 ? '' : 'es'}: ${esc((st.diag.trenches || []).map(([t, n]) => `${t || '(none)'} ${fmtN(n, 0)}`).join(', ') || 'none')}.${(st.diag.near || []).length ? ` The same ${T.context} numbers do have counts under another trench: ${esc(st.diag.near.map(([k, n]) => `${k} ${fmtN(n, 0)}`).join(', '))}: if that is the right trench, check the trench of those ${T.contexts} in the database.` : ''}</div>`).join('') +
    volStatRows.filter(st => st.unplaced > 0).map(st => `<div class="muted small">${esc(volStatLabel(st.sp))}: ${fmtN(st.unplaced, 0)} not placed in any ${T.context} (no ${T.unit} or ${T.context} link).</div>`).join('');
  $('vs-csv').disabled = false;
}
$('vs-csv').onclick = () => {
  const t = volStatTable();
  const csv = [t.csvHead, ...t.csvRows].map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `volume_statistics_${$('vol-trench').value || 'trench'}.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast?.('Statistics downloaded as CSV');
};


// --- Colour the solids by a statistic (amount per m³ or total of what was counted) ---
for (const name of Object.keys(RAMPS)) $('vs-ramp').insertAdjacentHTML('beforeend', `<option>${esc(name)}</option>`);
function fillColorOptions() {
  const sel = $('vs-color'), keep = sel.value;
  sel.innerHTML = `<option value="ctx">${T.Context} (a colour each)</option>` + (volStatRows || []).map((st, i) =>
    `<option value="${i}:per">${esc(volStatLabel(st.sp))}: per m³</option><option value="${i}:tot">${esc(volStatLabel(st.sp))}: total</option>`
    + (st.sp.category ? `<optgroup label="${esc(st.sp.label)}: diversity of ${esc(st.sp.category)}">${Object.entries(DIV_LABEL).map(([k, l]) => `<option value="${i}:div:${k}">${esc(l)}</option>`).join('')}</optgroup>
       <optgroup label="${esc(st.sp.label)}: one ${esc(st.sp.category)} only (per m³)">${st.allCats.slice(0, 40).map(c => `<option value="${i}:cat:${esc(c)}">${esc(c)} per m³</option>`).join('')}</optgroup>` : '')).join('');
  const okR = volResults.filter(r => !r.error);
  withCtxRecords(okR, fillColorOptions);                                   // loads the context columns, then offers them
  const fl = ctxFieldsOf(okR);
  if (fl.length) sel.insertAdjacentHTML('beforeend', `<optgroup label="${T.Context} column (any column of the ${T.context})">${fl.map(f => `<option value="c:${esc(f)}">${esc(f)}</option>`).join('')}</optgroup>`);
  if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
}
let volLegend = null;                    // the Volume tool's current colouring, for the layout legend
function recolorSolids() {
  const mode = $('vs-color').value, legend = $('vs-legend');
  const ok = volResults.filter(r => !r.error && r.baseColor);
  let note = '';
  volLegend = null;
  if (mode.startsWith('c:')) {                                              // any column of the context
    const f = mode.slice(2), r = colourBy(ok, x => ctxRecOf(x.trench, x.context)?.[f], { ramp: $('vs-ramp').value, nClasses: 5, field: f });
    ok.forEach(x => { x.color = r.colors.get(x); });
    volLegend = { title: `${T.Context} column: ${f}`, items: r.legend.map(({ color, label }) => ({ color, label })) };
    legend.innerHTML = `<div><b>${esc(f)}</b></div>` + r.legend.map(c => `<div><span class="vol-sw" style="background:${c.color}"></span>${esc(c.label)}</div>`).join('');
  } else if (mode === 'ctx' || !volStatRows) { ok.forEach(r => { r.color = r.baseColor; }); legend.innerHTML = ''; }
  else {
    const [i, kind] = mode.split(':'), arg = mode.split(':').slice(2).join(':'), st = volStatRows[+i];
    const val = (r) => {
      const e = st.by.get(`${volTrenchKey(r.trench)}/${String(r.context).trim()}`), t = e?.total ?? 0;
      if (kind === 'div') { const d = e ? diversityOf(e.cats) : null; return d?.S ? d[arg] : null; }
      if (kind === 'cat') return r.volume > 0 ? (e?.cats.get(arg) ?? 0) / r.volume : null;
      return kind === 'per' ? (r.volume > 0 ? t / r.volume : null) : t;
    };
    const vals = ok.map(val).filter(v => v != null).sort((a, b) => a - b);
    const classes = graduatedClasses(vals, Math.min(5, Math.max(2, vals.length)), 'equal', $('vs-ramp').value);
    const colorFor = (v) => { if (v == null) return '#9ca3af'; for (let k = 0; k < classes.length; k++) if (v >= classes[k].min && (v < classes[k].max || k === classes.length - 1)) return classes[k].color; return '#9ca3af'; };
    ok.forEach(r => { r.color = colorFor(val(r)); });
    const u0 = st.sp.measure === 'count' ? 'n' : st.sp.measure.slice(4);
    const unit = kind === 'div' ? `${DIV_LABEL[arg]} of ${st.sp.category}` : kind === 'cat' ? `${arg}: ${u0} per m³` : kind === 'per' ? `${u0} per m³` : u0;
    volLegend = { title: `${volStatLabel(st.sp)}: ${unit}`, items: classes.map(c => ({ color: c.color, label: c.label })) };
    legend.innerHTML = `<div><b>${esc(volStatLabel(st.sp))}: ${esc(unit)}</b></div>` + classes.map(c => `<div><span class="vol-sw" style="background:${c.color}"></span>${esc(c.label)}</div>`).join('') +
      (ok.some(r => val(r) == null) ? `<div><span class="vol-sw" style="background:#9ca3af"></span>${kind === 'div' ? 'none counted' : 'no volume'}</div>` : '');
  }
  for (const m of volGroup.children) {
    const r = volResults.find(x => `${x.trench}/${x.context}` === m.userData.volContext);
    if (r?.color) m.material.color.set(r.color);
  }
  renderVolumeTable(); if (volStatRows) renderVolStats();
  requestRender();
}
$('vs-color').onchange = recolorSolids; $('vs-ramp').onchange = () => { if ($('vs-color').value !== 'ctx') recolorSolids(); };

/** The point inside a solid nearest its middle, halfway through its thickness (the label sits there; drag it to
 *  move it, a leader line then joins it to this point, as in Sections). */
function solidAnchor(pos) {
  let sx = 0, sy = 0, n = pos.length / 3;
  for (let i = 0; i < pos.length; i += 3) { sx += pos[i]; sy += pos[i + 1]; }
  sx /= n; sy /= n;
  let best = Infinity, bi = 0;
  for (let i = 0; i < pos.length; i += 3) { const d = (pos[i] - sx) ** 2 + (pos[i + 1] - sy) ** 2; if (d < best) { best = d; bi = i; } }
  // halfway between its top and bottom surface at that spot: inside the solid itself, so a stack of
  // contexts keeps its labels apart and each one belongs visibly to its own solid
  let zt = -Infinity, zb = Infinity;
  for (let i = 0; i < pos.length; i += 3) if (Math.abs(pos[i] - pos[bi]) < 0.03 && Math.abs(pos[i + 1] - pos[bi + 1]) < 0.03) { zt = Math.max(zt, pos[i + 2]); zb = Math.min(zb, pos[i + 2]); }
  return new THREE.Vector3(pos[bi], pos[bi + 1], (zt + zb) / 2);
}

// --- Saved solids: a layer in Contents (Database layers), with its own symbology ---
const solidRT = new Map();             // id -> { group, geoms: Map(key -> Float32Array), missing }
const solidLayers = () => (project.solidLayers ||= []);
const solidKey = (it) => `${it.trench}/${it.context}`;
const gzip = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
const gunzip = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

/** For a saved solids layer: one more value per split statistic for each diversity index (plain
 *  numbers, no "per m³") and for each of its 12 commonest kinds (totals, so per m³ works too). */
function volExtraStats(rows) {
  const out = [];
  rows.forEach(st => {
    if (!st.sp.category || !st.allCats) return;
    const u = st.sp.measure === 'count' ? 'n' : st.sp.measure.slice(4);
    for (const k of Object.keys(DIV_LABEL)) out.push({ def: { label: `${st.sp.label}: ${DIV_LABEL[k]} of ${st.sp.category}`, unit: '', plain: true },
      value: (key) => { const e = st.by.get(key), d = e ? diversityOf(e.cats) : null; return d?.S ? d[k] : null; } });
    for (const c of st.allCats.slice(0, 12)) out.push({ def: { label: `${st.sp.label}: ${st.sp.category} = ${c}`, unit: u }, value: (key) => st.by.get(key)?.cats.get(c) ?? 0 });
  });
  return out;
}
async function saveSolidLayer() {
  const ok = volResults.filter(r => !r.error && r.positions?.length);
  if (!ok.length) { setMsg('Calculate volumes first.'); return; }
  const tr = ok[0].trench;
  const name = window.prompt('Name of the solids layer', `Volumes trench ${tr} (${ok.length} ${ok.length > 1 ? T.contexts : T.context})`);
  if (!name || !name.trim()) return;
  const id = `sl${Date.now().toString(36)}`;
  const rows = volStatRows || [];
  const layer = {
    id, name: name.trim(), at: new Date().toISOString(), visible: true, opacity: 0.8, labels: true,
    colorBy: $('vs-color').value && $('vs-color').value !== 'ctx' ? $('vs-color').value : 'ctx', ramp: $('vs-ramp').value || 'Yellow-red', nClasses: 5,
    stats: rows.map(st => ({ label: volStatLabel(st.sp), unit: st.sp.measure === 'count' ? 'n' : st.sp.measure.slice(4) }))
      .concat(volExtraStats(rows).map(x => x.def)),
    items: ok.map(r => ({ trench: r.trench, context: r.context, method: r.method, top: r.top, bottom: r.bottom, closing: r.closing, volume: r.volume, area: r.area,
      meanThickness: r.meanThickness, cell: r.cell, noData: r.noData, crossing: r.crossing, baseColor: r.baseColor || PALETTE[0], n: r.positions.length,
      values: rows.map(st => st.by.get(`${volTrenchKey(r.trench)}/${String(r.context).trim()}`)?.total ?? 0)
        .concat(volExtraStats(rows).map(x => x.value(`${volTrenchKey(r.trench)}/${String(r.context).trim()}`))) })),
    file: null,
  };
  const geoms = new Map(ok.map(r => [solidKey(r), r.positions]));
  solidRT.set(id, { geoms });
  const total = ok.reduce((n, r) => n + r.positions.length, 0), all = new Float32Array(total);
  let off = 0; for (const r of ok) { all.set(r.positions, off); off += r.positions.length; }
  let note = '';
  if (folder?.canWrite) {
    try { await writeSidecar(folder.root, 'solids', `${id}.bin.gz`, await gzip(new Uint8Array(all.buffer))); layer.file = `solids/${id}.bin.gz`; }
    catch (e) { note = ` (the geometry could not be written to the project folder: ${e.message})`; }
  } else note = ' (no project folder with write access: the geometry is kept only while this page is open)';
  solidLayers().push(layer);
  markDirty();
  clearVolumeSolids(); labels.remove('volumes');
  await buildSolidLayer(layer);
  renderSolids(); requestRender();
  setMsg(`Saved solids layer "${layer.name}"${note}`);
}
$('vol-save').onclick = saveSolidLayer;

async function buildSolidLayer(layer) {
  disposeSolid(layer.id);
  if (!manager.origin) return;
  const rt = solidRT.get(layer.id) || {}; solidRT.set(layer.id, rt);
  if (!rt.geoms) {
    rt.geoms = new Map();
    try {
      if (!layer.file || !folder?.root) throw new Error('no file');
      const f32 = new Float32Array((await gunzip(await readSidecar(folder.root, layer.file))).buffer);
      let off = 0; for (const it of layer.items) { rt.geoms.set(solidKey(it), f32.slice(off, off + it.n)); off += it.n; }
    } catch (e) { rt.missing = layer.file ? `geometry file ${layer.file} not found or unreadable` : 'geometry was not saved to a file'; }
  }
  const group = new THREE.Group(); group.userData.kind = 'solidlayer'; group.userData.solidLayer = layer.id;
  for (const it of layer.items) {
    const pos = rt.geoms.get(solidKey(it)); if (!pos) continue;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: it.baseColor, transparent: true, opacity: layer.opacity, side: THREE.DoubleSide }));
    mesh.userData.solidItem = solidKey(it); mesh.userData.solidLayer = layer.id;
    group.add(mesh);
  }
  group.visible = layer.visible;
  overlay.add(group); rt.group = group;
  applySolidStyle(layer, false);
}
function disposeSolid(id) {
  const rt = solidRT.get(id);
  if (rt?.group) { overlay.remove(rt.group); rt.group.children.forEach(m => { m.geometry.dispose(); m.material.dispose(); }); rt.group = null; }
  labels.remove(`solids:${id}`);
}
function buildAllSolids() {
  for (const id of [...solidRT.keys()]) { disposeSolid(id); }
  solidRT.clear();
  if (!project?.solidLayers?.length || !manager.origin) { renderSolids(); return; }
  Promise.all(project.solidLayers.map(l => buildSolidLayer(l))).then(() => { renderSolids(); if (project.section) restoreOverlays(); requestRender(); });
}

function solidValue(layer, it, mode) {
  if (mode === 'v:volume') return it.volume;
  if (mode === 'v:thickness') return it.meanThickness * 100;
  if (mode === 'v:area') return it.area;
  const [i, kind] = mode.split(':'), tot = it.values?.[+i];
  if (kind === 'val') return tot ?? null;
  return kind === 'per' ? (it.volume > 0 ? (tot ?? 0) / it.volume : null) : (tot ?? 0);
}
function solidModes(layer) {
  return [['ctx', `${T.Context} (a colour each)`], ['v:volume', 'Volume m³'], ['v:thickness', 'Mean thickness cm'], ['v:area', 'Area m²']]
    .concat(layer.stats.flatMap((s, i) => s.plain ? [[`${i}:val`, s.label]] : [[`${i}:per`, `${s.label}: ${s.unit} per m³`], [`${i}:tot`, `${s.label}: total ${s.unit}`]]))
    .concat(ctxFieldsOf(layer.items).map(f => [`c:${f}`, `${T.Context} column: ${f}`]));
}
// --- Colour by ANY column of the context (type, phase, status, soil chemistry ...): solids are one per context ---
// The context records come from the server (/api/matrix: every column of the contexts layer), once per trench.
const ctxRecs = new Map(), ctxPending = new Map();               // TRENCH -> Map(context number -> record)
const trenchKey = (t) => String(t ?? '').toUpperCase();
function loadCtxRecords(trenches) {
  const todo = [...new Set(trenches.filter(Boolean))].filter(t => !ctxRecs.has(trenchKey(t)));
  return Promise.all(todo.map(t => {
    const k = trenchKey(t);
    if (!ctxPending.has(k)) ctxPending.set(k, api.matrix(t).then(d => d.contexts || []).catch(() => [])
      .then(cs => { ctxRecs.set(k, new Map(cs.map(c => [String(c.identifier), c]))); ctxPending.delete(k); }));
    return ctxPending.get(k);
  }));
}
/** Columns of the library tables (key = trench + context) for one context, so tables can colour solids like database columns do. */
function tableCtxRec(trench, context) {
  let out = null;
  for (const t of project?.tables || []) {
    if (t.key?.length !== 2) continue;
    const n = rowsForModelKey(t, `${trench}/${context}`)[0]; if (n === undefined) continue;
    out ||= {};
    t.columns.forEach((c, i) => { if (t.key.includes(c.name)) return; const v = t.rows[n][i]; out[c.name] = v === '' ? null : (c.type === 'integer' || c.type === 'number') && Number.isFinite(Number(String(v).replace(',', '.'))) ? Number(String(v).replace(',', '.')) : v; });
  }
  return out;
}
const ctxRecOf = (trench, context) => { const db = ctxRecs.get(trenchKey(trench))?.get(String(context)), tb = tableCtxRec(trench, context); return db || tb ? { ...(tb || {}), ...(db || {}) } : undefined; };
const ctxLoaded = (items) => items.every(it => !trenchKey(it.trench) || ctxRecs.has(trenchKey(it.trench)));
const ctxFieldsOf = (items) => fieldNames(items.map(it => ctxRecOf(it.trench, it.context)).filter(Boolean));
const ctxAsked = new Map();                // trenches being asked for -> everything waiting for the answer
/** Make sure the context records of these items are loaded, then run `then` (once per set of trenches). */
function withCtxRecords(items, then) {
  if (ctxLoaded(items)) return true;
  const ts = [...new Set(items.map(i => trenchKey(i.trench)))].sort().join('|');
  // Several things can want the same trenches at once (the colour list and a layer's symbology): each is told when the
  // one request answers. (Until 0.9.16 only the first asker was told, so the others stayed without the context columns.)
  const waiting = ctxAsked.get(ts);
  if (waiting) { if (!waiting.includes(then) && waiting.length < 12) waiting.push(then); return false; }
  ctxAsked.set(ts, [then]);
  loadCtxRecords(items.map(i => i.trench)).then(() => { const all = ctxAsked.get(ts) || []; ctxAsked.delete(ts); for (const f of all) { try { f(); } catch (e) { console.error(e); } } });
  return false;
}
/** Colour of each solid under the layer's symbology, and the legend. */
function solidColors(layer) {
  const colors = new Map();
  if (layer.colorBy?.startsWith('c:')) {                       // any column of the context
    const f = layer.colorBy.slice(2);
    if (withCtxRecords(layer.items, () => { applySolidStyle(layer, false); renderSolids(); })) {
      const r = colourBy(layer.items, it => ctxRecOf(it.trench, it.context)?.[f], { ramp: layer.ramp, nClasses: layer.nClasses || 5, field: f });
      layer.items.forEach(it => colors.set(solidKey(it), r.colors.get(it)));
      return { colors, legend: r.legend.map(({ color, label }) => ({ color, label })) };
    }
    layer.items.forEach(it => colors.set(solidKey(it), it.baseColor)); return { colors, legend: [] };
  }
  if (layer.colorBy === 'ctx' || !solidModes(layer).some(([k]) => k === layer.colorBy)) { layer.items.forEach(it => colors.set(solidKey(it), it.baseColor)); return { colors, legend: [] }; }
  const vals = layer.items.map(it => solidValue(layer, it, layer.colorBy)).filter(v => v != null).sort((a, b) => a - b);
  const classes = graduatedClasses(vals, Math.min(layer.nClasses || 5, Math.max(2, vals.length)), 'equal', layer.ramp);
  const colorFor = (v) => { if (v == null) return '#9ca3af'; for (let k = 0; k < classes.length; k++) if (v >= classes[k].min && (v < classes[k].max || k === classes.length - 1)) return classes[k].color; return '#9ca3af'; };
  layer.items.forEach(it => colors.set(solidKey(it), colorFor(solidValue(layer, it, layer.colorBy))));
  const legend = classes.map(c => ({ color: c.color, label: c.label }));
  if (layer.items.some(it => solidValue(layer, it, layer.colorBy) == null)) legend.push({ color: '#9ca3af', label: 'no volume' });
  return { colors, legend };
}
/** Apply colour, opacity, visibility and labels of a layer's symbology to its solids. */
function applySolidStyle(layer, save = true) {
  const rt = solidRT.get(layer.id); if (!rt?.group) return;
  const { colors } = solidColors(layer);
  for (const m of rt.group.children) { m.material.color.set(colors.get(m.userData.solidItem) || '#9ca3af'); m.material.opacity = layer.opacity; }
  rt.group.visible = layer.visible;
  const items = rt.group.children.map(m => {
    const it = layer.items.find(x => solidKey(x) === m.userData.solidItem);
    return it && labelItem(`solid:${layer.id}:${solidKey(it)}`, solidAnchor(m.geometry.attributes.position.array), `${T.Context} ${it.context} · ${fmtM3(it.volume)} m³`, 'section');
  }).filter(Boolean);
  labels.set(`solids:${layer.id}`, items, layer.labels && layer.visible);
  if (save) markDirty();
  requestRender();
}

/** Put the labels of the solids (temporary ones, or one saved layer) back where they belong. */
function resetSolidLabels(prefix) {
  const m = project?.labels?.moved; if (!m) return;
  let n = 0; for (const k of Object.keys(m)) if (k.startsWith(prefix)) { delete m[k]; n++; }
  if (n) markDirty();
  updateVolumeLabels();
  for (const l of project.solidLayers || []) applySolidStyle(l, false);
  setMsg(n ? `${n} label${n > 1 ? 's' : ''} put back` : 'No moved labels');
}
function solidTipHTML(layer, it) {
  let t = `<b>${T.Context} ${esc(it.context)}</b> (trench ${esc(it.trench)}) <span class="muted">· ${esc(layer.name)}</span><br>${fmtM3(it.volume)} m³ · ${fmtCm3(it.volume)} cm³<br>${it.area.toFixed(2)} m² · mean thickness ${(it.meanThickness * 100).toFixed(1)} cm`;
  layer.stats.forEach((s, i) => {
    if (i >= 12) return;                               // the tip stays short: the first statistics only
    const v = it.values?.[i];
    if (s.plain) { if (v != null) t += `<br>${esc(s.label)}: ${fmtN(v, 2)}`; return; }
    t += `<br>${esc(s.label)}: ${fmtN(v ?? 0, 1)}${it.volume > 0 ? ` (${fmtN((v ?? 0) / it.volume)} ${esc(s.unit)} per m³)` : ''}`;
  });
  return t;
}

/** Solids as an OBJ in absolute (project CRS) coordinates: one object per context, shared corners welded. */
function exportSolidsOBJ(layer) {
  const rt = solidRT.get(layer.id);
  if (!rt?.geoms?.size || !manager.origin) { setMsg(`${layer.name}: the solids' geometry is not loaded (${rt?.missing || 'nothing to export'}).`); return; }
  const [ox, oy, oz] = manager.origin;
  const out = [`# ${layer.name}: volume solids from web3dgis, coordinates in ${projCrs() ? `the project CRS (EPSG:${projCrs()})` : "the project's site grid (no coordinate system)"}, metres`], vs = [], fs = [];
  let base = 0;
  for (const it of layer.items) {
    const pos = rt.geoms.get(solidKey(it)); if (!pos) continue;
    const idx = new Map(), local = [];
    const tri = [];
    for (let i = 0; i < pos.length; i += 3) {
      const key = `${Math.round(pos[i] * 1e4)},${Math.round(pos[i + 1] * 1e4)},${Math.round(pos[i + 2] * 1e4)}`;
      let k = idx.get(key);
      if (k === undefined) { k = local.length; idx.set(key, k); local.push(`v ${(pos[i] + ox).toFixed(4)} ${(pos[i + 1] + oy).toFixed(4)} ${(pos[i + 2] + oz).toFixed(4)}`); }
      tri.push(k + 1 + base);
    }
    out.push(`o ${String(it.trench).replace(/\s+/g, '_')}_${String(it.context).replace(/\s+/g, '_')}`, ...local);
    for (let i = 0; i + 2 < tri.length; i += 3) if (tri[i] !== tri[i + 1] && tri[i + 1] !== tri[i + 2] && tri[i] !== tri[i + 2]) out.push(`f ${tri[i]} ${tri[i + 1]} ${tri[i + 2]}`);
    base += local.length;
  }
  download(`${layer.name.replace(/[^\w-]+/g, '_')}.obj`, out.join('\n') + '\n', 'text/plain');
}

/** The symbology controls of one solids layer (in Contents under the layer, and in the Symbology pane). */
function solidSymInner(layer) {
  return `<label class="block">Colour by <select data-k="colorBy">${solidModes(layer).map(([k, l]) => `<option value="${esc(k)}" ${k === layer.colorBy ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label class="block">Colour ramp <select data-k="ramp">${Object.keys(RAMPS).map(r => `<option ${r === layer.ramp ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></label>
        <label class="block">Classes <input type="number" data-k="nClasses" min="2" max="9" value="${layer.nClasses || 5}"></label>
        <label class="block">Opacity <input type="range" data-k="opacity" min="0.1" max="1" step="0.05" value="${layer.opacity}"></label>
        <label class="block"><input type="checkbox" data-k="labels" ${layer.labels ? 'checked' : ''}> Labels (drag to move; double-click to reset)</label>
        <button class="small-btn" data-reset-labels title="Put every label of this layer back at its solid">Reset label positions</button>`;
}
function bindSolidSym(root, layer, after) {
  if (!root) return;
  root.querySelectorAll('[data-k]').forEach(inp => {
    inp.onchange = inp.oninput = () => {
      const k = inp.dataset.k;
      layer[k] = inp.type === 'checkbox' ? inp.checked : inp.type === 'number' ? Math.max(2, Math.min(9, +inp.value || 5)) : inp.type === 'range' ? +inp.value : inp.value;
      applySolidStyle(layer);
      if (k !== 'opacity') after();
    };
  });
  const rb = root.querySelector('[data-reset-labels]'); if (rb) rb.onclick = () => resetSolidLabels(`solid:${layer.id}:`);
}
function renderSolids() {
  const box = $('solid-list'); if (!box) return;
  const layers = project?.solidLayers || [];
  for (const l of layers) withCtxRecords(l.items, () => renderSolids());     // so that the context columns are offered
  box.innerHTML = '';
  for (const layer of layers) {
    const rt = solidRT.get(layer.id) || {};
    const tot = layer.items.reduce((s, it) => s + it.volume, 0);
    const { legend } = solidColors(layer);
    const el = document.createElement('div'); el.className = 'qitem solid-item'; el.dataset.s = layer.id;
    el.innerHTML = `${legTwisty(layer, true)}<input type="checkbox" ${layer.visible ? 'checked' : ''} title="Show / hide">
      <span class="name">${esc(layer.name)}<br><span class="meta">Solids · ${layer.items.length} ${layer.items.length > 1 ? T.contexts : T.context} · ${fmtM3(tot)} m³${rt.missing ? ` · <span class="error">${esc(rt.missing)}</span>` : ''}</span></span>
      <button class="z" title="Zoom to these solids">${ZOOM}</button><button class="xo" title="Export these solids as an OBJ (absolute coordinates, one object per ${T.context})">OBJ</button><button class="d" title="Remove this layer">×</button>
      ${legend.length ? `<div class="solid-legend">${legend.map(c => `<div><span class="vol-sw" style="background:${c.color}"></span>${esc(c.label)}</div>`).join('')}</div>` : ''}
      <details class="solid-sym"><summary>Symbology</summary>${solidSymInner(layer)}</details>`;
    wireTwisty(el, layer, [el.querySelector('.solid-legend'), el.querySelector('.solid-sym')]);
    el.querySelector('input[type=checkbox]').onchange = (e) => { layer.visible = e.target.checked; applySolidStyle(layer); updateAnalysesHeader(); if (project.section) restoreOverlays(); };
    el.querySelector('.z').onclick = () => {
      const g = solidRT.get(layer.id)?.group; if (!g) return;
      const b = new THREE.Box3().setFromObject(g); zoomToBox(b);
    };
    el.querySelector('.xo').onclick = () => exportSolidsOBJ(layer);
    const dropSolids = () => { disposeSolid(layer.id); solidRT.delete(layer.id); project.solidLayers = project.solidLayers.filter(x => x !== layer); markDirty(); renderSolids(); updateAnalysesHeader(); requestRender(); };
    el.querySelector('.d').onclick = () => { if (window.confirm(`Remove the solids layer "${layer.name}"? (Its geometry file stays in the project folder.)`)) dropSolids(); };
    el.oncontextmenu = (e) => { e.preventDefault(); popupMenu(e, layer.name, [['zoom', 'Zoom to this analysis'], ['obj', 'Export as OBJ'], ['remove', 'Remove from project']], (a) => { if (a === 'zoom') el.querySelector('.z').click(); if (a === 'obj') exportSolidsOBJ(layer); if (a === 'remove') dropSolids(); }); };
    bindSolidSym(el.querySelector('.solid-sym'), layer, () => { const open = el.querySelector('details').open; renderSolids(); const e2 = [...$('solid-list').children].find(x => x.dataset?.s === layer.id); if (e2 && open) e2.querySelector('details').open = true; });
    box.appendChild(el);
  }
  updateAnalysesHeader();
}


// --- The Analyses group in Contents: bulk-finds layers and saved solids, switched and zoomed together ---
function bulkBox(b) {
  const rt = bulkRuntime.get(b.id);
  if (rt?.mesh) { const bx = new THREE.Box3().setFromObject(rt.mesh); if (!bx.isEmpty()) return bx; }
  const trt = rt?.target, bx = new THREE.Box3();
  if (trt?.polys) rt.perFeature?.forEach((t, fi) => { if (t) for (const poly of trt.polys[fi] || []) for (const ring of poly.rings || []) for (const c of ring) bx.expandByPoint(new THREE.Vector3(c[0], c[1], c[2] ?? 0)); });
  return bx;
}
function analysesBox(onlyVisible = true) {
  const box = new THREE.Box3();
  for (const b of project?.bulk || []) if (!onlyVisible || b.visible) { const bx = bulkBox(b); if (bx && !bx.isEmpty()) box.union(bx); }
  for (const l of project?.solidLayers || []) if (!onlyVisible || l.visible) { const g = solidRT.get(l.id)?.group; if (g) box.union(new THREE.Box3().setFromObject(g)); }
  return box;
}
function updateAnalysesHeader() {
  const bulk = project?.bulk || [], solids = project?.solidLayers || [], n = bulk.length + solids.length;
  $('an-empty').hidden = n > 0;
  $('panel-analyses').classList.toggle('empty', n === 0);
  const all = $('an-all'), on = bulk.filter(b => b.visible).length + solids.filter(l => l.visible).length;
  all.disabled = !n; all.checked = n > 0 && on === n; all.indeterminate = on > 0 && on < n;
  $('an-zoom').disabled = !n;
}
$('an-all').onchange = () => {
  const on = $('an-all').checked;
  for (const b of project?.bulk || []) { b.visible = on; const rt = bulkRuntime.get(b.id); if (rt?.mesh) rt.mesh.visible = on; }
  for (const l of project?.solidLayers || []) { l.visible = on; applySolidStyle(l, false); }
  markDirty(); renderBulkList(); renderSolids(); requestRender();
};
$('an-zoom').onclick = () => { const bx = analysesBox(true); if (bx.isEmpty()) setMsg('Nothing visible to zoom to: tick an analysis first.'); else zoomToBox(bx); };

// --- Hover: the label of the solid or model under the pointer ---
const hoverTip = document.createElement('div'); hoverTip.id = 'hover-tip'; hoverTip.hidden = true; document.body.appendChild(hoverTip);
let hoverLast = { x: 0, y: 0 };
function volTipHTML(r) {
  let t = `<b>${T.Context} ${esc(r.context)}</b> (trench ${esc(r.trench)})<br>${fmtM3(r.volume)} m³ · ${fmtCm3(r.volume)} cm³<br>${r.area.toFixed(2)} m² · mean thickness ${(r.meanThickness * 100).toFixed(1)} cm`;
  const key = `${volTrenchKey(r.trench)}/${String(r.context).trim()}`;
  for (const st of volStatRows || []) {
    const v = st.by.get(key)?.total ?? 0;
    t += `<br>${esc(volStatLabel(st.sp))}: ${fmtN(v, 1)}${r.volume > 0 ? ` (${fmtN(v / r.volume)} per m³)` : ''}`;
  }
  return t;
}
// The tip is worked out when the pointer RESTS (90 ms without moving), not while it moves:
// identifying what is under it draws the scene once more off screen and reads a pixel back
// from the graphics card, which, done 16 times a second while the mouse crossed the view,
// made the whole viewer feel slow with many or large models. The tip hides while moving.
let hoverTimer = null;
canvas.addEventListener('pointerleave', () => { clearTimeout(hoverTimer); hoverTip.hidden = true; });
canvas.addEventListener('pointerdown', () => { clearTimeout(hoverTimer); hoverTip.hidden = true; });
canvas.addEventListener('wheel', () => { clearTimeout(hoverTimer); hoverTip.hidden = true; }, { passive: true });
canvas.addEventListener('pointermove', (e) => {
  clearTimeout(hoverTimer);
  if (e.buttons || !project || !manager.origin) { hoverTip.hidden = true; return; }
  if (!hoverTip.hidden && Math.hypot(e.clientX - hoverLast.x, e.clientY - hoverLast.y) > 6) hoverTip.hidden = true;
  const ev = { clientX: e.clientX, clientY: e.clientY, buttons: 0 };
  hoverTimer = setTimeout(() => hoverAt(ev), 90);
});
function hoverAt(e) {
  // Identify mode only (not while editing, cropping, aligning…)
  if (!project || !manager.origin || alignView?.active || $('layout-dlg').open) { hoverTip.hidden = true; return; }
  hoverLast = { x: e.clientX, y: e.clientY };
  const tt = targetTipAt(e);                       // imported target points: name on hover, in any tool
  if (tt) { hoverTip.innerHTML = tt; hoverTip.hidden = false; hoverTip.style.left = Math.min(e.clientX + 14, innerWidth - 300) + 'px'; hoverTip.style.top = (e.clientY + 16) + 'px'; return; }
  if (tool !== 'select') { hoverTip.hidden = true; return; }
  const rect = canvas.getBoundingClientRect();
  let html = null;
  // calculated and saved solids first (they are drawn over the models)
  const solids = [...volGroup.children.filter(() => volGroup.visible), ...[...solidRT.values()].flatMap(rt => rt.group?.visible ? rt.group.children : [])];
  if (solids.length) {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((e.clientX - rect.left) / rect.width * 2 - 1, 1 - (e.clientY - rect.top) / rect.height * 2), camera);
    const h = ray.intersectObjects(solids, false)[0];
    if (h?.object.userData.solidLayer) {
      const layer = project.solidLayers.find(l => l.id === h.object.userData.solidLayer);
      const it = layer?.items.find(x => solidKey(x) === h.object.userData.solidItem);
      if (it) html = solidTipHTML(layer, it);
    } else if (h) {
      const r = volResults.find(x => `${x.trench}/${x.context}` === h.object.userData.volContext);
      if (r) html = volTipHTML(r);
    }
  }
  if (!html) {
    const hit = pickAt(e.clientX, e.clientY, { hover: true });
    const at = (p) => p ? `<br><span class="muted">E ${(p.x + manager.origin[0]).toFixed(2)} · N ${(p.y + manager.origin[1]).toFixed(2)} · Z ${(p.z + manager.origin[2]).toFixed(2)}</span>` : '';
    if (hit?.ikModel) {
      const m = hit.ikModel;
      html = `<b>${esc(m.name)}</b>${m.trench ? ` <span class="muted">· trench ${esc(m.trench)}</span>` : ''}<br><span class="muted">Tiled model</span>${at(hit.point)}`;
    } else if (hit?.kind === 'mesh') {
      const rec = manager.models.get(hit.mesh.userData.modelPath);
      if (rec) {
        const asu = asuKeyOf(rec), ctxN = String(rec.key || '').split('/').pop(), tr = String(rec.key || '').split('/')[0];
        const flag = [rec.hiddenByUser ? '' : '', rec.warn ? '⚠' : ''].join('');
        html = `<b>${esc(modelLabel(rec))}</b>${tr && rec.key ? ` <span class="muted">· trench ${esc(tr)}</span>` : ''}<br><span class="muted">${esc(rec.name)}</span>${at(hit.point)}`;
        // a calculated volume for this context
        const r = volResults.find(x => !x.error && !asu && String(x.trench).toUpperCase() === tr.toUpperCase() && String(x.context) === ctxN);
        if (r) html += `<br>Volume ${fmtM3(r.volume)} m³`;
      }
    } else if (hit?.kind === 'point' || hit?.kind === 'line' || hit?.kind === 'fill') {
      const rt = hit.kind === 'fill' ? [...queryRuntime.values()].find(r => r.fill === hit.object) : hit.layer;
      const q = rt && project.queries.find(x => queryRuntime.get(x.id) === rt);
      const f = hit.kind === 'point' ? hit.layer.pointFeatures?.[hit.index] : hit.kind === 'line' ? hit.layer.segFeatures?.[hit.segment] : hit.object.userData.featureOf?.(hit.faceIndex);
      if (q && f) html = `<b>${esc(featName(q, f))}</b><br><span class="muted">${esc(layerDef(q.layer)?.label || q.name)}</span>${at(hit.point)}`;
      else if (hit.kind === 'fill' && hit.object.userData.bulkId) { const b = project.bulk.find(x => x.id === hit.object.userData.bulkId); if (b) html = `<b>${esc(b.name)}</b>`; }
    }
  }
  if (!html) { hoverTip.hidden = true; return; }
  hoverTip.innerHTML = html; hoverTip.hidden = false;
  hoverTip.style.left = Math.min(e.clientX + 14, innerWidth - 300) + 'px'; hoverTip.style.top = (e.clientY + 16) + 'px';
}
canvas.addEventListener('pointerleave', () => { hoverTip.hidden = true; });
canvas.addEventListener('pointerdown', () => { hoverTip.hidden = true; }, true);
$('vol-csv').onclick = () => {
  const rows = [['trench', 'context', 'method', 'opening_model', 'closing_model', 'closing_from', 'grid_cell_m', 'area_m2', 'mean_thickness_m', 'volume_m3', 'volume_cm3', 'share_without_surface', 'share_crossing', 'wall_area_m2_cut_out', 'wall_volume_m3_cut_out']]
    .concat(volResults.filter(r => !r.error).map(r => [r.trench, r.context, r.method, r.top, r.bottom, r.closing, r.cell, r.area.toFixed(4), r.meanThickness.toFixed(4), r.volume.toFixed(5), Math.round(r.volume * 1e6), r.noData.toFixed(3), r.crossing.toFixed(3), r.wallArea != null ? r.wallArea.toFixed(4) : '', r.wallVolume != null ? r.wallVolume.toFixed(5) : '']));
  const csv = rows.map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `volumes_${$('vol-trench').value || 'trench'}.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast?.('Volumes downloaded as CSV');
};


