// ---------------------------------------------------------------------------
// Divide into contexts (Edit → Crop / divide): save the part kept by a lasso as a new model
// in the trench's folder for a context (e.g. TrenchV/20b27a), in absolute coordinates
// (aligned), so it is linked to that context by the naming rule like any other model.
// ---------------------------------------------------------------------------
/** The trench folder of a model for dividing / cropping: the one its folder is in, or, when it was reassigned to another trench
 *  (Reassign to trench / context), that trench's folder (an existing one, else TrenchX). */
const trenchDirOf = (rec) => {
  const own = String(rec.dir || '').split('/')[0], o = project?.modelTrench?.[rec.path];
  const code = (d) => String(trenchCode(d) || d).toUpperCase();
  if (!o || code(o) === code(own)) return own;
  const dirs = new Set([...manager.models.values()].map(m => String(m.dir || '').split('/')[0]).filter(Boolean));
  return [...dirs].find(d => code(d) === code(o)) || `Trench${trenchCode(o) || o}`;
};

// Guide polygons while dividing: only the ASU / context polygons of the contexts chosen
// in the pane are drawn (as outlines), everything else of those layers is hidden. Polygon
// layers that were switched off are switched on for this, and off again afterwards.
let divideGuide = null;                  // { trench, contexts: Set, shown: Set(query id) }
const divideExtra = new Set();           // more contexts whose polygons are shown too (Add more contexts)
const GUIDE_LAYER = /asu|context_?poly/i;
let guideOff = false;                    // lasso toolbar: Hide polygon (H)
function guideHides(f) {
  if (!divideGuide) return false;
  if (!/Polygon/.test(f.geometry?.type || '')) return false;
  const p = f.properties || {};
  const ctx = p.context ?? (p.asu ? String(p.asu).split('*')[0] : null);
  if (String(p.trench ?? '').toUpperCase() !== divideGuide.trench) return true;
  // while a polygon selection is being adjusted, only the polygon the cut is made from is shown
  // (the context's own outline, or the one ASU chosen): the others would be confused with it.
  // "Hide polygon" (H) hides that one too, to see the model under the outline being adjusted.
  if (ed.kind === 'plan' && ed.ctx) {
    if (guideOff) return true;
    const key = String(ed.ctx);
    return key.includes('*') ? String(p.asu) !== key : (p.asu != null || String(p.context) !== key);
  }
  return !divideGuide.contexts.has(String(ctx));
}
/** Redraw the guide polygons (after the polygon being cut from changed). */
function guideRefresh() {
  if (!project || !divideGuide) return;
  for (const q of project.queries) if (q.mode === 'points' && GUIDE_LAYER.test(q.layer) && queryRuntime.get(q.id)) buildFeatures(q);
  requestRender();
}
async function updateDivideGuide() {
  if (!project) return;
  const r = cropTarget, o = $('div-open').value, c = $('div-close').value;
  const active = currentPane === 'crop' && r && (o || c || divideExtra.size);
  const shown = divideGuide?.shown || new Set();
  divideGuide = active ? { trench: String(trenchCode(trenchDirOf(r)) || '').toUpperCase(),
                           contexts: new Set([o, c, ...divideExtra].filter(Boolean).map(String)), shown } : null;
  renderDivideChips();
  const guideQs = project.queries.filter(q => q.mode === 'points' && GUIDE_LAYER.test(q.layer));
  for (const q of guideQs) {
    if (divideGuide && !q.visible) { q.visible = true; shown.add(q.id); if (!queryRuntime.get(q.id)) await runQuery(q); }
    if (!divideGuide && shown.has(q.id)) q.visible = false;
  }
  for (const q of guideQs) {
    if (queryRuntime.get(q.id)) buildFeatures(q);
    const rt = queryRuntime.get(q.id);
    for (const ob of [rt?.mesh, rt?.lines, rt?.fill]) if (ob) ob.visible = q.visible;
  }
  renderQueries(); requestRender();
  fillPolygonContexts();
  $('div-guide').textContent = divideGuide
    ? `Showing only the polygons of ${divideGuide.contexts.size > 1 ? T.contexts : T.context} ${[...divideGuide.contexts].join(' and ')} (trench ${divideGuide.trench}), filled so you can see the area.`
    : `Choose ${T.aContext}: only its ` + T.unit + ` / ${T.context} polygons are then shown, as outlines.`;
}
async function fillDivideContexts() {
  const r = cropTarget;
  const t = r ? (trenchCode(trenchDirOf(r)) || '') : '';
  const open = $('div-open'), close = $('div-close');
  if (open.dataset.t === t && open.options.length) return;
  open.dataset.t = t;
  const list = t ? await contextsOf(t) : [];
  const opts = list.map(c => `<option value="${esc(c.identifier)}">${esc(c.identifier)}${c.title ? `: ${esc(String(c.title).slice(0, 40))}` : ''}</option>`).join('');
  open.innerHTML = `<option value="">${!r ? '(click a model first)' : list.length ? 'Choose…' : `(no ${T.contexts} of trench ${esc(t || '?')} in the database)`}</option>` + opts;
  close.innerHTML = '<option value="">(none)</option>' + opts;
  $('div-extra').innerHTML = `<option value="">Choose another ${T.context}…</option>` + opts;
  divideExtra.clear();
  if (divideGuide) updateDivideGuide();      // another model (trench): the old choice is gone
}

