// ---------------------------------------------------------------------------
// Bulk finds (Bulk finds tab): pottery, obsidian... totals per ASU or context, drawn
// on the ASU / context polygons as graduated colours or as dots (one dot per N objects,
// coloured by category). Totals come from the server ([bulk.*] in config.toml); the
// polygons are the database layers already in the project (draped onto the models).
// Stored in project.bulk, so they save and reopen; rows are re-fetched on open.
// ---------------------------------------------------------------------------
let bulkSources = [];
const bulkRuntime = new Map();     // id -> { rows, mesh, error, legend, perFeature, unassigned }
async function loadBulkSources() {
  try { bulkSources = await api.bulkSources(); } catch { bulkSources = []; }
  if (currentPane === 'bulk') renderBulkPane();
}
// Bulk finds pane. Choices: what to count (source, measure, split), where (project/area,
// trench, context: each list filtered by the one above), show per (ASU / context / trench /
// area) and draw as (coloured polygons or dots). See the "How bulk finds work" text in the pane.
const BULK_LEVEL = { get asus() { return T.unit; }, context_polygons: 'context', trenches: 'trench', areas: 'area' };   // asus: read when used, so a word changed in Settings shows at once
const areaKeyOf = (t) => {
  const i = t && dbTrenchInfo.get(String(t).toUpperCase());
  return i && (i.project || i.area) ? [i.project, i.area].filter(Boolean).join(' › ') : null;
};
const trenchCodeOfProps = (p) => String(p?.code ?? p?.identifier ?? p?.name ?? p?.title ?? '').replace(/^\s*trench\s*/i, '').trim().toUpperCase();

/** ASU -> context -> trench lookups, from the ASU and context polygon layers. */
/** The ASU / context links, read once: tabs that ask at the same time (Correlations asks for the links twice) share one read. */
let bulkLinkPromise = null;
function getBulkLinks() {
  if (bulkLinkCache) return Promise.resolve(bulkLinkCache);
  return bulkLinkPromise ||= bulkLinks().then(l => (bulkLinkCache = l)).finally(() => { bulkLinkPromise = null; });
}
async function bulkLinks() {
  const asu = new Map(), ctx = new Map();
  // the three reads (context polygons, ASUs, the database's ASU → context table) are independent: they are asked for at the same time
  const names = ['context_polygons', 'asus'].filter(n => layerDef(n));
  const [loaded, extra] = await Promise.all([
    Promise.all(names.map(n => bulkTarget(n).catch(() => null))),
    api.asuLinks().catch(() => null)]);
  for (const [name, r] of names.map((n, i) => [n, loaded[i]])) {
    if (!r) continue;
    for (const f of r.rt.features) {
      const p = f.properties || {};
      if (name === 'asus') {
        asu.set(String(f.id), { ctx: p.context_uuid ? String(p.context_uuid) : null, trench: p.trench || null });
        if (p.context_uuid && !ctx.has(String(p.context_uuid))) ctx.set(String(p.context_uuid), { trench: p.trench || null, label: p.context, phase: p.phase || null });
      } else ctx.set(String(f.id), { trench: p.trench || null, label: p.context ?? p.identifier, phase: p.phase || null });
    }
  }
  // Bags are recorded against an ASU, and many ASUs have no drawn polygon (or sit in a context with none):
  // the database's own ASU -> context table fills every ASU the layers did not list, so their counts reach the context.
  try {
    if (!extra) throw new Error(`no ${T.unit} links`);
    for (const r of extra) {
      if (!r.asu || !r.context || asu.has(String(r.asu))) continue;
      asu.set(String(r.asu), { ctx: String(r.context), trench: r.trench || null });
      if (!ctx.has(String(r.context))) ctx.set(String(r.context), { trench: r.trench || null, label: r.context_number });
    }
  } catch { /* older server: only the ASUs with polygons are linked */ }
  return { asu, ctx };
}

let bulkLinkCache = null;
// Material -> data -> only ...: the first list is the kind of find (pottery, obsidian, animal bone, shell, metal, samples),
// the second what is recorded for it (analysed objects, bag counts ...). Animal bone, shell and any other type of bag the
// database knows come from the bag totals, filtered to that bag type. "Only" narrows any source to one value of a column.
const MAT_ALL = '*all', MAT_BAG = 'bag:';
let bagTypes = [], bagTypesFor = null;
const bagSource = () => bulkSources.find(b => !b.error && b.category === 'bag_type') || bulkSources.find(b => !b.error && !b.material && /^bag totals/i.test(b.label));
async function loadBagTypes() {
  const bs = bagSource(); if (!bs || bagTypesFor === bs.name) return;
  bagTypesFor = bs.name;
  try { bagTypes = (await api.bulkValues(bs.name, bs.category || 'bag_type')).map(x => x.v); } catch { bagTypes = []; }
  if (currentPane === 'bulk') renderBulkPane();
}
/** Tables in this project that can be summed up on polygons like database records: a layer (e.g. imported from a GeoPackage)
 *  with a context uuid column. Soil chemistry readings and bone counts are typical. */
function localBulkSources() {
  if (!project) return [];
  const out = [], idLike = /^(fid|id|reading|samplebag|context|source|trench|asu|_.*)$/i;
  for (const q of project.queries) {
    if (!q.local) continue;
    const feats = geoFeatures(q); if (!feats.length) continue;
    const fields = (q.fields || []).filter(f => !f.startsWith('_'));
    const uf = fields.find(f => /^context_?uuid$/i.test(f)) || fields.find(f => /uuid/i.test(f) && /context|ctx/i.test(f));
    if (!uf) continue;
    const isNum = (f) => { let any = false; for (const x of feats) { const v = x.properties?.[f]; if (v === null || v === undefined || v === '') continue; if (!Number.isFinite(Number(v))) return false; any = true; } return any; };
    const numeric = fields.filter(f => f !== uf && !idLike.test(f) && !/_error$/i.test(f) && isNum(f));
    if (!numeric.length) continue;
    const hasErr = fields.some(f => /_error$/i.test(f));
    out.push({ name: `local:${q.id}`, label: q.name, material: `local:${q.id}`, materialLabel: `${q.name} (table in this project)`, local: true, qid: q.id, uuidField: uf,
      numeric, soilLike: hasErr, shareCols: numeric.filter(f => feats.every(x => { const v = Number(x.properties?.[f]); return !Number.isFinite(v) || (v >= 0 && v <= 1); })),
      note: `${fmtNum(feats.length)} rows, tied to ${T.contexts} by ${uf}.` });
  }
  return out;
}
// ---- Tables linked as "finds counted by context" (Project → Data → Tables… → Linked data): sources for Bulk finds, Charts, the Lasso ----
// Matching a table's rows to contexts needs the list of contexts (from the database), so it is done once and kept until the links or
// the tables change (linkedFindSig says when). With no database the rows are kept without a context and the pane says so.
let linkedFinds = [], linkedFindsFor = null, linkedFindsBusy = null;
const linkedFindSig = () => !project ? '' : (project.links || []).filter(l => l.kind === 'find').map(l => { const tb = (project.tables || []).find(x => x.id === l.tableId);
  return `${l.id}:${l.tableId}:${JSON.stringify(l.map)}:${tb ? tb.rows.length + 'x' + tb.columns.length : 'gone'}`; }).join('|');
