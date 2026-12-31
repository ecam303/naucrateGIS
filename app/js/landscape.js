// SPDX-License-Identifier: GPL-3.0-or-later
// Landscape studies: the sums (no page, no scene, so they can be tested alone in Node).
//
// The idea (docs/LANDSCAPE.md): every find record is reduced to an ATTESTATION, "this kind of thing is attested at this
// place in this period, according to this source". Places nest (context inside trench inside area), so the same questions
// can be asked inside one site, between sites and across a region by changing only the level the places are grouped by.
//
//   attestation: { cid, ctx, trench, area, phase, what, count }
//     cid    the context's id in its source (null when only the trench is known)
//     ctx    the context's label, trench, area: where it is, at each level
//     phase  the period of the context, when one is recorded ('' when not)
//     what   the kind (a fabric, a shape, a material: one value of the column the finds are broken down by)
//     count  how many (or the summed measure of the source). Presence is count > 0. No sum here needs the count to be
//            comparable between places: distribution, comparison and neighbourhood all work on presence, and show the
//            count beside it where there is one.
//
// What is NOT done here, on purpose: no density (count per area or volume), and no weighting of excavation against
// survey. A count says how much was recorded, which depends on how much was dug and how it was collected.

export const LEVELS = [['context', '{Context}'], ['trench', 'Trench'], ['area', 'Area']];
const NONE = '(none)';
const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });

/**
 * rows: [{ link, category, value }] (one source broken down by one column, as the Charts tab reads them)
 * placeOf(link) -> { cid, ctx, trench, phase } | null   (where a record's link, an ASU or a context, belongs)
 * areaOf(trench) -> area name | null
 * Returns { atts, lost } where lost is the count that could not be placed in any context or trench.
 * Records with no kind ('(none)', empty) are left out: nothing is attested by them.
 */
export function buildAttestations(rows, placeOf, areaOf = () => null) {
  const atts = []; let lost = 0;
  for (const r of rows || []) {
    const count = Number(r.value) || 0; if (count <= 0) continue;
    const what = r.category == null || String(r.category).trim() === '' ? NONE : String(r.category);
    if (what === NONE) continue;
    const p = placeOf(String(r.link));
    if (!p || (!p.cid && !p.trench)) { lost += count; continue; }
    atts.push({ cid: p.cid || null, ctx: p.ctx != null ? String(p.ctx) : null, trench: p.trench || '', area: areaOf(p.trench) || '', phase: p.phase ? String(p.phase) : '', what, count });
  }
  return { atts, lost };
}

/** The key and label of the place an attestation belongs to at a level; null when it has no place at that level. */
export function placeKey(a, level) {
  if (level === 'area') return a.area ? { key: `area:${a.area}`, label: a.area } : null;
  if (level === 'trench') return a.trench ? { key: `trench:${a.trench}`, label: `Trench ${a.trench}` } : null;
  if (!a.cid) return null;
  return { key: `ctx:${a.cid}`, label: `${a.trench ? a.trench + '/' : ''}${a.ctx ?? String(a.cid).slice(0, 6)}` };
}

/** The periods found in the attestations, in natural order ('' = none recorded, last). */
export function phasesOf(atts) {
  const s = new Set(atts.map(a => a.phase));
  return [...s].sort((a, b) => (a === '') - (b === '') || natural(a, b));
}

/**
 * Group attestations into places at a level. phase: undefined / null = every period; '' = those with none recorded.
 * Returns a Map key -> { key, label, level, kinds: Map(what -> count), total, phases: Set, cids: Set, trenches: Set, area }.
 */
export function groupPlaces(atts, level = 'context', phase = null) {
  const out = new Map();
  for (const a of atts) {
    if (phase !== null && phase !== undefined && a.phase !== phase) continue;
    const k = placeKey(a, level); if (!k) continue;
    let p = out.get(k.key);
    if (!p) out.set(k.key, p = { key: k.key, label: k.label, level, kinds: new Map(), total: 0, phases: new Set(), cids: new Set(), trenches: new Set(), area: a.area || '' });
    p.kinds.set(a.what, (p.kinds.get(a.what) || 0) + a.count); p.total += a.count;
    if (a.phase) p.phases.add(a.phase);
    if (a.cid) p.cids.add(a.cid);
    if (a.trench) p.trenches.add(a.trench);
  }
  return out;
}

/** Every kind attested in a set of places: [{ what, count, places }] with the most widespread first (then the most numerous). */
export function kindsOf(places) {
  const m = new Map();
  for (const p of places.values()) for (const [w, c] of p.kinds) { const e = m.get(w) || m.set(w, { what: w, count: 0, places: 0 }).get(w); e.count += c; e.places++; }
  return [...m.values()].sort((a, b) => b.places - a.places || b.count - a.count || natural(a.what, b.what));
}

