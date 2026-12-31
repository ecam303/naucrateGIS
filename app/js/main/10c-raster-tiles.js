// ---------------------------------------------------------------------------
// Rasters from IKAROS as tiles that sharpen as the camera comes closer (hosted copy, NaucrateGIS#16).
// A raster added From IKAROS is still read once at its Detail (rasterRT data: the tools, the Rasters pane and picking use
// that). On top of it, its map tiles are drawn: for a DEM, Terrarium height tiles (65 x 65 samples) as coloured, shaded
// meshes; for an orthophoto, 512-pixel pictures, laid on the DEM it is draped on, else flat at its height. Each tile is a
// square of the Web Mercator grid; its vertices are turned into longitude / latitude and then into the project grid, so
// nothing is resampled and the picture of a tile fits its mesh exactly. Once the coarsest tiles have arrived they cover the
// whole raster and the Detail mesh is hidden; it comes back if the tiles are switched off or cannot be had.
// The tile sums (which tiles, which to draw while others arrive, the request queue) are pure: js/ikaros/tiles.js.
// ---------------------------------------------------------------------------
// tileGroup and tileStates are declared in 01 (the first frame is drawn before this part runs).
const TILE_MESH_GRID = 17;             // vertices per side of a flat picture tile (its projection is still followed)
const TILES_KEPT = { dem: 400, image: 96 };       // tiles kept per raster (an image tile is 1 MB of texture memory)
const SPLIT_PX = { dem: 6, image: 1.25 };         // a tile is split when one of its samples / pixels covers more screen pixels
let tileTimer = null;

/** Is this raster drawn from tiles? Only rasters from IKAROS in the hosted copy, read, not re-placed, not switched off. */
function tiledRaster(r) {
  return !!(api.rasterTile && r.ikaros && !r.xform && !r.derived && r.tiles !== false && rasterRT.get(r.id)?.data);
}
function scheduleRasterTiles(delay = 150) {
  clearTimeout(tileTimer);
  tileTimer = setTimeout(updateRasterTiles, delay);
}
controls.addEventListener('change', () => scheduleRasterTiles());

/** The per-raster state: what IKAROS says about its tiles, the extent in degrees, the tiles held and their meshes. */
function tileState(r) {
  let st = tileStates.get(r.id);
  if (st) return st;
  const kind = rasterRT.get(r.id).data.kind === 'dem' ? 'dem' : 'image';
  st = { r, kind, uuid: r.ikaros.uuid, meta: null, failed: false, wanted: [], drawn: new Set(), roots: [],
         tiles: new LruCache(TILES_KEPT[kind], (t) => disposeTile(t)), version: 0 };
  tileStates.set(r.id, st);
  api.rasterMeta(st.uuid).then((m) => {
    if (tileStates.get(r.id) !== st) return;
    if (!m) { st.failed = true; return; }
    st.meta = m;
    scheduleRasterTiles(0);
  }).catch(() => { st.failed = true; });
  return st;
}
function disposeTile(t) {
  if (t.mesh) { tileGroup.remove(t.mesh); t.mesh.geometry.dispose(); t.mesh.material.map?.dispose(); t.mesh.material.dispose(); t.mesh = null; }
  t.bitmap?.close?.();
}
function dropTileState(id) {
  const st = tileStates.get(id);
  if (!st) return;
  for (const t of st.wanted) api.cancelRasterTile?.(st.uuid, st.kind, t);
  st.tiles.clear();
  tileStates.delete(id);
}
/** A raster's settings changed (palette, shift, height, the DEM it lies on): its tile meshes are made again from the
 *  tiles held; nothing is fetched again. Called from buildRaster. */
function rasterTilesChanged(r) {
  const st = tileStates.get(r.id);
  if (!st) { if (tiledRaster(r)) scheduleRasterTiles(0); return; }      // just read: its tiles start now, not at the next camera move
  st.version++;
  for (const t of st.tiles.map.values()) if (t.mesh) { tileGroup.remove(t.mesh); t.mesh.geometry.dispose(); t.mesh.material.map?.dispose?.(); t.mesh.material.dispose(); t.mesh = null; }
  scheduleRasterTiles(0);
}