async function loadLinkedFinds() {
  const sig = linkedFindSig();
  if (sig === linkedFindsFor) return linkedFinds;
  if (!sig) { linkedFindsFor = sig; return (linkedFinds = []); }
  return linkedFindsBusy ||= (async () => {
    try {
      const contexts = await loadLinkContexts({ trenches: () => dbTrenchList || [...new Set([...manager.groups.values()].map(trenchOf).filter(Boolean))].sort(), contextsOf: (t) => contextsOf(t) });
      linkedFinds = findSources(project, contexts); linkedFindsFor = sig;
    } finally { linkedFindsBusy = null; }
    if (currentPane === 'bulk') renderBulkPane();
    return linkedFinds;
  })();
}
/** A linked finds table offered in the Bulk finds pane like a table of the project: its number columns can be summed per context,
 *  split by its kind-of-find column. */
function linkedBulkSources() {
  if (!project) return [];
  if (linkedFindSig() !== linkedFindsFor) { loadLinkedFinds().catch(() => {}); return []; }       // not matched yet: the pane is drawn again when it is
  return linkedFinds.filter(s => s.numeric.length || s.category).map(s => ({ name: `link:${s.id}`, label: s.name, material: `link:${s.id}`, materialLabel: `${s.name} (linked table)`, local: true,
    qid: `link:${s.id}`, uuidField: 'context_uuid', numeric: s.numeric, soilLike: false, shareCols: [], catField: s.category, countField: s.count,
    note: `${fmtNum(s.total)} rows of your table; ${fmtNum(s.matched)} found their ${T.context}${s.total - s.matched ? `, ${fmtNum(s.total - s.matched)} did not` : ''}.${s.category ? ` Split by ${s.category}.` : ''}` }));
}
/** The rows of a table-like source as features: a layer of the project, or a linked table (its columns as properties plus context_uuid). */
function localFeats(qid) {
  if (String(qid).startsWith('link:')) { const s = linkedFinds.find(x => `link:${x.id}` === qid); return s ? s.rows.map(r => ({ properties: { ...r.props, context_uuid: r.link } })) : null; }
  const q = project.queries.find(x => x.id === qid); return q ? geoFeatures(q) : null;
}
const allBulkSources = () => [...bulkSources, ...localBulkSources(), ...linkedBulkSources()];
function bulkMaterials() {
  const out = [], seen = new Set();
  for (const b of allBulkSources()) if (b.material && !seen.has(b.material)) { seen.add(b.material); out.push({ id: b.material, label: b.materialLabel || b.material }); }
  const known = new Set(out.map(m => m.id.toLowerCase().split(' ')[0]));
  if (bagSource()) {
    for (const t of bagTypes) if (!known.has(String(t).toLowerCase())) out.push({ id: MAT_BAG + t, label: `${t} (${T.bag} totals)` });
    out.push({ id: MAT_ALL, label: `All materials (every ${T.bag})` });
  }
  return out;
}
const sourcesOfMaterial = (m) => (m.startsWith(MAT_BAG) || m === MAT_ALL) ? bulkSources.filter(b => !b.material) : allBulkSources().filter(b => b.material === m);
const bkFilterCache = new Map();
function renderBulkPane() {
  loadBagTypes();
  const sel = $('bk-source'), cur = sel.value;
  const mats = bulkMaterials(), matSel = $('bk-material'), prevMat = matSel.value;
  matSel.innerHTML = mats.length ? mats.map(m => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join('') : '<option value="">(no [bulk] sources in config.toml)</option>';
  matSel.value = mats.some(m => m.id === prevMat) ? prevMat : (mats[0]?.id || '');
  const opt = (b) => `<option value="${esc(b.name)}" ${b.error ? 'disabled' : ''}>${esc(String(b.label).replace(/^Bag totals:\s*/i, ''))}${b.error ? ' (error)' : ''}</option>`;
  const here = sourcesOfMaterial(matSel.value);
  sel.innerHTML = here.map(opt).join('') || '<option value="">(nothing recorded for this material)</option>';
  const analysedFirst = here.find(b => !/^bag totals/i.test(b.label) && !b.error) || here.find(b => !b.error);
  if (cur && here.some(b => b.name === cur)) sel.value = cur; else if (analysedFirst) sel.value = analysedFirst.name;
  const src = allBulkSources().find(b => b.name === sel.value);
  $('bk-note').textContent = src?.error || (matSel.value.startsWith(MAT_BAG) ? `${TW.Bag} totals counted per ${TW.bag}, only the ${TW.bags} of type “${matSel.value.slice(MAT_BAG.length)}”. ` : '') + (src?.note || '');
  // keep the user's choices unless the source changed
  const same = sel.dataset.shown === sel.value + '|' + matSel.value;
  const prevM = $('bk-measure').value, prevC = $('bk-category').value;
  sel.dataset.shown = sel.value + '|' + matSel.value;
  const loc = !!src?.local;
  $('bk-local').hidden = !loc; $('bk-measure').closest('label').hidden = loc; $('bk-cat-wrap').hidden = loc; $('bk-filter').hidden = loc;
  if (loc) renderLocalBulkControls(src, same);
  $('bk-measure').innerHTML = '<option value="count">Number of records</option>' +
    (src?.numeric || []).map(c => `<option value="sum:${esc(c)}">Sum of ${esc(c)}</option>`).join('');
  $('bk-measure').value = same && prevM ? prevM : (src?.measure || 'count');
  const catFields = loc ? [] : (src?.fields || []).filter(f => !/^(uuid|link|bag|created_|updated_|sherd$|piece$|find$|identifier$|description$|comment$)/i.test(f));
  $('bk-category').innerHTML = '<option value="">(no split)</option>' + catFields.map(c => `<option>${esc(c)}</option>`).join('');
  $('bk-category').value = same ? prevC : (matSel.value.startsWith(MAT_BAG) ? '' : (src?.category || ''));
  // Only <column> = <value>
  const ff = $('bk-ffield'), fv = $('bk-fvalue'), prevF = ff.value, prevV = fv.value;
  ff.innerHTML = '<option value="">(no filter)</option>' + catFields.map(c => `<option>${esc(c)}</option>`).join('');
  ff.value = same && catFields.includes(prevF) ? prevF : '';
  fv.hidden = !ff.value;
  if (ff.value) {
    const key = `${src.name}|${ff.value}`;
    if (bkFilterCache.has(key)) { fv.innerHTML = bkFilterCache.get(key).map(v => `<option value="${esc(v.v)}">${esc(v.v)} (${fmtNum(v.n)})</option>`).join(''); if (prevV && [...fv.options].some(o => o.value === prevV)) fv.value = prevV; }
    else { fv.innerHTML = '<option value="">loading…</option>'; api.bulkValues(src.name, ff.value).then(v => { bkFilterCache.set(key, v); renderBulkPane(); }).catch(() => { bkFilterCache.set(key, []); renderBulkPane(); }); }
  }
  // Where: project/area -> trench -> context
  const prevA = $('bk-area').value, prevT = $('bk-trench').value, prevX = $('bk-context').value;
  const areas = [...new Set((dbTrenchList || []).map(areaKeyOf).filter(Boolean))].sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
  $('bk-area').innerHTML = '<option value="">All</option>' + areas.map(a => `<option>${esc(a)}</option>`).join('');
  $('bk-area').value = areas.includes(prevA) ? prevA : '';
  const trenches = (dbTrenchList || [...new Set([...manager.groups.values()].map(trenchOf).filter(Boolean))])
    .filter(t => !$('bk-area').value || areaKeyOf(t) === $('bk-area').value);
  $('bk-trench').innerHTML = `<option value="">All${$('bk-area').value ? ' in this area' : ''}</option>` + trenches.map(t => `<option value="${esc(t)}">Trench ${esc(t)}</option>`).join('');
  $('bk-trench').value = trenches.includes(prevT) ? prevT : '';
  const T = $('bk-trench').value;
  const ctxs = T && bulkLinkCache ? [...bulkLinkCache.ctx].filter(([, c]) => String(c.trench || '').toUpperCase() === T.toUpperCase())
    .sort((x, y) => String(x[1].label).localeCompare(String(y[1].label), undefined, { numeric: true })) : [];
  $('bk-context').innerHTML = `<option value="">${T ? 'All in this trench' : 'Choose a trench first'}</option>` +
    ctxs.map(([u, c]) => `<option value="${esc(u)}">${TW.Context} ${esc(c.label)}</option>`).join('');
  $('bk-context').value = ctxs.some(([u]) => u === prevX) ? prevX : '';
  $('bk-context').disabled = !T;
  if (T && !bulkLinkCache && project) bulkLinks().then(l => { bulkLinkCache = l; renderBulkPane(); }).catch(() => {});
  const targets = [...$('bk-target').options];
  targets.forEach(o => { o.disabled = !layerDef(o.value === 'areas' ? 'trenches' : o.value) || (o.value === 'areas' && !areas.length); });
  $('bk-choro').hidden = $('bk-display').value === 'dots';
  $('bk-div-wrap').hidden = $('bk-display').value !== 'diversity';
  $('bk-dots-wrap').hidden = $('bk-display').value !== 'dots';
  $('bk-run').disabled = !project || !src || !!src.error;
}
['bk-material', 'bk-source', 'bk-display', 'bk-area', 'bk-trench', 'bk-context', 'bk-ffield'].forEach(id => { $(id).onchange = renderBulkPane; });
/** Controls for a table in the project: the column, the statistic, the below-detection value, the split columns. */
function renderLocalBulkControls(src, same) {
  const keep = { stat: $('bk-lstat').value, col: $('bk-lcol').value, col2: $('bk-lcol2').value, mul: $('bk-lmul').value, bdl: $('bk-lbdl').value, mode: $('bk-lbdlmode').value };
  const opts = (list, none) => (none ? '<option value="">(none)</option>' : '') + list.map(c => `<option>${esc(c)}</option>`).join('');
  $('bk-lcol').innerHTML = opts(src.numeric); $('bk-lcol2').innerHTML = opts(src.numeric);
  const feats = localFeats(src.qid) || [];
  $('bk-lmul').innerHTML = opts(src.numeric, true);
  const taxaNow = new Set([...$('bk-ltaxa').querySelectorAll('input:checked')].map(i => i.value));
  const share = src.shareCols.filter(c => !/^(nisp|total|count|n)$/i.test(c));
  $('bk-ltaxa').innerHTML = (src.shareCols.length >= 2 ? share : src.numeric).map(c => `<label class="block"><input type="checkbox" value="${esc(c)}" ${same ? (taxaNow.has(c) ? 'checked' : '') : (src.shareCols.length >= 2 ? 'checked' : '')}> ${esc(c)}</label>`).join('');
  if (same) { for (const [id, v] of [['bk-lstat', keep.stat], ['bk-lcol', keep.col], ['bk-lcol2', keep.col2], ['bk-lmul', keep.mul]]) if ([...$(id).options].some(o => o.value === v)) $(id).value = v; $('bk-lbdl').value = keep.bdl; $('bk-lbdlmode').value = keep.mode; }
  else {
    $('bk-lstat').value = src.soilLike ? 'median' : src.shareCols.length >= 2 ? 'taxa' : 'sum';
    if (src.catField !== undefined) { $('bk-lstat').value = src.numeric.length ? 'sum' : 'n'; if (src.countField) $('bk-lcol').value = src.countField; }
    if (src.numeric.length > 1) $('bk-lcol2').selectedIndex = 1;
    const nisp = src.numeric.find(c => /^nisp$/i.test(c)); if (nisp) $('bk-lmul').value = nisp;
    // the placeholder an instrument writes for "not detected": a value that fills a large share of one column
    let ph = ''; if (src.soilLike) { const cnt = new Map(); for (const x of feats.slice(0, 500)) for (const c of src.numeric) { const v = Number(x.properties[c]); if (Number.isFinite(v)) cnt.set(v, (cnt.get(v) || 0) + 1); }
      const top = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0]; if (top && top[1] >= 0.05 * Math.min(500, feats.length) * 2 && !Number.isInteger(top[0])) ph = String(top[0]); }
    $('bk-lbdl').value = ph; $('bk-lbdlmode').value = 'skip';
  }
  const st = $('bk-lstat').value;
  $('bk-lcol-wrap').hidden = ['n', 'taxa'].includes(st); $('bk-lcol2-wrap').hidden = st !== 'ratio';
  $('bk-ltaxa-wrap').hidden = st !== 'taxa'; $('bk-lbdl-wrap').hidden = ['taxa', 'sum', 'n'].includes(st) && !$('bk-lbdl').value;
}
['bk-lstat'].forEach(id => { $(id).onchange = renderBulkPane; });
/** Rows for a table in the project: { link: context uuid, value, bdl?, category? } (see buildBulk). */
function localBulkRows(b) {
  const L = b.local, feats = localFeats(L.qid);
  if (!feats) throw new Error('The table this was made from is not in the project any more.');
  const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  const isBdl = (v) => Number.isFinite(L.bdl) && Math.abs(v - L.bdl) < 1e-9;
  const rows = [];
  for (const f of feats) {
    const p = f.properties || {}, raw = p[L.uuidField], link = raw ? String(raw).replace(/[{}]/g, '').trim().toLowerCase() : null;
    if (L.stat === 'taxa') {
      const mul = L.mul ? num(p[L.mul]) : 1;
      if (L.mul && mul === null) continue;
      for (const c of L.taxa) { const v = num(p[c]); if (v) rows.push({ link, value: v * mul, category: c }); }
      continue;
    }
    const kind = L.cat ? (String(p[L.cat] ?? '').trim() || '(none)') : undefined;         // a linked finds table: split by its kind-of-find column
    if (L.stat === 'n') { rows.push({ link, value: 1, category: kind }); continue; }
    if (L.stat === 'ratio') {
      const a = num(p[L.col]), d = num(p[L.col2]);
      const bd = (a !== null && isBdl(a)) || (d !== null && isBdl(d));
      rows.push({ link, value: !bd && a !== null && d !== null && d !== 0 ? a / d : (bd && L.bdlMode === 'zero' && d ? 0 : null), bdl: bd }); continue;
    }
    const v = num(p[L.col]);
    if (L.stat === 'bdl') { if (v !== null) rows.push({ link, value: isBdl(v) ? 100 : 0, bdl: isBdl(v) }); continue; }
    if (v === null) continue;
    const bd = isBdl(v);
    rows.push({ link, value: bd ? (L.bdlMode === 'zero' ? 0 : null) : v, bdl: bd, ...(kind !== undefined && L.stat === 'sum' ? { category: kind } : {}) });
  }
  return rows;
}
const LOCAL_STATS = { median: 'median', mean: 'mean', max: 'max', min: 'min', bdl: 'mean', ratio: 'median' };
const statOf = (vals, how) => { if (!vals.length) return null; if (how === 'max') return Math.max(...vals); if (how === 'min') return Math.min(...vals);
  if (how === 'mean') return vals.reduce((a, c) => a + c, 0) / vals.length; const v = [...vals].sort((x, y) => x - y); return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2; };
