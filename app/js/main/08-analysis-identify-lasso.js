// ---------------------------------------------------------------------------
// Tools: identify, measure, section
// ---------------------------------------------------------------------------
let tool = 'select';
let pending = [];                       // clicked points (local) for two-click tools
document.querySelectorAll('.tool').forEach(b => b.onclick = async () => {
  if (b.dataset.tool !== 'section' && (await askCloseSection(b.textContent.trim())) === 'cancel') return;
  setTool(b.dataset.tool);
});
function setTool(t) {
  if (tool === 'crop' && t !== 'crop') cancelLasso();
  if (tool === 'rcrop' && t !== 'rcrop' && rcSt.pts.length) { rcStop(); rcMsg('Cropping cancelled.'); }
  if (tool === 'draw' && t !== 'draw') drawCancel();
  const hadPending = pending.length > 0;
  tool = t; pending = [];
  // a half-drawn section / measurement leaves its first pin: redraw so it goes with the tool
  if (hadPending && project) restoreOverlays();
  document.querySelectorAll('.tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  canvas.style.cursor = t === 'select' ? '' : 'crosshair';
  if (t === 'measure' || t === 'section') openPane('tools');
  if (t === 'draw' && currentPane !== 'draw') openPane('draw');
  if (t === 'crop' && currentPane !== 'crop') openPane('crop');
  if (t === 'lasso') { if (currentPane !== 'lasso') openPane('lasso'); else renderLassoPane(); }
  if (t === 'geomedit' && currentPane !== 'geomedit') openPane('geomedit');
  if (t !== 'geomedit') geoSelect(null);
  renderToolOptions(); renderDrawPane?.();
  if (currentPane === 'viewshed') renderViewshedPane();
  if (currentPane === 'annot') renderAnnotPane();           // the Add note button follows the tool (Esc, another tool)
}


// Layers of the project (a GeoPackage of soil readings, a points layer...) offered to the Correlations tab as tables, so nothing has to be re-imported.
const corrLayerCache = new Map();
function corrLayerTables() {
  if (!project) return [];
  const out = [];
  for (const q of project.queries || []) {
    const feats = project.localLayers?.[q.id]?.features || queryRuntime.get(q.id)?.features; if (!feats?.length) continue;
    const hit = corrLayerCache.get(q.id);
    if (hit && hit.feats === feats && hit.n === feats.length) { out.push(hit.t); continue; }
    const seen = new Set(q.local ? (q.fields || []) : []);
    for (const f of feats.slice(0, 300)) for (const k of Object.keys(f.properties || {})) seen.add(k);
    const cols = [...seen].filter(c => c && !/^_/.test(c));
    const low = new Set(cols.map(c => c.toLowerCase())), addXY = !low.has('x') && !low.has('y');
    const names = [...cols, ...(addXY ? ['x', 'y', 'z'] : [])];
    const rows = feats.map(f => {
      const g = f.geometry, ring = g?.type === 'Polygon' ? g.coordinates[0] : g?.type === 'MultiPolygon' ? g.coordinates[0]?.[0] : g?.type === 'LineString' ? g.coordinates : null;
      const c = g?.type === 'Point' ? g.coordinates : g?.type === 'MultiPoint' ? g.coordinates[0] : ring?.length ? [0, 1, 2].map(i => ring.reduce((a, p) => a + (p[i] ?? 0), 0) / ring.length) : null;
      return [...cols.map(k => f.properties?.[k] ?? ''), ...(addXY ? [c?.[0] ?? '', c?.[1] ?? '', c?.[2] ?? ''] : [])];
    });
    const t = { id: `layer:${q.id}`, name: `${q.name} (layer${q.local ? ', yours' : ''})`, local: !!q.local, source: 'layer', key: [], columns: names.map(n => ({ name: n, type: 'text' })), rows, layer: true };
    corrLayerCache.set(q.id, { feats, n: feats.length, t }); out.push(t);
  }
  return out.sort((a, b) => (b.local ? 1 : 0) - (a.local ? 1 : 0));
}

// ---------------------------------------------------------------------------
// Lasso (Analysis → Lasso): click points around an area on the models; the pane counts what the database holds inside it
// ---------------------------------------------------------------------------
const lsGroup = new THREE.Group(); lsGroup.userData.kind = 'lasso'; overlay.add(lsGroup);
let lsPts = [];                                   // clicked points, absolute [x, y, z]
const lsClear = () => { for (const o of [...lsGroup.children]) { lsGroup.remove(o); o.geometry?.dispose(); o.material?.dispose(); } };
function lsLine(pts, color, closed, order = 1000) {
  if (pts.length < 2) return;
  const v = pts.map(p => toLocal(p)); if (closed) v.push(v[0].clone());
  const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(v), new THREE.LineBasicMaterial({ color, depthTest: false }));
  l.renderOrder = order; lsGroup.add(l);
}
function lsDraw() {
  lsClear();
  for (const p of lsPts) { const d = new THREE.Mesh(new THREE.SphereGeometry(0.03 * (camera.position.length() / 5 || 1), 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3366, depthTest: false })); d.position.copy(toLocal(p)); d.renderOrder = 1001; lsGroup.add(d); }
  lsLine(lsPts, 0xff3366, false);
  if (lsGroup.userData.ring) lsLine(lsGroup.userData.ring, 0xff3366, true);
  for (const r of lsGroup.userData.sel || []) lsLine(r, 0x33ccff, true, 999);
  requestRender();
}
function lsAdd(x, y) {
  const h = pickAt(x, y, { noSlab: true }); let p = h?.kind === 'point' ? h.layer.local[h.index].clone() : h?.point?.clone();
  if (!p) {                                       // nothing drawn here (no model switched on): the outline is not limited to models, so use the ground plane at the height of the view
    const r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, 1 - (y - r.top) / r.height * 2), camera);
    const z = lsPts.length ? toLocal(lsPts[lsPts.length - 1]).z : controls.target.z;
    p = new THREE.Vector3(); if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), p)) return;
  }
  if (lsGroup.userData.ring) { lsGroup.userData.ring = null; lsGroup.userData.sel = null; }
  lsPts.push(toAbs(p)); lsDraw(); if (currentPane === 'lasso') renderLassoPane();
}
function lsFinish() {
  if (lsPts.length < 3) return;
  const ring = lsPts.map(p => [p[0], p[1]]); ring.push([ring[0][0], ring[0][1]]);
  lsGroup.userData.ring = lsPts.slice(); lsPts = []; lsDraw(); runLasso(ring);
}
const lsUndo = () => { lsPts.pop(); lsDraw(); if (currentPane === 'lasso') renderLassoPane(); };
const lsReset = () => { lsPts = []; lsGroup.userData.ring = null; lsGroup.userData.sel = null; lsDraw(); };
window.addEventListener('keydown', (e) => {
  if (tool !== 'lasso' || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '')) return;
  if (e.key === 'Enter') lsFinish(); else if (e.key === 'Backspace') { e.preventDefault(); lsUndo(); } else if (e.key === 'Escape') { lsReset(); renderLassoPane(); }
});
// polygons of a layer as { id, parts } (parts: polygons, each a list of rings of [x, y])
async function lsPolys(name) {
  if (!layerDef(name)) return [];
  const r = await bulkTarget(name).catch(() => null); if (!r) return [];
  const out = [];
  for (const f of r.rt.features) {
    const g = f.geometry; if (!g) continue;
    const parts = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : null;
    if (parts) out.push({ id: String(f.id), parts });
  }
  return out;
}
async function lsArtefacts() {
  if (!layerDef('artefacts') || !project.queries.some(q => q.auto && q.layer === 'artefacts')) return [];
  const r = await bulkTarget('artefacts').catch(() => null); if (!r) return [];
  const out = [];
  for (const f of r.rt.features) {
    const g = f.geometry, c = g?.type === 'MultiPoint' ? g.coordinates[0] : g?.type === 'Point' ? g.coordinates : null; if (!c) continue;
    const p = f.properties || {};
    out.push({ id: String(f.id), x: c[0], y: c[1], asu: p.asu_uuid ? String(p.asu_uuid) : null, category: p.category || null, trench: p.trench || null, estimated: /estim|centroid|context/i.test(String(p.link_method || '')) });
  }
  return out;
}
initLassoPane({
  esc, links: () => getBulkLinks(),
  polygons: async () => ({ asu: await lsPolys('asus'), ctx: await lsPolys('context_polygons') }),
  artefacts: lsArtefacts,
  points: () => lsPts, startTool: () => setTool('lasso'), finish: lsFinish, undo: lsUndo, clear: lsReset,
  showSelected: (polys) => { lsGroup.userData.sel = polys.flatMap(p => p.parts.map(pt => pt[0].map(c => [c[0], c[1], c[2] ?? manager.origin[2]]))); lsDraw(); },
  trenchOfAsu: (a) => (bulkLinkCache?.asu.get(String(a))?.trench) || '',
  download: (n, t) => download(n, t, 'text/csv'), saveLayer: () => saveLassoAsLayer(),
});

