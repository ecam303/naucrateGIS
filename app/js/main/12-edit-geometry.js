// ---------------------------------------------------------------------------
// Edit geometry (Edit tab): correct the vertices of a polygon (or line) of a database layer.
// The database is NOT written: each correction goes to project.geomEdits (the fix list),
// is drawn corrected in the viewer, and is exported as SQL / CSV to review and apply in
// the database. Which table / key / geometry column a layer's fix updates comes from
// [layers.<name>.edit] in config.toml. Coordinates are in the project CRS (the server
// reprojects); the SQL transforms back to the column's own SRID.
// ---------------------------------------------------------------------------
const geo = { q: null, f: null, coords: null, sel: -1, disp: [], obj: null, drag: null, hist: [] };
/** Remember the outline as it is now, so Undo can step back one edit at a time. */
function geoPush() {
  if (!geo.coords) return;
  const snap = { coords: JSON.parse(JSON.stringify(geo.coords)), disp: [...geo.disp] };
  const last = geo.hist[geo.hist.length - 1];
  if (last && JSON.stringify(last.coords) === JSON.stringify(snap.coords)) return;   // nothing changed since
  geo.hist.push(snap);
  if (geo.hist.length > 100) geo.hist.shift();
}
function geoUndoStep() {
  const h = geo.hist.pop();
  if (!h) { setMsg('Nothing to undo.'); return; }
  geo.coords = h.coords; geo.disp = h.disp; geo.sel = -1; geo.drag = null;
  drawGeo(); renderGeoPane();
}
const geomEdits = () => (project.geomEdits ||= []);
const editKeyOf = (q, f) => f.properties?.[layerDef(q.layer)?.edit?.key || 'uuid'];

/** Before drawing a layer: corrected geometries replace the database ones (and come back
 *  when their fix is removed from the list). */
function applyGeomEdits(q, rt) {
  const ed = layerDef(q.layer)?.edit;
  if (!ed || !rt?.features) return;
  const byKey = new Map(geomEdits().filter(e => e.layer === q.layer).map(e => [String(e.keyValue), e]));
  for (const f of rt.features) {
    const e = byKey.get(String(f.properties?.[ed.key]));
    if (e) { if (!f._origGeometry) f._origGeometry = f.geometry; f.geometry = e.after; }
    else if (f._origGeometry) { f.geometry = f._origGeometry; delete f._origGeometry; }
  }
}

/** The editable vertices of a geometry: [{ path: [ring indices], i }] without the closing
 *  vertex of polygon rings (it follows the first). */
/** The rings / lines of a geometry, each with its path (as geoVertices uses). */
function geoRings(g) {
  if (g.type === 'Polygon') return g.coordinates.map((r, ri) => ({ r, path: [ri] }));
  if (g.type === 'MultiPolygon') return g.coordinates.flatMap((p, pi) => p.map((r, ri) => ({ r, path: [pi, ri] })));
  if (g.type === 'LineString') return [{ r: g.coordinates, path: [] }];
  if (g.type === 'MultiLineString') return g.coordinates.map((r, li) => ({ r, path: [li] }));
  return [];
}
/** Do segments ab and cd cross (properly, in plan)? */
function segCross(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}
/** Number of pairs of non-neighbouring edges that cross, over all rings. */
function geoCrossings(g) {
  let n = 0;
  const closed = geoClosed(g);
  for (const { r } of geoRings(g)) {
    const m = closed ? r.length - 1 : r.length, E = closed ? m : m - 1;
    for (let i = 0; i < E; i++) for (let j = i + 2; j < E; j++) {
      if (closed && i === 0 && j === E - 1) continue;          // neighbours across the closing vertex
      if (segCross(r[i], r[(i + 1) % m], r[j], r[(j + 1) % m])) n++;
    }
  }
  return n;
}
/**
 * Reorder each ring's vertices so that no edges cross ("2-opt"): whenever edges (i, i+1) and
 * (j, j+1) cross, the run i+1..j is reversed, which swaps them for (i, j) and (i+1, j+1).
 * Each swap makes the outline strictly shorter, so it ends; no vertex moves, only the order.
 * This is the fix for a polygon digitised with two corners swapped (a bow-tie).
 */
function geoUntangle(g) {
  const closed = geoClosed(g);
  const verts = geoVertices(g);
  let fixed = 0, k0 = 0;
  for (const { r, path } of geoRings(g)) {
    const m = closed ? r.length - 1 : r.length;
    const start = verts.findIndex(v => v.path.join() === path.join());
    k0 = start < 0 ? k0 : start;
    const ord = [...Array(m).keys()];
    const pt = (i) => r[ord[i]];
    const E = closed ? m : m - 1;
    for (let pass = 0, again = true; again && pass < 200; pass++) {
      again = false;
      for (let i = 0; i < E && !again; i++) for (let j = i + 2; j < E; j++) {
        if (closed && i === 0 && j === E - 1) continue;
        if (segCross(pt(i), pt((i + 1) % m), pt(j), pt((j + 1) % m))) {
          ord.splice(i + 1, j - i, ...ord.slice(i + 1, j + 1).reverse());
          fixed++; again = true; break;
        }
      }
    }
    const pts = ord.map(i => r[i]), disp = ord.map(i => geo.disp[k0 + i]);
    pts.forEach((p, i) => { r[i] = p; geo.disp[k0 + i] = disp[i]; });
    if (closed) r[r.length - 1] = r[0].slice();
  }
  return fixed;
}

