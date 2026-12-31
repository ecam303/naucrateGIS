// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Joins a library table to a shapes layer by key: the layer supplies the geometry, the table the attributes.
// Nothing is dropped: a shape with no matching row stays (its new fields empty), a table row with no shape stays in the table
// (and is listed), and if several rows share a key the first is used and the repeats are counted.
import { normKey } from './tablelib.js';

/** Plan a join without changing anything. layerKey / tableKey are equal-length lists of column names. */
export function planJoin(features, layerKey, table, tableKey, prefix = '') {
  const ti = tableKey.map(k => table.columns.findIndex(c => c.name === k));
  if (ti.some(i => i < 0) || !tableKey.length || tableKey.length !== layerKey.length) throw new Error('choose the same number of key columns on both sides');
  const keyOf = (vals) => vals.map(normKey).join('\u0001');
  const blank = (vals) => vals.every(v => normKey(v) === '');
  const index = new Map(), dupRows = []; let blankRows = 0;
  table.rows.forEach((r, n) => {
    const vals = ti.map(i => r[i]); if (blank(vals)) { blankRows++; return; }
    const k = keyOf(vals); if (index.has(k)) dupRows.push(n); else index.set(k, n);
  });
  const used = new Set(), match = new Array(features.length).fill(-1), noKey = [];
  features.forEach((f, i) => {
    const vals = layerKey.map(k => f.properties?.[k]); if (blank(vals)) { noKey.push(i); return; }
    const n = index.get(keyOf(vals)); if (n !== undefined) { match[i] = n; used.add(n); }
  });
  const newCols = table.columns.filter(c => !tableKey.includes(c.name)).map(c => c.name);
  const unmatchedRows = table.rows.map((_, n) => n).filter(n => !used.has(n) && !dupRows.includes(n) && !ti.every(i => normKey(table.rows[n][i]) === ''));
  return { match, newCols, matched: match.filter(n => n >= 0).length, unmatchedFeatures: match.map((n, i) => n < 0 ? i : -1).filter(i => i >= 0), noKey, unmatchedRows, dupRows, blankRows, prefix };
}
/** Apply a plan: new fields get the table's values (numbers as numbers where the column is numeric); returns the field names added. */
export function applyJoin(features, table, plan, existingFields = []) {
  const taken = new Set(existingFields.map(c => c.toLowerCase())), added = [], map = {};
  for (const name of plan.newCols) {
    let n = plan.prefix + name; if (taken.has(n.toLowerCase())) n = `${plan.prefix}${name}_${table.name}`.replace(/\s+/g, '_');
    let m = n, k = 2; while (taken.has(m.toLowerCase())) m = `${n}_${k++}`;
    taken.add(m.toLowerCase()); map[name] = m; added.push(m);
  }
  const col = new Map(table.columns.map((c, i) => [c.name, [i, c.type]]));
  features.forEach((f, i) => {
    const row = plan.match[i] >= 0 ? table.rows[plan.match[i]] : null; f.properties ||= {};
    for (const name of plan.newCols) {
      const [ci, type] = col.get(name); let v = row ? row[ci] : null;
      if (v === '') v = null;
      else if (v !== null && (type === 'integer' || type === 'number')) { const x = Number(String(v).replace(',', '.')); v = Number.isFinite(x) ? x : v; }
      f.properties[map[name]] = v;
    }
  });
  return { added, types: Object.fromEntries(plan.newCols.map(n => [map[n], ({ integer: 'integer', number: 'number', date: 'text', text: 'text' })[col.get(n)[1]]])) };
}
export const describePlan = (p, nShapes, tableName, nRows) =>
  `${p.matched} of ${nShapes} shapes matched a row of ${tableName}; all ${nShapes} shapes are kept` +
  (p.unmatchedFeatures.length ? ` (${p.unmatchedFeatures.length} without a match${p.noKey.length ? `, ${p.noKey.length} of them with an empty key` : ''}: their new fields stay empty)` : '') + '.\n' +
  `${p.unmatchedRows.length} of ${nRows} table rows matched no shape; they stay in the table.` +
  (p.dupRows.length ? `\n${p.dupRows.length} table rows repeat a key: the first row was used.` : '');
