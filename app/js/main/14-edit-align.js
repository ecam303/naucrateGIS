// ---------------------------------------------------------------------------
// Align by point pairs (Edit → Align). Maths and the split view: align.js.
// The result is stored in project.transforms (OBJ untouched) and applied on load.
// ---------------------------------------------------------------------------
alignView = new AlignView(renderer, canvas, $('viewport'), {
  onChange: requestRender,
  onPick: (side, p) => alignPicked(side, p),
});
const align = { ref: null, src: null, left: [], right: [], result: null,
                // known points mode: surveyed targets instead of a reference model
                mode: 'model', picks: {}, pickOrder: [], active: 0, names: [] };
// Known points live in the project (project.knownPoints), so one target list serves every
// model of the season. Each is { name, E, N, Z }. align.picks[i] = where point i was
// clicked on the model (absolute coordinates).
const knownPts = () => (project.knownPoints ||= []);
function knownPairs() {
  // the pairs used for the fit: every known point that has been clicked on the model
  const left = [], right = [], names = [], idx = [];
  knownPts().forEach((k, i) => { if (align.picks[i]) { left.push([k.E, k.N, k.Z]); right.push(align.picks[i]); names.push(k.name); idx.push(i); } });
  return { left, right, names, idx };
}
function nextUnpicked(from = 0) {
  const n = knownPts().length;
  for (let k = 0; k < n; k++) { const i = (from + k) % n; if (!align.picks[i]) return i; }
  return Math.min(from, Math.max(n - 1, 0));
}
const isEndOfSeason = (r) => isEoS(r) || /(^|[^a-z])(sos|eos|end[ _-]*of[ _-]*season|base)([^a-z]|$)/i.test(`${r.dir}/${r.name}`);
const alignLabel = (r) => `${r.dir ? `${r.dir}/` : ''}${r.name}`;

