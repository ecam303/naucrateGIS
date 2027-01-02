// ---------------------------------------------------------------------------
// Rasters (Project → Rasters…): DEMs and orthophotos read from the user's disk where they
// are (raster.js). project.rasters keeps each raster's settings and how to find the file
// again: its path inside the project folder, or (outside it) a file handle remembered by the
// browser (IndexedDB), which asks once for permission after reopening. In the hosted copy a raster
// can also come from IKAROS (r.ikaros = { uuid }): read over HTTP with the sign-in token, never copied.
// ---------------------------------------------------------------------------
const rasterGroup = new THREE.Group();
rasterGroup.name = 'rasters';
scene.add(rasterGroup);
const rasterRT = new Map();            // id -> { data, mesh, error, needsAccess, loading }
const rasterList = () => (project.rasters ||= []);
const WORLD_EXT = /\.(jgw|pgw|tfw|wld|jpgw|pngw|tifw|tiffw)$/i;

function disposeRasterMesh(rt) {
  if (!rt?.mesh) return;
  rasterGroup.remove(rt.mesh);
  rt.mesh.geometry.dispose(); rt.mesh.material.map?.dispose(); rt.mesh.material.dispose();
  rt.mesh = null;
}
/** (Re)draw one raster from its data and settings. */
function buildRaster(r) {
  const rt = rasterRT.get(r.id);
  if (!rt?.data) return;
  disposeRasterMesh(rt);
  const d = rt.data;
  if (!manager.origin) {               // nothing loaded yet: the raster defines the site origin
    const cz = d.kind === 'dem' ? d.min : (r.z ?? 0);
    manager.origin = [Math.round((d.bbox[0] + d.bbox[2]) / 200) * 100, Math.round((d.bbox[1] + d.bbox[3]) / 200) * 100, Math.floor(cz)];
  }
  const o = manager.origin, [x0, y0, x1, y1] = d.bbox;
  let geom, mat;
  if (d.kind === 'dem') {
    // a grid of at most ~512 x 512 vertices, coloured by height, shaded by its normals;
    // cells with no data are left open
    // A DEM is drawn as a surface of at most 512 points on its longer side (1024 for a regional terrain, which covers so
    // much ground that at 512 an island became a smooth blob: 100 km across was one point every 200 m, whatever the data).
    const step = Math.max(1, Math.ceil(Math.max(d.width, d.height) / (r.terrain ? 1024 : 512)));
    const nx = Math.floor((d.width - 1) / step) + 1, ny = Math.floor((d.height - 1) / step) + 1;
    const pos = new Float32Array(nx * ny * 3), col = new Float32Array(nx * ny * 3), ok = new Uint8Array(nx * ny);
    const dx = (x1 - x0) / d.width, dy = (y1 - y0) / d.height;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const pi = Math.min(d.width - 1, i * step), pj = Math.min(d.height - 1, j * step);
      const z = d.values[pj * d.width + pi], k = j * nx + i;
      pos[k * 3] = x0 + (pi + 0.5) * dx - o[0]; pos[k * 3 + 1] = y1 - (pj + 0.5) * dy - o[1];
      pos[k * 3 + 2] = (Number.isNaN(z) ? d.min : z) - o[2] + (r.offsetZ || 0);
      ok[k] = Number.isNaN(z) ? 0 : 1;
      const c = demColor(r.palette, (z - d.min) / Math.max(1e-9, d.max - d.min), r.palReverse);
      col[k * 3] = c[0]; col[k * 3 + 1] = c[1]; col[k * 3 + 2] = c[2];
    }
    const idx = [];
    for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, e = c + 1;
      if (ok[a] && ok[c] && ok[b]) idx.push(a, c, b);
      if (ok[b] && ok[c] && ok[e]) idx.push(b, c, e);
    }
    geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geom.setIndex(idx); geom.computeVertexNormals();
    mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  } else {
    // a picture: flat at r.z, or laid on a DEM raster (a 256 x 256 grid following it)
    const dem = r.onDem && rasterRT.get(r.onDem)?.data, demShift = (dem && rasterList().find(x => x.id === r.onDem)?.offsetZ) || 0;
    const n = dem ? 256 : 1;
    const pos = [], uv = [], idx = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const x = x0 + (x1 - x0) * i / n, y = y0 + (y1 - y0) * j / n;
      let z = r.z ?? 0;
      if (dem) { const h = demHeightAt(dem, x, y); z = Number.isNaN(h) ? z : h + 0.02 + demShift; }       // a DEM drawn with a Shift carries its pictures with it
      pos.push(x - o[0], y - o[1], z - o[2]); uv.push(i / n, j / n);
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; idx.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1); }
    geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geom.setIndex(idx);
    const cv = document.createElement('canvas'); cv.width = d.width; cv.height = d.height;
    cv.getContext('2d').putImageData(new ImageData(d.rgba, d.width, d.height), 0, 0);
    const tex = new THREE.CanvasTexture(cv);                    // flipY: row 0 (north) at v = 1
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
  }
  const op = r.opacity ?? 1;
  mat.transparent = op < 1; mat.opacity = op; mat.depthWrite = op >= 1;
  const mesh = new THREE.Mesh(geom, mat);
  mesh.visible = r.visible !== false;
  mesh.userData.rasterId = r.id;
  mesh.renderOrder = -1;
  rt.mesh = mesh;
  rasterGroup.add(mesh);
  if (d.kind === 'dem') redrapeFlatLayers();
  rasterTilesChanged(r);               // its IKAROS tiles, if it has them, are made again with the new settings (10c)
  requestRender();
}

/** Find a raster's file(s) again: inside the project folder by path, else a remembered handle. */
async function rasterFiles(r, ask = false) {
  if (r.ikaros) {
    if (!api.rasterFile) throw new Error(`this raster comes from ${T.database}: open the project in the hosted copy to see it`);
    return { file: api.rasterFile(r.ikaros.uuid, r.name), world: null };
  }
  const get = async (rel, key) => {
    if (rel && folder?.root) {
      let dir = folder.root;
      const parts = rel.split('/');
      for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
      return (await dir.getFileHandle(parts.at(-1))).getFile();
    }
    const h = await recallHandle(key);
    if (!h) throw new Error('the file is not known any more: add it again');
    const perm = h.queryPermission ? await h.queryPermission({ mode: 'read' }) : 'granted';
    if (perm !== 'granted') {
      if (!ask || (await h.requestPermission({ mode: 'read' })) !== 'granted') { const e = new Error('needs access'); e.needsAccess = true; throw e; }
    }
    return h.getFile();
  };
  const file = await get(r.rel, `raster:${r.id}`);
  const world = r.worldName ? await get(r.worldRel, `raster:${r.id}:world`) : null;
  return { file, world };
}
/**
 * Read a raster and bring it into the project grid. A raster in longitude / latitude (EPSG:4326,
 * as TanDEM-X and SRTM DEMs come) or in another known grid (UTM zone, Greek Grid) is resampled
 * cell by cell into the project CRS, so it lands where the models are. Without this a
 * geographic DEM sat at E 25, N 36 (degrees read as metres): near the grid's origin, hundreds
 * of km from the site. A raster with no CRS tag whose extent fits longitude / latitude is
 * taken as WGS 84 longitude / latitude.
 */
async function readRasterInProject(file, world, detail, xform = null, at = null) {
  const d = await readRasterReprojected(file, world, detail, at);
  if (xform) applyRasterXform(d, xform);
  return d;
}
/** Georeference a raster read into the project grid: shift / scale just move its outline; turning, warping and a
 *  change of coordinate system resample it (nearest cell, so heights are never blended with no-data). */
function applyRasterXform(d, spec) {
  const xf = makeXform(spec, projCrs());
  d.bbox0 = [...d.bbox]; d.resampled0 = !!d.resampled;       // as read, before this placing: what a world file for the original picture starts from
  const m = spec.kind === 'affine' ? spec.m : null;
  if (spec.kind) {
    if (m && Math.abs(m[1]) < 1e-12 && Math.abs(m[2]) < 1e-12 && m[0] > 0 && m[3] > 0) {
      const [x0, y0, x1, y1] = d.bbox, a = xf.fwd(x0, y0), b = xf.fwd(x1, y1);
      d.bbox = [a[0], a[1], b[0], b[1]];
    } else {
      if (!xf.inv) throw new Error('this transform cannot be undone, so the raster cannot be resampled with it');
      warpRaster(d, xf.fwd, xf.inv);
    }
  }
  if (xf.dz && d.kind === 'dem') for (let i = 0; i < d.values.length; i++) d.values[i] += xf.dz;
  d.notes.push(`Georeferenced: ${describeXform(spec)}.`);
}
async function readRasterReprojected(file, world, detail, at = null) {
  const d = await readRaster(file, world, detail);
  if (d.unplaced) {
    // A raster with no position (a scanned plan, a photograph). It is put where the user is looking, so it can be seen,
    // zoomed to and then georeferenced (Georeference → Control points). `at` is where it was put when it was
    // first added: the project keeps that (r.unplacedAt), so it comes back to the same spot and a warp made from points
    // clicked on it stays true. Nothing is reprojected: its numbers are a placeholder, not coordinates.
    const w = d.bbox[2] - d.bbox[0], h = d.bbox[3] - d.bbox[1], o = manager.origin;
    const c = at ? [at[0] + w / 2, at[1] + h / 2] : o ? [o[0] + controls.target.x, o[1] + controls.target.y] : [0, 0];
    d.bbox = [c[0] - w / 2, c[1] - h / 2, c[0] + w / 2, c[1] + h / 2];
    d.unplacedAt = [d.bbox[0], d.bbox[1]];
    return d;
  }
  const crs = projCrs(), dst = await needCrs(crs);
  const [x0, y0, x1, y1] = d.bbox;
  const looksGeographic = Math.abs(x0) <= 180 && Math.abs(x1) <= 180 && Math.abs(y0) <= 90 && Math.abs(y1) <= 90;
  const geographic = d.epsg === 4326 || (!d.epsg && looksGeographic);
  const src = !geographic && d.epsg && d.epsg !== crs && crs ? await needCrs(d.epsg) : null;
  if (!dst || (!geographic && !src)) {
    if (!crs) { if (geographic) d.notes.push(noCrsSay('A raster in longitude and latitude') + ' It is drawn with its numbers as they are, which will not fit a site grid in metres.'); }   // no coordinate system: every raster is taken as written
    else if (d.epsg && d.epsg !== crs && !geographic) d.notes.push(`The file says EPSG:${d.epsg}, which the viewer cannot reproject; the project is EPSG:${crs}. It is drawn with its coordinates as they are.`);
    return d;
  }
  if (geographic) {
    if (d.epsg && d.epsg !== 4326) d.notes.push(`Geographic EPSG:${d.epsg} taken as WGS 84.`);
    warpRaster(d, (lon, lat) => projectGeographic(dst, lon, lat), (E, N) => toGeographic(dst, E, N));
    d.notes.push(`Reprojected from longitude / latitude${d.epsg ? '' : ' (no CRS in the file: its extent looks like degrees)'} to EPSG:${crs}.`);
  } else {
    warpRaster(d, (x, y) => { const [lon, lat] = toGeographic(src, x, y); return projectGeographic(dst, lon, lat); },
                  (E, N) => { const [lon, lat] = toGeographic(dst, E, N); return projectGeographic(src, lon, lat); });
    d.notes.push(`Reprojected from EPSG:${d.epsg} to EPSG:${crs}.`);
  }
  d.epsg = crs;
  return d;
}
async function loadRaster(r, ask = false) {
  const rt = rasterRT.get(r.id) || {};
  rasterRT.set(r.id, rt);
  rt.loading = true; rt.error = null; rt.needsAccess = false;
  if (currentPane === 'rasters') renderRasterPane();
  try {
    if (r.derived) {
      rt.data = computeDerived(r.derived); r.kind = rt.data.kind; buildRaster(r);
      rt.loading = false; if (currentPane === 'rasters') renderRasterPane(); else renderTree(); return;
    }
    const { file, world } = await rasterFiles(r, ask);
    rt.data = await readRasterInProject(file, world, r.detail || 1024, r.xform, r.unplacedAt || null);
    r.kind = rt.data.kind;
    if (r.terrain?.attribution) rt.data.notes = [...(rt.data.notes || []), r.terrain.attribution];      // regional terrain from tiles: its source stays with it
    buildRaster(r);
    // pictures laid on this DEM are rebuilt now that it is here
    if (rt.data.kind === 'dem') for (const x of rasterList()) if (x.onDem === r.id) buildRaster(x);
    autoDrapePictures();
  } catch (e) {
    if (e.needsAccess) rt.needsAccess = true; else rt.error = e.message;
  }
  rt.loading = false;
  if (currentPane === 'rasters') renderRasterPane(); else renderTree();
}
/** On opening a project: rasters inside the folder load at once; others wait for a click
 *  ("Allow access") if the browser asks for permission again. */
