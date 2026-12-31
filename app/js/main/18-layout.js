// ---------------------------------------------------------------------------
// Print layouts (Project → Layout): the editor dialog. Drawing and geometry are in layout.js;
// here: the map render, the legend content, mouse editing, properties, export. Layouts are
// saved in project.layouts.
// ---------------------------------------------------------------------------
const layoutLogos = profile.logos.map(lg => { const i = new Image(); i.src = lg.src; return i; });   // the installation's logos ([profile] logos), none in the plain version
const imgCache = new Map();
function imageEl(src) {
  if (!imgCache.has(src)) { const i = new Image(); i.onload = () => { if ($('layout-dlg').open) ldDraw(); }; i.src = src; imgCache.set(src, i); }
  return imgCache.get(src);
}
/** Legend of what is shown: database layers with their visible classes, the analyses (bulk
 *  finds, volume solids layers, the Volume tool's result, find density), the section, DEMs. */
function layoutLegend() {
  const out = [];
  for (const q of project?.queries || []) {
    const rt = queryRuntime.get(q.id);
    if (!q.visible || q.mode !== 'points' || !rt?.features?.length) continue;
    const st = styleOf(q), title = q.name || layerDef(q.layer)?.label || q.layer;
    if (st.mode === 'single' || !st.classes.length) out.push({ title, items: [{ color: st.color || q.color, label: title }] });
    else {
      const items = st.classes.filter(c => c.visible).slice(0, 30).map(c => ({ color: c.color, image: c.image ? imageEl(c.image) : null, label: String(c.label) }));
      if (items.length) out.push({ title: `${title}${st.field ? ` (${st.field})` : ''}`, items });
    }
  }
  // Analyses: bulk finds (graduated classes, or one colour per category)
  for (const b of project?.bulk || []) {
    const rt = bulkRuntime.get(b.id);
    if (!b.visible || !rt?.legend?.length) continue;
    out.push({ title: b.name, items: rt.legend.slice(0, 30).map(c => ({ color: c.color, label: c.count != null ? `${c.label}  (${fmtNum(c.count)})` : String(c.label) })) });
    if (b.shade && b.shade !== 'total') out[out.length - 1].title += ` · ${shadeLabel(b.shade, b.category)}`;
  }
  // Analyses: saved volume solids layers
  for (const l of project?.solidLayers || []) {
    if (!l.visible || !solidRT.get(l.id)?.group) continue;
    const { legend } = solidColors(l);
    const items = legend.length ? legend : l.items.slice(0, 30).map(it => ({ color: it.baseColor, label: `${T.Context} ${it.context} · ${fmtM3(it.volume)} m³` }));
    // what the colours show (the layer's "Colour by"), as a second line under the layer's name
    const mode = legend.length ? solidModes(l).find(([k]) => k === l.colorBy)?.[1] : null;
    out.push({ title: l.name, subtitle: mode || `one colour per ${T.context}`, items });
  }
  // the Volume tool's current (unsaved) result
  if (volGroup.visible && volGroup.children.length) {
    if (volLegend) out.push({ title: 'Volumes', subtitle: volLegend.title, items: volLegend.items });
    else out.push({ title: 'Volumes', subtitle: `one colour per ${T.context}`, items: volResults.filter(r => !r.error && r.color).slice(0, 30).map(r => ({ color: r.color, label: `${T.Context} ${r.context} · ${fmtM3(r.volume)} m³` })) });
  }
  if (heat.legend && heat.meshes.length) {
    const top = heat.legend.top, f = (v) => v >= 10 ? v.toFixed(1) : v.toFixed(2);
    out.push({ title: `${T.Find} density`, gradient: { stops: Array.from({ length: 11 }, (_, i) => rampColor($('hm-ramp').value, i / 10)), min: 0, max: `${f(top)}+`, unit: heat.legend.unit } });
  }
  if (sectionLegend?.length && project?.section) out.push({ title: 'Section', items: sectionLegend.slice(0, 30).map(e => ({ color: e.color, label: e.label })) });
  // DEMs: their height ramp
  for (const r of rasterList?.() || []) {
    const d = rasterRT.get(r.id)?.data;
    if (r.visible === false || d?.kind !== 'dem') continue;
    out.push({ title: `${r.name} (height)`, gradient: { stops: Array.from({ length: 11 }, (_, i) => { const c = demColor(r.palette, i / 10, r.palReverse); return `rgb(${c.map(v => Math.round(v * 255)).join(',')})`; }), min: `${d.min.toFixed(1)}`, max: `${d.max.toFixed(1)}`, unit: 'm' } });
  }
  return out;
}

const PREVIEW_MM = 3.78;                       // label size reference: px per mm on a 96-dpi screen
let ld = null;                                 // { L, sel, px, map: { key, canvas, info }, drag }
const layouts = () => { const a = (project.layouts ||= []); a.forEach(ensurePages); return a; };
const deletable = (it) => ['text', 'rect', 'image'].includes(it.type) && !it.role || it.type === 'map' && it.inset;
function layoutTexts() { return { title: '{project}', caption: '{project} · {date}\n{scalenote} · {crs}' }; }
function layoutVars() {
  const crs = projCrs();
  return { project: project.name, date: new Date().toISOString().slice(0, 10), title: project.name,
           reconstruction: project.architecture?.attrib === false ? '' : attributionText(),     // who made the reconstructions on screen
           crs: !crs ? 'Site grid in metres (no coordinate system)' : `EPSG:${crs}${crs === 32635 ? ' (WGS 84 / UTM 35N), heights EGM2008' : crsFromEpsg(crs) ? ` (${crsFromEpsg(crs).name})` : ''}` };
}

/**
 * Render the map item: the view saved in the item (Refresh map from view), or the current one,
 * at pxW × pxH, with the item's aspect; with a fixed scale the camera distance is set so that
 * 1 mm of paper is `scale` mm at the point looked at. Labels are laid out again for this
 * camera and size (screen-sized at `pxPerMm`). Returns { canvas, info: { mPerMm, tilted, bearing } }.
 */