/** The raster's extent in degrees, from its Detail read (in the project grid). */
function rasterExtentDeg(r) {
  const d = rasterRT.get(r.id).data, src = crsFromEpsg(projCrs());
  if (!src) return [0, 0, 0, 0];                     // no coordinate system: no place on the globe, so no tiles overlap it
  const b = lonLatBox(d.bbox, (E, N) => toGeographic(src, E, N));
  return [b.w, b.s, b.e, b.n];
}
/** Project-grid position (minus the site origin) of a fractional tile position at zoom z. */
function tilePoint(fx, fy, z, dst) {
  const [E, N] = projectGeographic(dst, tileLon(fx, z), tileLat(fy, z));
  return [E - manager.origin[0], N - manager.origin[1]];
}
/** A tile's box in the scene, for the view tests. */
function tileBox(st, t, dst) {
  const d = rasterRT.get(st.r.id).data, o = manager.origin;
  const pts = [[t.x, t.y], [t.x + 1, t.y], [t.x, t.y + 1], [t.x + 1, t.y + 1], [t.x + 0.5, t.y + 0.5]].map(([fx, fy]) => tilePoint(fx, fy, t.z, dst));
  let z0, z1;
  if (st.kind === 'dem') { z0 = d.min - o[2] + (st.r.offsetZ || 0); z1 = d.max - o[2] + (st.r.offsetZ || 0); }
  else { const dem = st.r.onDem && rasterRT.get(st.r.onDem)?.data; z0 = (dem ? dem.min : (st.r.z ?? 0)) - o[2] - 1; z1 = (dem ? dem.max : (st.r.z ?? 0)) - o[2] + 1; }
  return new THREE.Box3(new THREE.Vector3(Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), z0),
                        new THREE.Vector3(Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1])), z1));
}

/** Choose, fetch and draw the tiles of every tiled raster for the current view. */
function updateRasterTiles() {
  if (!api.rasterTile || !manager.origin) return;
  const ids = new Set(rasterList().map(r => r.id));
  for (const id of [...tileStates.keys()]) if (!ids.has(id)) dropTileState(id);
  const dst = crsFromEpsg(projCrs());
  if (!dst) return;
  camera.updateMatrixWorld();
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const viewHeight = canvas.clientHeight || 800;
  // DEMs first: a picture lying on a tiled DEM takes its heights from the DEM's tiles
  const order = [...rasterList()].sort((a, b) => (rasterRT.get(b.id)?.data?.kind === 'dem') - (rasterRT.get(a.id)?.data?.kind === 'dem'));
  for (const r of order) {
    if (!tiledRaster(r)) { if (tileStates.has(r.id)) dropTileState(r.id); continue; }
    const st = tileState(r);
    if (!st.meta || st.failed) continue;
    st.extent ||= rasterExtentDeg(r);
    const minLevel = shallowestLevel(st.meta.minZoom), maxLevel = deepestLevel(st.meta.maxZoom);
    st.roots = tilesCovering(st.extent, minLevel);
    const boxes = new Map();
    const boxOf = (t) => { const k = tileKey(t); if (!boxes.has(k)) boxes.set(k, tileBox(st, t, dst)); return boxes.get(k); };
    const lat = (st.extent[1] + st.extent[3]) / 2;
    const wanted = r.visible === false ? [] : selectTiles({
      extent: st.extent, minLevel, maxLevel, maxTiles: Math.floor(TILES_KEPT[st.kind] * 0.6),
      visible: (t) => frustum.intersectsBox(boxOf(t)),
      split: (t) => texelPixels({ texelMetres: tileMetres(t.z, lat) / (st.kind === 'dem' ? TERRAIN_SAMPLES - 1 : IMAGE_TILE),
                                  distance: boxOf(t).distanceToPoint(camera.position), viewHeight, fovDeg: camera.fov }) > SPLIT_PX[st.kind],
    });
    // the coarsest tiles are always wanted: once they are here the raster is covered, whatever the view
    const want = new Map([...st.roots, ...wanted].map(t => [tileKey(t), t]));
    for (const t of st.wanted) if (!want.has(tileKey(t))) api.cancelRasterTile(st.uuid, st.kind, t);
    st.wanted = [...want.values()];
    st.wantKeys = new Set(want.keys());
    for (const t of st.wanted) if (!st.tiles.has(tileKey(t))) loadTile(st, t, dst);
    drawTiles(st, wanted, dst);
  }
  requestRender();
}