/** Move a model to its stored alignment (or back to its file position). */
function applyModelTransform(rec) {
  const obj = rec?.object3d;
  if (!obj || !manager.origin) return;
  const shift = obj.userData.shift || new THREE.Vector3();
  const T = project?.transforms?.[rec.path];
  if (rec.focusBase === undefined) { rec.focusBase = rec.focus; rec.bboxBase = rec.bbox; rec.warningBase = rec.warning; }
  if (T) {
    const L = localMatrix(new THREE.Matrix4().fromArray(T.m), manager.origin);
    obj.matrixAutoUpdate = false;
    obj.matrix.copy(L).multiply(new THREE.Matrix4().makeTranslation(shift.x, shift.y, shift.z));
    rec.focus = rec.focusBase ? rec.focusBase.clone().applyMatrix4(L) : null;
    rec.bbox = rec.bboxBase ? rec.bboxBase.clone().applyMatrix4(L) : null;
    // an aligned local model is georeferenced now
    rec.warning = String(rec.warningBase || '').replace(/Local coordinates \(largest value[\s\S]*?\(local models\)\.\s*/, '').trim() || null;
  } else {
    obj.matrixAutoUpdate = true;
    obj.position.copy(shift); obj.updateMatrix();
    rec.focus = rec.focusBase; rec.bbox = rec.bboxBase; rec.warning = rec.warningBase;
  }
  obj.matrixWorldNeedsUpdate = true;
  obj.updateMatrixWorld(true);
  requestRender();
}

function renderAlignPane() {
  const loaded = [...manager.models.values()].filter(r => r.object3d).sort((a, b) => alignLabel(a).localeCompare(alignLabel(b)));
  if (align.src && !manager.models.get(align.src)?.object3d) align.src = null;
  // Reference list: by default only models of the same trench as the model to align (they
  // overlap it, so they can share points); untick to list every model that is switched on.
  const srcTrench = align.src ? modelTrenchOf(align.src) : null;
  const sameOnly = $('al-same-trench').checked && srcTrench !== null;
  // a reference the user picked by hand stays listed (marked) even from another trench
  const refs = sameOnly ? loaded.filter(r => r.path === align.src || modelTrenchOf(r.path) === srcTrench || (align.refByUser && r.path === align.ref)) : loaded;
  if (align.ref && !refs.some(r => r.path === align.ref)) align.ref = null;
  if (!align.ref || !manager.models.get(align.ref)?.object3d)
    align.ref = refs.find(r => isEndOfSeason(r) && r.path !== align.src)?.path || null;
  $('al-same-note').textContent = sameOnly
    ? `${refs.filter(r => r.path !== align.src).length} in trench ${srcTrench || '(none)'}${loaded.length > refs.length ? ` · ${loaded.length - refs.length} other${loaded.length - refs.length === 1 ? '' : 's'} hidden` : ''}`
    : (align.src ? '' : 'choose the model to align first');
  const opt = (sel, list = loaded) => '<option value="">Choose…</option>' + list.map(r =>
    `<option value="${esc(r.path)}" ${r.path === sel ? 'selected' : ''}>${esc(alignLabel(r))}${isEndOfSeason(r) ? ' (end of season)' : ''}${project.transforms?.[r.path] ? ' ✓aligned' : ''}</option>`).join('');
  $('al-ref').innerHTML = opt(align.ref, refs);
  $('al-src').innerHTML = opt(align.src);
  const on = alignView.active, known = align.mode === 'known';
  document.querySelectorAll('input[name=al-mode]').forEach(r => { r.checked = r.value === align.mode; r.disabled = on; });
  $('al-known').hidden = !known; $('al-ref-label').hidden = known; $('al-same-row').hidden = known;
  $('al-same-trench').disabled = on;
  $('al-src-caption').textContent = known ? 'Model to georeference' : 'Model to align (right)';
  $('al-start').hidden = on; $('al-stop').hidden = !on; $('al-viewbtns').hidden = !on;
  $('al-match-r').hidden = $('al-match-l').hidden = known;
  $('al-preview').closest('label').hidden = known;
  $('al-start').disabled = known ? !align.src || knownPts().length < 2 : !align.ref || !align.src || align.ref === align.src;
  $('al-ref').disabled = $('al-src').disabled = on;
  if (known) renderKnownList();
  // pairs and residuals
  const n = Math.max(align.left.length, align.right.length), res = align.result;
  const short = (p) => p ? `${p[0].toFixed(2)}, ${p[1].toFixed(2)}, ${p[2].toFixed(2)}` : '<span class="muted">pick…</span>';
  const worst = res ? Math.max(...res.residuals) : 0;
  $('al-pairs').innerHTML = known ? '' : n ? `<table class="al-table"><tr><th>#</th><th>Reference (left)</th><th>To align (right)</th><th>Residual</th><th></th></tr>` +
    Array.from({ length: n }, (_, i) => {
      const r = res && i < res.residuals.length ? res.residuals[i] : null;
      const bad = r !== null && res.residuals.length > 3 && r === worst && r > 2.5 * res.rms;
      return `<tr><td>${i + 1}</td><td>${short(align.left[i])}</td><td>${short(align.right[i])}</td>
        <td class="${bad ? 'bad' : ''}">${r === null ? '' : `${(r * 1000).toFixed(1)} mm`}</td>
        <td><button class="small-btn" data-del-pair="${i}" title="Delete this pair">×</button></td></tr>`;
    }).join('') + '</table>' : (on ? '<div class="muted">Click a point on the left model.</div>' : '');
  $('al-pairs').querySelectorAll('[data-del-pair]').forEach(b => b.onclick = () => {
    const i = +b.dataset.delPair; align.left.splice(i, 1); align.right.splice(i, 1); alignChanged();
  });
  const need = $('al-vertical').checked ? 2 : 3;
  const complete = Math.min(align.left.length, align.right.length);
  const unit = known ? 'points' : 'pairs';
  $('al-result').innerHTML = res
    ? `<div class="al-rms ${res.rms > 0.05 ? 'bad' : res.rms > 0.02 ? 'warn' : 'good'}">RMS ${(res.rms * 1000).toFixed(1)} mm from ${complete} ${unit}</div>
       <div class="muted">Moves the model ${Math.hypot(...res.shift).toFixed(3)} m, turns it ${res.angle.toFixed(2)}° about the vertical${$('al-scale').checked ? `, scale × ${res.scale.toFixed(5)}` : ''}.</div>
       ${res.warning ? `<div class="error">${esc(res.warning)}</div>` : ''}
       ${res.rms > 0.05 ? '<div class="error">More than 5 cm: check the pairs (a mis-click, or points on parts of the trench that changed between the two models).</div>' : ''}`
    : (on ? `<div class="muted">${complete}/${need} ${unit}: the fit is shown from ${need} ${unit}.</div>` : '');
  $('al-apply').disabled = !res;
  // aligned models
  const list = Object.entries(project.transforms || {});
  $('al-list').innerHTML = (alignSaveNote ? `<div class="${alignSaveBad ? 'error' : 'muted'} small">${esc(alignSaveNote)}</div>` : '') + (list.length ? list.map(([p, t]) =>
    `<div class="al-done">${esc(manager.models.get(p) ? alignLabel(manager.models.get(p)) : p)}
      <span class="muted">· RMS ${(t.rms * 1000).toFixed(1)} mm${t.ref === 'known points' ? ` to ${t.pairs?.length || ''} known points` : t.ref ? ` to ${esc(manager.models.get(t.ref)?.name || t.ref)}` : ''}</span>
      <button class="small-btn" data-unalign="${esc(p)}" title="Back to the position in the OBJ file">Undo alignment</button></div>`).join('')
    : '<div class="muted">None yet.</div>');
  $('al-list').querySelectorAll('[data-unalign]').forEach(b => b.onclick = () => {
    const p = b.dataset.unalign, rec = manager.models.get(p);
    if (!window.confirm(`Put ${rec?.name || p} back where its OBJ file places it?`)) return;
    const T = project.transforms[p];
    // cuts made after aligning follow the model back
    if (T && project.crops?.[p]) moveCuts(p, new THREE.Matrix4().fromArray(T.m).invert());
    delete project.transforms[p];
    if (rec) { applyModelTransform(rec); cropModel(rec); }
    persistAlignment(p, null, 'undo');
    markDirty(); renderAlignPane(); updateTree();
  });
}
$('al-ref').onchange = (e) => { align.ref = e.target.value || null; align.refByUser = !!align.ref; renderAlignPane(); };
$('al-src').onchange = (e) => { align.src = e.target.value || null; renderAlignPane(); };
$('al-same-trench').onchange = () => renderAlignPane();
document.querySelectorAll('input[name=al-mode]').forEach(r => r.onchange = () => {
  align.mode = r.value; align.left = []; align.right = []; align.picks = {}; align.pickOrder = []; align.result = null;
  renderAlignPane();
});

/** The known points table: choose which point the next click on the model places (●), see
 *  whether it is placed, its residual after the fit, and clear or delete it. */
/** Temporary targets in the 3D scene (Align → known points → Show targets in GIS): a red dot and a
 *  name label at each surveyed point, so you can see where a target should be on the model before
 *  clicking it. Nothing is saved; it is redrawn from the known-point list and cleared when switched
 *  off, when the list is emptied or when a project is opened. */
function clearTargets() {
  for (const o of [...overlay.children]) if (o.userData.kind === 'targets') { overlay.remove(o); o.geometry.dispose(); o.material.dispose(); }
  labels.remove('targets');
  targetHover = null;
}
/** Target points are not labelled permanently (a crowd of names hides the model): the name shows
 *  when the pointer is over a dot. Positions are kept here for the hover test. */
function targetTipAt(e) {
  if (!targetHover) return null;
  const rect = canvas.getBoundingClientRect(), v = new THREE.Vector3();
  let best = null, bd = 12 * 12;
  targetHover.pos.forEach((p, i) => {
    v.copy(p).project(camera);
    if (v.z > 1 || v.z < -1) return;
    const dx = (v.x + 1) / 2 * rect.width - (e.clientX - rect.left), dy = (1 - v.y) / 2 * rect.height - (e.clientY - rect.top);
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = i; }
  });
  if (best === null) return null;
  const k = targetHover.pts[best];
  const placed = align.picks[best] ? 'placed on the model' : 'not yet placed';
  return `<b>${esc(k.name)}</b><br><span class="muted">target · ${placed}<br>E ${k.E.toFixed(3)} · N ${k.N.toFixed(3)} · Z ${k.Z.toFixed(3)}</span>`;
}
function refreshTargets(zoom = false) {
  clearTargets();
  const pts = project ? knownPts() : [];
  const btn = $('al-k-show');
  if (btn) btn.textContent = targetsOn ? 'Hide targets in GIS' : 'Show targets in GIS';
  if (!targetsOn || !pts.length || !manager.origin) { requestRender(); return; }
  const pos = pts.map(k => toLocal([k.E, k.N, k.Z]));
  const g = new THREE.BufferGeometry().setFromPoints(pos);
  const dots = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xff3b30, size: 11, sizeAttenuation: false, depthTest: false, transparent: true }));
  dots.userData.kind = 'targets'; dots.renderOrder = 999;
  overlay.add(dots);
  targetHover = { pos, pts };
  if (zoom) zoomToBox(new THREE.Box3().setFromPoints(pos).expandByScalar(2));
  requestRender();
}
function renderKnownList() {
  refreshTargets();
  const pts = knownPts(), res = align.result, kp = knownPairs();
  const resOf = (i) => { const j = kp.idx.indexOf(i); return res && j >= 0 ? res.residuals[j] : null; };
  const worst = res ? Math.max(...res.residuals) : 0;
  $('al-known-list').innerHTML = pts.length ? `<table class="al-table al-known"><tr><th></th><th>Point</th><th>E</th><th>N</th><th>Z</th><th>On model</th><th>Residual</th><th></th></tr>` +
    pts.map((k, i) => {
      const r = resOf(i), bad = r !== null && res.residuals.length > 3 && r === worst && r > 2.5 * res.rms;
      return `<tr class="${i === align.active && alignView.active ? 'active' : ''}" data-k="${i}">
        <td><input type="radio" name="al-k-active" ${i === align.active ? 'checked' : ''} title="Next click on the model places this point"></td>
        <td>${esc(k.name)}</td><td>${k.E.toFixed(3)}</td><td>${k.N.toFixed(3)}</td><td>${k.Z.toFixed(3)}</td>
        <td>${align.picks[i] ? '✓' : '<span class="muted">–</span>'}</td>
        <td class="${bad ? 'bad' : ''}">${r === null ? '' : `${(r * 1000).toFixed(1)} mm`}</td>
        <td class="nowrap">${align.picks[i] ? `<button class="small-btn" data-unpick="${i}" title="Remove its place on the model">↺</button>` : ''}
          <button class="small-btn" data-delk="${i}" title="Delete this point from the list">×</button></td></tr>`;
    }).join('') + '</table>' : '<div class="muted small">No known points yet.</div>';
  const box = $('al-known-list');
  box.querySelectorAll('input[name=al-k-active]').forEach(r => r.onchange = () => { align.active = +r.closest('tr').dataset.k; alignChanged(); });
  box.querySelectorAll('[data-unpick]').forEach(b => b.onclick = () => {
    const i = +b.dataset.unpick; delete align.picks[i]; align.pickOrder = align.pickOrder.filter(x => x !== i); align.active = i; alignChanged();
  });
  box.querySelectorAll('[data-delk]').forEach(b => b.onclick = () => {
    const i = +b.dataset.delk;
    knownPts().splice(i, 1);
    // re-index the picks above the deleted point
    const picks = {};
    for (const [k, v] of Object.entries(align.picks)) { const n = +k; if (n < i) picks[n] = v; else if (n > i) picks[n - 1] = v; }
    align.picks = picks; align.pickOrder = align.pickOrder.filter(x => x !== i).map(x => (x > i ? x - 1 : x));
    align.active = Math.min(align.active, Math.max(knownPts().length - 1, 0));
    markDirty(); alignChanged();
  });
}
$('al-known-file').onchange = async (e) => {
  const f = e.target.files?.[0]; e.target.value = '';
  if (!f) return;
  const { points, note } = parseKnownPoints(await f.text());
  $('al-known-note').textContent = `${f.name}: ${note}`;
  if (!points.length) return;
  // same name again: the new coordinates replace the old ones
  const list = knownPts();
  for (const p of points) { const j = list.findIndex(k => k.name === p.name); if (j >= 0) list[j] = p; else list.push(p); }
  align.active = nextUnpicked(0);
  markDirty(); renderAlignPane();
};
$('al-k-show').onclick = () => {
  if (!manager.origin) { $('al-known-note').textContent = 'Load a model first: the scene has no position yet.'; return; }
  if (!knownPts().length) { $('al-known-note').textContent = 'The list of known points is empty.'; return; }
  if (alignView.active) { $('al-known-note').textContent = 'Close the split view to see the targets in the main view.'; return; }
  targetsOn = !targetsOn; refreshTargets(targetsOn);
};
$('al-known-clear').onclick = () => {
  if (knownPts().length && !window.confirm('Clear the list of known points?')) return;
  project.knownPoints = []; targetsOn = false; align.picks = {}; align.pickOrder = []; align.active = 0;
  markDirty(); alignChanged();
};
$('al-k-add').onclick = () => {
  const v = (id) => +String($(id).value).replace(',', '.');
  const name = $('al-k-name').value.trim() || String(knownPts().length + 1);
  if (['al-k-e', 'al-k-n'].some(id => $(id).value.trim() === '' || isNaN(v(id)))) { $('al-known-note').textContent = 'Type at least E and N.'; return; }
  knownPts().push({ name, E: v('al-k-e'), N: v('al-k-n'), Z: $('al-k-z').value.trim() === '' ? 0 : v('al-k-z') });
  for (const id of ['al-k-name', 'al-k-e', 'al-k-n', 'al-k-z']) $(id).value = '';
  markDirty(); renderAlignPane();
};
$('btn-align').onclick = () => { if (tool === 'crop') setTool('select'); openPane('align'); };