function renderLayoutMap(it, pxPerMm) {
  const maxT = Math.min(renderer.capabilities.maxTextureSize || 8192, 8192);
  let pxW = Math.round(it.w * pxPerMm), pxH = Math.round(it.h * pxPerMm);
  const k0 = Math.min(1, maxT / pxW, maxT / pxH); pxW = Math.max(16, Math.round(pxW * k0)); pxH = Math.max(16, Math.round(pxH * k0));
  const keep = { pos: camera.position.clone(), tgt: controls.target.clone(), aspect: camera.aspect, near: camera.near, pr: renderer.getPixelRatio(), sw: canvas.clientWidth, sh: canvas.clientHeight };
  if (it.camera && manager.origin) { camera.position.copy(toLocal(it.camera.position)); controls.target.copy(toLocal(it.camera.target)); }
  const dir = camera.position.clone().sub(controls.target);
  let d = dir.length();
  if (it.scale > 0) {
    const viewH = it.h * it.scale / 1000;                     // metres the map height shows
    d = viewH / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    camera.position.copy(controls.target).addScaledVector(dir.normalize(), d);
    camera.near = Math.max(0.005, d / 5000);
  }
  camera.aspect = pxW / pxH; camera.lookAt(controls.target); camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  manager.lodFull?.();
  renderer.setPixelRatio(1); renderer.setSize(pxW, pxH, false);
  renderer.render(scene, camera);
  if (sectionScene.children.length) {
    const clip = renderer.clippingPlanes, ac = renderer.autoClear;
    renderer.clippingPlanes = []; renderer.autoClear = false; renderer.render(sectionScene, camera);
    renderer.clippingPlanes = clip; renderer.autoClear = ac;
  }
  const out = document.createElement('canvas'); out.width = pxW; out.height = pxH;
  const ctx = out.getContext('2d'); ctx.drawImage(renderer.domElement, 0, 0, pxW, pxH, 0, 0, pxW, pxH);
  if (it.labels !== false) {
    const k = pxPerMm * k0 / PREVIEW_MM;
    labels.drawTo(ctx, k, labels.layoutFor(camera, pxW / k, pxH / k));
  }
  const o = camera.position.clone().sub(controls.target);
  const pol = Math.acos(Math.max(-1, Math.min(1, o.z / (o.length() || 1)))) * 180 / Math.PI;
  const viewH = 2 * o.length() * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const info = { mPerMm: viewH / it.h, tilted: pol > 5, bearing: Math.atan2(-o.x, -o.y) * 180 / Math.PI };
  // Where this picture looks: its four corners on the ground (the plane through the point looked at), and the
  // camera matrix, so another map on the page can draw a locator box for it. Local (model) coordinates.
  try {
    camera.updateMatrixWorld(); const tz = controls.target.z, cs = [];
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const a = new THREE.Vector3(sx, sy, -1).unproject(camera), bq = new THREE.Vector3(sx, sy, 1).unproject(camera), dz = bq.z - a.z;
      const t = Math.abs(dz) < 1e-9 ? 0 : (tz - a.z) / dz; cs.push([a.x + (bq.x - a.x) * t, a.y + (bq.y - a.y) * t, tz]);
    }
    info.corners = cs; info.vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).toArray();
  } catch { /* no locator for this picture */ }
  // back to the screen
  camera.position.copy(keep.pos); controls.target.copy(keep.tgt); camera.aspect = keep.aspect; camera.near = keep.near;
  camera.lookAt(controls.target); camera.updateProjectionMatrix();
  renderer.setPixelRatio(keep.pr); renderer.setSize(keep.sw, keep.sh, false);
  setTimeout(() => scheduleLod(), 500); requestRender();
  return { canvas: out, info };
}
function mapItem(L) { return L.items.find(i => i.type === 'map' && !i.inset) || L.items.find(i => i.type === 'map'); }
/** The map item the buttons act on: the selected map or inset, else the page's main map. */
function selMap() { const s = ld?.sel && ld.L.items.find(i => i.id === ld.sel && i.type === 'map'); return s || mapItem(ld.L); }
function ldAssets(maps, L = ld.L, pageIndex = L.cur || 0) {
  const main = maps?.get(mapItem(L)?.id);
  return { maps, map: main?.canvas, mapInfo: main?.info || {}, legend: layoutLegend(), logos: layoutLogos,
           images: new Map(pageItems(L, pageIndex).filter(i => i.type === 'image' && i.src).map(i => [i.src, imageEl(i.src)])),
           vars: { ...layoutVars(), page: pageIndex + 1, pages: L.pages.length, pagename: L.pages[pageIndex]?.name || '' } };
}
function ldMapFresh(force = false, only = null) {
  const maps = ld.maps ||= new Map(), here = ld.L.items.filter(i => i.type === 'map' && i.visible);
  for (const id of [...maps.keys()]) if (!here.some(i => i.id === id)) maps.delete(id);
  for (const it of here) {
    const key = JSON.stringify([it.w.toFixed(1), it.h.toFixed(1), it.scale, it.labels, it.camera, ld.px.toFixed(2)]);
    if (!(force && (!only || only === it.id)) && maps.get(it.id)?.key === key) continue;
    maps.set(it.id, { key, ...renderLayoutMap(it, ld.px * (window.devicePixelRatio || 1)) });
  }
}
function ldDraw() {
  if (!ld) return;
  const [W, H] = pageMm(ld.L.page), wrap = $('ld-wrap'), dpr = window.devicePixelRatio || 1;
  ld.px = Math.min((wrap.clientWidth - 40) / W, (wrap.clientHeight - 40) / H);
  const cv = $('ld-canvas');
  cv.style.width = `${Math.round(W * ld.px)}px`; cv.style.height = `${Math.round(H * ld.px)}px`;
  cv.width = Math.round(W * ld.px * dpr); cv.height = Math.round(H * ld.px * dpr);
  if (!ld.drag || ld.drag.adjust) ldMapFresh();            // a frame being moved keeps its picture; a map being adjusted is drawn again
  const c = cv.getContext('2d');
  drawLayout(c, ld.L, ld.px * dpr, ldAssets(ld.maps), { selected: ld.sel, editing: true });
  const sm = selMap(), mi = sm && ld.maps.get(sm.id)?.info;
  $('ld-msg').textContent = mi?.mPerMm ? `${sm.inset ? `inset ${sm.tag} ` : 'map '}${mi.tilted ? '≈ ' : ''}1:${Math.round(mi.mPerMm * 1000).toLocaleString('en-GB')}${mi.tilted ? ' (tilted view)' : ''}` : '';
}
function ldRenderPages() {
  const L = ld.L, box = $('ld-pages');
  box.innerHTML = L.pages.map((pg, i) => `<button type="button" class="ld-pg${i === (L.cur || 0) ? ' on' : ''}" data-pg="${i}" title="${esc(pg.name)}">${esc(pg.name)}</button>`).join('')
    + '<button type="button" class="small-btn" id="ld-pg-add" title="A new page with the standard items; its map starts from the 3D view as it is now">+ Page</button>'
    + `<button type="button" class="small-btn" id="ld-pg-dup" title="Copy this page">Duplicate</button><button type="button" class="small-btn" id="ld-pg-ren">Rename</button>`
    + `<button type="button" class="small-btn" id="ld-pg-left" title="Move this page earlier" ${(L.cur || 0) ? '' : 'disabled'}>◀</button><button type="button" class="small-btn" id="ld-pg-right" title="Move this page later" ${(L.cur || 0) < L.pages.length - 1 ? '' : 'disabled'}>▶</button>`
    + `<button type="button" class="small-btn" id="ld-pg-del" ${L.pages.length > 1 ? '' : 'disabled'}>Delete page</button>`;
  box.querySelectorAll('[data-pg]').forEach(b => b.onclick = () => ldGoPage(+b.dataset.pg));
  $('ld-scope').parentElement.hidden = L.pages.length < 2;
}
function ldGoPage(i) { ld.L.cur = i; ld.sel = null; ld.maps = new Map(); ldRenderSide(); ldDraw(); }
function ldPageOp(fn) { fn(); ld.sel = null; ld.maps = new Map(); markDirty(); ldRenderSide(); ldDraw(); }
function ldRenderSide() {
  const L = ld.L;
  ldRenderPages();
  $('ld-which').innerHTML = layouts().map(l => `<option value="${esc(l.id)}" ${l === L ? 'selected' : ''}>${esc(l.name)}</option>`).join('');
  $('ld-size').value = L.page.size; $('ld-orient').value = L.page.orient; $('ld-dpi').value = String(L.page.dpi || 300);
  $('ld-items').innerHTML = [...L.items].reverse().map(it => `<div class="ld-item ${it.id === ld.sel ? 'sel' : ''}" data-id="${esc(it.id)}">
      <input type="checkbox" ${it.visible ? 'checked' : ''} title="Show / hide on the page"><span class="nm">${esc(it.name || it.type)}</span>
      <button data-up title="Bring forward">▲</button><button data-down title="Send backward">▼</button>
      ${deletable(it) ? '<button data-del title="Delete">×</button>' : ''}</div>`).join('');
  $('ld-items').querySelectorAll('.ld-item').forEach(row => {
    const it = L.items.find(i => i.id === row.dataset.id);
    row.onclick = (e) => { if (e.target.closest('button, input')) return; ld.sel = it.id; ldRenderSide(); ldDraw(); };
    row.querySelector('input').onchange = (e) => { it.visible = e.target.checked; ldChanged(); };
    row.querySelector('[data-up]').onclick = () => { const i = L.items.indexOf(it); if (i < L.items.length - 1) { L.items.splice(i, 1); L.items.splice(i + 1, 0, it); ldChanged(); } };
    row.querySelector('[data-down]').onclick = () => { const i = L.items.indexOf(it); if (i > 0) { L.items.splice(i, 1); L.items.splice(i - 1, 0, it); ldChanged(); } };
    row.querySelector('[data-del]')?.addEventListener('click', () => { L.items = L.items.filter(x => x !== it); if (ld.sel === it.id) ld.sel = null; ldChanged(); });
  });
  ldRenderProps();
}
function ldRenderProps() {
  const it = ld.L.items.find(i => i.id === ld.sel), box = $('ld-props');
  $('ld-props-h').textContent = it ? `${it.name || it.type}` : 'Item properties';
  if (!it) { box.innerHTML = '<div class="muted">Select an item on the page.</div>'; return; }
  const num = (k, label, step = 0.5) => `<label><span>${label}</span><input type="number" step="${step}" data-k="${k}" value="${+(+it[k] || 0).toFixed(2)}"></label>`;
  const col = (k, label) => `<label><span>${label}</span><input type="color" data-k="${k}" value="${esc(it[k] || '#1f1f1d')}"></label>`;
  const chk = (k, label) => `<label><span>${label}</span><input type="checkbox" data-k="${k}" ${it[k] ? 'checked' : ''}></label>`;
  let h = `<label><span>Name</span><input data-k="name" value="${esc(it.name || '')}"></label>
    <div class="ld-grid">${num('x', 'X mm')}${num('y', 'Y mm')}${num('w', 'Width mm')}${num('h', 'Height mm')}</div>`;
  if (it.type === 'text') h += `<label><span>Text</span></label><textarea data-k="text">${esc(it.text || '')}</textarea>
    <div class="ld-grid">${num('fontSize', 'Font pt', 1)}${col('color', 'Colour')}${chk('bold', 'Bold')}${chk('italic', 'Italic')}</div>
    <label><span>Align</span><select data-k="align">${['left', 'center', 'right'].map(a => `<option ${it.align === a ? 'selected' : ''}>${a}</option>`).join('')}</select></label>`;
  if (it.type === 'map') h += `<label><span>Scale 1:</span><input type="number" min="1" step="1" data-k="scale" value="${it.scale || ''}" placeholder="as the view"></label>
    <div class="muted">A fixed scale is true in plan view, at the height of the point looked at.</div>
    ${it.inset ? `<label><span>Inset letter</span><input data-k="tag" maxlength="3" value="${esc(it.tag || '')}"></label>${chk('locator', 'Box on the main map')}` : ''}${chk('labels', 'Labels')}
    <div class="ld-adj"><span class="muted">Adjust the map in its frame</span>
      <div class="row wrap"><button type="button" class="small-btn" data-adj="zin" title="Zoom in">＋</button><button type="button" class="small-btn" data-adj="zout" title="Zoom out">－</button>
        <button type="button" class="small-btn" data-adj="left" title="Show more to the left">←</button><button type="button" class="small-btn" data-adj="up" title="Show more above">↑</button><button type="button" class="small-btn" data-adj="down" title="Show more below">↓</button><button type="button" class="small-btn" data-adj="right" title="Show more to the right">→</button>
        <button type="button" class="small-btn" data-adj="ccw" title="Turn the map 15° anticlockwise">⟲</button><button type="button" class="small-btn" data-adj="cw" title="Turn the map 15° clockwise">⟳</button>
        <button type="button" class="small-btn" data-adj="plan" title="Look straight down, north at the top">Plan, north up</button></div>
      <button type="button" class="small-btn${ld.adjust === it.id ? ' primary' : ''}" data-adj="mouse" title="While this is on: drag inside the map to move what it shows, turn the mouse wheel to zoom, arrow keys to move. Esc (or press again) to go back to moving the frame itself.">${ld.adjust === it.id ? 'Moving the map with the mouse… (Esc to stop)' : 'Move the map with the mouse'}</button></div>
    <div class="row wrap"><button type="button" class="small-btn" data-act="refresh">Refresh map from view</button><button type="button" class="small-btn" data-act="centre">Centre on Project view</button><button type="button" class="small-btn" data-act="toview" ${it.camera ? '' : 'disabled'}>Show this map in the 3D view</button></div>`;
  if (it.type === 'legend') {
    const groups = layoutLegend();
    h += `<label><span>Title</span><input data-k="title" value="${esc(it.title || '')}"></label>
      <div class="ld-grid">${num('fontSize', 'Font pt', 0.5)}${chk('autoHeight', 'Auto height')}</div>
      <div class="muted">Layers in the legend (what is shown in the 3D view):</div>
      ${groups.length ? groups.map((g, gi) => `<div class="ld-lg-grp"><label><input type="checkbox" data-grp="${esc(g.title)}" ${(it.exclude || []).includes(g.title) ? '' : 'checked'}> <span style="width:auto;color:inherit"><b>${esc(g.title)}</b>${g.subtitle ? `<br><span class="muted">${esc(g.subtitle)}</span>` : ''}</span></label>
          <details><summary class="muted">Name and entries</summary>
            <label><span>Shown as</span><input data-ren="${esc(g.title)}" value="${esc(it.rename?.[g.title] ?? '')}" placeholder="${esc(g.title)}"></label>
            <label><span>What it shows</span><input type="checkbox" data-sub="${esc(g.title)}" ${(it.noSub || []).includes(g.title) ? '' : 'checked'}></label>
            ${(g.items || []).map(e => `<label><input type="checkbox" data-ent="${esc(g.title + '\u0001' + e.label)}" ${(it.hideItems || []).includes(g.title + '\u0001' + e.label) ? '' : 'checked'}> <span style="width:auto;color:inherit"><span class="vol-sw" style="background:${esc(e.color || '#888')}"></span>${esc(e.label)}</span></label>`).join('')}
          </details></div>`).join('') : '<div class="muted">Nothing shown with a legend.</div>'}`;
  }
  const mapChoice = () => { const ms = ld.L.items.filter(m => m.type === 'map'); return ms.length > 1 ? `<label><span>Scale / north of</span><select data-k="mapId"><option value="">the main map</option>${ms.map(m => `<option value="${esc(m.id)}" ${it.mapId === m.id ? 'selected' : ''}>${esc(m.name || m.tag || 'map')}</option>`).join('')}</select></label>` : ''; };
  if (it.type === 'north') h += mapChoice();
  if (it.type === 'scale') h += mapChoice() + `<div class="ld-grid">${num('segments', 'Segments', 1)}${num('fontSize', 'Font pt', 0.5)}</div>${chk('ratio', 'Show 1:N')}`;
  if (it.type === 'logos') h += `<label><span>Align</span><select data-k="align">${['left', 'center', 'right'].map(a => `<option ${it.align === a ? 'selected' : ''}>${a}</option>`).join('')}</select></label>`;
  if (it.type === 'image') h += `<button type="button" class="small-btn" data-act="pick">Choose picture…</button>`;
  h += `<div class="ld-grid">${chk('frame', 'Frame')}${col('frameColor', 'Frame colour')}${num('frameWidth', 'Frame mm', 0.05)}</div>
    <div class="ld-grid"><label><span>Background</span><input type="checkbox" data-bg ${it.bg ? 'checked' : ''}></label>${col('bg', 'Colour')}${num('bgOpacity', 'Opacity', 0.05)}</div>`;
  box.innerHTML = h;
  box.querySelectorAll('[data-k]').forEach(inp => {
    const k = inp.dataset.k;
    inp.oninput = inp.onchange = () => {
      let v = inp.type === 'checkbox' ? inp.checked : inp.type === 'number' ? (inp.value === '' ? null : +inp.value) : inp.value;
      if (k === 'scale' && !(v > 0)) v = null;
      it[k] = v;
      if (k === 'name') { $('ld-props-h').textContent = v; ldRenderSideList(); }
      ldChanged(false);
    };
  });
  box.querySelector('[data-bg]').onchange = (e) => { it.bg = e.target.checked ? (it.bg || '#ffffff') : null; ldChanged(); };
  box.querySelectorAll('[data-grp]').forEach(cb => cb.onchange = () => {
    it.exclude = (it.exclude || []).filter(t => t !== cb.dataset.grp); if (!cb.checked) it.exclude.push(cb.dataset.grp); ldChanged(false);
  });
  const tog = (key, sel, attr) => box.querySelectorAll(sel).forEach(cb => cb.onchange = () => {
    it[key] = (it[key] || []).filter(t => t !== cb.dataset[attr]); if (!cb.checked) it[key].push(cb.dataset[attr]); ldChanged(false);
  });
  tog('hideItems', '[data-ent]', 'ent'); tog('noSub', '[data-sub]', 'sub');
  box.querySelectorAll('[data-ren]').forEach(inp => inp.oninput = () => { (it.rename ||= {})[inp.dataset.ren] = inp.value; if (!inp.value) delete it.rename[inp.dataset.ren]; ldChanged(false); });
  box.querySelectorAll('[data-adj]').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.adj;
    if (k === 'mouse') { ld.adjust = ld.adjust === it.id ? null : it.id; ldRenderProps(); ldDraw(); $('ld-canvas').focus(); return; }
    ldAdjustMap(it, k);
  }));
  box.querySelector('[data-act=refresh]')?.addEventListener('click', ldRefreshMap);
  box.querySelector('[data-act=centre]')?.addEventListener('click', ldCentreMap);
  box.querySelector('[data-act=toview]')?.addEventListener('click', () => { if (it.camera) { applyCamera(it.camera); toast('The 3D view now shows this map'); } });
  box.querySelector('[data-act=pick]')?.addEventListener('click', () => $('ld-image-file').click());
}
function ldRenderSideList() { const keep = ld.sel; ldRenderSide(); ld.sel = keep; }
function ldChanged(side = true) { markDirty(); if (side) ldRenderSide(); ldDraw(); }
/** Adjust a map inside its frame (the maths is in layout.js). A map that still follows the 3D view ("as the view") first takes that
 *  view as its own, so the change belongs to the map and the 3D view is left alone. step: zin zout left right up down cw ccw plan,
 *  or { pan: [dxMm, dyMm] } / { zoom: factor } from the mouse. */