function geoVertices(g) {
  const out = [];
  const ring = (r, path, closed) => r.forEach((_, i) => { if (!(closed && i === r.length - 1 && r.length > 1)) out.push({ path, i }); });
  if (g.type === 'Polygon') g.coordinates.forEach((r, ri) => ring(r, [ri], true));
  else if (g.type === 'MultiPolygon') g.coordinates.forEach((p, pi) => p.forEach((r, ri) => ring(r, [pi, ri], true)));
  else if (g.type === 'LineString') ring(g.coordinates, [], false);
  else if (g.type === 'MultiLineString') g.coordinates.forEach((l, li) => ring(l, [li], false));
  return out;
}
const geoRing = (g, path) => path.reduce((a, k) => a[k], g.coordinates);
const geoClosed = (g) => /Polygon/.test(g.type);
function geoSetVertex(g, v, x, y, z) {
  const r = geoRing(g, v.path);
  r[v.i][0] = x; r[v.i][1] = y; if (z !== undefined && r[v.i].length > 2) r[v.i][2] = z;
  if (geoClosed(g) && v.i === 0) { r[r.length - 1] = r[0].slice(); }     // keep the ring closed
}

/** Vertices far from all the others: more than 10x the typical distance from the middle
 *  (and over 20 m), the mark of a mistyped coordinate (a missing decimal place). */
function geoSuspects(g) {
  const vs = geoVertices(g).map(v => geoRing(g, v.path)[v.i]);
  if (vs.length < 4) return new Set();
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const cx = med(vs.map(p => p[0])), cy = med(vs.map(p => p[1]));
  const d = vs.map(p => Math.hypot(p[0] - cx, p[1] - cy));
  const m = med(d) || 1;
  return new Set(d.map((x, i) => (x > Math.max(20, 10 * m) ? i : -1)).filter(i => i >= 0));
}

/** Choose the feature to edit (null = none). */
function geoSelect(q, f) {
  geo.q = q; geo.f = f; geo.sel = -1; geo.drag = null; geo.hist = [];
  geo.coords = f ? JSON.parse(JSON.stringify(f.geometry)) : null;
  // display height of each vertex: the height of the drawn (draped) outline there, so the
  // handles sit on the line you see
  geo.disp = [];
  if (f) {
    const rt = queryRuntime.get(q.id), o = manager.origin, s = rt?.segLocal;
    const verts = geoVertices(geo.coords);
    for (const v of verts) {
      const p = geoRing(geo.coords, v.path)[v.i];
      let best = Infinity, z = (p[2] || 0) - o[2];
      if (s) rt.segFeatures.forEach((sf, k) => {
        if (sf !== f) return;
        for (const j of [0, 3]) {
          const d = Math.hypot(s[k * 6 + j] - (p[0] - o[0]), s[k * 6 + j + 1] - (p[1] - o[1]));
          if (d < best) { best = d; z = s[k * 6 + j + 2]; }
        }
      });
      geo.disp.push(z);
    }
  }
  drawGeo();
  if (currentPane === 'geomedit') renderGeoPane();
}

const handleTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const x = c.getContext('2d'); x.beginPath(); x.arc(16, 16, 12, 0, Math.PI * 2);
  x.fillStyle = '#fff'; x.fill(); x.lineWidth = 4; x.strokeStyle = '#111'; x.stroke();
  return new THREE.CanvasTexture(c);
})();
/** Handles (one per vertex: white, selected yellow, suspect red) and the edited outline
 *  (orange), drawn over everything. */
function drawGeo() {
  if (geo.obj) { overlay.remove(geo.obj); geo.obj.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); geo.obj = null; }
  if (!geo.f || !manager.origin) return requestRender();
  const o = manager.origin, g = geo.coords, verts = geoVertices(g), bad = geoSuspects(g);
  const grp = new THREE.Group();
  const pos = [], col = [], c = new THREE.Color();
  verts.forEach((v, k) => {
    const p = geoRing(g, v.path)[v.i];
    pos.push(p[0] - o[0], p[1] - o[1], geo.disp[k] + 0.01);
    c.set(k === geo.sel ? '#f5d33b' : bad.has(k) ? '#ff2d2d' : '#ffffff'); col.push(c.r, c.g, c.b);
  });
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  pg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const pts = new THREE.Points(pg, new THREE.PointsMaterial({ size: 14, sizeAttenuation: false, map: handleTex, vertexColors: true,
    transparent: true, alphaTest: 0.3, depthTest: false }));
  pts.renderOrder = 999;
  grp.add(pts);
  // the outline as edited
  const seg = [];
  const rings = new Map();
  verts.forEach((v, k) => { const key = v.path.join('/'); if (!rings.has(key)) rings.set(key, []); rings.get(key).push(k); });
  for (const ks of rings.values()) {
    const n = ks.length, closed = geoClosed(g);
    for (let a = 0; a < (closed ? n : n - 1); a++) {
      const k1 = ks[a], k2 = ks[(a + 1) % n];
      seg.push(pos[k1 * 3], pos[k1 * 3 + 1], pos[k1 * 3 + 2], pos[k2 * 3], pos[k2 * 3 + 1], pos[k2 * 3 + 2]);
    }
  }
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
  const ln = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xff7a00, depthTest: false }));
  ln.renderOrder = 998; grp.add(ln);
  geo.obj = grp; geo.screen = pos;
  geoGizmo(grp, g, verts);
  overlay.add(grp);
  requestRender();
}

function geoLayers() { return project.queries.filter(q => q.mode === 'points' && layerDef(q.layer)?.edit); }
async function geoEnsureLoaded(q) {
  if (queryRuntime.get(q.id)?.features) return;
  q.visible = true;
  await runQuery(q);
  renderQueries();
}
function geoLabel(q, f) { return recordName(f.properties, q.name, f.id); }