async function restoreRasters() {
  for (const rt of rasterRT.values()) disposeRasterMesh(rt);
  rasterRT.clear();
  $('btn-rasters').disabled = !project; $('btn-shapes').disabled = !project; $('btn-tables').disabled = !project; $('btn-archive').disabled = !project; $('btn-export-shapes').disabled = !project; $('btn-xform').disabled = !project; $('btn-contours').disabled = !project; $('btn-viewshed').disabled = !project; $('btn-geotools').disabled = !project; $('btn-draw').disabled = !project; $('btn-export').disabled = !project;
  // rasters made by a tool (hillshade, clip, difference…) are worked out again from their source, so they wait for it
  const mine = rasterList(); await Promise.all(mine.filter(r => !r.derived).map(r => loadRaster(r, false)));
  for (const r of mine.filter(r => r.derived)) await loadRaster(r, false);
}

/** Pictures (orthophotos) follow the ground by default: a picture that lies on no DEM yet, overlaps a loaded DEM and was not
 *  put flat by choice ("Lay on: a flat height", kept as r.flat) is laid on the DEM it overlaps most. Before 0.9.46 this only
 *  happened when the DEM was already there at the moment the picture was added; a DEM added afterwards, or a project
 *  reopened, left the picture as a flat sheet at one height. The plan of a reconstruction (r.plan) stays at its own height. */
function autoDrapePictures() {
  const dems = rasterList().filter(x => x.kind === 'dem' && rasterRT.get(x.id)?.data);
  let n = 0;
  for (const r of rasterList()) {
    if (r.kind !== 'image' || r.onDem || r.flat || r.plan) continue;
    const b = rasterRT.get(r.id)?.data?.bbox; if (!b) continue;
    let best = null, bestA = 0;
    for (const d of dems) { const q = rasterRT.get(d.id).data.bbox, a = Math.max(0, Math.min(b[2], q[2]) - Math.max(b[0], q[0])) * Math.max(0, Math.min(b[3], q[3]) - Math.max(b[1], q[1])); if (a > bestA) { bestA = a; best = d; } }
    if (best) { r.onDem = best.id; buildRaster(r); n++; logChange('raster laid on DEM', `${r.name} on ${best.name}`); }
  }
  if (n) { markDirty(); requestRender(); if (currentPane === 'rasters') renderRasterPane(); }
  return n;
}
async function addRasterFiles(entries) {
  // entries: [{ file: File, handle?: FileSystemFileHandle }]; a raster and, optionally, its world file
  const worlds = entries.filter(e => WORLD_EXT.test(e.file.name));
  const imgs = entries.filter(e => !WORLD_EXT.test(e.file.name));
  if (!imgs.length) { $('rs-msg').textContent = 'Choose the raster file (and its world file if it has one).'; return; }
  for (const img of imgs) {
    const stem = img.file.name.replace(/\.[^.]+$/, '').toLowerCase();
    const wf = worlds.find(w => w.file.name.replace(/\.[^.]+$/, '').toLowerCase() === stem) || (imgs.length === 1 ? worlds[0] : null);
    const r = { id: crypto.randomUUID?.() || String(Date.now() + Math.random()), name: img.file.name, worldName: wf?.file.name || null,
                visible: true, opacity: 1, z: null, onDem: null, detail: +$('rs-detail').value || 1024 };
    // remember where it is: a path inside the project folder, else the file handle
    const relOf = async (h) => (h && folder?.root?.resolve ? (await folder.root.resolve(h))?.join('/') || null : null);
    r.rel = await relOf(img.handle); r.worldRel = wf ? await relOf(wf.handle) : null;
    if (!r.rel && img.handle) await rememberHandle(img.handle, `raster:${r.id}`);
    if (wf && !r.worldRel && wf.handle) await rememberHandle(wf.handle, `raster:${r.id}:world`);
    if (!img.handle) r.session = true;               // no handle (old browser): only for this session
    await addRasterEntry(r, img.file, wf?.file || null);
  }
  markDirty();
  renderRasterPane();
}
/** Add one raster to the project, read it and place it: r is its project entry, file / world what readRaster takes. */
async function addRasterEntry(r, file, world) {
  const rt = { loading: true };
  rasterRT.set(r.id, rt);
  rasterList().push(r);
  logChange('raster added', r.name);
  renderRasterPane();
  try {
    rt.data = await readRasterInProject(file, world, r.detail);
    r.kind = rt.data.kind;
    if (rt.data.unplaced) { r.unplaced = true; r.unplacedAt = rt.data.unplacedAt; }      // no position: kept where it was first shown, until it is georeferenced
    if (r.kind === 'image' && r.z === null) {
      // a picture starts just under the lowest loaded model (or on the site origin)
      const box = manager.visibleBox?.([...manager.models.keys()]);
      r.z = box && !box.isEmpty() ? box.min.z + (manager.origin?.[2] || 0) - 0.05 : (manager.origin?.[2] ?? 0);
      const dem = rasterList().find(x => x.kind === 'dem' && x.id !== r.id && rasterRT.get(x.id)?.data);
      if (dem) r.onDem = dem.id;
    }
    buildRaster(r);
    autoDrapePictures();                           // a DEM added after its orthophoto: the photo is laid on it now
    zoomToRaster(r);
  } catch (e) { rt.error = e.message; }
  rt.loading = false;
}