/**
 * Where one kind occurs: [{ key, label, count, share }] for the places that have it, most first.
 * share = this kind's part of everything counted at that place (0..1): a rough guide inside one source only.
 * absent = how many of the places do not have it (they were looked at, in the sense that they have other finds of this source).
 */
export function distribution(places, what) {
  const here = [];
  for (const p of places.values()) { const c = p.kinds.get(what) || 0; if (c > 0) here.push({ key: p.key, label: p.label, count: c, share: p.total ? c / p.total : 0, area: p.area }); }
  here.sort((a, b) => b.count - a.count || natural(a.label, b.label));
  return { what, here, absent: places.size - here.length, of: places.size };
}

/** Shared kinds over all kinds of two places (Jaccard on presence, 0..1; 0 when neither has anything). */
export function similarity(a, b) {
  let both = 0; for (const w of a.kinds.keys()) if (b.kinds.has(w)) both++;
  const all = a.kinds.size + b.kinds.size - both;
  return all ? both / all : 0;
}

/**
 * Two or more places side by side.
 * Returns { places: [labels], common: [what], unique: [[label, [what]]], partial: [what in some but not all],
 *           rows: [{ what, counts: [per place], n: places that have it }] } with the kinds shared by most places first.
 */
export function comparePlaces(places, keys) {
  const sel = keys.map(k => places.get(k)).filter(Boolean);
  const all = new Set(); for (const p of sel) for (const w of p.kinds.keys()) all.add(w);
  const rows = [...all].map(w => { const counts = sel.map(p => p.kinds.get(w) || 0); return { what: w, counts, n: counts.filter(c => c > 0).length }; })
    .sort((a, b) => b.n - a.n || b.counts.reduce((s, c) => s + c, 0) - a.counts.reduce((s, c) => s + c, 0) || natural(a.what, b.what));
  const common = sel.length > 1 ? rows.filter(r => r.n === sel.length).map(r => r.what) : [];
  const unique = sel.map((p, i) => [p.label, rows.filter(r => r.n === 1 && r.counts[i] > 0).map(r => r.what)]);
  const partial = rows.filter(r => r.n > 1 && r.n < sel.length).map(r => r.what);
  return { places: sel.map(p => p.label), keys: sel.map(p => p.key), common, unique, partial, rows };
}

/**
 * The places within a distance of one place, nearest first, with what they share with it.
 * xy: Map key -> [E, N] (project coordinates, metres). Places with no position are counted in `unplaced` and left out.
 * Returns { origin, radius, list: [{ key, label, dist, shared: [what], onlyHere: n, onlyThere: n, similarity }], unplaced }.
 */
export function neighbours(places, originKey, radius, xy) {
  const o = places.get(originKey), op = xy.get(originKey);
  if (!o || !op) return { origin: o?.label || null, radius, list: [], unplaced: 0, noOrigin: true };
  const list = []; let unplaced = 0;
  for (const p of places.values()) {
    if (p.key === originKey) continue;
    const q = xy.get(p.key); if (!q) { unplaced++; continue; }
    const dist = Math.hypot(q[0] - op[0], q[1] - op[1]); if (!(dist <= radius)) continue;
    const shared = [...o.kinds.keys()].filter(w => p.kinds.has(w)).sort(natural);
    list.push({ key: p.key, label: p.label, dist, shared, onlyHere: o.kinds.size - shared.length, onlyThere: p.kinds.size - shared.length, similarity: similarity(o, p) });
  }
  list.sort((a, b) => a.dist - b.dist || natural(a.label, b.label));
  return { origin: o.label, radius, list, unplaced };
}

// ---------------------------------------------------------------------------------------------
// Where a place is
// ---------------------------------------------------------------------------------------------

/** The middle of a polygon, multipolygon, line or point geometry: the mean of the vertices of its outer rings (each ring's
 *  closing vertex counted once). [E, N] or [E, N, Z] when every vertex has a height. A mean of vertices, not the centre
 *  of area: for a marker on a map it differs by little, and it never falls far outside a polygon the way a centroid of a
 *  very uneven ring can. */
export function middleOf(g) {
  if (!g || !g.coordinates) return null;
  const pts = [];
  const ring = (r, closed) => { const n = closed && r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.length - 1 : r.length; for (let i = 0; i < n; i++) pts.push(r[i]); };
  if (g.type === 'Point') pts.push(g.coordinates);
  else if (g.type === 'MultiPoint') for (const p of g.coordinates) pts.push(p);
  else if (g.type === 'LineString') ring(g.coordinates, false);
  else if (g.type === 'MultiLineString') for (const l of g.coordinates) ring(l, false);
  else if (g.type === 'Polygon') { if (g.coordinates[0]) ring(g.coordinates[0], true); }
  else if (g.type === 'MultiPolygon') for (const p of g.coordinates) { if (p[0]) ring(p[0], true); }
  if (!pts.length) return null;
  let x = 0, y = 0, z = 0, nz = 0;
  for (const p of pts) { x += p[0]; y += p[1]; if (Number.isFinite(p[2])) { z += p[2]; nz++; } }
  const out = [x / pts.length, y / pts.length];
  if (nz === pts.length) out.push(z / nz);
  return out;
}

