// ---------------------------------------------------------------------------
// Landscape studies (the Landscape tab). The sums are in landscape.js and terraintiles.js (pure, tested on made-up
// data with known answers); this part reads the project's data, fills the pane and makes the layers.
//
//   Finds and places   every find record of one source becomes an attestation (kind, place, period); places are
//                      grouped by context, trench or area, optionally for one period only.
//   Distribution       where one kind occurs: a list, and a points layer on the map (one point per place).
//   Compare places     two or more places side by side: kinds in common, kinds only one has.
//   Neighbours         the places within a distance of one place, and what they share with it.
//   Known sites        a points layer of known sites (a gazetteer) marked green where this project has data near
//                      them (or where a column says so) and orange elsewhere; its pop-up gives the reference and a link.
//   Regional terrain   the Copernicus 30 m terrain around the middle of the view, added as a DEM in Rasters, so points
//                      without a height lie on it and Viewshed / Line of sight can use it.
//
// Nothing here writes to a database. A count is shown where there is one, but no sum depends on counts being
// comparable between places: see the notes in landscape.js and docs/LANDSCAPE.md.
// ---------------------------------------------------------------------------
const lsSt = { src: null, cat: null, level: 'trench', phase: null, what: null, sel: new Set(), origin: '', radius: 500, q: '',
               key: '', atts: null, lost: 0, ctxXY: new Map(), places: new Map(), xy: new Map(), sources: [], busy: false, err: '',
               gaz: { layer: '', by: 'near', radius: 500, column: '' }, terrainKm: 5, terrainWhere: null };