// Rasters from IKAROS (hosted copy, ikaros-mima#102): the DEMs and orthophotos the user may read there (list_raster,
// status Ready), ticked in a list and added like files. The project keeps only the raster's IKAROS id (r.ikaros.uuid).
const ikRasterSize = (b) => (b ? (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`) : '');
async function openIkarosRasters() {
  const box = $('rs-ik');
  if (!box.hidden) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = `<div class="muted">Reading the list of rasters from ${esc(T.database)}…</div>`;
  let list;
  try { list = await api.rasters(); } catch (e) { box.innerHTML = `<div class="error">${esc(e.message)}</div>`; return; }
  const have = new Set(rasterList().filter(r => r.ikaros).map(r => r.ikaros.uuid));
  if (!list.length) { box.innerHTML = `<div class="muted">${esc(T.Database)} has no rasters ready that you may read.</div>`; return; }
  let group = null;
  const rows = list.map((e) => {
    const g = [e.area, e.trench].filter(Boolean).join(' · ') || 'No area';
    const head = g !== group ? `<div class="rs-ik-group"><b>${esc(g)}</b></div>` : '';
    group = g;
    const bits = [e.type || (e.kind === 'dem' ? 'DEM' : 'Picture'), e.widthPx && e.heightPx ? `${e.widthPx} × ${e.heightPx} px` : '', ikRasterSize(e.bytes), e.crs || ''].filter(Boolean).join(' · ');
    const warn = e.warnings.length ? ` <span class="bad-text" title="${esc(e.warnings.join('\n'))}">⚠</span>` : '';
    const inProject = have.has(e.uuid);
    return `${head}<label class="rs-ik-row"><input type="checkbox" value="${esc(e.uuid)}" ${inProject ? 'disabled' : ''}> ${esc(e.name)}${warn}
      <span class="muted">${esc(bits)}${inProject ? ' · already in the project' : ''}</span></label>`;
  });
  box.innerHTML = `<div class="muted">Rasters in ${esc(T.database)} that you may read. They are read from ${esc(T.database)} when the project opens, at the
    Detail chosen above, and are not copied to your computer.</div><div class="rs-ik-list">${rows.join('')}</div>
    <div class="row"><button id="rs-ik-add" class="primary">Add ticked</button><button id="rs-ik-cancel">Cancel</button></div>`;
  $('rs-ik-cancel').onclick = () => { box.hidden = true; };
  $('rs-ik-add').onclick = async () => {
    const ticked = new Set([...box.querySelectorAll('input[type=checkbox]:checked')].map(c => c.value));
    if (!ticked.size) return;
    box.hidden = true;
    for (const e of list.filter(x => ticked.has(x.uuid))) {
      const r = { id: crypto.randomUUID?.() || String(Date.now() + Math.random()), name: e.name, ikaros: { uuid: e.uuid }, worldName: null,
                  visible: true, opacity: 1, z: null, onDem: null, detail: +$('rs-detail').value || 1024 };
      await addRasterEntry(r, api.rasterFile(e.uuid, e.name), null);
    }
    markDirty();
    renderRasterPane();
  };
}
$('rs-ikaros').hidden = !api.rasters;
$('rs-ikaros').onclick = () => openIkarosRasters().catch(alertError);
$('btn-rasters').onclick = () => openPane('rasters');

// ---------------------------------------------------------------------------
// Shapes: shapefiles (.shp + .dbf [+ .prj .cpg]) with Z, as layers of the project
// ---------------------------------------------------------------------------
// A shapefile becomes a layer like a database layer (symbology, labels, pop-ups, zoom), but
// its features are kept inside the project file (project.localLayers[id]), so it needs neither
// the database nor the original file afterwards. Shapes with Z keep their heights; flat ones
// are draped onto the models like the ASU polygons.
function renderShapePane() {
  $('sh-msg').textContent = $('sh-msg').dataset.t || '';
}
$('btn-shapes').onclick = () => openPane('shapes');
$('sh-add').onclick = () => $('sh-file').click();
$('sh-file').onchange = async (e) => { const fs = [...e.target.files]; e.target.value = ''; await addShapefiles(fs); };
let csvOpen = null;                                   // { name, parsed } while the column choice is shown
$('sh-csv-add').onclick = () => $('sh-csv-file').click();
$('sh-csv-file').onchange = async (e) => {
  const f = e.target.files?.[0]; e.target.value = '';
  if (!f) return;
  if (!project) { shapeMsg('Open a project first.', true); return; }
  try {
    const parsed = parseCSV(await f.text());
    csvOpen = { name: f.name, parsed };
    const opts = (none) => (none ? '<option value="-1">(none)</option>' : '') + parsed.header.map((h, i) => `<option value="${i}">${esc(h)}</option>`).join('');
    $('sh-csv-x').innerHTML = $('sh-csv-y').innerHTML = opts(false); $('sh-csv-z').innerHTML = $('sh-csv-l').innerHTML = opts(true);
    const g = parsed.guess;
    $('sh-csv-x').value = Math.max(g.x, 0); $('sh-csv-y').value = g.y >= 0 ? g.y : Math.min(1, parsed.header.length - 1);
    $('sh-csv-z').value = g.z; $('sh-csv-l').value = g.label; $('sh-csv-crs').value = '0'; $('sh-csv-epsg').hidden = true; $('sh-csv-epsg').value = '';
    $('sh-csv-title').textContent = `${f.name}: ${parsed.rows.length} row${parsed.rows.length === 1 ? '' : 's'}, ${parsed.header.length} columns${parsed.hasHeader ? '' : ' (no header line)'}`;
    shapeMsg(''); renderCsvPreview();
    $('sh-csv').hidden = false;
  } catch (err) { shapeMsg(`${f.name}: ${err.message}`, true); }
};
function renderCsvPreview() {
  if (!csvOpen) return;
  const p = csvOpen.parsed, c = { x: +$('sh-csv-x').value, y: +$('sh-csv-y').value };
  const rows = p.rows.slice(0, 3);
  $('sh-csv-preview').innerHTML = `<table class="al-table"><tr>${p.header.map((h, i) => `<th class="${i === c.x || i === c.y || i === +$('sh-csv-z').value ? 'bad-not' : ''}">${esc(h)}${i === c.x ? ' (X)' : i === c.y ? ' (Y)' : i === +$('sh-csv-z').value ? ' (Z)' : ''}</th>`).join('')}</tr>` +
    rows.map(r => `<tr>${p.header.map((_, i) => `<td>${esc(r[i] ?? '')}</td>`).join('')}</tr>`).join('') + '</table>';
}
for (const id of ['sh-csv-x', 'sh-csv-y', 'sh-csv-z']) $(id).onchange = renderCsvPreview;
$('sh-csv-crs').onchange = () => { const o = $('sh-csv-crs').value === 'other'; $('sh-csv-epsg').hidden = !o; if (o) $('sh-csv-epsg').focus(); };
$('sh-csv-cancel').onclick = () => { csvOpen = null; $('sh-csv').hidden = true; };
$('sh-csv-go').onclick = async () => {
  if (!csvOpen) return;
  const cols = { x: +$('sh-csv-x').value, y: +$('sh-csv-y').value, z: +$('sh-csv-z').value, label: +$('sh-csv-l').value };
  if (cols.x === cols.y) { shapeMsg('X and Y must be different columns.', true); return; }
  try {
    const from = $('sh-csv-crs').value === 'other' ? Math.round(+$('sh-csv-epsg').value) || 0 : +$('sh-csv-crs').value;
    if ($('sh-csv-crs').value === 'other' && !from) { shapeMsg('Type the EPSG code of the coordinates in the file.', true); return; }
    if (from && !projCrs()) { shapeMsg(noCrsSay('Converting coordinates from another system'), true); return; }
    if (from && from !== 4326 && !(await needCrs(from))) { shapeMsg(`EPSG:${from} is not a projected grid of the EPSG register.`, true); return; }
    const r = pointsFromRows(csvOpen.parsed, cols, from, projCrs());
    const msgText = await addShapeLayer(csvOpen.name.replace(/\.[^.]+$/, ''), r, csvOpen.name);
    const q = project.queries[project.queries.length - 1];
    if (r.labelField) q.labelField = r.labelField;           // shown on hover (and available for labels)
    csvOpen = null; $('sh-csv').hidden = true;
    markDirty(); renderQueries(); applyModelQueries(); requestRender();
    shapeMsg(msgText); toast('Points imported');
  } catch (err) { shapeMsg(err.message, true); }
};
let gpkgOpen = null;                                  // { name, db, layers } while the layer choice is shown
const shapeMsg = (t, bad) => { $('sh-msg').dataset.t = t; $('sh-msg').textContent = t; $('sh-msg').className = `small${bad ? ' error' : ''}`; };
/** Horizontal distance (m) between a layer's extent and the loaded models', or 0 when they overlap or are near (< 200 m). */
function layerFarFromModels(features) {
  const paths = [...manager.models.values()].filter(r => r.object3d).map(r => r.path);
  if (!paths.length) return 0;
  const mb = manager.boxOf(paths); if (!mb || mb.isEmpty()) return 0;
  const [ox, oy] = manager.origin || [0, 0];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const grow = (c) => { x0 = Math.min(x0, c[0] - ox); x1 = Math.max(x1, c[0] - ox); y0 = Math.min(y0, c[1] - oy); y1 = Math.max(y1, c[1] - oy); };
  for (const f of features) flatten(f.geometry, grow, l => l.forEach(grow));
  if (!isFinite(x0)) return 0;
  const dx = Math.max(0, mb.min.x - x1, x0 - mb.max.x), dy = Math.max(0, mb.min.y - y1, y0 - mb.max.y);
  const d = Math.hypot(dx, dy);
  return d > 200 ? d : 0;
}
/** Find the column that names each feature's context: the field whose values (as they are, or
 *  without a '*n' suffix) most often equal a loaded model's join key. Returns { field, keyOf } or null. */
function detectContextColumn(features, fields, opt = {}) {
  const keys = new Set([...manager.models.values()].map(m => String(m.key ?? '').trim()).filter(Boolean));
  if (!keys.size || !features.length) return null;
  // a bare context number (100) is accepted when only one model key ends in it (A/100); when the layer
  // also has a trench column ('Source', 'Trench', 'Area') the pair 'A/100' is tried first
  const tail = new Map();
  for (const k of keys) { const t = k.split('/').pop(); tail.set(t, tail.has(t) ? null : k); }
  const trenchField = opt.trench && fields.includes(opt.trench) ? opt.trench : opt.trench ? null : ['Source', 'Trench', 'Area', 'Site'].find(n => fields.includes(n));
  const trenchFixed = opt.trench && !trenchField ? String(opt.trench).trim() : '';   // a letter typed in (e.g. P)
  const variants = (v, props) => {
    const t = String(v ?? '').trim(); if (!t) return [];
    const bases = [t, t.split('*')[0], t.replace(/^0+(?=\d)/, '')];
    const out = [];
    if (trenchField && props[trenchField]) for (const x of bases) out.push(`${String(props[trenchField]).trim()}/${x}`);
    if (trenchFixed) for (const x of bases) out.push(`${trenchFixed}/${x}`);
    out.push(...bases);
    for (const x of bases) if (tail.get(x)) out.push(tail.get(x));
    return out;
  };
  let best = null;
  for (const field of fields) {
    if (field.startsWith('_') || field === trenchField || (opt.column && field !== opt.column)) continue;
    const keyOf = (props) => variants(props[field], props).find(x => keys.has(x)) || '';
    let hit = 0; for (const f of features) if (keyOf(f.properties)) hit++;
    if (hit / features.length >= 0.5 && (!best || hit > best.hit)) best = { field, keyOf, hit };
  }
  return best;
}
/** Put a read file / layer into the project as a shapes layer (a query with q.local). */
/** Elements of a point table that come with an "_Error" column (pXRF style: Au and Au_Error). */
const detectionCols = (q) => !q.local || q.mode !== 'points' ? [] : (q.fields || []).filter(c => !/_Error$/i.test(c) && (q.fields || []).includes(`${c}_Error`));
/** A new point layer with only the readings an instrument actually reported for one element. The instrument writes a fixed number
 *  (e.g. 6.666) for "not detected": that value is the most common one in the column and is left out. What is kept is a POSSIBLE detection:
 *  near the detection limit the reading is often no bigger than its own error, so value / error is added to judge each one. */
async function makeDetectionsLayer(q) {
  const cols = detectionCols(q), fs = project.localLayers?.[q.id]?.features || [];
  if (!cols.length) return;
  const col = (window.prompt(`Which element? (${cols.join(', ')})`, cols.includes('Au') ? 'Au' : cols[0]) || '').trim();
  if (!col) return;
  const c = cols.find(x => x.toLowerCase() === col.toLowerCase()); if (!c) { setMsg(`No column "${col}" with an _Error column here`); return; }
  const cnt = new Map(); for (const f of fs) { const v = Number(f.properties?.[c]); if (Number.isFinite(v)) cnt.set(v, (cnt.get(v) || 0) + 1); }
  const top = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0], ph = top && top[1] >= 0.5 * fs.length ? top[0] : null;
  const keep = fs.filter(f => { const v = Number(f.properties?.[c]); return f.properties?.[c] !== '' && f.properties?.[c] != null && Number.isFinite(v) && (ph === null || Math.abs(v - ph) > 1e-9); });
  if (!keep.length) { setMsg(`${c}: no reading was reported above "not detected"${ph !== null ? ` (${ph})` : ''}`); return; }
  const copies = keep.map((f, i) => { const g = JSON.parse(JSON.stringify(f)), v = Number(g.properties[c]), e = Number(g.properties[`${c}_Error`]);
    g.id = i + 1; g.properties.det_value = v; g.properties.det_error = Number.isFinite(e) ? e : null; g.properties.det_over_error = Number.isFinite(e) && e ? +(v / e).toFixed(2) : null; delete g.properties._fid; return g; });
  const fields = [...(q.fields || []).filter(x => x !== '_fid' && x !== '_ctxkey'), 'det_value', 'det_error', 'det_over_error'];
  const note = await addShapeLayer(`${c} possible detections`, { features: copies, fields, hasZ: !!q.hasZ, geomType: 'point', notes: [] }, q.sourceName || q.name, { noZoom: true });
  const nq = project.queries[project.queries.length - 1];
  nq.color = '#c8960c'; nq.style = defaultStyle(nq.color); nq.size = Math.max(0.1, (q.size || 0.04) * 3);
  await runQuery(nq); renderQueries(); markDirty(); requestRender();
  setMsg(`${c}: ${keep.length} reading${keep.length === 1 ? '' : 's'} above "not detected"${ph !== null ? ` (${ph})` : ''}. det_over_error = value ÷ error: well above 2 is a firmer detection, near 1 may be noise.`);
}
async function addShapeLayer(name, r, sourceName, opts = {}) {
  if (!r.features.length) throw new Error('no shapes in it');
  logChange('shapes added', `${name}: ${r.features.length} shapes from ${sourceName || name}`);
  const id = `shp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const color = LAYER_COLOURS[(project.queries.filter(q => q.local).length + 2) % LAYER_COLOURS.length];
  (project.localLayers ||= {})[id] = { features: r.features };
  const fields = [...(r.fields.length ? r.fields : []), ...(r.fields.includes('_fid') ? [] : ['_fid'])];
  const q = { id, local: true, layer: `shp_${id}`, conditions: [], mode: 'points', name, color, style: defaultStyle(color),
              visible: true, size: 0.04, fields, geomType: ({ point: 'points', multipoint: 'points', line: 'lines', polygon: 'polygons' })[r.geomType] || 'shapes',
              hasZ: r.hasZ, sourceName, notes: r.notes };
  if (!r.fields.includes('_fid')) for (const f of r.features) if (f.properties._fid === undefined) f.properties._fid = f.id;
  // Points spread over a wide area (more than 2 km across: sites on a map, not finds in a trench) get markers that keep
  // their size on screen; at 4 cm they could not be seen at all. Changed in Symbology like any other setting.
  if (q.geomType === 'points') {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const f of r.features) { const c = f.geometry?.type === 'Point' ? f.geometry.coordinates : f.geometry?.coordinates?.[0]; if (!c || !Number.isFinite(c[0])) continue; x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); }
    if (Math.hypot(x1 - x0, y1 - y0) > 2000) { q.screenSize = 5; q.notes = [...(q.notes || []), 'The points are spread over more than 2 km, so their markers keep the same size on screen at any zoom (Symbology → Same size on screen).']; }
  }
  // Flat points / shapes are draped onto the opening surface of their OWN context when one column
  // holds the models' join keys (e.g. 'Context' = 100, 122*1): that gives the context's opening
  // height as Z. Chosen automatically (>= 50 % of the features match a loaded model key); features
  // without a match fall back to all visible models.
  const ctxJoin = !r.hasZ ? detectContextColumn(r.features, r.fields) : null;
  if (ctxJoin) {
    for (const f of r.features) f.properties._ctxkey = ctxJoin.keyOf(f.properties);
    q.drapeBy = '_ctxkey'; q.drapeFrom = ctxJoin.field;
    q.fields = [...q.fields, '_ctxkey'];
  }
  project.queries.push(q);
  try {
    await runQuery(q);
    const rt = queryRuntime.get(q.id);
    if (rt?.error) throw new Error(rt.error);
    if (!opts.noZoom && (rt?.mesh || rt?.lines || rt?.fill)) { const bx = runtimeFocusBox(rt); if (!bx.isEmpty()) zoomToBox(bx); }
    q.farAway = layerFarFromModels(r.features);
  } catch (e) { project.queries = project.queries.filter(x => x !== q); delete project.localLayers[id]; disposeRuntime(queryRuntime.get(id)); queryRuntime.delete(id); throw e; }
  const farAway = q.farAway; delete q.farAway;
  const far = farAway ? `\n⚠ ${name} lies about ${farAway >= 1000 ? (farAway / 1000).toFixed(1) + ' km' : Math.round(farAway) + ' m'} from your models: it is probably in a different coordinate system (a local site grid?). Remove it and import again, choosing its coordinate system.` : '';
  return far ? `${name}: ${fmtNum(r.features.length)} ${q.geomType}${far}` : `${name}: ${fmtNum(r.features.length)} ${q.geomType}${r.hasZ ? ' with Z' : q.drapeFrom ? ` (no Z: height from the opening model of the ${T.context} in “${q.drapeFrom}”)` : ' (no Z: draped on the models)'}${r.notes.length ? ' · ' + r.notes.join(' ') : ''}`;
}
function renderGpkgChoice() {
  const box = $('sh-gpkg');
  box.hidden = !gpkgOpen;
  if (!gpkgOpen) return;
  $('sh-gpkg-title').textContent = `${gpkgOpen.name}: ${gpkgOpen.layers.length} layer${gpkgOpen.layers.length === 1 ? '' : 's'}`;
  $('sh-gpkg-layers').innerHTML = gpkgOpen.layers.map((l, i) => `<label class="block"><input type="checkbox" data-i="${i}" ${gpkgOpen.layers.length === 1 ? 'checked' : ''}>
    <b>${esc(l.title)}</b> <span class="muted">${esc(l.geomType.toLowerCase())}${l.hasZ ? ' with Z' : ''} · ${fmtNum(l.count)} feature${l.count === 1 ? '' : 's'}${l.epsg ? ` · EPSG:${l.epsg}` : ''}</span></label>`).join('')
    || '<div class="muted">This GeoPackage has no feature layers.</div>';
  $('sh-gpkg-go').disabled = !gpkgOpen.layers.length;
}
$('sh-gpkg-cancel').onclick = () => { gpkgOpen?.db.close(); gpkgOpen = null; renderGpkgChoice(); };
$('sh-gpkg-crs').onchange = () => { const v = $('sh-gpkg-crs').value; $('sh-gpkg-epsg').hidden = v !== 'epsg'; $('sh-gpkg-prj').hidden = v !== 'prj'; };
$('sh-gpkg-go').onclick = async () => {
  const picked = [...$('sh-gpkg-layers').querySelectorAll('input:checked')].map(i => gpkgOpen.layers[+i.dataset.i]);
  if (!picked.length) { shapeMsg('Tick at least one layer.', true); return; }
  $('sh-gpkg-go').disabled = true; shapeMsg('Reading…');
  const done = [], problems = [];
  let override = null;
  const how = $('sh-gpkg-crs').value;
  try {
    if (how === 'epsg') { const e = +$('sh-gpkg-epsg').value; if (!e) throw new Error('type the EPSG code'); override = { epsg: e }; }
    if (how === 'prj') { const f = $('sh-gpkg-prj').files?.[0]; if (!f) throw new Error('choose the .prj file'); override = { prjText: await f.text(), name: f.name }; }
  } catch (e) { shapeMsg(e.message, true); $('sh-gpkg-go').disabled = false; return; }
  if (override || picked.some((l) => l.epsg && l.epsg !== 4326 && !isBuiltInCrs(l.epsg))) await crsBook();     // a layer in a national grid: its table is read first
  for (const l of picked) {
    try { done.push(await addShapeLayer(l.title, readGeoPackageLayer(gpkgOpen.db, l, projCrs(), override), gpkgOpen.name)); }
    catch (e) { problems.push(`${l.title}: ${e.message}`); }
  }
  gpkgOpen.db.close(); gpkgOpen = null; renderGpkgChoice();
  markDirty(); renderQueries(); applyModelQueries(); requestRender();
  shapeMsg([...done, ...problems].join('\n'), !!problems.length && !done.length);
  if (done.length) { toast(`${done.length} layer(s) added from the GeoPackage`); if (!problems.length) showTab('project'); }
};
async function addShapefiles(files, opts = {}) {
  const msg = shapeMsg;
  if (!project) { msg('Open a project first.', true); return; }
  const gp = files.filter(f => /\.gpkg$/i.test(f.name));
  if (gp.length) {
    try {
      gpkgOpen?.db.close();
      const g = await openGeoPackage(gp[0]);
      gpkgOpen = { name: gp[0].name, ...g };
      msg(gp.length > 1 ? 'Only the first GeoPackage is opened: import the others one at a time.' : '');
      renderGpkgChoice();
    } catch (e) { msg(`${gp[0].name}: ${e.message}`, true); }
    files = files.filter(f => !/\.gpkg$/i.test(f.name));
    if (!files.length) return;
  }
  const stemOf = (f) => f.name.replace(/\.[^.]+$/, '');
  const extOf = (f) => f.name.split('.').pop().toLowerCase();
  const sets = new Map();
  for (const f of files) { const k = stemOf(f).toLowerCase(); (sets.get(k) || sets.set(k, { stem: stemOf(f) }).get(k))[extOf(f)] = f; }
  const done = [], problems = [];
  for (const set of sets.values()) {
    if (!set.shp) { problems.push(`${set.stem}: the .shp file is missing (choose the .shp, .dbf and .prj together).`); continue; }
    try {
      const r = await readShapefile({ shp: set.shp, dbf: set.dbf, prj: set.prj, cpg: set.cpg }, projCrs());
      done.push(await addShapeLayer(set.stem, r, set.shp.name));
    } catch (err) { problems.push(`${set.stem}: ${err.message}`); }
  }
  markDirty(); renderQueries(); applyModelQueries(); requestRender();
  msg([...done, ...problems].join('\n'), !!problems.length && !done.length);
  if (done.length) toast(`${done.length} shapes layer(s) added`);
  if (done.length && !problems.length && !opts.stay) showTab('project');
}

