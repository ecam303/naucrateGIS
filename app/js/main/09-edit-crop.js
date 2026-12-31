// ---------------------------------------------------------------------------
// Crop model (Edit tab): lasso cuts, stored in project.crops and replayed on load
// ---------------------------------------------------------------------------
let cropTarget = null;          // model record chosen for cutting
let lasso = null;               // screen points [[x, y]] while drawing
let lassoNDC = null;            // finished lasso, waiting for Remove/Keep
function setCropTarget(rec) {
  if (!rec) return;
  cropTarget = rec;
  setSelection(manager.boxOf([rec.path]));
  renderCropPane();
}
function renderCropPane() {
  const r = cropTarget;
  if (divideGuide) fillPolygonContexts();        // the polygon buttons follow the model (loaded or not yet)
  const cuts = r ? (project?.crops?.[r.path] || []) : [];
  $('crop-target').innerHTML = r
    ? `<b>${esc(r.name)}</b> <span class="muted">→ ${esc(r.key)}</span><br><span class="muted">${r.triangles.toLocaleString()} triangles${r.simplified ? ' (simplified preview: use Load full detail in its info before saving parts)' : ''} · ${cuts.length} cut(s)</span>`
    : 'No model chosen: cuts apply to every visible model. Click a model to cut only that one.';
  const any = Object.values(project?.crops || {}).some(c => c.length) || (project?.ikarosModels || []).some(m => m.cuts?.length);
  $('crop-draw').disabled = !project || !manager.origin;
  $('crop-remove').disabled = $('crop-keep').disabled = !(lassoNDC || ed.kind === 'plan');
  $('crop-undo').disabled = !any;
  $('crop-reset').disabled = !cuts.length;
  $('crop-export').disabled = !r?.object3d || !hasFSA();
  renderDividePane();
}
// ---- The editable selection: a hand-drawn lasso (screen) or a context polygon (plan view) ----
// ed.kind 'screen': the lasso as drawn, in pixels, cut as a prism along the view (the camera
//                   is locked while it exists);
// ed.kind 'plan':   one or more polygons in absolute E, N (+ Z, for drawing only), cut as vertical
//                   prisms: the part of the model under the polygon at ANY height (crop.js).
// Both are edited the same way (drag, add, delete vertices; toolbar + hotkeys).
let edHover = null, edSel = null;          // { r, i }: vertex under the pointer / last clicked
let edPointer = [0, 0];                    // pointer position over the view (for "Add vertex")
const edActive = () => !!ed.kind;
function edClear() { const hadCtx = ed.ctx; guideOff = false; ed.kind = null; ed.rings = []; ed.hist = []; ed.ctx = null; edHover = edSel = null; $('lasso-bar').hidden = true; if (hadCtx) guideRefresh(); }
const toScreen = (p) => {
  const [ox, oy, oz] = manager.origin, { width, height } = canvas.getBoundingClientRect();
  const v = new THREE.Vector3(p[0] - ox, p[1] - oy, (p[2] || 0) - oz).project(camera);
  return [(v.x + 1) / 2 * width, (1 - v.y) / 2 * height];
};
/** Screen pixel -> absolute E, N on the horizontal plane at height z (absolute). */
function fromScreen(x, y, z) {
  const [ox, oy, oz] = manager.origin, { width, height } = canvas.getBoundingClientRect();
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(x / width * 2 - 1, 1 - y / height * 2), camera);
  const hit = new THREE.Vector3();
  if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -(z - oz)), hit)) return null;
  return [hit.x + ox, hit.y + oy];
}
const ringScreen = (r) => ed.kind === 'plan' ? r.pts.map(toScreen) : r.pts;
const edClone = () => ed.rings.map(r => ({ ...r, pts: r.pts.map(p => p.slice()) }));
const edPush = () => { ed.hist.push(edClone()); if (ed.hist.length > 50) ed.hist.shift(); };
function edChanged(full = false) {
  if (ed.kind === 'screen') {
    const { width, height } = canvas.getBoundingClientRect();
    lasso = ed.rings[0].pts.map(p => p.slice()); lasso.closed = true;
    lassoNDC = lasso.map(([x, y]) => [x / width * 2 - 1, 1 - y / height * 2]);
  }
  lassoSvg(); renderLassoBar(); if (full) renderCropPane();
}
function lassoSvg() {
  const svg = $('lasso');
  if (edActive()) {
    svg.removeAttribute('hidden');
    const out = [];
    ed.rings.forEach((r, ri) => {
      const pts = ringScreen(r);
      out.push(`<polygon points="${pts.map(p => p.map(v => v.toFixed(1)).join(',')).join(' ')}"/>`);
      pts.forEach((p, i) => {
        const q = pts[(i + 1) % pts.length];
        out.push(`<rect class="lm" data-r="${ri}" data-i="${i}" x="${((p[0] + q[0]) / 2 - 4).toFixed(1)}" y="${((p[1] + q[1]) / 2 - 4).toFixed(1)}" width="8" height="8"/>`);
      });
      pts.forEach((p, i) => out.push(`<circle class="lh ${edSel && edSel.r === ri && edSel.i === i ? 'sel' : ''}" data-r="${ri}" data-i="${i}" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="6"/>`));
    });
    out.push(snapMarkSvg());
    svg.innerHTML = out.join('');
    return;
  }
  // (an <svg> has no .hidden property: the attribute must be set directly)
  if (!lasso) { svg.setAttribute('hidden', ''); svg.innerHTML = ''; return; }
  svg.removeAttribute('hidden');
  const pts = [...lasso, ...(lasso.hover ? [lasso.hover] : [])];
  svg.innerHTML = `<polyline points="${pts.map(p => p.join(',')).join(' ')}"/>` + snapMarkSvg();
}
function renderLassoBar() {
  const bar = $('lasso-bar');
  bar.hidden = !edActive();
  if (!edActive()) return;
  const n = ed.rings.reduce((a, r) => a + r.pts.length, 0);
  $('lb-title').textContent = `${ed.title || 'Selection'} · ${n} vertices`;
  $('lb-undo').disabled = !ed.hist.length;
  $('lb-reset').disabled = !ed.rings.some(r => r.orig);
  $('lb-top').disabled = ed.kind !== 'plan';
  $('lb-guide').hidden = ed.kind !== 'plan';
  $('lb-guide').firstChild.textContent = guideOff ? 'Show polygon ' : 'Hide polygon ';
}
function startLasso() {
  if (!project || !manager.origin) return;
  edClear(); lasso = []; lassoNDC = null;
  controls.enabled = false;                 // clicks draw; the view stays still
  setMsg('Lasso: click around the part; double-click or Enter to close, Esc to cancel');
  lassoSvg(); renderCropPane();
}
function canvasXY(x, y) { const r = canvas.getBoundingClientRect(); return [x - r.left, y - r.top]; }
// ---- snapping a cut (lasso) point to the outline of a polygon drawn on the site -------------------------------------------
// The outlines of the shown polygon layers (context / sub-unit polygons, shapefiles) are read from the lines already drawn in
// the view (so they follow any draping), projected to screen pixels, and a point within 10 px of a corner or an edge jumps onto it.
// Shift held = place the point freely. The setting is kept on this computer.
let snapOn = (() => { try { return localStorage.getItem('web3dgis.snap') !== 'off'; } catch { return true; } })();
let snapMark = null, shiftDown = false;
const snapCache = { key: '', segs: new Float64Array(0) }, _snapV = new THREE.Vector3();
window.addEventListener('keydown', (e) => { if (e.key === 'Shift') shiftDown = true; });
window.addEventListener('keyup', (e) => { if (e.key === 'Shift') shiftDown = false; });
window.addEventListener('blur', () => { shiftDown = false; });
function snapSegments() {
  const lines = [];
  for (const rt of queryRuntime.values()) {
    const L = rt.lines; if (!L) continue;
    let o = L, shown = true; while (o) { if (!o.visible) { shown = false; break; } o = o.parent; }
    if (shown) lines.push(L);
  }
  const r = canvas.getBoundingClientRect(); camera.updateMatrixWorld();
  const key = [camera.matrixWorld.elements.join(','), camera.projectionMatrix.elements.join(','), r.width, r.height,
               lines.map(l => l.uuid + ':' + l.geometry.attributes.position.count).join(',')].join('|');
  if (snapCache.key === key) return snapCache.segs;
  const all = [];
  for (const L of lines) {
    L.updateWorldMatrix(true, false);
    screenSegments(L.geometry.attributes.position.array, (x, y, z) => {
      _snapV.set(x, y, z).applyMatrix4(L.matrixWorld).project(camera);
      return _snapV.z > 1 || _snapV.z < -1 ? null : [(_snapV.x * 0.5 + 0.5) * r.width, (-_snapV.y * 0.5 + 0.5) * r.height];
    }, all);
  }
  snapCache.key = key; snapCache.segs = Float64Array.from(all);
  return snapCache.segs;
}
/** Screen point (canvas pixels) -> the same point, or the corner / edge point of a shown polygon outline close to it. */
function snapXY(x, y) {
  snapMark = null;
  if (!snapOn || shiftDown) return [x, y];
  const s = snapToSegments(x, y, snapSegments(), 10);
  if (!s) return [x, y];
  snapMark = { x: s.x, y: s.y, kind: s.kind };
  return [s.x, s.y];
}
const snapMarkSvg = () => snapMark ? `<circle class="lsnap ${snapMark.kind === 'vertex' ? 'v' : 'e'}" cx="${snapMark.x.toFixed(1)}" cy="${snapMark.y.toFixed(1)}" r="${snapMark.kind === 'vertex' ? 9 : 5}"/>` : '';
$('crop-snap').checked = snapOn;
$('crop-snap').onchange = (e) => { snapOn = e.target.checked; snapMark = null; try { localStorage.setItem('web3dgis.snap', snapOn ? 'on' : 'off'); } catch { /* private mode */ } };
function addLassoPoint(x, y) { lasso.push(snapXY(...canvasXY(x, y))); snapMark = null; lassoSvg(); }
function cancelLasso() {
  edClear(); lasso = null; lassoNDC = null; controls.enabled = true; lassoSvg(); setMsg(''); if (project) renderCropPane();
}
function finishLasso() {
  if (!lasso) return;
  const pts = lasso.filter((p, i) => i === 0 || Math.hypot(p[0] - lasso[i - 1][0], p[1] - lasso[i - 1][1]) > 2);
  if (pts.length < 3) { setMsg('A lasso needs at least 3 points'); return; }
  ed.kind = 'screen'; ed.ctx = null; ed.title = 'Lasso'; ed.hist = [];
  ed.rings = [{ pts: pts.map(p => p.slice()), orig: pts.map(p => p.slice()) }];
  edChanged(true);                          // lasso / lassoNDC follow the vertices from here on
  setMsg('Adjust the vertices if needed, then Keep inside or Remove inside');
}
canvas.addEventListener('pointermove', (e) => {
  edPointer = canvasXY(e.clientX, e.clientY);
  if (!lasso || lasso.closed) return;
  lasso.hover = snapXY(...canvasXY(e.clientX, e.clientY)); lassoSvg();
});
canvas.addEventListener('dblclick', () => { if (lasso && !lasso.closed) finishLasso(); });

