// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// The Lasso pane: outline an area on the scene and see everything the database holds inside it (materials, special finds by
// category, pottery fabrics and shapes, obsidian...), and whether the area is unusual compared with the rest of its area.
// The statistics are in lasso.js; the drawing of the outline is in main.js (tool "lasso").
import { selectAsus, unitsFromRows, enrich, combos, pointInRing, worthALook } from './lasso.js';
import { chartSources, bulkRowsFor, areaNameOfTrench } from './chartstab.js';

import { T } from './profile.js';                       // the words of this project (context, find, sub-unit)
let D = null, run = 0, last = null, sources = [];
const st = { mode: 'half', ref: 'typical', panels: null, ring: null, busy: false, msg: '' };
export function initLassoPane(deps) { D = deps; }
export const lassoHas = () => !!last;
export const lassoExported = () => !!last?.exported;
export const lassoMarkExported = () => { if (last) last.exported = true; };
export function lassoClear() { last = null; st.ring = null; run++; const b = document.getElementById('lp-result'); if (b) b.innerHTML = ''; }
/** The outline as a layer feature: ring in project coordinates and a summary of what is inside. */
export function lassoLayerData() {
  if (!last) return null;
  const hi = [], lo = [];
  for (const p of last.panels) for (const r of p.res.rows) if (r.robust && r.nIn >= 3) (r.ratio >= 1 ? hi : lo).push(`${r.kind} (${p.label.replace(/^[^:]*: ?/, '')}) ${r.ratio >= 10 ? r.ratio.toFixed(0) : r.ratio.toFixed(1)}x`);
  return { ring: last.ring, props: { asus_inside: last.inAsus.size, trenches: [...last.inTrenches].join(', ') || '?', compared_with: last.refLabel, reference_asus: last.refAsus.size, unusually_high: hi.slice(0, 8).join('; '), unusually_low: lo.slice(0, 5).join('; '), combos: last.combos.slice(0, 3).map(c => `${c.a} + ${c.b}`).join('; ') } };
}
export const lassoState = () => ({ ...st, result: last && { asus: last.inAsus?.size, panels: last.panels?.map(p => [p.key, p.res.rows.length]), combos: last.combos?.length } });

const DEFAULT_PANELS = [/^bags$/, /special/i, /^pottery_fabrics$/, /^pottery_shapes$/, /^obsidian$/, /^metal$/, /^animal_bone$/, /^worked_stone$/, /^shell_objects$/];
const pct = (v) => !Number.isFinite(v) ? '–' : v >= 0.1 ? `${(100 * v).toFixed(0)}%` : `${(100 * v).toFixed(1)}%`;
const times = (r) => !Number.isFinite(r) ? 'only here' : r >= 10 ? `${r.toFixed(0)}×` : `${r.toFixed(1)}×`;
const num = (v) => (Math.round(v * 10) / 10).toLocaleString('en-GB');