// Choosing raster files: from the Rasters pane, and from Georeference ("Add a picture from a file…"), which then opens on the
// picture that was added. `then` is called with the rasters that are new.
let rasterPickThen = null;
async function pickRasterFiles(then = null) {
  const before = new Set(rasterList().map(r => r.id)), fresh = () => rasterList().filter(r => !before.has(r.id));
  if (window.showOpenFilePicker) {
    try {
      const hs = await window.showOpenFilePicker({ multiple: true, id: 'web3dgis-raster', types: [{ description: 'Rasters and world files',
        accept: { 'image/tiff': ['.tif', '.tiff'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/png': ['.png'], 'image/webp': ['.webp'],
                  'text/plain': ['.jgw', '.pgw', '.tfw', '.wld', '.jpgw', '.pngw', '.tifw'] } }] });
      await addRasterFiles(await Promise.all(hs.map(async h => ({ file: await h.getFile(), handle: h }))));
      then?.(fresh());
    } catch (e) { if (e.name !== 'AbortError') alertError(e); }
  } else { rasterPickThen = then ? () => then(fresh()) : null; $('rs-file').click(); }
}
$('rs-add').onclick = () => pickRasterFiles();
$('rs-file').onchange = async (e) => { const fs = [...e.target.files]; e.target.value = ''; const then = rasterPickThen; rasterPickThen = null; await addRasterFiles(fs.map(f => ({ file: f }))); then?.(); };

/** Open Georeference on this raster, set to Control points: the way to give a raster with no position one. */
function georeferenceRaster(r) {
  zoomToRaster(r);
  openPane('xform'); renderXformPane();
  const t = xfTargets().find((x) => x.r === r);
  if (t) $('xf-layer').value = t.id;
  document.querySelector('input[name="xf-mode"][value="warp"]').checked = true;
  xfFillFromSpec(); showXfState(); showXfMode(); showXfSave();
}
function zoomToRaster(r) {
  const m = rasterRT.get(r.id)?.mesh;
  if (!m) return;
  m.geometry.computeBoundingBox();
  zoomToBox(m.geometry.boundingBox.clone());
}
/** Rasters assigned to a trench (as listed in Contents). */
function rastersOf(t) {
  if (!project || !t) return [];
  return rasterList().filter(r => r.trench && r.trench.toUpperCase() === String(t).toUpperCase());
}
function setRasterVisible(r, on) {
  r.visible = on;
  const rt = rasterRT.get(r.id);
  if (rt?.mesh) rt.mesh.visible = on;
  // a picture on a DEM that is switched off decides whether that DEM is draped on (demMeshes)
  if (rt?.data?.kind === 'dem' || (r.onDem && rasterList().find(x => x.id === r.onDem)?.visible === false)) redrapeFlatLayers();
  markDirty(); requestRender();
}
/** One raster in Contents: tick box, name, kind, what it is assigned to, opacity, zoom;
 *  right-click for Assign / Properties / Remove. */
function rasterRow(r, inTrench = false) {
  const rt = rasterRT.get(r.id) || {}, d = rt.data;
  const row = document.createElement('div');
  row.className = 'mdl rst';
  row.dataset.raster = r.id;
  const kind = (d?.kind || r.kind) === 'dem' ? 'DEM' : 'picture';
  const where = r.trench ? `Trench ${esc(r.trench)}${r.context ? ` · ${T.context} ${esc(r.context)}` : ''}` : 'not assigned';
  const unplaced = !!r.unplaced && !r.xform;            // read without a position and not put in its place yet
  const state = rt.loading ? ' · reading…' : rt.needsAccess ? ' · needs access (Properties)' : rt.error ? ' · error' : unplaced ? ' · <b class="warn">not placed yet</b>' : '';
  const rinfo = d ? `${d.kind === 'dem' ? `DEM, ${d.min.toFixed(2)}–${d.max.toFixed(2)} m` : 'Picture'} · ${d.width} × ${d.height} px${r.worldName ? ` · world file ${esc(r.worldName)}` : ''}${r.offsetZ ? ` · shifted ${r.offsetZ} m` : ''}` : (rt.loading ? 'Reading…' : 'Not loaded');
  FOLD0.set(r, true);
  row.innerHTML = `${legTwisty(r, true)}<input type="checkbox" ${r.visible !== false ? 'checked' : ''}>
    <span class="name" title="${esc(r.rel || r.name)}"><span class="ricon">▦</span> ${r.context ? `<b>${T.Context} ${esc(r.context)}</b> ` : ''}${esc(r.name)}<br><span class="file">${kind}${inTrench ? '' : ` · ${where}`}${state}</span></span>
    <input type="range" class="mdl-op${(r.opacity ?? 1) < 1 ? ' set' : ''}" min="0.1" max="1" step="0.05" value="${r.opacity ?? 1}" title="Opacity">
    ${unplaced ? '<button class="small-btn rst-georef" title="This raster has no position. Put it in its place: click points on it and give their real coordinates, or pick them on a 3D model.">Georeference…</button>' : ''}
    <button class="zoom" title="Zoom to this raster">${ZOOM}</button>`;
  row.querySelector('.rst-georef')?.addEventListener('click', () => georeferenceRaster(r));
  row.querySelector('input[type=checkbox]').onchange = (e) => setRasterVisible(r, e.target.checked);
  { const inf = document.createElement('div'); inf.className = 'legend lg-info rst-info'; inf.innerHTML = `<div class="muted">${rinfo}</div><div class="muted">${esc(r.rel || r.name)}</div>`;
    row.querySelector('.name').appendChild(inf); wireTwisty(row, r, [inf]); }
  row.querySelector('.mdl-op').oninput = (e) => {
    r.opacity = +e.target.value; e.target.classList.toggle('set', r.opacity < 1);
    const m = rasterRT.get(r.id)?.mesh?.material;
    if (m) { m.opacity = r.opacity; m.transparent = r.opacity < 1; m.depthWrite = r.opacity >= 1; m.needsUpdate = true; requestRender(); }
    markDirty();
  };
  row.querySelector('.zoom').onclick = () => zoomToRaster(r);
  row.querySelector('.name').ondblclick = () => zoomToRaster(r);
  row.querySelector('.name').onclick = () => openPane('rasters');
  row.oncontextmenu = (e) => { e.preventDefault(); rasterMenu(e, r); };
  return row;
}
/** Centre [E, N] of a feature list (for turning / scaling about the middle of a layer). */
function centreOfFeatures(features) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const grow = (c) => { if (c[0] < x0) x0 = c[0]; if (c[0] > x1) x1 = c[0]; if (c[1] < y0) y0 = c[1]; if (c[1] > y1) y1 = c[1]; };
  for (const f of features) flatten(f.geometry, grow, l => l.forEach(grow));
  return isFinite(x0) ? [(x0 + x1) / 2, (y0 + y1) / 2] : [0, 0];
}

