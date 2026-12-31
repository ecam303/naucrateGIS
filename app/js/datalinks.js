// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Linked data: any number of tables (CSV / Excel / DBF, kept in the Table library) linked to the kinds of record the program works with
// (micromorphology samples, object models, finds ...), and to each other. Plain functions (no browser), so they can be tested alone.
//
// Why: most projects have a dozen spreadsheets, not one database. A person says ONCE which table holds which kind of record and which
// column plays which role (name, trench, context, position ...); every tab then asks for "the samples" and does not care whether they
// came from the database, one CSV or five. Nothing is dropped: a row that matches no context is kept and listed, with the nearest
// misses, so a wrong key ("P 61" against "P/61") can be fixed rather than guessed.
//
// A link is kept in project.links:
//   { id, tableId, kind, map: { role: column name }, parent: null | { tableId, cols: [column names of THIS table], key: [parent's columns] } }
//   A link may also carry opts: choices that belong to its kind (photo: { fullPath: true | false }, see photoreg.js).
// Several links may use the same kind (their rows are merged) and the same table may be linked as two kinds.
//
// Method notes
//   * Column guessing: the column's name, lower-cased with punctuation removed, is compared with a list of usual names per role
//     (original; the same idea as the starter-table importer, importer.py). The person confirms or changes every guess.
//   * Keys are compared with normKey (tablelib.js): case-folded, "012" = "12". A context written as one text ("P 61", "P/61", "P_61") is split
//     into trench and number at the first break between the letters and the digits.
import { normKey } from './tablelib.js';

import { T } from './profile.js';                       // the words of this project (context, find, sub-unit)
/** The kinds of record and the roles their columns can play. req = the link needs it. */
export const KINDS = {
  sample: { label: 'Samples (micromorphology, thin sections)', roles: [
    { id: 'name', label: 'Sample name', req: true, names: ['sample', 'samplename', 'sampleno', 'samplenumber', 'sampleid', 'name', 'id', 'identifier', 'code', 'ref', 'reference', 'number', 'no'] },
    { id: 'trench', label: 'Trench', names: ['trench', 'trenchcode', 'area', 'unit', 'tr'] },
    { id: 'context', get label() { return `${T.Context}`; }, names: ['context', 'contextno', 'contextnumber', 'contextid', 'ctx', 'asu', 'unitno', 'parentcontext'] },
    { id: 'e', label: 'Easting (E)', names: ['e', 'x', 'easting', 'east', 'xcoord'] },
    { id: 'n', label: 'Northing (N)', names: ['n', 'y', 'northing', 'north', 'ycoord'] },
    { id: 'z', label: 'Height (Z)', names: ['z', 'height', 'elevation', 'elev', 'level', 'altitude', 'asl'] },
  ] },
  object: { get label() { return `Objects (${T.finds} with 3D models)`; }, roles: [
    { id: 'name', get label() { return `Object / ${T.find} number`; }, req: true, names: ['find', 'findno', 'findnumber', 'sf', 'sfno', 'object', 'objectno', 'identifier', 'id', 'name', 'number', 'no', 'code'] },
    { id: 'trench', label: 'Trench', names: ['trench', 'trenchcode', 'area'] },
    { id: 'context', get label() { return `${T.Context}`; }, names: ['context', 'contextno', 'contextnumber', 'ctx', 'asu', 'unitno'] },
    { id: 'category', label: 'Category / type', names: ['category', 'type', 'class', 'material', 'objecttype', 'kind'] },
    { id: 'e', label: 'Easting (E)', names: ['e', 'x', 'easting'] },
    { id: 'n', label: 'Northing (N)', names: ['n', 'y', 'northing'] },
    { id: 'z', label: 'Height (Z)', names: ['z', 'height', 'elevation', 'level'] },
  ] },
  other: { label: 'Another table (results, notes) that belongs to a table', roles: [
    { id: 'name', label: 'Name / number', names: ['sample', 'samplename', 'sampleno', 'find', 'findno', 'id', 'identifier', 'name', 'number', 'no', 'code'] },
  ] },
  photo: { label: 'Photos (a register of picture files)', roles: [
    { id: 'file', label: 'Picture file (its name, or its whole path)', req: true, names: ['file', 'filename', 'filepath', 'path', 'fullpath', 'photo', 'photofile', 'photoname', 'image', 'imagefile', 'imagename', 'imagepath', 'img', 'picture', 'link', 'url', 'location'] },
    { id: 'folder', label: 'Folder (when the file column holds only the name)', names: ['folder', 'directory', 'dir', 'location', 'folderpath', 'subfolder'] },
    { id: 'trench', label: 'Trench', names: ['trench', 'trenchcode', 'area'] },
    { id: 'context', get label() { return T.Context; }, names: ['context', 'contextno', 'contextnumber', 'contexts', 'ctx', 'unit', 'unitno', 'locus', 'layer', 'su'] },
    { id: 'find', get label() { return `${T.Find} number`; }, names: ['find', 'findno', 'findnumber', 'sf', 'sfno', 'smallfind', 'specialfind', 'specialfindnumber', 'object', 'objectno', 'artefact', 'artifact'] },
    { id: 'caption', label: 'Caption', names: ['caption', 'description', 'desc', 'subject', 'title', 'notes', 'note', 'comment'] },
    { id: 'date', label: 'Date taken', names: ['date', 'taken', 'datetaken', 'photodate'] },
    { id: 'by', label: 'Taken by', names: ['by', 'photographer', 'takenby', 'author', 'initials'] },
    { id: 'facing', label: 'Facing / view from', names: ['facing', 'direction', 'view', 'viewfrom', 'lookingto', 'looking', 'orientation'] },
  ] },
  find: { get label() { return `${T.Finds} counted by ${T.context} (pottery, bone, stone ...)`; }, roles: [
    { id: 'name', get label() { return `${T.Find} / ${T.bag} number`; }, names: ['bag', 'bagno', 'bagnumber', 'find', 'findno', 'id', 'identifier', 'number', 'no'] },
    { id: 'trench', label: 'Trench', names: ['trench', 'trenchcode', 'area'] },
    { id: 'context', get label() { return `${T.Context}`; }, req: true, names: ['context', 'contextno', 'contextnumber', 'ctx', 'asu', 'unitno'] },
    { id: 'category', get label() { return `Kind of ${T.find} (fabric, shape, material)`; }, names: ['fabric', 'shape', 'material', 'category', 'type', 'class', 'kind', 'ware'] },
    { id: 'count', label: 'Count', names: ['count', 'n', 'number', 'sherds', 'quantity', 'qty', 'total'] },
    { id: 'weight', label: 'Weight', names: ['weight', 'weightg', 'wt', 'mass', 'g'] },
  ] },
};