/** Fetch one tile (and, for a picture on a tiled DEM, the DEM's heights for it), then draw again. */
function loadTile(st, t, dst) {
  const key = tileKey(t);
  if (st.tiles.has(key) || st.loading?.has(key)) return;
  (st.loading ||= new Set()).add(key);
  const done = () => st.loading.delete(key);
  const keepDrawn = (k) => st.drawn.has(k) || !!st.wantKeys?.has(k);
  (async () => {
    const blob = await api.rasterTile(st.uuid, st.kind, t);
    if (tileStates.get(st.r.id) !== st) return;
    if (st.kind === 'dem') {
      const heights = blob ? await terrainHeightsFromBlob(blob) : null;
      st.tiles.set(key, { t, heights }, keepDrawn);
    } else {
      const bitmap = blob ? await createImageBitmap(blob) : null;
      st.tiles.set(key, { t, bitmap }, keepDrawn);
    }
    scheduleRasterTiles(30);
  })().catch((e) => {
    if (e?.cancelled) return;
    st.errors = (st.errors || 0) + 1;                  // a tile that cannot be had is drawn by its ancestor instead
    if (st.roots.some(rt => tileKey(rt) === key)) st.failed = true;   // without the coarsest tiles the Detail mesh stays
  }).finally(done);
}
async function terrainHeightsFromBlob(blob) {
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0); bmp.close?.();
  if (c.width !== TERRAIN_SAMPLES) throw new Error(`unexpected terrain tile size ${c.width}`);
  return decodeTerrarium(g.getImageData(0, 0, c.width, c.height).data, TERRAIN_SAMPLES);
}

/** Show the tiles to draw now (the wanted ones, or their nearest ancestors while they arrive); hide the rest. */
function drawTiles(st, wanted, dst) {
  const r = st.r, rt = rasterRT.get(r.id);
  const ready = (k) => { const e = st.tiles.peek(k); return !!e && (st.kind === 'dem' ? !!e.heights : !!e.bitmap) && demReadyFor(st, e.t); };
  const show = r.visible === false ? [] : drawSet(wanted, ready);
  const keys = new Set(show.map(tileKey));
  for (const [k, e] of st.tiles.map) if (e.mesh) e.mesh.visible = keys.has(k);
  for (const t of show) {
    const e = st.tiles.get(tileKey(t));
    const dh = st.kind === 'dem' ? null : demTileHeights(st, t);
    // the lift of a picture above its DEM depends on whether the DEM is shown (buildTileMesh): made again when that changes
    const mode = st.kind === 'dem' ? 'dem' : (dh ? `tiles ${dh.sig}` : 'detail') + (demShown(r) ? '' : ' dem off');
    if (!e.mesh || e.version !== st.version || e.mode !== mode) { if (e.mesh) { tileGroup.remove(e.mesh); e.mesh.geometry.dispose(); e.mesh.material.map?.dispose(); e.mesh.material.dispose(); e.mesh = null; } e.mesh = buildTileMesh(st, e, dst); e.version = st.version; e.mode = mode; if (e.mesh) tileGroup.add(e.mesh); }
    if (e.mesh) e.mesh.visible = true;
  }
  st.drawn = keys;
  // covered when every coarsest tile that has data is here: then the Detail mesh gives way
  // (a coarsest tile with no data at all, a 404, counts as here: there is nothing to wait for)
  st.covered = !st.failed && st.roots.every(t => { const k = tileKey(t), e = st.tiles.peek(k); return !!e && (ready(k) || (st.kind === 'dem' ? !e.heights : !e.bitmap)); });
  if (rt?.mesh) rt.mesh.visible = r.visible !== false && !st.covered;
}

/** For a picture lying on a DEM that is itself tiled, the DEM's heights for this tile: { n, heights, sig } (sig names the
 *  DEM tiles they came from, so the picture tile is made again when they change). null: not here yet. undefined: the
 *  picture is not on a tiled DEM, or the DEM has no tiles there (the Detail DEM is used).
 *  While the DEM is shown, the heights are those of the DEM tiles drawn there: the one covering this tile, or the finer
 *  ones inside it (the DEM is usually drawn a level deeper than the picture: a DEM tile splits at 6 screen pixels a
 *  sample, 384 a tile, a picture tile at 640). The picture then lies exactly on the DEM's triangles and the DEM cannot
 *  show through it. A DEM that is switched off has no tiles drawn: the picture lies on its tile of the same level. */