/** The mean of several positions ([E, N] or [E, N, Z]); Z only when all have one. */
export function meanOf(list) {
  const ps = list.filter(Boolean); if (!ps.length) return null;
  const out = [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];
  if (ps.every(p => Number.isFinite(p[2]))) out.push(ps.reduce((s, p) => s + p[2], 0) / ps.length);
  return out;
}

/**
 * The position of every place: a context at the middle of its polygon; a trench or an area at the mean of the middles
 * of its contexts that have a polygon. ctxXY: Map cid -> [E, N(, Z)]. A place none of whose contexts has a polygon has
 * no position: it is still listed, and counted as "not on the map".
 */
export function placePositions(places, ctxXY) {
  const xy = new Map();
  for (const p of places.values()) {
    const pos = meanOf([...p.cids].map(c => ctxXY.get(c)));
    if (pos) xy.set(p.key, pos);
  }
  return xy;
}

/** Point features for a layer on the map: one per place that has the kind and a position. */
export function distributionFeatures(dist, xy, o = {}) {
  const feats = []; let unplaced = 0;
  for (const d of dist.here) {
    const p = xy.get(d.key); if (!p) { unplaced++; continue; }
    feats.push({ type: 'Feature', id: feats.length + 1, geometry: { type: 'Point', coordinates: p.slice() },
      properties: { place: d.label, what: dist.what, count: Math.round(d.count * 1000) / 1000, share_pct: Math.round(d.share * 1000) / 10, area: d.area || '',
                    period: o.period || 'all', kind_of_place: o.kindOfPlace || 'excavation', source: o.source || '' } });
  }
  return { features: feats, unplaced, hasZ: feats.length > 0 && feats.every(f => f.geometry.coordinates.length > 2) };
}

// ---------------------------------------------------------------------------------------------
// Known sites (a gazetteer layer)
// ---------------------------------------------------------------------------------------------

export const SITE_WITH = 'Data in this project', SITE_WITHOUT = 'Known site, no data here';
export const SITE_COLOURS = { [SITE_WITH]: '#2e9e5b', [SITE_WITHOUT]: '#e8862e' };       // green, orange

/** A web address for a reference: a value that is one (http / https), or a DOI ("10.1234/abc", "doi:10...", "https://doi.org/10...")
 *  turned into https://doi.org/...; null for anything else (a plain citation has no link to give). */
export function refLink(v) {
  const s = String(v ?? '').trim(); if (!s) return null;
  if (/^https?:\/\/[^\s<>"']+$/i.test(s)) return s;
  const m = /^(?:doi:\s*)?(10\.\d{4,9}\/[^\s<>"']+)$/i.exec(s);
  return m ? `https://doi.org/${m[1]}` : null;
}

/** Guess the columns of a gazetteer: its name, its reference (the citation) and its link (a web address or DOI). */
export function guessSiteColumns(fields, sample = []) {
  const pick = (re) => fields.find(f => re.test(f)) || '';
  const link = pick(/^(url|link|doi|web|href)/i) || fields.find(f => sample.some(p => refLink(p?.[f]))) || '';
  return { name: pick(/^(site_?name|name|site|toponym|label|title)/i) || fields[0] || '', ref: pick(/ref|biblio|citation|source|publication/i), link };
}

/**
 * Mark each site of a gazetteer as having data in this project or not, in the property `in_project`.
 * rule: { by: 'near', radius (m), positions: [[E, N], ...] }   a site within the radius of any place that has data
 *       { by: 'column', column }                               a site whose column holds a value (not empty, 0, no, false)
 * Returns { with, without }. Sites keep everything else they had.
 */
export function markSites(features, rule) {
  let yes = 0, no = 0;
  const falsy = /^(|0|no|n|false|f|none|null|-)$/i;
  for (const f of features) {
    let has = false;
    if (rule.by === 'column') has = !falsy.test(String(f.properties?.[rule.column] ?? '').trim());
    else {
      const p = middleOf(f.geometry), r = rule.radius || 0;
      if (p) for (const q of rule.positions || []) { if (Math.abs(q[0] - p[0]) <= r && Math.abs(q[1] - p[1]) <= r && Math.hypot(q[0] - p[0], q[1] - p[1]) <= r) { has = true; break; } }
    }
    (f.properties ||= {}).in_project = has ? SITE_WITH : SITE_WITHOUT;
    has ? yes++ : no++;
  }
  return { with: yes, without: no };
}