// ---- Edit > Georeference -------------------------------------------------------------------------
// Works on layers (shapes, database layers) and rasters. The result is a small "spec" kept on the layer
// (q.xform / raster.xform) and applied when it is drawn; the original numbers are never touched.
// Three ways to place something: control points fitted by a method the user chooses (xform.js GEOREF_METHODS), by hand
// (typed numbers, or dragged in the view), or reprojecting from another coordinate system.
const xfTargets = () => [
  ...project.queries.map(q => ({ id: `q:${q.id}`, name: q.name, q })),
  ...rasterList().map(r => ({ id: `r:${r.id}`, name: `${r.name} (raster)`, r })),
];
const xfTarget = () => xfTargets().find(t => t.id === $('xf-layer').value);
const xfMode = () => document.querySelector('input[name="xf-mode"]:checked').value;
let xfPrjText = '';
function renderXformPane() {
  const keep = $('xf-layer').value, ts = xfTargets();
  $('xf-layer').innerHTML = ts.length ? ts.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('') : '<option value="">(no layers yet)</option>';
  if (ts.some(t => t.id === keep)) $('xf-layer').value = keep;
  if (!$('xf-method').options.length) {                       // every method can be chosen; one with too few points says how many it needs
    $('xf-method').innerHTML = GEOREF_METHODS.map(m => `<option value="${m.id}">${esc(m.name)} (${m.need}+ point${m.need > 1 ? 's' : ''})</option>`).join('');
    $('xf-method').value = 'helmert';
  }
  $('xf-projcrs').textContent = crsText();
  $('xf-vproj').textContent = project?.vdatum || 'EGM2008';
  xfFillFromSpec(); showXfState(); showXfMode(); showXfSave();
}
/** The control points and method a layer was placed with come back when it is chosen again, so they can be added to. */
function xfFillFromSpec() {
  const spec = (xfTarget()?.q || xfTarget()?.r)?.xform;
  if (!spec?.pairs?.length) return;
  $('xf-pairs').value = spec.pairs.map(p => [...p.from, ...p.to].join(' ')).join('\n');
  if (georefMethod(spec.method)) $('xf-method').value = georefMethod(spec.method).id;
}
function showXfState() {
  const t = xfTarget(), spec = (t?.q || t?.r)?.xform;
  $('xf-state').textContent = !t ? '' : spec ? `Now: ${describeXform(spec)}. Applying again replaces it.` : t.r?.unplaced ? 'Not placed yet: it has no position of its own and is shown where you were looking.' : 'Not changed: drawn with the numbers it has.';
}
function showXfMode() {
  const m = xfMode();
  $('xf-crs').hidden = m !== 'crs'; $('xf-move').hidden = m !== 'move'; $('xf-warp').hidden = m !== 'warp';
  $('xf-epsg').hidden = $('xf-crs-how').value !== 'epsg'; $('xf-prj').hidden = $('xf-crs-how').value !== 'prj';
  const v = $('xf-vmode').value;
  $('xf-N-wrap').hidden = v !== 'ellip'; $('xf-off-wrap').hidden = v !== 'offset';
  $('xf-vnote').textContent = v === 'ellip'
    ? 'Orthometric height = ellipsoidal height − N. Take N for the site from a geoid calculator (e.g. NOAA, ICGEM) or your GNSS base report; the viewer does not carry the EGM2008 grid (it is very large). Over a trench, N changes by millimetres.'
    : v === 'offset' ? 'Added to every height of the layer (negative to lower it).' : '';
  if (m !== 'move') xfDragEnd();
  if (m !== 'warp') { xfPickEnd(); xfMarksClear(); }
  if (m === 'warp') showWarpFit();
}
const xfDz = () => { const v = $('xf-vmode').value; return v === 'ellip' ? -(+$('xf-N').value || 0) : v === 'offset' ? (+$('xf-off').value || 0) : 0; };
function parsePairs(text) {
  const out = [], bad = [];
  text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#')).forEach((l, i) => {
    const sep = /[\t;]/.test(l) ? /[\t;]+/ : /[\s,]+/;
    const v = l.split(sep).map(x => +x.replace(',', '.'));
    if (v.length >= 4 && v.slice(0, 4).every(Number.isFinite)) out.push({ from: [v[0], v[1]], to: [v[2], v[3]] }); else bad.push(i + 1);
  });
  return { pairs: out, bad };
}
function showWarpFit() {
  const { pairs, bad } = parsePairs($('xf-pairs').value), el = $('xf-fit'), M = georefMethod($('xf-method').value);
  $('xf-method-say').textContent = M ? `${M.name}: ${M.says}. Needs ${M.need} point${M.need > 1 ? 's' : ''} or more.${M.curved ? ' It bends the layer, so a raster is redrawn (this takes a moment on a large one).' : ''}` : '';
  xfMarksDraw(pairs);
  const badSay = bad.length ? `<div class="warn">Line${bad.length > 1 ? 's' : ''} ${bad.join(', ')} could not be read (four numbers are needed).</div>` : '';
  if (!pairs.length) { el.innerHTML = badSay; return null; }
  const r = solveGeoref(pairs, M.id);
  if (r.error) { el.innerHTML = `${badSay}<span class="warn">${esc(r.error)}</span>`; return null; }
  const loo = r.loo, errs = loo || r.residuals.map(x => x.err), worst = Math.max(...errs);
  const f = (v) => (Number.isFinite(v) ? v.toFixed(3) : '?');
  el.innerHTML = `${badSay}<table class="small"><tr><th>#</th><th>dE</th><th>dN</th><th>error (m)</th>${loo ? '<th title="How far this point lands from its place when the fit is made without it.">without it (m)</th>' : ''}</tr>${r.residuals.map((x, i) =>
      `<tr${errs[i] === worst && r.n > r.need && worst > 1e-6 ? ' class="warn"' : ''}><td>${i + 1}</td><td>${f(x.dx)}</td><td>${f(x.dy)}</td><td>${f(x.err)}</td>${loo ? `<td>${f(loo[i])}</td>` : ''}</tr>`).join('')}</table>
    <div><b>${esc(r.name)}</b> · <b>RMSE ${r.rmse.toFixed(3)} m</b> over ${r.n} point${r.n > 1 ? 's' : ''}${r.rotation !== undefined && r.method !== 'shift' ? ` · turned ${r.rotation.toFixed(3)}° · scale ${r.scale.toFixed(6)}` : ''}${r.scaleE !== undefined ? ` · scale ${r.scaleE.toFixed(6)} E, ${r.scaleN.toFixed(6)} N` : ''}</div>
    ${r.method === 'tps' ? `<div class="muted">A thin plate spline passes through every point, so its error is always zero and cannot show a wrong point. ${loo ? 'Read the last column instead: the largest value is marked.' : 'Add a fourth point to get a check on each.'}</div>`
      : r.n === r.need && r.method !== 'shift' ? '<div class="warn">Only the minimum number of points: the fit cannot be checked. Add more.</div>' : ''}`;
  return { ...r, pairs };
}

// -- control points clicked in the view --
/** Where a click is, in project coordinates. onLayer: the click is meant for the layer being placed (a flat raster is hit on its own plane). */
function xfClickPoint(x, y, onLayer) {
  const t = xfTarget();
  if (onLayer && t?.r) { const z = (t.r.z ?? 0) - manager.origin[2]; const g = groundPointAt(x, y, t.r.onDem ? undefined : z); if (g) return toAbs(g); }
  const h = pickAt(x, y, { noSlab: true });
  if (h?.kind === 'point') return toAbs(h.layer.local[h.index]);
  if (h?.point) return toAbs(h.point);
  const g = groundPointAt(x, y); return g ? toAbs(g) : null;
}
function xfPickSay() {
  const n = parsePairs($('xf-pairs').value).pairs.length;
  $('xf-pick').textContent = xfPick ? 'Stop clicking' : 'Add points by clicking';
  $('xf-pick-say').innerHTML = !xfPick ? '' : xfPick.step === 0 ? `<b>Point ${n + 1}, first click:</b> the point on the layer.` : `<b>Point ${n + 1}, second click:</b> where that point belongs.`;
}
function xfPickStart() {
  if (xfPick) return xfPickEnd();
  if (!xfTarget()) { $('xf-msg').innerHTML = '<span class="warn">Choose a layer first.</span>'; return; }
  xfDragEnd(); xfPick = { step: 0, from: null }; setPickCursor(true); xfPickSay();
}
function xfPickEnd() { if (!xfPick) return; xfPick = null; setPickCursor(false); xfPickSay(); }
function xfPickClick(x, y) {
  if (currentPane !== 'xform' || xfMode() !== 'warp') return xfPickEnd();
  const p = xfClickPoint(x, y, xfPick.step === 0);
  if (!p) { $('xf-pick-say').innerHTML = '<span class="warn">Nothing under that click. Try again.</span>'; return; }
  if (xfPick.step === 0) {
    // the layer is drawn through the placing it has now; a control point is in its ORIGINAL numbers, so go back through it
    const o = xfTarget().q || xfTarget().r; let from = [p[0], p[1]];
    if (o.xform?.kind) { try { const inv = makeXform(o.xform, projCrs()).inv; if (inv) from = inv(p[0], p[1]); } catch { /* drawn as it is */ } }
    xfPick.from = from; xfPick.step = 1;
  } else {
    const f = xfPick.from, n = (v) => +v.toFixed(4);
    $('xf-pairs').value = ($('xf-pairs').value.trim() ? $('xf-pairs').value.replace(/\s+$/, '') + '\n' : '') + [n(f[0]), n(f[1]), n(p[0]), n(p[1])].join(' ');
    xfPick.step = 0; xfPick.from = null; showWarpFit();
  }
  xfPickSay(); xfMarksDraw(parsePairs($('xf-pairs').value).pairs);
}
function xfPickRemoveLast() {
  const ls = $('xf-pairs').value.split(/\r?\n/).filter(l => l.trim());
  if (xfPick?.step === 1) { xfPick.step = 0; xfPick.from = null; } else ls.pop();
  $('xf-pairs').value = ls.join('\n'); showWarpFit(); xfPickSay();
}
/** Small marks in the view: where each control point is on the layer now (orange) and where it belongs (green). */
function xfMarksClear() { if (!xfMarks) return; overlay.remove(xfMarks); xfMarks.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); xfMarks = null; }
function xfMarksDraw(pairs) {
  xfMarksClear();
  const t = xfTarget(); if (!t || currentPane !== 'xform' || xfMode() !== 'warp' || !(pairs.length || xfPick?.from)) return;
  const o = manager.origin, obj = t.q || t.r, z = t.r ? (t.r.z ?? 0) - o[2] + 0.05 : controls.target.z;
  let fwd = (x, y) => [x, y]; if (obj.xform?.kind) { try { fwd = makeXform(obj.xform, projCrs()).fwd; } catch { /* as typed */ } }
  const A = [], B = [], L = [];
  for (const p of [...pairs, ...(xfPick?.from ? [{ from: xfPick.from }] : [])]) {
    const a = fwd(p.from[0], p.from[1]); A.push(a[0] - o[0], a[1] - o[1], z);
    if (p.to) { B.push(p.to[0] - o[0], p.to[1] - o[1], z); L.push(a[0] - o[0], a[1] - o[1], z, p.to[0] - o[0], p.to[1] - o[1], z); }
  }
  const pts = (arr, color) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); const m = new THREE.Points(g, new THREE.PointsMaterial({ color, size: 9, sizeAttenuation: false, depthTest: false })); m.renderOrder = 50; return m; };
  xfMarks = new THREE.Group(); xfMarks.userData.noPick = true;
  xfMarks.add(pts(A, 0xff7a00)); if (B.length) xfMarks.add(pts(B, 0x1fa34a));
  if (L.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(L, 3)); const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x1fa34a, depthTest: false })); l.renderOrder = 49; xfMarks.add(l); }
  overlay.add(xfMarks);
}

// -- placing by hand: drag in the view --
// The drawn objects of the layer are moved as a whole while dragging (a preview: a matrix on the objects), from where the
// layer is NOW. Apply turns the result into the layer's transform: the drag after the affine it already had.
function xfDragObjects(t) {
  if (t.r) { const m = rasterRT.get(t.r.id)?.mesh; return m ? [m] : []; }
  const rt = queryRuntime.get(t.q.id); return [rt?.mesh, rt?.lines, rt?.fill].filter(Boolean);
}
function xfDragCentre(t) {
  if (t.r) { const b = rasterRT.get(t.r.id)?.data?.bbox; return b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : null; }
  const b = runtimeFocusBox(queryRuntime.get(t.q.id)); if (b.isEmpty()) return null;
  return [(b.min.x + b.max.x) / 2 + manager.origin[0], (b.min.y + b.max.y) / 2 + manager.origin[1]];
}
function xfDragStart() {
  if (xfDrag) return xfDragEnd();
  const t = xfTarget(), say = (m) => { $('xf-drag-say').innerHTML = `<span class="warn">${esc(m)}</span>`; };
  if (!t) return say('Choose a layer first.');
  const spec = (t.q || t.r).xform;
  if (spec?.kind && spec.kind !== 'affine') return say('This layer is placed by a fit that bends it or by a change of coordinate system, and that cannot be dragged further. Use Remove transform first, or add control points.');
  const objs = xfDragObjects(t), c = xfDragCentre(t);
  if (!objs.length || !c) return say('This layer is not drawn yet, so there is nothing to drag. Show it first.');
  xfPickEnd();
  for (const o of objs) { o.updateMatrix(); o.userData.xfBase = o.matrix.clone(); o.matrixAutoUpdate = false; }
  xfDrag = { id: t.id, m: [1, 0, 0, 1, 0, 0], objs, centre: c, z: t.r && !t.r.onDem ? (t.r.z ?? 0) - manager.origin[2] : undefined, down: null };
  xfDragShow();
}
function xfDragPreview() {
  const [a, b, c, d, tx, ty] = xfDrag.m, o = manager.origin;
  const P = new THREE.Matrix4().set(a, b, 0, tx + a * o[0] + b * o[1] - o[0], c, d, 0, ty + c * o[0] + d * o[1] - o[1], 0, 0, 1, 0, 0, 0, 0, 1);
  for (const ob of xfDrag.objs) { ob.matrix.multiplyMatrices(P, ob.userData.xfBase); ob.matrixWorldNeedsUpdate = true; }
  requestRender();
}
function xfDragShow() {
  const on = !!xfDrag;
  $('xf-drag').textContent = on ? 'Stop dragging' : 'Drag it in the view'; $('xf-drag-help').hidden = !on; $('xf-drag-undo').hidden = !on;
  canvas.style.cursor = on ? 'move' : '';
  if (!on) { $('xf-drag-say').textContent = ''; return; }
  const p = affineParts(xfDrag.m, xfDrag.centre), still = xfDrag.m.every((v, i) => Math.abs(v - [1, 0, 0, 1, 0, 0][i]) < 1e-12);
  $('xf-drag-say').innerHTML = still ? 'Not moved yet.' : `Moved <b>${p.dE.toFixed(3)} E, ${p.dN.toFixed(3)} N</b> · turned <b>${p.rot.toFixed(2)}°</b> · scale <b>${p.scale.toFixed(4)}</b>. Press <b>Apply</b> to keep it.`;
}
function xfDragEnd() {
  if (!xfDrag) return;
  for (const o of xfDrag.objs) { if (o.userData.xfBase) { o.matrix.copy(o.userData.xfBase); delete o.userData.xfBase; } o.matrixAutoUpdate = true; o.matrixWorldNeedsUpdate = true; }
  xfDrag = null; controls.enabled = true; xfDragShow(); requestRender();
}
function xfDragReset() { if (!xfDrag) return; xfDrag.m = [1, 0, 0, 1, 0, 0]; xfDragPreview(); xfDragShow(); }
/** Everything that takes over clicks or moves things for show is put away (another pane was opened, or this one closed). */
function xfStopInteractive() { xfDragEnd(); xfPickEnd(); xfMarksClear(); }
canvas.addEventListener('pointerdown', (e) => {
  if (!xfDrag || e.button !== 0) return;
  if (currentPane !== 'xform') return xfStopInteractive();
  const g = groundPointAt(e.clientX, e.clientY, xfDrag.z); if (!g) return;
  e.stopImmediatePropagation(); e.preventDefault();
  const s = toAbs(g), c = [...xfDrag.centre]; const cc = [xfDrag.m[0] * c[0] + xfDrag.m[1] * c[1] + xfDrag.m[4], xfDrag.m[2] * c[0] + xfDrag.m[3] * c[1] + xfDrag.m[5]];
  xfDrag.down = { s, m0: [...xfDrag.m], c: cc, how: e.shiftKey ? 'turn' : (e.ctrlKey || e.metaKey || e.altKey) ? 'scale' : 'move', z: g.z };
  controls.enabled = false; try { canvas.setPointerCapture(e.pointerId); } catch { /* */ }
}, true);
canvas.addEventListener('pointermove', (e) => {
  const d = xfDrag?.down; if (!d) return;
  e.stopImmediatePropagation();
  const g = groundPointAt(e.clientX, e.clientY, d.z); if (!g) return;
  const p = toAbs(g);
  let op;
  if (d.how === 'move') op = [1, 0, 0, 1, p[0] - d.s[0], p[1] - d.s[1]];
  else if (d.how === 'turn') op = manualAffine({ rot: (Math.atan2(p[1] - d.c[1], p[0] - d.c[0]) - Math.atan2(d.s[1] - d.c[1], d.s[0] - d.c[0])) * 180 / Math.PI, about: d.c });
  else { const r0 = Math.hypot(d.s[0] - d.c[0], d.s[1] - d.c[1]), r1 = Math.hypot(p[0] - d.c[0], p[1] - d.c[1]); if (r0 < 1e-9 || r1 < 1e-9) return; op = manualAffine({ scale: r1 / r0, about: d.c }); }
  xfDrag.m = composeAffine(op, d.m0); xfDragPreview(); xfDragShow();
}, true);
canvas.addEventListener('pointerup', (e) => {
  if (!xfDrag?.down) return;
  e.stopImmediatePropagation(); xfDrag.down = null; controls.enabled = true; downAt = null;
  try { canvas.releasePointerCapture(e.pointerId); } catch { /* */ }
}, true);