const DEM_LEVELS_IN_PICTURE = 2;          // at most 4 x 4 DEM tiles under one picture tile (257 x 257 points)
function demTileHeights(st, t) {
  const dem = st.r.onDem && tileStates.get(st.r.onDem);
  if (!dem || dem.kind !== 'dem' || !dem.meta) return undefined;
  if (dem.drawn.size) {
    // the drawn DEM tile covering t (t itself or an ancestor) ...
    for (let a = t; a; a = a.z > 0 ? parentOf(a) : null) {
      if (!dem.drawn.has(tileKey(a))) continue;
      const e = dem.tiles.peek(tileKey(a));
      return e?.heights ? { ...demHeightsFor(t, [{ t: a, heights: e.heights }], 0), sig: tileKey(a), exact: true } : undefined;
    }
    // ... or the drawn DEM tiles inside it
    const inside = [];
    for (const k of dem.drawn) {
      const e = dem.tiles.peek(k);
      if (!e?.heights || e.t.z <= t.z) continue;
      const d = e.t.z - t.z;
      if (Math.floor(e.t.x / 2 ** d) === t.x && Math.floor(e.t.y / 2 ** d) === t.y) inside.push(e);
    }
    if (inside.length) {
      const k = Math.min(DEM_LEVELS_IN_PICTURE, Math.max(...inside.map((e) => e.t.z - t.z)));
      return { ...demHeightsFor(t, inside, k), sig: inside.map((e) => tileKey(e.t)).sort().join(' '), exact: true };
    }
  }
  const deepest = deepestLevel(dem.meta.maxZoom), dst = crsFromEpsg(projCrs());
  if (!dst) return undefined;                        // no coordinate system: the Detail DEM is used
  const at = t.z <= deepest ? t : { z: deepest, x: t.x >> (t.z - deepest), y: t.y >> (t.z - deepest) };
  dem.extent ||= rasterExtentDeg(dem.r);
  if (at.z < shallowestLevel(dem.meta.minZoom) || !boxesOverlap(tileBounds(at.x, at.y, at.z), dem.extent)) return undefined;   // no DEM tile there: the Detail DEM is used
  const e = dem.tiles.get(tileKey(at));
  if (!e) { loadTile(dem, at, dst); return null; }
  if (!e.heights) return undefined;                                    // no DEM data there: the Detail DEM is used
  return { ...demHeightsFor(t, [{ t: at, heights: e.heights }], 0), sig: tileKey(at) };
}
/** Is the DEM a picture lies on switched on? */
const demShown = (r) => !!r.onDem && rasterList().find(x => x.id === r.onDem)?.visible !== false;
const demReadyFor = (st, t) => st.kind === 'dem' || demTileHeights(st, t) !== null;