function describeLocal(L) {
  const w = { median: 'median', mean: 'mean', max: 'highest', min: 'lowest', sum: 'sum' };
  if (L.stat === 'n') return 'number of readings';
  if (L.stat === 'bdl') return `% of ${L.col} readings below detection`;
  if (L.stat === 'ratio') return `median ${L.col} / ${L.col2}`;
  if (L.stat === 'taxa') return `${L.taxa.length} columns${L.mul ? ` × ${L.mul}` : ''}`;
  return `${w[L.stat]} of ${L.col}`;
}

$('bk-run').onclick = async () => {
  const src = allBulkSources().find(b => b.name === $('bk-source').value);
  if (!src || !project) return;
  let measure = $('bk-measure').value, category = $('bk-category').value || null, localSpec = null;
  if (src.local) {
    const stat = $('bk-lstat').value, bdlText = $('bk-lbdl').value.trim();
    localSpec = { qid: src.qid, uuidField: src.uuidField, cat: src.catField || null, stat, col: $('bk-lcol').value, col2: $('bk-lcol2').value, bdl: bdlText === '' ? null : Number(bdlText), bdlMode: $('bk-lbdlmode').value,
                  taxa: [...$('bk-ltaxa').querySelectorAll('input:checked')].map(i => i.value), mul: $('bk-lmul').value || null };
    if (stat === 'taxa') { if (localSpec.taxa.length < 1) { $('bk-error').textContent = 'Tick at least one column to split into.'; return; } category = 'Taxon'; }
    if (stat === 'ratio' && localSpec.col === localSpec.col2) { $('bk-error').textContent = 'Choose two different columns for a ratio.'; return; }
    if (!['n', 'taxa'].includes(stat) && !localSpec.col) { $('bk-error').textContent = 'Choose a column.'; return; }
    measure = `local:${stat}`;
    if ($('bk-display').value === 'dots' && LOCAL_STATS[stat]) { $('bk-error').textContent = 'Dots show counts. For a median, mean, highest or ratio choose “Coloured polygons”.'; return; }
  }
  const target = $('bk-target').value;
  const scope = { area: $('bk-area').value || null, trench: $('bk-trench').value || null, context: $('bk-context').value || null };
  const where = scope.context ? $('bk-context').selectedOptions[0].text : scope.trench ? `trench ${scope.trench}` : scope.area || null;
  let display = $('bk-display').value, shade = null;
  if (display === 'diversity') {
    if (!category) { $('bk-error').textContent = 'Diversity needs a “Split by” (for example fabric): it measures how many different kinds there are.'; return; }
    display = 'choropleth'; shade = `div:${$('bk-div').value}`;
  }
  const mat = $('bk-material').value, filters = [];
  if (mat.startsWith(MAT_BAG)) filters.push({ field: bagSource()?.category || 'bag_type', op: '=', value: mat.slice(MAT_BAG.length) });
  if ($('bk-ffield').value && $('bk-fvalue').value) filters.push({ field: $('bk-ffield').value, op: '=', value: $('bk-fvalue').value, join: 'and' });
  const only = filters.map(f => f.value).join(' + ');
  const b = {
    id: `bk${Date.now().toString(36)}`, source: src.name, measure, category, target, scope, ...(localSpec ? { local: localSpec } : {}), ...(filters.length ? { filters } : {}), ...(shade ? { shade } : {}),
    display,
    nClasses: Math.max(2, Math.min(9, +$('bk-n').value || 5)), ramp: $('bk-ramp').value,
    ...(() => { const br = localSpec ? ($('bk-breaks').value === 'auto' ? (presetFor(localSpec.col) || 'local') : $('bk-breaks').value) : ''; return br ? { breaks: br } : {}; })(),
    perDot: Math.max(1, +$('bk-per').value || 1), dotSize: Math.max(0.5, +$('bk-size').value || 3.5),
    visible: true, opacity: 0.6, colors: {},
    name: `${String(src.label).replace(/^Bag totals:\s*/i, '')}${only ? ` [${only}]` : ''}: ${shade ? `${DIV_LABEL[shade.slice(4)]} of ${category}` : (localSpec ? describeLocal(localSpec) : measure === 'count' ? 'records' : measure.slice(4)) + (category ? ` by ${category}` : '')}` +
          ` per ${BULK_LEVEL[target]}${where ? ` (${where})` : ''}`,
  };
  $('bk-error').textContent = ''; $('bk-run').disabled = true;
  try {
    await buildBulk(b, true);
    const rt = bulkRuntime.get(b.id);
    if (rt.error) throw new Error(rt.error);
    project.bulk.push(b);
    markDirty(); renderBulkList();
    $('bk-summary').innerHTML = bulkSummaryHTML(b) + bulkDivHTML(b); wireDivTable($('bk-summary'), b);
  } catch (e) {
    disposeBulk(b.id);
    $('bk-error').textContent = e.message;
  } finally { $('bk-run').disabled = false; }
};