function startAlign() {
  manager.lodSuspended = true; manager.lodFull();   // point picking needs the exact surface
  navigator3d.setHidden(true);              // the split view has its own two cameras
  const ref = manager.models.get(align.ref), src = manager.models.get(align.src);
  if (align.mode === 'known') {
    if (!src?.object3d) return;
    align.left = []; align.right = []; align.result = null; align.picks = {}; align.pickOrder = [];
    align.active = nextUnpicked(0);
    $('popup').hidden = true; $('labels').hidden = true; $('viewtools').hidden = true;
    alignView.background = scene.background;
    alignView.open(null, src.object3d, ['', `Georeference: ${src.name} · click the chosen known point`]);
    alignChanged();
    return;
  }
  if (!ref?.object3d || !src?.object3d) {
    const wait = [!ref?.object3d && 'the reference', !src?.object3d && 'the model to align'].filter(Boolean).join(' and ');
    setMsg(`Still loading ${wait}: switch it on in Contents and press Start picking again once it is drawn`);
    return;
  }
  align.left = []; align.right = []; align.result = null;
  $('popup').hidden = true;
  $('labels').hidden = true; $('viewtools').hidden = true;
  alignView.background = scene.background;
  alignView.open(ref.object3d, src.object3d, [`Reference: ${ref.name}`, `To align: ${src.name}`]);
  // on the left view itself: the ghost of the model being aligned, on/off and its transparency
  const ctl = document.createElement('div');
  ctl.className = 'align-ghost';
  ctl.innerHTML = `<label><input type="checkbox" id="al-ghost" ${$('al-preview').checked ? 'checked' : ''}> Ghost of the aligned model</label>
    <input type="range" id="al-ghost-op" min="0.15" max="1" step="0.05" value="${alignView.ghostOpacity ?? 0.55}" title="Ghost transparency">
    <span class="muted">(G)</span>`;
  // clicks here must not pick points or turn the view
  for (const ev of ['pointerdown', 'pointerup', 'wheel']) ctl.addEventListener(ev, (e) => e.stopPropagation());
  alignView.L.div.appendChild(ctl);
  ctl.querySelector('#al-ghost').onchange = (e) => { $('al-preview').checked = e.target.checked; alignChanged(); };
  ctl.querySelector('#al-ghost-op').oninput = (e) => alignView.setGhostOpacity(+e.target.value);
  renderAlignPane();
}
function stopAlign() {
  manager.lodSuspended = false; scheduleLod();
  navigator3d.setHidden(false);
  if (!alignView.active) return;
  alignView.close();
  $('labels').hidden = false; $('viewtools').hidden = false;
  if (currentPane === 'align') renderAlignPane();
  requestRender();
}
$('al-start').onclick = startAlign;
$('al-stop').onclick = stopAlign;
$('al-match-r').onclick = () => alignView.matchView('left');
$('al-match-l').onclick = () => alignView.matchView('right');
$('al-undo').onclick = () => {
  if (align.mode === 'known') {
    const i = align.pickOrder.pop();
    if (i !== undefined) { delete align.picks[i]; align.active = i; }
    return alignChanged();
  }
  // the most recent click: the side with more points (or the right one of the last pair)
  if (align.left.length > align.right.length) align.left.pop(); else if (align.right.length) align.right.pop(); else align.left.pop();
  alignChanged();
};
$('al-clear').onclick = () => { align.left = []; align.right = []; align.picks = {}; align.pickOrder = []; align.active = 0; alignChanged(); };
$('al-scale').onchange = $('al-vertical').onchange = $('al-preview').onchange = () => {
  const g = document.getElementById('al-ghost'); if (g) g.checked = $('al-preview').checked;
  alignChanged();
};
// G: ghost on / off while picking (quick look at the fit without moving the mouse away)
document.addEventListener('keydown', (e) => {
  const typing = /select|textarea/i.test(e.target.tagName) || (e.target.tagName === 'INPUT' && !/checkbox|range|radio|button/i.test(e.target.type));
  if (!alignView?.active || e.key.toLowerCase() !== 'g' || typing || e.ctrlKey || e.metaKey) return;
  $('al-preview').checked = !$('al-preview').checked;
  $('al-preview').onchange();
});

