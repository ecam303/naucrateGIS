// ---------------------------------------------------------------------------
// Viewshed and line of sight (Analysis → Geospatial toolbox → Viewshed). The sums are in viewshed.js (pure, tested on
// surfaces with known answers); this part chooses the surface, takes the clicks and makes the layers.
//   Surface: a DEM from Rasters, or the models shown in the 3D view (their top surface, read into a grid of heights).
//   Viewpoint: one click on the surface. Viewshed → a polygon layer (seen / not seen). Line of sight: a second click →
//   a line from eye to target, green where the ground under it can be seen, red where it cannot.
// ---------------------------------------------------------------------------
const vsSt = { obs: null, pick: null, grid: null, gridKey: '' };       // obs: { x, y, z } in project coordinates (z = ground)
const vsOpts = () => ({ eye: Math.max(0, +$('vw-eye').value || 0), target: Math.max(0, +$('vw-target').value || 0), radius: +$('vw-radius').value > 0 ? +$('vw-radius').value : 0,
  curvature: $('vw-curve').value === 'on' ? true : $('vw-curve').value === 'off' ? false : 'auto' });
const vsMsg = (m, bad) => { $('vw-msg').innerHTML = bad ? `<span class="warn">${esc(m)}</span>` : esc(m); };

function renderViewshedPane() {
  const keep = $('vw-surface').value, ds = demRasters();
  $('vw-surface').innerHTML = `<option value="models">The models shown in the 3D view</option>` + ds.map(r => `<option value="${esc(r.id)}">DEM: ${esc(r.name)}</option>`).join('');
  $('vw-surface').value = [...$('vw-surface').options].some(o => o.value === keep) ? keep : (ds.length && !manager.pickables.length ? ds[0].id : 'models');
  $('vw-cell-row').hidden = $('vw-surface').value !== 'models';
  $('vw-pick').classList.toggle('active', tool === 'viewshed' && vsSt.pick === 'obs');
  $('vw-los').classList.toggle('active', tool === 'viewshed' && vsSt.pick === 'target');
  $('vw-pick').textContent = tool === 'viewshed' && vsSt.pick === 'obs' ? 'Click the viewpoint on the surface… (Esc to stop)' : vsSt.obs ? 'Move the viewpoint' : 'Click the viewpoint';
  $('vw-los').textContent = tool === 'viewshed' && vsSt.pick === 'target' ? 'Click a target… (Esc to stop)' : 'Line of sight: click a target';
  $('vw-obs').textContent = vsSt.obs ? `Viewpoint: E ${vsSt.obs.x.toFixed(2)}, N ${vsSt.obs.y.toFixed(2)}, ground ${vsSt.obs.z.toFixed(2)} m` : 'No viewpoint yet.';
  $('vw-go').disabled = !vsSt.obs; $('vw-los').disabled = !vsSt.obs;
}

/** The grid of heights the sums run on: the chosen DEM, or the visible models read from above (cached until the view of models changes). */
function vsSurface() {
  const id = $('vw-surface').value;
  if (id !== 'models') {
    const r = rasterList().find(x => x.id === id), d = r && rasterRT.get(r.id)?.data;
    if (!d) throw new Error('Choose a loaded DEM, or the models.');
    return { d, name: r.name, from: 'dem' };
  }
  const meshes = manager.pickables.filter(m => { for (let p = m; p; p = p.parent) if (!p.visible) return false; return true; });
  if (!meshes.length) throw new Error('No model is shown: switch models on in Contents, or choose a DEM.');
  // Models far from the viewpoint are left out (one model that was never georeferenced sits hundreds of kilometres away
  // and would stretch the grid over all of it): within the radius, or within 5 km when no radius is given.
  const o = vsOpts(), box = new THREE.Box3(), one = new THREE.Box3(), here = vsSt.obs ? toLocal([vsSt.obs.x, vsSt.obs.y, vsSt.obs.z]) : null;
  const reach = o.radius || 5000, used = [];
  for (const m of meshes) {
    one.setFromObject(m);
    if (here && Math.hypot(Math.max(one.min.x - here.x, 0, here.x - one.max.x), Math.max(one.min.y - here.y, 0, here.y - one.max.y)) > reach) continue;
    box.union(one); used.push(m);
  }
  if (!used.length) throw new Error('No model lies near the viewpoint.');
  const b = { minX: box.min.x, minY: box.min.y, maxX: box.max.x, maxY: box.max.y };
  if (o.radius && vsSt.obs) {                                   // only the part inside the radius needs reading
    const p = toLocal([vsSt.obs.x, vsSt.obs.y, vsSt.obs.z]);
    b.minX = Math.max(b.minX, p.x - o.radius); b.maxX = Math.min(b.maxX, p.x + o.radius); b.minY = Math.max(b.minY, p.y - o.radius); b.maxY = Math.min(b.maxY, p.y + o.radius);
    if (!(b.maxX > b.minX && b.maxY > b.minY)) throw new Error('No model lies inside the radius around the viewpoint.');
  }
  const span = Math.max(b.maxX - b.minX, b.maxY - b.minY);
  const cell = Math.max(+$('vw-cell').value > 0 ? +$('vw-cell').value : 0, span / 900, 0.01);
  const key = JSON.stringify([used.length, meshes.map(m => m.uuid).join('').length, b, cell, manager.origin]);
  if (vsSt.grid && vsSt.gridKey === key) return vsSt.grid;
  const smp = heightSampler(renderer, scene, used, b, cell, 2048);
  if (!smp) throw new Error(span > 2000 ? 'The models shown lie too far apart for one grid of heights: give a radius, or hide the far ones.' : 'The models could not be read from above.');
  const W = Math.max(2, Math.round((b.maxX - b.minX) / cell)), H = Math.max(2, Math.round((b.maxY - b.minY) / cell)), v = new Float32Array(W * H);
  const [ox, oy, oz] = manager.origin;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const z = smp.sample(b.minX + (i + 0.5) * cell, b.maxY - (j + 0.5) * cell); v[j * W + i] = z == null ? NaN : z + oz; }
  vsSt.grid = { d: { values: v, width: W, height: H, bbox: [b.minX + ox, b.maxY - H * cell + oy, b.minX + W * cell + ox, b.maxY + oy], kind: 'dem' }, name: 'the models shown', from: 'models', cell, skipped: meshes.length - used.length };
  vsSt.gridKey = key;
  return vsSt.grid;
}