function disposeBulk(id) {
  const rt = bulkRuntime.get(id);
  if (rt?.mesh) { overlay.remove(rt.mesh); rt.mesh.geometry.dispose(); rt.mesh.material.dispose(); rt.mesh = null; }
}

/** The polygon layer (database layer entry) a bulk layer is drawn on, loaded if needed. */
async function bulkTarget(name) {
  const q = project.queries.find(x => x.auto && x.layer === name);
  if (!q) throw new Error(`The layer "${name}" is not in this project`);
  if (!queryRuntime.get(q.id)) { await runQuery(q); renderQueries(); }
  const rt = queryRuntime.get(q.id);
  if (rt.error) throw new Error(rt.error);
  if (!rt.polys) throw new Error(`${q.name} has no polygons yet: open some models first`);
  return { q, rt };
}

/**
 * Diversity of a set of category counts (e.g. sherds per fabric in a context), the standard
 * indexes of ecology as used for assemblages:
 *   n        the total counted (the unnamed category "(none)" is left out: unknown is not a kind)
 *   S        richness: the number of categories present
 *   H        Shannon H' = −Σ p ln p (p = a category's share): 0 for one category, ln S when all
 *            are equally common; weighs rare categories more
 *   D        Simpson 1 − Σ p²: the chance that two finds picked at random are of different
 *            categories (0 to 1); weighs the common categories more
 *   J        evenness H' / ln S (0 to 1): how equally the finds are spread over the categories
 * All of them rise with sample size (a larger assemblage shows more rare kinds), so they are
 * comparable between units with similar n; units under 30 are flagged as small.
 */