function alignPicked(side, p) {
  if (align.mode === 'known') {
    if (!knownPts().length) return;
    const i = align.active;
    align.picks[i] = toAbs(p);
    align.pickOrder = align.pickOrder.filter(x => x !== i).concat(i);
    align.active = nextUnpicked(i + 1);          // ready for the next point in the list
    return alignChanged();
  }
  (side === 'left' ? align.left : align.right).push(toAbs(p));
  alignChanged();
}
function alignChanged() {
  if (align.mode === 'known') {
    const kp = knownPairs();
    align.left = kp.left; align.right = kp.right; align.names = kp.names;
    align.result = solveAlignment(align.right, align.left, { scale: $('al-scale').checked, vertical: $('al-vertical').checked });
    if (alignView.active) alignView.setMarks({ right: kp.right.map(toLocal) }, null, { right: kp.names });
    return renderAlignPane();
  }
  const n = Math.min(align.left.length, align.right.length);
  align.result = solveAlignment(align.right.slice(0, n), align.left.slice(0, n),
                                { scale: $('al-scale').checked, vertical: $('al-vertical').checked });
  if (alignView.active) {
    const waiting = align.left.length > align.right.length ? 'right' : align.right.length > align.left.length ? 'left' : null;
    alignView.setMarks({ left: align.left.map(toLocal), right: align.right.map(toLocal) }, waiting === 'right' ? 'left' : waiting === 'left' ? 'right' : null);
    const src = manager.models.get(align.src);
    alignView.setPreview(align.result && $('al-preview').checked ? src.object3d : null,
                         align.result ? localMatrix(align.result.m, manager.origin) : null);
  }
  renderAlignPane();
}

