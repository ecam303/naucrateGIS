// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Lasso: what is inside an outline drawn on the scene, and is it unusual compared with the rest of its area?
// Plain functions (no browser), so they can be tested alone. The pane and the tool are in lassopane.js and main.js.
//
// Method notes
//   · Records (pottery by fabric, bags by material, special finds by category...) are linked to an ASU. An ASU is IN the lasso
//     when enough of its polygon lies inside the outline (default: at least half; sampled on a grid, so no polygon clipping).
//     Special finds that have their own position are counted by that position instead, so an outline that crosses an ASU takes
//     only the finds that are really inside it.
//   · "Unusual" is judged against a reference: the other ASUs of the same area (as set in the Areas box of the Charts tab), the
//     same trench(es), or the whole site. For every kind of find: its share of all finds in the lasso against its share in the
//     reference. The p-value is by PERMUTATION AT THE LEVEL OF ASUs: draw the same number of ASUs at random from lasso and
//     reference together, many times, and see how often chance gives a share as extreme. (A test that treats each sherd as
//     independent would be far too keen, because finds cluster in ASUs.)
//   · Shares add to 100 %: when one kind is hugely over-represented, every other kind's share falls by arithmetic alone. So each kind
//     is tested a second way that is immune to that: the average COUNT per ASU (the same permutation). A result is called clear only
//     when it holds as a share AND as a count per ASU. (Counts alone are confounded by how much was dug, hence both.)
//   · Many kinds are tested at once, so p-values are adjusted (Benjamini-Hochberg, "q").
//   · Combinations: for every pair of kinds, the share of ASUs that have both, in the lasso against the reference (Fisher exact test
//     at the level of ASUs), adjusted the same way.
import { rng, bh, stars } from './corr.js';
import { fisher } from './corr.js';

export function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function bbox(ring) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of ring) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  return [x0, y0, x1, y1];
}
const overlaps = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/** Share (0..1) of a polygon's area that lies inside the lasso. parts: [[outer, hole...], ...] (rings of [x, y, ...]).
 *  Sampled on a grid of at most ~`n` points per polygon: exact enough for "at least half", and needs no clipping library. */
export function insideFraction(parts, lasso, n = 400, lb = bbox(lasso)) {
  let total = 0, inn = 0;
  for (const rings of parts) {
    const outer = rings[0]; if (!outer || outer.length < 3) continue;
    const b = bbox(outer); if (!overlaps(b, lb)) { total += 1; continue; }
    const w = b[2] - b[0], h = b[3] - b[1];
    if (!(w > 0 && h > 0)) { const c = outer[0]; total++; if (pointInRing(c[0], c[1], lasso)) inn++; continue; }
    const step = Math.sqrt(w * h / n), nx = Math.max(1, Math.ceil(w / step)), ny = Math.max(1, Math.ceil(h / step));
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      const x = b[0] + (i + 0.5) * w / nx, y = b[1] + (j + 0.5) * h / ny;
      if (!pointInRing(x, y, outer) || rings.slice(1).some(hr => pointInRing(x, y, hr))) continue;
      total++; if (pointInRing(x, y, lasso)) inn++;
    }
  }
  return total ? inn / total : 0;
}
/** ASUs inside the lasso. polys: [{ id, parts }]. mode: 'half' (at least half of it inside), 'any' (any part), 'most' (at least 90 %). */
export function selectAsus(polys, lasso, mode = 'half') {
  const lb = bbox(lasso), need = mode === 'any' ? 1e-9 : mode === 'most' ? 0.9 : 0.5, out = new Map();
  for (const p of polys) {
    const pb = p.bbox || (p.bbox = bbox(p.parts.flatMap(r => r[0] || []))); if (!overlaps(pb, lb)) continue;
    const f = insideFraction(p.parts, lasso, 400, lb); if (f >= need) out.set(String(p.id), f);
  }
  return out;
}

/** rows [{ link, category, value }] -> Map(unit -> Map(kind -> value)). */
export function unitsFromRows(rows, linkOf = (r) => String(r.link)) {
  const m = new Map();
  for (const r of rows) {
    const u = linkOf(r); if (u == null) continue; const k = String(r.category ?? '(none)'), v = Number(r.value ?? 1) || 0; if (!(v > 0)) continue;
    const c = m.get(u) || m.set(u, new Map()).get(u); c.set(k, (c.get(k) || 0) + v);
  }
  return m;
}

/** Is the share of each kind in the lasso units unusual against the reference units?
 *  units: Map(unit -> Map(kind -> n)); inIds / refIds: arrays of unit ids. Returns { rows, nIn, nRef, totIn, totRef } with rows
 *  { kind, nIn, nRef, shareIn, shareRef, ratio, unitsIn, unitsRef, p, q } sorted by q then ratio.
 *
 *  Two ways to set the reference:
 *  · pooled (default): all reference units together; chance = draws of the same number of units from lasso + reference.
 *  · typical trench (`groupOf` given, unit -> trench): every trench counts equally. The reference share of a kind is the AVERAGE
 *    OF THE TRENCHES' SHARES, not its share in the pile of all finds, so a few very rich trenches cannot set what is "normal".
 *    Chance = an outline of the same number of units drawn at random inside ONE typical trench (a trench is picked at random
 *    among those that have at least that many units with finds, then the units are drawn from it). So a kind that makes up 22 % of
 *    the finds here, where outlines of this size in other trenches mostly give about 5 %, stands out, even when a few trenches are
 *    rich in it. (A random draw inside a trench is not one connected room, so it is a little looser than a real room would be.) */