function ldAdjustMap(it, step) {
  if (!it || it.type !== 'map' || !manager.origin) return;
  it.camera ||= currentCamera();
  const mPerMm = ld.maps?.get(it.id)?.info?.mPerMm || 0.1, sx = it.w * 0.2, sy = it.h * 0.2;
  const pan = (dx, dy) => { it.camera = mapPan(it.camera, dx, dy, mPerMm); };
  const zoom = (f) => { const z = mapZoom(it.camera, it.scale, f); it.camera = z.camera; it.scale = z.scale; };
  if (step?.pan) pan(step.pan[0], step.pan[1]);
  else if (step?.zoom) zoom(step.zoom);
  else if (step === 'zin') zoom(1.25); else if (step === 'zout') zoom(0.8);
  else if (step === 'left') pan(sx, 0); else if (step === 'right') pan(-sx, 0); else if (step === 'up') pan(0, sy); else if (step === 'down') pan(0, -sy);
  else if (step === 'cw') it.camera = mapTurn(it.camera, 15); else if (step === 'ccw') it.camera = mapTurn(it.camera, -15);
  else if (step === 'plan') it.camera = mapPlan(it.camera);
  else return;
  markDirty(); ldDraw();
  const sc = $('ld-props')?.querySelector('[data-k=scale]'); if (sc && it.scale) sc.value = it.scale;      // the fixed scale follows a zoom; the buttons keep the focus
}
function ldRefreshMap() {
  const it = selMap(); if (!it) return;
  it.camera = currentCamera();
  ldMapFresh(true, it.id); ldChanged();
  toast('Map taken from the 3D view');
}
/** Centre on Project view: the map keeps its own zoom, direction and tilt, and is moved so it
 *  centres on the point the 3D view looks at now (controls.target). */
