// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Library tables in pop-ups: the row of a table that belongs to a clicked model (by its context key, e.g. "A/12") or to a clicked shape
// (by its attributes), and the rows of linked child tables (finds of a context). Pure functions; main.js draws the result.
import { normKey } from './tablelib.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const keyIdx = (t) => (t.key || []).map(k => t.columns.findIndex(c => c.name === k));
const tuple = (vals) => vals.map(normKey).join('\u0001');
const indexOf = new WeakMap();
/** key tuple -> row numbers of the table (cached per table object, per row count). */
function index(t) {
  const hit = indexOf.get(t); if (hit && hit.n === t.rows.length && hit.k === (t.key || []).join('|')) return hit.map;
  const ki = keyIdx(t), map = new Map();
  if (ki.length && ki.every(i => i >= 0)) t.rows.forEach((r, n) => { const k = tuple(ki.map(i => r[i])); if (k.split('\u0001').every(x => x === '')) return; (map.get(k) || map.set(k, []).get(k)).push(n); });
  indexOf.set(t, { n: t.rows.length, k: (t.key || []).join('|'), map }); return map;
}
/** Rows of `t` for a model's database key ("A/12", or just "12" for a one-column key). */
export function rowsForModelKey(t, modelKey) {
  const parts = String(modelKey ?? '').split('/').map(s => s.trim()).filter(s => s !== '');
  if (!parts.length || !t.key?.length) return [];
  if (parts.length === t.key.length) return index(t).get(tuple(parts)) || [];
  return [];
}
/** Rows of `t` whose key columns equal the same-named properties of a shape (case-insensitive names). */
export function rowsForProps(t, props) {
  if (!t.key?.length || !props) return [];
  const lower = new Map(Object.keys(props).map(k => [k.toLowerCase(), k]));
  const vals = t.key.map(k => props[lower.get(k.toLowerCase())]);
  if (vals.some(v => v === undefined || v === null || normKey(v) === '')) return [];
  return index(t).get(tuple(vals)) || [];
}
/** Child tables linked to `parent` and their rows for the key of `row`. links: [{ child, parent, cols }] (table ids). */
export function childRows(tables, links, parent, row) {
  const ki = keyIdx(parent); if (!ki.length || ki.some(i => i < 0)) return [];
  const want = tuple(ki.map(i => parent.rows[row][i])), out = [];
  for (const l of links) {
    if (l.parent !== parent.id) continue;
    const c = tables.find(t => t.id === l.child); if (!c) continue;
    const ci = l.cols.map(n => c.columns.findIndex(x => x.name === n)); if (ci.some(i => i < 0)) continue;
    const rows = []; c.rows.forEach((r, n) => { if (tuple(ci.map(i => r[i])) === want) rows.push(n); });
    if (rows.length) out.push({ table: c, rows });
  }
  return out;
}
const cellHTML = (v) => v === '' || v == null ? '<span class="muted">—</span>' : esc(String(v).length > 300 ? String(v).slice(0, 300) + '…' : v);
/** HTML block for one table row and its children. */
export function tableRecordHTML(t, row, children = []) {
  const r = t.rows[row];
  const body = t.columns.map((c, i) => r[i] === '' || r[i] == null ? '' : `<tr><th>${esc(c.name)}</th><td>${cellHTML(r[i])}</td></tr>`).join('');
  const kids = children.map(ch => {
    const cols = ch.table.columns.slice(0, 6);
    return `<details class="pp-tbl-kids"><summary>${esc(ch.table.name)} <span class="muted">(${ch.rows.length})</span></summary><div style="overflow:auto;max-height:180px"><table class="small"><thead><tr>${cols.map(c => `<th>${esc(c.name)}</th>`).join('')}</tr></thead><tbody>${ch.rows.slice(0, 40).map(n => `<tr>${cols.map((c, i) => `<td>${cellHTML(ch.table.rows[n][i])}</td>`).join('')}</tr>`).join('')}</tbody></table>${ch.rows.length > 40 ? `<div class="muted small">… and ${ch.rows.length - 40} more</div>` : ''}</div></details>`;
  }).join('');
  return `<div class="pp-tbl"><div class="pp-kind">${esc(t.name)} <span class="muted">· table</span></div><table class="kv small">${body || '<tr><td class="muted">The row is empty.</td></tr>'}</table>${kids}</div>`;
}
/** All table blocks for a model key and/or properties. */
export function tableBlocksHTML(tables, links, { modelKey = null, props = null } = {}) {
  let html = '';
  for (const t of tables || []) {
    const hit = new Set([...(modelKey != null ? rowsForModelKey(t, modelKey) : []), ...(props ? rowsForProps(t, props) : [])]);
    for (const n of [...hit].slice(0, 3)) html += tableRecordHTML(t, n, childRows(tables, links, t, n));
    if (hit.size > 3) html += `<div class="muted small">${esc(t.name)}: ${hit.size - 3} more rows share this key.</div>`;
  }
  return html;
}