export function enrich(units, inIds, refIds, { perms = 3999, seed = 17, groupOf = null, minGroupTotal = 20 } = {}) {
  const has = (u) => { const m = units.get(u); if (!m) return 0; let t = 0; for (const v of m.values()) t += v; return t; };
  const I = inIds.filter(u => has(u) > 0), R = refIds.filter(u => has(u) > 0), pool = I.concat(R), N = pool.length, nIn = I.length;
  const kindSet = new Map(); for (const u of pool) for (const [k, v] of units.get(u)) kindSet.set(k, (kindSet.get(k) || 0) + v);
  const kinds = [...kindSet.keys()].filter(k => k !== '(none)'), K = kinds.length, ki = new Map(kinds.map((k, i) => [k, i]));
  if (!nIn || !R.length || !K) return { rows: [], nIn, nRef: R.length, totIn: 0, totRef: 0, tooFew: !!groupOf && !R.length && !!nIn };
  const M = pool.map(u => { const a = new Float64Array(K); for (const [k, v] of units.get(u)) if (ki.has(k)) a[ki.get(k)] = v; return a; });
  const T = M.map(a => a.reduce((s, v) => s + v, 0));
  const sums = (idx, n) => { const s = new Float64Array(K); let t = 0; for (let i = 0; i < n; i++) { const a = M[idx[i]]; t += T[idx[i]]; for (let k = 0; k < K; k++) s[k] += a[k]; } return [s, t]; };
  const ident = pool.map((_, i) => i), [sIn, tIn] = sums(ident, nIn), refIdx = ident.slice(nIn);
  const shareIn = Array.from(sIn, v => v / tIn), meanIn = Array.from(sIn, v => v / nIn);
  let sRef, tRef, shareRef, meanRef, unitsRef, nRefUnits = R.length, groupsAbove = null, nGroups = 0, eligible = null;
  if (groupOf) {
    const grp = new Map();
    for (let i = nIn; i < N; i++) { const g = groupOf(pool[i]); if (g == null || g === '') continue; (grp.get(g) || grp.set(g, []).get(g)).push(i); }
    const groups = [...grp.values()], total = (a) => a.reduce((s, i) => s + T[i], 0);
    eligible = groups.filter(a => a.length >= nIn);
    if (eligible.length < 3) return { rows: [], nIn, nRef: R.length, totIn: tIn, totRef: 0, tooFew: true, nGroups: groups.length, eligible: eligible.length };
    let used = groups.filter(a => total(a) >= minGroupTotal); if (used.length < 3) used = groups;
    nGroups = used.length;
    shareRef = new Array(K).fill(0); meanRef = new Array(K).fill(0); unitsRef = new Array(K).fill(0); groupsAbove = new Array(K).fill(0); sRef = new Float64Array(K); tRef = 0; nRefUnits = 0;
    for (const a of used) {
      const [s, t] = sums(a, a.length); tRef += t; nRefUnits += a.length;
      for (let k = 0; k < K; k++) { const sh = t > 0 ? s[k] / t : 0; shareRef[k] += sh / nGroups; meanRef[k] += s[k] / a.length / nGroups; sRef[k] += s[k]; if (sh >= shareIn[k] - 1e-12 && shareIn[k] > 0) groupsAbove[k]++; }
      for (const i of a) for (let k = 0; k < K; k++) if (M[i][k] > 0) unitsRef[k]++;
    }
  } else {
    [sRef, tRef] = sums(refIdx, refIdx.length);
    shareRef = Array.from(sRef, v => v / tRef); meanRef = Array.from(sRef, v => v / R.length);
    unitsRef = Array.from({ length: K }, (_, k) => R.filter((u, i) => M[nIn + i][k] > 0).length);
  }
  const rand = rng(seed), idx = ident.slice(), ge = new Int32Array(K), le = new Int32Array(K), ge2 = new Int32Array(K), le2 = new Int32Array(K), B = N * K > 4e5 ? Math.min(perms, 1999) : perms;
  for (let b = 0; b < B; b++) {
    let draw = idx;
    if (eligible) draw = eligible[Math.floor(rand() * eligible.length)];
    const span = eligible ? draw.length : N;
    for (let i = 0; i < nIn; i++) { const j = i + Math.floor(rand() * (span - i)); const t = draw[i]; draw[i] = draw[j]; draw[j] = t; }
    const [s, t] = sums(draw, nIn); if (!(t > 0)) continue;
    for (let k = 0; k < K; k++) { const sh = s[k] / t; if (sh >= shareIn[k] - 1e-12) ge[k]++; if (sh <= shareIn[k] + 1e-12) le[k]++; const mc = s[k] / nIn; if (mc >= meanIn[k] - 1e-12) ge2[k]++; if (mc <= meanIn[k] + 1e-12) le2[k]++; }
  }
  const rows = kinds.map((kind, k) => {
    const p = Math.min(1, 2 * Math.min((ge[k] + 1) / (B + 1), (le[k] + 1) / (B + 1)));
    const p2 = Math.min(1, 2 * Math.min((ge2[k] + 1) / (B + 1), (le2[k] + 1) / (B + 1)));
    return { kind, nIn: sIn[k], nRef: sRef[k], shareIn: shareIn[k], shareRef: shareRef[k], ratio: shareRef[k] > 0 ? shareIn[k] / shareRef[k] : (shareIn[k] > 0 ? Infinity : 1),
      meanIn: meanIn[k], meanRef: meanRef[k], ratioCount: meanRef[k] > 0 ? meanIn[k] / meanRef[k] : (meanIn[k] > 0 ? Infinity : 1),
      unitsIn: I.filter((u, i) => M[i][k] > 0).length, unitsRef: unitsRef[k], p, p2, groupsAbove: groupsAbove ? groupsAbove[k] : null, nGroups };
  });
  const q = bh(rows.map(r => r.p)), q2 = bh(rows.map(r => r.p2));
  rows.forEach((r, i) => { r.q = q[i]; r.q2 = q2[i]; r.dir = r.ratio >= 1 ? 1 : -1; r.robust = r.q < 0.05 && r.q2 < 0.05 && (r.ratio >= 1) === (r.ratioCount >= 1); r.check = r.robust ? (r.ratio >= 1 ? 'more' : 'less') : (r.q < 0.05 || r.q2 < 0.05) ? 'one measure only' : ''; });
  rows.sort((a, b) => (b.robust - a.robust) || Math.min(a.q, a.q2) - Math.min(b.q, b.q2) || b.nIn - a.nIn);
  return { rows, nIn, nRef: nRefUnits, totIn: tIn, totRef: tRef, typical: !!groupOf, nGroups };
}