function ldCentreMap() {
  const it = selMap(); if (!it) return;
  const cur = currentCamera();
  if (!it.camera) { it.camera = cur; }
  else {
    const d = [0, 1, 2].map(i => cur.target[i] - it.camera.target[i]);
    it.camera = { position: it.camera.position.map((v, i) => v + d[i]), target: [...cur.target] };
  }
  ldMapFresh(true, it.id); ldChanged();
  toast('Map centred on the 3D view');
}
function openLayoutEditor(id = null) {
  if (!project) return;
  if (!layouts().length) layouts().push(defaultLayout('Layout 1', undefined, layoutTexts()));
  const L = layouts().find(l => l.id === id) || layouts().find(l => l.id === project.layoutCurrent) || layouts()[0];
  project.layoutCurrent = L.id;
  for (const pg of L.pages) for (const m of pg.items) if (m.type === 'map' && !m.camera) m.camera = currentCamera();
  ld = { L, sel: null, px: 1, maps: new Map(), drag: null };
  $('layout-dlg').showModal();
  requestAnimationFrame(() => { ldRenderSide(); ldDraw(); $('ld-canvas').focus(); });
}
function ldSwitch(id) { const L = layouts().find(l => l.id === id); if (!L) return; project.layoutCurrent = id; ld = { L, sel: null, px: ld.px, maps: new Map(), drag: null }; ldRenderSide(); ldDraw(); }
$('btn-layout').onclick = () => openLayoutEditor();
$('lo-open').onclick = () => openLayoutEditor();
$('btn-layout-new').onclick = () => $('lo-new').click();
$('lo-quick').onchange = (e) => { if (e.target.value) openLayoutEditor(e.target.value); e.target.value = ''; };
$('btn-view-jpg').onclick = () => exportViewJPG();
$('lo-new').onclick = () => { const L = defaultLayout(`Layout ${layouts().length + 1}`, undefined, layoutTexts()); layouts().push(L); markDirty(); openLayoutEditor(L.id); };
function renderLayoutPane() {
  if (!project) return;
  const q = $('lo-quick'); q.hidden = !layouts().length;
  q.innerHTML = '<option value="">Layouts…</option>' + layouts().map(l => `<option value="${esc(l.id)}">${esc(l.name)} (${l.page.size} ${l.page.orient})</option>`).join('');
  $('lo-list').innerHTML = layouts().length ? layouts().map(l => `<div class="row"><button class="link small" data-lo="${esc(l.id)}">${esc(l.name)}</button> <span class="muted">${l.page.size} ${l.page.orient}</span></div>`).join('') : '<div class="muted">No layouts yet.</div>';
  $('lo-list').querySelectorAll('[data-lo]').forEach(b => b.onclick = () => openLayoutEditor(b.dataset.lo));
}
$('ld-refresh').onclick = ldRefreshMap;
$('ld-centre').onclick = ldCentreMap;
$('ld-close').onclick = () => { $('layout-dlg').close(); };
$('layout-dlg').addEventListener('close', () => { ld = null; requestRender(); if (currentPane === 'layout') renderLayoutPane(); });
$('ld-which').onchange = (e) => ldSwitch(e.target.value);
$('ld-new').onclick = () => { const L = defaultLayout(`Layout ${layouts().length + 1}`, ld.L.page, layoutTexts()); mapItem(L).camera = currentCamera(); layouts().push(L); markDirty(); ldSwitch(L.id); };
$('ld-dup').onclick = () => { const L = JSON.parse(JSON.stringify(ld.L)); L.id = `lay${Date.now().toString(36)}`; L.name = `${ld.L.name} (copy)`; layouts().push(L); markDirty(); ldSwitch(L.id); };
$('ld-ren').onclick = () => { const n = window.prompt('Name of this layout', ld.L.name); if (n && n.trim()) { ld.L.name = n.trim(); ldChanged(); } };
$('ld-del').onclick = () => {
  if (!window.confirm(`Delete the layout "${ld.L.name}"?`)) return;
  project.layouts = layouts().filter(l => l !== ld.L); markDirty();
  if (!layouts().length) { $('layout-dlg').close(); return; }
  ldSwitch(layouts()[0].id);
};
$('ld-reset').onclick = () => {
  if (!window.confirm('Put the standard items (map, title, legend, scale bar, north arrow, caption, logos) back in their standard places? Your own text boxes, rectangles and pictures stay.')) return;
  const D = defaultLayout(ld.L.name, ld.L.page, layoutTexts()), old = ld.L.items;
  const keepText = (role) => old.find(i => i.role === role)?.text;
  for (const it of D.items) { if (it.role && keepText(it.role) != null) it.text = keepText(it.role); if (it.type === 'map') { it.camera = mapItem(ld.L)?.camera; it.scale = mapItem(ld.L)?.scale ?? null; } }
  ld.L.items = [...D.items, ...old.filter(i => (['text', 'rect', 'image'].includes(i.type) && !i.role) || (i.type === 'map' && i.inset))];
  ld.sel = null; ldChanged();
};
$('ld-add-text').onclick = () => { const it = newItem('text', ld.L); ld.L.items.push(it); ld.sel = it.id; ldChanged(); };
$('ld-add-map').onclick = () => { const it = newItem('map', ld.L); it.camera = currentCamera(); ld.L.items.push(it); ld.sel = it.id; ldChanged(); toast(`Inset ${it.tag} added: it shows the 3D view as it is now. Move the 3D view and use "Refresh map from view" to change it.`); };
$('ld-add-rect').onclick = () => { const it = newItem('rect', ld.L); ld.L.items.push(it); ld.sel = it.id; ldChanged(); };
$('ld-add-image').onclick = () => { const it = newItem('image', ld.L); ld.L.items.push(it); ld.sel = it.id; ldChanged(); $('ld-image-file').click(); };
// Pictures the project already holds, as layout pictures: saved renders (Architecture → Renders, files in .renders/) and the
// pictures of the Sections tab (thin sections and baulk sections, files in micro/). The picture is copied into the layout
// as a data URL, like a picture from a file, so a layout never depends on a file that may be deleted later.
function ldProjectPictures() {
  const out = [];
  for (const r of [...(project?.architecture?.renders || [])].sort((a, b) => (b.created || '').localeCompare(a.created || '')))
    out.push({ group: 'Saved renders (Architecture)', id: r.id, name: r.name || 'Render', path: `.renders/${r.file}`, note: [r.trench ? `Trench ${r.trench}` : '', (r.created || '').slice(0, 10)].filter(Boolean).join(' · ') });
  for (const r of project?.micro?.slabs || []) if (r.image)
    out.push({ group: 'Sections pictures', id: r.id, name: r.name || r.id, path: r.image, note: [r.trench ? `Trench ${r.trench}` : '', r.context ? `${T.context} ${r.context}` : ''].filter(Boolean).join(' · ') });
  return out;
}
async function ldPictureData(path, max = 1600) {
  const bytes = await readSidecar(folder.root, path);
  const bmp = await createImageBitmap(new Blob([bytes])), k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  return { src: cv.toDataURL('image/jpeg', 0.9), w: cv.width, h: cv.height };
}
async function ldAddProjectPicture(p) {
  const d = await ldPictureData(p.path), it = newItem('image', ld.L);
  it.src = d.src; it.name = p.name; it.from = { kind: p.group.startsWith('Saved') ? 'render' : 'section', id: p.id };
  it.w = Math.min(120, it.w * 2); it.h = it.w * d.h / d.w;
  ld.L.items.push(it); ld.sel = it.id; ldChanged();
  toast(`“${p.name}” put on the page: drag it into place and pull a corner to resize.`, 'ok');
}
$('ld-add-proj').onclick = () => {
  if (!ld) return;
  const list = ldProjectPictures(), host = $('ld-proj-list');
  if (!folder?.root) host.innerHTML = '<div class="muted small">The project folder is not open for reading, so its pictures cannot be listed.</div>';
  else if (!list.length) host.innerHTML = '<div class="muted small">This project has no saved renders and no Sections pictures yet. Renders are saved in Architecture → Create reconstruction → Render → Save render; Sections pictures are imported in the Sections tab.</div>';
  else {
    const groups = [...new Set(list.map(p => p.group))];
    host.innerHTML = groups.map(g => `<h3 class="small">${esc(g)}</h3>` + list.filter(p => p.group === g).map(p => `<button type="button" class="ld-proj-item" data-p="${esc(p.path)}"><img alt="" loading="lazy"><span><b>${esc(p.name)}</b><br><span class="muted small">${esc(p.note)}</span></span></button>`).join('')).join('');
    host.querySelectorAll('.ld-proj-item').forEach(async (b) => {
      const p = list.find(x => x.path === b.dataset.p);
      b.onclick = async () => { b.disabled = true; try { await ldAddProjectPicture(p); $('ld-proj-dlg').close(); } catch (e) { b.disabled = false; toast(`Could not read that picture: ${e.message || e}`, 'bad'); } };
      try { b.querySelector('img').src = (await ldPictureData(p.path, 160)).src; } catch { b.querySelector('img').alt = 'not found'; b.classList.add('missing'); }
    });
  }
  $('ld-proj-dlg').showModal();
};
$('ld-image-file').onchange = async (e) => {
  const f = e.target.files?.[0]; e.target.value = ''; if (!f || !ld) return;
  const it = ld.L.items.find(i => i.id === ld.sel && i.type === 'image'); if (!it) return;
  // kept in the project file as a data URL, reduced to at most 1600 px
  const bmp = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  it.src = cv.toDataURL(/png/i.test(f.type) ? 'image/png' : 'image/jpeg', 0.9); it.name = f.name;
  it.h = it.w * cv.height / cv.width;
  ldChanged();
};
$('ld-pages').addEventListener('click', (e) => {
  if (!ld) return; const L = ld.L, id = e.target.id;
  if (id === 'ld-pg-add') ldPageOp(() => { const pg = addPage(L, layoutTexts()); const m = pg.items.find(i => i.type === 'map'); if (m) m.camera = currentCamera(); });
  else if (id === 'ld-pg-dup') ldPageOp(() => {
    const src = L.pages[L.cur || 0], copy = JSON.parse(JSON.stringify(src)), ids = new Map();
    copy.id = `pg${Date.now().toString(36)}`; copy.name = `${src.name} (copy)`;
    copy.items.forEach((it, k) => { const n = `${it.id}c${Date.now().toString(36)}${k}`; ids.set(it.id, n); it.id = n; });
    copy.items.forEach(it => { if (it.mapId && ids.has(it.mapId)) it.mapId = ids.get(it.mapId); });
    L.pages.splice((L.cur || 0) + 1, 0, copy); L.cur = (L.cur || 0) + 1;
  });
  else if (id === 'ld-pg-ren') { const n = window.prompt('Name of this page', L.pages[L.cur || 0].name); if (n && n.trim()) ldPageOp(() => { L.pages[L.cur || 0].name = n.trim(); }); }
  else if (id === 'ld-pg-left' || id === 'ld-pg-right') ldPageOp(() => { const i = L.cur || 0, j = id === 'ld-pg-left' ? i - 1 : i + 1; [L.pages[i], L.pages[j]] = [L.pages[j], L.pages[i]]; L.cur = j; });
  else if (id === 'ld-pg-del') { if (L.pages.length > 1 && window.confirm(`Delete the page "${L.pages[L.cur || 0].name}"?`)) ldPageOp(() => { L.pages.splice(L.cur || 0, 1); L.cur = Math.min(L.cur || 0, L.pages.length - 1); }); }
});
$('ld-size').onchange = $('ld-orient').onchange = () => { setPage(ld.L, { size: $('ld-size').value, orient: $('ld-orient').value }); ld.maps = new Map(); ldChanged(); };
$('ld-dpi').onchange = () => { ld.L.page.dpi = +$('ld-dpi').value; markDirty(); };
new ResizeObserver(() => { if (ld) ldDraw(); }).observe($('ld-wrap'));

