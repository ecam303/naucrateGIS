// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Queries on library tables: the same conditions as a database query (= != < <= > >= contains in "is null" "not null", joined by AND / OR,
// AND before OR as in SQL), worked out in the browser. A table query finds the models whose context key is in a matching row
// (Filter models / Highlight models); conditions on a joined table's columns also work for a database layer.
import { normKey } from './tablelib.js';

const num = (s) => { const t = String(s ?? '').trim().replace(',', '.'); return t !== '' && Number.isFinite(Number(t)) ? Number(t) : null; };
const empty = (v) => v === null || v === undefined || String(v).trim() === '';
/** One condition against one value. */
export function testCondition(c, raw) {
  const op = c.op || '=', v = raw, want = c.value;
  if (op === 'is null') return empty(v);
  if (op === 'not null') return !empty(v);
  if (empty(v)) return op === '!=' && !empty(want) ? true : false;
  const sv = String(v).trim(), sw = String(want ?? '').trim();
  if (op === '=') return sv.toLowerCase() === sw.toLowerCase() || normKey(sv) === normKey(sw);
  if (op === '!=') return !(sv.toLowerCase() === sw.toLowerCase() || normKey(sv) === normKey(sw));
  if (op === 'contains') return sv.toLowerCase().includes(sw.toLowerCase());
  if (op === 'in') return (Array.isArray(want) ? want : sw.split(',')).map(x => String(x).trim()).filter(Boolean).some(x => x.toLowerCase() === sv.toLowerCase() || normKey(x) === normKey(sv));
  const a = num(sv), b = num(sw);
  const cmp = a !== null && b !== null ? a - b : sv.localeCompare(sw, undefined, { numeric: true });
  return op === '<' ? cmp < 0 : op === '<=' ? cmp <= 0 : op === '>' ? cmp > 0 : op === '>=' ? cmp >= 0 : true;
}
/** All conditions (each after the first has join: 'and' | 'or') for one record; get(field) gives its value. No conditions = true. */
export function testConditions(conds, get) {
  if (!conds?.length) return true;
  const groups = [[]];
  conds.forEach((c, i) => { if (i > 0 && String(c.join || 'and').toLowerCase() === 'or') groups.push([]); groups.at(-1).push(c); });
  return groups.some(g => g.every(c => testCondition(c, get(c.field))));
}
/** Row numbers of a library table that match the conditions. */
export function tableRowsMatching(table, conds) {
  const idx = new Map(table.columns.map((c, i) => [c.name, i]));
  for (const c of conds || []) if (!idx.has(c.field)) throw new Error(`The table has no column "${c.field}".`);
  const out = []; table.rows.forEach((r, n) => { if (testConditions(conds, f => r[idx.get(f)])) out.push(n); });
  return out;
}
/** Keys ("A/12") of the models whose context key belongs to a matching row of a table keyed by trench + context (or by one column). */
export function modelKeysFor(table, rows, modelKeys) {
  const ki = (table.key || []).map(k => table.columns.findIndex(c => c.name === k));
  if (!ki.length || ki.some(i => i < 0)) throw new Error('Tick this table\'s key column(s) first (Data → Tables…): they say which model each row belongs to.');
  const want = new Set(rows.map(n => ki.map(i => normKey(table.rows[n][i])).join('\u0001')));
  return new Set([...modelKeys].filter(k => { const parts = String(k ?? '').split('/').map(s => s.trim()).filter(Boolean); return parts.length === ki.length && want.has(parts.map(normKey).join('\u0001')); }));
}