async function viewshedClick(x, y) {
  const h = pickAt(x, y, { noSlab: true });
  const p = h?.kind === 'point' ? h.layer.local[h.index] : h?.point;
  if (!p) { toast('Nothing under that click: click on a model or a raster.', 'bad'); return; }
  const a = toAbs(p);
  if (vsSt.pick === 'obs') {
    vsSt.obs = { x: a[0], y: a[1], z: a[2] }; vsSt.grid = null;
    setTool('select'); renderViewshedPane(); vsMsg('Viewpoint set. Calculate what can be seen from it, or click a target for a line of sight.');
    return;
  }
  await vsLineOfSight({ x: a[0], y: a[1], z: a[2] });           // stays in the tool: several targets one after another
}

async function vsRun() {
  if (!vsSt.obs) return vsMsg('Click the viewpoint first.', true);
  const o = vsOpts();
  vsMsg('Working…');
  try {
    const S = vsSurface();
    // a viewpoint clicked on a model keeps the height that was clicked; on a DEM the DEM's own height is used
    const obs = S.from === 'models' ? vsSt.obs : { x: vsSt.obs.x, y: vsSt.obs.y };
    const res = await tasks.run('Viewshed', (T) => calc(T, './viewshed.js', 'viewshed', [S.d, obs, o]), { cancel: true });
    if (!res.stats.cells) return vsMsg('Nothing of the surface lies inside the radius.', true);
    const poly = await tasks.run('Outlines of what can be seen', (T) => calc(T, './polygonize.js', 'polygonizeClasses', [res, { breaks: [0.5], minCells: 1 }]), { cancel: true });
    const st = res.stats, stamp = { vp_e: +vsSt.obs.x.toFixed(3), vp_n: +vsSt.obs.y.toFixed(3), eye_m: o.eye, target_m: o.target, radius_m: st.radius ?? '' };
    const features = poly.features.map((f, i) => ({ type: 'Feature', id: i + 1, geometry: f.geometry,
      properties: { seen: f.properties.class === 2 ? 'seen' : 'not seen', area_m2: f.properties.area_m2, ...stamp, _fid: i + 1 } }));
    const name = $('vw-name').value.trim() || `Viewshed from E ${vsSt.obs.x.toFixed(1)}, N ${vsSt.obs.y.toFixed(1)}`;
    const how = `Viewshed on ${S.name}: eye ${o.eye} m above the ground (${st.eyeZ.toFixed(2)} m), target ${o.target} m, ${st.radius ? `radius ${st.radius} m` : 'whole surface'}, cells of ${st.cell < 1 ? st.cell.toFixed(2) : st.cell.toFixed(1)} m${st.thinned > 1 ? ` (grid thinned ${st.thinned}×)` : ''}, curvature and refraction ${st.curvature ? 'on' : 'off'}. Seen ${fmtNum(Math.round(st.areaSeen))} m² of ${fmtNum(Math.round(st.areaAll))} m² (${st.percent.toFixed(1)} %). Sight lines after Franklin and Ray (1994), every cell its own line.`;
    await addShapeLayer(name, { features, fields: ['seen', 'area_m2', 'vp_e', 'vp_n', 'eye_m', 'target_m', 'radius_m'], hasZ: false, geomType: 'polygon', notes: [how] }, 'viewshed', { noZoom: true });
    const q = project.queries.at(-1);
    q.viewshed = { ...stamp, surface: S.name, percent: +st.percent.toFixed(2), areaSeen: Math.round(st.areaSeen), areaAll: Math.round(st.areaAll) };
    q.style = { ...q.style, mode: 'categories', field: 'seen', rules: { seen: '#2e9e4f', 'not seen': '#c0392b' }, opacity: 0.45 };
    classify(q.style, queryRuntime.get(q.id)?.features.map(f => f.properties) || []);
    restyle(q); renderQueries(); markDirty(); requestRender();
    vsMsg(`${st.percent.toFixed(1)} % of the surface can be seen (${fmtNum(Math.round(st.areaSeen))} m² of ${fmtNum(Math.round(st.areaAll))} m²). Layer “${name}” added: green = seen, red = not seen.${st.thinned > 1 ? ` The grid was thinned ${st.thinned}× to keep it quick: a smaller radius gives full detail.` : ''}${S.skipped ? ` ${S.skipped} model part${S.skipped === 1 ? '' : 's'} far from the viewpoint ${S.skipped === 1 ? 'was' : 'were'} left out.` : ''}`);
  } catch (e) { vsMsg(e.message === 'cancelled' ? 'Stopped.' : e.message, true); }
}