// mouse: select, move, resize (snapped to 0.5 mm); keys: nudge, delete
const ldPos = (e) => { const r = $('ld-canvas').getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
$('ld-canvas').addEventListener('pointerdown', (e) => {
  if (!ld || e.button !== 0) return;
  const [cx, cy] = ldPos(e), hit = hitTest(ld.L, ld.px, cx, cy, ld.sel);
  if (ld.adjust) {                                             // "Move the map with the mouse": a drag inside that map moves what it shows
    const m = ld.L.items.find(i => i.id === ld.adjust);
    if (m && hit?.item === m && !hit.handle) { $('ld-canvas').setPointerCapture(e.pointerId); ld.drag = { it: m, adjust: true, x: cx, y: cy, moved: false }; return; }
    ld.adjust = null;                                          // a click anywhere else ends it
  }
  ld.sel = hit?.item.id || null;
  if (hit) { $('ld-canvas').setPointerCapture(e.pointerId); ld.drag = { it: hit.item, handle: hit.handle, x0: cx, y0: cy, start: { x: hit.item.x, y: hit.item.y, w: hit.item.w, h: hit.item.h }, moved: false }; }
  ldRenderSide(); ldDraw();
});
$('ld-canvas').addEventListener('pointermove', (e) => {
  const [cx, cy] = ld ? ldPos(e) : [0, 0];
  if (!ld) return;
  if (!ld.drag) {
    const hit = hitTest(ld.L, ld.px, cx, cy, ld.sel);
    $('ld-canvas').style.cursor = ld.adjust && hit?.item.id === ld.adjust && !hit.handle ? 'grab' : hit?.handle ? `${hit.handle}-resize` : hit ? 'move' : 'default';
    return;
  }
  if (ld.drag.adjust) {                                        // move the picture with the pointer, one redraw per frame
    const g = ld.drag; g.dx = (g.dx || 0) + (cx - g.x) / ld.px; g.dy = (g.dy || 0) + (cy - g.y) / ld.px; g.x = cx; g.y = cy; g.moved = true;
    $('ld-canvas').style.cursor = 'grabbing';
    g.raf ||= requestAnimationFrame(() => { g.raf = 0; const dx = g.dx, dy = g.dy; g.dx = g.dy = 0; if (dx || dy) ldAdjustMap(g.it, { pan: [dx, dy] }); });
    return;
  }
  const g = ld.drag, it = g.it, s = g.start, dx = (cx - g.x0) / ld.px, dy = (cy - g.y0) / ld.px, snap = (v) => Math.round(v * 2) / 2;
  if (Math.abs(dx) + Math.abs(dy) > 0.2) g.moved = true;
  if (!g.handle) { it.x = snap(s.x + dx); it.y = snap(s.y + dy); }
  else {
    const hd = g.handle;
    if (hd.includes('e')) it.w = Math.max(3, snap(s.w + dx));
    if (hd.includes('s')) { it.h = Math.max(3, snap(s.h + dy)); if (it.type === 'legend') it.autoHeight = false; }
    if (hd.includes('w')) { const w = Math.max(3, snap(s.w - dx)); it.x = s.x + s.w - w; it.w = w; }
    if (hd.includes('n')) { const h = Math.max(3, snap(s.h - dy)); it.y = s.y + s.h - h; it.h = h; if (it.type === 'legend') it.autoHeight = false; }
  }
  ldDraw();
});
const ldUp = () => { if (!ld?.drag) return; const g = ld.drag, moved = g.moved; ld.drag = null; if (g.adjust) { if (g.dx || g.dy) ldAdjustMap(g.it, { pan: [g.dx, g.dy] }); return; } if (moved) { markDirty(); ldRenderProps(); } ldDraw(); };
$('ld-canvas').addEventListener('pointerup', ldUp);
$('ld-canvas').addEventListener('pointercancel', ldUp);
// the wheel zooms the map that is being adjusted (only then: otherwise the wheel scrolls the page as before)
$('ld-canvas').addEventListener('wheel', (e) => {
  if (!ld?.adjust) return;
  const m = ld.L.items.find(i => i.id === ld.adjust), [cx, cy] = ldPos(e), hit = hitTest(ld.L, ld.px, cx, cy, ld.sel);
  if (!m || hit?.item !== m) return;
  e.preventDefault(); ldAdjustMap(m, { zoom: e.deltaY < 0 ? 1.1 : 1 / 1.1 });
}, { passive: false });
$('ld-canvas').addEventListener('keydown', (e) => {
  if (ld?.adjust) {
    const m = ld.L.items.find(i => i.id === ld.adjust);
    if (e.key === 'Escape') { e.preventDefault(); ld.adjust = null; ldRenderProps(); ldDraw(); return; }
    const k = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', '+': 'zin', '=': 'zin', '-': 'zout' }[e.key];
    if (m && k) { e.preventDefault(); ldAdjustMap(m, k); return; }
  }
  if (!ld?.sel) return;
  const it = ld.L.items.find(i => i.id === ld.sel); if (!it) return;
  const st = e.shiftKey ? 5 : 1, mv = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key];
  if (mv) { e.preventDefault(); it.x += mv[0]; it.y += mv[1]; markDirty(); ldRenderProps(); ldDraw(); }
  if ((e.key === 'Delete' || e.key === 'Backspace') && deletable(it)) {
    e.preventDefault(); ld.L.items = ld.L.items.filter(x => x !== it); ld.sel = null; ldChanged();
  }
});