function renderGeoPane() {
  if (!project) return;
  const qs = geoLayers();
  const sel = $('ge-layer');
  const cur = geo.q?.id || sel.value || qs[0]?.id || '';
  sel.innerHTML = qs.length ? qs.map(q => `<option value="${esc(q.id)}" ${q.id === cur ? 'selected' : ''}>${esc(q.name)}</option>`).join('')
                            : '<option value="">(no editable layer: add [layers.&lt;name&gt;.edit] in config.toml)</option>';
  geoSearch();
  // the chosen feature
  const box = $('ge-current'), vbox = $('ge-vertices');
  $('ge-actions').hidden = !geo.f;
  { const gz = $('ge-giz'); if (gz) { gz.hidden = !geo.f; if (geo.f) gz.innerHTML = geo.sel >= 0 ? 'The <b style="color:#ff7a00">orange arrow</b> raises or lowers the chosen vertex, the <b style="color:#e03131">red</b> and <b style="color:#9c36e0">purple</b> arrows slide it east-west and north-south. <button type="button" class="small-btn" id="ge-whole">Whole polygon</button> to raise, tilt or turn all of it.' : 'The <b style="color:#ff7a00">orange arrow</b> raises or lowers the whole polygon (click a vertex to move only that one); the <b style="color:#e03131">red arrow</b> slides it east or west, the <b style="color:#9c36e0">purple arrow</b> north or south. Drag a <b style="color:#2f8cff">blue dot</b> up or down to tilt it (one tilts along the polygon, one across it, so you can lay it on a slope), the <b style="color:#22b866">green dot</b> round the ring to turn it (Shift: 15° steps).'; $('ge-whole') && ($('ge-whole').onclick = () => { geo.sel = -1; drawGeo(); renderGeoPane(); }); } }
  if (!geo.f) { box.innerHTML = '<div class="muted small">No polygon chosen.</div>'; vbox.innerHTML = ''; }
  else {
    const ed = layerDef(geo.q.layer).edit;
    const blocked = ed.only_when && Object.entries(ed.only_when).some(([k, v]) => String(geo.f.properties?.[k]) !== String(v));
    const already = geomEdits().find(e => e.layer === geo.q.layer && String(e.keyValue) === String(editKeyOf(geo.q, geo.f)));
    box.innerHTML = `<b>${esc(geoLabel(geo.q, geo.f))}</b> <span class="muted">· ${esc(geo.q.name)} · ${esc(geo.coords.type)}</span>
      ${already ? '<div class="muted small">Already in the fix list: saving replaces that fix.</div>' : ''}
      ${blocked ? `<div class="error small">This record is drawn from other data (${esc(Object.entries(ed.only_when).map(([k, v]) => `${k} is not "${v}"`).join(', '))}): correct it on its source layer (e.g. its ${T.unit} polygons).</div>` : ''}`;
    $('ge-save').disabled = !!blocked;
    $('ge-save').title = blocked ? 'This record has no outline of its own: it is drawn from other records, so there is nothing here to correct. Choose its source layer at the top and correct it there.' : '';
    const g = geo.coords, verts = geoVertices(g), bad = geoSuspects(g), z3 = verts.some(v => geoRing(g, v.path)[v.i].length > 2);
    vbox.innerHTML = `<table class="al-table ge-table"><tr><th>#</th><th>E</th><th>N</th>${z3 ? '<th>Z</th>' : ''}<th></th></tr>` +
      verts.map((v, k) => { const p = geoRing(g, v.path)[v.i]; return `<tr class="${k === geo.sel ? 'active' : ''} ${bad.has(k) ? 'bad' : ''}" data-v="${k}">
        <td>${k + 1}${verts.length && v.path.length && k > 0 && verts[k - 1].path.join() !== v.path.join() ? ' ↳' : ''}</td>
        <td><input data-ax="0" value="${p[0].toFixed(3)}" inputmode="decimal"></td><td><input data-ax="1" value="${p[1].toFixed(3)}" inputmode="decimal"></td>
        ${z3 ? `<td><input data-ax="2" value="${(p[2] ?? 0).toFixed(3)}" inputmode="decimal"></td>` : ''}
        <td class="nowrap"><button class="small-btn" data-mv="${k}" data-d="-1" title="Move this vertex one place earlier in the order">↑</button><button class="small-btn" data-mv="${k}" data-d="1" title="Move this vertex one place later in the order">↓</button><button class="small-btn" data-ins="${k}" title="Add a vertex after this one (half-way to the next)">+</button><button class="small-btn" data-del="${k}" title="Delete this vertex">×</button></td></tr>`; }).join('') + '</table>' +
      (bad.size ? `<div class="error small">${bad.size} vertex${bad.size > 1 ? 'es are' : ' is'} far from the others (red): check for a missing decimal place.</div>` : '') +
      (geoCrossings(g) ? `<div class="error small">${geoCrossings(g)} pair(s) of edges cross (an "X" / bow-tie): the vertices are in the wrong order. Use ↑ ↓ to move a vertex, or <b>Untangle crossing edges</b>.</div>` : '');
    vbox.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => {
      const k = +b.dataset.mv, v = verts[k], r = geoRing(g, v.path);
      const closed = geoClosed(g), n = closed ? r.length - 1 : r.length;
      let j = v.i + +b.dataset.d;
      if (closed) j = (j + n) % n; else if (j < 0 || j >= n) return;
      geoPush();
      [r[v.i], r[j]] = [r[j], r[v.i]];
      if (closed) r[r.length - 1] = r[0].slice();
      const kj = k - v.i + j;                          // same ring: display rows are in ring order
      [geo.disp[k], geo.disp[kj]] = [geo.disp[kj], geo.disp[k]];
      geo.sel = kj; drawGeo(); renderGeoPane();
    });
    vbox.querySelectorAll('tr[data-v]').forEach(tr => {
      const k = +tr.dataset.v, v = verts[k];
      tr.onclick = (e) => { if (e.target.tagName !== 'BUTTON') { geo.sel = k; drawGeo(); tr.parentElement.querySelectorAll('tr').forEach(x => x.classList.toggle('active', x === tr)); } };
      tr.querySelectorAll('input[data-ax]').forEach(inp => inp.onchange = () => {
        const val = +String(inp.value).replace(',', '.');
        // redraw the table after this event (rewriting it while the box still has focus
        // would fire a second change on the removed box)
        if (!Number.isFinite(val)) return setTimeout(renderGeoPane);
        const p = geoRing(g, v.path)[v.i].slice(), ax = +inp.dataset.ax, was = p[ax];
        if (val === was) return;                      // the same number again: nothing to do, and no empty step for Undo
        p[ax] = val;
        geoPush();
        geoSetVertex(g, v, p[0], p[1], p[2]);
        // A typed height moves the handle too. The handle is drawn at the height of the
        // outline as you see it (geo.disp), which is not always the stored Z, so it is moved
        // by the difference typed; a vertex that had no Z yet goes to the typed height.
        if (ax === 2) geo.disp[k] = Number.isFinite(was) ? geo.disp[k] + (val - was) : val - manager.origin[2];
        drawGeo(); setTimeout(renderGeoPane);
      });
    });
    vbox.querySelectorAll('[data-ins]').forEach(b => b.onclick = () => {
      const k = +b.dataset.ins, v = verts[k], r = geoRing(g, v.path);
      const n = geoClosed(g) ? r.length - 1 : r.length;
      const a = r[v.i], c = r[(v.i + 1) % n];
      if (!geoClosed(g) && v.i === n - 1) return;
      geoPush();
      r.splice(v.i + 1, 0, a.map((x, j) => (x + (c[j] ?? x)) / 2));
      geo.disp.splice(k + 1, 0, (geo.disp[k] + geo.disp[(k + 1) % geo.disp.length]) / 2);
      geo.sel = k + 1; drawGeo(); renderGeoPane();
    });
    vbox.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
      const k = +b.dataset.del, v = verts[k], r = geoRing(g, v.path);
      const n = geoClosed(g) ? r.length - 1 : r.length;
      if (n <= (geoClosed(g) ? 3 : 2)) { setMsg('A ring needs at least 3 vertices (a line 2).'); return; }
      geoPush();
      r.splice(v.i, 1);
      if (geoClosed(g)) r[r.length - 1] = r[0].slice();
      geo.disp.splice(k, 1); geo.sel = -1; drawGeo(); renderGeoPane();
    });
  }
  renderGeoList();
}