/** Against 'a typical trench': a kind that is at least twice the usual share and above nearly every other trench (at most 10 % of them as
 *  high) deserves a look even when a handful of rich trenches stop the permutation test from calling it clear. Not a test result. */
export const worthALook = (r) => !r.robust && r.nGroups >= 5 && r.groupsAbove != null && r.ratio >= 2 && r.nIn >= 3 && r.groupsAbove <= Math.floor(0.1 * r.nGroups);

/** Combinations: pairs of kinds (from any panels) that occur together in more of the lasso's ASUs than in the reference's.
 *  items: [{ id, label, asus: Set, universe: Set(units with data for that panel) }]. */
export function combos(items, inSet, refSet, { minIn = 3, top = 40 } = {}) {
  const cand = items.map(it => ({ ...it, nIn: [...it.asus].filter(a => inSet.has(a)).length })).filter(it => it.nIn >= minIn).sort((a, b) => b.nIn - a.nIn).slice(0, top);
  const out = [];
  for (let i = 0; i < cand.length; i++) for (let j = i + 1; j < cand.length; j++) {
    const a = cand[i], b = cand[j]; if (a.id === b.id) continue;
    const ok = (u) => a.universe.has(u) && b.universe.has(u);
    let nI = 0, bothI = 0, nR = 0, bothR = 0;
    for (const u of inSet) if (ok(u)) { nI++; if (a.asus.has(u) && b.asus.has(u)) bothI++; }
    for (const u of refSet) if (ok(u)) { nR++; if (a.asus.has(u) && b.asus.has(u)) bothR++; }
    if (bothI < minIn || nI < 5 || nR < 5) continue;
    const f = fisher(bothI, nI - bothI, bothR, nR - bothR);
    const pr = (x, n) => (x + 0.5) / (n + 1), cnt = (set, ids) => { let n = 0; for (const u of ids) if (ok(u) && set.has(u)) n++; return n; };
    const lift = pr(bothI, nI) / pr(bothR, nR), liftA = pr(cnt(a.asus, inSet), nI) / pr(cnt(a.asus, refSet), nR), liftB = pr(cnt(b.asus, inSet), nI) / pr(cnt(b.asus, refSet), nR);
    // synergy: how much more often the pair is found together than each kind's own enrichment explains (1 = nothing extra)
    const synergy = lift / (liftA * liftB);
    if (lift > 1) out.push({ a: a.label, b: b.label, bothIn: bothI, nIn: nI, bothRef: bothR, nRef: nR, lift, liftA, liftB, synergy, p: f.p });
  }
  const q = bh(out.map(r => r.p)); out.forEach((r, i) => { r.q = q[i]; });
  return out.sort((x, y) => x.q - y.q || y.lift - x.lift);
}
export { stars };