/** Cuts are stored in absolute coordinates: when a model moves by D, its cuts move with it. */
function moveCuts(path, D) {
  const inv = D.clone().invert();
  if (!project.crops?.[path]) return;
  project.crops[path] = project.crops[path].map(cut => {
    if (cut.kind === 'plan') {            // a plan polygon moves with the model (E, N only)
      const mv = (p) => { const v = new THREE.Vector3(p[0], p[1], 0).applyMatrix4(D); return [v.x, v.y]; };
      return { ...cut, polys: cut.polys.map(rs => rs.map(r => r.map(mv))) };
    }
    return { ...cut, m: new THREE.Matrix4().fromArray(cut.m).multiply(inv).toArray() };
  });
}

// ---- Alignments are kept permanently: in project.transforms AND in alignments.3dgis ----
// A second, independent file in the project folder holds every alignment ever applied (with its
// history), so an alignment survives a project file that was not saved, was overwritten by an
// older copy, or was started afresh. On opening, an alignment found there for a model that the
// project has none for is restored; "Undo alignment" is recorded too, so it is not brought back.
const ALIGN_FILE = 'alignments.3dgis';
async function readAlignFile() {
  try {
    const b = await readSidecar(folder.root, ALIGN_FILE);
    const d = JSON.parse(new TextDecoder().decode(b));
    return d && typeof d.models === 'object' ? d : { version: 1, models: {} };
  } catch { return { version: 1, models: {} }; }
}
/** Record an alignment (T = the transform) or its removal (T = null) for a model path. Returns true when written. */
async function persistAlignment(path, T, action) {
  logChange(action === 'apply' ? 'align' : `alignment ${action}`, `${path}${T?.rms != null ? ` (RMS ${(T.rms * 1000).toFixed(1)} mm${T.ref ? `, to ${T.ref}` : ''})` : ''}`);
  if (!folder?.canWrite || !folder.root) return false;
  try {
    if (!(await ensurePermission(folder.root))) return false;
    const d = await readAlignFile();
    const e = (d.models[path] ||= { current: null, history: [] });
    e.current = T ? JSON.parse(JSON.stringify(T)) : null;
    e.history.push({ action, at: new Date().toISOString(), ...(T ? { m: T.m, ref: T.ref, rms: T.rms, mode: T.mode } : {}) });
    if (e.history.length > 30) e.history = e.history.slice(-30);
    await writeSidecar(folder.root, '', ALIGN_FILE, new TextEncoder().encode(JSON.stringify(d, null, 1)));
    return true;
  } catch (err) { console.warn('alignment backup failed', err); return false; }
}
async function restoreAlignments(models) {
  if (!folder?.canWrite || !folder.root || !project) return;
  const d = await readAlignFile();
  const have = new Set((models || []).map(m => m.path));
  const back = [];
  for (const [path, e] of Object.entries(d.models || {})) {
    if (e.current && have.has(path) && !project.transforms?.[path]) {
      (project.transforms ||= {})[path] = e.current; back.push(path);
    }
  }
  if (back.length) {
    markDirty();
    setTimeout(() => setMsg(`${back.length} alignment${back.length > 1 ? 's' : ''} restored from alignments.3dgis (the project file did not have ${back.length > 1 ? 'them' : 'it'})`), 800);
  }
}