function diversityOf(cats) {
  // left out: no category recorded, and the values the project lists as not real kinds
  // (project.divExclude, e.g. "Too Small", "Unknown": set in the volume statistics pane)
  const ex = new Set(['(none)', ...(project?.divExclude || []).map(x => String(x).trim().toLowerCase())]);
  const skip = (c) => ex.has(String(c).trim().toLowerCase());
  let n = 0, S = 0;
  for (const [c, v] of cats) if (!skip(c) && v > 0) { n += v; S++; }
  if (!n) return { n: 0, S: 0, H: null, D: null, J: null };
  let H = 0, sq = 0;
  for (const [c, v] of cats) if (!skip(c) && v > 0) { const p = v / n; H -= p * Math.log(p); sq += p * p; }
  return { n, S, H, D: 1 - sq, J: S > 1 ? H / Math.log(S) : null };
}
const DIV_LABEL = { S: 'richness (number of kinds)', H: "Shannon diversity H'", D: 'Simpson diversity 1 − D', J: 'evenness J' };
const DIV_SMALL = 30;
/** Value of one unit under a shading rule: 'total' | 'cat:<name>' | 'share:<name>' (%) | 'div:S|H|D|J'. */
function shadeValue(t, shade) {
  if (!shade || shade === 'total') return t.total;
  if (shade.startsWith('cat:')) return t.cats.get(shade.slice(4)) || 0;
  if (shade.startsWith('share:')) return t.total > 0 ? 100 * (t.cats.get(shade.slice(6)) || 0) / t.total : null;
  if (shade.startsWith('div:')) { const d = diversityOf(t.cats); return d.S ? d[shade.slice(4)] : null; }
  return t.total;
}
function shadeLabel(shade, by) {
  if (!shade || shade === 'total') return 'total';
  if (shade.startsWith('cat:')) return `${by || 'category'} = ${shade.slice(4)}`;
  if (shade.startsWith('share:')) return `% ${shade.slice(6)}`;
  return DIV_LABEL[shade.slice(4)] || shade;
}

async function buildBulk(b, fetchRows) {
  disposeBulk(b.id);
  const rt = bulkRuntime.get(b.id) || {};
  bulkRuntime.set(b.id, rt);
  rt.error = null;
  try {
    if (fetchRows || !rt.rows) rt.rows = b.local ? localBulkRows(b) : await api.bulk(b.source, b.measure, b.category, b.filters || []);
    const how = b.local ? LOCAL_STATS[b.local.stat] : null;      // median / mean / highest ... of the readings per polygon, instead of a sum
    const layer = b.target === 'areas' ? 'trenches' : b.target;
    const { rt: trt } = await bulkTarget(layer);
    const links = bulkLinkCache = await bulkLinks();
    const sc = b.scope || {};
    // where each row's ASU / context / trench / area is
    const place = (link) => {
      const a = links.asu.get(link);
      const ctx = a ? a.ctx : (links.ctx.has(link) ? link : null);
      const trench = String(a?.trench || links.ctx.get(ctx)?.trench || '').toUpperCase() || null;
      return { asu: a ? link : null, ctx, trench, area: areaKeyOf(trench) };
    };
    const keyOf = { asus: (p) => p.asu, context_polygons: (p) => p.ctx, trenches: (p) => p.trench, areas: (p) => p.area }[b.target];
    // target polygons by key
    const index = new Map();
    trt.features.forEach((f, fi) => {
      const k = b.target === 'trenches' ? trenchCodeOfProps(f.properties)
        : b.target === 'areas' ? areaKeyOf(trenchCodeOfProps(f.properties)) : String(f.id);
      if (k == null) return;
      if (!index.has(k)) index.set(k, []);
      index.get(k).push(fi);
    });
    const per = trt.features.map(() => null);
    const totals = new Map();             // key -> { total, cats }
    let unassigned = 0, outside = 0;
    for (const r of rt.rows) {
      const p = place(r.link);
      const rv = r.value ?? 0;
      if ((sc.area && p.area !== sc.area) || (sc.trench && p.trench !== sc.trench.toUpperCase()) || (sc.context && p.ctx !== sc.context)) { outside += how ? 1 : rv; continue; }
      const k = keyOf(p);
      if (k == null || !index.has(k)) { unassigned += how ? 1 : rv; continue; }
      const t = totals.get(k) || { total: 0, cats: new Map(), key: k, vals: [], n: 0, bdl: 0 };
      totals.set(k, t);
      if (how) { t.n++; if (r.bdl) t.bdl++; if (r.value != null) t.vals.push(r.value); continue; }
      t.total += rv;
      const c = r.category ?? '(none)';
      t.cats.set(c, (t.cats.get(c) || 0) + rv);
    }
    if (how) for (const t of totals.values()) { t.total = statOf(t.vals, how); if (t.total !== null) t.cats.set('(none)', t.total); }
    for (const [k, t] of totals) for (const fi of index.get(k)) per[fi] = t;
    rt.perFeature = per; rt.unassigned = unassigned; rt.outside = outside; rt.target = trt;
    let mesh = null;
    if (b.display === 'dots') {
      const catTotals = new Map();
      for (const t of totals.values()) for (const [c, v] of t.cats) catTotals.set(c, (catTotals.get(c) || 0) + v);
      const cats = [...catTotals.entries()].sort((x, y) => y[1] - x[1]).map(([c]) => c);
      b.colors ||= {};
      const colorOfCat = new Map(cats.map((c, i) => [c, b.colors[c] || (b.category ? PALETTE[i % PALETTE.length] : '#7f3317')]));
      rt.legend = cats.map(c => ({ label: b.category ? c : 'all', key: c, color: colorOfCat.get(c), count: catTotals.get(c) }));
      const items = [], itemFeat = [];
      const drawn = new Set();
      per.forEach((t, fi) => {
        const poly = trt.polys[fi]?.[0];
        if (!t || !poly) return;
        // an area's total is spread over its trenches by their share of the area (not repeated)
        const share = b.target === 'areas' ? 1 / index.get(t.key).length : 1;
        if (b.target !== 'areas' && drawn.has(t)) return;
        drawn.add(t);
        items.push({ poly, dots: [...t.cats].map(([c, v]) => ({ n: Math.round(v * share / b.perDot), color: colorOfCat.get(c) })) });
        itemFeat.push(fi);
      });
      mesh = buildDots(items, { size: (b.dotSize || 3.5) / 100, draped: trt.draped });
      if (mesh) mesh.userData.featureIndex = (i) => itemFeat[mesh.userData.pointItem[i]];
    } else {
      // what the shading shows: the total, one category (a subgroup, e.g. one fabric), its
      // share, or a diversity index of the categories (b.shade; see shadeValue)
      const catTotals = new Map();
      for (const t of totals.values()) for (const [c, v] of t.cats) catTotals.set(c, (catTotals.get(c) || 0) + v);
      rt.cats = [...catTotals.entries()].sort((x, y) => y[1] - x[1]).map(([c]) => c);
      if (!b.category || (b.shade && /^(cat|share):/.test(b.shade) && !catTotals.has(b.shade.replace(/^(cat|share):/, '')))) b.shade = 'total';
      const shade = b.shade || 'total';
      const empty = (v) => v == null || (shade.startsWith('cat:') && !(v > 0));
      const valOf = (t) => shadeValue(t, shade);
      const vals = [...totals.values()].map(valOf).filter(v => !empty(v)).sort((x, y) => x - y);
      const classes = vals.length ? (b.breaks && BREAK_PRESETS[b.breaks] ? presetClasses(vals, b.breaks) : graduatedClasses(vals, Math.min(b.nClasses, Math.max(2, new Set(vals).size)), 'quantile', b.ramp)) : [];
      rt.legend = classes.map(c => ({ label: c.label, color: c.color, count: c.count }));
      const colorFor = (v) => { if (empty(v)) return '#c9c7bf'; for (let i = 0; i < classes.length; i++) if (v >= classes[i].min && (v < classes[i].max || i === classes.length - 1)) return classes[i].color; return '#c9c7bf'; };
      if ([...totals.values()].some(t => empty(valOf(t)))) rt.legend.push({ label: shade.startsWith('div:') ? 'no named kinds' : 'none', color: '#c9c7bf', count: null });
      const items = [], itemFeat = [];
      per.forEach((t, fi) => trt.polys[fi]?.forEach(poly => { if (t) { items.push({ poly, color: colorFor(valOf(t)) }); itemFeat.push(fi); } }));
      mesh = buildFillMesh(items, { opacity: b.opacity, draped: trt.draped, lift: 0.02 });
      if (mesh) mesh.userData.featureIndex = (tri) => itemFeat[mesh.userData.triItem[tri]];
    }
    if (!mesh) {
      const n = totals.size;
      throw new Error(n ? `${fmtNum([...totals.values()].reduce((s2, t) => s2 + t.total, 0))} found in ${n} ${BULK_LEVEL[b.target]}(s), but none of their polygons has a shape to draw on.`
        : `Nothing to draw: no ${BULK_LEVEL[b.target]} polygon has any of these ${T.finds}${sc.trench || sc.area || sc.context ? ` within the chosen area / trench / ${T.context}` : ''}.`);
    }
    mesh.visible = b.visible;
    mesh.userData.bulkId = b.id;
    rt.mesh = mesh;
    overlay.add(mesh);
  } catch (e) { rt.error = e.message; }
  requestRender();
}

