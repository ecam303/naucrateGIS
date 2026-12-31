// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Colouring things by ANY column of their context record (type, phase, status, soil chemistry, a number ...).
//
// Used by the volume solids (saved layers and the Volume tool's result), which are one solid per context.
// A column of numbers is coloured graduated (a colour ramp, equal intervals); anything else is coloured by its
// distinct values, one colour each. "Numbers" means at least 80% of the filled-in values read as numbers, so a
// column of numbers with a few notes in it still grades, and a column of codes like 12, 13 stays graduated
// only when it really is numeric.
import { PALETTE, graduatedClasses } from './symbology.js';

export const NO_VALUE = '#9ca3af';
const HIDDEN = new Set(['uuid', 'geom', 'geometry', 'model_key']);

/** Columns worth offering: those with at least one value, without ids and geometry. */
export function fieldNames(records) {
  const seen = new Map();
  for (const r of records) for (const [k, v] of Object.entries(r || {})) {
    if (HIDDEN.has(k) || v == null || v === '' || typeof v === 'object') continue;
    seen.set(k, (seen.get(k) || 0) + 1);
  }
  return [...seen.keys()];
}
const asNumber = (v) => (v === '' || v == null || typeof v === 'boolean' ? NaN : Number(v));

/** Colours for items. `valueOf(item)` gives the column's value. Returns { colors: Map(item -> colour), legend, numeric }. */
export function colourBy(items, valueOf, { ramp = 'Yellow-red', nClasses = 5, field = '' } = {}) {
  const vals = items.map(valueOf);
  const filled = vals.filter(v => v != null && v !== '');
  const nums = filled.map(asNumber).filter(Number.isFinite);
  const numeric = filled.length > 0 && nums.length >= 0.8 * filled.length;
  const colors = new Map(), legend = [];
  if (numeric) {
    const sorted = nums.slice().sort((a, b) => a - b);
    const classes = graduatedClasses(sorted, Math.min(nClasses, Math.max(2, sorted.length)), 'equal', ramp);
    const pick = (v) => { const n = asNumber(v); if (!Number.isFinite(n)) return NO_VALUE;
      for (let k = 0; k < classes.length; k++) if (n >= classes[k].min && (n < classes[k].max || k === classes.length - 1)) return classes[k].color; return NO_VALUE; };
    items.forEach((it, i) => colors.set(it, pick(vals[i])));
    classes.forEach(c => legend.push({ color: c.color, label: c.label, count: c.count }));
  } else {
    const count = new Map();
    for (const v of filled) count.set(String(v), (count.get(String(v)) || 0) + 1);
    const order = [...count.keys()].sort((a, b) => count.get(b) - count.get(a) || a.localeCompare(b, undefined, { numeric: true }));
    const col = new Map(order.map((v, i) => [v, PALETTE[i % PALETTE.length]]));
    items.forEach((it, i) => colors.set(it, vals[i] == null || vals[i] === '' ? NO_VALUE : col.get(String(vals[i]))));
    order.slice(0, 40).forEach(v => legend.push({ color: col.get(v), label: v, count: count.get(v) }));
    if (order.length > 40) legend.push({ color: '#cbd5e1', label: `… ${order.length - 40} more values`, count: 0 });
  }
  if (vals.some(v => v == null || v === '')) legend.push({ color: NO_VALUE, label: `no ${field || 'value'}`, count: vals.filter(v => v == null || v === '').length });
  return { colors, legend, numeric };
}