function renderDivideChips() {
  $('div-chips').innerHTML = [...divideExtra].map(c => `<span class="vs-chip">${T.Context} ${esc(c)} <button class="small-btn" data-x="${esc(c)}" title="Stop showing this ${T.context}">×</button></span>`).join('');
  $('div-chips').querySelectorAll('[data-x]').forEach(b => b.onclick = () => { divideExtra.delete(b.dataset.x); updateDivideGuide(); });
}
$('div-extra-add').onclick = () => {
  const v = $('div-extra').value;
  if (!v) { setMsg(`Choose ${T.aContext} to add first.`); return; }
  divideExtra.add(v); $('div-extra').value = ''; updateDivideGuide();
};
function renderDividePane() {
  const r = cropTarget;
  const cuts = r ? (project?.crops?.[r.path] || []) : [];
  $('div-save').disabled = !r?.object3d || !hasFSA() || !cuts.length;
  $('div-hide').disabled = !r || r.hiddenByUser;
  renderDivideParts(); fillPolygonContexts();
  fillDivideContexts().then(() => {
    $('div-save').disabled = !r?.object3d || !hasFSA() || !cuts.length;
    renderDivideParts();
  });
}
$('div-open').onchange = $('div-close').onchange = () => {
  const r = cropTarget, o = $('div-open').value, c = $('div-close').value;
  // suggested file name: trench + context folder name (edit it freely)
  if (r && o) $('div-name').value = `${trenchCode(trenchDirOf(r)) || trenchDirOf(r)}_${c ? `${c}b` : ''}${o}a`;
  renderDividePane();
  updateDivideGuide();
};
/** Write the model as it is cropped now as a part for context o (closing c) into the trench's folder
 *  for that context. Returns { trenchDir, sub, res, partPath }, or null when the user declined to
 *  replace an existing file. No rescan here (the caller does that once). */
/** The folder a model lives in, as a writable handle: its own linked folder, or a folder inside the project folder.
 *  Used when "Save aligned and cropped models" is set to the linked folder. */