const clean = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');

/** Guess which column plays which role. Returns { role: column name }. A column is used once; the first role in the list wins it. */
export function guessRoles(table, kind) {
  const def = KINDS[kind]; if (!def) return {};
  const used = new Set(), map = {};
  for (const role of def.roles) {
    // exact name first, then a name that starts with a usual name (e.g. "Context No." -> contextno); never a one-letter name by prefix
    let hit = table.columns.find(c => !used.has(c.name) && role.names.includes(clean(c.name)));
    hit ||= table.columns.find(c => !used.has(c.name) && role.names.some(n => n.length > 2 && clean(c.name).startsWith(n)));
    if (hit) { map[role.id] = hit.name; used.add(hit.name); }
  }
  return map;
}

/** The roles still missing (required ones only). */
export const missingRoles = (kind, map) => (KINDS[kind]?.roles || []).filter(r => r.req && !map[r.id]).map(r => r.label);

/** Split a context written as one text into { trench, number }: "P 61", "P/61", "P_61", "P-61", "P61" -> P, 61; "61" -> no trench. */
export function splitContext(text) {
  const s = String(text ?? '').trim();
  const m = s.match(/^([A-Za-z][A-Za-z0-9]*?)[\s/_:.\-]*0*(\d+[A-Za-z]?)$/);
  if (m && /^[A-Za-z]{1,3}$/.test(m[1])) return { trench: m[1].toUpperCase(), number: m[2] };
  return { trench: '', number: s };
}

/** The trench and context number a row names, from its mapped columns. */
export function contextOf(table, row, map) {
  const col = (id) => { const i = table.columns.findIndex(c => c.name === map[id]); return i >= 0 ? row[i] : ''; };
  const ctx = String(col('context') ?? '').trim(), tr = String(col('trench') ?? '').trim();
  if (!ctx && !tr) return { trench: '', number: '', text: '' };
  const sp = splitContext(ctx);
  const trench = (tr || sp.trench).toUpperCase();
  return { trench, number: sp.number, text: [trench, sp.number].filter(Boolean).join('/') };
}