/** Search the chosen layer's records by their label (context / ASU number…). */
async function geoSearch() {
  const q = project.queries.find(x => x.id === $('ge-layer').value);
  const res = $('ge-results');
  if (!q) { res.innerHTML = ''; return; }
  await geoEnsureLoaded(q);
  const rt = queryRuntime.get(q.id);
  const term = $('ge-search').value.trim().toLowerCase();
  const items = (rt?.features || []).filter(f => /Polygon|LineString/.test(f.geometry?.type || ''))
    .map((f, i) => ({ f, i, label: geoLabel(q, f) }))
    .filter(x => !term || x.label.toLowerCase().includes(term) || JSON.stringify(Object.values(x.f.properties || {})).toLowerCase().includes(term))
    .slice(0, 200);
  res.innerHTML = items.map(x => `<option value="${x.i}" ${x.f === geo.f ? 'selected' : ''}>${esc(x.label)}${x.f._origGeometry ? ' ✎' : ''}</option>`).join('');
}
$('ge-layer').onchange = () => { geoSelect(null); renderGeoPane(); };
$('ge-search').oninput = () => geoSearch();
$('ge-results').onchange = () => {
  const q = project.queries.find(x => x.id === $('ge-layer').value), rt = q && queryRuntime.get(q.id);
  const f = rt?.features[+$('ge-results').value];
  if (!f) return;
  geoSelect(q, f);
  const box = new THREE.Box3();
  for (const v of geoVertices(geo.coords)) { const p = geoRing(geo.coords, v.path)[v.i]; box.expandByPoint(new THREE.Vector3(p[0] - manager.origin[0], p[1] - manager.origin[1], geo.disp[0] ?? 0)); }
  if (!box.isEmpty()) zoomToBox(box.expandByScalar(0.5));
};
$('ge-reset').onclick = () => { if (geo.f) geoSelect(geo.q, geo.f); };
$('ge-undo').onclick = () => geoUndoStep();
document.addEventListener('keydown', (e) => {
  if (tool !== 'geomedit' || !geo.f || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.shiftKey) return;
  e.preventDefault(); geoUndoStep();
});
$('ge-untangle').onclick = () => {
  if (!geo.f) return;
  const before = geoCrossings(geo.coords);
  if (!before) { setMsg('No crossing edges in this outline.'); return; }
  geoPush();
  geoUntangle(geo.coords);
  const after = geoCrossings(geo.coords);
  geo.sel = -1; drawGeo(); renderGeoPane();
  setMsg(after ? `Untangled ${before - after} of ${before} crossings; check the rest by hand (↑ ↓).` : `Untangled: the vertices are reordered and no edges cross now. Check it, then Add to fix list.`);
};
$('ge-save').onclick = () => {
  if (!geo.f) return;
  const q = geo.q, ed = layerDef(q.layer).edit, keyValue = editKeyOf(q, geo.f);
  if (keyValue === undefined || keyValue === null) { setMsg(`No ${ed.key} on this record: cannot be written to the fix list.`); return; }
  const list = geomEdits().filter(e => !(e.layer === q.layer && String(e.keyValue) === String(keyValue)));
  list.push({ id: crypto.randomUUID?.() || String(Date.now()), layer: q.layer, layerLabel: q.name, label: geoLabel(q, geo.f),
              table: ed.table, keyCol: ed.key, geomCol: ed.geom, keyValue,
              before: geo.f._origGeometry || geo.f.geometry, after: geo.coords, note: $('ge-note').value.trim(),
              crs: project.settings?.crs || 32635, at: new Date().toISOString() });
  project.geomEdits = list;
  logChange('geometry fix', `${geoLabel(q, geo.f)} (${q.layer})${$('ge-note').value.trim() ? `: ${$('ge-note').value.trim()}` : ''}`);
  $('ge-note').value = '';
  markDirty();
  const f = geo.f;
  geoSelect(null);
  buildFeatures(q);
  renderGeoPane();
  setMsg(`Added to the fix list: ${geoLabel(q, f)}`);
};