// --- vertex editing: drag / add / delete ---
const lassoEl = $('lasso');
lassoEl.addEventListener('pointermove', (e) => { edPointer = canvasXY(e.clientX, e.clientY); });
lassoEl.addEventListener('pointerover', (e) => { const h = e.target.closest?.('.lh'); if (h) edHover = { r: +h.dataset.r, i: +h.dataset.i }; });
lassoEl.addEventListener('pointerout', (e) => { if (e.target.closest?.('.lh')) edHover = null; });
lassoEl.addEventListener('contextmenu', (e) => {
  const h = e.target.closest?.('.lh'); if (!h) return;
  e.preventDefault(); edDelete({ r: +h.dataset.r, i: +h.dataset.i });
});
function edMove(ref, x, y) {
  const r = ed.rings[ref.r], p = r.pts[ref.i];
  if (ed.kind === 'plan') { const xy = fromScreen(x, y, p[2] || 0); if (xy) { p[0] = xy[0]; p[1] = xy[1]; } }
  else { p[0] = x; p[1] = y; }
}
function edInsert(ri, i, x, y) {              // a new vertex after vertex i, at screen (x, y)
  const r = ed.rings[ri], a = r.pts[i], b = r.pts[(i + 1) % r.pts.length];
  const np = ed.kind === 'plan' ? [...(fromScreen(x, y, ((a[2] || 0) + (b[2] || 0)) / 2) || [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]), ((a[2] || 0) + (b[2] || 0)) / 2]
                                : [x, y];
  r.pts.splice(i + 1, 0, np);
  return i + 1;
}
function edDelete(ref) {
  ref = ref || edHover || edSel; if (!ref || !ed.rings[ref.r]) { setMsg('Point at a vertex (or click one) first'); return; }
  const r = ed.rings[ref.r];
  if (r.pts.length <= 3) { setMsg('A polygon needs at least 3 vertices'); return; }
  edPush(); r.pts.splice(ref.i, 1); edHover = edSel = null; edChanged();
}
lassoEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !edActive()) return;
  const h = e.target.closest?.('.lh'), m = e.target.closest?.('.lm');
  if (!h && !m) return;
  e.preventDefault(); e.stopPropagation();
  if (h && e.shiftKey) { edDelete({ r: +h.dataset.r, i: +h.dataset.i }); return; }
  edPush();
  let ref;
  if (h) ref = { r: +h.dataset.r, i: +h.dataset.i };
  else {                                    // a square on an edge: becomes a vertex, then is dragged
    const ri = +m.dataset.r, i = +m.dataset.i, [x, y] = canvasXY(e.clientX, e.clientY);
    ref = { r: ri, i: edInsert(ri, i, x, y) };
  }
  edSel = ref;
  let moved = false;
  const onMove = (ev) => { moved = true; const [x, y] = snapXY(...canvasXY(ev.clientX, ev.clientY)); edMove(ref, x, y); edChanged(); };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); snapMark = null;
    if (!moved && h) ed.hist.pop();         // a click only selects the vertex
    edChanged();
  };
  window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp);
  edChanged();
});
function edInsertAtPointer() {
  if (!edActive()) return;
  let best = null;
  ed.rings.forEach((r, ri) => {
    const pts = ringScreen(r);
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length];
      const dx = q[0] - p[0], dy = q[1] - p[1], L = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((edPointer[0] - p[0]) * dx + (edPointer[1] - p[1]) * dy) / L));
      const d = Math.hypot(p[0] + t * dx - edPointer[0], p[1] + t * dy - edPointer[1]);
      if (!best || d < best.d) best = { d, ri, i, x: p[0] + t * dx, y: p[1] + t * dy };
    });
  });
  if (!best) return;
  edPush(); edSel = { r: best.ri, i: edInsert(best.ri, best.i, best.x, best.y) }; edChanged();
}
/** Douglas-Peucker on a closed ring: tolerance in metres (plan) or pixels (screen). */
function edSimplify() {
  if (!edActive()) return;
  const tol = ed.kind === 'plan' ? 0.05 : 3;
  edPush();
  let removed = 0;
  for (const r of ed.rings) {
    const P = r.pts, n = P.length; if (n <= 4) continue;
    // split the ring at its two farthest-apart vertices so both halves are open polylines
    let a = 0, b = 1, far = -1;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const d = Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1]); if (d > far) { far = d; a = i; b = j; } }
    const keep = new Set([a, b]);
    const dp = (i0, i1, idx) => {             // idx: vertex indices between i0 and i1 along the ring
      if (idx.length < 3) return;
      const A = P[idx[0]], B = P[idx[idx.length - 1]];
      const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy) || 1e-9;
      let m = -1, md = -1;
      for (let k = 1; k < idx.length - 1; k++) {
        const Q = P[idx[k]], d = Math.abs((Q[0] - A[0]) * dy - (Q[1] - A[1]) * dx) / L;
        if (d > md) { md = d; m = k; }
      }
      if (md > tol) { keep.add(idx[m]); dp(0, 0, idx.slice(0, m + 1)); dp(0, 0, idx.slice(m)); }
    };
    const seg = (from, to) => { const idx = [from]; let k = from; while (k !== to) { k = (k + 1) % n; idx.push(k); } return idx; };
    dp(0, 0, seg(a, b)); dp(0, 0, seg(b, a));
    const next = P.filter((_, i) => keep.has(i));
    if (next.length >= 3) { removed += n - next.length; r.pts = next; }
  }
  edHover = edSel = null;
  if (!removed) ed.hist.pop();
  edChanged();
  setMsg(removed ? `Simplified: ${removed} vertices removed` : 'Nothing to simplify (no vertex changes the outline by more than the tolerance)');
}
function edUndo() { const h = ed.hist.pop(); if (!h) return; ed.rings = h; edHover = edSel = null; edChanged(); }
function edReset() {
  if (!edActive() || !ed.rings.some(r => r.orig)) return;
  edPush(); ed.rings = ed.rings.map(r => ({ ...r, pts: (r.orig || r.pts).map(p => p.slice()) })); edHover = edSel = null; edChanged();
}
function edFrame() {                        // plan view of the selection
  if (ed.kind !== 'plan') return;
  const [ox, oy, oz] = manager.origin, box = new THREE.Box3();
  for (const r of ed.rings) for (const p of r.pts) box.expandByPoint(new THREE.Vector3(p[0] - ox, p[1] - oy, (p[2] || 0) - oz));
  zoomToBox(box); topView();
}
$('lb-keep').onclick = () => applyLasso('keep');
$('lb-remove').onclick = () => applyLasso('remove');
$('lb-insert').onclick = edInsertAtPointer;
$('lb-delete').onclick = () => edDelete();
$('lb-simplify').onclick = edSimplify;
$('lb-undo').onclick = edUndo;
$('lb-reset').onclick = edReset;
$('lb-top').onclick = edFrame;
function toggleGuidePolygon() { guideOff = !guideOff; guideRefresh(); renderLassoBar(); }
$('lb-guide').onclick = toggleGuidePolygon;
$('lb-cancel').onclick = cancelLasso;
window.addEventListener('keydown', (e) => {
  if (!edActive() || e.target.closest?.('input, textarea, select, [contenteditable=true]')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); edUndo(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (k === 'delete' || k === 'backspace') { e.preventDefault(); edDelete(); }
  else if (k === 'i') edInsertAtPointer();
  else if (k === 's') edSimplify();
  else if (k === 'r') edReset();
  else if (k === 't') edFrame();
  else if (k === 'h') toggleGuidePolygon();
  else if (k === 'k') applyLasso('keep');
  else if (k === 'x') applyLasso('remove');
});
$('crop-draw').onclick = startLasso;

/** Apply a model's saved cuts (after it loads, or after a change). */
function cropModel(rec) {
  if (!rec?.object3d || !manager.origin) return;
  applyCuts(rec, project?.crops?.[rec.path] || [], manager.origin);
  requestRender();
}
function applyAllCrops() {
  for (const p of Object.keys(project?.crops || {})) cropModel(manager.models.get(p));
}
manager.addEventListener('built', (e) => {
  const r = e.rec;
  r.focusBase = r.focus; r.bboxBase = r.bbox; r.warningBase = r.warning;   // before any alignment
  if (project?.transforms?.[r.path]) applyModelTransform(r);
  if (project?.crops?.[r.path]?.length) cropModel(r);
});

function applyLasso(mode) {
  if (!lassoNDC && ed.kind !== 'plan') return;
  // the chosen model, or every visible model if none was chosen (or "all visible")
  const one = $('crop-scope').value === 'one' && cropTarget?.object3d;
  const targets = one ? [cropTarget] : [...manager.models.values()].filter(r => r.object3d?.visible);
  // tiled models from the database (10d) are cut with every visible model, not alone: Divide and Export need a model's own
  // triangles, which a tile has not (NaucrateGIS#41, #44)
  const tiled = one ? [] : ikModelsToCut();
  if (!targets.length && !tiled.length) { $('crop-msg').textContent = 'No visible model to cut.'; return; }
  const cut = ed.kind === 'plan'
    ? { ...makePlanCut(ed.rings.map(r => [r.pts]), mode), t: Date.now() }
    : { ...makeCut(camera, manager.origin, lassoNDC, mode), t: Date.now() };
  let before = 0, after = 0;
  for (const r of targets) {
    before += r.triangles;
    (project.crops[r.path] ||= []).push(cut);
    cropModel(r);
    after += r.triangles;
  }
  for (const m of tiled) { (m.cuts ||= []).push(cut); recutIkModel(m); }
  edClear(); lasso = null; lassoNDC = null; controls.enabled = true; lassoSvg();
  const names = [...targets.map(r => r.name), ...tiled.map(m => `${m.name} (tiled)`)].join(', ');
  const msg = targets.length ? `Cut ${(before - after).toLocaleString()} triangles from ${names}` + (before === after && !tiled.length ? ' (nothing of the model was inside the lasso)' : '')
    : `Cut ${names}`;
  setMsg(msg); $('crop-msg').textContent = msg;
  logChange(mode === 'keep' ? 'cut: keep inside' : 'cut: remove inside', `${[...targets.map(r => r.path), ...tiled.map(m => m.name)].join(', ')}${ed.ctx ? '' : ''} (${(before - after).toLocaleString()} triangles)`);
  markDirty(); renderCropPane(); updateTree();
}
$('crop-remove').onclick = () => applyLasso('remove');
$('crop-keep').onclick = () => applyLasso('keep');
$('crop-undo').onclick = () => {
  // the most recent cut (one lasso applied to one or many models) is removed everywhere
  const ik = (project.ikarosModels || []).filter(m => m.cuts?.length);
  const all = [...Object.values(project.crops).flat(), ...ik.flatMap(m => m.cuts)];
  if (!all.length) return;
  const last = Math.max(...all.map(c => c.t || 0));
  for (const m of ik) {                          // tiled models cut with the same lasso (10d)
    const kept = m.cuts.filter(c => (c.t || 0) !== last);
    if (kept.length !== m.cuts.length) { m.cuts = kept; recutIkModel(m); logChange('cut undone', m.name); }
  }
  for (const [p, cuts] of Object.entries(project.crops)) {
    const kept = cuts.filter(c => (c.t || 0) !== last);
    if (kept.length !== cuts.length) {
      if (kept.length) project.crops[p] = kept; else delete project.crops[p];
      cropModel(manager.models.get(p));
      logChange('cut undone', p);
    }
  }
  markDirty(); renderCropPane(); updateTree();
};
$('crop-reset').onclick = () => {
  if (!cropTarget || !window.confirm(`Remove all cuts of ${cropTarget.name}?`)) return;
  delete project.crops[cropTarget.path];
  logChange('all cuts removed', cropTarget.path);
  if (project.divideDone) delete project.divideDone[cropTarget.path];
  cropModel(cropTarget);
  markDirty(); renderCropPane(); updateTree();
};
$('crop-export').onclick = async () => {
  manager.lodFull();
  const r = cropTarget;
  if (!r?.object3d) return;
  if (r.simplified) { setMsg('This model is a simplified preview: choose Load full detail in its info first, so the saved file keeps every triangle.'); return; }
  try {
    const name = (window.prompt('Name of the new OBJ file (without .obj):', `${r.stem}_cropped`) || '').trim()
      .replace(/\.obj$/i, '').replace(/[\\/:*?"<>|]/g, '_');
    if (!name) return;
    const dir = settings.saveIn === 'linked'
      ? await (await (await modelHomeDir(r)).getDirectoryHandle(OUTPUT_DIR, { create: true })).getDirectoryHandle(name, { create: true })
      : await window.showDirectoryPicker({ id: 'web3dgis-export', mode: 'readwrite' });
    const res = await exportCroppedOBJ(r, manager.origin, folder.siblings(r.dir), dir, name);
    setMsg(`Wrote ${res.file} (${res.triangles.toLocaleString()} triangles, ${res.textures} texture(s)) to ${dir.name}`);
  } catch (e) { if (e.name !== 'AbortError') alertError(e); }
};