/** Index contexts for matching: { 'P' -> Map(normKey(identifier) -> context) }. contexts: [{ trench, identifier, ... }] */
export function indexContexts(contexts) {
  const byTrench = new Map();
  for (const c of contexts || []) {
    const t = String(c.trench ?? '').toUpperCase();
    if (!byTrench.has(t)) byTrench.set(t, new Map());
    byTrench.get(t).set(normKey(c.identifier), c);
  }
  return byTrench;
}

const num = (v) => { const x = Number(String(v ?? '').replace(',', '.')); return String(v ?? '').trim() !== '' && Number.isFinite(x) ? x : null; };

/** Find the context a row names. Returns { ctx, how } ; how = 'match' | 'none' | 'no trench' | 'no context'. */
export function findContext(index, c) {
  if (!c.number) return { ctx: null, how: `no ${T.context}` };
  const key = normKey(c.number);
  if (c.trench) { const hit = index.get(c.trench)?.get(key); return hit ? { ctx: hit, how: 'match' } : { ctx: null, how: 'none' }; }
  const hits = [...index.values()].map(m => m.get(key)).filter(Boolean);       // no trench named: only a number that is in ONE trench is used
  if (hits.length === 1) return { ctx: hits[0], how: 'match' };
  return { ctx: null, how: hits.length ? 'no trench' : 'none' };
}

/** Near misses for a context that was not found: the same number in another trench, or the number with its letters taken off. */
export function nearMisses(index, c, max = 3) {
  const out = [], key = normKey(c.number), digits = key.replace(/\D+/g, '');
  for (const [t, m] of index) for (const [k, ctx] of m) {
    if (c.trench && t === c.trench && k === key) continue;
    if (k === key && t !== c.trench) out.push({ ctx, why: `same number in trench ${t}` });
    else if (digits && k.replace(/\D+/g, '') === digits && k !== key && (!c.trench || t === c.trench)) out.push({ ctx, why: `same digits (${ctx.identifier})` });
  }
  return out.slice(0, max);
}

/** Check a link without changing anything: how many rows match a context, and which do not (with near misses). */
export function checkLink(table, kind, map, contexts) {
  const index = indexContexts(contexts), rows = table.rows;
  const out = { rows: rows.length, matched: 0, noContext: 0, unmatched: [], ambiguous: 0, blankName: 0, repeatedNames: 0, hasContexts: (contexts || []).length > 0 };
  const names = new Set(); const ni = table.columns.findIndex(c => c.name === map.name);
  rows.forEach((r, n) => {
    if (ni >= 0) { const nm = normKey(r[ni]); if (nm === '') out.blankName++; else if (names.has(nm)) out.repeatedNames++; else names.add(nm); }
    if (!map.context && !map.trench) return;
    const c = contextOf(table, r, map);
    if (!c.number) { out.noContext++; return; }
    const f = findContext(index, c);
    if (f.how === 'match') out.matched++;
    else { if (f.how === 'no trench') out.ambiguous++; out.unmatched.push({ row: n, text: c.text || c.number, how: f.how, near: nearMisses(index, c) }); }
  });
  return out;
}

/** The sentence shown to the person before a link is kept. */
export function describeCheck(chk, tableName) {
  const bits = [`${chk.rows} rows in ${tableName}`];
  if (!chk.hasContexts) bits.push(`no ${T.contexts} to match against yet (connect the database, or the rows are kept without ${T.aContext})`);
  else {
    bits.push(`${chk.matched} matched ${T.aContext}`);
    if (chk.unmatched.length) bits.push(`${chk.unmatched.length} did not (they are kept, and listed)`);
    if (chk.noContext) bits.push(`${chk.noContext} name no ${T.context}`);
  }
  if (chk.blankName) bits.push(`${chk.blankName} have no name`);
  if (chk.repeatedNames) bits.push(`${chk.repeatedNames} repeat a name`);
  return bits.join('; ') + '.';
}

/** Records of one kind from ALL tables linked as that kind, in the shape the tabs already use for the database:
 *  { uuid, name, fields, context, at, from, contextText, matched }. A row is never dropped. */