// -- saving a georeferenced raster for use elsewhere --
const XF_SAVE_MAX = 4096;                                    // cells along the longer side: what the GeoTIFF writer and the raster tools are sized for
function showXfSave() {
  const t = xfTarget(), r = t?.r, d = r && rasterRT.get(r.id)?.data;
  $('xf-save').hidden = !t; $('xf-save-v').hidden = !t?.q; $('xf-save-r').hidden = !r; $('xf-save-size-w').hidden = !r; if (!r) return;
  const keep = $('xf-save-size').value, W = d?.srcWidth || 0, H = d?.srcHeight || 0, k = Math.min(1, XF_SAVE_MAX / Math.max(W, H, 1));
  const full = [Math.round(W * k), Math.round(H * k)];
  $('xf-save-size').innerHTML = d ? `<option value="shown">as shown here (${d.width} × ${d.height} cells)</option>`
    + (!r.derived && Math.max(W, H) > Math.max(d.width, d.height) ? `<option value="full">${k < 1 ? 'largest that can be written' : 'full size of the original'} (${full[0]} × ${full[1]} cells)</option>` : '') : '<option value="shown">(not loaded yet)</option>';
  if ([...$('xf-save-size').options].some(o => o.value === keep)) $('xf-save-size').value = keep; else if ($('xf-save-size').options.length > 1) $('xf-save-size').value = 'full';
}
const xfSaveBase = (r) => (r.name || 'raster').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^\w.-]+/g, '_');
function xfSaveCheck() {
  const t = xfTarget(), say = (m, bad) => { $('xf-save-say').innerHTML = bad ? `<span class="warn">${esc(m)}</span>` : esc(m); return null; };
  if (!t?.r) return say('Choose a raster first.', true);
  const d = rasterRT.get(t.r.id)?.data; if (!d) return say('This raster is not loaded yet.', true);
  if (xfDrag) return say('You are dragging it: press Apply first, so that what is saved is what you see.', true);
  if (t.r.unplaced && !t.r.xform) return say('This raster is not placed yet. Georeference it first: saved now, it would only carry the spot where it happens to be shown.', true);
  return { r: t.r, d, say };
}
async function xfSaveTif() {
  const c = xfSaveCheck(); if (!c) return;
  let d = c.d;
  try {
    if ($('xf-save-size').value === 'full') {
      c.say('Reading the original at full size…');
      const { file, world } = await rasterFiles(c.r, true);
      d = await readRasterInProject(file, world, Math.min(XF_SAVE_MAX, Math.max(c.d.srcWidth, c.d.srcHeight)), c.r.xform, c.r.unplacedAt || null);
    }
    const crs = projCrs(), name = `${xfSaveBase(c.r)}_georeferenced.tif`;
    downloadBytes(name, new Uint8Array(writeGeoTiff(d, crs || null)), 'image/tiff');
    logChange('georeferenced raster saved', `${c.r.name} → ${name}`);
    c.say(`Saved ${name}: ${d.width} × ${d.height} cells, ${((d.bbox[2] - d.bbox[0]) / d.width).toFixed(4)} m each, ${crs ? 'EPSG:' + crs : 'with no coordinate system (the project has none)'}.${d.resampled ? ' The picture was redrawn to lie north-up in the project grid.' : ''}`);
  } catch (e) { c.say(`It could not be saved: ${e.message}`, true); }
}
function xfSaveWorld() {
  const c = xfSaveCheck(); if (!c) return;
  const spec = c.r.xform, d = c.d;
  if (c.r.derived) return c.say('This raster was made here and has no picture file of its own to put a world file beside. Save it as a GeoTIFF.', true);
  if (spec?.kind && spec.kind !== 'affine') return c.say(`A world file can move, turn, scale and shear a picture, but not bend it or change its coordinate system, and this raster is placed by ${spec.kind === 'gcp' ? (georefMethod(spec.method)?.name || 'a bending fit') : 'a change of coordinate system'}. Save it as a GeoTIFF.`, true);
  if (spec?.kind ? d.resampled0 : d.resampled) return c.say('This raster was reprojected when it was read, so its cells are no longer the picture\'s own pixels. Save it as a GeoTIFF.', true);
  const n = worldFileNumbers(spec?.kind ? d.bbox0 : d.bbox, d.srcWidth || d.width, d.srcHeight || d.height, spec?.kind ? spec.m : null);
  const ext = worldFileExt(c.r.name), name = `${(c.r.name || 'raster').replace(/\.[a-z0-9]{2,5}$/i, '')}.${ext}`, crs = projCrs();
  downloadBytes(name, new TextEncoder().encode(worldFileText(n)), 'text/plain');
  logChange('world file saved', `${c.r.name} → ${name}`);
  c.say(`Saved ${name}. Put it in the same folder as ${c.r.name}, with the same name: the picture then opens in its place in QGIS or ArcGIS, unchanged. A world file does not say which coordinate system it is in: tell the other program it is ${crs ? 'EPSG:' + crs : 'your site grid'}.`);
}

async function applyXform() {
  const t = xfTarget(), msg = (m, bad) => { $('xf-msg').innerHTML = bad ? `<span class="warn">${esc(m)}</span>` : esc(m); };
  if (!t) return msg('Choose a layer first.', true);
  const mode = xfMode(), dz = xfDz();
  let spec = null;
  if (mode === 'crs') {
    if ($('xf-crs-how').value === 'epsg') { const e = +$('xf-epsg').value; if (!e) return msg('Type the EPSG code of the layer\'s coordinates.', true); spec = { kind: 'crs', epsg: e, name: `EPSG:${e}` }; }
    else { const f = $('xf-prj').files?.[0]; if (!f) return msg('Choose the .prj file.', true); spec = { kind: 'crs', prjText: await f.text(), name: f.name }; }
  } else if (mode === 'move' && xfDrag && xfDrag.id === t.id) {
    // dragged in the view: the drag comes after whatever straight placing the layer already had
    const had = (t.q || t.r).xform, m = composeAffine(xfDrag.m, had?.kind === 'affine' ? had.m : [1, 0, 0, 1, 0, 0]);
    const c0 = (t.q ? queryRuntime.get(t.q.id)?.centre0 : null) || rasterCentre(t.r || {}) || xfDrag.centre, p = affineParts(m, c0);
    spec = { kind: 'affine', m, how: `placed by hand: moved ${p.dE.toFixed(3)} E, ${p.dN.toFixed(3)} N, turned ${p.rot.toFixed(2)}°, scale ${p.scale.toFixed(4)}` };
    if (had?.dz && !dz) spec.dz = had.dz;
    xfDragEnd();
  } else if (mode === 'move') {
    const ex = (t.q ? queryRuntime.get(t.q.id)?.centre0 : null) || (t.r ? rasterCentre(t.r) : null) || [0, 0];
    const m = manualAffine({ dE: +$('xf-dE').value || 0, dN: +$('xf-dN').value || 0, rot: +$('xf-rot').value || 0, scale: +$('xf-scale').value || 1, about: ex });
    spec = { kind: 'affine', m, how: `moved ${(+$('xf-dE').value || 0)} E, ${(+$('xf-dN').value || 0)} N, turned ${+$('xf-rot').value || 0}°, scale ${+$('xf-scale').value || 1}` };
  } else if (mode === 'warp') {
    const r = showWarpFit(); if (!r) return msg('Fix the control points first (see the table).', true);
    const how = `georeferenced with ${r.n} control point${r.n > 1 ? 's' : ''} (${r.name}, RMSE ${r.rmse.toFixed(3)} m)`;
    // a straight-line method is kept as its six numbers (a raster is then only moved, not redrawn); a bending one keeps the
    // points and is fitted again when the layer is drawn. Both keep the points and the method, so the pane can show them again.
    spec = r.m ? { kind: 'affine', m: r.m, how, rmse: r.rmse, method: r.method, pairs: r.pairs } : { kind: 'gcp', method: r.method, pairs: r.pairs, how, rmse: r.rmse };
    xfPickEnd();
  } else {
    if (!dz) return msg('Choose how the heights differ (and type N or the offset).', true);
    spec = { dz };
  }
  if (dz) spec.dz = dz;
  if (spec.kind === 'crs') await crsBook();                 // the layer may be in any grid of the register
  try { makeXform(spec, projCrs()); } catch (e) { return msg(e.message, true); }
  if (t.q) {
    t.q.xform = spec; markDirty(); logChange('layer georeferenced', `${t.q.name}: ${describeXform(spec)}`);
    await runQuery(t.q); renderQueries();
    const rt = queryRuntime.get(t.q.id);
    if (rt?.error) return msg(`error: ${rt.error}`, true);
    if (rt?.mesh || rt?.lines || rt?.fill) { const bx = runtimeFocusBox(rt); if (!bx.isEmpty()) zoomToBox(bx); }
    const far = layerFarFromModels(rt.features);
    msg(`Applied: ${describeXform(spec)}.${far ? ` ⚠ It still lies about ${far >= 1000 ? (far / 1000).toFixed(1) + ' km' : Math.round(far) + ' m'} from your models.` : ''}`, !!far);
  } else {
    t.r.xform = spec; markDirty(); logChange('raster georeferenced', `${t.r.name}: ${describeXform(spec)}`);
    await loadRaster(t.r, false);
    msg(rasterRT.get(t.r.id)?.error ? `error: ${rasterRT.get(t.r.id).error}` : `Applied: ${describeXform(spec)}.`, !!rasterRT.get(t.r.id)?.error);
  }
  showXfState(); if (mode === 'warp') xfMarksDraw(spec.pairs || []); showXfSave();
}
const rasterCentre = (r) => { const b = rasterRT.get(r.id)?.data?.bbox0 || rasterRT.get(r.id)?.data?.bbox; return b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : null; };
async function resetXform() {
  const t = xfTarget(); if (!t) return;
  const o = t.q || t.r; if (!o.xform) { $('xf-msg').textContent = 'This layer has no transform.'; return; }
  xfDragEnd();
  delete o.xform; markDirty(); logChange('layer transform removed', t.name);
  if (t.q) { await runQuery(t.q); renderQueries(); } else await loadRaster(t.r, false);
  $('xf-msg').textContent = 'Removed: the layer is drawn with its original numbers again.'; showXfState(); showXfSave(); if (xfMode() === 'warp') showWarpFit();
}
$('btn-xform').onclick = () => openPane('xform');
$('xf-layer').onchange = () => { xfStopInteractive(); xfFillFromSpec(); showXfState(); $('xf-msg').textContent = ''; $('xf-save-say').textContent = ''; showXfSave(); if (xfMode() === 'warp') showWarpFit(); };
document.querySelectorAll('input[name="xf-mode"]').forEach(r => r.onchange = showXfMode);
for (const id of ['xf-crs-how', 'xf-vmode']) $(id).onchange = showXfMode;
$('xf-pairs').oninput = showWarpFit; $('xf-method').onchange = showWarpFit;
$('xf-add').onclick = () => {
  if (!project) { $('xf-msg').innerHTML = '<span class="warn">Open or make a project first.</span>'; return; }
  pickRasterFiles((added) => {
    if (!added.length) { $('xf-msg').innerHTML = '<span class="warn">No picture was added. ' + esc($('rs-msg').textContent || '') + '</span>'; return; }
    const r = added.find(x => x.unplaced) || added[0];
    georeferenceRaster(r);                                      // the pane on it, on Control points
    $('xf-msg').textContent = r.unplaced ? `${r.name} is added and shown where you were looking. Give it control points, or drag it into place (By hand).`
      : `${r.name} is added. It came with a position of its own; georeference it only if that is wrong.`;
  });
};
$('xf-pick').onclick = xfPickStart; $('xf-pick-last').onclick = xfPickRemoveLast;
$('xf-drag').onclick = xfDragStart; $('xf-drag-undo').onclick = xfDragReset;
$('xf-apply').onclick = applyXform; $('xf-reset').onclick = resetXform;
$('xf-save-tif').onclick = xfSaveTif; $('xf-save-world').onclick = xfSaveWorld;
$('xf-save-vec').onclick = () => { const q = xfTarget()?.q; if (!q) return; if (!geoFeatures(q).length) { $('xf-save-say').innerHTML = '<span class="warn">This layer has nothing loaded to export. Show it first.</span>'; return; } openPane('export'); const s = $('ex-layer'); s.value = q.id; s.dispatchEvent(new Event('change')); };