// One rebuild at a time: on opening a project several triggers (layers arriving, trench
// visibility) ask for a rebuild at once, and interleaved builds mixed up their runtimes.
let bulkChain = Promise.resolve();
function rebuildBulkLayers(fetchRows = true) {
  bulkChain = bulkChain.catch(() => {}).then(async () => {
    for (const id of bulkRuntime.keys()) if (!project?.bulk?.some(b => b.id === id)) { disposeBulk(id); bulkRuntime.delete(id); }
    for (const b of project?.bulk || []) await buildBulk(b, fetchRows || !bulkRuntime.get(b.id)?.rows);
    renderBulkList();
  });
  return bulkChain;
}

function bulkSummaryHTML(b) {
  const rt = bulkRuntime.get(b.id);
  if (!rt) return '';
  const seen = new Set(), ts = (rt.perFeature || []).filter(t => t && !seen.has(t) && seen.add(t));
  if (b.local && LOCAL_STATS[b.local.stat]) {
    const vs = ts.map(t => t.total).filter(v => v !== null), n = ts.reduce((a, t) => a + t.n, 0), bd = ts.reduce((a, t) => a + t.bdl, 0);
    return `<div class="muted">${describeLocal(b.local)}: ${vs.length} ${BULK_LEVEL[b.target]} polygon(s) with a value${vs.length ? `, from ${fmtNum(Math.min(...vs))} to ${fmtNum(Math.max(...vs))}` : ''}; ${fmtNum(n)} readings` +
      (b.local.bdl !== null && n ? `, ${Math.round(100 * bd / n)}% below detection${b.local.bdlMode === 'zero' ? ' (counted as 0)' : ' (left out)'}` : '') +
      (ts.length - vs.length ? `; ${ts.length - vs.length} polygon(s) had only below-detection readings (grey)` : '') +
      (rt.unassigned ? `; ${fmtNum(rt.unassigned)} reading(s) could not be placed on a ${BULK_LEVEL[b.target]} polygon (no ${T.context} link, or no polygon)` : '') +
      (rt.outside ? `; ${fmtNum(rt.outside)} outside the chosen area / trench / ${T.context}` : '') + '</div>';
  }
  const total = ts.reduce((s2, t) => s2 + t.total, 0);
  return `<div class="muted">${fmtNum(total)} on ${ts.length} ${BULK_LEVEL[b.target]} polygon(s)` +
    (rt.unassigned ? `; ${fmtNum(rt.unassigned)} could not be placed on a ${BULK_LEVEL[b.target]} polygon (no polygon recorded, or linked only to a whole ${T.context})` : '') +
    (rt.outside ? `; ${fmtNum(rt.outside)} outside the chosen area / trench / ${T.context}` : '') + '</div>';
}