async function vsLineOfSight(target) {
  const o = vsOpts();
  try {
    const S = vsSurface();
    const from = S.from === 'models' ? vsSt.obs : { x: vsSt.obs.x, y: vsSt.obs.y }, to = S.from === 'models' ? target : { x: target.x, y: target.y };
    const r = lineOfSight(S.d, from, to, o);
    if (r.distance < 1e-6) return vsMsg('The target is the viewpoint itself.', true);
    // the sight line in 3D, cut where the ground under it changes between seen and not seen
    const ux = (to.x - from.x) / r.distance, uy = (to.y - from.y) / r.distance, zAt = (d) => r.eyeZ + (r.targetZ - r.eyeZ) * d / r.distance;
    const P = (d) => [from.x + ux * d, from.y + uy * d, zAt(d)];
    let q = project.queries.find(x => x.local && x.los), L = q && project.localLayers[q.id];
    let id = L ? Math.max(0, ...L.features.map(f => +f.id || 0)) : 0;
    const no = (L ? Math.max(0, ...L.features.map(f => +f.properties.line || 0)) : 0) + 1;
    const feats = seenStretches(r.profile).map(s => ({ type: 'Feature', id: ++id, geometry: { type: 'LineString', coordinates: [P(s.from), P(s.to)] },
      properties: { line: no, ground: s.seen ? 'seen' : 'not seen', target: r.visible ? 'seen' : 'hidden', dist_m: +r.distance.toFixed(2), from_m: +s.from.toFixed(2), to_m: +s.to.toFixed(2),
        eye_m: o.eye, target_m: o.target, clear_m: +r.clearance.toFixed(2), block_m: r.block ? +r.block.distance.toFixed(2) : '', _fid: id } }));
    const fields = ['line', 'ground', 'target', 'dist_m', 'from_m', 'to_m', 'eye_m', 'target_m', 'clear_m', 'block_m'];
    if (!q) {
      await addShapeLayer('Lines of sight', { features: feats, fields, hasZ: true, geomType: 'line', notes: ['Lines of sight: green where the ground under the line can be seen from the viewpoint, red where it cannot. clear_m = the smallest gap between the line and the ground (negative: the ground rises above it); block_m = how far along the first ground stands in the way.'] }, 'lines of sight', { noZoom: true });
      q = project.queries.at(-1); q.los = true;
      q.style = { ...q.style, mode: 'categories', field: 'ground', rules: { seen: '#2e9e4f', 'not seen': '#c0392b' } };
    } else { L.features.push(...feats); await atRefreshLayer(q, false); }
    classify(q.style, (project.localLayers[q.id].features || []).map(f => f.properties));
    restyle(q); renderQueries(); markDirty(); requestRender();
    logChange('line of sight', `#${no}: target ${r.visible ? 'seen' : 'hidden'} at ${r.distance.toFixed(1)} m`);
    vsMsg(r.visible ? `Line ${no}: the target CAN be seen (${r.distance.toFixed(1)} m away; the line clears the ground by at least ${r.clearance.toFixed(2)} m).${r.gaps ? ` ${r.gaps} places on the way have no height and were taken as open.` : ''}`
      : `Line ${no}: the target can NOT be seen (${r.distance.toFixed(1)} m away). The ground first stands in the way ${r.block.distance.toFixed(1)} m along, and rises ${(-r.clearance).toFixed(2)} m above the line at its worst. Raise the eye or the target height to find what would be needed.`);
  } catch (e) { vsMsg(e.message, true); }
}

$('btn-viewshed').onclick = () => openPane('viewshed');
$('vw-surface').onchange = () => { vsSt.grid = null; renderViewshedPane(); };
$('vw-cell').onchange = () => { vsSt.grid = null; };
$('vw-pick').onclick = () => { if (tool === 'viewshed' && vsSt.pick === 'obs') { setTool('select'); return; } vsSt.pick = 'obs'; setTool('viewshed'); renderViewshedPane(); };
$('vw-los').onclick = () => { if (tool === 'viewshed' && vsSt.pick === 'target') { setTool('select'); return; } vsSt.pick = 'target'; setTool('viewshed'); renderViewshedPane(); };
$('vw-go').onclick = vsRun;