/** The pane: options, then the result of the last outline. */
export async function renderLassoPane() {
  const root = document.getElementById('lasso-root'); if (!root) return;
  try { sources = (await chartSources()).filter(s => !s.error && s.category); } catch { sources = []; }
  if (!st.panels) st.panels = new Set(sources.filter(s => DEFAULT_PANELS.some(re => re.test(s.name))).map(s => s.name));
  const esc = D.esc, opt = (v, l, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`;
  const n = D.points().length;
  root.innerHTML = `
    <div class="small">
      <div class="muted">Click points around an area on the models to outline it (at least 3). <b>Enter</b> or <i>Finish</i> closes the outline, <b>Backspace</b> removes the last point, <b>Esc</b> cancels. Everything the database holds for the ${T.units} inside is counted, even ${T.finds} that are not drawn.</div>
      <div class="row" style="margin:8px 0;gap:6px;flex-wrap:wrap">
        <button id="lp-draw" class="small-btn">Draw an outline</button>
        <button id="lp-finish" class="small-btn" ${n >= 3 ? '' : 'disabled'}>Finish (${n} points)</button>
        <button id="lp-undo" class="small-btn" ${n ? '' : 'disabled'}>Undo point</button>
        <button id="lp-clear" class="small-btn">Clear</button>
      </div>
      <label class="block" title="${T.AUnit}'s polygon is sampled on a grid; this is how much of it must lie inside the outline">Count ${T.aUnit} when <select id="lp-mode">${opt('half', 'at least half of it is inside', st.mode)}${opt('any', 'any part of it is inside', st.mode)}${opt('most', 'nearly all of it is inside', st.mode)}</select></label>
      <label class="block" title="What the outlined area is compared with">Compare with <select id="lp-ref">${opt('typical', 'a typical other trench of the same area (every trench counts equally)', st.ref)}${opt('area', `the rest of the same area, all ${T.finds} pooled (Areas box of the Charts tab)`, st.ref)}${opt('trench', 'the rest of the same trench(es)', st.ref)}${opt('site', 'the whole site', st.ref)}</select></label>
      <details ${st.panelsOpen ? 'open' : ''} id="lp-panels"><summary>What to count (${st.panels.size} of ${sources.length})</summary>
        <div class="ch-picks" style="max-height:200px">${sources.map(s => `<label class="small check"><input type="checkbox" data-src="${esc(s.name)}" ${st.panels.has(s.name) ? 'checked' : ''}> ${esc(s.label)}</label>`).join('') || `<span class="muted">No ${T.finds} sources on the server.</span>`}</div>
      </details>
    </div>
    <div id="lp-result" class="small" style="margin-top:10px"></div>`;
  const $ = (id) => document.getElementById(id);
  $('lp-draw').onclick = () => D.startTool();
  $('lp-finish').onclick = () => D.finish();
  $('lp-undo').onclick = () => D.undo();
  $('lp-clear').onclick = () => { D.clear(); st.ring = null; last = null; renderLassoPane(); };
  $('lp-mode').onchange = (e) => { st.mode = e.target.value; if (st.ring) runLasso(st.ring); };
  $('lp-ref').onchange = (e) => { st.ref = e.target.value; if (st.ring) runLasso(st.ring); };
  $('lp-panels').ontoggle = (e) => { st.panelsOpen = e.target.open; };
  root.querySelectorAll('[data-src]').forEach(c => { c.onchange = () => { c.checked ? st.panels.add(c.dataset.src) : st.panels.delete(c.dataset.src); if (st.ring) runLasso(st.ring); else renderLassoPane(); }; });
  showResult();
}

/** Called by the tool when the outline is closed (ring: [[x, y]] in the project's coordinates). */
export async function runLasso(ring) {
  st.ring = ring; const my = ++run, box = document.getElementById('lp-result');
  if (box) box.innerHTML = '<div class="muted">Counting what is inside…</div>';
  try {
    const [L, P] = await Promise.all([D.links(), D.polygons()]);
    const polys = [...P.asu];
    const have = new Set(P.asu.map(p => String(p.id))), ctxParts = new Map(P.ctx.map(p => [String(p.id), p.parts]));
    let viaContext = 0, noPoly = 0;
    for (const [asu, a] of L.asu) { if (have.has(String(asu))) continue; const parts = a.ctx && ctxParts.get(String(a.ctx)); if (parts) { polys.push({ id: asu, parts }); viaContext++; } else noPoly++; }
    const inMap = selectAsus(polys, ring, st.mode), inAsus = new Set(inMap.keys());
    const trenchOf = (u) => String(L.asu.get(u)?.trench || '').toUpperCase();
    const inTrenches = new Set([...inAsus].map(trenchOf).filter(Boolean));
    const areas = new Set([...inTrenches].map(t => areaNameOfTrench(t)).filter(Boolean));
    const typical = st.ref === 'typical';
    const refOk = (trench, area) => typical ? !inTrenches.has(trench) && (areas.size ? areas.has(area) : true) : st.ref === 'site' ? true : st.ref === 'trench' ? inTrenches.has(trench) : (area ? areas.has(area) : inTrenches.has(trench));
    const refAsus = new Set([...L.asu.keys()].filter(u => !inAsus.has(u) && refOk(trenchOf(u), areaNameOfTrench(trenchOf(u)))));
    const refLabel = typical ? (areas.size ? `the other trenches of ${[...areas].join(' and ')}, each counted equally` : 'the other trenches of the site, each counted equally') : st.ref === 'site' ? 'the whole site' : st.ref === 'trench' ? `the rest of trench ${[...inTrenches].join(', ')}` : areas.size ? `the rest of ${[...areas].join(' and ')}` : `the rest of trench ${[...inTrenches].join(', ')} (no area is set for it in the Charts tab)`;
    const panels = [], presence = [];
    const sfs = await D.artefacts(); if (my !== run) return;
    for (const name of st.panels) {
      const s = sources.find(x => x.name === name); if (!s) continue;
      const isSf = sfs?.length && /special/i.test(s.name + s.label);
      let units, inIds, refIds, note = '', groupOf = null;
      if (isSf) {                                                // special finds by their own position: only those really inside the outline
        units = new Map(); inIds = []; refIds = new Set();
        const byAsu = new Map(), tOf = new Map(); groupOf = (u) => tOf.get(u);
        for (const f of sfs) {
          const inside = pointInRing(f.x, f.y, ring), key = f.asu || `sf:${f.id}`, kind = f.category || '(no category)';
          const unit = inside ? `${key}#in` : key; tOf.set(unit, String(f.trench || trenchOf(f.asu)).toUpperCase());
          const m = units.get(unit) || units.set(unit, new Map()).get(unit);
          m.set(kind, (m.get(kind) || 0) + 1);
          if (inside) inIds.push(unit); else if (refOk(String(f.trench || trenchOf(f.asu)).toUpperCase(), areaNameOfTrench(String(f.trench || trenchOf(f.asu)).toUpperCase()))) refIds.add(unit);
          const b = byAsu.get(key) || byAsu.set(key, new Map()).get(key); b.set(kind, (b.get(kind) || 0) + 1);
        }
        inIds = [...new Set(inIds)]; refIds = [...refIds]; presence.push({ key: name, label: s.label, units: byAsu });
        note = `by each ${T.find}'s own position (${sfs.filter(f => f.estimated).length} positions are estimates)`;
      } else {
        const rows = await bulkRowsFor(name, s.category); if (my !== run) return;
        units = unitsFromRows(rows); inIds = [...inAsus]; refIds = [...refAsus]; groupOf = trenchOf; presence.push({ key: name, label: s.label, units });
      }
      const res = enrich(units, inIds, refIds, typical ? { groupOf } : {});
      panels.push({ key: name, label: s.label, res, note, unit: s.measure === 'count' ? 'records' : s.measure.replace('sum:', '') });
    }
    if (my !== run) return;
    // combinations of kinds, at the level of ASUs
    const items = [];
    for (const pr of presence) {
      const universe = new Set(pr.units.keys()), kinds = new Map();
      for (const [u, m] of pr.units) for (const k of m.keys()) if (k !== '(none)') (kinds.get(k) || kinds.set(k, new Set()).get(k)).add(u);
      for (const [k, asus] of kinds) items.push({ id: `${pr.key}|${k}`, label: `${pr.label.replace(/^[^:]*: ?/, '')} › ${k}`, asus, universe });
    }
    const combo = combos(items, inAsus, refAsus).filter(c => c.synergy >= 1.5 && c.q < 0.05).slice(0, 8);
    last = { ring, inAsus, inMap, refAsus, refLabel, inTrenches, areas, viaContext, noPoly, panels, combos: combo, polys };
    D.showSelected(polys.filter(p => inAsus.has(String(p.id))));
    showResult();
  } catch (e) {
    console.error('Lasso', e);
    if (box) box.innerHTML = `<div class="ch-stat"><b>Something went wrong:</b> ${D.esc(e?.message || String(e))}</div>`;
  }
}