/** Which ASU / context / trench / area a total belongs to, for the diversity table. */
function bulkUnitLabel(target, key) {
  const L = bulkLinkCache;
  if (target === 'context_polygons') { const c = L?.ctx.get(key); return { unit: c?.label != null ? `${T.Context} ${c.label}` : String(key), trench: c?.trench || '' }; }
  if (target === 'asus') { const a = L?.asu.get(key), c = a && L.ctx.get(a.ctx); return { unit: `${T.Unit} ${String(key).slice(0, 8)}${c?.label != null ? ` (${T.context} ${c.label})` : ''}`, trench: a?.trench || '' }; }
  if (target === 'trenches') return { unit: `Trench ${key}`, trench: String(key) };
  return { unit: String(key), trench: '' };
}
/** Diversity of the split categories (e.g. fabrics) for every polygon of a bulk layer: richness S, Shannon H', Simpson 1 - D, evenness J. */
function bulkDivRows(b) {
  const rt = bulkRuntime.get(b.id); if (!rt?.perFeature || !b.category) return [];
  const seen = new Set(), out = [];
  for (const t of rt.perFeature) {
    if (!t || seen.has(t)) continue; seen.add(t);
    const d = diversityOf(t.cats), l = bulkUnitLabel(b.target, t.key);
    out.push({ unit: l.unit, trench: l.trench, total: t.total, n: d.n, S: d.S, H: d.H, D: d.D, J: d.J, small: d.n > 0 && d.n < DIV_SMALL });
  }
  return out.sort((x, y) => String(x.trench).localeCompare(String(y.trench), undefined, { numeric: true }) || x.unit.localeCompare(y.unit, undefined, { numeric: true }));
}
const f3 = (v) => v == null ? '–' : (Math.round(v * 1000) / 1000).toString();
function bulkDivHTML(b) {
  const rows = bulkDivRows(b); if (!rows.length) return '';
  return `<details class="bk-divt"><summary>Diversity of ${esc(b.category)} per ${esc(BULK_LEVEL[b.target])} (${rows.length})</summary>
    <div class="bk-divbox"><table class="al-table"><tr><th>${esc(BULK_LEVEL[b.target])}</th><th>counted</th><th title="number of kinds">S</th><th title="Shannon diversity">H'</th><th title="Simpson diversity">1−D</th><th title="evenness">J</th></tr>
    ${rows.map(r => `<tr><td>${esc(r.unit)}</td><td>${fmtNum(r.n)}${r.small ? ' ‡' : ''}</td><td>${r.S}</td><td>${f3(r.H)}</td><td>${f3(r.D)}</td><td>${f3(r.J)}</td></tr>`).join('')}</table></div>
    <div class="muted small">‡ fewer than ${DIV_SMALL} counted: the indices of small samples are unreliable. Kinds listed as “not real kinds” (Too Small, Unknown …) are left out.</div>
    <button class="small-btn bk-divcsv">Save table (CSV)</button></details>`;
}
function wireDivTable(root, b) {
  const btn = root.querySelector('.bk-divcsv'); if (!btn) return;
  btn.onclick = () => {
    const rows = bulkDivRows(b), head = [BULK_LEVEL[b.target], 'trench', 'total', 'counted', 'richness_S', 'shannon_H', 'simpson_1_minus_D', 'evenness_J', 'small_sample'];
    const csv = [head, ...rows.map(r => [r.unit, r.trench, r.total, r.n, r.S, r.H ?? '', r.D ?? '', r.J ?? '', r.small ? 'yes' : ''])]
      .map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `diversity_${b.category}_per_${BULK_LEVEL[b.target]}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast?.('Diversity table downloaded as CSV');
  };
}

function renderBulkList() {
  const list = $('bulk-list');
  list.innerHTML = '';
  for (const b of project?.bulk || []) {
    const rt = bulkRuntime.get(b.id);
    const item = document.createElement('div');
    item.className = 'qitem';
    item.innerHTML = `${legTwisty(b, true)}<input type="checkbox" ${b.visible ? 'checked' : ''} title="Show / hide">
      <span class="name">${esc(b.name)}<br><span class="meta">${T.Bulks} · ${rt?.error ? `error: ${esc(rt.error)}` : b.display === 'dots' ? `1 dot = ${b.perDot}` : `darker = more${b.shade && b.shade !== 'total' ? ` · ${esc(shadeLabel(b.shade, b.category))}` : ''}`}</span></span>
      <input type="range" class="opa" min="0.1" max="1" step="0.05" value="${b.opacity}" title="Transparency">
      <button class="z" title="Zoom to this layer">${ZOOM}</button><button class="d" title="Delete">×</button>`;
    item.querySelector('.z').onclick = () => { const bx = bulkBox(b); if (bx && !bx.isEmpty()) zoomToBox(bx); else setMsg('Nothing to zoom to'); };
    item.querySelector('input[type=checkbox]').onchange = (e) => {
      b.visible = e.target.checked; if (rt?.mesh) rt.mesh.visible = b.visible; markDirty(); requestRender(); updateAnalysesHeader();
    };
    item.querySelector('.opa').onchange = async (e) => { b.opacity = +e.target.value; markDirty(); await buildBulk(b, false); };
    const dropBulk = () => { disposeBulk(b.id); bulkRuntime.delete(b.id); project.bulk = project.bulk.filter(x => x !== b); markDirty(); renderBulkList(); updateAnalysesHeader(); requestRender(); };
    item.querySelector('.d').onclick = dropBulk;
    item.oncontextmenu = (e) => { e.preventDefault(); popupMenu(e, b.name, [['zoom', 'Zoom to this analysis'], ['remove', 'Remove from project']], (a) => { if (a === 'zoom') item.querySelector('.z').click(); if (a === 'remove') dropBulk(); }); };
    list.appendChild(item);
    const legParts = [];
    // symbology: colour ramp + classes (polygons), or one colour per category (dots)
    if (b.display !== 'dots') {
      const sym = document.createElement('div');
      sym.className = 'bk-sym';
      const cats = rt?.cats || [], sh = b.shade || 'total', o = (v, l) => `<option value="${esc(v)}" ${v === sh ? 'selected' : ''}>${esc(l)}</option>`;
      sym.innerHTML = `Colours <select class="bk-ramp-sel">${Object.keys(RAMPS).map(r => `<option ${r === b.ramp ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select>
        classes <input type="number" min="2" max="9" value="${b.nClasses}" style="width:42px" ${b.breaks ? 'disabled' : ''}>
        <div class="bk-brk">Breaks <select class="bk-brk-sel" title="Ready-made class breaks (saved styles). Automatic = quantiles">
          <option value="" ${!b.breaks ? 'selected' : ''}>Automatic (quantiles)</option>${Object.entries(BREAK_PRESETS).map(([k, P]) => `<option value="${k}" ${b.breaks === k ? 'selected' : ''}>${esc(P.name)}</option>`).join('')}</select></div>`
        + (b.category && cats.length ? `<div class="bk-shade">Shade by <select class="bk-shade-sel" title="What the colours show: the total, one ${esc(b.category)} only, its share, or how diverse the ${esc(b.category)} values are">
          ${o('total', 'Total (all)')}
          <optgroup label="Diversity of ${esc(b.category)}">${Object.entries(DIV_LABEL).map(([k, l]) => o(`div:${k}`, l)).join('')}</optgroup>
          <optgroup label="Only one ${esc(b.category)} (count)">${cats.slice(0, 40).map(c => o(`cat:${c}`, c)).join('')}</optgroup>
          <optgroup label="Share of one ${esc(b.category)} (%)">${cats.slice(0, 40).map(c => o(`share:${c}`, `% ${c}`)).join('')}</optgroup></select></div>` : '');
      sym.querySelector('.bk-brk-sel').onchange = async (e) => { if (e.target.value) b.breaks = e.target.value; else delete b.breaks; markDirty(); await buildBulk(b, false); renderBulkList(); };
      sym.querySelector('.bk-shade-sel')?.addEventListener('change', async (e) => { b.shade = e.target.value; markDirty(); await buildBulk(b, false); renderBulkList(); });
      sym.querySelector('select').onchange = async (e) => { b.ramp = e.target.value; markDirty(); await buildBulk(b, false); renderBulkList(); };
      sym.querySelector('input').onchange = async (e) => { b.nClasses = Math.max(2, Math.min(9, +e.target.value || 5)); markDirty(); await buildBulk(b, false); renderBulkList(); };
      list.appendChild(sym); legParts.push(sym);
      if (b.category && rt?.perFeature) { const dv = document.createElement('div'); dv.className = 'bk-divwrap'; dv.innerHTML = bulkDivHTML(b); wireDivTable(dv, b); list.appendChild(dv); legParts.push(dv); }
    }
    if (rt?.legend?.length) {
      const lg = document.createElement('div');
      lg.className = 'legend';
      lg.innerHTML = rt.legend.slice(0, 40).map((c, i) => `<div class="cls">${b.display === 'dots'
          ? `<input type="color" data-k="${i}" value="${esc(c.color)}" title="Change colour">`
          : `<span class="sw" style="background:${esc(c.color)}"></span>`}<span class="lab">${esc(c.label)}</span><span class="cnt">${c.count == null ? '' : fmtNum(c.count)}</span></div>`).join('');
      lg.querySelectorAll('input[type=color]').forEach(inp => {
        inp.onchange = async () => { (b.colors ||= {})[rt.legend[+inp.dataset.k].key] = inp.value; markDirty(); await buildBulk(b, false); renderBulkList(); };
      });
      list.appendChild(lg); legParts.push(lg);
    }
    wireTwisty(item, b, legParts);
  }
  updateAnalysesHeader();
}

// ---- Charts: the groups (contexts with their counts and readings) of a bulk-finds analysis; drawn in the Charts tab (js/chartstab.js) ----
function bulkChartGroups(b) {
  const rt = bulkRuntime.get(b.id), seen = new Map();
  rt.perFeature.forEach((t, fi) => {
    if (!t || seen.has(t)) return;
    const pr = rt.target.features[fi]?.properties || {};
    const label = b.target === 'trenches' ? trenchCodeOfProps(pr) : b.target === 'areas' ? areaKeyOf(trenchCodeOfProps(pr)) : String(pr.identifier ?? pr.context ?? pr.name ?? t.key).slice(0, 24);
    seen.set(t, { label, t });
  });
  return [...seen.values()];
}
/** The ▾ / ▸ in front of a layer: opens / closes its symbology and legend to save space.
 *  The choice is kept with the layer (legendCollapsed) in the project. */
const FOLD0 = new WeakMap();                                  // layers that start folded until the user chooses (kept out of the project file)
// Every layer starts closed. What the user opens is remembered on this computer (localStorage, by layer name), so a tab change, a rebuilt
// layer or a refresh does not close or reopen anything by itself.
const legendOpenKeys = (() => { try { return new Set(JSON.parse(localStorage.getItem('web3dgis.legendOpen') || '[]')); } catch { return new Set(); } })();
const foldKey = (o) => String(o.id ?? o.name ?? o.label ?? '');
const saveLegendOpen = () => { try { localStorage.setItem('web3dgis.legendOpen', JSON.stringify([...legendOpenKeys].slice(-500))); } catch { /* ignore */ } };
const isFolded = (o) => o.legendCollapsed ?? (legendOpenKeys.has(foldKey(o)) ? false : true);
function legTwisty(obj, has) {
  return has ? `<button class="lg-tw" title="Show / hide the symbology and layer info">${isFolded(obj) ? '▸' : '▾'}</button>` : '<span class="lg-tw-sp"></span>';
}
function wireTwisty(item, obj, parts) {
  for (const p of parts) if (p) p.hidden = isFolded(obj);
  const b = item.querySelector('.lg-tw'); if (!b) return;
  b.onclick = (e) => {
    e.stopPropagation();
    obj.legendCollapsed = !isFolded(obj); markDirty();
    const fk = foldKey(obj); if (fk) { obj.legendCollapsed ? legendOpenKeys.delete(fk) : legendOpenKeys.add(fk); saveLegendOpen(); }
    b.textContent = obj.legendCollapsed ? '▸' : '▾';
    for (const p of parts) if (p) p.hidden = obj.legendCollapsed;
  };
}

/** Pop-up for a clicked bulk-finds polygon / dot: the totals, then the polygon's record. */
function showBulkPopup(b, fi) {
  const rt = bulkRuntime.get(b.id);
  const f = rt.target.features[fi];
  const t = rt.perFeature[fi];
  const layer = b.target === 'areas' ? 'trenches' : b.target;
  const q = project.queries.find(x => x.auto && x.layer === layer);
  const def = layerDef(layer);
  const rows = t ? [...t.cats].sort((x, y) => y[1] - x[1]) : [];
  $('popup-body').innerHTML = `<div class="pp-head"><div class="pp-kind">${T.Bulks}</div>
      <h4>${esc(b.name.split(':')[0])}: ${t?.total == null ? (b.local ? 'no value' : '0') : fmtNum(t.total)}${b.target === 'areas' && t ? ` in ${esc(t.key)}` : ''}</h4></div>
    ${b.category ? `<table>${rows.map(([c, v]) => `<tr><td>${esc(c)}</td><td>${fmtNum(v)}</td></tr>`).join('')}</table>` : ''}
    ${b.category && t ? (() => { const d = diversityOf(t.cats); return d.S ? `<div class="pp-note">Diversity of ${esc(b.category)}: ${d.S} kind${d.S === 1 ? '' : 's'} · Shannon H′ ${d.H.toFixed(2)} · Simpson ${d.D.toFixed(2)}${d.J != null ? ` · evenness ${d.J.toFixed(2)}` : ''}${d.n < DIV_SMALL ? ` · small sample (n = ${fmtNum(d.n)})` : ''}</div>` : ''; })() : ''}
    <div class="pp-note">${esc(b.local ? describeLocal(b.local) : b.measure === 'count' ? 'number of records' : `sum of ${b.measure.slice(4)}`)}</div>${b.local && t?.n ? `<div class="pp-note">${t.n} reading${t.n === 1 ? '' : 's'}${b.local.bdl !== null ? `, ${t.bdl} below detection (${Math.round(100 * t.bdl / t.n)}%)` : ''}</div>` : ''}` +
    recordBlockHTML(def, f.properties, recordName(f.properties, q?.name || layer, f.id));
  activateRecordBlock($('popup-body'), def, f.properties);
  $('popup').hidden = false; $('popup2').hidden = true; $('popup').scrollTop = 0;
}

