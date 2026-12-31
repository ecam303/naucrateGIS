// SPDX-License-Identifier: GPL-3.0-or-later
// Archive package: everything a project holds besides the 3D model files, written as ONE zip of open formats that can be read
// without this program in twenty years: the project file (JSON), every layer (GeoPackage and CSV with WKT), every table (CSV),
// the list of 3D models with their context links and alignments (CSV), the change log (CSV), a data dictionary (every column of
// every file, with how many values it holds and an example), a README that says what the coordinates and heights are, and
// SHA-256 checksums of every file in the package.
//
// What an archive wants (and why each file is here): the Archaeology Data Service / Digital Antiquity "Guides to Good Practice"
// and the DANS and Zenodo deposit guidance ask for (1) open, documented formats (CSV as RFC 4180 in UTF-8, GeoPackage is an OGC
// standard, JSON), (2) a file-level description and a data dictionary, (3) the coordinate reference system written down, and
// (4) fixity information (checksums) so that a copy can be verified. See docs/SOURCES.md.
//
// This file is pure: it gets plain data and returns the files (no DOM, no network), so it is tested in Node (tests/archivepack.mjs).
// The 3D model files themselves are NOT copied in (an excavation's models are tens or hundreds of gigabytes); they are listed,
// so the package says exactly which files belong to it. The binary files that need a browser library (the GeoPackage, the local
// database) are made by the caller and passed in as `extraFiles`.
import { T } from './profile.js';                       // the words of this project (context, find, sub-unit)


