// ---------------------------------------------------------------------------
// Ribbon tabs and the tool pane (right). Each tab shows its buttons in the ribbon; tabs
// with forms (symbology, query, bulk finds, crop) open their form in the pane, so the
// map keeps its full height (as ArcGIS Pro does with its Symbology pane).
// ---------------------------------------------------------------------------
const PANE_TITLES = { viewshed: 'Viewshed and line of sight', lasso: 'Lasso: what is inside an outline', tables: 'Tables (spreadsheets and old databases)', timeline: 'Timeline', draw: 'Draw new shapes', export: 'Export a layer', changelog: 'Change log', layout: 'Layout', heatmap: '{Find} density', health: 'Project health', dupes: 'Duplicate models', scatter: '{Find} scatter statistics', worklist: 'Work list', tools: 'Analysis', crop: 'Crop / divide model', geomedit: 'Edit geometry', rasters: 'Rasters', shapes: 'Shapes (shapefile / GeoPackage)', align: 'Align by point pairs', volume: 'Calculate volume', symbology: 'Symbology', query: 'Query builder',
                      bulk: '{Bulks}', add3d: 'Add 3D files', bookmarks: 'Saved views', attrs: 'Attribute table', settings: 'Settings',
                      architecture: 'Architecture: reconstructions', microplace: 'Place a micromorphology sample', xform: 'Georeference', contours: 'Contours from DEM', geotools: 'Vector and raster tools' };
const TAB_PANE = { analysis: 'tools', edit: 'crop', worklist: 'worklist', symbology: 'symbology', query: 'query', layout: 'layout', annot: 'annot', landscape: 'landscape' };
PANE_TITLES.annot = 'Annotations: notes on the models';
PANE_TITLES.landscape = 'Landscape studies';
let currentPane = null;
function openPane(name) { const p = currentPane; if (p && p !== name && resultTools[p]?.has()) { guardResults(p).then(r => { if (r !== 'cancel') openPaneNow(name); }); return; } openPaneNow(name); }
function openPaneNow(name) {
  if (name !== 'viewshed' && tool === 'viewshed') { currentPane = name; setTool('select'); }   // the viewpoint and target clicks belong to the Viewshed pane
  if (name !== 'xform') xfStopInteractive();        // a layer being dragged or control points being clicked belong to Georeference
  currentPane = name;
  $('pane').hidden = false;
  $('pane-title').textContent = say(PANE_TITLES[name] || name);
  document.querySelectorAll('.pane-sec').forEach(el => { el.hidden = el.dataset.pane !== name; });
  if (name === 'symbology') renderSymbologyPane();
  if (name === 'bulk') renderBulkPane();
  if (name === 'worklist') renderBulkQueue();
  if (name === 'crop') renderCropPane();
  if (name === 'lasso') renderLassoPane();
  if (name === 'bookmarks') renderBookmarks();
  if (name === 'attrs') renderAttrPane();
  if (name === 'tools') renderToolOptions();
  if (name === 'annot') renderAnnotPane();
  if (name === 'align') renderAlignPane();
  if (name === 'xform') renderXformPane();
  if (name === 'contours') renderContoursPane();
  if (name === 'viewshed') renderViewshedPane();
  if (name === 'landscape') renderLandscapePane();
  if (name === 'geotools') renderGeotoolsPane();
  if (name === 'tables') renderTablesPane($('tables-root'), { tasks, project: () => project, api, toast: (t, k) => toast(t, k), connected: () => dbLayers.length > 0 || $('db-status')?.classList.contains('ok'),
    layersChanged: (o) => dbLayersChanged(o), trenches: () => dbTrenchList || [...new Set([...manager.groups.values()].map(trenchOf).filter(Boolean))].sort(), contextsOf: (t) => contextsOf(t), markDirty: () => { markDirty(); refreshQueryLayers(); }, download: (n, b, type) => downloadBytes(n, b, type || (n.endsWith('.gpkg') ? 'application/geopackage+sqlite3' : 'application/vnd.sqlite3')),
    layers: () => atLayers().map(q => ({ id: q.id, name: q.name, local: !!q.local, join: q.tableJoin || null, columns: atColumns(q), features: atFeatures(q) })),
    joinVirtual: async (id, tableId, keys) => { const q = project.queries.find(x => x.id === id); if (!q) return []; q.tableJoin = { tableId, keys }; markDirty(); await runQuery(q); renderQueries(); logChange('table joined', `${q.name}: table columns used with the layer`); return queryRuntime.get(id)?.joinAdded || []; },
    unjoin: async (id) => { const q = project.queries.find(x => x.id === id); if (!q) return; delete q.tableJoin; markDirty(); await runQuery(q); renderQueries(); },
    joined: (id, r) => { const q = project.queries.find(x => x.id === id); if (!q) return;
      q.fields = [...(q.fields || []).filter(c => c !== '_fid'), ...r.added, ...((q.fields || []).includes('_fid') ? ['_fid'] : [])];
      for (const [n, ty] of Object.entries(r.types)) (q.fieldTypes ||= {})[n] = ty;
      atRefreshLayer(q, false); logChange('table joined', `${q.name}: fields ${r.added.join(', ')}`); } });
  if (name === 'draw') { renderDrawPane(); renderExportLayers(); }
  if (name === 'export') renderExportLayers();
  if (name === 'microplace') renderPlacePane();
  if (name === 'volume') renderVolumePane();
  if (name === 'geomedit') renderGeoPane();
  if (name === 'rasters') renderRasterPane();
  if (name === 'shapes') renderShapePane();
  if (name === 'health') renderHealth();
  if (name === 'dupes') renderDup();
  if (name === 'heatmap') renderHeatPane();
  if (name === 'scatter') renderScatterPane();
  if (name === 'layout') renderLayoutPane();
  if (name === 'changelog') { try { $('cl-author').value = localStorage.getItem('web3dgis.author') || ''; } catch { /* */ } $('cl-author').placeholder = dbLoginUser ? `(database login: ${dbLoginUser})` : 'e.g. R. Campbell'; renderChangelog(); }
  if (name !== 'align' && alignView.active) stopAlign();
  if (name !== 'crop' && divideGuide) updateDivideGuide();
  if (name !== 'crop' && manager.highlight?.keys && [...manager.highlight.keys()].some(k => String(k).startsWith('path:'))) manager.setHighlight(null);
}
/** Everything the Edit tools draw only for the moment (known-point targets, the divide guide, the
 *  polygon being edited) is taken off the viewer when Edit is left or its pane is closed. */