function renderGeoList() {
  const list = geomEdits();
  $('ge-count').textContent = list.length ? `(${list.length})` : '';
  $('ge-sql').disabled = $('ge-csv').disabled = !list.length;
  $('ge-list').innerHTML = list.length ? list.map((e, i) => `<div class="ge-fix">
      <b>${i + 1}. ${esc(e.label)}</b> <span class="muted">· ${esc(e.layerLabel || e.layer)} → ${esc(e.table)}</span>
      ${e.note ? `<div>${esc(e.note)}</div>` : ''}
      <div class="muted">${new Date(e.at).toLocaleString()} · ${geoVertices(e.after).length} vertices (was ${geoVertices(e.before).length})
        <button class="small-btn" data-geo-undo="${i}" title="Remove this fix: the polygon is drawn as in the database again">Remove fix</button></div></div>`).join('')
    : '<div class="muted">No corrections yet.</div>';
  $('ge-list').querySelectorAll('[data-geo-undo]').forEach(b => b.onclick = () => {
    const e = list[+b.dataset.geoUndo];
    project.geomEdits = list.filter(x => x !== e);
    markDirty();
    for (const q of project.queries.filter(x => x.layer === e.layer)) buildFeatures(q);
    renderGeoPane();
  });
}

// --- export: SQL to review and run in the database, and the same as CSV
function geomWKT(g) {
  const pt = (p) => p.map(v => String(+(+v).toFixed(6))).join(' ');
  const ring = (r) => `(${r.map(pt).join(', ')})`;
  const z = (() => { let d = 2; flatten(g, p => { if (p.length > 2) d = 3; }, l => { if (l.some(p => p.length > 2)) d = 3; }); return d === 3 ? ' Z' : ''; })();
  switch (g.type) {
    case 'Polygon': return `POLYGON${z} (${g.coordinates.map(ring).join(', ')})`;
    case 'MultiPolygon': return `MULTIPOLYGON${z} (${g.coordinates.map(p => `(${p.map(ring).join(', ')})`).join(', ')})`;
    case 'LineString': return `LINESTRING${z} ${ring(g.coordinates)}`;
    case 'MultiLineString': return `MULTILINESTRING${z} (${g.coordinates.map(ring).join(', ')})`;
    default: return '';
  }
}
const sqlStr = (v) => `'${String(v).replace(/'/g, "''")}'`;
const sqlId = (name) => String(name).split('.').map(p => /^[a-z_][a-z0-9_]*$/.test(p) ? p : `"${p.replace(/"/g, '""')}"`).join('.');
function geomFixSQL() {
  const list = geomEdits();
  const lines = [
    `-- web3dgis fix list: ${list.length} geometry correction(s) from project "${project.name}", ${new Date().toISOString().slice(0, 10)}`,
    '-- Review each statement before running it. It runs as ONE transaction: if any statement fails, nothing changes.',
    '-- Coordinates are in the viewer\'s CRS (EPSG:' + (list[0]?.crs || 32635) + '); a column stored in another SRID is transformed back,',
    '-- a column with SRID 0 (no CRS) keeps the coordinates as they are. Multi-geometries stay multi.',
    '-- Each statement should report UPDATE 1.',
    '', 'BEGIN;', ''];
  list.forEach((e, i) => {
    const t = sqlId(e.table), gcol = sqlId(e.geomCol), kcol = sqlId(e.keyCol), crs = +e.crs || 32635;
    lines.push(`-- ${i + 1}. ${e.label} (${e.layerLabel || e.layer})${e.note ? ': ' + e.note.replace(/\n/g, ' ') : ''}  [edited ${e.at.slice(0, 16).replace('T', ' ')}]`);
    lines.push(`--    before: ${geomWKT(e.before)}`);
    lines.push(`UPDATE ${t} AS t SET ${gcol} = CASE WHEN ST_SRID(t.${gcol}) IN (0, ${crs})`);
    lines.push(`    THEN ST_SetSRID(CASE WHEN GeometryType(t.${gcol}) LIKE 'MULTI%' THEN ST_Multi(g.x) ELSE g.x END, ST_SRID(t.${gcol}))`);
    lines.push(`    ELSE ST_Transform(ST_SetSRID(CASE WHEN GeometryType(t.${gcol}) LIKE 'MULTI%' THEN ST_Multi(g.x) ELSE g.x END, ${crs}), ST_SRID(t.${gcol})) END`);
    lines.push(`FROM (SELECT ST_GeomFromText(${sqlStr(geomWKT(e.after))}) AS x) g`);
    lines.push(`WHERE t.${kcol}::text = ${sqlStr(e.keyValue)};`, '');
  });
  lines.push('COMMIT;', '');
  return lines.join('\n');
}
function geomFixCSV() {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['n', 'layer', 'record', 'table', 'key_column', 'key_value', 'note', 'edited_at', 'crs', 'before_wkt', 'after_wkt']];
  geomEdits().forEach((e, i) => rows.push([i + 1, e.layer, e.label, e.table, e.keyCol, e.keyValue, e.note, e.at, e.crs, geomWKT(e.before), geomWKT(e.after)]));
  return rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`Downloaded ${name}`);
}
const fixName = (ext) => `${(project.name || 'project').replace(/[^\w-]+/g, '_')}_geometry_fixes_${new Date().toISOString().slice(0, 10)}.${ext}`;
$('ge-sql').onclick = () => download(fixName('sql'), geomFixSQL(), 'application/sql');
$('ge-csv').onclick = () => download(fixName('csv'), '﻿' + geomFixCSV(), 'text/csv');