// ---- Contours from a DEM ------------------------------------------------------------------------
// The result is an ordinary shapes layer (lines with Z = the level), so it can be styled, labelled, hidden,
// kept on in every tab (it lives in the shared scene) and is saved with the project.
const demRasters = () => rasterList().filter(r => rasterRT.get(r.id)?.data?.kind === 'dem');
function renderContoursPane() {
  const keep = $('ct-dem').value, ds = demRasters();
  $('ct-dem').innerHTML = ds.length ? ds.map(r => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('') : '<option value="">(no DEM loaded: add one in Rasters)</option>';
  if (ds.some(r => r.id === keep)) $('ct-dem').value = keep;
  showContourInfo();
}
function showContourInfo() {
  const r = rasterList().find(x => x.id === $('ct-dem').value), d = r && rasterRT.get(r.id)?.data;
  if (!d) { $('ct-info').textContent = ''; return; }
  let lo = Infinity, hi = -Infinity; for (const z of d.values) if (Number.isFinite(z)) { if (z < lo) lo = z; if (z > hi) hi = z; }
  const iv = +$('ct-interval').value || 1, cell = (d.bbox[2] - d.bbox[0]) / d.width;
  $('ct-info').textContent = `${d.width} × ${d.height} cells of about ${cell < 1 ? cell.toFixed(2) : cell.toFixed(1)} m · heights ${lo.toFixed(1)} to ${hi.toFixed(1)} m · ${Math.max(0, Math.floor((hi - (+$('ct-base').value || 0)) / iv) - Math.ceil((lo - (+$('ct-base').value || 0)) / iv) + 1)} levels at ${iv} m`;
  if (!$('ct-name').dataset.touched) $('ct-name').value = `Contours ${iv} m: ${r.name}`;
}
async function makeContours() {
  const msg = (m, bad) => { $('ct-msg').innerHTML = bad ? `<span class="warn">${esc(m)}</span>` : esc(m); };
  const r = rasterList().find(x => x.id === $('ct-dem').value), d = r && rasterRT.get(r.id)?.data;
  if (!d) return msg('Choose a loaded DEM first.', true);
  const opts = { interval: +$('ct-interval').value, base: +$('ct-base').value || 0, indexEvery: +$('ct-index').value || 5, smooth: +$('ct-smooth').value, minLength: +$('ct-minlen').value || 0 };
  if (!(opts.interval > 0)) return msg('The interval must be more than 0.', true);
  msg('Working…');
  try {
    const res = await tasks.run(`Contours every ${opts.interval} m`, (T) => calc(T, './contours.js', 'contoursFromDem', [d, opts]), { cancel: true });
    if (!res.features.length) return msg('No contour lines at this interval: the DEM may be flat or the lines all shorter than the minimum.', true);
    const name = $('ct-name').value.trim() || `Contours ${opts.interval} m`;
    const note = await addShapeLayer(name, { features: res.features, fields: ['elev', 'index'], hasZ: true, geomType: 'line',
      notes: [`From ${r.name}: every ${opts.interval} m (${res.levels.length} levels, ${res.stats.min.toFixed(1)}–${res.stats.max.toFixed(1)} m), smoothing ${opts.smooth}.`] }, `contours of ${r.name}`);
    // bold index lines, thin the rest
    const q = project.queries[project.queries.length - 1];
    q.style = { ...q.style, mode: 'categories', field: 'index', rules: { true: '#6b3e12', false: '#b98a52' } };
    classify(q.style, queryRuntime.get(q.id)?.features.map(f => f.properties) || []);
    restyle(q); renderQueries(); markDirty();
    msg(`${res.features.length} lines made: ${note.split('\n')[0]}. Bold line every ${opts.indexEvery}th; label them with Symbology → Label field = elev.`);
  } catch (e) { msg(e.message, true); }
}
$('btn-contours').onclick = () => openPane('contours');
$('ct-dem').onchange = showContourInfo;
for (const id of ['ct-interval', 'ct-base']) $(id).oninput = showContourInfo;
$('ct-name').oninput = () => { $('ct-name').dataset.touched = '1'; };
$('ct-go').onclick = makeContours;

// ---- Vector and raster tools (geotools.js) --------------------------------------------------------
// Results are ordinary layers (vector) or rasters kept as a recipe (hillshade, slope, aspect, clip, difference), so
// they are worked out again when the project is opened and follow their source.
// The features of a layer for the tools and for export. A layer of the project's own (a shapefile that was added, a result of a
// tool) keeps its ORIGINAL numbers; when it has been placed with Georeference, the tools and an export must see it where it is
// drawn, so the placing is applied here (once for each placing: bending a large layer through a spline takes a moment).
const geoPlaced = new WeakMap();
const geoFeatures = (q) => {
  const own = project.localLayers?.[q.id]?.features;
  if (!own) return queryRuntime.get(q.id)?.features || [];        // a database layer: already placed when it was read
  if (!q.xform) return own;
  const had = geoPlaced.get(q); if (had && had.spec === q.xform && had.own === own) return had.out;
  let out = own; try { out = applyToFeatures(own, makeXform(q.xform, projCrs())); } catch { /* a placing that cannot be made: as they are */ }
  geoPlaced.set(q, { spec: q.xform, own, out }); return out;
};
const toolLayers = () => project.queries.filter(q => geoFeatures(q).length);
const GT = {
  buffer:    { a: 'Layer to buffer', vec: true, show: ['dist', 'dissolve'], help: 'A zone of the distance round each feature (polygons also shrink with a negative distance). Result: polygons.' },
  clip:      { a: 'Layer to clip', b: 'Clip with polygons', vec: true, show: [], help: 'Keeps the part of points, lines or polygons inside the clip polygons.' },
  dissolve:  { a: 'Polygon layer', vec: true, show: ['field'], help: 'Merges touching or overlapping polygons, all together or by a column (e.g. one shape per phase).' },
  centroids: { a: 'Layer', vec: true, show: ['inside'], help: 'One point per feature at its centre (polygons to points). Tick "always inside" for odd shapes whose centre falls outside.' },
  count:     { a: 'Polygons', b: 'Points to count', vec: true, show: ['sum'], help: 'Adds n_points (and a total of a number column) to each polygon.' },
  drapez:    { a: 'Layer to give heights', vec: true, show: ['filt', 'dens', 'onlymiss', 'replace'], help: 'Takes a height from the 3D models showing under each vertex (the highest surface) and makes a copy of the layer with Z. For flat outlines such as stone-by-stone drawings. Tick on only the models they lie on. Add vertices along long edges so a line follows the ground.' },
  ctxz:      { a: 'Layer of points to give heights', vec: true, show: ['zsrc', 'plyr', 'filt', 'ctxf', 'ctxt', 'replace'], get help() { return `For points such as soil samples (any height they already have is replaced, so you can run it again to correct them): each point takes its height from the polygon of ITS OWN ${T.context} (the Z of the polygon's vertices; a tilted polygon gives a tilted height), or from the opening surface of the 3D model of that ${T.context}. The link is the ${T.context} UUID when the layer has a column of them (safest: nothing can be mistyped); otherwise the ${T.Context} column plus the trench. The result is a NEW layer in the Shapes list, with the columns context_key and z_source. The models of those ${T.contexts} must be switched on. A point whose ${T.context} has no model shown falls back to all shown models. Leave the boxes on automatic unless the columns are named in an unusual way.`; } },
  geomcols:  { a: 'Layer', vec: true, show: [], help: 'Adds area_m2 and perimeter_m to polygons, length_m and length3d_m to lines.' },
  merge:     { a: 'First layer', b: 'Second layer', bAny: true, vec: true, show: [], help: 'Puts the shapes of two layers of the same kind (points with points, lines with lines, polygons with polygons) into one new layer. All columns of both are kept; a column "layer" says which layer each shape came from. Run it again to add a third.' },
  sjoin:     { a: 'Layer to give columns', b: 'Polygons to take them from', vec: true, show: [], help: 'Spatial join: each shape gets the columns of the polygon it lies in (a point itself, a line by its centre, a polygon by a point inside it). Where polygons overlap the smallest is taken and n_polygons says how many held the place. Shapes in no polygon are kept, with the new columns empty.' },
  hillshade: { a: 'DEM', dem: true, show: ['az', 'alt', 'z'], help: 'Shaded relief as a picture laid on the DEM. Light from 315° (north-west) at 45° is the usual choice.' },
  slope:     { a: 'DEM', dem: true, show: ['z'], help: 'Steepness in degrees as a colour picture on the DEM (pale flat, dark red steep).' },
  aspect:    { a: 'DEM', dem: true, show: ['z'], help: 'The direction each cell faces, as a colour wheel on the DEM.' },
  mosaic:    { a: 'Rasters', multi: true, ras: true, show: ['cell'], help: 'Merges DEMs (or pictures) side by side onto one grid. Where two overlap, the one higher in the list wins; its gaps are filled from the next. Cell size blank = the finest of them.' },
  resample:  { a: 'Raster', ras: true, show: ['cell', 'method'], help: 'The same raster on a grid of another cell size (metres). Average is right for making it coarser, smooth for making it finer, nearest keeps the original values.' },
  cropdraw:  { a: 'Raster to crop (DEM or picture)', ras: true, show: [], help: 'Choose the raster, press Run, then click round the part you want to keep on the map and double-click to finish. A DEM keeps the cells inside your outline; a picture (orthophoto) is cut to it and made see-through outside. The original is switched off, not changed.' },
  cliprast:  { a: 'Raster (DEM or picture)', b: 'Clip with polygons', ras: true, show: [], help: 'Keeps only what lies inside the polygons: a DEM keeps those cells, a picture (orthophoto) is cut to their extent and made transparent outside them.' },
  clipdem:   { a: 'DEM', b: 'Clip with polygons', dem: true, show: [], help: 'A new DEM that keeps only the cells inside the polygons.' },
  zonal:     { a: 'DEM', b: 'Polygons', dem: true, show: [], help: 'Adds the DEM\'s count, min, max, mean, median and standard deviation of height to each polygon.' },
  polygonize: { a: 'DEM', dem: true, show: ['brk', 'minc'], help: 'Cuts the DEM into height classes and makes one polygon for every connected patch of a class (with holes). For example "areas above the floor level", or terraces. Each polygon gets its class, height range, cells, area and mean height.' },
  fcalc:     { a: 'Layer', vec: true, show: ['fcn', 'fce', 'replace'], help: 'Makes a new column (or changes one) from a formula over the other columns and the shape, e.g. weight per piece, area in hectares, a text built from two columns. Check the formula on the first features before running it.' },
  mhill:     { a: 'DEM', dem: true, show: ['dirs', 'alt', 'z'], cite: 'mhill', help: 'Shaded relief lit from many directions at once, so no feature is hidden by the direction of the light. Result: a grey picture laid on the DEM.' },
  svf:       { a: 'DEM', dem: true, show: ['rad', 'dirs'], cite: 'svf', help: 'How much sky each cell sees. Ditches, pits and hollows are dark, flat ground and summits are light. Good for finding small cuts and banks. Use a radius about the size of what you look for.' },
  openpos:   { a: 'DEM', dem: true, show: ['rad', 'dirs'], cite: 'open', help: 'Positive openness: how open each cell is to the sky. Ditches and pits are dark.' },
  openneg:   { a: 'DEM', dem: true, show: ['rad', 'dirs'], cite: 'open', help: 'Negative openness: the same seen from below. Ridges, banks and walls are dark.' },
  vat:       { a: 'DEM', dem: true, show: ['dirs'], cite: 'vat', help: 'Visualization for Archaeological Topography: hillshade, slope, positive openness and sky-view factor blended into one picture (RVT recipe, settings for general terrain: 5 m radius). Shows features of every size on steep and gentle ground alike. Use it as the first look at a DEM.' },
  vatsteep:  { a: 'DEM', dem: true, show: ['dirs'], cite: 'vat', help: 'VAT for steep or rugged ground (cliffs, terraces, deep trenches): slope stretched to 60° instead of 50° and a higher sun (45°), so steep faces keep their detail instead of saturating. Not a preset of RVT itself: built from its published advice for steep terrain.' },
  vatflat:   { a: 'DEM', dem: true, show: ['dirs'], cite: 'vat', help: 'The same VAT with the settings for flat terrain (10 m radius, nearest 4 m ignored, low sun, tighter stretches). Makes broad, low features on flat ground stand out, but can saturate on steep slopes.' },
  cvat:      { a: 'DEM', dem: true, show: ['dirs', 'wflat'], cite: 'vat', help: 'Combined VAT: the general-terrain VAT and the flat-terrain VAT blended. Good on terrain that is partly steep and partly flat (a trench with baulks and a floor). Slower: it computes both. The weight sets how much of the flat result is mixed in.' },
  lrm:       { a: 'DEM', dem: true, show: ['rad'], cite: 'lrm', help: 'Takes the broad shape of the ground away and keeps only the small relief: mounds light, ditches dark, flat grey. The radius is the size of the broad shape to remove (larger than the features).' },
  diff:      { a: 'Surface A', b: 'Surface B (subtracted)', dem: true, demB: true, show: [], help: 'A − B on A\'s grid: a picture (blue lower, red higher) and the volume gained and lost.' },
};
const GT_CTRL = ['brk', 'minc', 'fcn', 'fce', 'rad', 'dirs', 'cell', 'method', 'zsrc', 'plyr', 'filt', 'ctxf', 'ctxt', 'dens', 'onlymiss', 'replace', 'dist', 'dissolve', 'field', 'inside', 'sum', 'az', 'alt', 'z', 'wflat'];
/** Copy of the features with Z from the shown models' top surface; edges longer than `dens` get extra vertices.
 *  onlyMissing: a vertex that already has a real Z (not empty, not 0) keeps it, and a shape whose vertices all
 *  have one is copied unchanged. `changed[i]` says whether shape i got new heights. */
function drapeLayerOnModels(fa, dens, onlyMissing = false) {
  const [ox, oy, oz] = manager.origin;
  const meshes = []; for (const r of manager.models.values()) if (r.object3d?.visible) meshes.push(...r.object3d.children);
  if (!meshes.length) throw new Error('No 3D model is switched on under the shapes: switch on the models they lie on.');
  let added = 0;
  const dense = (pts, ring) => {
    if (!(dens > 0)) return pts;
    const out = [];
    pts.forEach((p, i) => {
      out.push(p); const q = pts[i + 1]; if (!q) return;
      const n = Math.min(500, Math.floor(Math.hypot(q[0] - p[0], q[1] - p[1]) / dens));
      for (let k = 1; k <= n; k++) { const t = k / (n + 1); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); added++; }
    });
    return out;
  };
  const mapG = (g, fn) => {
    const c = g.coordinates;
    if (g.type === 'Point') return { type: g.type, coordinates: fn([c])[0] };
    if (g.type === 'MultiPoint') return { type: g.type, coordinates: fn(c) };
    if (g.type === 'LineString') return { type: g.type, coordinates: fn(dense(c)) };
    if (g.type === 'MultiLineString') return { type: g.type, coordinates: c.map(l => fn(dense(l))) };
    if (g.type === 'Polygon') return { type: g.type, coordinates: c.map(r => fn(dense(r, true))) };
    return { type: g.type, coordinates: c.map(poly => poly.map(r => fn(dense(r, true)))) };
  };
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const eachPt = (g, f) => { const t = (c) => { if (typeof c[0] === 'number') f(c); else c.forEach(t); }; t(g.coordinates); };
  for (const f of fa) eachPt(f.geometry, p => { b.minX = Math.min(b.minX, p[0] - ox - 0.1); b.maxX = Math.max(b.maxX, p[0] - ox + 0.1); b.minY = Math.min(b.minY, p[1] - oy - 0.1); b.maxY = Math.max(b.maxY, p[1] - oy + 0.1); });
  const smp = heightSampler(renderer, scene, meshes, b);
  if (!smp) throw new Error('The shown models do not cover these shapes (no surface under any vertex).');
  let hit = 0, miss = 0, kept = 0; const changed = [];
  const has = (p) => Number.isFinite(p[2]) && p[2] !== 0;
  const needs = (g) => { let n = false; eachPt(g, p => { if (!has(p)) n = true; }); return n; };
  const out = fa.map((f, i) => {
    const props = { ...(f.properties || {}) };
    if (onlyMissing && !needs(f.geometry)) { changed.push(false); eachPt(f.geometry, () => { kept++; }); return { id: f.id, properties: props, geometry: JSON.parse(JSON.stringify(f.geometry)) }; }
    changed.push(true);
    return { id: f.id, properties: props, geometry: mapG(f.geometry, (pts) => pts.map(p => {
      if (onlyMissing && has(p)) { kept++; return [p[0], p[1], p[2]]; }
      const z = smp.sample(p[0] - ox, p[1] - oy); if (z === null) { miss++; return [p[0], p[1], smp.median + oz]; } hit++; return [p[0], p[1], z + oz]; })) };
  });
  return { out, hit, miss, added, kept, changed };
}
function renderExportLayers(...a) { if (tickDefer('renderExportLayers', renderExportLayersNow, a)) return; return renderExportLayersNow(...a); }
function renderExportLayersNow() {
  const sel = $('ex-layer'); if (!sel) return;
  const keep = sel.value, lay = toolLayers();
  sel.innerHTML = lay.length ? lay.map(q => `<option value="${esc(q.id)}">${esc(q.name)} (${fmtNum(geoFeatures(q).length)})</option>`).join('') : '<option value="">(no layer with shapes)</option>';
  if (keep && lay.some(q => q.id === keep)) sel.value = keep;
  renderExportExtra();
}
/** More layers for one GeoPackage: ids of the extra layers (the first one is the "Layer" box above). */
var exExtra = [];
function renderExportExtra() {
  const gp = $('ex-gp'); if (!gp) return;
  gp.hidden = $('ex-fmt').value !== 'gpkg';
  const lay = toolLayers(), opts = lay.map(q => `<option value="${esc(q.id)}">${esc(q.name)} (${fmtNum(geoFeatures(q).length)})</option>`).join('');
  exExtra = exExtra.filter(id => lay.some(q => q.id === id));
  $('ex-extra').innerHTML = exExtra.map((id, i) => `<div class="row"><select data-i="${i}" class="ex-x" style="flex:1">${opts}</select><button type="button" class="small-btn ex-del" data-i="${i}" title="Leave this layer out">×</button></div>`).join('');
  $('ex-extra').querySelectorAll('.ex-x').forEach((s, i) => { s.value = exExtra[i]; s.onchange = () => { exExtra[i] = s.value; }; });
  $('ex-extra').querySelectorAll('.ex-del').forEach(b => { b.onclick = () => { exExtra.splice(+b.dataset.i, 1); renderExportExtra(); }; });
  $('ex-gpname-w').hidden = !exExtra.length;
  $('ex-add').disabled = !lay.length || exExtra.length + 1 >= lay.length;
}
$('ex-fmt').onchange = renderExportExtra;
$('ex-add').onclick = () => {
  const lay = toolLayers(), taken = new Set([$('ex-layer').value, ...exExtra]);
  const next = lay.find(q => !taken.has(q.id)); if (!next) return;
  exExtra.push(next.id); renderExportExtra();
};
function downloadBytes(name, bytes, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`Downloaded ${name}`);
}
async function exportLayer() {
  const q = project?.queries.find(x => x.id === $('ex-layer').value), n = q ? geoFeatures(q).length : 0;
  await tasks.run(`Exporting ${q?.name || 'layer'}${n ? ` (${fmtNum(n)} shapes)` : ''}`, async (T) => { T.set(null, `Writing ${$('ex-fmt').value}`); await T.tick(true); return exportLayerBody(); }).catch(() => {});
}
async function exportLayerBody() {
  const msg = (m, bad) => { $('ex-msg').innerHTML = bad ? `<span class="warn">${esc(m)}</span>` : esc(m); };
  const q = project.queries.find(x => x.id === $('ex-layer').value);
  if (!q) return msg('Choose a layer with shapes.', true);
  const feats = geoFeatures(q).filter(f => f.geometry), base = (q.name || 'layer').replace(/[^\w-]+/g, '_'), fmt = $('ex-fmt').value;
  if (!feats.length) return msg('That layer has no shapes.', true);
  if (fmt === 'geojson') downloadBytes(`${base}.geojson`, VX.toGeoJSON(feats, { epsg: project.crs }), 'application/geo+json');
  else if (fmt === 'csv') downloadBytes(`${base}.csv`, '\ufeff' + VX.toCSV(feats), 'text/csv');
  else if (fmt === 'gpkg') {
    try {
      const extras = [...new Set(exExtra)].filter(id => id !== q.id).map(id => project.queries.find(x => x.id === id)).filter(Boolean);
      if (extras.length) {                                   // several layers in one file
        const all = [q, ...extras].map(x => ({ name: x.name || 'layer', features: geoFeatures(x).filter(f => f.geometry) })).filter(L => L.features.length);
        const fileBase = ($('ex-gpname').value.trim() || 'layers').replace(/[^\w-]+/g, '_');
        const r = await toGeoPackage(all, fileBase, { epsg: project.crs });
        downloadBytes(`${fileBase}.gpkg`, r.bytes, 'application/geopackage+sqlite3');
        logChange('layers exported', `${all.map(L => `${L.name} (${fmtNum(L.features.length)})`).join(', ')} as one gpkg`);
        return msg(`${fmtNum(r.tables.length)} table${r.tables.length === 1 ? '' : 's'} in ${fileBase}.gpkg: ${r.tables.map(t => `${t.table} (${t.count})`).join(', ')}${r.notes.length ? ' · ' + r.notes.join(' ') : ''}`);
      }
      const r = await toGeoPackage(feats, base, { epsg: project.crs });
      downloadBytes(`${base}.gpkg`, r.bytes, 'application/geopackage+sqlite3');
      if (r.tables.length > 1 || r.notes.length) { logChange('layer exported', `${q.name} as gpkg: ${fmtNum(feats.length)} shapes`); return msg(`${r.tables.map(t => `${t.table} (${t.count})`).join(', ')}${r.notes.length ? ' · ' + r.notes.join(' ') : ''}`); }
    } catch (e) { return msg(`GeoPackage not written: ${e.message}`, true); }
  }
  else { const s = VX.toShapefiles(feats, base, { epsg: project.crs }); downloadBytes(`${base}_shapefile.zip`, VX.zipStore(s.files), 'application/zip'); if (s.notes.length) return msg(s.notes.join(' ')); }
  logChange('layer exported', `${q.name} as ${fmt}: ${fmtNum(feats.length)} shapes`);
  msg(`${fmtNum(feats.length)} shapes saved.`);
}