function clearEditTemporaries() {
  if (targetsOn || targetHover) { targetsOn = false; clearTargets(); const b = $('al-k-show'); if (b) b.textContent = 'Show targets in GIS'; }
  if (divideGuide) { const was = currentPane; currentPane = null; updateDivideGuide(); currentPane = was; }
  if (geo?.q) geoSelect(null);
  requestRender();
}
function closePane() { const p = currentPane; if (p && resultTools[p]?.has()) { guardResults(p).then(r => { if (r !== 'cancel') closePaneNow(); }); return; } closePaneNow(); }
function closePaneNow() {
  if (currentPane === 'xform') xfStopInteractive();
  if (['align', 'crop', 'geomedit'].includes(currentPane)) clearEditTemporaries();
  $('pane').hidden = true;
  if (currentPane === 'crop' && divideGuide) { const was = currentPane; currentPane = null; updateDivideGuide(); currentPane = was; }
  if (currentPane === 'align') stopAlign();
  if (currentPane === 'crop' && tool === 'crop') setTool('select');
  // closing the Tools pane ends a half-drawn section or measurement (its first pin goes too)
  if (currentPane === 'tools' && (tool === 'section' || tool === 'measure')) { currentPane = null; setTool('select'); }
  currentPane = null;
}
$('pane-close').onclick = closePane;
function showTab(name) {
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.rtab').forEach(el => { el.hidden = el.dataset.tab !== name; });
  if (name !== 'edit' && (tool === 'crop' || tool === 'geomedit')) setTool('select');
  if (name !== 'edit' && ['align', 'crop', 'geomedit'].includes(currentPane)) clearEditTemporaries();
  if (name !== 'annot' && tool === 'annot') setTool('select');                 // Add note belongs to the Annotations tab
  if (TAB_PANE[name]) openPane(TAB_PANE[name]);
  else if (['tools', 'crop', 'align', 'symbology', 'query', 'bulk', 'volume', 'worklist', 'layout', 'microplace', 'annot', 'landscape'].includes(currentPane)) closePane();
  if (name === 'edit') setTool('crop');
  showGallery(name === 'objects');
  showMicroTab(name === 'micro');
  showArchTab(name === 'architecture');
  showChartsTab(name === 'charts');
  showCorrTab(name === 'corr');
  if (name === 'old') { if (project) openOldStudio(); } else closeOldStudio();       // the Old data tab opens its studio; leaving the tab puts it away
}
document.querySelectorAll('.tab').forEach(b => { b.onclick = async () => {
  // these tabs work on the open project: without one there is nothing to show (and nothing to break)
  if (!project && ['layout', 'architecture', 'old'].includes(b.dataset.tab)) { toast('Open or create a project first: this tab works on a project.', 'bad'); return; }
  if (!b.classList.contains('active') && (await askCloseSection(`the ${b.textContent.trim()} tab`)) === 'cancel') return;
  showTab(b.dataset.tab);
  b.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });      // on a narrow screen the strip scrolls: keep the chosen tab in view
}; });
initGallery({ api, esc, toast: (x, k) => toast(x, k), layerDef: (n) => layerDef(n), recordBlockHTML: (...a) => recordBlockHTML(...a),
               linkCtx: () => ({ project: () => project, markDirty: () => markDirty(), trenches: () => dbTrenchList || [...new Set([...manager.groups.values()].map(trenchOf).filter(Boolean))].sort(), contextsOf: (x) => contextsOf(x) }),
               activateRecordBlock: (...a) => activateRecordBlock(...a), showOnSite: (...a) => showFindOnSite(...a) });