/** Export: the page at its dpi; the map is rendered again at that resolution. */
function buildLayoutPage(L = ld?.L, pi = L.cur || 0) {
  const dpi = L.page.dpi || 300, px = dpi / 25.4, [W, H] = pageMm(L.page);
  const items = pageItems(L, pi), maps = new Map();
  for (const it of items) if (it.type === 'map' && it.visible) maps.set(it.id, renderLayoutMap(it, px));
  const cv = document.createElement('canvas'); cv.width = Math.round(W * px); cv.height = Math.round(H * px);
  const save = { ld }; ld = ld || { L };
  drawLayout(cv.getContext('2d'), L, px, ldAssets(maps, L, pi), { noAuto: false, pageIndex: pi });
  ld = save.ld;
  window.__lastLayout = cv;                    // (tests)
  return cv;
}
const blobOf = (cv, type, q) => new Promise(r => cv.toBlob(r, type, q));
/** Export: this page or every page, at the page's dpi; maps are rendered again at that resolution.
 *  PNG / JPG: one file per page (_p1, _p2…); PDF: one file with a page per layout page. */
function exportLayout(kind) {
  if (!ld) return;
  const L = ld.L, all = $('ld-scope').value === 'all' && L.pages.length > 1, list = all ? L.pages.map((_, i) => i) : [L.cur || 0];
  $('ld-msg').textContent = 'Exporting…';
  setTimeout(async () => {
    const title = fillText(L.pages[0].items.find(i => i.role === 'title')?.text, layoutVars());
    const base = `${(title || L.name || 'layout').replace(/[^\w-]+/g, '_')}_${new Date().toISOString().slice(0, 10)}`;
    const dl = (blob, name, note) => {
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast(`Exported ${a.download}`); logChange('layout export', `${L.name} → ${a.download}`); $('ld-msg').textContent = `${a.download}${note ? ` · ${note}` : ''}`;
    };
    try {
      if (kind === 'pdf') {
        const pages = [];
        for (const pi of list) { const cv = buildLayoutPage(L, pi); pages.push({ jpeg: new Uint8Array(await (await blobOf(cv, 'image/jpeg', 0.92)).arrayBuffer()), pxW: cv.width, pxH: cv.height }); }
        const [W, H] = pageMm(L.page);
        dl(new Blob([jpegsToPdf(pages, W, H)], { type: 'application/pdf' }), `${base}.pdf`, `${pages.length} page${pages.length > 1 ? 's' : ''}`);
      } else {
        for (const pi of list) {
          const cv = buildLayoutPage(L, pi), name = `${base}${list.length > 1 ? `_p${pi + 1}` : ''}.${kind === 'png' ? 'png' : 'jpg'}`;
          dl(await blobOf(cv, kind === 'png' ? 'image/png' : 'image/jpeg', 0.93), name, `${cv.width} × ${cv.height} px`);
          if (list.length > 1) await new Promise(r => setTimeout(r, 250));
        }
      }
    } catch (err) { $('ld-msg').textContent = `Export failed: ${err.message}`; }
    ldDraw();
  }, 30);
}
$('ld-png').onclick = () => exportLayout('png');
$('ld-jpg').onclick = () => exportLayout('jpg');
$('ld-pdf').onclick = () => exportLayout('pdf');

