// ---------------------------------------------------------------------------
// Results of analysis tools: Save as a layer, and a guard when the window is closed.
// Closing an analysis window (or moving to another tool) removes its drawing from the scene. If the result has not been exported
// (saved as a layer, or its table saved as CSV), the person is asked first. A tool joins by an entry in `resultTools`.
// ---------------------------------------------------------------------------
async function saveScatterAsLayer() {
  const SCN = { 3: 99, 2: 95, 1: 90 }, cells = [];
  for (const r of scat.rows) {
    if (!r.hs) continue;
    const cs = r.hs.cells.filter(t => t.cls); if (!cs.length) continue;
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const t of cs) { b.minX = Math.min(b.minX, t.x); b.maxX = Math.max(b.maxX, t.x); b.minY = Math.min(b.minY, t.y); b.maxY = Math.max(b.maxY, t.y); }
    const smp = drapeSampler(manager.pickables, b), half = r.hs.cell / 2;
    for (const t of cs) {
      const z = (smp?.sample(t.x, t.y) ?? smp?.median ?? 0) + 0.04, hot = t.cls > 0, conf = SCN[Math.abs(t.cls)];
      const c = [[t.x - half, t.y - half], [t.x + half, t.y - half], [t.x + half, t.y + half], [t.x - half, t.y + half], [t.x - half, t.y - half]].map(([x, y]) => toAbs(new THREE.Vector3(x, y, z)));
      cells.push({ type: 'Feature', id: cells.length + 1, properties: { unit: r.unit, spot: `${hot ? 'Hot' : 'Cold'} spot ${conf}%`, kind: hot ? 'hot' : 'cold', confidence_pct: conf, z_score: +t.z.toFixed(2), finds_in_cell: t.count, cell_m: +r.hs.cell.toFixed(3), finds_layer: scat.layerName, per: scat.level }, geometry: { type: 'Polygon', coordinates: [c] } });
    }
  }
  if (!cells.length) { setMsg('No hot or cold cells (90 % or better) to save.'); return false; }
  const name = `Hot and cold spots: ${scat.layerName} (per ${scat.level})`;
  const note = await addShapeLayer(name, { features: cells, fields: ['unit', 'spot', 'kind', 'confidence_pct', 'z_score', 'finds_in_cell', 'cell_m', 'finds_layer', 'per'], hasZ: true, geomType: 'polygon',
    notes: [`${T.Find} scatter of ${scat.layerName}, per ${scat.level}: cells of the hot-spot (Getis-Ord Gi*) grid whose result is 90 % or better, corrected for testing many cells.`] }, `${T.find} scatter`, { noZoom: true });
  const nq = project.queries[project.queries.length - 1];
  nq.style = { ...nq.style, mode: 'categories', field: 'spot', rules: { 'Hot spot 99%': '#d61a1c', 'Hot spot 95%': '#f56e43', 'Hot spot 90%': '#fcad61', 'Cold spot 90%': '#abd9e8', 'Cold spot 95%': '#73ade0', 'Cold spot 99%': '#2b7bb6' } };
  classify(nq.style, queryRuntime.get(nq.id)?.features.map(f => f.properties) || []); restyle(nq);
  renderQueries(); markDirty(); requestRender(); scat.exported = true; logChange(`${T.find} scatter saved as a layer`, name);
  setMsg(`Saved as the layer “${name}”: ${note}`); return true;
}
async function saveDensityAsLayer() {
  if (!heat.parts?.length) { setMsg(`Calculate the ${T.find} density first.`); return false; }
  const all = [];
  for (const { mesh, d } of heat.parts) for (let i = 0; i < d.length; i++) if (d[i] / heat.top >= 0.02) all.push([mesh, i, d[i]]);
  if (!all.length) { setMsg('Nothing above the lowest density to save.'); return false; }
  const MAX = 20000, step = Math.max(1, Math.ceil(all.length / MAX)), feats = [], v = new THREE.Vector3();
  for (let k = 0; k < all.length; k += step) {
    const [mesh, i, den] = all[k], pa = mesh.geometry.attributes.position;
    v.fromBufferAttribute(pa, i).applyMatrix4(mesh.matrixWorld);
    feats.push({ type: 'Feature', id: feats.length + 1, properties: { density: +den.toFixed(4), density_rel: +(den / heat.top).toFixed(3), unit: heat.unit, spread_m: heat.h, finds_layer: heat.layerName }, geometry: { type: 'Point', coordinates: toAbs(v) } });
  }
  const name = `${T.Find} density: ${heat.layerName} (${heat.unit}, spread ${heat.h} m)`;
  const note = await addShapeLayer(name, { features: feats, fields: ['density', 'density_rel', 'unit', 'spread_m', 'finds_layer'], hasZ: true, geomType: 'point',
    notes: [`Kernel density of ${heat.nFinds} ${T.finds} of ${heat.layerName} (${heat.mode === '3d' ? 'in 3D' : 'on the surface'}), spread ${heat.h} m, sampled at the vertices of the models switched on (every ${step > 1 ? step + 'th' : ''} point${step > 1 ? '' : ''}, density at least 2 % of the top).`] }, `${T.find} density`, { noZoom: true });
  const nq = project.queries[project.queries.length - 1];
  nq.style = { ...nq.style, mode: 'graduated', field: 'density', ramp: heat.ramp, nClasses: 7 }; nq.size = Math.max(0.03, heat.h / 6);
  classify(nq.style, queryRuntime.get(nq.id)?.features.map(f => f.properties) || []); restyle(nq);
  renderQueries(); markDirty(); requestRender(); heat.exported = true; logChange(`${T.find} density saved as a layer`, name);
  setMsg(`Saved as the layer “${name}”: ${feats.length} points (${note})`); return true;
}
const resultTools = {
  scatter: { get label() { return `The ${T.find} scatter result`; }, has: () => !!(scat.rows.length || scat.meshes.length), done: () => scat.exported, save: saveScatterAsLayer, clear: () => $('sc-clear').onclick() },
  heatmap: { get label() { return `The ${T.find} density colouring`; }, has: () => !!heat.meshes.length, done: () => heat.exported, save: saveDensityAsLayer, clear: () => $('hm-clear').onclick() },
  lasso: { label: 'The lasso result', has: () => lassoHas(), done: () => lassoExported(), save: () => saveLassoAsLayer(), clear: () => { lsReset(); lassoClear(); } },
};
async function saveLassoAsLayer() {
  const d = lassoLayerData(); if (!d) return false;
  const f = { type: 'Feature', id: 1, properties: d.props, geometry: { type: 'Polygon', coordinates: [d.ring.map(([x, y]) => [x, y, manager.origin[2]])] } };
  const name = `Lasso: ${d.props.asus_inside} ${T.units} in ${d.props.trenches}`;
  const note = await addShapeLayer(name, { features: [f], fields: Object.keys(d.props), hasZ: true, geomType: 'polygon', notes: ['Outline drawn with the Lasso tool, with the summary of what is inside it.'] }, 'lasso', { noZoom: true });
  renderQueries(); markDirty(); requestRender(); lassoMarkExported(); logChange('lasso saved as a layer', name); setMsg(`Saved as the layer “${name}”: ${note}`); return true;
}
$('sc-save-layer').onclick = () => { saveScatterAsLayer(); };
$('hm-save-layer').onclick = () => { saveDensityAsLayer(); };
/** Ask what to do with a result that has not been exported. 'ok' = go ahead and close, 'cancel' = stay. */
function askResult(t) {
  const dlg = $('res-ask'); $('res-ask-txt').textContent = `${t.label} has not been saved. Closing removes it from the scene.`;
  return new Promise(res => { dlg.onclose = () => res(dlg.returnValue || 'cancel'); dlg.returnValue = ''; dlg.showModal(); });
}
async function guardResults(pane) {
  const t = resultTools[pane]; if (!t || !t.has()) return 'ok';
  if (!t.done()) {
    const a = await askResult(t);
    if (a === 'cancel') return 'cancel';
    if (a === 'save') { let ok = false; try { ok = await t.save(); } catch (e) { setMsg(`Could not save: ${e.message}`); } if (!ok) return 'cancel'; }
  }
  t.clear(); return 'ok';
}