async function modelHomeDir(r) {
  let h, rel;
  if (r.external && r.linkKey) {
    const link = (project.linkedModels || []).find(l => l.key === r.linkKey);
    h = await recallLinkedHandle(r.linkKey);
    if (!h || !link) throw new Error('The linked folder of this model is not available: relink it first (Add 3D files → Relink)');
    rel = r.dir.slice(link.subdir.length).replace(/^\//, '');
  } else { h = folder?.root; rel = r.dir; }
  if (!h) throw new Error('This model has no folder that can be written to (it was opened without folder access)');
  if (!(await ensurePermission(h))) throw new Error('No permission to write into the folder of this model: allow it when the browser asks');
  for (const part of rel.split('/').filter(Boolean)) h = await h.getDirectoryHandle(part);
  return h;
}
async function writeDivisionPart(r, o, c, stemIn) {
  manager.lodFull();                         // the part is written from every triangle, never a far-away version
  const trenchDir = trenchDirOf(r);
  const code = trenchCode(trenchDir) || trenchDir;
  const nPart = (project.divideParts?.[r.path] || []).length + 1;
  // no context chosen yet: the part gets a name of its own and is assigned to its context afterwards (parts list)
  const sub = o ? `${c ? `${c}b` : ''}${o}a` : ((stemIn || '').trim() || `${code}_part${nPart}`).replace(/\.obj$/i, '').replace(/[\\/:*?"<>|]/g, '_');
  const stem = ((stemIn || '').trim() || `${code}_${sub}`).replace(/\.obj$/i, '').replace(/[\\/:*?"<>|]/g, '_');
  let dir, where;
  if (settings.saveIn === 'linked') {                  // NaucrateGIS/<part> inside the model's own folder
    const home = await modelHomeDir(r);
    dir = await (await home.getDirectoryHandle(OUTPUT_DIR, { create: true })).getDirectoryHandle(sub, { create: true });
    where = `${r.dir ? `${r.dir}/` : ''}${OUTPUT_DIR}/${sub}`;
  } else {
    if (!(await ensurePermission(folder.root))) throw new Error('No permission to write into the project folder');
    dir = folder.root;
    for (const part of [trenchDir, sub]) dir = await dir.getDirectoryHandle(part, { create: true });
    where = `${trenchDir}/${sub}`;
  }
  let exists = false;
  try { await dir.getFileHandle(`${stem}.obj`); exists = true; } catch { /* new */ }
  if (exists && !window.confirm(`${where}/${stem}.obj already exists. Replace it?`)) return null;
  const res = await exportCroppedOBJ(r, manager.origin, folder.siblings(r.dir), dir, stem);
  return { trenchDir, sub, res, partPath: `${where}/${res.file}` };
}
/** After a part is written: the Keep cut that selected it is cut OUT of the original (so the next part
 *  is the remainder: inner polygons first, the surrounding one last), or undone when "cut out" is off. */
function afterPartSaved(r, partPath) {
  const cuts = project.crops[r.path] || [];
  const last = cuts[cuts.length - 1];
  if (last && last.mode === 'keep') {
    if ($('div-cutout').checked) last.mode = 'remove';
    else { cuts.pop(); if (!cuts.length) delete project.crops[r.path]; }
    cropModel(r);
  }
  const parts = ((project.divideParts ||= {})[r.path] ||= []);
  if (!parts.includes(partPath)) parts.push(partPath);
  logChange('part saved', `${partPath} (from ${r.path})`);
}
async function rescanAfterParts(origPath) {
  snapshot();                                    // keep unsaved state through the rescan
  folder = await scanHandle(folder.root);
  await applyProject(true);
  markDirty();
  let again = manager.models.get(origPath);
  for (let i = 0; !again && i < 50; i++) { await new Promise(r => setTimeout(r, 100)); again = manager.models.get(origPath); }
  if (again) setCropTarget(again);               // the original stays chosen, for the next part
  return again;
}
$('div-save').onclick = async () => {
  const r = cropTarget;
  if (!r?.object3d || !folder?.root) return;
  const o = $('div-open').value, c = $('div-close').value;
  if (r.simplified) { setMsg('This model is a simplified preview: choose Load full detail in its info first, so the saved part keeps every triangle.'); return; }
  try {
    const w = await writeDivisionPart(r, o, c, $('div-name').value);
    if (!w) return;
    afterPartSaved(r, w.partPath);
    if (o) ((project.divideDone ||= {})[r.path] ||= []).includes(o) || project.divideDone[r.path].push(o);
    const again = await rescanAfterParts(r.path);
    const next = nextPolygonContext();
    $('div-msg').textContent = `Saved ${w.partPath} (${w.res.triangles.toLocaleString()} triangles)${o ? ` → ${T.context} ${o}` : `: assign its ${T.context} in the parts list`}. ` +
      ($('div-cutout').checked ? 'It is cut out of the original. ' : '') +
      (next ? `Next: select by polygon for ${T.context} ${next}, or draw the next part.` : 'Draw the next part, or remove the original when done.');
    if (again && (o || c || divideExtra.size)) await updateDivideGuide();
    fillPolygonContexts();
    setMsg(`Saved part as ${w.trenchDir}/${w.sub}`);
  } catch (e) { if (e.name !== 'AbortError') alertError(e); }
};

// ---- Select by polygon / Split by all polygons ----
/** The outer rings (absolute E, N) of the polygons of one context of the chosen trench, from the
 *  ASU / context polygon layers (those layers are loaded while a context is chosen). */
/** The polygon(s) a selection is made from. `key` = a context number ("87": the context's own
 *  outline from the context polygon layer only, never its ASUs) or one ASU ("87*1": that ASU's
 *  polygon only). One source at a time, so there is one outline to adjust and to cut with. */
function guideIsAsuLayer(q) { return /asu/i.test(q.layer); }
/**
 * The polygon(s) of a context (or an ASU "87*1") in the guide trench, as outer rings [[x, y]…].
 * One lasso per ring, so duplicates must not get through:
 *  1. the same feature reached through two map layers (e.g. the layer loaded twice, or a query
 *     on it as well): same feature id or the same coordinates -> taken once;
 *  2. two polygons of the context that cover mostly the same ground (drawn twice in the
 *     database, an old and a new version): more than half of the smaller one lies inside the
 *     larger -> only the larger is used, and polygonDuplicates notes it (shown in the pane).
 *  Separate parts that do not overlap (a context on both sides of a wall) stay separate.
 */
const polygonDuplicates = new Map();       // key -> [{ area, kept }]
function contextPolygons(key) {
  const t = divideGuide?.trench, out = [];
  if (!t) return out;
  const asu = String(key).includes('*');
  const seen = new Set();
  for (const q of project.queries) {
    if (q.mode !== 'points' || !GUIDE_LAYER.test(q.layer) || guideIsAsuLayer(q) !== asu) continue;
    for (const f of queryRuntime.get(q.id)?.features || []) {
      const p = f.properties || {};
      if (String(p.trench ?? '').toUpperCase() !== t) continue;
      if (asu ? String(p.asu) !== String(key) : (p.asu != null || String(p.context) !== String(key))) continue;
      const g = f.geometry;
      const polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
      for (const pc of polys) {
        if (!(pc[0]?.length >= 3)) continue;
        const ring = pc[0].map(c2 => [c2[0], c2[1]]);
        const sig = ring.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(';');
        if (seen.has(sig)) continue;
        seen.add(sig); out.push(ring);
      }
    }
  }
  if (out.length < 2) { polygonDuplicates.delete(String(key)); return out; }
  // overlapping versions of the same outline: keep the larger
  const share = (small, big) => {            // share of `small` inside `big`, on a 40 x 40 grid
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of small) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    let n = 0, k = 0;
    for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
      const x = x0 + (i + 0.5) / 40 * (x1 - x0), y = y0 + (j + 0.5) / 40 * (y1 - y0);
      if (!inPolygon(x, y, [small])) continue;
      n++; if (inPolygon(x, y, [big])) k++;
    }
    return n ? k / n : 0;
  };
  const byArea = out.map(r => ({ r, a: ringArea(r) })).sort((a, b) => b.a - a.a), kept = [], dropped = [];
  for (const c of byArea) {
    if (kept.some(k => share(c.r, k.r) > 0.5)) dropped.push(c); else kept.push(c);
  }
  if (dropped.length) polygonDuplicates.set(String(key), dropped.map(d => ({ area: d.a, kept: kept[0].a })));
  else polygonDuplicates.delete(String(key));
  return kept.map(k => k.r);
}
/** The ASUs of a context that have a polygon: ["87*1", "87*2"]. */
function contextAsus(ctx) {
  const t = divideGuide?.trench, out = new Set();
  if (!t) return [];
  for (const q of project.queries) {
    if (q.mode !== 'points' || !guideIsAsuLayer(q)) continue;
    for (const f of queryRuntime.get(q.id)?.features || []) {
      const p = f.properties || {};
      if (String(p.trench ?? '').toUpperCase() === t && p.asu && String(p.asu).split('*')[0] === String(ctx) && /Polygon/.test(f.geometry?.type || '')) out.add(String(p.asu));
    }
  }
  return [...out].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
const ringArea = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return Math.abs(a) / 2; };
/** Contexts shown here that have a polygon, smallest first (the order that gives each part its own
 *  area: the small ones inside a larger polygon are cut first, the larger one gets the remainder). */
function polygonContexts() {
  if (!divideGuide) return [];
  return [...divideGuide.contexts].map(c => ({ ctx: c, area: contextPolygons(c).reduce((a, r) => a + ringArea(r), 0) }))
    .filter(x => x.area > 0).sort((a, b) => a.area - b.area);
}
function nextPolygonContext(origPath = cropTarget?.path) {
  const done = project?.divideDone?.[origPath] || [];
  return polygonContexts().find(x => !done.includes(x.ctx))?.ctx || '';
}
function fillPolygonContexts() {
  const sel = $('div-poly-ctx'), keep = sel.value;
  const list = polygonContexts(), all = divideGuide ? [...divideGuide.contexts] : [];
  const done = project?.divideDone?.[cropTarget?.path] || [];
  const m2 = (a) => a < 100 ? a.toFixed(1) : Math.round(a);
  const asuOpts = all.flatMap(c => contextAsus(c).map(a => ({ a, area: contextPolygons(a).reduce((t, r) => t + ringArea(r), 0) })));
  sel.innerHTML = `<optgroup label="${T.Context} outline">` + list.map(x => `<option value="${esc(x.ctx)}">${esc(x.ctx)} · ${m2(x.area)} m²${done.includes(x.ctx) ? ' · saved' : ''}</option>`).join('')
    + all.filter(c => !list.some(x => x.ctx === c)).map(c => `<option value="" disabled>${esc(c)} · no ${T.context} outline</option>`).join('') + '</optgroup>'
    + (asuOpts.length ? `<optgroup label="${T.Unit} (one at a time)">` + asuOpts.map(x => `<option value="${esc(x.a)}">${T.Unit} ${esc(x.a)} · ${m2(x.area)} m²</option>`).join('') + '</optgroup>' : '');
  sel.value = (list.some(x => x.ctx === keep) || asuOpts.some(x => x.a === keep)) ? keep : nextPolygonContext() || list[0]?.ctx || asuOpts[0]?.a || '';
  $('div-poly').disabled = (!list.length && !asuOpts.length) || !cropTarget?.object3d;
  $('div-split').disabled = !list.length || !cropTarget?.object3d;
  $('div-info').disabled = !all.length;
}
$('div-poly').onclick = () => {
  const ctx = $('div-poly-ctx').value, r = cropTarget;
  if (!ctx || !r?.object3d || !manager.origin) { setMsg(`Click a model and choose ${T.aContext} with a polygon first`); return; }
  const rings = contextPolygons(ctx);
  if (!rings.length) { setMsg(`No polygon found for ${T.context} ${ctx} (are the ${T.unit} / ${T.context} polygon layers loaded?)`); return; }
  // a height for every vertex, only so the outline is drawn on the model's surface: the model's
  // height under it (the cut itself ignores heights), else the model's median height
  const [ox, oy, oz] = manager.origin;
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const ring of rings) for (const [x, y] of ring) { b.minX = Math.min(b.minX, x - ox); b.maxX = Math.max(b.maxX, x - ox); b.minY = Math.min(b.minY, y - oy); b.maxY = Math.max(b.maxY, y - oy); }
  let sampler = null;
  try { sampler = heightSampler(renderer, scene, r.object3d.children, b); } catch { /* flat outline */ }
  // The sampler gives the TOP surface under a point. A vertex on the edge of a wall would then
  // sit on the wall top, far above the floor it outlines; so each vertex takes the LOWEST
  // surface within 25 cm around it (the floor next to the wall). Display only: the cut is a
  // vertical prism and ignores heights.
  const zAt = (x, y) => {
    let best = null;
    for (const [dx, dy] of [[0, 0], ...Array.from({ length: 16 }, (_, k) => { const a = k * Math.PI / 8, rr = k % 2 ? 0.25 : 0.12; return [rr * Math.cos(a), rr * Math.sin(a)]; })]) {
      const z = sampler?.sample(x + dx - ox, y + dy - oy);
      if (z != null && (best === null || z < best)) best = z;
    }
    return (best ?? sampler?.median ?? 0) + oz + 0.02;
  };
  cancelLasso();
  const ctxOf = String(ctx).split('*')[0];
  ed.kind = 'plan'; ed.ctx = ctx; ed.title = ctx.includes('*') ? `Polygon of ${T.unit} ${ctx}` : `Outline of ${T.context} ${ctx}`; ed.hist = [];
  ed.rings = rings.map(ring => { const pts = ring.slice(0, ring.length > 3 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? -1 : undefined).map(([x, y]) => [x, y, zAt(x, y)]); return { pts, orig: pts.map(p => p.slice()) }; });
  if ($('div-open').value !== ctxOf && [...$('div-open').options].some(o => o.value === ctxOf)) { $('div-open').value = ctxOf; $('div-open').onchange?.(); }
  edFrame(); edChanged(true); guideRefresh();
  const dup = polygonDuplicates.get(String(ctx));
  setMsg(`${ed.title} over the model (any height); only this polygon is shown until the cut is made (H hides it too). Adjust the vertices if needed, then Keep inside.`
    + (dup ? ` Note: the database has ${dup.length + 1} overlapping polygons for ${ctx}; the larger (${dup[0].kept.toFixed(1)} m²) is used, ${dup.map(d => `${d.area.toFixed(1)} m²`).join(', ')} left out.` : ''));
  if (dup) toast(`${T.Context} ${ctx} has ${dup.length + 1} overlapping polygons in the database: using the larger one`);
};
let divideBusy = false;
/** Wait until the model manager has finished (re)loading, so a cut never runs on a model that is being replaced. */
async function waitModelsIdle(path, ms = 60000) {
  // Idle has to HOLD. A rescan (after Save part, Remove all cuts on a reloading project…) is queued on applyChain and replaces the
  // model records a moment later: between "queued" and "started" the manager reports nothing loading and still holds the old
  // record, so a single look could return a record that is about to be thrown away (the cut then ran on it and nothing was saved,
  // about one run in six). So: wait for any queued rebuild, then ask for the same record, loaded and quiet, three looks in a row.
  const t0 = Date.now(); let last = null, calm = 0;
  for (;;) {
    await applyChain;
    const s = manager.stats(), m = manager.models.get(path);
    if (!s.loading && m?.object3d) { calm = m === last ? calm + 1 : 1; last = m; if (calm >= 3) return m; } else { calm = 0; last = null; }
    if (Date.now() - t0 > ms) return m || null;
    await new Promise(res => setTimeout(res, 100));
  }
}
$('div-split').onclick = async () => {
  if (divideBusy) return;                         // a second click while a split runs would cut twice
  if (!cropTarget || !folder?.root) return;
  divideBusy = true; $('div-split').disabled = true;
  try { await runDivideSplit(); } finally { divideBusy = false; $('div-split').disabled = false; renderCropPane(); }
};
async function runDivideSplit() {
  // After Remove all cuts / a previous Save the project may still be reloading its models: the
  // record held by cropTarget can then be a stale one. Take the current record once loading ends.
  let r = await waitModelsIdle(cropTarget.path);
  if (!r?.object3d) return;
  if (r !== cropTarget) setCropTarget(r);
  if (r.simplified) { setMsg('This model is a simplified preview: choose Load full detail in its info first, so the saved parts keep every triangle.'); return; }
  const close = $('div-close').value;
  const order = polygonContexts().filter(x => x.ctx !== close || divideExtra.has(x.ctx) || $('div-open').value === x.ctx);
  if (!order.length) { setMsg(`No ${T.context} with a polygon is shown: choose ${T.contexts} first`); return; }
  const sizes = (a) => a < 100 ? a.toFixed(1) : Math.round(a);
  if (!window.confirm(`Cut ${r.name} into ${order.length} part${order.length > 1 ? 's' : ''}, in this order:\n\n` +
      order.map((x, i) => `${i + 1}. ${T.context} ${x.ctx} (${sizes(x.area)} m²)${i === order.length - 1 && order.length > 1 ? ': what is left of its polygon' : ''}`).join('\n') +
      `\n\nEach is saved as a new model; the polygons are used as drawn (to adjust a polygon, use Select by polygon for that ${T.context} instead). Continue?`)) return;
  const saved = [];
  try {
    cancelLasso();
    const wasCutOut = $('div-cutout').checked; $('div-cutout').checked = true;     // the remainder logic needs it
    try {
      for (const x of order) {
        if (manager.models.get(r.path) !== r) {       // the record was replaced while a part was being written: go on with the current one
          const cur = await waitModelsIdle(r.path); if (!cur?.object3d) break;
          r = cur; setCropTarget(r); cropModel(r);
        }
        setMsg(`Cutting ${T.context} ${x.ctx} (${saved.length + 1}/${order.length})…`);
        const cut = { ...makePlanCut(contextPolygons(x.ctx).map(ring => [ring]), 'keep'), t: Date.now() };
        (project.crops[r.path] ||= []).push(cut);
        cropModel(r);
        if (!r.triangles) { $('div-msg').textContent += ` Nothing of the model is left under ${T.context} ${x.ctx}: skipped.`; project.crops[r.path].pop(); cropModel(r); continue; }
        const w = await writeDivisionPart(r, x.ctx, '', '');
        if (!w) { project.crops[r.path].pop(); cropModel(r); continue; }
        afterPartSaved(r, w.partPath);
        ((project.divideDone ||= {})[r.path] ||= []).includes(x.ctx) || project.divideDone[r.path].push(x.ctx);
        saved.push(`${x.ctx} (${w.res.triangles.toLocaleString()} triangles)`);
      }
    } finally { $('div-cutout').checked = wasCutOut; }
    if (saved.length) await rescanAfterParts(r.path);
    $('div-msg').textContent = saved.length ? `Saved ${saved.length} part${saved.length > 1 ? 's' : ''}: ${saved.join(', ')}. Check them in the parts list; the original now shows only what is outside these polygons.` : 'Nothing was saved.';
    markDirty(); renderCropPane(); updateTree();
    if (saved.length) updateDivideGuide();
  } catch (e) { if (e.name !== 'AbortError') alertError(e); }
}

// ---- Context info: the records of the contexts shown, with < > to step through them ----
let ctxInfoIdx = 0;
async function openContextInfo(i) {
  const list = divideGuide ? [...divideGuide.contexts] : [];
  if (!list.length || !project?.joinLayer) { setMsg(`Choose ${T.aContext} first`); return; }
  ctxInfoIdx = (i + list.length) % list.length;
  const ctx = list[ctxInfoIdx], t = divideGuide.trench;
  await openContextPanel(project.joinLayer, project.joinField || null, `${t}/${ctx}`);
  const body = $('popup2-body');
  const nav = document.createElement('div');
  nav.className = 'ctx-nav';
  nav.innerHTML = `<button class="small-btn cn-prev" title="Previous ${T.context} shown (←)">‹</button>
    <b>${T.Context} ${esc(ctx)}</b> <span class="muted">${ctxInfoIdx + 1} of ${list.length} shown</span>
    <button class="small-btn cn-next" title="Next ${T.context} shown (→)">›</button>`;
  body.prepend(nav);
  nav.querySelector('.cn-prev').onclick = () => openContextInfo(ctxInfoIdx - 1);
  nav.querySelector('.cn-next').onclick = () => openContextInfo(ctxInfoIdx + 1);
}
$('div-info').onclick = () => openContextInfo(Math.max(0, divideGuide ? [...divideGuide.contexts].indexOf($('div-open').value) : 0));
window.addEventListener('keydown', (e) => {
  if ($('popup2').hidden || !$('popup2-body').querySelector('.ctx-nav') || e.target.closest?.('input, textarea, select')) return;
  if (e.key === 'ArrowLeft') openContextInfo(ctxInfoIdx - 1);
  if (e.key === 'ArrowRight') openContextInfo(ctxInfoIdx + 1);
});

/** The original model a part list belongs to: the chosen model, or the model the chosen part came from. */
function divideOriginal() {
  const r = cropTarget; if (!r) return null;
  const dp = project?.divideParts || {};
  if (dp[r.path]?.length) return r.path;
  return Object.keys(dp).find(k => dp[k].includes(r.path)) || null;
}
async function renderDivideParts() {
  const wrap = $('div-parts-wrap'), box = $('div-parts');
  const orig = divideOriginal();
  const recs = orig ? project.divideParts[orig].map(p => manager.models.get(p)).filter(Boolean) : [];
  wrap.hidden = !recs.length;
  if (!recs.length) return;
  const t = String(modelTrenchOf(recs[0].path) || trenchCode(trenchDirOf(recs[0])) || '').toUpperCase();
  const list = t ? await contextsOf(t) : [];
  const opts = list.map(c => `<option value="${esc(c.identifier)}">${esc(c.identifier)}${c.title ? `: ${esc(String(c.title).slice(0, 40))}` : ''}</option>`).join('');
  box.innerHTML = recs.map(rec => {
    const cur = rec.key && rec.key.toUpperCase().startsWith(`${t}/`) ? rec.key.slice(t.length + 1) : '';
    return `<div class="div-part ${selModelPath === rec.path ? 'sel' : ''}" data-p="${esc(rec.path)}">
      <div><b>${esc(rec.stem || rec.name)}</b> <span class="muted">${cur ? `→ ${T.context} ${esc(cur)}` : `no ${T.context} yet`}</span></div>
      <div class="row"><button class="small-btn dp-sel" title="Highlight this part in the 3D view">Select part</button>
        <select class="dp-ctx"><option value="">Assign ${T.context}…</option>${opts.replace(`value="${esc(cur)}"`, `value="${esc(cur)}" selected`)}</select></div></div>`;
  }).join('');
  box.querySelectorAll('.div-part').forEach(el => {
    const rec = manager.models.get(el.dataset.p);
    el.querySelector('.dp-sel').onclick = () => {
      highlightModelRow(rec.path);
      setSelection(manager.boxOf([rec.path]));
      manager.setHighlight(new Map([[`path:${rec.path}`, new THREE.Color(0xffd23f)]]));
      if (!rec.object3d?.visible) manager.setModelVisible(rec.path, true);
      zoomSelection();
      box.querySelectorAll('.div-part').forEach(x => x.classList.toggle('sel', x === el));
    };
    el.querySelector('.dp-ctx').onchange = (e) => {
      if (!e.target.value) return;
      reassignModel(rec, t, e.target.value);
      renderDivideParts();
    };
  });
  $('div-remove').disabled = false;
  $('div-auto').onclick = () => {
    // a part's name that holds exactly one context code of this trench (as a whole word) gets that context
    const ids = list.map(c => String(c.identifier));
    let n = 0, unsure = [];
    for (const rec of recs) {
      if (rec.key && String(rec.key).includes('/') && !String(rec.key).endsWith('/')) continue;
      const words = String(rec.stem || rec.name).split(/[^A-Za-z0-9]+/).map(w => w.toLowerCase()).filter(Boolean);
      const hit = ids.filter(id => words.includes(id.toLowerCase()));
      if (hit.length === 1) { reassignModel(rec, t, hit[0]); n++; } else unsure.push(rec.stem || rec.name);
    }
    renderDivideParts();
    setMsg(`${n} part(s) assigned from their names` + (unsure.length ? `; no single ${T.context} found in: ${unsure.join(', ')}` : ''));
  };
}
$('div-remove').onclick = async () => {
  const orig = divideOriginal(); if (!orig) return;
  const recs = project.divideParts[orig].map(p => manager.models.get(p)).filter(Boolean);
  const un = recs.filter(r => !r.key || !String(r.key).includes('/') || String(r.key).endsWith('/'));
  if (un.length && !window.confirm(`${un.map(r => r.stem || r.name).join(', ')} ${un.length > 1 ? 'have' : 'has'} no ${T.context} yet. Remove the original anyway?`)) return;
  manager.setHighlight(null);
  const before = new Set(project.removedModels || []);
  await removeModels([orig]);
  if (!(project.removedModels || []).includes(orig) || before.has(orig)) return;     // cancelled
  // dividing is finished: the original also leaves the Work list, and the parts are what remain
  project.bulkQueue = (project.bulkQueue || []).filter(p => p !== orig);
  logChange('remove original', `${orig} (divided into ${recs.length} part${recs.length === 1 ? '' : 's'})`);
  markDirty(); renderBulkQueue();
  toast(`Original removed from the project; its ${recs.length} part${recs.length === 1 ? '' : 's'} stay. The file is not deleted.`);
};
$('div-hide').onclick = () => {
  const r = cropTarget;
  if (!r) return;
  manager.setModelVisible(r.path, false);
  markDirty(); updateTree(); renderDividePane();
  setMsg(`${r.name} hidden (switch it on again in Contents)`);
};