export function recordsOfKind(project, kind, contexts) {
  const index = indexContexts(contexts), out = [];
  for (const link of project.links || []) {
    if (link.kind !== kind) continue;
    const table = (project.tables || []).find(t => t.id === link.tableId); if (!table) continue;
    const col = (r, id) => { const i = table.columns.findIndex(c => c.name === link.map[id]); return i >= 0 ? r[i] : ''; };
    const mapped = new Set(Object.values(link.map).filter(Boolean));
    table.rows.forEach((r, n) => {
      const c = contextOf(table, r, link.map), f = c.number ? findContext(index, c) : { ctx: null, how: `no ${T.context}` };
      const fields = {};
      table.columns.forEach((cl, i) => { if (!mapped.has(cl.name) && r[i] !== '' && r[i] != null) fields[cl.name.replace(/_/g, ' ')] = String(r[i]).slice(0, 600); });
      const e = num(col(r, 'e')), nn = num(col(r, 'n')), z = num(col(r, 'z'));
      const name = String(col(r, 'name') ?? '').trim();
      out.push({ uuid: `table:${link.tableId}:${n}`, name: name || `${table.name} row ${n + 1}`, fields,
                 context: f.ctx ? { uuid: f.ctx.uuid, model_key: f.ctx.model_key, trench: f.ctx.trench, identifier: f.ctx.identifier, title: f.ctx.title } : null,
                 contextText: c.text, matched: !!f.ctx, at: e != null && nn != null ? [e, nn, z] : null, from: table.name,
                 category: link.map.category ? (String(col(r, 'category') ?? '').trim() || null) : null, categoryLabel: link.map.category || null });
    });
  }
  return out;
}

/** Linked tables of the kind "finds counted by context", ready for the tools that count finds (Bulk finds, Charts, Lasso):
 *  one entry per link: { id, tableId, name, total, matched, category, count, weight, textCols, numeric, rows }.
 *  A row is { link: the matched context's uuid in lower case (null when no context was found), trench, context, props: { column: value } }.
 *  `category`, `count` and `weight` are the COLUMN NAMES the user gave those roles (null when not given); `numeric` lists every
 *  column whose filled values are all numbers, `textCols` the other columns that are worth splitting by (2 to 60 different values).
 *  Rows without a context are kept (the tools count them as "not placed"), never dropped. */
export function findSources(project, contexts) {
  const index = indexContexts(contexts), out = [];
  for (const link of project?.links || []) {
    if (link.kind !== 'find') continue;
    const table = (project.tables || []).find(t => t.id === link.tableId); if (!table) continue;
    const names = table.columns.map(c => c.name), roleCols = new Set([link.map.trench, link.map.context, link.map.name].filter(Boolean));
    const filled = (i) => table.rows.map(r => r[i]).filter(v => v !== '' && v != null);
    const numeric = names.filter((n, i) => !roleCols.has(n) && filled(i).length && filled(i).every(v => num(v) !== null));
    const textCols = names.filter((n, i) => { if (roleCols.has(n) || numeric.includes(n)) return false; const k = new Set(filled(i).map(v => String(v).trim())).size; return k >= 2 && k <= 60; });
    let matched = 0;
    const rows = table.rows.map(r => {
      const c = contextOf(table, r, link.map), f = c.number ? findContext(index, c) : { ctx: null }, props = {};
      names.forEach((n, i) => { props[n] = r[i]; });
      if (f.ctx) matched++;
      return { link: f.ctx?.uuid ? String(f.ctx.uuid).replace(/[{}]/g, '').toLowerCase() : null, trench: f.ctx?.trench || c.trench || '', context: f.ctx?.identifier ?? c.number ?? '', props };
    });
    const has = (n) => (n && names.includes(n) ? n : null);
    out.push({ id: link.id, tableId: table.id, name: table.name, total: rows.length, matched, category: has(link.map.category) || textCols[0] || null,
               count: numeric.includes(link.map.count) ? link.map.count : null, weight: numeric.includes(link.map.weight) ? link.map.weight : null, textCols, numeric, rows });
  }
  return out;
}

/** Rows { link, category, value } of one linked finds source, as the database gives them for its own finds: `measure` is 'count'
 *  (one per row) or 'sum:<column>'; `category` one column, or two joined with "|" (their values are then joined with `sep`). */
export function findRows(src, measure = 'count', category = '', sep = '\u001f') {
  const col = /^sum:/.test(measure) ? measure.slice(4) : null, cats = String(category || '').split('|').filter(Boolean), tot = new Map();
  for (const r of src?.rows || []) {
    const v = col ? num(r.props[col]) : 1; if (v === null) continue;
    const cat = cats.length ? cats.map(c => { const x = String(r.props[c] ?? '').trim(); return x || '(none)'; }).join(sep) : null;
    const k = `${r.link}\u0000${cat}`; const e = tot.get(k); if (e) e.value += v; else tot.set(k, { link: r.link, category: cat, value: v });
  }
  return [...tot.values()];
}