initDraggablePopups('.popup');
initPlansStudio({
  esc, download: (n, tx, ty) => download(n, tx, ty), pickPoint: (t) => pickWorldPoint(t), trenches: () => allTrenches(), backToStudio: () => { if (project) openOldStudio(); },
  addLayers: async (set) => {
    for (let i = 0; i < set.length; i++) {
      const l = set[i];
      await addShapeLayer(l.name, { features: l.features, fields: l.fields, hasZ: true, geomType: l.geomType, notes: l.notes }, 'plans and levels studio', { noZoom: i < set.length - 1 });
      logChange('plan data added as a layer', l.name);
    }
    renderQueries(); markDirty(); requestRender();
  },
});
initOldStudio({
  esc, download: (n, tx, ty) => download(n, tx, ty), project: () => project, changed: () => markDirty(), pickPoint: (t) => pickWorldPoint(t), openPlans: () => openPlansStudio(),
  addLayers: async (set) => {
    for (let i = 0; i < set.length; i++) {
      const l = set[i];
      await addShapeLayer(l.name, { features: l.features, fields: l.fields, hasZ: true, geomType: l.geomType, notes: l.notes }, 'old data studio', { noZoom: i < set.length - 1 });
      logChange('old data added as a layer', l.name);
    }
    renderQueries(); markDirty(); requestRender();
  },
});
$('btn-old').onclick = () => { if (!project) return toast('Open or create a project first: the studio keeps its grids in the project.', 'bad'); if (!Array.isArray(project.localGrids)) project.localGrids = []; openOldStudio(); };
initTicks({ say: (t) => setMsg?.(t) });
window.__web3dgis = { photos_: { box: (def, rec) => regPhotosBox(def, rec), keys: (def, rec) => regKeysOf(def, rec), reg: (o) => registerPhotos(project, folder, o), openContext: (v) => openContextPanel(project.joinLayer, project.joinField, v) }, layoutVars: () => layoutVars(), rasters_: { rt: rasterRT, add: (entries) => addRasterFiles(entries), load: (r) => loadRaster(r) }, landscape_: { st: lsSt, render: () => renderLandscapePane(), draw: () => lsDrawDistribution(), mark: () => lsMarkSites(), terrain: () => lsAddTerrain(), forgetTiles: () => lsForgetTiles(), card: (q, f) => lsSiteCardHTML(q, f) }, settings_: settings, autoVisibleMB_: () => autoVisibleMB(), demOffset_: (a, b) => demOffset(a, b), rcrop_: { st: rcSt, finish: () => rcFinish() }, autoDrape_: () => autoDrapePictures(), viewshed_: { st: vsSt, surface: () => vsSurface(), run: () => vsRun(), los: (t) => vsLineOfSight(t) }, reconnect_: () => initDatabase(), dbLayers_: () => dbLayers, tool_: () => tool, annotTarget_: (x, y, modelsOnly) => { const m = modelsOnly ? pickMesh(renderer, scene, camera, [...manager.pickables], x, y, canvas, {}) : null; return annotTargetOf(modelsOnly ? (m ? { kind: 'mesh', ...m } : null) : pickAt(x, y, { noSlab: true })); }, worldPick_: { zooms: () => worldPickZooms(), click: (x, y) => worldPickClick(x, y), active: () => !!worldPick, pick: (t) => pickWorldPoint(t) }, oldStudioState_: oldStudioState, project_: () => project, setLightMode_: setLightMode, lightState_: () => ({ on: !!lightKept, settings: { ...settings }, kept: lightKept, pref: lightPref() }), snapshotSettings_: () => snapshot().settings, setTrenchShownTest_: (t, on) => { setTrenchShown(t, on); renderTree(); }, savePersonalView_: savePersonalView, projectLock_: projectLock, folder_: () => folder, plansState_: plansState, scatRows_: () => scat.rows, scatMeshes_: () => scat.meshes.length, heatMeshes_: () => heat.meshes.length, tickDeferTest_: (name, fn) => { if (!tickDefer(name, fn, [])) fn(); }, flushTicks_: flushTicks, ticksState_: ticksState, lassoRun_: (ring) => runLasso(ring), lassoPolys_: async () => ({ asu: await lsPolys('asus'), ctx: await lsPolys('context_polygons') }), lassoArte_: () => lsArtefacts(), lassoState_: () => lassoState(), openRelinkWizard, matchProposals, openMatchDialog, modelTrenchOf, openFieldDialog, modelMenu, renderBulkList, renderSolids, renderTree, tasks_: tasks, gcalc_: gcalc, contoursWorker_: (d, o) => calc(null, "./contours.js", "contoursFromDem", [d, o]), setContextPolygon_: (k, on) => setContextPolygon(k, on), contextHasPolygon_: (k) => contextHasPolygon(k), refreshQueryLayers_: () => refreshQueryLayers(), ctxRecOf_: (t, c) => ctxRecOf(t, c), runQuery_: (q) => runQuery(q), fieldsOf_: (q) => fieldsOf(q), showModelPopup_: (r, p) => showModelPopup(r, p), addShapeLayer_: (n, r) => addShapeLayer(n, r, "test"), geoGizScreen: () => { const G = geo.giz; if (!G) return null; const s = (v) => { const r = canvas.getBoundingClientRect(), q = v.clone().project(camera); return [r.left + (q.x + 1) / 2 * r.width, r.top + (1 - q.y) / 2 * r.height]; }; return { base: s(G.base), tip: s(G.base.clone().add(new THREE.Vector3(0, 0, G.len))), tE: G.tU && s(G.tU), tN: G.tV && s(G.tV), u: G.u, v: G.v, rot: G.rot && s(G.rot), vertexMode: G.vertexMode, hE: G.hE && G.hE.map(s), hN: G.hN && G.hN.map(s) }; }, renderDraw_: () => renderDrawPane(), edTest: {
  select: (ids) => { sed.sel = new Set(ids); sed.v = null; renderDrawPane(); },
  pickVertex: (fid, k) => { sed.sel.add(fid); sed.v = { fid, k }; renderDrawPane(); },
  state: () => ({ sel: [...sed.sel], handles: sed.handles.reduce((o, h) => (o[h.kind] = (o[h.kind] || 0) + 1, o), {}), v: sed.v }),
  geom: (fid) => edVerts(edFeats(edQ()).find(f => f.id === fid).geometry).map(v => v.c.slice()),
  geomRaw: (fid) => { const g = edFeats(edQ()).find(f => f.id === fid).geometry; return (edRings(g)[0] || []).map(c => c.slice()); },
  count: () => edFeats(edQ()).length,
  dragVertex: async (fid, k, dx, dy) => { const f = edFeats(edQ()).find(x => x.id === fid), v = edVerts(f.geometry)[k]; edSetV(v, v.c[0] + dx, v.c[1] + dy); await edCommit(edQ(), 'vertex moved'); },
  addVertex: async (fid, k) => { const f = edFeats(edQ()).find(x => x.id === fid); sed.v = { fid, k: edInsV(f, k) }; await edCommit(edQ(), 'vertex added'); },
  arrow: () => !!sed.arrow,
  tilt: () => { const t = controls.target.clone(); camera.position.set(t.x + 6, t.y - 6, t.z + 4); camera.lookAt(t); controls.update(); camera.updateMatrixWorld(); edDraw(); },
  arrowScreen: () => { const A = sed.arrow, r = canvas.getBoundingClientRect(), s = (v) => { const q = v.clone().project(camera); return [r.left + (q.x + 1) / 2 * r.width, r.top + (1 - q.y) / 2 * r.height]; }; return A ? { base: s(A.a), tip: s(A.a.clone().add(new THREE.Vector3(0, 0, A.len))) } : null; },
  zOf: (fid) => edVerts(edFeats(edQ()).find(f => f.id === fid).geometry).map(v => v.c[2] || 0),
  raise: async (dz) => { const q = edQ(); for (const f of edFeats(q).filter(x => sed.sel.has(x.id))) for (const v of edVerts(f.geometry)) v.c[2] = (v.c[2] || 0) + dz; await edCommit(q, 'raised'); },
  dragFeatures: async (dx, dy) => { for (const f of edFeats(edQ()).filter(x => sed.sel.has(x.id))) for (const v of edVerts(f.geometry)) { v.c[0] += dx; v.c[1] += dy; } await edCommit(edQ(), 'moved'); },
}, renderQueries_: () => renderQueries(), reassignDialog_: (e, r) => reassignDialog(e, r), snapshot_: () => snapshot(), openReprojectDialog_: (r, one) => openReprojectDialog(r, one), rowSel_: rowSel, setTrenchRows_: (rows) => { dbTrenchList = rows.map(r => String(r.code).toUpperCase()); dbTrenchInfo = new Map(rows.map(r => [String(r.code).toUpperCase(), { project: r.project || null, area: r.area || null, year: r.year ?? null }])); renderTree(); }, eosInfo_: (r) => eosInfo(r), chartsDrawn: () => chartsDrawn(), chartsState, corrState, lassoState, volTrenchKey, trenchDirOf: (r) => trenchDirOf(r), markDirty, undoStep, undoSt, toGeoPackage, bulkRuntime, bulkChartGroups, drawAddAbs: (p) => drawAddAbs(p), drawFinish: () => drawFinish(), drawBegin: () => drawBegin(), drawState: () => drawSt, RECON, buildsG, drawSiteBuilds, openArchitecture, renderArchitecturePane, rebuildSlabs, slabMeshes, openPlace, placeNew, openTimeline, closeTimeline, tlSet: (ms) => tlSet(ms), get timeline() { return timeline; }, diversityOf, shadeValue, bulkRuntime, buildBulk, volumeStack, openLayoutEditor, layoutLegend, buildLayoutPage, get ld() { return ld; }, inScope, renderScope, get scope() { return scope; }, set scope(v) { scope = v; }, reapplyScope, askCloseSection, setProjectCrs, THREE, navigator3d, restoreOverlays, setTool, closePane, unlinkFolder, readRasterInProject, get sectionInfo() { return sectionInfo; }, get pending() { return pending; }, sectionScene, renderAlignPane, setModelKey_: (r, k) => setModelKey(r, k), removeModels_: (p, restore) => removeModels(p, !!restore), guideHides, linkParent_: linkParent, rescan_: async () => { snapshot(); folder = await scanHandle(folder.root); await applyProject(true); }, get cropTarget() { return cropTarget; }, ed, contextPolygons, polygonContexts, edDelete, edSimplify, edReset, edUndo, openContextInfo, addShapefiles, readShapefile, divideExtra, volRelCache, solidRT, saveSolidLayer, buildAllSolids, applySolidStyle, solidLayers, pickAt, volStatSpecs, runVolStats, get volStatRows() { return volStatRows; }, drawVolumeSolids, fillColorOptions, addShapeLayer, detectContextColumn, applyRasterXform, rasterRT, runGeotool, geoFeatures, computeDerived, renderVolumeTable, volContexts, volumeOf, volPolygons, runVolume, get volResults() { return volResults; }, volGroup, labels, overlay, clearLayerFilter, openContextPanel, reassignModel, modelTrenchOf, zoomToClass, geoCrossings, geoUntangle, renderTree, rasterRT, addRasterFiles, buildRaster, geo, geoSelect, geomFixSQL, geomFixCSV, buildFeatures_: (q) => buildFeatures(q), alignView, align, applyModelTransform, alignPicked, alignChanged, closeSection, openSavedSection, sectionLegend: () => sectionLegend, manager, get project() { return project; }, queryRuntime, camera, controls,
                      openFolder, save, renderer, scene, pickAt, requestRender, renderTemplate,
                      bulkRuntime, bulkDivRows, showTab, setCropTarget, get cropTarget() { return cropTarget; }, showFeaturePopup,
                      restoreOverlays, sectionScene, labels, buildFeatures, showModelPopup };
// test hook for snapping (tests/v0221_snap_browser.py): a square outline drawn as a polygon layer would draw it, then ask where a point snaps to
window.__web3dgis.snapTest = {
  addOutline: (ring) => {                         // ring: [[x, y, z], ...] in the viewer's local frame
    const pos = []; ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; pos.push(p[0], p[1], p[2] || 0, q[0], q[1], q[2] || 0); });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const L = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xff00ff })); overlay.add(L);
    queryRuntime.set('snaptest', { lines: L, features: [], local: [] }); return true;
  },
  clear: () => { const rt = queryRuntime.get('snaptest'); if (rt) { overlay.remove(rt.lines); queryRuntime.delete('snaptest'); } },
  toScreen: (x, y, z) => { const r = canvas.getBoundingClientRect(), q = new THREE.Vector3(x, y, z).project(camera); return [(q.x + 1) / 2 * r.width, (1 - q.y) / 2 * r.height]; },
  snap: (x, y) => { const p = snapXY(x, y); const m = snapMark; snapMark = null; return { p, mark: m }; },
  setOn: (b) => { snapOn = b; }, setShift: (b) => { shiftDown = b; },
};