// ---- Raise / tilt / rotate gizmo of the outline being edited -------------------------------------------------------------
// Orange arrow: drag up or down to raise or lower the whole polygon (or only the chosen vertex when one is chosen in the table or on the map).
// Blue handles (whole polygon): drag one up or down to tilt the polygon about the other horizontal axis through its middle.
// Green ring handle: drag round the middle to turn the polygon in plan. A vertex that has no height yet (drawn on the models) gets the
// height it is drawn at, plus the change, so the outline then carries real heights (Z) that the SQL fix list writes.
const GIZ_COL = { arrow: 0xff7a00, tilt: 0x2f8cff, rot: 0x22b866, east: 0xe03131, north: 0x9c36e0 };
function geoGizmo(grp, g, verts) {
  geo.giz = null;
  if (!verts.length) return;
  const o = manager.origin, P = verts.map((v, k) => { const p = geoRing(g, v.path)[v.i]; return [p[0] - o[0], p[1] - o[1], geo.disp[k]]; });
  const n = P.length, cx = P.reduce((a, p) => a + p[0], 0) / n, cy = P.reduce((a, p) => a + p[1], 0) / n;
  const vertexMode = geo.sel >= 0 && geo.sel < n;
  const base = vertexMode ? new THREE.Vector3(P[geo.sel][0], P[geo.sel][1], P[geo.sel][2] + 0.01) : new THREE.Vector3(cx, cy, Math.max(...P.map(p => p[2])) + 0.01);
  const dist = camera.isOrthographicCamera ? (camera.top - camera.bottom) / camera.zoom * 2.2 : camera.position.distanceTo(base);
  const s = Math.max(0.01, dist * (camera.isOrthographicCamera ? 0.07 : 0.16));
  const mk = (col) => new THREE.MeshBasicMaterial({ color: col, depthTest: false, transparent: true });
  const add = (obj) => { obj.renderOrder = 1001; obj.traverse(x => { x.renderOrder = 1001; }); grp.add(obj); return obj; };
  const arrow = new THREE.Group(), ma = mk(GIZ_COL.arrow);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.75, 8), ma); shaft.rotation.x = Math.PI / 2; shaft.position.z = 0.375;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.25, 12), ma); head.rotation.x = Math.PI / 2; head.position.z = 0.875;
  const down = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.16, 12), ma); down.rotation.x = -Math.PI / 2; down.position.z = -0.08;
  arrow.add(shaft, head, down); arrow.position.copy(base); arrow.scale.setScalar(s); add(arrow);
  // two flat double-headed arrows through the same point: red = east-west, purple = north-south. Drag along one to slide the whole
  // polygon (or only the chosen vertex) that way, without turning or tilting it.
  const flat = (axis, col) => {
    const f = new THREE.Group(), m = mk(col), horiz = axis === 'x';
    const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.5, 8), m); if (horiz) sh.rotation.z = Math.PI / 2;
    const h1 = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.22, 12), m), h2 = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.22, 12), m);
    if (horiz) { h1.rotation.z = -Math.PI / 2; h1.position.x = 0.86; h2.rotation.z = Math.PI / 2; h2.position.x = -0.86; }
    else { h1.position.y = 0.86; h2.rotation.x = Math.PI; h2.position.y = -0.86; }
    f.add(sh, h1, h2); f.position.copy(base); f.scale.setScalar(s); add(f);
  };
  flat('x', GIZ_COL.east); flat('y', GIZ_COL.north);
  const HL = 0.97 * s, hE = [base.clone().add(new THREE.Vector3(-HL, 0, 0)), base.clone().add(new THREE.Vector3(HL, 0, 0))], hN = [base.clone().add(new THREE.Vector3(0, -HL, 0)), base.clone().add(new THREE.Vector3(0, HL, 0))];
  geo.giz = { base, len: s, vertexMode, cx, cy, zc: base.z, s, hE, hN };
  if (vertexMode) return;
  // the tilt axes follow the polygon: the direction of its long side (the rotated rectangle of least area round the vertices), and across it
  let th = 0, best = Infinity;
  for (let a = 0; a < 180; a++) {
    const t = a * Math.PI / 180, c1 = Math.cos(t), s1 = Math.sin(t); let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of P) { const x = (p[0] - cx) * c1 + (p[1] - cy) * s1, y = -(p[0] - cx) * s1 + (p[1] - cy) * c1; u0 = Math.min(u0, x); u1 = Math.max(u1, x); v0 = Math.min(v0, y); v1 = Math.max(v1, y); }
    const area = (u1 - u0) * (v1 - v0);
    if (area < best - 1e-9) { best = area; th = t; }
  }
  let hu = 0, hv = 0; for (const p of P) { hu = Math.max(hu, Math.abs((p[0] - cx) * Math.cos(th) + (p[1] - cy) * Math.sin(th))); hv = Math.max(hv, Math.abs(-(p[0] - cx) * Math.sin(th) + (p[1] - cy) * Math.cos(th))); }
  if (hv > hu) { th += Math.PI / 2; [hu, hv] = [hv, hu]; }           // u is always the long direction
  const ux = Math.cos(th), uy = Math.sin(th), vx = -uy, vy = ux;
  const ext = Math.max(...P.map(p => Math.hypot(p[0] - cx, p[1] - cy))), R = Math.max(ext * 0.9, s * 0.7), z = base.z, Ru = Math.max(hu * 1.1, s * 0.6), Rv = Math.max(hv * 1.1, s * 0.6);
  const dot = (pos, col, r) => { const mesh = new THREE.Mesh(new THREE.SphereGeometry(r * s, 12, 8), mk(col)); mesh.position.copy(pos); add(mesh); };
  const line = (a, b, col) => { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: col, depthTest: false })); add(l); };
  const c0 = new THREE.Vector3(cx, cy, z), tU = new THREE.Vector3(cx + ux * Ru, cy + uy * Ru, z), tV = new THREE.Vector3(cx + vx * Rv, cy + vy * Rv, z);
  line(c0, tU, GIZ_COL.tilt); line(c0, tV, GIZ_COL.tilt); dot(tU, GIZ_COL.tilt, 0.07); dot(tV, GIZ_COL.tilt, 0.07);
  const RR = R * 1.25, ring = []; for (let i = 0; i <= 64; i++) ring.push(new THREE.Vector3(cx + RR * Math.cos(i / 64 * Math.PI * 2), cy + RR * Math.sin(i / 64 * Math.PI * 2), z));
  add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring), new THREE.LineBasicMaterial({ color: GIZ_COL.rot, depthTest: false })));
  const rot = new THREE.Vector3(cx + RR * Math.cos(Math.PI / 4), cy + RR * Math.sin(Math.PI / 4), z); dot(rot, GIZ_COL.rot, 0.08);
  Object.assign(geo.giz, { R, RR, tU, tV, rot, c0, u: [ux, uy], v: [vx, vy], Ru, Rv });
}
controls.addEventListener('change', () => { if (geo.f && tool === 'geomedit' && !geo.drag) drawGeo(); });
const geoScr = (v) => { const r = canvas.getBoundingClientRect(), q = v.clone().project(camera); return [(q.x + 1) / 2 * r.width, (1 - q.y) / 2 * r.height]; };
/** Which gizmo part is under the pointer: 'arrow' | 'tiltE' | 'tiltN' | 'rot' | null. */
function geoGizmoAt(e) {
  const G = geo.giz; if (!G) return null;
  const r = canvas.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
  const [x0, y0] = geoScr(G.base), [x1, y1] = geoScr(G.base.clone().add(new THREE.Vector3(0, 0, G.len))), dx = x1 - x0, dy = y1 - y0, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / l)) : 0;
  const dArrow = Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
  // the flat arrows: nearest of the three arrows wins where they meet at the middle
  const segD = ([a, b]) => { const [ax, ay] = geoScr(a), [bx, by] = geoScr(b), ex = bx - ax, ey = by - ay, ll = ex * ex + ey * ey, u = ll ? Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / ll)) : 0; return Math.hypot(px - (ax + u * ex), py - (ay + u * ey)); };
  const dE = segD(G.hE), dN = segD(G.hN), dm = Math.min(dArrow, dE, dN);
  if (dm <= 11) return dm === dArrow ? 'arrow' : dm === dE ? 'moveE' : 'moveN';
  for (const [name, v] of [['tiltU', G.tU], ['tiltV', G.tV], ['rot', G.rot]]) if (v) { const [x, y] = geoScr(v); if (Math.hypot(px - x, py - y) <= 12) return name; }
  return null;
}
/** Height along the vertical line through `a` nearest to the mouse ray. */
function geoVertT(e, a) {
  const r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera);
  const d = ray.ray.direction, w0 = ray.ray.origin.clone().sub(a), b = d.z, den = 1 - b * b;
  return den < 1e-4 ? null : (w0.z - b * d.dot(w0)) / den;
}
/** The outline as it was when the drag began, with the absolute height of every vertex (its own Z, or the height it is drawn at). */
function geoSnapshot() {
  const o = manager.origin, verts = geoVertices(geo.coords);
  return { coords: JSON.parse(JSON.stringify(geo.coords)), disp: [...geo.disp], base: verts.map((v, k) => { const p = geoRing(geo.coords, v.path)[v.i]; return (p.length > 2 && p[2]) ? p[2] : geo.disp[k] + o[2]; }), had3: verts.some(v => geoRing(geo.coords, v.path)[v.i].length > 2) };
}
function geoApplyZ(snap, dzOf, label) {
  const o = manager.origin, g = JSON.parse(JSON.stringify(snap.coords)), verts = geoVertices(g);
  verts.forEach((v, k) => {
    const dz = dzOf(k, geoRing(g, v.path)[v.i]); if (dz === null) return;
    const r = geoRing(g, v.path); r[v.i][2] = snap.base[k] + dz;
    if (geoClosed(g) && v.i === 0) r[r.length - 1] = r[0].slice();
  });
  geo.coords = g; geo.disp = snap.disp.map((z, k) => z + (dzOf(k, geoRing(g, verts[k].path)[verts[k].i]) ?? 0));
  const el = $('ge-giz'); if (el) { el.hidden = false; el.textContent = label + (snap.had3 ? '' : ' (this outline has no heights yet: it now gets Z values)'); }
}
/** Where the mouse ray meets the horizontal plane at height z (local scene coordinates). */
function geoPlanePoint(e, z) {
  const r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera);
  return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), new THREE.Vector3());
}
function geoGizmoStart(e, part) {
  const snap = geoSnapshot(), G = geo.giz, o = manager.origin;
  geoPush();
  if (part === 'rot') {
    const hit = new THREE.Raycaster(); const r = canvas.getBoundingClientRect(); hit.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera);
    const p = hit.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -G.zc), new THREE.Vector3()); if (!p) return false;
    geo.drag = { part, snap, a0: Math.atan2(p.y - G.cy, p.x - G.cx), cx: G.cx, cy: G.cy, zc: G.zc };
  } else if (part === 'moveE' || part === 'moveN') {
    const p0 = geoPlanePoint(e, G.zc); if (!p0) return false;
    geo.drag = { part, snap, p0, axis: part === 'moveE' ? [1, 0] : [0, 1], k: G.vertexMode ? geo.sel : -1 };
  } else {
    const anchor = part === 'arrow' ? G.base.clone() : (part === 'tiltU' ? G.tU : G.tV).clone(), t0 = geoVertT(e, anchor); if (t0 === null) return false;
    geo.drag = { part, snap, anchor, t0, R: part === 'tiltU' ? G.Ru : G.Rv, dir: part === 'tiltU' ? G.u : G.v, cx: G.cx, cy: G.cy, k: G.vertexMode ? geo.sel : -1, o };
  }
  geo.drag.gizmo = true; controls.enabled = false; try { canvas.setPointerCapture(e.pointerId); } catch { /* */ }
  return true;
}
function geoGizmoMove(e) {
  const d = geo.drag, o = manager.origin, fmt = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)} m`;
  if (d.part === 'rot') {
    const r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera);
    const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -d.zc), new THREE.Vector3()); if (!p) return;
    let da = Math.atan2(p.y - d.cy, p.x - d.cx) - d.a0; if (e.shiftKey) da = Math.round(da / (Math.PI / 12)) * (Math.PI / 12);     // Shift: steps of 15°
    const g = JSON.parse(JSON.stringify(d.snap.coords)), verts = geoVertices(g), cs = Math.cos(da), sn = Math.sin(da), ax = d.cx + o[0], ay = d.cy + o[1];
    for (const v of verts) { const pt = geoRing(g, v.path)[v.i], x = pt[0] - ax, y = pt[1] - ay; pt[0] = ax + x * cs - y * sn; pt[1] = ay + x * sn + y * cs; }
    for (const rg of new Set(verts.map(v => v.path.join('/')))) { if (!geoClosed(g)) continue; const v = verts.find(x => x.path.join('/') === rg), r0 = geoRing(g, v.path); r0[r0.length - 1] = r0[0].slice(); }
    geo.coords = g; const el = $('ge-giz'); if (el) { el.hidden = false; el.textContent = `Turned by ${(da * 180 / Math.PI).toFixed(1)}° (Shift: 15° steps)`; }
  } else if (d.part === 'moveE' || d.part === 'moveN') {
    const p = geoPlanePoint(e, geo.giz ? geo.giz.zc : 0); if (!p) return;
    const t = Math.round(((p.x - d.p0.x) * d.axis[0] + (p.y - d.p0.y) * d.axis[1]) * 100) / 100, dx = t * d.axis[0], dy = t * d.axis[1];
    const g = JSON.parse(JSON.stringify(d.snap.coords)), verts = geoVertices(g);
    if (d.k >= 0) { const v = verts[d.k], pt = geoRing(g, v.path)[v.i]; geoSetVertex(g, v, pt[0] + dx, pt[1] + dy); }
    else {
      for (const v of verts) { const pt = geoRing(g, v.path)[v.i]; pt[0] += dx; pt[1] += dy; }
      if (geoClosed(g)) for (const rg of new Set(verts.map(v => v.path.join('/')))) { const v = verts.find(x => x.path.join('/') === rg), r0 = geoRing(g, v.path); r0[r0.length - 1] = r0[0].slice(); }
    }
    geo.coords = g;
    const el = $('ge-giz'); if (el) { el.hidden = false; el.textContent = `${d.k >= 0 ? `Vertex ${d.k + 1}` : 'Polygon'} moved ${Math.abs(t).toFixed(2)} m ${d.part === 'moveE' ? (t >= 0 ? 'east' : 'west') : (t >= 0 ? 'north' : 'south')}`; }
  } else {
    const t = geoVertT(e, d.anchor); if (t === null) return;
    const dz = Math.round((t - d.t0) * 100) / 100;
    if (d.part === 'arrow') {
      if (d.k >= 0) geoApplyZ(d.snap, (k) => k === d.k ? dz : null, `Vertex ${d.k + 1} ${dz >= 0 ? 'raised' : 'lowered'} by ${Math.abs(dz).toFixed(2)} m`);
      else geoApplyZ(d.snap, () => dz, `Polygon ${dz >= 0 ? 'raised' : 'lowered'} by ${Math.abs(dz).toFixed(2)} m`);
    } else {
      const slope = dz / d.R, ax = d.cx + o[0], ay = d.cy + o[1], along = d.part === 'tiltU';
      geoApplyZ(d.snap, (k, p) => slope * ((p[0] - ax) * d.dir[0] + (p[1] - ay) * d.dir[1]), `Tilted ${along ? 'along the polygon (its long side)' : 'across the polygon'}: ${fmt(dz)} over ${d.R.toFixed(2)} m (${(Math.atan(slope) * 180 / Math.PI).toFixed(1)}° slope)`);
    }
  }
  d.moved = true; drawGeo();
}

// --- dragging a handle: moves the vertex level (in the horizontal plane at its height)
canvas.addEventListener('pointerdown', (e) => {
  if (tool !== 'geomedit' || !geo.f || e.button !== 0 || !geo.screen) return;
  const part = geoGizmoAt(e);                                      // the raise arrow, tilt handles or rotate handle first
  if (part) { e.stopImmediatePropagation(); e.preventDefault(); if (geoGizmoStart(e, part)) { drawGeo(); } return; }
  const r = canvas.getBoundingClientRect(), v = new THREE.Vector3();
  let best = -1, bd = 10;
  for (let k = 0; k < geo.screen.length / 3; k++) {
    v.set(geo.screen[k * 3], geo.screen[k * 3 + 1], geo.screen[k * 3 + 2]).project(camera);
    const d = Math.hypot((v.x + 1) / 2 * r.width - (e.clientX - r.left), (1 - v.y) / 2 * r.height - (e.clientY - r.top));
    if (d < bd) { bd = d; best = k; }
  }
  if (best < 0) return;
  e.stopImmediatePropagation(); e.preventDefault();      // not an orbit, not a click
  geoPush();
  geo.sel = best; geo.drag = { k: best, z: geo.disp[best] };
  controls.enabled = false;
  canvas.setPointerCapture(e.pointerId);
  drawGeo();
}, true);
canvas.addEventListener('pointermove', (e) => {
  if (!geo.drag) return;
  if (geo.drag.gizmo) { e.stopImmediatePropagation(); geoGizmoMove(e); return; }
  const r = canvas.getBoundingClientRect();
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera);
  const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -geo.drag.z), new THREE.Vector3());
  if (!hit) return;
  const verts = geoVertices(geo.coords), o = manager.origin;
  geoSetVertex(geo.coords, verts[geo.drag.k], hit.x + o[0], hit.y + o[1]);
  drawGeo();
}, true);
canvas.addEventListener('pointerup', (e) => {
  if (!geo.drag) return;
  e.stopImmediatePropagation();
  const wasGizmo = geo.drag.gizmo; geo.drag = null; controls.enabled = true;
  try { canvas.releasePointerCapture(e.pointerId); } catch {}
  if (wasGizmo) drawGeo();
  renderGeoPane();
}, true);