/** The links between TABLES (child columns -> the parent table's key), for "Build a local database": confirmed ones first, then the
 *  ones the key names suggest. Shape of localdb.js: [{ child, parent, cols }]. */
export function tableLinks(project, suggested = []) {
  const out = [], seen = new Set();
  for (const l of project.links || []) {
    if (!l.parent?.tableId || !l.parent.cols?.length) continue;
    const k = `${l.tableId}>${l.parent.tableId}`; if (seen.has(k)) continue; seen.add(k);
    out.push({ child: l.tableId, parent: l.parent.tableId, cols: l.parent.cols, confirmed: true });
  }
  for (const s of suggested) { const k = `${s.child}>${s.parent}`; if (!seen.has(k)) { seen.add(k); out.push({ ...s, confirmed: false }); } }
  return out;
}

/** "What is linked" for the overview: one line per link with its table, kind, roles and parent. */
export function overview(project) {
  const name = (id) => (project.tables || []).find(t => t.id === id)?.name || '(table removed)';
  return (project.links || []).map(l => ({
    id: l.id, table: name(l.tableId), kind: KINDS[l.kind]?.label || l.kind, rows: (project.tables || []).find(t => t.id === l.tableId)?.rows.length ?? 0,
    roles: Object.entries(l.map || {}).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(', '),
    parent: l.parent?.tableId ? `${name(l.parent.tableId)} (by ${l.parent.cols.join(' + ')})` : '',
  }));
}

/** Add or replace the link of one table as one kind. Returns the link. */
export function setLink(project, { tableId, kind, map, parent = null, opts = null }) {
  project.links ||= [];
  let l = project.links.find(x => x.tableId === tableId && x.kind === kind);
  if (!l) { l = { id: 'l' + Math.random().toString(36).slice(2, 9), tableId, kind, map: {}, parent: null }; project.links.push(l); }
  l.map = { ...map }; l.parent = parent;
  if (opts) l.opts = { ...opts }; else delete l.opts;          // choices of one kind (a photo register: does the file column hold the whole path?)
  return l;
}
/**
 * Pictures that came inside a table (a table of an Access database with Attachment or OLE columns: accessdb.js writes
 * the pictures into the project folder and gives the table a column of their file names, table.pictures.column).
 * Such a table is its own photo register, so it is linked as Photos without the user doing it:
 *   - when it is added: by the names of its columns (a find number, a trench and context), where they can be told;
 *   - when the user says what the table IS (links it as objects, finds or samples): by the columns chosen there, which
 *     is surer than any guess. The find number is the role "name" of those kinds.
 * A photo link the user made or changed by hand (no `auto` mark) is never touched. Returns the link, or null when
 * nothing says which record a picture belongs to (the table can still be linked as Photos by hand).
 */
export function linkTablePictures(project, table, from = null) {
  const col = table?.pictures?.column;
  if (!col || !table.columns.some((c) => c.name === col)) return null;
  const mine = (project.links || []).find((l) => l.tableId === table.id && l.kind === 'photo');
  if (mine && !mine.auto) return null;
  const guess = guessRoles(table, 'photo'), map = { file: col };
  if (from && from.kind !== 'photo') {
    if (from.map?.trench) map.trench = from.map.trench;
    if (from.map?.context) map.context = from.map.context;
    if (from.map?.name && (from.kind === 'object' || from.kind === 'find')) map.find = from.map.name;
  }
  for (const id of ['trench', 'context', 'find', 'caption', 'date', 'by']) if (!map[id] && guess[id] && guess[id] !== col && !Object.values(map).includes(guess[id])) map[id] = guess[id];
  if (!map.find && !(map.context)) return null;
  const l = setLink(project, { tableId: table.id, kind: 'photo', map, opts: { fullPath: false } });
  l.auto = true;
  return l;
}
export function removeLink(project, id) { project.links = (project.links || []).filter(l => l.id !== id); }

/** A table was removed: its links go, and a link that pointed at it as parent loses the parent (the link itself stays). */
export function forgetTable(project, tableId) {
  project.links = (project.links || []).filter(l => l.tableId !== tableId);
  for (const l of project.links) if (l.parent?.tableId === tableId) l.parent = null;
}
