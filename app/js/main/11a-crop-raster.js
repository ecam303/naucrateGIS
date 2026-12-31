// ---------------------------------------------------------------------------
// Crop a raster by drawing on the map (Analysis → Vector and raster tools → "Crop a raster (draw the outline on the map)").
// Run starts the drawing: click round the part to keep, double-click (or Enter) to finish, Backspace takes the last point
// back, Esc cancels. The outline is then used exactly as "Clip a raster to polygons" uses a polygon layer (the same
// derived-raster recipe, op 'cliprast', with the drawn outline kept in the recipe), so the cropped raster is made again
// when the project is reopened and the original file is never changed.
// ---------------------------------------------------------------------------
const rcSt = { id: null, pts: [], scr: [], line: null };
function rcDraw() {
  if (rcSt.line) { overlay.remove(rcSt.line); rcSt.line.geometry.dispose(); rcSt.line.material.dispose(); rcSt.line = null; }
  if (rcSt.pts.length) {
    const loc = rcSt.pts.map(p => toLocal([p[0], p[1], p[2] + 0.05])), ring = rcSt.pts.length > 2 ? [...loc, loc[0]] : loc;
    rcSt.line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring), new THREE.LineBasicMaterial({ color: 0xe5173f, depthTest: false, transparent: true }));
    rcSt.line.renderOrder = 999; overlay.add(rcSt.line);
  }
  requestRender();
}
const rcMsg = (m, bad) => { $('gt-msg').innerHTML = bad ? `<span class="warn">${esc(m)}</span>` : esc(m); };
const rcHint = () => rcMsg(`Click round the part to keep: ${rcSt.pts.length} point${rcSt.pts.length === 1 ? '' : 's'} so far. Double-click or Enter to finish, Backspace takes the last point back, Esc cancels.`);
function rcStart(rasterId) {
  rcSt.id = rasterId; rcSt.pts = []; rcSt.scr = []; setTool('rcrop'); rcDraw(); rcHint();
}
function rcStop() { rcSt.id = null; rcSt.pts = []; rcSt.scr = []; rcDraw(); }
function rcClick(x, y) {
  const h = pickAt(x, y, { noSlab: true }); let p = h?.kind === 'point' ? h.layer.local[h.index].clone() : h?.point?.clone();
  if (!p) {                                         // nothing under the click: the level plane the view looks at (the outline is only used in plan)
    const r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, 1 - (y - r.top) / r.height * 2), camera);
    const z = rcSt.pts.length ? toLocal(rcSt.pts.at(-1)).z : controls.target.z;
    p = new THREE.Vector3(); if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), p)) return;
  }
  const n = rcSt.scr.length;
  if (n && Math.hypot(rcSt.scr[n - 1][0] - x, rcSt.scr[n - 1][1] - y) < 4) return;       // the second click of a double-click
  rcSt.pts.push(toAbs(p)); rcSt.scr.push([x, y]); rcDraw(); rcHint();
}
async function rcFinish() {
  if (tool !== 'rcrop') return;
  if (rcSt.pts.length < 3) { rcMsg('Click at least 3 points round the part to keep, then double-click.', true); return; }
  const src = rasterList().find(r => r.id === rcSt.id), ring = rcSt.pts.map(p => [p[0], p[1]]); ring.push([ring[0][0], ring[0][1]]);
  rcStop(); setTool('select');
  if (!src || !rasterRT.get(src.id)?.data) return rcMsg('The raster is not loaded any more.', true);
  const b = rasterRT.get(src.id).data.bbox, xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
  if (Math.max(...xs) < b[0] || Math.min(...xs) > b[2] || Math.max(...ys) < b[1] || Math.min(...ys) > b[3]) return rcMsg(`The outline does not touch “${src.name}”: nothing to crop.`, true);
  try {
    const dr = { op: 'cliprast', from: src.id, clip: [{ type: 'Polygon', coordinates: [ring] }] };
    const data = await tasks.run(`Cropping ${src.name}`, (T) => computeDerivedAsync(dr, T), { cancel: true });
    const r = addDerivedRaster($('gt-name').value.trim() || `${src.name} cropped`, dr, data);
    if (src.kind === 'image' && src.onDem) { r.onDem = src.onDem; }             // a cropped orthophoto lies on the same DEM
    if (src.kind === 'image') { r.opacity = src.opacity ?? 1; }
    r.z = src.z ?? r.z; buildRaster(r);
    src.visible = false; const rt = rasterRT.get(src.id); if (rt?.mesh) rt.mesh.visible = false;      // the cropped copy is what you want to see; the original stays in Rasters, switched off
    markDirty(); renderRasterPane(); renderTree(); requestRender();
    rcMsg(`“${r.name}” made from the outline you drew (${fmtNum(Math.round(G.areaOf({ type: 'Polygon', coordinates: [ring] })))} m²). The original “${src.name}” is switched off, not changed: tick it in Rasters to see it again.`);
  } catch (e) { rcMsg(e.message === 'cancelled' ? 'Stopped.' : e.message, true); }
}
canvas.addEventListener('dblclick', () => { if (tool === 'rcrop') rcFinish(); });
document.addEventListener('keydown', (e) => {
  if (tool !== 'rcrop' || document.activeElement?.matches?.('input,textarea,select')) return;
  if (e.key === 'Enter') { e.preventDefault(); rcFinish(); }
  else if (e.key === 'Backspace') { e.preventDefault(); rcSt.pts.pop(); rcSt.scr.pop(); rcDraw(); rcHint(); }
});
