// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Calls to the local server (server.py), which talks to PostgreSQL/PostGIS.
// Relative URLs (`api/…`, no leading /): the hosted copy is served under a prefix
// (/naucrate/ on the IKAROS domain), where a root-absolute /api/ is not Naucrate's.
// The browser never sends SQL: only a layer name and structured conditions.
// The hosted copy answers the same calls from the IKAROS API instead (js/backend.js, js/ikaros/).

import { backend } from './backend.js';
import { sayWordsText } from './profile.js';

// Requests in flight, for the progress bar (main.js listens to 'web3dgis-busy').
export const busy = { db: 0 };
const busyChanged = () => window.dispatchEvent(new Event('web3dgis-busy'));

async function call(path, opts) {
  busy.db++; busyChanged();
  try {
    const r = await fetch(`api/${path}`, opts);
    // "{word:Units}" in a label or a title of config.toml is said in the project's words (profile.js) before the answer is read
    let body; try { body = JSON.parse(sayWordsText(await r.text())); } catch { body = { error: `HTTP ${r.status}` }; }
    if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
    return body;
  } finally { busy.db--; busyChanged(); }
}

/** This page's id: the server only accepts a disconnect from the page that connected last. */
const PAGE_ID = (crypto.randomUUID?.() || String(Math.random()).slice(2));

const localApi = {
  health: () => call('health'),
  loginInfo: () => call('login'),
  login: (body) => call('login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  /** Close project: drop the login of this run; the server refuses database requests until connect. */
  disconnect: () => call('login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ disconnect: true, hard: true, page: PAGE_ID }) }),
  connect: () => call('login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ connect: true, page: PAGE_ID }) }),
  pageId: () => PAGE_ID,
  snapshot: () => call('snapshot'),
  snapshotDo: (body) => call('snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  layers: () => call('layers'),
  // The tables of the connected database (Project → Tables → In the database): names only, never SQL
  dbTables: () => call('dbtables'),
  dbTableRows: (schema, table, o = {}) => call('dbtables/rows?' + new URLSearchParams({ schema, table, ...Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== false).map(([k, v]) => [k, String(v === true ? 1 : v)])) })),
  dbTableLayer: (body) => call('dbtables/layer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  defaults: () => call('defaults'),
  record: (layer, key, field) => call(`record/${encodeURIComponent(layer)}/${encodeURIComponent(key)}` +
    (field ? `?field=${encodeURIComponent(field)}` : '')),
  related: (layer, name, value, extra = {}) => {
    const qs = new URLSearchParams(Object.entries(extra).filter(([, v]) => v !== '' && v != null)).toString();
    return call(`related/${encodeURIComponent(layer)}/${encodeURIComponent(name)}/${encodeURIComponent(value)}` +
                (qs ? `?${qs}` : ''));
  },
  values: (layer, field) => call(`values/${encodeURIComponent(layer)}/${encodeURIComponent(field)}`),
  features: (layer, conditions, srid) => call(`features/${encodeURIComponent(layer)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ conditions, srid }),
  }),
  // Bulk finds: sources, and totals per ASU/context link (+ category)
  bulkSources: () => call('bulk'),
  bulkDiag: (source) => call(`bulk/${encodeURIComponent(source)}/diag`),
  asuLinks: () => call('asu_links'),
  bulkValues: (source, field) => call(`bulk/${encodeURIComponent(source)}/values/${encodeURIComponent(field)}`),
  objects: () => call('objects'),
  micromorph: (srid) => call(`micromorph?srid=${srid || 32635}`),
  objectNotes: () => call('objects/notes'),
  saveObjectNotes: (path, notes) => call('objects/notes', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, notes }) }),
  linkObject: (path, identifier) => call('objects/link', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, identifier }) }),
  search: (layer, field, q) => call(`search/${encodeURIComponent(layer)}?field=${encodeURIComponent(field)}&q=${encodeURIComponent(q)}`),
  trenches: () => call('trenches'),
  matrix: (trench) => call(`matrix/${encodeURIComponent(trench)}`),
  bulk: (source, measure, category, conditions = []) => call(`bulk/${encodeURIComponent(source)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ measure, category, conditions }),
  }),
};

/** The calls the app makes: to server.py, or, in the hosted copy, to IKAROS (same calls, same answers). */
export const api = backend.backend === 'ikaros'
  ? await (await import('./ikaros/connect.js')).connectIkaros(backend, {
    onStart: () => { busy.db++; busyChanged(); }, onEnd: () => { busy.db--; busyChanged(); } })
  : localApi;
