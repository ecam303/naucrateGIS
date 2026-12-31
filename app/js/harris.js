// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Harris matrix (Contents → a trench's "Matrix" view).
//
// Input: the contexts of one trench and the relationships between them (server.py
// /api/matrix/<trench>, from the database's stratigraphic relations), plus the models' names.
//
// Method
//  1. Each relationship becomes an edge upper → lower (upper = later, drawn higher), or a
//     "same level" link. A relation whose label says below / under / earlier / cut by /
//     filled by / covered by reverses it; same / equal / contemporary = same level.
//  2. Direction check: a model named "43B_61A" records the closing surface of 43 and the
//     opening of 61, so 43 is above 61. Those pairs are compared with the database edges
//     (also through intermediate contexts); if most disagree, every edge is flipped.
//     The user can also flip by hand.
//  3. Levels = longest path from the top (a context sits one level below the lowest of
//     the contexts above it); same-level links pull both ends to the same level. Loops
//     (contradictory records) are broken and counted, not drawn.
//  4. Order within a level: by the mean position of the contexts above (barycentre),
//     which keeps lines short and uncrossed in simple sequences.
//  5. Spaces (user groups: "Room C02", "Topsoil and subsoil"): each is drawn as its own
//     small matrix; a line joins two contexts of a space when one is above the other,
//     directly or through contexts in other spaces.
//  6. Structures (context_type "Structure", walls): a wall is related to most of the
//     deposits that abut it, from its foundation up to the topsoil, so in the matrix it
//     stretches the levels and pulls unrelated deposits into one long chain. By default
//     structures are left out of the deposits' matrix and drawn in their own group
//     (ordered against each other through the deposits); they can also be drawn in the
//     matrix in their own colour, or hidden.

const BELOW = /below|under|earlier|before|cut by|filled by|covered by|abutted by|overlain by|sealed by/i;
const STRUCTURE = /structure|wall|architect|masonry/i;
/** Is this context a built structure (wall etc.), from its context type? */
export const isStructure = (c) => STRUCTURE.test(c?.context_type || '');

const SAME = /same|equal|contemporar|bonded|=/i;

/** Edges from the relationship rows. flip = reverse every above/below edge. */
export function edgesFrom(relations, flip = false) {
  const order = [], same = [];
  for (const r of relations) {
    if (!r.parent || !r.child || r.parent === r.child) continue;
    const label = r.relation || '';
    if (SAME.test(label)) { same.push([r.parent, r.child]); continue; }
    let up = r.parent, low = r.child;
    if (BELOW.test(label)) [up, low] = [low, up];
    if (flip) [up, low] = [low, up];
    order.push([up, low]);
  }
  return { order, same };
}

function reach(order) {
  const down = new Map();
  for (const [u, l] of order) { if (!down.has(u)) down.set(u, []); down.get(u).push(l); }
  return (a, b) => {                       // is b below a (path a → b)?
    const seen = new Set([a]); const stack = [a];
    while (stack.length) {
      const x = stack.pop();
      for (const y of down.get(x) || []) {
        if (y === b) return true;
        if (!seen.has(y)) { seen.add(y); stack.push(y); }
      }
    }
    return false;
  };
}

/** Compare the database edges with model-name pairs [[upperUuid, lowerUuid], ...]. */
export function checkDirection(relations, pairs) {
  const { order } = edgesFrom(relations, false);
  const below = reach(order);
  let agree = 0, disagree = 0;
  for (const [u, l] of pairs) {
    if (below(u, l)) agree++;
    else if (below(l, u)) disagree++;
  }
  return { agree, disagree, flip: disagree > agree };
}

/** Levels and order for a set of node ids and edges. Returns
 *  { level: Map(id → row), rows: [[id, ...], ...], cycles } */