$('al-apply').onclick = async () => {
  if (folder?.canWrite && folder.root) await ensurePermission(folder.root).catch(() => {});   // first await: still inside the click
  const res = align.result, rec = manager.models.get(align.src);
  if (!res || !rec) return;
  const old = project.transforms?.[rec.path] ? new THREE.Matrix4().fromArray(project.transforms[rec.path].m) : new THREE.Matrix4();
  const M = new THREE.Matrix4().multiplyMatrices(res.m, old);          // this alignment after any earlier one
  const n = Math.min(align.left.length, align.right.length);
  if (project.crops?.[rec.path]) moveCuts(rec.path, res.m);
  const known = align.mode === 'known';
  (project.transforms ||= {})[rec.path] = {
    m: M.toArray(), ref: known ? 'known points' : align.ref, rms: res.rms, scale: res.scale,
    mode: $('al-vertical').checked ? 'vertical' : $('al-scale').checked ? 'similarity' : 'rigid',
    pairs: Array.from({ length: n }, (_, i) => ({ ...(known ? { name: align.names[i] } : {}), to: align.left[i], from: align.right[i], residual: res.residuals[i] })),
    at: new Date().toISOString(),
  };
  stopAlign();
  applyModelTransform(rec);
  cropModel(rec);
  align.left = []; align.right = []; align.result = null; align.picks = {}; align.pickOrder = [];
  markDirty(); renderAlignPane(); updateTree();
  setSelection(manager.boxOf([rec.path]));
  const what = `${known ? 'Georeferenced' : 'Aligned'} ${rec.name} ${known ? `to ${n} known points` : `to ${manager.models.get(align.ref)?.name}`}: RMS ${(res.rms * 1000).toFixed(1)} mm`;
  setMsg(what);
  // permanent: written to the project file and to alignments.3dgis right now, not left to the autosave
  const backup = await persistAlignment(rec.path, project.transforms[rec.path], 'apply');
  let saved = false;
  if (folder?.canWrite) saved = await save();
  alignSaveNote = saved && backup ? `Saved: the alignment of ${rec.name} is in the project file and in alignments.3dgis.`
    : `NOT saved to disk: ${folder?.canWrite ? 'the folder needs write access (press Ctrl+S and allow it)' : 'this folder is read-only for the browser'}. The alignment is only in this browser tab until the project is saved.`;
  alignSaveBad = !(saved && backup);
  renderAlignPane();
  setMsg(`${what}. ${alignSaveBad ? 'NOT saved yet: press Ctrl+S.' : 'Saved.'}`);
};