function showResult() {
  const box = document.getElementById('lp-result'); if (!box || !last) return;
  const esc = D.esc, L = last, nIn = L.inAsus.size;
  const sum = [];
  if (!nIn) { box.innerHTML = `<div class="ch-stat"><b>No ${T.unit} is inside this outline.</b> Outline part of a model that has ${T.unit} polygons, or choose “any part of it is inside” above.</div>`; return; }
  sum.push(`Your outline covers <b>${nIn}</b> ${nIn === 1 ? T.unit : T.units} in trench${L.inTrenches.size === 1 ? '' : 'es'} <b>${esc([...L.inTrenches].join(', ') || '?')}</b>, compared with <b>${L.refAsus.size}</b> ${T.units} in ${esc(L.refLabel)}.`);
  const strong = [], weak = [];
  for (const p of L.panels) {
    const small = p.res.nIn < 5;
    for (const r of p.res.rows) { if (r.robust && !small && r.nIn >= 3) strong.push({ ...p, r }); else if ((r.q < 0.05 || r.q2 < 0.05) && !small) weak.push({ ...p, r }); }
  }
  strong.sort((a, b) => Math.min(a.r.q, a.r.q2) - Math.min(b.r.q, b.r.q2));
  const line = ({ r, label }) => `<b>${esc(r.kind)}</b> (${esc(label.replace(/^[^:]*: ?/, ''))}): ${r.ratio >= 1 ? `${times(r.ratio)} as common` : `only ${(1 / r.ratio).toFixed(1)}× … ${times(r.ratio)} of the usual`} (${pct(r.shareIn)} of the ${T.finds} here against ${pct(r.shareRef)} in the reference; found in ${r.unitsIn} of ${L.panels.find(p => p.label === label)?.res.nIn} ${T.units})${r.nGroups && r.groupsAbove != null && r.ratio >= 1 ? `; ${r.groupsAbove === 0 ? `higher than in any of the ${r.nGroups} other trenches` : `only ${r.groupsAbove} of ${r.nGroups} other trenches have as high a share`}` : ''}`;
  const more = strong.filter(x => x.r.ratio >= 1), less = strong.filter(x => x.r.ratio < 1);
  const look = [];
  for (const p of L.panels) if (p.res.nIn >= 5) for (const r of p.res.rows) if (worthALook(r)) look.push({ ...p, r });
  look.sort((a, b) => b.r.ratio - a.r.ratio);
  let words = sum.join(' ');
  const fewT = L.panels.filter(p => p.res.tooFew);
  if (fewT.length && fewT.length === L.panels.length) words += ` <b>Too few other trenches are big enough to give a typical trench to compare with.</b> Choose “the rest of the same area, all ${T.finds} pooled” above to compare with everything else together.`;
  else if (!L.panels.some(p => p.res.nIn >= 5)) words += ` <b>Too few ${T.units} with ${T.finds} inside to say whether this area is unusual.</b> The counts below are still correct.`;
  else if (more.length || less.length || look.length) words += `<br><b>Unusually high:</b><br>${more.slice(0, 6).map(line).join('<br>') || 'nothing'}${less.length ? `<br><b>Unusually low:</b><br>${less.slice(0, 4).map(line).join('<br>')}` : ''}${look.length ? `<br><b>Worth a look</b> (well above nearly every other trench, but not clear-cut with this few ${T.units}):<br>${look.slice(0, 5).map(line).join('<br>')}` : ''}`;
  else words += `<br><b>Nothing stands out.</b> The mix of ${T.finds} inside is within what a random outline of this many ${T.units} would give.`;
  if (L.combos.length) words += `<br><b>Found together unusually often:</b><br>${L.combos.slice(0, 4).map(c => `${esc(c.a)} <b>+</b> ${esc(c.b)}: together in ${c.bothIn} of ${c.nIn} ${T.units} here against ${c.bothRef} of ${c.nRef} in the reference`).join('<br>')}`;
  const warn = [];
  if (L.viaContext) warn.push(`${L.viaContext} ${T.units} have no drawn outline of their own: their ${T.context}'s outline was used.`);
  if (L.noPoly) warn.push(`${L.noPoly} ${T.units} have no drawn outline at all, so they can never be inside an outline (they are not counted).`);
  if (L.panels.some(p => p.note)) warn.push(L.panels.filter(p => p.note).map(p => `${p.label.replace(/^[^:]*: ?/, '')}: ${p.note}`).join('; '));
  if (weak.length) warn.push(`${weak.length} more kind${weak.length > 1 ? 's' : ''} differ under only one measure (shown as “one measure only”): a share can fall just because another kind rose.`);
  const bars = (p) => {
    const rows = [...p.res.rows].sort((a, b) => b.nIn - a.nIn).slice(0, 12), max = Math.max(1e-9, ...rows.map(r => Math.max(r.shareIn, r.shareRef)));
    if (!rows.length) return `<div class="muted">No ${T.finds} of this kind inside${p.res.nRef ? '' : ' (and none in the reference)'}.</div>`;
    return rows.map(r => {
      const chip = r.check === 'more' ? `<span class="lp-chip lp-up">${times(r.ratio)} ✓</span>` : r.check === 'less' ? `<span class="lp-chip lp-dn">${times(r.ratio)} ✓</span>` : r.check ? `<span class="lp-chip lp-one" title="shows under only one of the two measures">${times(r.ratio)} †</span>` : `<span class="lp-chip">${times(r.ratio)}</span>`;
      return `<div class="lp-row"><div class="lp-k" title="${esc(r.kind)}">${esc(r.kind)}</div><div class="lp-b"><div class="lp-bar lp-in" style="width:${100 * r.shareIn / max}%"></div><div class="lp-bar lp-ref" style="width:${100 * r.shareRef / max}%"></div></div><div class="lp-n">${num(r.nIn)} · ${pct(r.shareIn)}</div>${chip}</div>`;
    }).join('');
  };
  box.innerHTML = `<div class="ch-stat">${words}</div>
    ${warn.length ? `<div class="small muted" style="margin:6px 0">${warn.map(w => esc(w)).join('<br>')}</div>` : ''}
    <div class="small muted" style="margin-top:8px"><span class="lp-key lp-in"></span> inside the outline &nbsp; <span class="lp-key lp-ref"></span> the reference (${esc(L.refLabel)}) &nbsp; chip = how many times as common · ✓ holds as a share <i>and</i> as a count per ${T.unit} · † one measure only</div>
    ${L.panels.map(p => `<h4 class="lp-h">${esc(p.label)}</h4><div class="muted small">${p.res.nIn} ${p.res.nIn === 1 ? T.unit : T.units} with ${T.finds} inside · ${num(p.res.totIn)} ${esc(p.unit)} inside · ${num(p.res.totRef)} in the reference</div>${bars(p)}`).join('')}
    <div style="margin-top:10px"><button class="small-btn" id="lp-csv">Save numbers (CSV)</button> <button class="small-btn" id="lp-asus">Save the list of ${T.units} (CSV)</button> <button class="small-btn" id="lp-layer">Save the outline as a layer</button></div>
    <div class="small muted" style="margin-top:8px">“Unusual” means: ${st.ref === 'typical' ? `an outline of this many ${T.units} drawn at random inside a typical other trench (every trench counts equally, so a few rich trenches do not set what is normal) would rarely hold this much of it` : `out of the ${T.units} of the reference, a random draw of this many would rarely hold this much of it`} (permutation test on whole ${T.units}, since ${T.finds} in one ${T.unit} are not independent: Hurlbert 1984; adjusted for the number of kinds tested: Benjamini &amp; Hochberg 1995; pairs: Fisher's exact test). The typical-trench comparison and the “worth a look” list are this program's own and are not a published test. It describes this outline, not a cause. References: docs/SOURCES.md.</div>`;
  const csvOf = (rows) => rows.map(r => r.map(x => { const s = String(x ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n');
  document.getElementById('lp-csv').onclick = () => { L.exported = true; D.download('lasso_summary.csv', csvOf([['panel', 'kind', 'count_inside', 'share_inside', 'count_reference', 'share_reference', 'times_as_common', 'asus_inside_with_kind', 'asus_reference_with_kind', 'p_share', 'q_share', 'p_count_per_asu', 'q_count_per_asu', 'check'],
    ...L.panels.flatMap(p => p.res.rows.map(r => [p.label, r.kind, r.nIn, r.shareIn, r.nRef, r.shareRef, r.ratio, r.unitsIn, r.unitsRef, r.p, r.q, r.p2, r.q2, r.check]))])); };
  document.getElementById('lp-asus').onclick = () => { L.exported = true; D.download('lasso_asus.csv', csvOf([['asu', 'trench', 'part_inside'], ...[...L.inMap].map(([a, f]) => [a, D.trenchOfAsu(a), f.toFixed(2)])])); };
  document.getElementById('lp-layer').onclick = () => D.saveLayer();
}