loadObjects();
// Architecture (reconstructions) and Micromorphology (thin-section blocks on the face)
const archDeps = {
  manager, project: () => project, esc, markDirty, logChange: (a, d) => logChange(a, d), updateTree: () => updateTree(), renderTree: () => renderTree(),
  trenchOf: (p) => modelTrenchOf(p), get ZOOM() { return ZOOM; }, openLayoutEditor: () => openLayoutEditor(),
  setModelsVisible: (recs, on) => { setModelsVisible(recs, on); },
  zoomToPath: (p) => zoomToBox(manager.boxOf([p])),
  isEoS: (p) => isEoS(manager.models.get(p)),
  /** { trench, year } when this path is an end-of-season model (also one whose file is not in the index now), else null. */
  eosPathInfo: (p) => { const r = manager.models.get(p) || (() => { const parts = String(p).split('/'), file = parts.pop().replace(/\.[^.]+$/, ''); return { path: p, name: file, stem: file, dir: parts.join('/') }; })(); return eosInfo(r); },
  /** A small plan view of the site with these models marked: switches them on on the site, draws the site from above (what is shown on the site now,
   *  with these models) and outlines the models. Returns { url, info, centre } or null when none of them can be shown. */
  siteOverview: async (paths) => {
    const recs = paths.map(p => manager.models.get(p)).filter(Boolean); if (!recs.length) return null;
    setModelsVisible(recs, true);
    for (let i = 0; i < 100 && recs.some(r => !r.object3d); i++) await new Promise(r => setTimeout(r, 100));       // up to 10 s for them to load
    const mine = manager.boxOf(paths); if (mine.isEmpty()) return null;
    const site = manager.visibleBox(), all = (site.isEmpty() ? mine.clone() : site.clone().union(mine));
    const W = 480, H = 360, ctr = all.getCenter(new THREE.Vector3()), sz = all.getSize(new THREE.Vector3());
    let hx = Math.max(sz.x * 1.2 / 2, 15), hy = Math.max(sz.y * 1.2 / 2, 15);
    if (hx / hy < W / H) hx = hy * W / H; else hy = hx * H / W;
    const cam = new THREE.OrthographicCamera(-hx, hx, hy, -hy, 1, Math.max(sz.z, 1) + 2000);
    cam.position.set(ctr.x, ctr.y, all.max.z + 1000); cam.up.set(0, 1, 0); cam.lookAt(ctr.x, ctr.y, all.max.z);
    cam.updateMatrixWorld(true);
    const rt = new THREE.WebGLRenderTarget(W, H, { samples: 4 }); rt.texture.colorSpace = THREE.SRGBColorSpace;
    const px = new Uint8Array(W * H * 4);
    try { renderer.setRenderTarget(rt); renderer.render(scene, cam); renderer.readRenderTargetPixels(rt, 0, 0, W, H, px); }
    finally { renderer.setRenderTarget(null); rt.dispose(); requestRender(); }
    const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
    const img = g.createImageData(W, H);
    for (let y = 0; y < H; y++) img.data.set(px.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);      // the render target is upside down
    g.putImageData(img, 0, 0);
    const X = (x) => (x - (ctr.x - hx)) / (2 * hx) * W, Y = (y) => (1 - (y - (ctr.y - hy)) / (2 * hy)) * H;
    // outline of the models (a cross when they are tiny on this map)
    const x0 = X(mine.min.x), x1 = X(mine.max.x), y0 = Y(mine.max.y), y1 = Y(mine.min.y);
    g.lineWidth = 2.5; g.strokeStyle = '#e03131'; g.fillStyle = 'rgba(224,49,49,0.18)';
    const bw = Math.max(x1 - x0, 10), bh = Math.max(y1 - y0, 10), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    g.fillRect(cx - bw / 2, cy - bh / 2, bw, bh); g.strokeRect(cx - bw / 2, cy - bh / 2, bw, bh);
    // north arrow and scale bar
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(6, 6, 22, 30); g.fillStyle = '#222'; g.font = 'bold 12px sans-serif'; g.textAlign = 'center'; g.fillText('N', 17, 20);
    g.beginPath(); g.moveTo(17, 23); g.lineTo(12, 33); g.lineTo(22, 33); g.closePath(); g.fill();
    const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].filter(v => v <= hx * 0.6).pop() || 1, bar = nice / (2 * hx) * W;
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(W - bar - 16, H - 26, bar + 12, 20); g.fillStyle = '#222'; g.fillRect(W - bar - 10, H - 12, bar, 3);
    g.textAlign = 'left'; g.font = '11px sans-serif'; g.fillText(nice >= 1000 ? `${nice / 1000} km` : `${nice} m`, W - bar - 10, H - 15);
    const o = manager.origin || [0, 0, 0], mc = mine.getCenter(new THREE.Vector3()), ms = mine.getSize(new THREE.Vector3());
    return { url: c.toDataURL('image/png'), info: `E ${(mc.x + o[0]).toFixed(1)} · N ${(mc.y + o[1]).toFixed(1)} · ${ms.x.toFixed(1)} × ${ms.y.toFixed(1)} m`, models: recs.length };
  },
  /** Make a project model an end-of-season model of `trench` (by hand, like Reassign → End-of-season model); '' keeps what the name or folder says. */
  markEoS: (p, trench) => {
    const r = manager.models.get(p); if (!r) return false;
    snapshot?.();
    const eos = (project.eosModels ||= {});
    if (eosInfoByName(r)) delete eos[p]; else eos[p] = true;
    const want = String(trench || '').trim().toUpperCase();
    if (want && String(eosInfo(r)?.trench || '').toUpperCase() !== want) (project.modelTrench ||= {})[p] = want;
    logChange('end-of-season model', `${p}${want ? ` → trench ${want}` : ''}`);
    manager.setReconPaths(new Set(reconModelPaths().filter(x => manager.models.has(x))));
    markDirty(); renderTree();
    return true;
  },
  eosOf: (t) => [...manager.models.values()].filter(r => eosInfo(r)?.trench === String(t).toUpperCase()).map(r => r.path),
  islandOf: (t) => { const i = dbTrenchInfo.get(String(t).toUpperCase()) || {}; return i.area || i.project || ''; },
  layers: () => dbLayers, api, toLocal: (a) => toLocal(a), toast: (t, k) => toast(t, k),
  addShapefiles: (f, o) => addShapefiles(f, o), showTab: (n) => showTab(n), drawBuilds: () => drawSiteBuilds(),
  // the assets library of the reconstruction builder: files live in the project's hidden .assets folder (skipped by the model scan)
  assetPick: async (kind, keepName) => {
    if (!folder?.root?.getDirectoryHandle) throw new Error('Open a project folder (in a browser that can write to it) to import assets');
    const imgs = ['.jpg', '.jpeg', '.png', '.webp', '.bmp'];
    const hs = await window.showOpenFilePicker({ multiple: true, id: kind === 'images' ? 'web3dgis-textures' : 'web3dgis-assets', types: [kind === 'images' ? { description: 'Texture images', accept: { 'image/*': imgs } } : { description: 'Model, materials and textures', accept: { 'application/octet-stream': ['.obj', '.mtl', '.glb', '.gltf', ...imgs] } }] });
    if (!(await ensurePermission(folder.root))) throw new Error('No permission to write into the project folder');
    const keep = keepName ? hs.filter(h => keepName(h.name)) : hs;
    await copyIntoFolder(folder.root, '.assets', keep, { overwrite: true });
    return keep.map(h => h.name);
  },
  // saved renders of reconstructions: JPG files in the project's hidden .renders folder
  renderWrite: async (name, blob) => {
    if (!folder?.root?.getDirectoryHandle) throw new Error('Open a project folder (in a browser that can write to it) to keep renders');
    if (!(await ensurePermission(folder.root))) throw new Error('No permission to write into the project folder');
    await writeSidecar(folder.root, '.renders', name, new Uint8Array(await blob.arrayBuffer()));
  },
  /** Copy model files chosen on the computer into the project folder (`sub`, e.g. TrenchP/Phase 2 reconstruction), rescan, and return the paths of the models that are new. */
  importModelFiles: async (handles, sub) => {
    if (!folder?.root?.getDirectoryHandle) throw new Error('Open a project folder (in a browser that can write to it) to import a model');
    if (!(await ensurePermission(folder.root))) throw new Error('No permission to write into the project folder');
    const before = new Set(manager.models.keys());
    const res = await copyIntoFolder(folder.root, sub, handles);
    snapshot();                                 // keep unsaved state through the rescan
    folder = await scanHandle(folder.root);
    await applyProject(true);
    markDirty();
    return { copied: res.copied, skipped: res.skipped, paths: [...manager.models.keys()].filter(p => !before.has(p)) };
  },
  renderFile: async (name) => readSidecar(folder.root, `.renders/${name}`),
  // a plan picture of a reconstruction as a raster of the project: PNG + world file in .renders, then read like any raster file
  addPlanRaster: async (name, blob, bbox, w, h, z) => {
    if (!folder?.root?.getDirectoryHandle) throw new Error('Open a project folder (in a browser that can write to it) to keep the plan as a layer');
    if (!(await ensurePermission(folder.root))) throw new Error('No permission to write into the project folder');
    const stem = `plan_${Date.now().toString(36)}`, px = (bbox[2] - bbox[0]) / w, py = (bbox[3] - bbox[1]) / h;
    const world = [px, 0, 0, -py, bbox[0] + px / 2, bbox[3] - py / 2].map(v => v.toFixed(6)).join('\n') + '\n';        // world file: pixel size, no turn, centre of the top-left pixel
    await writeSidecar(folder.root, '.renders', `${stem}.png`, new Uint8Array(await blob.arrayBuffer()));
    await writeSidecar(folder.root, '.renders', `${stem}.pgw`, new TextEncoder().encode(world));
    const r = { id: crypto.randomUUID?.() || String(Date.now() + Math.random()), name, worldName: `${stem}.pgw`, rel: `.renders/${stem}.png`, worldRel: `.renders/${stem}.pgw`, visible: true, opacity: 1, z: Number.isFinite(z) ? z : null, onDem: null, detail: 2048, plan: true };
    const rt = { loading: true }; rasterRT.set(r.id, rt); rasterList().push(r);
    rt.data = await readRasterInProject(new File([blob], `${stem}.png`, { type: 'image/png' }), new File([world], `${stem}.pgw`), r.detail);
    r.kind = rt.data.kind; rt.loading = false; buildRaster(r); logChange('raster added', name); markDirty(); renderRasterPane(); renderTree(); requestRender();
    return r;
  },
  renderDelete: async (name) => { const d = await folder.root.getDirectoryHandle('.renders'); await d.removeEntry(name); },
  assetFiles: async () => {
    const m = new Map(); if (!folder?.root?.getDirectoryHandle) return m;
    try { const d = await folder.root.getDirectoryHandle('.assets'); for await (const [n, h] of d.entries()) if (h.kind === 'file') m.set(n.toLowerCase(), await h.getFile()); } catch { /* no assets yet */ }
    return m;
  },
};
initArchitecture(archDeps);
registerGallery($('gallery'), 'objects'); registerGallery($('micro'), 'micro'); registerGallery($('arch'), 'architecture'); registerGallery($('charts'), 'charts'); registerGallery($('corr'), 'corr');   // every tab with side panels: hide / show them (js/panels.js)
initCharts({
  api, esc, toast: (t, k) => toast(t, k), logChange: (a, d) => logChange(a, d), markDirty: () => markDirty(), project: () => project, PALETTE, diversityOf, get DIV_LABEL() { return DIV_LABEL; }, get DIV_SMALL() { return DIV_SMALL; },
  tables: () => project?.tables || [],
  linkedFinds: () => loadLinkedFinds(), linkedSig: () => linkedFindSig(),
  links: () => getBulkLinks(), areaKeyOf: (t) => areaKeyOf(t),
  analysisReady: (b) => !!bulkRuntime.get(b.id)?.perFeature, analysisGroups: (b) => bulkChartGroups(b),
  layoutNames: () => project ? layouts().map(l => ({ id: l.id, name: l.name })) : [],
  /** Put a chart picture on a layout's current page (or on a new layout): a movable, resizable picture item. */
  addToLayout: (id, url, aspect, name) => {
    let L = layouts().find(l => l.id === id);
    if (!L) { L = defaultLayout(`Layout ${layouts().length + 1}`, undefined, layoutTexts()); const m = mapItem(L); if (m) m.camera = currentCamera(); layouts().push(L); }
    const it = newItem('image', L), [W, H] = pageMm(L.page);
    let w = Math.min(W * 0.6, 180), h = w / (aspect || 1.5); if (h > H * 0.6) { h = H * 0.6; w = h * aspect; }
    Object.assign(it, { src: url, name, w, h, x: (W - w) / 2, y: (H - h) / 2 });
    L.items.push(it); markDirty(); logChange('Layout', `chart added to ${L.name}`);
    if (ld && ld.L === L) { ld.sel = it.id; ldChanged(); }
    return `Added to "${L.name}", page ${(L.cur || 0) + 1}. Open the Layout tab to move and resize it.`;
  },
});
initCorr({ esc, openTables: () => openPane('tables'), markDirty: () => markDirty(), project: () => project, tables: () => [...(project?.tables || []), ...corrLayerTables()], links: () => getBulkLinks() });
manager.addEventListener('change', () => { updateAttribution(); });
initMicro({
  scene, camera, manager, project: () => project, esc, api, markDirty, logChange: (a, d) => logChange(a, d),
  toast: (t, k) => toast(t, k), setMsg: (t) => setMsg(t), toLocal: (a) => toLocal(a), toAbs: (v) => toAbs(v),
  folder: () => folder, writeSidecar, readSidecar, requestRender: () => requestRender(), zoomToBox: (b) => zoomToBox(b),
  openPane: (n) => openPane(n), setTool: (t) => setTool(t),
  trenches: () => dbTrenchList || [...new Set([...manager.groups.values()].map(trenchOf).filter(Boolean))].sort(), contextsOf: (t) => contextsOf(t),
  showContext: (c) => {                                  // switch on and zoom to the models of the sample's context
    const recs = [...manager.models.values()].filter(r => c?.model_key && r.key === c.model_key);
    if (!recs.length) { setMsg(`No model for ${T.context} ${c?.identifier || ''} in this project.`); return; }
    setModelsVisible(recs, true);
    setTimeout(() => zoomToBox(manager.boxOf(recs.map(r => r.path))), 700);
  },
});
$('btn-micro-place').onclick = () => { placeNew(); openPane('microplace'); };
$('btn-settings').onclick = () => { openPane('settings'); renderScope(); };
installSlow({ root: $('slow-host'), manager, renderer, render: () => renderer.render(scene, camera), api, toast, lightOn: () => !!lightKept, setLight: (on) => setLightMode(on) });
$('btn-bookmarks-manage').onclick = () => openPane('bookmarks');

