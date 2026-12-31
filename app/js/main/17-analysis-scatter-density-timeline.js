// ---------------------------------------------------------------------------
// Find scatter statistics (Analysis → Find scatter); the maths and its references are in scatter.js.
// Finds → units (context / trench / area, optionally split by a column) → study region from the
// context outlines → nearest neighbour, Ripley's K curve, Gi* hot spots. Nothing is saved.
// ---------------------------------------------------------------------------
const scat = { rows: [], meshes: [], current: null, hot: new Map() };
$('btn-scatter').onclick = () => openPane('scatter');
function renderScatterPane() {
  const sel = $('sc-layer'), keep = sel.value, list = heatLayers();
  sel.innerHTML = list.length ? list.map(q => `<option value="${esc(q.id)}">${esc(q.name || layerDef(q.layer)?.label || q.layer)} · ${(queryRuntime.get(q.id).allLocal || queryRuntime.get(q.id).local).length} ${T.finds}</option>`).join('')
    : `<option value="">(no ${T.finds} layer with points shown)</option>`;
  if (list.some(q => q.id === keep)) sel.value = keep;
  else { const sf = list.find(q => /find|artefact/i.test(q.layer)); if (sf) sel.value = sf.id; }
  scatterColumns();
  $('sc-go').disabled = !list.length;
}
function scatterColumns() {
  const rt = queryRuntime.get($('sc-layer').value), keep = $('sc-split').value;
  const cols = new Map();
  for (const f of (rt?.pointFeatures || []).slice(0, 400)) for (const [k, v] of Object.entries(f.properties || {})) {
    if (v == null || typeof v === 'object' || /^(uuid|id|geom|_)/i.test(k) || /uuid$/i.test(k)) continue;
    const set = cols.get(k) || cols.set(k, new Set()).get(k); if (set.size < 40) set.add(String(v));
  }
  const usable = [...cols].filter(([, vs]) => vs.size >= 2 && vs.size <= 30).map(([k]) => k);
  $('sc-split').innerHTML = `<option value="">(do not split: all ${T.finds})</option>` + usable.map(k => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
  if (usable.includes(keep)) $('sc-split').value = keep;
}
$('sc-layer').onchange = scatterColumns;
function areaNameOfTrench(t) {
  const T = String(t || '').toUpperCase();
  for (const line of String(project?.chartAreas || '').split(/\r?\n/)) {
    const i = line.indexOf(':'); if (i < 1) continue;
    if (line.slice(i + 1).split(/[,;]/).some(x => x.trim().toUpperCase() === T)) return line.slice(0, i).trim();
  }
  return (areaKeyOf(T) || '').split(' › ').pop() || null;
}
function clearScatterMap() { for (const m of scat.meshes) { overlay.remove(m); m.geometry.dispose(); m.material.dispose(); } scat.meshes = []; requestRender(); }
$('sc-clear').onclick = () => { clearScatterMap(); scat.rows = []; scat.current = null; $('sc-table').innerHTML = ''; $('sc-detail').hidden = true; $('sc-msg').textContent = ''; $('sc-csv').disabled = true; };
$('sc-go').onclick = async () => {
  const q = project.queries.find(x => x.id === $('sc-layer').value), rt = q && queryRuntime.get(q.id);
  const allAreas = $('sc-all').checked, srcLocal = allAreas && rt?.allLocal?.length ? rt.allLocal : rt?.local, srcFeat = allAreas && rt?.allLocal?.length ? rt.allPointFeatures : rt?.pointFeatures;
  if (!srcLocal?.length) { $('sc-msg').textContent = `No ${TW.finds} in that layer.`; return; }
  scat.exported = false;
  const level = $('sc-level').value, split = $('sc-split').value, minN = Math.max(5, +$('sc-min').value || 10), cellIn = +$('sc-cell').value || null;
  clearScatterMap(); $('sc-detail').hidden = true;
  $('sc-msg').textContent = 'Calculating…'; await new Promise(r => setTimeout(r, 30));
  let polys = new Map(), polyNote = '';
  try { polys = await volPolygons(); } catch (e) { polyNote = ` No ${TW.context} outlines in the database: the convex hull of the ${TW.finds} is used as the study region.`; }
  // finds -> units
  let skippedEst = 0, noUnit = 0;
  const units = new Map();                                     // unit -> { trench, ctxs:Set, pts:[], cats:Map }
  srcFeat.forEach((f, i) => {
    const pr = f.properties || {}, v = srcLocal[i];
    if (!v) return;
    if (pr.xy_estimated) { skippedEst++; return; }              // a position drawn at random inside a polygon says nothing about the scatter
    const trench = String(pr.trench ?? '').toUpperCase();
    const ctx = pr.context ?? (pr.asu != null ? String(pr.asu).split('*')[0] : null);
    let unit = level === 'trench' ? trench : level === 'area' ? areaNameOfTrench(trench) : (ctx != null ? `${trench}/${ctx}` : null);
    if (!unit) { noUnit++; return; }
    const u = units.get(unit) || units.set(unit, { unit, trench, pts: [], cats: new Map(), trenches: new Set() }).get(unit);
    u.trenches.add(trench);
    const pt = [v.x, v.y];
    u.pts.push(pt);
    if (split) { const c = String(pr[split] ?? '(blank)'); (u.cats.get(c) || u.cats.set(c, []).get(c)).push(pt); }
  });
  const rows = [];
  let hullUsed = 0, ui = 0;
  const T = tasks.start(`${TW.Find} scatter analysis`);
  try {
  for (const u of [...units.values()].sort((a, b) => a.unit.localeCompare(b.unit, undefined, { numeric: true }))) {
    T.set(ui++ / units.size, `Unit ${u.unit} (${ui} of ${units.size})`); await T.tick(true);
    // study region: the outlines of the contexts concerned
    let rings = [];
    if (level === 'context') rings = (polys.get(u.unit) || []).map(p => p.rings);
    else if (level === 'trench') { for (const [k, v] of polys) if (k.startsWith(u.unit + '/')) rings.push(...v.map(p => p.rings)); }
    else { for (const t of new Set([...polys.keys()].map(k => k.split('/')[0]))) if (areaNameOfTrench(t) === u.unit) for (const [k, v] of polys) if (k.startsWith(t + '/')) rings.push(...v.map(p => p.rings)); }
    let hull = false;
    if (!rings.length && u.pts.length >= 3) { rings = [[SC.convexHull(u.pts)]]; hull = true; hullUsed++; }
    if (!rings.length) { rows.push({ unit: u.unit, n: u.pts.length, area: 0, note: 'no outline' }); continue; }
    const mask = SC.makeMask(rings, SC.autoCell(rings));
    if (!mask || !mask.area) { rows.push({ unit: u.unit, n: u.pts.length, area: 0, note: 'empty outline' }); continue; }
    const within = (pt) => [[0, 0], [.1, 0], [-.1, 0], [0, .1], [0, -.1]].some(([dx, dy]) => SC.inMask(mask, pt[0] + dx, pt[1] + dy));
    const groups = split ? [...u.cats].sort((a, b) => b[1].length - a[1].length) : [[null, u.pts]];
    for (const [cat, all] of groups) {
      const pts = all.filter(within), out = all.length - pts.length;
      const row = { unit: u.unit, cat, n: pts.length, outside: out, area: mask.area, density: pts.length / mask.area, hull, mask, pts };
      if (pts.length >= minN) {
        row.nn = SC.nearestNeighbour(pts, mask);
        row.rip = SC.ripley(pts, mask);
        const hs = SC.hotspots(pts, mask, { cell: cellIn || Math.max(mask.cell, Math.min(5, Math.max(0.1, Math.sqrt(mask.area / 60)))) });
        row.hs = hs; row.hot = hs ? SC.hotspotGroups(hs, 1) : []; row.cold = hs ? SC.hotspotGroups(hs, -1) : [];
        await new Promise(r => setTimeout(r, 0));
      }
      rows.push(row);
    }
  }
  } catch (e) { T.fail(e.message); throw e; }
  T.done();
  scat.rows = rows; scat.layerName = q.name || layerDef(q.layer)?.label || q.layer; scat.level = level;
  renderScatterTable();
  const tested = rows.filter(r => r.nn).length;
  $('sc-msg').textContent = `${srcFeat.length - skippedEst - noUnit} ${TW.finds} with a measured position in ${units.size} ${level === 'context' ? 'contexts' : level === 'trench' ? 'trenches' : 'areas'}; ${tested} tested (at least ${minN} ${TW.finds}).`
    + (skippedEst ? ` ${skippedEst} ${TW.finds} without a measured position left out.` : '') + (noUnit ? ` ${noUnit} ${TW.finds} with no ${level} left out.` : '') + (hullUsed ? ` For ${hullUsed} unit${hullUsed > 1 ? 's' : ''} without an outline the convex hull of the ${TW.finds} was used.` : '') + polyNote
    + ` Not saved: Calculate again after changing the ${TW.finds} shown.`;
  logChange(`${TW.find} scatter`, `${scat.layerName}, per ${level}${split ? `, split by ${split}` : ''}, ${tested} units tested`);
};
const scFmt = (v, d = 2) => v == null || !isFinite(v) ? '' : Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : v.toFixed(d);
function renderScatterTable() {
  const rows = scat.rows;
  const verdictCls = (v) => /clustered/.test(v) ? 'sc-clu' : /evenly/.test(v) ? 'sc-eve' : '';
  $('sc-table').innerHTML = `<table class="vtable"><thead><tr><th>Unit</th><th>${T.Finds}</th><th title="Outline area">m²</th><th>per m²</th><th title="Mean distance to the nearest other ${T.find}, m">Nearest, m</th><th title="Expected for random ${T.finds} in this outline, m">Random, m</th><th title="Nearest neighbour ratio: below 1 clustered, above 1 evenly spread">R</th><th>z</th><th>Pattern</th><th title="Ripley's K over all distances (Monte Carlo)">Curve</th><th title="Hot spots (red) / cold spots (blue)">Hot / cold</th></tr></thead><tbody>${rows.map((r, i) =>
    `<tr data-i="${i}" class="${r.nn ? 'sc-row' : 'muted'}"><td>${esc(r.unit)}${r.cat != null ? ` · ${esc(r.cat)}` : ''}${r.hull ? ` <span title="no outline: convex hull of the ${T.finds} used">⌂</span>` : ''}</td><td>${r.n}${r.outside ? `<span class="muted" title="${r.outside} ${T.finds} outside the outline left out"> (−${r.outside})</span>` : ''}</td><td>${scFmt(r.area, 1)}</td><td>${scFmt(r.density)}</td>`
    + (r.nn ? `<td>${scFmt(r.nn.mean)}</td><td>${scFmt(r.nn.expected)}</td><td>${scFmt(r.nn.R)}</td><td>${scFmt(r.nn.z, 1)}</td><td class="${verdictCls(r.nn.verdict)}">${esc(r.nn.verdict)}</td><td class="${verdictCls(r.rip?.verdict || '')}">${r.rip ? esc(r.rip.verdict.replace(/ \(.*/, '')) + ` (p ${scFmt(r.rip.p, 2)})` : ''}</td><td>${r.hot.length} / ${r.cold.length}</td>`
      : `<td colspan="7" class="muted">${esc(r.note || (r.area ? `too few ${T.finds} to test` : ''))}</td>`) + '</tr>').join('')}</tbody></table>`;
  $('sc-csv').disabled = !rows.length;
  for (const tr of $('sc-table').querySelectorAll('tr.sc-row')) tr.onclick = () => showScatterRow(+tr.dataset.i);
  const first = rows.findIndex(r => r.nn); if (first >= 0) showScatterRow(first);
}
function showScatterRow(i) {
  const r = scat.rows[i]; if (!r?.nn) return;
  scat.current = i;
  for (const tr of $('sc-table').querySelectorAll('tr')) tr.classList.toggle('on', tr.dataset.i === String(i));
  $('sc-detail').hidden = false;
  $('sc-title').textContent = `${r.unit}${r.cat != null ? ` · ${r.cat}` : ''}: ${r.n} ${T.finds} in ${scFmt(r.area, 1)} m²`;
  drawRipley($('sc-canvas'), r.rip);
  const nn = r.nn;
  $('sc-explain').innerHTML = `Nearest neighbour: ${T.finds} are on average <b>${scFmt(nn.mean)} m</b> from their closest neighbour; random ${T.finds} in this outline would be <b>${scFmt(nn.expected)} m</b> apart (R = ${scFmt(nn.R)}, z = ${scFmt(nn.z, 1)}): <b>${esc(nn.verdict)}</b>.`
    + (r.rip ? `<br>Curve: <b>${esc(r.rip.verdict)}</b> (p = ${scFmt(r.rip.p, 2)}${r.rip.thinned ? `; calculated on a random 1200 of the ${T.finds}` : ''}). Red above the grey band: clustered at that distance.` : '');
  const sp = (g, name) => g.length ? `<div><b>${name}</b></div>` + g.slice(0, 8).map(h => `<div class="muted">E ${(h.x + manager.origin[0]).toFixed(2)} · N ${(h.y + manager.origin[1]).toFixed(2)} · ${h.finds} ${T.finds} in ${scFmt(h.area, 1)} m² · ${[ '', '90', '95', '99'][Math.abs(h.cls)]} %</div>`).join('') : '';
  $('sc-spots').innerHTML = sp(r.hot, 'Hot spots') + sp(r.cold, 'Cold spots') || '<div class="muted">No hot or cold spots at 90 % or better.</div>';
}
function drawRipley(cv, rip) {
  const g = cv.getContext('2d'), W = cv.width, H = cv.height, L = 42, R = 8, T = 10, B = 30;
  g.clearRect(0, 0, W, H); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  if (!rip) { g.fillStyle = '#666'; g.font = '12px sans-serif'; g.fillText(`too few ${TW.finds} for the curve (5 needed)`, 16, H / 2); return; }
  const all = [...rip.obs, ...rip.lo, ...rip.hi], lo = Math.min(0, ...all), hi = Math.max(0, ...all), pad = (hi - lo) * 0.08 || 0.1;
  const X = (r) => L + r / rip.radii.at(-1) * (W - L - R), Y = (v) => T + (1 - (v - (lo - pad)) / (hi - lo + 2 * pad)) * (H - T - B);
  g.fillStyle = '#d9d9d9'; g.beginPath();
  rip.radii.forEach((r, k) => g[k ? 'lineTo' : 'moveTo'](X(r), Y(rip.hi[k])));
  for (let k = rip.radii.length - 1; k >= 0; k--) g.lineTo(X(rip.radii[k]), Y(rip.lo[k]));
  g.fill();
  g.strokeStyle = '#999'; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(L, Y(0)); g.lineTo(W - R, Y(0)); g.stroke(); g.setLineDash([]);
  g.strokeStyle = '#333'; g.beginPath(); g.moveTo(L, T); g.lineTo(L, H - B); g.lineTo(W - R, H - B); g.stroke();
  g.strokeStyle = '#d7191c'; g.lineWidth = 2; g.beginPath(); rip.radii.forEach((r, k) => g[k ? 'lineTo' : 'moveTo'](X(r), Y(rip.obs[k]))); g.stroke(); g.lineWidth = 1;
  g.fillStyle = '#222'; g.font = '11px sans-serif';
  g.fillText('distance r (m)', W / 2 - 30, H - 6); g.fillText(rip.radii.at(-1).toFixed(1), W - R - 18, H - B + 13); g.fillText('0', L - 4, H - B + 13);
  g.save(); g.translate(11, H / 2 + 38); g.rotate(-Math.PI / 2); g.fillText('L(r) − r  (0 = random)', 0, 0); g.restore();
  g.fillText(hi.toFixed(2), 4, T + 8); g.fillText(lo.toFixed(2), 4, H - B);
}
const SC_COL = { 3: [0.84, 0.10, 0.11], 2: [0.96, 0.43, 0.26], 1: [0.99, 0.68, 0.38], '-1': [0.67, 0.85, 0.91], '-2': [0.45, 0.68, 0.82], '-3': [0.17, 0.48, 0.71] };
function drawScatterMap(rowsToDraw) {
  clearScatterMap();
  const pos = [], col = [];
  for (const r of rowsToDraw) {
    if (!r.hs) continue;
    const cells = r.hs.cells.filter(t => t.cls);
    if (!cells.length) continue;
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const t of cells) { b.minX = Math.min(b.minX, t.x); b.maxX = Math.max(b.maxX, t.x); b.minY = Math.min(b.minY, t.y); b.maxY = Math.max(b.maxY, t.y); }
    const smp = drapeSampler(manager.pickables, b);
    const half = r.hs.cell / 2;
    for (const t of cells) {
      const z = (smp?.sample(t.x, t.y) ?? smp?.median ?? 0) + 0.04, c = SC_COL[t.cls];
      const x0 = t.x - half, x1 = t.x + half, y0 = t.y - half, y1 = t.y + half;
      pos.push(x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z);
      for (let k = 0; k < 6; k++) col.push(c[0], c[1], c[2], 0.6);
    }
  }
  if (!pos.length) { $('sc-msg').textContent = 'No hot or cold cells (90 % or better) to show.'; return; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.raycast = () => {}; m.renderOrder = 3; overlay.add(m); scat.meshes.push(m); requestRender();
  $('sc-msg').textContent = `Hot spots in red, cold spots in blue (darker = more confident: 90 / 95 / 99 %, corrected for testing many cells). Drawn on the models and shown DEM. Not saved: use “Save hot spots as a layer”.`;
}
$('sc-show').onclick = () => { const r = scat.rows[scat.current]; if (r) drawScatterMap([r]); };
$('sc-show-all').onclick = () => drawScatterMap(scat.rows.filter(r => r.hs));
$('sc-csv').onclick = () => {
  scat.exported = true;
  const head = ['unit', 'split', 'finds', 'outside_outline', 'area_m2', 'finds_per_m2', 'outline', 'mean_nearest_m', 'expected_nearest_m', 'R', 'z', 'p', 'nn_verdict', 'curve_p', 'curve_verdict', 'hot_spots', 'cold_spots'];
  const line = (r) => [r.unit, r.cat ?? '', r.n, r.outside ?? 0, r.area?.toFixed(2) ?? '', r.density?.toFixed(4) ?? '', r.hull ? `convex hull of ${T.finds}` : `${T.context} outlines`,
    r.nn?.mean.toFixed(4) ?? '', r.nn?.expected.toFixed(4) ?? '', r.nn?.R.toFixed(3) ?? '', r.nn?.z.toFixed(2) ?? '', r.nn?.p.toFixed(4) ?? '', r.nn?.verdict ?? '', r.rip?.p.toFixed(3) ?? '', r.rip?.verdict ?? '', r.hot?.length ?? '', r.cold?.length ?? ''];
  const csv = [head, ...scat.rows.map(line)].map(a => a.map(v => /[",\n;]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })); a.download = `find-scatter-${scat.level}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
// ---------------------------------------------------------------------------
// Find density heatmap (Analysis → Find density); the maths is in heatmap.js.
// The heat is drawn as a see-through copy of each visible model's surface with a colour per
// vertex (sharing the model's geometry, so cuts apply), placed exactly over the model.
// Nothing is saved: Calculate again after changing finds, models or alignment.
// ---------------------------------------------------------------------------
const heat = { meshes: [], legend: null };
for (const name of Object.keys(RAMPS)) $('hm-ramp').insertAdjacentHTML('beforeend', `<option ${name === 'Yellow-red' ? 'selected' : ''}>${esc(name)}</option>`);
function heatLayers() {
  return (project?.queries || []).filter(q => q.mode === 'points' && (queryRuntime.get(q.id)?.allLocal?.length || (q.visible && queryRuntime.get(q.id)?.local?.length)));
}
function renderHeatPane() {
  const sel = $('hm-layer'), keep = sel.value, list = heatLayers();
  sel.innerHTML = list.length ? list.map(q => `<option value="${esc(q.id)}">${esc(q.name || layerDef(q.layer)?.label || q.layer)} · ${(queryRuntime.get(q.id).allLocal || queryRuntime.get(q.id).local).length} ${T.finds}</option>`).join('')
    : `<option value="">(no ${T.finds} layer with points shown)</option>`;
  if (list.some(q => q.id === keep)) sel.value = keep;
  else { const sf = list.find(q => /find|artefact/i.test(q.layer)); if (sf) sel.value = sf.id; }
  heatHint();
  $('hm-go').disabled = !list.length;
}
function heatHint() {
  const rt = queryRuntime.get($('hm-layer').value);
  const d = rt?.local ? nearestNeighbourMedian(rt.local, $('hm-mode').value) : null;
  $('hm-hint').textContent = d ? `typical distance between ${T.finds}: ${d < 1 ? d.toFixed(2) : d.toFixed(1)} m` : '';
}
$('hm-layer').onchange = heatHint; $('hm-mode').onchange = heatHint;
$('btn-heat').onclick = () => openPane('heatmap');
function clearHeat() {
  for (const m of heat.meshes) { overlay.remove(m); m.material.dispose(); }
  heat.meshes = []; heat.legend = null; heat.parts = null; $('hm-legend').innerHTML = ''; requestRender();
}
$('hm-clear').onclick = () => { clearHeat(); $('hm-msg').textContent = ''; };
$('hm-op').oninput = () => { for (const m of heat.meshes) m.material.opacity = +$('hm-op').value; requestRender(); };
$('hm-go').onclick = async () => {
  manager.lodFull();
  const q = (project?.queries || []).find(x => x.id === $('hm-layer').value), rt = q && queryRuntime.get(q.id);
  const finds = ($('hm-all')?.checked && rt?.allLocal?.length ? rt.allLocal : rt?.local) || [];
  const h = +$('hm-h').value, mode = $('hm-mode').value, ramp = $('hm-ramp').value;
  const models = [...manager.models.values()].filter(r => r.object3d?.visible);
  if (!finds.length) { $('hm-msg').textContent = `No ${T.finds} shown in that layer.`; return; }
  if (!models.length) { $('hm-msg').textContent = 'Switch on the models to colour first.'; return; }
  if (!(h > 0)) { $('hm-msg').textContent = 'Enter a spread above 0 m.'; return; }
  clearHeat(); heat.exported = false;
  $('hm-msg').textContent = `Calculating on ${models.length} model${models.length === 1 ? '' : 's'}…`;
  await new Promise(r => setTimeout(r, 30));                 // let the message show
  const parts = [], meshes = [];
  for (const r of models) for (const mesh of r.object3d.children) if (mesh.isMesh && mesh.geometry?.attributes?.position) meshes.push(mesh);
  const HT = tasks.start(`Finding ${T.find} density`);
  try {
    for (const mesh of meshes) {
      HT.set(parts.length / meshes.length, `Model part ${parts.length + 1} of ${meshes.length}`); await HT.tick(true);
      mesh.updateMatrixWorld(true);
      parts.push({ mesh, d: vertexDensity(mesh.geometry, mesh.matrixWorld, finds, h, mode) });
    }
    HT.done();
  } catch (e) { HT.fail(e.message); throw e; }
  // colour scale: 0 .. 98th percentile of the non-zero densities
  const nz = [];
  for (const p of parts) for (let i = 0; i < p.d.length; i += Math.max(1, Math.floor(p.d.length / 20000))) if (p.d[i] > 0) nz.push(p.d[i]);
  nz.sort((a, b) => a - b);
  const top = nz.length ? nz[Math.min(nz.length - 1, Math.floor(nz.length * 0.98))] : 0;
  if (!top) { $('hm-msg').textContent = `No ${T.finds} within ${(3 * h).toFixed(2)} m of the visible models: try a larger spread, or switch on the models where the ${T.finds} are.`; return; }
  const op = +$('hm-op').value, c = new THREE.Color();
  for (const { mesh, d } of parts) {
    const g = mesh.geometry, col = new Float32Array(d.length * 4);
    for (let i = 0; i < d.length; i++) {
      const t = d[i] / top;
      if (t < 0.02) continue;                                // (almost) no finds: leave the texture visible
      c.set(rampColor(ramp, t));
      col[4 * i] = c.r; col[4 * i + 1] = c.g; col[4 * i + 2] = c.b; col[4 * i + 3] = Math.min(1, 0.35 + t);
    }
    // a geometry of its own that SHARES the model's vertices and triangles (so cuts apply)
    const hg = new THREE.BufferGeometry();
    hg.setAttribute('position', g.attributes.position);
    if (g.index) hg.setIndex(g.index);
    hg.setAttribute('color', new THREE.BufferAttribute(col, 4));
    hg.groups = g.groups; hg.boundingSphere = g.boundingSphere; hg.boundingBox = g.boundingBox;
    const hm = new THREE.Mesh(hg, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: op, depthWrite: false,
      side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    hm.matrixAutoUpdate = false; hm.matrix.copy(mesh.matrixWorld); hm.matrixWorldNeedsUpdate = true;
    hm.raycast = () => {};                                    // clicks go to the model underneath
    hm.renderOrder = 2;
    overlay.add(hm); heat.meshes.push(hm);
  }
  const unit = mode === '3d' ? `${T.finds} per m³` : `${T.finds} per m²`;
  const fmt = (v) => v >= 100 ? Math.round(v) : v >= 10 ? v.toFixed(1) : v.toFixed(2);
  const stops = Array.from({ length: 11 }, (_, i) => rampColor(ramp, i / 10)).join(',');
  heat.legend = { top, unit }; Object.assign(heat, { parts, top, h, mode, ramp, unit, layerName: q.name || layerDef(q.layer)?.label || q.layer, nFinds: finds.length });
  $('hm-legend').innerHTML = `<div style="margin-top:8px"><b>${esc(q.name || layerDef(q.layer)?.label || q.layer)}</b>: ${unit}, spread ${h} m</div>
    <div style="height:12px;border-radius:3px;background:linear-gradient(90deg,${stops});margin:4px 0"></div>
    <div class="row" style="justify-content:space-between"><span>0</span><span>${fmt(top / 2)}</span><span>${fmt(top)}+</span></div>`;
  $('hm-msg').textContent = `${finds.length} ${T.finds} on ${models.length} model${models.length === 1 ? '' : 's'}. Not saved: use “Save as a layer” to keep it.`;
  logChange(`${T.find} density`, `${finds.length} ${T.finds}, ${unit}, spread ${h} m`);
  requestRender();
};


// ---------------------------------------------------------------------------
// Timeline (Analysis → Timeline): the excavation played through time on a slider.
//
// Dates come from the database: each context's opening and closing day (columns `opened` and
// `closed` of the contexts layer, in Keros the iDig excavation period). A model is the surface
// photographed when its context was OPENED (the model "66b67a" opens 67), so at a moment T:
//   before the context was opened   the surface is not exposed yet: not shown
//   while the context is open       shown, fading steadily from solid (opening day) to the
//                                   "Fade to" level (closing day): the layer being dug away
//   after it was closed             dug away: not shown (the next surface has taken over)
//   opened, never closed            still open: stays solid from its opening day
// A closing day counts to its end (a context opened and closed on one day is shown that day).
// End-of-season models stay on as the base (optional); models whose context has no dates are
// left out unless "Undated models" is ticked. Finds and other features with a collection date
// appear from that day on; polygons with a context follow their context's dates.
// Nothing is saved or changed: closing the bar shows everything as before.
// ---------------------------------------------------------------------------
let timeline = null;                    // { spans: Map(KEY -> { o, c }), t0, t1, t (ms), playing, last }
const DAY = 86400000;
const tlDate = (v) => { if (!v) return null; const d = Date.parse(String(v).length <= 10 ? `${v}T00:00:00Z` : v); return Number.isNaN(d) ? null : d; };
const tlFmt = (ms) => new Date(ms).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** Is this trench inside the timeline's chosen scope ('' = everything shown)? */
function tlInScope(trench) {
  const sc = timeline?.scope; if (!sc) return true;
  const T = String(trench ?? '').toUpperCase();
  if (sc.startsWith('t:')) return T === sc.slice(2);
  const i = dbTrenchInfo.get(T) || {};
  return sc.startsWith('a:') ? i.area === sc.slice(2) : sc.startsWith('p:') ? i.project === sc.slice(2) : true;
}
const tlTrenchOf = (r) => String(modelTrenchOf(r.path) || String(r.key || '').split('/')[0] || '').toUpperCase();
function tlSpanOfModel(r) {
  const k = String(r.key || '').split('*')[0].toUpperCase();
  return k.includes('/') ? timeline.spans.get(k) || null : null;
}
/** Is a database feature outside the timeline's moment? */
function timeHides(f) {
  if (!timeline) return false;
  const p = f.properties || {}, T = timeline.t;
  if (timeline.scope && p.trench != null && !tlInScope(p.trench)) return false;      // outside the trench played: as it is
  const d = tlDate(p.date_collected ?? p.date ?? p.collected ?? null);
  if (d !== null) return $('tb-finds').checked ? d > T : false;
  const key = p.context_key ?? p.model_key ?? (p.trench != null && p.context != null ? `${p.trench}/${p.context}` : null);
  const sp = key && timeline.spans.get(String(key).split('*')[0].toUpperCase());
  if (!sp || sp.o === null) return false;
  return T < sp.o || (sp.c !== null && T >= sp.c);
}
function tlApply(rebuildFeatures = true) {
  const T = timeline.t, minOp = +$('tb-min').value, fades = new Map(), open = [];
  const before = $('tb-before').value === 'show' ? 1 : 0;
  for (const r of manager.models.values()) {
    if (timeline.scope && !tlInScope(tlTrenchOf(r))) continue;                       // not played: left as it is
    if (isEoS(r)) { fades.set(r.path, $('tb-eos').checked ? 1 : 0); continue; }
    const sp = tlSpanOfModel(r);
    if (!sp || sp.o === null) { if (r.key && String(r.key).includes('/')) fades.set(r.path, $('tb-undated').checked ? 1 : 0); continue; }
    // not opened yet: still buried under the surfaces above it, so it is drawn (solid) and
    // comes into view as the layer above fades; or hidden, by choice
    let f = T < sp.o ? before : 0;
    if (T >= sp.o && (sp.c === null || T < sp.c)) f = sp.c === null ? 1 : 1 - (1 - minOp) * (T - sp.o) / Math.max(DAY / 24, sp.c - sp.o);
    else if (sp.c !== null && T >= sp.c && $('tb-after').value === 'ghost') f = 0.06;      // a faint trace of what was dug away
    fades.set(r.path, f);
    if (T >= sp.o && (sp.c === null || T < sp.c) && r.object3d?.visible) open.push(String(r.key).split('/').pop());
  }
  manager.setTimeFades(fades);
  $('tb-date').textContent = tlFmt(Math.min(T, timeline.t1 - 1));
  const uniq = [...new Set(open)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  $('tb-open').textContent = uniq.length ? `Open: ${TW.context} ${uniq.slice(0, 14).join(', ')}${uniq.length > 14 ? '…' : ''}` : `No ${TW.context} of the models shown is open on this day`;
  $('tb-open').title = uniq.join(', ');
  if (rebuildFeatures) tlFeaturesSoon();
  requestRender();
}
let tlFeatTimer = null, tlFeatDay = null;
function tlFeaturesSoon() {
  // features only change from day to day: rebuilt when the day changes, at most 5 times a second
  const day = Math.floor(timeline.t / DAY);
  if (day === tlFeatDay || tlFeatTimer) return;
  tlFeatTimer = setTimeout(() => { tlFeatTimer = null; if (!timeline) return; tlFeatDay = Math.floor(timeline.t / DAY); rebuildAllFeatures(); }, 200);
}
function renderTimelinePane() {
  if (!timeline) { $('tl-range').textContent = ''; $('tl-list').innerHTML = '<div class="muted">The timeline is off.</div>'; return; }
  $('tl-range').innerHTML = `<b>${esc(tlFmt(timeline.t0).replace(/^\w+, /, ''))} – ${esc(tlFmt(timeline.t1 - 1).replace(/^\w+, /, ''))}</b> · ${Math.round((timeline.t1 - timeline.t0) / DAY)} days · ${timeline.n} dated model${timeline.n === 1 ? '' : 's'}`;
  const rows = [];
  for (const r of manager.models.values()) {
    if (isEoS(r) || !(r.wanted || r.object3d?.visible) || !tlInScope(tlTrenchOf(r))) continue;
    const sp = tlSpanOfModel(r); if (!String(r.key || '').includes('/')) continue;
    rows.push({ key: String(r.key), o: sp?.o ?? null, c: sp?.c ?? null, rec: sp?.rec ?? null, by: sp?.by || null });
  }
  const seen = new Set(), d = (ms) => ms === null ? '–' : new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
  const list = rows.filter(x => !seen.has(x.key) && seen.add(x.key)).sort((a, b) => (a.o ?? Infinity) - (b.o ?? Infinity) || a.key.localeCompare(b.key, undefined, { numeric: true }));
  $('tl-list').innerHTML = list.length ? `<table class="cl-table"><tr><th>${T.Context}</th><th>Opened</th><th>Closed</th></tr>${list.map(x =>
    `<tr class="${x.o === null ? 'muted' : 'tl-go'}" data-t="${x.o ?? ''}"><td>${esc(x.key)}</td><td>${d(x.o)}</td><td${x.by ? ` class="tl-adj" title="Recorded closing: ${x.rec === null ? 'never closed' : d(x.rec - DAY)}. Ends here when ${T.context} ${esc(x.by)} below it was opened."` : ''}>${x.o === null ? 'no dates' : x.c === null ? 'still open' : x.by ? `${d(x.c)}*` : d(x.c - DAY)}</td></tr>`).join('')}</table>` : `<div class="muted">No ${T.context} models are switched on.</div>`;
  const nAdj = list.filter(x => x.by).length;
  if (nAdj) $('tl-list').insertAdjacentHTML('beforeend', `<div class="muted">* ${nAdj} ${nAdj === 1 ? T.context : T.contexts} ended earlier than recorded: when the ${T.context} below was opened (hover for the recorded date).</div>`);
  $('tl-list').querySelectorAll('.tl-go').forEach(tr => tr.onclick = () => { tlPlay(false); tlSet(+tr.dataset.t); });
}
async function openTimeline() {
  if (!project) { toast('Open a project first: the timeline plays the models of the project.'); return; }
  if (!manager.origin) { toast('Switch on a trench or some models first: the timeline plays what is shown.'); return; }
  if (timeline) { openPane('timeline'); renderTimelinePane(); return; }
  const layer = dbLayers.find(l => l.name === 'contexts' && ['opened', 'closed'].every(f => (l.fields || []).includes(f)))
    || dbLayers.find(l => ['opened', 'closed'].every(f => (l.fields || []).includes(f)));
  if (!layer) { toast(dbLayers.length ? `The timeline needs a database layer of ${T.contexts} with "opened" and "closed" date columns.` : `The timeline needs the database (${T.context} opening and closing dates).`); return; }
  setMsg(`Timeline: reading the ${T.contexts}' dates…`);
  let fc;
  try { fc = await api.features(layer.name, [], project.crs); } catch (e) { alertError(e); return; }
  const spans = new Map();
  for (const f of fc.features || []) {
    const p = f.properties || {}, key = p.model_key ?? (p.trench != null && p.identifier != null ? `${p.trench}/${p.identifier}` : null);
    if (!key) continue;
    const o = tlDate(p.opened), c0 = tlDate(p.closed);
    const c = c0 === null ? null : c0 + DAY;                                           // the closing day counts to its end
    spans.set(String(key).toUpperCase(), { o, c, rec: c, by: null });
  }
  timeline = { spans, t: 0, scope: '' };
  // stratigraphic relationships of the trenches shown (for "ends when the one below is opened")
  for (const t of new Set([...manager.models.values()].filter(r => r.wanted || r.object3d?.visible).map(tlTrenchOf).filter(Boolean)))
    if (!volRelCache.has(t)) { try { await volRelLoad(t); } catch { /* no relationships: model names only */ } }
  tlEffective();
  // what can be played: every trench with dated models switched on, and their areas / projects
  const shown = [...manager.models.values()].filter(r => !isEoS(r) && (r.wanted || r.object3d?.visible) && tlSpanOfModel(r)?.o != null);
  if (!shown.length) { timeline = null; toast(`None of the models switched on has an opening date for its ${T.context} in the database.`); setMsg(''); return; }
  const trenches = [...new Set(shown.map(tlTrenchOf))].filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const areas = [...new Set(trenches.map(t => dbTrenchInfo.get(t)?.area).filter(Boolean))].sort();
  $('tl-scope').innerHTML = `<option value="">Everything switched on (${trenches.length} trench${trenches.length === 1 ? '' : 'es'})</option>`
    + (areas.length > 1 || (areas.length === 1 && trenches.length > 1) ? `<optgroup label="Area">${areas.map(a => `<option value="a:${esc(a)}">${esc(a)}</option>`).join('')}</optgroup>` : '')
    + `<optgroup label="Trench">${trenches.map(t => `<option value="t:${esc(t)}">Trench ${esc(t)}</option>`).join('')}</optgroup>`;
  // several trenches on: start with the one the view looks at (the nearest to the view's centre)
  if (trenches.length > 1) {
    let best = null, bd = Infinity;
    for (const r of shown) { if (!r.object3d) continue; const d = r.focus.getCenter(new THREE.Vector3()).distanceTo(controls.target); if (d < bd) { bd = d; best = tlTrenchOf(r); } }
    if (best) timeline.scope = `t:${best}`;
  }
  $('tl-scope').value = timeline.scope;
  if (!tlSetRange()) { timeline = null; return; }
  $('time-bar').hidden = false; $('btn-time').classList.add('active');
  tlFeatDay = null; tlApply();
  openPane('timeline'); renderTimelinePane();
  const use = { length: timeline.n };
  const und = [...manager.models.values()].filter(r => !isEoS(r) && tlInScope(tlTrenchOf(r)) && (r.wanted || r.object3d?.visible) && r.key && String(r.key).includes('/') && !(tlSpanOfModel(r)?.o != null)).length;
  setMsg(`Timeline: ${use.length} dated ${T.context} model${use.length === 1 ? '' : 's'}${und ? `, ${und} without a date (hidden: tick Undated models to show them)` : ''}`);
}
/**
 * Effective closing times. Excavators sometimes close a context in the records days after it
 * was finished; its surface would then lie over the contexts below it while those are being
 * dug. A context cannot still be there once what lies under it is opened, so (option on) it
 * ends at the earliest opening of a context below it, when that is earlier than its recorded
 * closing, or when it was never closed. "Below" is taken from
 *   1. the model names: the model "1b2a" was taken when 1 was closed and 2 opened, so 1 ends
 *      when 2 is opened;
 *   2. else the stratigraphic relationships: the modelled contexts directly below it.
 * An opening on or before the context's own opening is ignored (it cannot end before it began).
 * The recorded date is kept (sp.rec) and shown in the pane next to the one used.
 */
function tlEffective() {
  const S = timeline.spans;
  for (const sp of S.values()) { sp.c = sp.rec; sp.by = null; }
  if (!$('tb-early').checked) return;
  const cut = (key, belowKey, how) => {
    const a = S.get(key), b = S.get(belowKey);
    if (!a || a.o === null || !b || b.o === null || b.o <= a.o) return;
    if (a.c === null || b.o < a.c) { a.c = b.o; a.by = `${belowKey.split('/').pop()} (${how})`; }
  };
  const vc = volContexts();
  for (const r of manager.models.values()) {              // 1. model names
    if (isEoS(r) || !String(r.key || '').includes('/')) continue;
    const [t, open] = String(r.key).split('*')[0].toUpperCase().split('/');
    const close = nameParam('{1}', r.name, project.naming, keyContext(r.group, folder?.name, r.dir));
    if (close && String(close) !== open) cut(`${t}/${String(close).toUpperCase()}`, `${t}/${open}`, 'model name');
  }
  for (const [t, m] of vc) {                              // 2. relationships
    const rel = volRelCache.get(t); if (!rel) continue;
    const modelled = new Set(m.keys()), T = String(t).toUpperCase();
    for (const e of m.values()) {
      const sp = S.get(`${T}/${String(e.context).toUpperCase()}`);
      if (!sp || sp.by) continue;                          // the model name already decided
      for (const c of volBelow(rel, modelled, e.context)) cut(`${T}/${String(e.context).toUpperCase()}`, `${T}/${String(c).toUpperCase()}`, 'relationships');
    }
  }
}
$('tb-early').onchange = () => { if (!timeline) return; tlPlay(false); const t = timeline.t; tlEffective(); tlSetRange(); tlSet(t); renderTimelinePane(); };
/** The slider's range: the dated contexts of the models switched on, within the chosen scope. */
function tlSetRange() {
  const use = [...manager.models.values()].filter(r => !isEoS(r) && (r.wanted || r.object3d?.visible) && tlInScope(tlTrenchOf(r))).map(r => tlSpanOfModel(r)).filter(sp => sp && sp.o !== null);
  if (!use.length) { toast(`No dated ${T.context} models there.`); return false; }
  const t0 = Math.min(...use.map(sp => sp.o)), t1 = Math.max(...use.map(sp => sp.c ?? sp.o + DAY));
  Object.assign(timeline, { t0, t1, t: t0, playing: false, n: use.length });
  const sl = $('tb-slider'); sl.min = 0; sl.max = (t1 - t0) / DAY; sl.step = Math.max(0.01, (t1 - t0) / DAY / 2000); sl.value = 0;
  $('tb-end').textContent = `${tlFmt(t0).replace(/^\w+, /, '')} – ${tlFmt(t1 - 1).replace(/^\w+, /, '')}`;
  return true;
}
$('tl-scope').onchange = (e) => {
  if (!timeline) return;
  tlPlay(false);
  const old = timeline.scope; timeline.scope = e.target.value;
  if (!tlSetRange()) { timeline.scope = old; e.target.value = old; tlSetRange(); }
  manager.setTimeFades(null); tlFeatDay = null; tlApply(); renderTimelinePane();
};
function closeTimeline() {
  if (!timeline) return;
  timeline = null; clearTimeout(tlFeatTimer); tlFeatTimer = null;
  manager.setTimeFades(null);
  $('time-bar').hidden = true; $('btn-time').classList.remove('active'); $('tb-play').textContent = '▶';
  if (currentPane === 'timeline') closePane();
  rebuildAllFeatures(); requestRender(); setMsg('Timeline closed');
}
function tlSet(ms) { timeline.t = Math.min(timeline.t1, Math.max(timeline.t0, ms)); $('tb-slider').value = (timeline.t - timeline.t0) / DAY; tlApply(); }
function tlPlay(on) {
  if (!timeline) return;
  timeline.playing = on; $('tb-play').textContent = on ? '❚❚' : '▶';
  if (!on) return;
  if (timeline.t >= timeline.t1 - 1) tlSet(timeline.t0);
  timeline.last = performance.now();
  const step = (now) => {
    if (!timeline?.playing) return;
    const dt = Math.min(0.25, (now - timeline.last) / 1000); timeline.last = now;
    tlSet(timeline.t + dt * +$('tb-speed').value * DAY);
    if (timeline.t >= timeline.t1 - 1) { tlPlay(false); return; }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
$('btn-time').onclick = openTimeline;
$('tb-close').onclick = closeTimeline;
$('tb-play').onclick = () => tlPlay(!timeline?.playing);
$('tb-slider').oninput = (e) => { if (!timeline) return; if (timeline.playing) tlPlay(false); timeline.t = timeline.t0 + +e.target.value * DAY; tlApply(); };
$('tl-stop').onclick = closeTimeline;
$('tb-settings').onclick = () => { openPane('timeline'); renderTimelinePane(); };
for (const id of ['tb-min', 'tb-eos', 'tb-undated', 'tb-after', 'tb-before']) $(id).onchange = () => { if (timeline) tlApply(false); };
$('tb-finds').onchange = () => { if (timeline) { tlFeatDay = null; tlApply(); } };
// (a model that finishes loading while the timeline is on is styled with its fade: _styleModel)