export function layout(ids, order, same = [], sortKey = (id) => id) {
  const set = new Set(ids);
  const up = new Map(ids.map(i => [i, []])), down = new Map(ids.map(i => [i, []]));
  // drop edges that would close a loop (depth-first search, back edges ignored)
  const edges = order.filter(([a, b]) => set.has(a) && set.has(b) && a !== b);
  for (const [a, b] of edges) down.get(a).push(b);
  const state = new Map(); let cycles = 0;
  const keep = [];
  const visit = (n) => {
    state.set(n, 1);
    for (const m of down.get(n)) {
      if (state.get(m) === 1) { cycles++; continue; }
      keep.push([n, m]);
      if (!state.has(m)) visit(m);
    }
    state.set(n, 2);
  };
  for (const n of [...ids].sort((a, b) => cmp(sortKey(a), sortKey(b)))) if (!state.has(n)) visit(n);
  for (const i of ids) down.set(i, []);
  for (const [a, b] of keep) { down.get(a).push(b); up.get(b).push(a); }
  // longest path from the top
  const level = new Map();
  const lv = (n, guard = 0) => {
    if (level.has(n)) return level.get(n);
    const ps = up.get(n);
    const v = ps.length && guard < 5000 ? Math.max(...ps.map(p => lv(p, guard + 1))) + 1 : 0;
    level.set(n, v); return v;
  };
  ids.forEach(i => lv(i));
  // same-level links: both ends to the lower of the two levels, then push children down
  const sameIn = same.filter(([a, b]) => set.has(a) && set.has(b));
  for (let it = 0; it < 6 && sameIn.length; it++) {
    let changed = false;
    for (const [a, b] of sameIn) {
      const m = Math.max(level.get(a), level.get(b));
      if (level.get(a) !== m) { level.set(a, m); changed = true; }
      if (level.get(b) !== m) { level.set(b, m); changed = true; }
    }
    for (const [a, b] of keep) if (level.get(b) <= level.get(a)) { level.set(b, level.get(a) + 1); changed = true; }
    if (!changed) break;
  }
  // rows, ordered by barycentre of the contexts above
  const nRows = Math.max(0, ...level.values()) + 1;
  const rows = Array.from({ length: ids.length ? nRows : 0 }, () => []);
  for (const i of ids) rows[level.get(i)].push(i);
  rows[0]?.sort((a, b) => cmp(sortKey(a), sortKey(b)));
  const pos = new Map();
  rows.forEach((row, r) => {
    if (r > 0) {
      const bc = (n) => { const ps = up.get(n).filter(p => pos.has(p)); return ps.length ? ps.reduce((s, p) => s + pos.get(p), 0) / ps.length : Infinity; };
      row.sort((a, b) => (bc(a) - bc(b)) || cmp(sortKey(a), sortKey(b)));
    }
    row.forEach((n, i) => pos.set(n, i));
  });
  return { level, rows, cycles, edges: keep };
}
const cmp = (a, b) => (typeof a === 'number' && typeof b === 'number') ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true });

/** Edges between the contexts of one space: a → b when b is below a, directly or only
 *  through contexts outside the space (the first ones reached in the space). */
export function spaceEdges(members, order) {
  const inS = new Set(members);
  const down = new Map();
  for (const [u, l] of order) { if (!down.has(u)) down.set(u, []); down.get(u).push(l); }
  const out = [];
  for (const a of members) {
    const seen = new Set([a]); const stack = [...(down.get(a) || [])];
    while (stack.length) {
      const x = stack.pop();
      if (seen.has(x)) continue;
      seen.add(x);
      if (inS.has(x)) { out.push([a, x]); continue; }      // stop at the first context of the space
      stack.push(...(down.get(x) || []));
    }
  }
  return out;
}

/** Remove edges implied by others (a → c when a → b → c), so the drawing stays readable. */
export function reduce(edges) {
  const down = new Map();
  for (const [a, b] of edges) { if (!down.has(a)) down.set(a, new Set()); down.get(a).add(b); }
  const viaOther = (a, b) => {
    const stack = [...(down.get(a) || [])].filter(x => x !== b); const seen = new Set();
    while (stack.length) {
      const x = stack.pop();
      if (x === b) return true;
      if (seen.has(x)) continue;
      seen.add(x);
      stack.push(...(down.get(x) || []));
    }
    return false;
  };
  return edges.filter(([a, b]) => !viaOther(a, b));
}

/** Suggested spaces from context titles and descriptions:
 *  "room C02", "Room 3", "space B", "courtyard 1", "corridor"... and topsoil / subsoil.
 *  Returns Map(name → [uuid, ...]). */
export function suggestSpaces(contexts) {
  const out = new Map();
  const add = (name, uuid) => { if (!out.has(name)) out.set(name, []); out.get(name).push(uuid); };
  const PLACE = /\b(room|space|area|corridor|courtyard|building|terrace|unit)\s+([A-Z]{0,2}\s?\d+[A-Z]?|[A-Z]{1,2})\b/i;
  const SURFACE = /\b(topsoil|subsoil|top\s*soil|sub\s*soil|backfill|humus|surface clean(?:ing|ed)?|cleaning)\b/i;
  for (const c of contexts) {
    const texts = [c.title || '', c.description || ''];
    let done = false;
    for (const t of texts) {
      const m = PLACE.exec(t);
      if (m) {
        add(`${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2].replace(/\s+/g, '').toUpperCase()}`, c.uuid);
        done = true; break;
      }
    }
    if (!done && SURFACE.test(texts[0] || texts[1])) add('Topsoil and subsoil', c.uuid);
  }
  return out;
}