// Distinguish a click from a drag (orbiting).
let downAt = null;
canvas.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4 || e.button !== 0) return;
  onClick(e.clientX, e.clientY);
});

/** What is under the pointer. opts.hover: a lighter pick for the hover tip (the point from the
 *  GPU depth instead of a ray-cast through every triangle, and no redraw afterwards). */
function pickAt(x, y, opts = {}) {
  if (!manager.origin) return null;
  // a context's face in a section: drawn on the cut, so it wins (the clipped-away part of a
  // model is still hit by the ray, which would otherwise give the wrong model)
  const faces = sectionScene.children.filter(o => o.isMesh && o.userData.modelPath);
  if (faces.length) {
    const r = canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, 1 - (y - r.top) / r.height * 2), camera);
    const h = ray.intersectObjects(faces, false)[0];
    if (h) return { kind: 'sectionface', path: h.object.userData.modelPath, point: h.point, distance: h.distance };
  }
  // micromorphology blocks come first in the list: the block's face is in front of the recessed model
  const mm = opts.noSlab ? [] : slabMeshes();
  // tiled models' meshes too (10d): every mesh drawn in the pick must be in the list, or its colours read as another mesh's number
  const m = pickMesh(renderer, scene, camera, [...mm, ...manager.pickables, ...solidPickables(), ...ikModelPickables()], x, y, canvas, opts.hover ? { point: 'depth' } : {});
  if (m && m.mesh.userData.slabId) return { kind: 'slab', slabId: m.mesh.userData.slabId, point: m.point, distance: m.distance };
  const rts = [...queryRuntime.values()];
  const p = pickPoint(rts.filter(rt => rt.mesh), camera, x, y, canvas);
  const l = pickLine(rts.filter(rt => rt.lines), camera, x, y, canvas);
  if (!opts.hover) requestRender();        // (the pick is drawn off screen: the view itself did not change)
  // Points and lines win when they are in front of (or within 5 cm of) the model surface.
  if (p && (!m || p.distance <= m.distance + 0.05)) return { kind: 'point', ...p };
  if (l && (!m || l.distance <= m.distance + 0.05)) return { kind: 'line', ...l };
  // Filled polygons (symbology fill, bulk finds) and bulk-finds dots lie on the surface.
  const fills = [...rts.map(rt => rt.fill), ...[...bulkRuntime.values()].map(b => b.mesh)].filter(o => o?.visible);
  if (fills.length) {
    const r = canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, 1 - (y - r.top) / r.height * 2), camera);
    const h = ray.intersectObjects(fills, false)[0];
    if (h && (!m || h.distance <= m.distance + 0.08)) return { kind: 'fill', object: h.object, faceIndex: h.faceIndex, instanceId: h.instanceId, point: h.point, distance: h.distance };
  }
  if (m) return { kind: m.mesh.userData.volContext || m.mesh.userData.solidItem ? 'solid' : 'mesh', ...m, ikModel: ikModelOfHit(m) };
  return null;
}
/** Bodies drawn in the scene that are not models: volumes (Calculate volume) and solid layers. Sections and measurements can be placed on them. */
function solidPickables() {
  const out = [];
  if (volGroup.visible) volGroup.traverse(o => { if (o.isMesh && o.visible && o.userData.volContext) out.push(o); });
  for (const l of project?.solidLayers || []) { const g = solidRT.get(l.id)?.group; if (g?.visible) for (const mm of g.children) if (mm.isMesh && mm.visible) out.push(mm); }
  return out;
}
/** A point on the ground plane under a click that hit nothing (height of the view): sections and measurements need no model under them. */
function groundPointAt(x, y, z) {
  const r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, 1 - (y - r.top) / r.height * 2), camera);
  const p = new THREE.Vector3();
  return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -(z ?? controls.target.z)), p) ? p : null;
}