const enc = new TextEncoder();
const utf8 = (s) => enc.encode(String(s));
/** One CSV cell as RFC 4180 wants it: quoted when it holds a comma, a quote or a line break; quotes doubled. */
export const csvCell = (v) => { const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** Rows (arrays) to CSV text: CRLF line ends, UTF-8 byte-order mark first so spreadsheet programs read Greek and accents. */
export const toCsv = (rows) => '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
export const safeFile = (s) => String(s || 'unnamed').normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'unnamed';

/** Geometry as WKT (with Z when the coordinates have one): the one text form every GIS reads. */
export function wkt(g) {
  if (!g) return '';
  const z = (c) => c.length > 2 && Number.isFinite(c[2]);
  const hasZ = (function any(c) { return typeof c[0] === 'number' ? z(c) : c.some(any); })(g.coordinates || []);
  const pt = (c) => (hasZ ? `${c[0]} ${c[1]} ${Number.isFinite(c[2]) ? c[2] : 0}` : `${c[0]} ${c[1]}`);
  const ring = (r) => `(${r.map(pt).join(', ')})`, Z = hasZ ? ' Z' : '';
  switch (g.type) {
    case 'Point': return `POINT${Z} (${pt(g.coordinates)})`;
    case 'MultiPoint': return `MULTIPOINT${Z} (${g.coordinates.map(c => `(${pt(c)})`).join(', ')})`;
    case 'LineString': return `LINESTRING${Z} ${ring(g.coordinates)}`;
    case 'MultiLineString': return `MULTILINESTRING${Z} (${g.coordinates.map(ring).join(', ')})`;
    case 'Polygon': return `POLYGON${Z} (${g.coordinates.map(ring).join(', ')})`;
    case 'MultiPolygon': return `MULTIPOLYGON${Z} (${g.coordinates.map(p => `(${p.map(ring).join(', ')})`).join(', ')})`;
    default: return '';
  }
}

/** A column described for the data dictionary: its kind (number / date / text), how many cells are filled, how many different
 *  values, and one example. Decided from the values themselves, because spreadsheets rarely say. */
export function describeColumn(values) {
  const filled = values.filter(v => v !== null && v !== undefined && String(v).trim() !== '').map(v => (typeof v === 'object' ? JSON.stringify(v) : String(v).trim()));
  const isNum = (s) => /^-?\d+([.,]\d+)?([eE][-+]?\d+)?$/.test(s), isDate = (s) => /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?/.test(s);
  const kind = !filled.length ? 'empty' : filled.every(isNum) ? (filled.every(s => /^-?\d+$/.test(s)) ? 'whole number' : 'number') : filled.every(isDate) ? 'date' : 'text';
  return { kind, filled: filled.length, of: values.length, distinct: new Set(filled).size, example: (filled[0] || '').slice(0, 60) };
}

async function sha256(bytes) {
  const d = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Build the files of an archive package.
 * o: { name, version, date (ISO), author, licence, description, crs: { epsg, name }, heights (text), naming (text),
 *      projectJson (object), layers: [{ name, source, features: [GeoJSON feature] }], tables: [{ name, columns: [{name}], rows: [[...]] }],
 *      models: [{ path, name, trench, context, linked, triangles, bytes, aligned, cuts, offset, shown }], changelog: [{ at, by, action, detail }],
 *      links: [{ table, kind, roles: {role: column} }], extraFiles: [{ name, data: Uint8Array, about }], notes: [text] }
 * Returns { files: [{ name, data: Uint8Array }], readme, dictionary: rows, summary }.
 */
export async function buildArchive(o) {
  const files = [], about = [], dict = [['file', 'column', 'kind', 'filled', 'of', 'different values', 'example', 'role', 'meaning (fill in)']];
  const add = (name, data, what) => { files.push({ name, data: typeof data === 'string' ? utf8(data) : data }); about.push([name, what]); };
  const stamp = (o.date || new Date().toISOString()).slice(0, 10);

  // the project file, as the program saves it
  if (o.projectJson) add('project/project.3dgis.json', JSON.stringify(o.projectJson, null, 1), 'The project as Naucrate GIS saves it (JSON): layers, symbology, alignments, cuts, notes, links. Opens the project again together with the model folders.');

  // layers: one CSV each (attributes + WKT); the GeoPackage with all of them comes from the caller
  const used = new Set(), uniq = (n) => { let k = safeFile(n), i = 2; while (used.has(k.toLowerCase())) k = `${safeFile(n)}_${i++}`; used.add(k.toLowerCase()); return k; };
  for (const L of o.layers || []) {
    const feats = (L.features || []).filter(f => f && f.geometry); if (!feats.length) continue;
    const cols = []; for (const f of feats) for (const k of Object.keys(f.properties || {})) if (!k.startsWith('_') && !cols.includes(k)) cols.push(k);
    const fn = `layers/${uniq(L.name)}.csv`;
    add(fn, toCsv([['id', ...cols, 'geometry_wkt'], ...feats.map(f => [f.id ?? '', ...cols.map(c => f.properties?.[c] ?? ''), wkt(f.geometry)])]),
        `Layer "${L.name}" (${feats.length} shapes${L.source ? `; ${L.source}` : ''}): attributes and the geometry as WKT.`);
    for (const c of cols) { const d = describeColumn(feats.map(f => f.properties?.[c])); dict.push([fn, c, d.kind, d.filled, d.of, d.distinct, d.example, '', '']); }
    dict.push([fn, 'geometry_wkt', 'geometry (WKT)', feats.length, feats.length, '', wkt(feats[0].geometry).slice(0, 60), 'geometry', `coordinates in EPSG:${o.crs?.epsg ?? '?'}`]);
  }
  // tables
  for (const T of o.tables || []) {
    const names = (T.columns || []).map(c => c.name), fn = `tables/${uniq(T.name)}.csv`;
    add(fn, toCsv([names, ...(T.rows || [])]), `Table "${T.name}" (${(T.rows || []).length} rows), as it is kept in the project.`);
    const roles = {}; for (const l of o.links || []) if (l.table === T.name) for (const [r, c] of Object.entries(l.roles || {})) if (c) roles[c] = `${l.kind}: ${r}`;
    names.forEach((c, i) => { const d = describeColumn((T.rows || []).map(r => r[i])); dict.push([fn, c, d.kind, d.filled, d.of, d.distinct, d.example, roles[c] || '', '']); });
  }
  // the 3D models: listed, not copied
  if ((o.models || []).length) {
    const head = ['path', 'name', 'trench', 'context', 'how it is linked', 'triangles', 'file size (bytes)', 'aligned in the program', 'cuts', 'shift E N Z (m)', 'shown'];
    add('models.csv', toCsv([head, ...o.models.map(m => [m.path, m.name, m.trench ?? '', m.context ?? '', m.linked ?? '', m.triangles ?? '', m.bytes ?? '', m.aligned ? 'yes' : 'no', m.cuts ?? 0, (m.offset || []).join(' '), m.shown ? 'yes' : 'no'])]),
        `The ${o.models.length} 3D models of the project: where each file is (relative to the project's model folders), the trench and ${T.context} it records, and whether it was aligned or cut in the program. The model files are not in this package.`);
    for (const h of head) dict.push(['models.csv', h, '', o.models.length, o.models.length, '', '', '', '']);
  }
  if ((o.changelog || []).length) add('changelog.csv', toCsv([['when (UTC)', 'who', 'what', 'details'], ...o.changelog.map(e => [e.at, e.by || '', e.action, e.detail])]), `The change log of the project (${o.changelog.length} entries): every alignment, cut, link and fix, with date and name.`);
  if ((o.links || []).length) add('linked_data.csv', toCsv([['table', 'linked as', 'role', 'column'], ...o.links.flatMap(l => Object.entries(l.roles || {}).filter(([, c]) => c).map(([r, c]) => [l.table, l.kind, r, c]))]), `Which column of which table plays which role (${T.context}, ${T.find} number, count…), as set in Link your data.`);
  for (const f of o.extraFiles || []) add(f.name, f.data, f.about || '');
  add('data_dictionary.csv', toCsv(dict), 'Every column of every CSV in this package: kind of value, how many cells are filled, how many different values, an example. The last column is for you to say what the column means.');

  const count = (re) => files.filter(f => re.test(f.name)).length;
  const summary = { layers: count(/^layers\/.*\.csv$/), tables: count(/^tables\//), models: (o.models || []).length, changes: (o.changelog || []).length };
  const readme = [
    `${o.name || 'Project'}: archive package`, '='.repeat(Math.max(20, String(o.name || 'Project').length + 17)), '',
    `Made on ${stamp} with Naucrate GIS ${o.version || ''}${o.author ? ` by ${o.author}` : ''}.`,
    o.description ? `\n${o.description}` : '', '',
    'What this is', '------------',
    'Everything the project holds besides the 3D model files, in open formats that can be read without the program:',
    'CSV (RFC 4180, UTF-8, comma separated, CRLF line ends), GeoPackage (OGC), JSON and plain text.', '',
    'Coordinates and heights', '-----------------------',
    `Coordinate reference system: EPSG:${o.crs?.epsg ?? 'not set'}${o.crs?.name ? ` (${o.crs.name})` : ''}. Eastings and northings are in metres.`,
    `Heights: ${o.heights || 'as recorded in the project (state the vertical datum here).'}`,
    o.naming ? `Model names: ${o.naming}` : '', '',
    'Files', '-----', ...about.map(([n, w]) => `${n}\n    ${w}`), 'checksums.sha256\n    SHA-256 of every file above, to verify a copy (sha256sum -c checksums.sha256).', '',
    'The 3D models', '-------------',
    summary.models ? `models.csv lists the ${summary.models} model files. They are not in this package: keep the model folders with it, or deposit them beside it. Alignments and cuts made in the program are in the project file, not in the model files.` : 'The project has no 3D models.', '',
    ...(o.notes?.length ? ['Notes', '-----', ...o.notes, ''] : []),
    'Licence and citation', '--------------------',
    `Data: ${o.licence || 'state the licence of the data here (for example CC BY 4.0).'}`,
    `Software: Naucrate GIS ${o.version || ''}, GPL-3.0-or-later. Cite the data and the software version together.`, '',
  ].filter(l => l !== '').join('\r\n').replace(/\r\n(?=[A-Z][^\r\n]*\r\n[-=]{3,})/g, '\r\n\r\n') + '\r\n';
  files.unshift({ name: 'README.txt', data: utf8(readme) });

  const sums = []; for (const f of files) sums.push(`${await sha256(f.data)}  ${f.name}`);
  files.push({ name: 'checksums.sha256', data: utf8(sums.join('\n') + '\n') });
  return { files, readme, dictionary: dict, summary };
}