const lsLevelName = (l = lsSt.level) => say((LS_LEVELS.find(x => x[0] === l) || LS_LEVELS[0])[1]);
const lsPhaseText = (p = lsSt.phase) => p === null ? 'every period' : p === '' ? 'no period recorded' : p;
const lsNum = (v) => (Math.round(v * 100) / 100).toLocaleString('en-GB');
const lsDist = (m) => m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`;

/** The middle of every context that has a polygon (its own outline, else the mean of its unit polygons): cid -> [E, N(, Z)]. */
async function lsContextPositions() {
  const out = new Map(), parts = new Map();
  try { const { rt } = await bulkTarget('context_polygons'); for (const f of rt.features || []) { const m = lsMiddleOf(f.geometry); if (m) out.set(String(f.id), m); } } catch { /* no context polygons in this project */ }
  try {
    const { rt } = await bulkTarget('asus');
    for (const f of rt.features || []) { const c = f.properties?.context_uuid; if (!c || out.has(String(c))) continue; const m = lsMiddleOf(f.geometry); if (m) (parts.get(String(c)) || parts.set(String(c), []).get(String(c))).push(m); }
    for (const [c, ms] of parts) { const m = lsMeanOf(ms); if (m) out.set(c, m); }
  } catch { /* no unit polygons */ }
  return out;
}

/** Read (or re-use) the attestations of the chosen source and column, then group them into places. */
async function lsLoad() {
  lsSt.err = '';
  lsSt.sources = await chartSources().catch(() => []);
  if (!lsSt.sources.length) { lsSt.atts = null; lsSt.places = new Map(); lsSt.xy = new Map(); return; }
  if (!lsSt.sources.some(s => s.name === lsSt.src)) { lsSt.src = (lsSt.sources.find(s => s.name === 'pottery_all') || lsSt.sources[0]).name; lsSt.cat = null; }
  const si = lsSt.sources.find(s => s.name === lsSt.src), cols = [...new Set([si.category, ...(si.fields || [])].filter(Boolean))];
  if (!cols.includes(lsSt.cat)) lsSt.cat = si.category || cols[0];
  const key = `${lsSt.src}|${lsSt.cat}`;
  if (lsSt.key !== key || !lsSt.atts) {
    const [L, rows, ctxXY] = await Promise.all([getBulkLinks(), bulkRowsFor(lsSt.src, lsSt.cat), lsContextPositions()]);
    const r = lsBuildAttestations(rows, (l) => chartPlace(L, l), (t) => chartAreaOfTrench(t));
    Object.assign(lsSt, { atts: r.atts, lost: r.lost, ctxXY, key });
  }
  const phases = lsPhasesOf(lsSt.atts);
  if (lsSt.phase !== null && !phases.includes(lsSt.phase)) lsSt.phase = null;
  lsSt.places = lsGroupPlaces(lsSt.atts, lsSt.level, lsSt.phase);
  lsSt.xy = lsPlacePositions(lsSt.places, lsSt.ctxXY);
  const kinds = lsKindsOf(lsSt.places);
  if (!kinds.some(k => k.what === lsSt.what)) lsSt.what = kinds[0]?.what ?? null;
  for (const k of [...lsSt.sel]) if (!lsSt.places.has(k)) lsSt.sel.delete(k);
  if (!lsSt.places.has(lsSt.origin)) lsSt.origin = '';
}

async function renderLandscapePane() {
  const root = $('ls-root'); if (!root) return;
  if (!project) { root.innerHTML = '<div class="muted">Open or create a project first.</div>'; return; }
  if (lsSt.busy) return;
  lsSt.busy = true;
  if (!lsSt.atts) root.innerHTML = `<div class="muted">Reading the ${T.finds}…</div>`;
  try { await lsLoad(); } catch (e) { lsSt.err = e.message || String(e); }
  lsSt.busy = false;
  if (currentPane !== 'landscape') return;
  const open = Object.fromEntries([...root.querySelectorAll('details[data-k]')].map(d => [d.dataset.k, d.open]));
  const isOpen = (k, def) => (k in open ? open[k] : def) ? 'open' : '';
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`;
  const si = lsSt.sources.find(s => s.name === lsSt.src), cols = si ? [...new Set([si.category, ...(si.fields || [])].filter(Boolean))] : [];
  const places = [...lsSt.places.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  const kinds = lsKindsOf(lsSt.places), placed = places.filter(p => lsSt.xy.has(p.key)).length;
  const dataHtml = !lsSt.sources.length
    ? `<div class="muted">No ${T.finds} to read yet. Connect the database, or link a table of ${T.finds} counted by ${T.context} (Project → Tables → Link your data). Known sites and Regional terrain below work without ${T.finds}.</div>`
    : `<label class="block">${T.Finds} <select id="ls-src">${lsSt.sources.map(s => opt(s.name, s.label || s.name, lsSt.src)).join('')}</select></label>
       <label class="block" title="The column that splits the ${T.finds} into kinds (fabric, shape, material…): each value is one kind">Kinds from <select id="ls-cat">${cols.map(c => opt(c, String(c).replace(/_/g, ' '), lsSt.cat)).join('')}</select></label>
       <label class="block" title="What counts as one place. ${T.Contexts} lie inside trenches, trenches inside areas, so the same questions can be asked at each scale.">Group places by <select id="ls-level">${LS_LEVELS.map(([v, l]) => opt(v, say(l), lsSt.level)).join('')}</select></label>
       <label class="block" title="Only the ${T.finds} of ${T.contexts} with this period. Periods come from the ${T.contexts} in the database.">Period <select id="ls-phase">${opt('*', 'Every period', lsSt.phase === null ? '*' : lsSt.phase)}${lsPhasesOf(lsSt.atts || []).map(p => opt(p === '' ? '~' : p, p === '' ? '(no period recorded)' : p, lsSt.phase === '' ? '~' : lsSt.phase)).join('')}</select></label>
       <div class="muted small">${lsSt.err ? `<span class="warn">${esc(lsSt.err)}</span>` : `${places.length.toLocaleString()} ${lsLevelName().toLowerCase()}${places.length === 1 ? '' : 's'} with ${T.finds}, ${kinds.length} kinds; ${placed} of them can be put on the map${places.length - placed ? ` (the other ${places.length - placed} have no polygon to place them by)` : ''}.${lsSt.lost > 0 ? ` ${lsNum(lsSt.lost)} more could not be placed in any ${T.context} or trench.` : ''}`}</div>`;
  const d = lsSt.what != null ? lsDistribution(lsSt.places, lsSt.what) : null;
  const distHtml = !kinds.length ? '<div class="muted">Nothing to map yet.</div>'
    : `<label class="block">Kind <select id="ls-what">${kinds.map(k => opt(k.what, `${k.what} (${k.places} ${k.places === 1 ? 'place' : 'places'})`, lsSt.what)).join('')}</select></label>
       <div class="small"><b>${esc(lsSt.what)}</b> is attested in ${d.here.length} of ${d.of} ${lsLevelName().toLowerCase()}${d.of === 1 ? '' : 's'} (${lsPhaseText()}).</div>
       <div class="row wrap"><button id="ls-draw" class="small-btn" type="button" title="A points layer: one point per place that has this kind, with the count and the place's name. It is listed in Layers and can be styled in Symbology (for example graduated by count).">Draw on the map</button></div>
       <table class="al-table ls-table"><tr><th>Place</th><th title="How many were recorded. This depends on how much was dug and how it was collected: read it as 'present, and roughly how much', not as a density.">Count</th><th title="This kind's part of everything of this source counted at the place">Share</th></tr>
       ${d.here.slice(0, 200).map(x => `<tr><td>${esc(x.label)}${lsSt.xy.has(x.key) ? '' : ' <span class="muted" title="No polygon to place it by: listed, not drawn">(not on the map)</span>'}</td><td>${lsNum(x.count)}</td><td>${(x.share * 100).toFixed(1)} %</td></tr>`).join('')}</table>
       ${d.here.length > 200 ? `<div class="muted small">…${d.here.length - 200} more places</div>` : ''}`;
  const q = lsSt.q.trim().toLowerCase(), shown = places.filter(p => !q || p.label.toLowerCase().includes(q) || lsSt.sel.has(p.key));
  const cmp = lsSt.sel.size ? lsComparePlaces(lsSt.places, [...lsSt.sel]) : null;
  const cmpHtml = !places.length ? '<div class="muted">No places yet.</div>'
    : `<div class="row wrap"><input id="ls-q" type="search" placeholder="Search the places…" value="${esc(lsSt.q)}" style="flex:1 1 120px"><button id="ls-clear" class="small-btn" type="button" ${lsSt.sel.size ? '' : 'disabled'}>Untick all</button></div>
       <div class="ls-pick">${shown.slice(0, 300).map(p => `<label class="small"><input type="checkbox" data-ls-p="${esc(p.key)}" ${lsSt.sel.has(p.key) ? 'checked' : ''}> ${esc(p.label)} <span class="muted">${p.kinds.size}</span></label>`).join('')}${shown.length > 300 ? `<div class="muted small">…${shown.length - 300} more: search to find them</div>` : ''}</div>
       ${!cmp ? '<div class="muted small">Tick two or more places to compare them.</div>' : cmp.places.length < 2 ? `<div class="muted small">${esc(cmp.places[0])} has ${cmp.rows.length} kinds. Tick another place to compare.</div>`
        : `<div class="small"><b>In all ${cmp.places.length}:</b> ${cmp.common.length ? esc(cmp.common.join(', ')) : '<span class="muted">nothing</span>'}</div>
           ${cmp.partial.length ? `<div class="small"><b>In some, not all:</b> ${esc(cmp.partial.join(', '))}</div>` : ''}
           ${cmp.unique.map(([l, ws]) => `<div class="small"><b>Only ${esc(l)}:</b> ${ws.length ? esc(ws.join(', ')) : '<span class="muted">nothing</span>'}</div>`).join('')}
           <table class="al-table ls-table"><tr><th>Kind</th>${cmp.places.map(l => `<th>${esc(l)}</th>`).join('')}</tr>
           ${cmp.rows.slice(0, 150).map(r => `<tr><td>${esc(r.what)}</td>${r.counts.map(c => `<td class="${c > 0 ? '' : 'muted'}">${c > 0 ? lsNum(c) : '–'}</td>`).join('')}</tr>`).join('')}</table>`}`;
  const nb = lsSt.origin ? lsNeighbours(lsSt.places, lsSt.origin, lsSt.radius, lsSt.xy) : null;
  const nbHtml = !places.length ? '<div class="muted">No places yet.</div>'
    : `<label class="block">Around <select id="ls-origin">${opt('', '(choose a place)', lsSt.origin)}${places.filter(p => lsSt.xy.has(p.key)).map(p => opt(p.key, p.label, lsSt.origin)).join('')}</select></label>
       <label class="block" title="Distance from the middle of the place, in metres, measured on the map">Within (m) <input id="ls-radius" type="number" min="1" step="any" value="${lsSt.radius}" style="width:7em"></label>
       ${!nb ? '' : nb.noOrigin ? '<div class="muted small">That place has no position.</div>'
        : `<div class="small">${nb.list.length} ${nb.list.length === 1 ? 'place' : 'places'} within ${lsDist(nb.radius)} of <b>${esc(nb.origin)}</b>${nb.unplaced ? `; ${nb.unplaced} places have no position and could not be checked` : ''}.</div>
           ${nb.list.length ? `<table class="al-table ls-table"><tr><th>Place</th><th>Distance</th><th title="Kinds both places have">Shared</th><th title="Shared kinds as a part of all kinds either place has (0 to 100 %)">Alike</th></tr>
           ${nb.list.slice(0, 200).map(x => `<tr title="${esc(x.shared.join(', ') || 'nothing shared')}"><td>${esc(x.label)}</td><td>${lsDist(x.dist)}</td><td>${x.shared.length}${x.shared.length ? ` <span class="muted">${esc(x.shared.slice(0, 3).join(', '))}${x.shared.length > 3 ? '…' : ''}</span>` : ''}</td><td>${Math.round(x.similarity * 100)} %</td></tr>`).join('')}</table>` : ''}`}`;
  const pts = project.queries.filter(x => x.local && x.geomType === 'points');
  const gq = pts.find(x => x.id === lsSt.gaz.layer) || pts.find(x => x.gazetteer) || null;
  if (gq) lsSt.gaz.layer = gq.id;
  const gf = gq ? (gq.fields || []).filter(f => f !== '_fid' && f !== '_ctxkey' && f !== 'in_project') : [];
  const gc = gq ? { ...lsGuessSiteColumns(gf, (project.localLayers?.[gq.id]?.features || []).slice(0, 50).map(f => f.properties)), ...(gq.gazetteer || {}) } : {};
  const gazHtml = `<div class="small muted">A points layer of known sites (a gazetteer), with a name, a reference and, if it has one, a link for each. Add it first with <b>Project → Data → Add shapes</b> (shapefile, GeoPackage or a table with coordinates).</div>
    ${!pts.length ? '<div class="muted small">No points layer in this project yet.</div>'
     : `<label class="block">Layer of sites <select id="ls-g-layer">${opt('', '(choose a layer)', lsSt.gaz.layer)}${pts.map(x => opt(x.id, x.name, lsSt.gaz.layer)).join('')}</select></label>
        ${!gq ? '' : `<label class="block">Name of the site <select id="ls-g-name">${gf.map(f => opt(f, f, gc.name)).join('')}</select></label>
        <label class="block" title="The citation shown in the pop-up">Reference <select id="ls-g-ref">${opt('', '(none)', gc.ref)}${gf.map(f => opt(f, f, gc.ref)).join('')}</select></label>
        <label class="block" title="A web address or a DOI: the pop-up gets a button that opens it">Link to the reference <select id="ls-g-link">${opt('', '(none)', gc.link)}${gf.map(f => opt(f, f, gc.link)).join('')}</select></label>
        <label class="block" title="Which sites are drawn green">Sites with data in this project <select id="ls-g-by">${opt('near', `Those near this project’s ${T.contexts}`, lsSt.gaz.by)}${opt('column', 'Those with a value in a column', lsSt.gaz.by)}</select></label>
        ${lsSt.gaz.by === 'near' ? `<label class="block" title="A site counts as having data when ${T.aContext} of this project lies within this distance of it">Within (m) <input id="ls-g-radius" type="number" min="1" step="any" value="${lsSt.gaz.radius}" style="width:7em"></label>`
          : `<label class="block">Column <select id="ls-g-col">${gf.map(f => opt(f, f, lsSt.gaz.column || gf[0])).join('')}</select></label>`}
        <div class="row wrap"><button id="ls-g-go" class="small-btn" type="button">Mark the sites</button></div>
        <div class="small"><span class="ls-dot" style="background:${LS_SITE_COLOURS[LS_SITE_WITH]}"></span> ${esc(LS_SITE_WITH)} &nbsp; <span class="ls-dot" style="background:${LS_SITE_COLOURS[LS_SITE_WITHOUT]}"></span> ${esc(LS_SITE_WITHOUT)}</div>
        <div id="ls-g-msg" class="small muted">${gq.gazetteer ? esc(gq.gazetteer.msg || '') : 'Click a site on the map afterwards to see its reference.'}</div>`}`}`;
  const terr = rasterList().filter(r => r.terrain);
  // Where the terrain goes: by default the layer of sites when the project has no model loaded (a landscape project),
  // otherwise the middle of the view.
  const locals = project.queries.filter(x => x.local && (project.localLayers?.[x.id]?.features || []).length);
  if (lsSt.terrainWhere !== 'view' && !locals.some(x => x.id === lsSt.terrainWhere)) lsSt.terrainWhere = null;
  const tw = lsSt.terrainWhere || (!manager.stats().loaded && locals.length ? (gq && locals.find(x => x.id === gq.id) || locals[0]).id : 'view');
  const terrHtml = `<div class="small muted">The <b>Copernicus 30 m</b> terrain of the country around the site, fetched once as map tiles and kept in the project as a DEM. Points without a height then lie on it, and <b>Viewshed and line of sight</b> can use it between sites. It is coarse: right for a landscape, <b>metres off within a site</b>, where your own models and DEMs stay the truth.</div>
    <label class="block" title="Where the terrain is fetched for: around the middle of the view, or covering the whole of one of your layers (your sites, for example)">Terrain for <select id="ls-t-where">${opt('view', 'Around the middle of the view', tw)}${locals.map(x => opt(x.id, `The whole of “${x.name}”`, tw)).join('')}</select></label>
    <label class="block" title="Around the middle of the view: the terrain is a square reaching this far in every direction. For a layer: this much is added around the layer on every side. A few km gives the full 30 m detail; a wide area is read coarser.">${tw === 'view' ? 'Out to (km from the middle of the view)' : 'Margin around the layer (km)'} <input id="ls-t-km" type="number" min="0.5" max="400" step="any" value="${lsSt.terrainKm}" style="width:6em"></label>
    <div class="row wrap"><button id="ls-t-go" class="small-btn" type="button">Add the terrain</button></div>
    <div id="ls-t-msg" class="small muted">${terr.length ? `In this project: ${terr.map(r => esc(r.name)).join('; ')}.` : ''}</div>
    <div class="small muted">${esc(LS_TERRAIN.attribution)}</div>`;
  root.innerHTML = `<div class="small muted">Questions across ${T.contexts}, trenches and areas: <b>where a kind of ${T.find} occurs</b>, what places share, what lies near a place. It works on where things are attested; counts are shown beside, where there are any.</div>
    <details data-k="data" ${isOpen('data', true)}><summary>${T.Finds} and places</summary>${dataHtml}</details>
    <details data-k="dist" ${isOpen('dist', true)}><summary>Distribution: where a kind occurs</summary>${distHtml}</details>
    <details data-k="cmp" ${isOpen('cmp', false)}><summary>Compare places</summary>${cmpHtml}</details>
    <details data-k="nb" ${isOpen('nb', false)}><summary>Neighbours of a place</summary>${nbHtml}</details>
    <details data-k="gaz" ${isOpen('gaz', false)}><summary>Known sites (gazetteer)</summary>${gazHtml}</details>
    <details data-k="terr" ${isOpen('terr', false)}><summary>Regional terrain</summary>${terrHtml}</details>`;
  const on = (id, ev, fn) => { const el = $(id); if (el) el[ev] = fn; };
  const again = () => renderLandscapePane();
  on('ls-src', 'onchange', (e) => { lsSt.src = e.target.value; lsSt.cat = null; lsSt.atts = null; again(); });
  on('ls-cat', 'onchange', (e) => { lsSt.cat = e.target.value; lsSt.atts = null; again(); });
  on('ls-level', 'onchange', (e) => { lsSt.level = e.target.value; lsSt.sel.clear(); lsSt.origin = ''; again(); });
  on('ls-phase', 'onchange', (e) => { lsSt.phase = e.target.value === '*' ? null : e.target.value === '~' ? '' : e.target.value; again(); });
  on('ls-what', 'onchange', (e) => { lsSt.what = e.target.value; again(); });
  on('ls-draw', 'onclick', () => lsDrawDistribution().catch(e => toast(e.message || String(e), 'bad')));
  on('ls-q', 'oninput', (e) => { lsSt.q = e.target.value; clearTimeout(lsSt.qt); lsSt.qt = setTimeout(() => { again().then(() => { const el = $('ls-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }); }, 250); });
  on('ls-clear', 'onclick', () => { lsSt.sel.clear(); again(); });
  root.querySelectorAll('[data-ls-p]').forEach(cb => { cb.onchange = () => { cb.checked ? lsSt.sel.add(cb.dataset.lsP) : lsSt.sel.delete(cb.dataset.lsP); again(); }; });
  on('ls-origin', 'onchange', (e) => { lsSt.origin = e.target.value; again(); });
  on('ls-radius', 'onchange', (e) => { lsSt.radius = Math.max(1, +e.target.value || 500); again(); });
  on('ls-g-layer', 'onchange', (e) => { lsSt.gaz.layer = e.target.value; again(); });
  on('ls-g-by', 'onchange', (e) => { lsSt.gaz.by = e.target.value; again(); });
  on('ls-g-radius', 'onchange', (e) => { lsSt.gaz.radius = Math.max(1, +e.target.value || 500); });
  on('ls-g-col', 'onchange', (e) => { lsSt.gaz.column = e.target.value; });
  on('ls-g-go', 'onclick', () => lsMarkSites().catch(e => toast(e.message || String(e), 'bad')));
  on('ls-t-where', 'onchange', (e) => { lsSt.terrainWhere = e.target.value; again(); });
  on('ls-t-km', 'onchange', (e) => { lsSt.terrainKm = Math.min(400, Math.max(0.5, +e.target.value || 5)); });
  on('ls-t-go', 'onclick', () => lsAddTerrain().catch(e => { const m = $('ls-t-msg'); if (m) m.innerHTML = `<span class="warn">${esc(e.message || String(e))}</span>`; $('ls-t-go') && ($('ls-t-go').disabled = false); }));
}

/** Distribution → a points layer: one point per place that has the kind and can be placed. */
async function lsDrawDistribution() {
  const d = lsDistribution(lsSt.places, lsSt.what), si = lsSt.sources.find(s => s.name === lsSt.src);
  const f = lsDistributionFeatures(d, lsSt.xy, { period: lsPhaseText(), source: si?.label || lsSt.src });
  if (!f.features.length) throw new Error(d.here.length ? 'None of these places has a polygon to place it by, so there is nothing to draw. Try grouping by trench.' : 'This kind is not attested anywhere in this choice.');
  const name = `Distribution: ${lsSt.what} (by ${lsLevelName().toLowerCase()}${lsSt.phase === null ? '' : ', ' + lsPhaseText()})`;
  await addShapeLayer(name, { features: f.features, fields: ['place', 'what', 'count', 'share_pct', 'area', 'period', 'kind_of_place', 'source'], hasZ: f.hasZ, geomType: 'point',
    notes: [`Landscape studies: where "${lsSt.what}" is attested, one point per ${lsLevelName().toLowerCase()}, at the middle of its ${T.contexts}' polygons. count is how many were recorded there (not a density).`] }, 'Landscape studies', { noZoom: false });
  const nq = project.queries[project.queries.length - 1];
  nq.size = ({ context: 0.25, trench: 1, area: 3 })[lsSt.level] || 1; nq.landscape = { what: lsSt.what, level: lsSt.level, phase: lsSt.phase, src: lsSt.src, cat: lsSt.cat };
  await runQuery(nq); renderQueries(); markDirty(); requestRender();
  toast(`${name}: ${f.features.length} ${f.features.length === 1 ? 'place' : 'places'} drawn${f.unplaced ? `; ${f.unplaced} more have no polygon and are only in the list` : ''}.`);
}

/** Known sites: write in_project on every site, colour the layer green / orange by it, and remember which columns are the name, reference and link. */
async function lsMarkSites() {
  const q = project.queries.find(x => x.id === lsSt.gaz.layer); if (!q) throw new Error('Choose the layer of sites.');
  const feats = project.localLayers?.[q.id]?.features || [];
  if (!feats.length) throw new Error('That layer has no sites.');
  const by = $('ls-g-by').value;
  let rule;
  if (by === 'column') rule = { by: 'column', column: $('ls-g-col').value };
  else {
    const radius = Math.max(1, +$('ls-g-radius').value || 500);
    const ctxXY = lsSt.ctxXY.size ? lsSt.ctxXY : await lsContextPositions();
    rule = { by: 'near', radius, positions: [...ctxXY.values()] };
    lsSt.gaz.radius = radius;
  }
  const r = lsMarkSitesFn(feats, rule);
  const how = rule.by === 'column' ? `those with a value in "${rule.column}"` : `those within ${lsDist(rule.radius)} of ${T.aContext} of this project${rule.positions.length ? '' : ` (this project has no ${T.context} polygons loaded, so none: connect the database, or choose “Those with a value in a column”)`}`;
  q.gazetteer = { name: $('ls-g-name')?.value || '', ref: $('ls-g-ref')?.value || '', link: $('ls-g-link')?.value || '', by: rule.by, radius: rule.radius || null, column: rule.column || null,
                  msg: `${r.with} of ${feats.length} sites have data in this project (${how}).` };
  if (!q.fields.includes('in_project')) q.fields = [...q.fields.filter(f => f !== '_fid'), 'in_project', ...(q.fields.includes('_fid') ? ['_fid'] : [])];
  q.style = { ...defaultStyle(q.color), ...(q.style || {}), mode: 'categories', field: 'in_project',
              classes: [LS_SITE_WITH, LS_SITE_WITHOUT].map(v => ({ value: v, label: v, color: LS_SITE_COLOURS[v], visible: true, count: 0 })) };
  classify(q.style, feats.map(f => f.properties));
  logChange('known sites marked', `${q.name}: ${q.gazetteer.msg}`);
  await runQuery(q); renderQueries(); markDirty(); requestRender();
  renderLandscapePane();
}

/** The head of a known site's pop-up: its name, where it stands, the reference, and a button to the reference's link. */
function lsSiteCardHTML(q, f) {
  const g = q?.gazetteer; if (!g) return '';
  const p = f.properties || {}, link = g.link ? lsRefLink(p[g.link]) : null, ref = g.ref ? String(p[g.ref] ?? '').trim() : '';
  const anyLink = link || lsRefLink(ref);
  const st = p.in_project;
  return `<div class="ls-site">
    ${st ? `<div class="small"><span class="ls-dot" style="background:${LS_SITE_COLOURS[st] || '#999'}"></span> ${esc(st)}</div>` : ''}
    ${ref ? `<div class="small"><b>Reference:</b> ${esc(ref)}</div>` : '<div class="small muted">No reference recorded for this site.</div>'}
    ${anyLink ? `<div class="row"><a class="small-btn" href="${esc(anyLink)}" target="_blank" rel="noopener noreferrer">Open the reference ↗</a></div>` : ''}
  </div>`;
}

/** Regional terrain: the tiles around the middle of the view → a DEM in the project's grid → a raster of the project. */
async function lsAddTerrain() {
  const msg = (t) => { const m = $('ls-t-msg'); if (m) m.textContent = t; };
  if (!projCrs()) throw new Error(noCrsSay('Terrain from the web'));
  const crs = await needCrs(projCrs());
  if (!crs) throw new Error(`The project's coordinate system (EPSG:${project.crs}) is not one the program can convert to longitude and latitude, so the terrain cannot be placed.`);
  const where = $('ls-t-where')?.value || 'view';
  const km = Math.min(400, Math.max(0.5, +$('ls-t-km').value || 5)), half = km * 1000;
  let bbox, whereText;
  if (where === 'view') {
    if (!manager.origin) throw new Error('There is nothing in the view yet to centre the terrain on. Add a layer and choose it under "Terrain for".');
    const c = toAbs(controls.target);
    bbox = [c[0] - half, c[1] - half, c[0] + half, c[1] + half]; whereText = `${km} km around the middle of the view`;
  } else {
    const lq = project.queries.find(x => x.id === where), feats = project.localLayers?.[where]?.features || [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const f of feats) { const m = lsMiddleOf(f.geometry); if (!m) continue; x0 = Math.min(x0, m[0]); x1 = Math.max(x1, m[0]); y0 = Math.min(y0, m[1]); y1 = Math.max(y1, m[1]); }
    if (!Number.isFinite(x0)) throw new Error('That layer has no shapes to cover.');
    bbox = [x0 - half, y0 - half, x1 + half, y1 + half]; whereText = `“${lq?.name || 'the layer'}” and ${km} km around it`;
  }
  // Say where on the Earth this is, so a layer in the wrong coordinate system shows itself before anything is fetched.
  const [clon, clat] = toGeographic(crs, (bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2);
  const placeText = `${Math.abs(clat).toFixed(3)}° ${clat >= 0 ? 'N' : 'S'}, ${Math.abs(clon).toFixed(3)}° ${clon >= 0 ? 'E' : 'W'}`;
  const wKm = (bbox[2] - bbox[0]) / 1000, hKm = (bbox[3] - bbox[1]) / 1000;
  if (!Number.isFinite(clat) || Math.abs(clat) > 84 || wKm > 2000 || hKm > 2000)
    throw new Error(`This would be ${Math.round(wKm)} × ${Math.round(hKm)} km centred on ${placeText}, which cannot be right. The layer is probably not in the project's coordinate system (EPSG:${projCrs()}): add it again with its .prj file.`);
  $('ls-t-go').disabled = true; msg('Fetching the terrain…');
  // Tiles are kept in the project folder (.terrain/z/x/y.webp), so only tiles that are not already there, or in the
  // browser's store on this computer, are asked of the service.
  let store = null;
  try {
    if (folder?.root?.getDirectoryHandle && await ensurePermission(folder.root)) store = {
      get: (rel) => readSidecar(folder.root, `.terrain/${rel}`).catch(() => null),
      put: (rel, bytes) => { const parts = rel.split('/'), name = parts.pop(); return writeSidecar(folder.root, `.terrain/${parts.join('/')}`, name, bytes); } };
  } catch { /* no folder to keep them in */ }
  const d = await lsLoadTerrain({ bbox, store, toLonLat: (E, N) => toGeographic(crs, E, N), onProgress: (a, b) => msg(`Getting the terrain: tile ${a} of ${b}…`) });
  const had = d.sources.project + d.sources.browser + d.sources.memory;
  const tilesText = `${d.tiles} ${d.tiles === 1 ? 'tile' : 'tiles'}: ${d.sources.network} fetched from the service, ${had} already here${had ? ` (${[d.sources.project && `${d.sources.project} in the project folder`, (d.sources.browser + d.sources.memory) && `${d.sources.browser + d.sources.memory} on this computer`].filter(Boolean).join(', ')})` : ''}.`;
  if (d.missing === d.width * d.height) throw new Error('No terrain came back for this place.');
  const name = where === 'view' ? `Regional terrain, ${km} km (Copernicus 30 m)` : `Regional terrain, ${Math.round(wKm)} × ${Math.round(hKm)} km (Copernicus 30 m)`, stem = `terrain_${Date.now().toString(36)}`;
  Object.assign(d, { name, epsg: projCrs() });
  const bytes = new Uint8Array(writeGeoTiff(d, d.epsg));
  const r = { id: crypto.randomUUID?.() || String(Date.now() + Math.random()), name, visible: true, opacity: 1, z: null, onDem: null, detail: Math.max(d.width, d.height),
              terrain: { source: LS_TERRAIN.id, name: LS_TERRAIN.name, attribution: LS_TERRAIN.attribution, zSource: LS_TERRAIN.zSource, fetched: new Date().toISOString().slice(0, 10), cell: Math.round(d.cell * 10) / 10, zoom: d.zoom, tiles: d.tiles, tilesFetched: d.sources.network, km, where: whereText, centre: [Math.round(clon * 1e4) / 1e4, Math.round(clat * 1e4) / 1e4] } };
  let kept = false;
  try {
    if (folder?.root?.getDirectoryHandle && await ensurePermission(folder.root)) { await writeSidecar(folder.root, '.renders', `${stem}.tif`, bytes); r.rel = `.renders/${stem}.tif`; kept = true; }
  } catch { /* not kept in the folder: used for this session */ }
  if (!kept) r.session = true;
  const rt = { loading: true }; rasterRT.set(r.id, rt); rasterList().push(r);
  try {
    rt.data = await readRasterInProject(new File([bytes], `${stem}.tif`, { type: 'image/tiff' }), null, r.detail);
    rt.data.notes = [...(rt.data.notes || []), LS_TERRAIN.attribution, `Heights from it are interpolated from ${LS_TERRAIN.name}: right for a landscape, metres off within a site.`];
    r.kind = rt.data.kind; rt.loading = false;
    buildRaster(r); autoDrapePictures(); redrapeFlatLayers();
  } catch (e) { rasterRT.delete(r.id); const l = rasterList(), i = l.indexOf(r); if (i >= 0) l.splice(i, 1); throw e; }
  logChange('raster added', `${name}: ${d.width} × ${d.height} cells of ${r.terrain.cell} m from ${d.tiles} tiles (zoom ${d.zoom}), ${Math.round(d.min)} to ${Math.round(d.max)} m`);
  markDirty(); renderRasterPane(); renderTree?.(); requestRender();
  await renderLandscapePane();
  zoomToBox(new THREE.Box3(toLocal([bbox[0], bbox[1], d.min]), toLocal([bbox[2], bbox[3], Math.max(d.max, d.min + 1)])));
  const flat = d.max - d.min < 1, tm = $('ls-t-msg');
  if (tm) tm.innerHTML = `Added: ${esc(whereText)}, centred on ${placeText}. ${Math.round(wKm)} × ${Math.round(hKm)} km in cells of ${r.terrain.cell} m, heights ${Math.round(d.min)} to ${Math.round(d.max)} m. ${esc(tilesText)}${flat ? ` <span class="warn">It is flat at ${Math.round(d.min)} m: this is open sea or level ground. If your sites should be here, check that ${placeText} is where they are.</span>` : ''}`;
  toast(`${name} added to Rasters: ${d.width} × ${d.height} cells of ${r.terrain.cell} m, ${Math.round(d.min)} to ${Math.round(d.max)} m.${kept ? '' : ' It is kept for this session only: open a project folder to keep it.'}`);
  return r;
}
$('btn-ls-open')?.addEventListener('click', () => openPane('landscape'));
$('btn-ls-terrain')?.addEventListener('click', () => { openPane('landscape'); setTimeout(() => { const d = document.querySelector('#ls-root details[data-k="terr"]'); if (d) { d.open = true; d.scrollIntoView({ block: 'nearest' }); } }, 400); });
$('btn-ls-sites')?.addEventListener('click', () => { openPane('landscape'); setTimeout(() => { const d = document.querySelector('#ls-root details[data-k="gaz"]'); if (d) { d.open = true; d.scrollIntoView({ block: 'nearest' }); } }, 400); });