// ---- a real-world point taken from recent data (Old data studio): zoom to a trench or layer, click a model, point, line or polygon ----
let worldPick = null;
function worldPickZooms() {
  const out = [{ value: 'visible', label: 'everything visible' }];
  const tr = [...new Set([...manager.groups.values()].map(trenchOf).filter(Boolean))].sort();
  for (const t of tr) out.push({ value: 'trench:' + t, label: 'trench ' + t });
  for (const q of project?.queries || []) { const rt = queryRuntime.get(q.id); if (rt && (rt.local?.length || rt.segLocal)) out.push({ value: 'layer:' + q.id, label: 'layer: ' + q.name }); }
  return out;
}
function worldPickZoom(v) {
  if (v === 'visible') return zoomAll();
  if (v.startsWith('trench:')) { const t = v.slice(7), paths = [...manager.groups.values()].filter(g => trenchOf(g) === t).flatMap(g => g.paths); const b = manager.boxOf(paths); return b.isEmpty() ? setMsg('That trench is not loaded: tick it in Models first.') : zoomToBox(b); }
  if (v.startsWith('layer:')) { const b = runtimeFocusBox(queryRuntime.get(v.slice(6))); return b.isEmpty() ? setMsg('Nothing to zoom to in that layer.') : zoomToBox(b); }
}
/** Ask the person for a point: resolves to { E, N, Z, what } in project coordinates, or null when cancelled. */
function pickWorldPoint(title) {
  if (worldPick) worldPick.finish(null);
  worldPick = startWorldPick({ title, zooms: worldPickZooms(), onZoom: worldPickZoom, onDone: () => { worldPick = null; setPickCursor(false); } });
  setPickCursor(true);
  return worldPick.promise;
}
const setPickCursor = (on) => { canvas.style.cursor = on ? 'crosshair' : ''; };
function worldPickClick(x, y) {
  const h = pickAt(x, y, { noSlab: true }); let abs = null, what = '';
  if (h?.kind === 'point') { abs = toAbs(h.layer.local[h.index]); what = 'a point'; }
  else if (h?.point) { abs = toAbs(h.point); what = h.kind === 'fill' ? 'a polygon' : h.kind === 'line' ? 'a line' : 'a model surface (rough)'; }
  if (!abs) return worldPick.said(`Nothing under that click: click on a model, ${T.aFind}, a line or a polygon.`, true);
  if (worldPick.snap() && (h.kind === 'fill' || h.kind === 'line')) {                        // the nearest corner of the clicked polygon or line
    const f = h.kind === 'line' ? h.layer.segFeatures[h.segment] : h.object.userData.featureOf?.(h.faceIndex);
    const vs = f?.geometry ? edVerts(f.geometry) : [];
    let best = null, bd = Infinity; for (const v of vs) { const d = Math.hypot(v.c[0] - abs[0], v.c[1] - abs[1]); if (d < bd) { bd = d; best = v.c; } }
    if (best) { abs = [best[0], best[1], Number.isFinite(best[2]) ? best[2] : abs[2]]; what = h.kind === 'fill' ? 'a polygon corner' : 'a line vertex'; }
  }
  const r = { E: abs[0], N: abs[1], Z: abs[2], what }; worldPick.finish(r);
}
async function onClick(x, y) {
  if (worldPick) { worldPickClick(x, y); return; }
  if (xfPick) { xfPickClick(x, y); return; }                      // Georeference: a control point clicked
  if (fitting()) { const h = pickAt(x, y, { noSlab: true }); if (h?.kind === 'mesh') fitClick({ point: h.point, normal: h.normal }); return; }
  if (tool === 'crop' && lasso) { addLassoPoint(x, y); return; }
  if (tool === 'lasso') { lsAdd(x, y); return; }
  if (tool === 'rcrop') { rcClick(x, y); return; }              // Crop a raster: the outline drawn on the map
  if (tool === 'viewshed') { viewshedClick(x, y); return; }     // Viewshed: the viewpoint, or a target for a line of sight
  if (tool === 'annot') { annotClick(x, y); return; }           // Annotations → Add note: the click first, then the box
  if (tool === 'draw' && drMode !== 'add') { edClick(x, y); return; }
  if (tool === 'draw') {                                    // Analysis → Draw new shapes
    const h = pickAt(x, y, { noSlab: true });
    const p = h?.kind === 'point' ? h.layer.local[h.index].clone() : h?.point?.clone();
    if (p) drawAddAbs(toAbs(p));
    return;
  }
  const hit = pickAt(x, y);
  if (tool === 'geomedit') {
    // choose the polygon whose outline (or fill) was clicked
    const rtOf = (o) => [...queryRuntime.entries()].find(([, r]) => r === o || r.fill === o);
    let q = null, f = null;
    if (hit?.kind === 'line') { const e = rtOf(hit.layer); f = hit.layer.segFeatures[hit.segment]; q = project.queries.find(x => x.id === e?.[0]); }
    if (hit?.kind === 'fill') { const e = rtOf(hit.object); f = hit.object.userData.featureOf?.(hit.faceIndex); q = project.queries.find(x => x.id === e?.[0]); }
    if (q && f) {
      if (!layerDef(q.layer)?.edit) { setMsg(`${q.name}: not editable (no [layers.${q.layer}.edit] in config.toml)`); return; }
      geoSelect(q, f);
    }
    return;
  }
  if (tool === 'crop') {
    if (hit?.ikModel) { setMsg(`${hit.ikModel.name} is streamed from ${T.database}: it is cut with all visible models (Apply cuts to), not on its own.`); return; }
    if (hit?.kind === 'mesh') setCropTarget(manager.models.get(hit.mesh.userData.modelPath));
    if (hit?.kind === 'sectionface') setCropTarget(manager.models.get(hit.path));
    return;
  }
  if (tool === 'select') {
    if (!hit) { $('popup').hidden = true; return; }
    if (hit.kind === 'sectionface') return showModelPopup(manager.models.get(hit.path), hit.point);
    if (hit.kind === 'slab') return slabMenu(hit.slabId, x, y);
    if (hit.kind === 'point') return showFeaturePopup(hit.layer, hit.layer.pointFeatures[hit.index],
                                                     hit.layer.local[hit.index]);
    if (hit.kind === 'line') return showFeaturePopup(hit.layer, hit.layer.segFeatures[hit.segment], hit.point);
    if (hit.kind === 'fill') {
      const o = hit.object;
      if (o.userData.bulkId) {
        const b = project.bulk.find(x => x.id === o.userData.bulkId);
        const fi = o.userData.featureIndex(hit.instanceId ?? hit.faceIndex);
        if (b && fi !== undefined) return showBulkPopup(b, fi);
      } else {
        const rt = [...queryRuntime.values()].find(r => r.fill === o);
        if (rt) return showFeaturePopup(rt, o.userData.featureOf(hit.faceIndex), hit.point);
      }
    }
    if (hit.kind === 'solid') return;
    if (hit.ikModel) return showIkModelPopup(hit.ikModel, hit.point);
    return showModelPopup(manager.models.get(hit.mesh.userData.modelPath), hit.point);
  }
  let pt = hit?.kind === 'point' ? hit.layer.local[hit.index].clone() : hit?.point?.clone();
  if (!pt && (tool === 'section' || tool === 'measure')) pt = groundPointAt(x, y, pending.length ? pending[pending.length - 1].z : undefined);   // nothing drawn under the click: use the ground plane
  if (!pt) return;
  pending.push(pt);
  if (pending.length < 2) { restoreOverlays(); return; }
  const [a, b] = pending.map(toAbs);
  pending = [];
  if (tool === 'measure') { project.measurements.push({ a, b }); }
  if (tool === 'section') {
    const old = project.section || {};
    project.section = { ...old, a, b, flip: old.flip || false, thickness: old.thickness || 0 };
  }
  markDirty();
  // back to Identify: a click on the section (a context's face) now opens that context
  if (tool === 'section') setTool('select');
  restoreOverlays();
  renderToolOptions();
}