/** The mesh of one tile, in the scene's coordinates (project grid minus the site origin). */
function buildTileMesh(st, e, dst) {
  const r = st.r, d = rasterRT.get(r.id).data, o = manager.origin, t = e.t;
  const op = r.opacity ?? 1;
  if (st.kind === 'dem') {
    if (!e.heights) return null;
    const n = TERRAIN_SAMPLES, h = e.heights, pos = new Float32Array(n * n * 3), col = new Float32Array(n * n * 3), idx = [];
    const xy = tileGridXY(t, n, dst);
    for (let k = 0; k < n * n; k++) {
      const z = h[k];
      pos[k * 3] = xy[k * 2]; pos[k * 3 + 1] = xy[k * 2 + 1];
      pos[k * 3 + 2] = (Number.isNaN(z) ? d.min : z) - o[2] + (r.offsetZ || 0);
      const c = demColor(r.palette, (z - d.min) / Math.max(1e-9, d.max - d.min), r.palReverse);
      col[k * 3] = c[0]; col[k * 3 + 1] = c[1]; col[k * 3 + 2] = c[2];
    }
    for (let j = 0; j + 1 < n; j++) for (let i = 0; i + 1 < n; i++) {
      const a = j * n + i, b = a + 1, c = a + n, f = c + 1;
      if (!Number.isNaN(h[a]) && !Number.isNaN(h[c]) && !Number.isNaN(h[b])) idx.push(a, c, b);
      if (!Number.isNaN(h[b]) && !Number.isNaN(h[c]) && !Number.isNaN(h[f])) idx.push(b, c, f);
    }
    if (!idx.length) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geom.setIndex(idx); geom.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    return finishTileMesh(r, geom, mat, op);
  }
  if (!e.bitmap) return null;
  const tiled = demTileHeights(st, t);
  const n = tiled ? tiled.n : TILE_MESH_GRID;
  const dem = r.onDem && rasterRT.get(r.onDem)?.data, demShift = (dem && rasterList().find(x => x.id === r.onDem)?.offsetZ) || 0;
  // Lifted 2 cm above the DEM only where the two surfaces can differ, so the DEM cannot show through: a point taken from
  // the Detail DEM, or from a DEM tile that is not the one drawn, while the DEM is shown. On the DEM tiles drawn the
  // picture lies on the DEM's own triangles and the material's polygonOffset keeps it in front with no lift; with the DEM
  // switched off nothing competes with it. (The Detail picture of 10 keeps its lift: its grid is not the DEM's.)
  const lift = dem && demShown(r) ? 0.02 : 0, exact = !!tiled?.exact;
  const xy = tileGridXY(t, n, dst), pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), idx = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, x = xy[k * 2], y = xy[k * 2 + 1];
    let z = tiled ? tiled.heights[k] : Number.NaN, up = exact ? 0 : lift;
    if (Number.isNaN(z) && dem) { z = demHeightAt(dem, x + o[0], y + o[1]); up = lift; }
    z = Number.isNaN(z) ? (r.z ?? 0) : z + (dem ? up + demShift : 0);
    pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z - o[2];
    uv[k * 2] = i / (n - 1); uv[k * 2 + 1] = j / (n - 1);          // v = 0 at the tile's north edge: the bitmap is not flipped
  }
  for (let j = 0; j + 1 < n; j++) for (let i = 0; i + 1 < n; i++) { const a = j * n + i; idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geom.setIndex(idx);
  const tex = new THREE.Texture(e.bitmap);
  tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.needsUpdate = true;
  const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
  return finishTileMesh(r, geom, mat, op);
}
function finishTileMesh(r, geom, mat, op) {
  mat.transparent = op < 1; mat.opacity = op; mat.depthWrite = op >= 1;
  const mesh = new THREE.Mesh(geom, mat);
  mesh.userData.rasterTile = r.id;
  mesh.raycast = () => {};                       // picking, measuring and the tools use the Detail read, not the tiles
  mesh.renderOrder = rasterRT.get(r.id)?.mesh?.renderOrder ?? -1;
  return mesh;
}
/** Scene x, y of an n x n grid over a tile, row by row from the north: the corners of a 9 x 9 lattice are projected
 *  exactly and the points between them interpolated (within a tile the projection is smooth to far below a millimetre). */
function tileGridXY(t, n, dst) {
  const L = 9, lat = new Float64Array(L * L * 2);
  for (let j = 0; j < L; j++) for (let i = 0; i < L; i++) { const p = tilePoint(t.x + i / (L - 1), t.y + j / (L - 1), t.z, dst); lat[(j * L + i) * 2] = p[0]; lat[(j * L + i) * 2 + 1] = p[1]; }
  const out = new Float64Array(n * n * 2);
  for (let j = 0; j < n; j++) {
    const sy = (j / (n - 1)) * (L - 1), y0 = Math.min(Math.floor(sy), L - 2), fy = sy - y0;
    for (let i = 0; i < n; i++) {
      const sx = (i / (n - 1)) * (L - 1), x0 = Math.min(Math.floor(sx), L - 2), fx = sx - x0;
      for (let c = 0; c < 2; c++) {
        const a = lat[(y0 * L + x0) * 2 + c], b = lat[(y0 * L + x0 + 1) * 2 + c], p = lat[((y0 + 1) * L + x0) * 2 + c], q = lat[((y0 + 1) * L + x0 + 1) * 2 + c];
        out[(j * n + i) * 2 + c] = (a * (1 - fx) + b * fx) * (1 - fy) + (p * (1 - fx) + q * fx) * fy;
      }
    }
  }
  return out;
}

/** Before each frame: the tiles follow their raster's switch and opacity, which the Rasters pane sets on the Detail mesh. */
function syncRasterTiles() {
  for (const st of tileStates.values()) {
    const r = st.r, rt = rasterRT.get(r.id), on = r.visible !== false, op = r.opacity ?? 1;
    if (st.lastOn !== undefined && st.lastOn !== on) scheduleRasterTiles(0);     // switched on again: its tiles for this view
    st.lastOn = on;
    for (const [k, e] of st.tiles.map) {
      if (!e.mesh) continue;
      e.mesh.visible = on && st.drawn.has(k);
      const m = e.mesh.material;
      if (m.opacity !== op) { m.opacity = op; m.transparent = op < 1; m.depthWrite = op >= 1; m.needsUpdate = true; }
    }
    if (rt?.mesh && st.covered) rt.mesh.visible = false;
  }
}
