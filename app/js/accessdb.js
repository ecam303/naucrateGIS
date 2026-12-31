// SPDX-License-Identifier: GPL-3.0-or-later
// Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
//
// Microsoft Access databases (.accdb, .mdb) as tables of the project's table library, read in the browser with no
// Access installed. The file is ONLY READ: nothing here can write to it. Reading the file format is the work of the
// mdb-reader library (vendor/mdb-reader, MIT), loaded when an Access file is first chosen; this file turns what it
// reads into the library's tables and adds two things an excavation database usually relies on:
//
//   RELATIONSHIPS  Access keeps the links drawn in its Relationships window in a system table (MSysRelationships):
//                  "special finds.trench identifier -> context.trench identifier". They are read and reported, so the
//                  user sees which table hangs on which and by what columns.
//   SAVED QUERIES  Access keeps a query not as SQL text but as rows of a system table (MSysQueries), one row per part:
//                  its input tables, its output columns, its joins, its criteria. A query is RUN here only when every
//                  part is of a kind this file understands exactly:
//                    - inputs: tables of the file, or other queries that can themselves be run;
//                    - outputs: plain columns ([table].[column], or table.*), with or without a new name;
//                    - joins: inner, left or right, on columns being equal (one or several, joined by AND);
//                    - criteria: a list joined by AND of  column Is Null / Is Not Null,  column compared with a number
//                      or a quoted text (= <> < > <= >=),  or two columns being equal.
//                  Anything else (a calculated column, a function, OR, Like, a parameter, grouping and totals, a union,
//                  an action query) is NOT guessed at: the query is listed as "not run", with the reason, and the user
//                  exports its result from Access instead. A wrong table that looks right is worse than none.
//
// ONE DIFFERENCE FROM ACCESS, on purpose: keys are compared as the values are shown (as everywhere in the table library,
// tablelib normKey). Access compares a Single-precision number with a Double bit for bit, so a find numbered 10645.2 in
// a Single column does not match 10645.2 in a Double column there, and does here. The rows that differ are ones a
// person would call the same find.
//
// Everything below the "reading" section is plain data in, plain data out, so it runs in Node without the library
// (tests/accessdb.mjs). Values become text as the table library keeps every value (tablelib.js): dates as
// YYYY-MM-DD (with the time when there is one), yes/no as TRUE / FALSE, numbers as written.
import { tableFromRows, normKey } from './tablelib.js';

// ---------------------------------------------------------------------------------------------- values
/** Column types whose content is not text a table can show: pictures and files kept inside the database. */
const BINARY = new Set(['ole', 'binary', 'complex']);
const pad = (n) => String(n).padStart(2, '0');

/** One value as the table library keeps it (text). `type` is the reader's name for the column's type. */
export function cellText(v, type = '') {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    if (Number.isNaN(+v)) return '';
    const d = `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
    // Access keeps a date and a time in one number; a date with no time is midnight, and a time with no date is a
    // clock time on 30 December 1899, Access's day zero.
    const hasTime = v.getUTCHours() || v.getUTCMinutes() || v.getUTCSeconds();
    if (!hasTime) return d;
    const t = `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}`;
    return d === '1899-12-30' ? t : `${d} ${t}`;
  }
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '';
    // a Single (4-byte) number read as a double shows digits that were never typed (0.1 -> 0.10000000149): seven
    // significant digits are all a Single holds
    return type === 'float' ? String(+v.toPrecision(7)) : String(v);
  }
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'string') return v;
  return '';                                   // bytes, attachments: not shown
}

// ---------------------------------------------------------------------------------------------- pictures kept inside
// Access keeps a picture inside a database in one of two ways:
//   an ATTACHMENT column (Access 2007 on): the files themselves, each with its name; the reader hands them over whole;
//   an OLE OBJECT column (older): the file wrapped in the packaging of the program that put it there (an "OLE header",
//     then often a "Package" with the file's old name and path, or the innards of a Paint or Photo Editor object). No
//     table says where the picture starts, so it is found by its signature: the bytes every JPEG, PNG, GIF or TIFF
//     begins with. A bitmap kept as a bare DIB (no file header; what "Bitmap Image" objects hold) is NOT dug out here.
// Pictures are written into the project folder as ordinary files, and the table gets a column, `pictures`, with their
// names. From then on they are photographs like any others: the photo register (photoreg.js) shows them in pop-ups.
export const PICTURE_COLUMN = 'pictures';
const SIGNS = [
  { ext: 'jpg', sig: [0xFF, 0xD8, 0xFF], end: (b, i) => { for (let j = b.length - 2; j > i + 3; j--) if (b[j] === 0xFF && b[j + 1] === 0xD9) return j + 2; return b.length; } },
  { ext: 'png', sig: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], end: (b, i) => { for (let j = b.length - 8; j > i + 8; j--) if (b[j] === 0x49 && b[j + 1] === 0x45 && b[j + 2] === 0x4E && b[j + 3] === 0x44) return Math.min(b.length, j + 8); return b.length; } },
  { ext: 'gif', sig: [0x47, 0x49, 0x46, 0x38], end: (b) => b.length },
  { ext: 'tif', sig: [0x49, 0x49, 0x2A, 0x00], end: (b) => b.length },
  { ext: 'tif', sig: [0x4D, 0x4D, 0x00, 0x2A], end: (b) => b.length },
];
const startsWith = (b, i, sig) => sig.every((v, k) => b[i + k] === v);
/** The picture inside some bytes: { ext, bytes } (a view of the same bytes), or null when none is recognised.
 *  `whole` = the bytes are a file as it is (an attachment): only its first bytes are looked at. */
export function pictureIn(bytes, whole = false) {
  if (!bytes || bytes.length < 16) return null;
  const limit = whole ? 1 : Math.min(bytes.length - 8, 64 * 1024);     // a wrapper's header is far shorter than this
  let best = null;
  for (let i = 0; i < limit; i++) {
    for (const s of SIGNS) if (bytes[i] === s.sig[0] && startsWith(bytes, i, s.sig)) { best = { s, i }; break; }
    if (best) break;
  }
  if (best) return { ext: best.s.ext, bytes: bytes.subarray(best.i, whole ? bytes.length : best.s.end(bytes, best.i)) };
  // a Windows bitmap WITH its file header ("BM", then the file's size): only taken when the size it states fits
  for (let i = 0; i < limit; i++) {
    if (bytes[i] !== 0x42 || bytes[i + 1] !== 0x4D) continue;
    const size = bytes[i + 2] | (bytes[i + 3] << 8) | (bytes[i + 4] << 16) | (bytes[i + 5] * 16777216);
    if (size > 54 && i + size <= bytes.length && bytes[i + 6] === 0 && bytes[i + 7] === 0) return { ext: 'bmp', bytes: bytes.subarray(i, i + size) };
    if (whole) break;
  }
  return null;
}
/** A piece of a file name that is safe everywhere and cannot be taken for a list (no ; , & + or path signs). */
export const safeName = (text, max = 60) => String(text ?? '').normalize('NFKD').replace(/[^\p{L}\p{N}._ -]+/gu, '_').replace(/\s+/g, ' ').replace(/^[ ._]+|[ ._]+$/g, '').slice(0, max) || 'x';
const IMG_EXT = /^(jpe?g|png|gif|bmp|webp|tiff?|avif|heic|heif)$/i;
/** The pictures of one row: [{ column, name, ext, bytes }]. `name` is the attachment's own name without its extension
 *  ('' for an OLE object, which has none that can be trusted). Attachments that are not pictures are counted in `other`. */
export function rowPictures(columns, row) {
  const out = []; let other = 0;
  for (const c of columns) {
    const v = row[c.name];
    if (c.type === 'complex' && Array.isArray(v)) {
      for (const a of v) {
        if (!a?.data?.length) continue;
        const ext = String(a.type || String(a.name || '').split('.').pop() || '').toLowerCase(), pic = pictureIn(a.data, true);
        if (pic) out.push({ column: c.name, name: String(a.name || '').replace(/\.[^.]+$/, ''), ext: pic.ext, bytes: pic.bytes });
        else if (IMG_EXT.test(ext)) out.push({ column: c.name, name: String(a.name || '').replace(/\.[^.]+$/, ''), ext: ext === 'jpeg' ? 'jpg' : ext, bytes: a.data });
        else other++;
      }
    } else if (c.type === 'ole' && v?.length) {
      const pic = pictureIn(v);
      if (pic) out.push({ column: c.name, name: '', ext: pic.ext, bytes: pic.bytes }); else other++;
    }
  }
  return { pictures: out, other };
}

/** A table of the library from a table of an Access file: { name, columns: [{ name, type }], rows: [{ col: value }] }.
 *  Columns that hold pictures or files are left out and named in `skipped`. */
export function accessTable(name, columns, rows, source, pictureCells = null) {
  const keep = columns.filter((c) => !BINARY.has(c.type)), skipped = columns.filter((c) => BINARY.has(c.type)).map((c) => c.name);
  // pictureCells: for each row, the names of the picture files brought out of it ("a.jpg; b.jpg"), as one more column
  const head = keep.map((c) => c.name), picCol = pictureCells ? (head.some((h) => h.toLowerCase() === PICTURE_COLUMN) ? `${PICTURE_COLUMN} (files)` : PICTURE_COLUMN) : null;
  const out = [picCol ? [...head, picCol] : head];
  rows.forEach((r, i) => { const cells = keep.map((c) => cellText(r[c.name], c.type)); if (picCol) cells.push(pictureCells[i] || ''); out.push(cells); });
  const t = tableFromRows(out, name, source);
  return { table: t, skipped, pictureColumn: picCol };
}

// ---------------------------------------------------------------------------------------------- relationships
/**
 * The links of the Relationships window. `rows` are MSysRelationships: one row per pair of columns, several rows with
 * the same szRelationship for a link on several columns. In Access's own naming szObject is the table that holds the
 * foreign key and szReferencedObject the table it points at.
 * -> [{ name, from, fromCols: [], to, toCols: [], enforced }]
 */
export function relationships(rows) {
  const by = new Map();
  for (const r of rows || []) {
    const key = r.szRelationship || `${r.szObject}>${r.szReferencedObject}`;
    if (!by.has(key)) by.set(key, { name: key, from: r.szObject, fromCols: [], to: r.szReferencedObject, toCols: [], enforced: !(+r.grbit & 2), order: [] });
    const g = by.get(key);
    g.order.push([+r.icolumn || 0, r.szColumn, r.szReferencedColumn]);
  }
  return [...by.values()].map((g) => {
    g.order.sort((a, b) => a[0] - b[0]);
    for (const [, a, b] of g.order) { g.fromCols.push(a); g.toCols.push(b); }
    delete g.order;
    return g;
  }).filter((g) => g.from && g.to && !/^MSys/i.test(g.from) && !/^MSys/i.test(g.to));
}
/** The links in words, for the note shown after reading a file. */
export function describeRelationships(rels, max = 12) {
  if (!rels.length) return '';
  const lines = rels.slice(0, max).map((r) => `${r.from} → ${r.to} (by ${r.fromCols.map((c, i) => (normKey(c) === normKey(r.toCols[i]) ? c : `${c} = ${r.toCols[i]}`)).join(' + ')})`);
  return `Links between the tables, as drawn in Access: ${lines.join('; ')}${rels.length > max ? `; and ${rels.length - max} more` : ''}.`;
}

// ---------------------------------------------------------------------------------------------- saved queries
// MSysQueries, one row per part of a query. Attribute says which part (Jet's own numbering):
//   0 start  1 kind (Flag: 1 select, 2 make-table, 3 append, 4 update, 5 delete, 6 crosstab, 7 DDL, 9 union)
//   2 parameter  3 options (Flag bits: 1 output all fields, 2 DISTINCT, 16 TOP ...)  4 a database to read from
//   5 an input table or query (Name1, alias Name2)  6 an output column (Expression, alias Name1)
//   7 a join (Name1, Name2 the two inputs, Expression the condition, Flag 1 inner, 2 left, 3 right)
//   8 the criteria (Expression)  9 a GROUP BY  10 HAVING  11 an ORDER BY (Expression, Name1 "D" for descending)  255 end
const KIND = { 2: 'a make-table query', 3: 'an append query', 4: 'an update query', 5: 'a delete query', 6: 'a crosstab query', 7: 'a data-definition query', 9: 'a union query' };

/** [table].[column], [table].column, table.column, [table]![column] -> { table, column }; null when it is anything else. */
export function columnRef(text) {
  const m = String(text ?? '').trim().match(/^(?:\[([^\]]+)\]|([A-Za-z_][\w$#]*))\s*[.!]\s*(?:\[([^\]]+)\]|([A-Za-z_*][\w$#]*|\*))$/);
  return m ? { table: m[1] ?? m[2], column: m[3] ?? m[4] } : null;
}
/** Strip brackets that wrap a whole expression: (((a) = b)) -> (a) = b. Only matching outer pairs are removed. */
function unwrap(s) {
  s = s.trim();
  for (;;) {
    if (!(s.startsWith('(') && s.endsWith(')'))) return s;
    let depth = 0, closesAtEnd = true, inText = null;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (inText) { if (c === inText) inText = null; continue; }
      if (c === '"' || c === "'") { inText = c; continue; }
      if (c === '[') { const j = s.indexOf(']', i); if (j < 0) return s; i = j; continue; }
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0 && i < s.length - 1) { closesAtEnd = false; break; } }
    }
    if (!closesAtEnd) return s;
    s = s.slice(1, -1).trim();
  }
}
/** Split on a top-level AND (outside brackets, quotes and [names]). Returns null when a top-level OR is met. */
function splitAnd(s) {
  const parts = []; let depth = 0, inText = null, start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inText) { if (c === inText) inText = null; continue; }
    if (c === '"' || c === "'") { inText = c; continue; }
    if (c === '[') { const j = s.indexOf(']', i); if (j < 0) return null; i = j; continue; }
    if (c === '(') depth++; else if (c === ')') depth--;
    else if (depth === 0 && /\s/.test(c)) {
      const rest = s.slice(i);
      if (/^\s+or\s/i.test(rest)) return null;
      const m = rest.match(/^\s+and\s/i);
      if (m) { parts.push(s.slice(start, i)); start = i + m[0].length; i = start - 1; }
    }
  }
  parts.push(s.slice(start));
  return parts.map((p) => unwrap(p));
}
/** One comparison of the criteria or of a join, or null when it is of a kind not run here. */
export function parseTest(text) {
  const s = unwrap(String(text ?? ''));
  let m = s.match(/^(.*?)\s+Is\s+(Not\s+)?Null$/i);
  if (m) { const a = columnRef(unwrap(m[1])); return a ? { a, op: m[2] ? 'notnull' : 'null' } : null; }
  m = s.match(/^(.*?)\s*(<=|>=|<>|=|<|>)\s*(.*)$/);
  if (!m) return null;
  const a = columnRef(unwrap(m[1])); if (!a) return null;
  const right = unwrap(m[3]), b = columnRef(right);
  if (b) return m[2] === '=' ? { a, op: 'eqcol', b } : null;          // two columns: only "equal" is run
  if (/^-?\d+(\.\d+)?$/.test(right)) return { a, op: m[2], value: +right, number: true };
  const q = right.match(/^"((?:[^"]|"")*)"$/) || right.match(/^'((?:[^']|'')*)'$/);
  if (q) return { a, op: m[2], value: q[1].replace(/""/g, '"').replace(/''/g, "'") };
  return null;                                                       // a date #…#, a function, a parameter, another column
}
/** A list of tests joined by AND, or null when any part is not run here. */
export function parseTests(text) {
  if (text === null || text === undefined || String(text).trim() === '') return [];
  const parts = splitAnd(unwrap(String(text)));
  if (!parts) return null;
  const out = [];
  for (const p of parts) { const t = parseTest(p); if (!t) return null; out.push(t); }
  return out;
}

/**
 * The saved queries of a file. `objects` are MSysObjects rows ({ Id, Name, Type, Flags }; Type 5 = a query), `parts`
 * the MSysQueries rows. Queries Access makes for its own forms and reports (names beginning with ~) are left out.
 * -> [{ name, inputs: [{ name, alias }], outputs: [{ ref, as }], joins: [{ left, right, kind, tests }], where: [tests],
 *       order: [{ ref, desc }], distinct, why }]   why = '' when the query can be run, else the reason it is not.
 */
export function readQueries(objects, parts) {
  const out = [];
  for (const o of (objects || []).filter((x) => +x.Type === 5 && x.Name && !String(x.Name).startsWith('~'))) {
    const rows = (parts || []).filter((p) => p.ObjectId === o.Id);
    const of = (a) => rows.filter((p) => +p.Attribute === a);
    const q = { name: o.Name, inputs: [], outputs: [], joins: [], where: [], order: [], distinct: false, why: '' };
    const no = (why) => { if (!q.why) q.why = why; };
    const kind = +(of(1)[0]?.Flag ?? 1);
    if (kind !== 1) no(`it is ${KIND[kind] || 'not a select query'}, which changes or reshapes data`);
    if (of(2).length) no('it asks for a value when it is opened (a parameter)');
    if (of(4).length) no('it reads from another database');
    if (of(9).length || of(10).length) no('it groups rows and works out totals');
    const opt = +(of(3)[0]?.Flag ?? 0);
    q.distinct = !!(opt & 2);
    if (opt & 16) no('it keeps only the top rows (TOP)');
    q.inputs = of(5).map((p) => ({ name: p.Name1, alias: p.Name2 || p.Name1 }));
    if (!q.inputs.length) no('it has no input table');
    for (const p of of(6)) {
      const ref = columnRef(p.Expression) || (/^(\[[^\]]+\]|[A-Za-z_][\w$#]*)$/.test(String(p.Expression ?? '').trim()) && q.inputs.length === 1
        ? { table: q.inputs[0].alias, column: String(p.Expression).trim().replace(/^\[|\]$/g, '') } : null);
      if (!ref) { no(`a column is calculated (${String(p.Expression).slice(0, 60)})`); continue; }
      q.outputs.push({ ref, as: p.Name1 || null });
    }
    if ((opt & 1) && !q.outputs.length) q.outputs = q.inputs.map((i) => ({ ref: { table: i.alias, column: '*' }, as: null }));
    if (!q.outputs.length) no('it has no output columns');
    for (const p of of(7)) {
      const tests = parseTests(p.Expression), kindOf = { 1: 'inner', 2: 'left', 3: 'right' }[+p.Flag];
      if (!kindOf || !tests || !tests.length || tests.some((t) => t.op !== 'eqcol')) { no(`a join is not a plain "these columns are equal" (${String(p.Expression).slice(0, 60)})`); continue; }
      q.joins.push({ left: p.Name1, right: p.Name2, kind: kindOf, tests });
    }
    const where = parseTests(of(8)[0]?.Expression);
    if (!where) no(`its criteria use something that is not run here (${String(of(8)[0]?.Expression).slice(0, 70)})`);
    else q.where = where;
    for (const p of of(11)) {
      const ref = columnRef(p.Expression);
      if (!ref) { no('it is sorted by a calculated value'); continue; }
      q.order.push({ ref, desc: /^d/i.test(String(p.Name1 || '')) });
    }
    out.push(q);
  }
  return out;
}

/** Text or number of a cell for comparing: a number when both sides are numbers, else text without regard to case
 *  (Access compares text without regard to case). */
function compare(cell, value, number) {
  const s = String(cell ?? '').trim();
  if (number) { const n = s === '' ? NaN : +s.replace(',', '.'); return Number.isFinite(n) ? Math.sign(n - value) : null; }
  const a = s.toLowerCase(), b = String(value).toLowerCase();
  return a < b ? -1 : a > b ? 1 : 0;
}
function passes(t, get) {
  const v = get(t.a);
  if (v === undefined) throw new Error(`the column ${t.a.table}.${t.a.column} is not there`);
  if (t.op === 'null') return v === '' || v === null;
  if (t.op === 'notnull') return !(v === '' || v === null);
  if (t.op === 'eqcol') { const w = get(t.b); if (w === undefined) throw new Error(`the column ${t.b.table}.${t.b.column} is not there`); return v !== '' && w !== '' && normKey(v) === normKey(w); }
  if (v === '' || v === null) return false;                           // a comparison with nothing is never true
  const c = compare(v, t.value, t.number);
  if (c === null) return false;
  return { '=': c === 0, '<>': c !== 0, '<': c < 0, '>': c > 0, '<=': c <= 0, '>=': c >= 0 }[t.op];
}

/**
 * Run a query that readQueries marked as runnable. `tableOf(name)` gives a library table ({ columns, rows }) for a
 * table of the file or for another query (already run), or null. Returns a library table. Throws with a reason.
 *
 * Joins are done in the order Access lists them, each bringing in one more input; a left join keeps the rows of its
 * left side that find no partner (their right-hand columns empty), as Access does. Rows are kept in the order of the
 * first input unless the query sorts them.
 */
export function runQuery(q, tableOf, maxRows = 2_000_000) {
  if (q.why) throw new Error(q.why);
  const src = new Map();                                              // alias (lower case) -> { table, index of each column }
  for (const i of q.inputs) {
    const t = tableOf(i.name);
    if (!t) throw new Error(`its input "${i.name}" could not be read`);
    src.set(i.alias.toLowerCase(), { t, col: new Map(t.columns.map((c, k) => [c.name.toLowerCase(), k])) });
  }
  const need = (name) => { const s = src.get(String(name).toLowerCase()); if (!s) throw new Error(`it refers to "${name}", which is not one of its inputs`); return s; };
  // a row in progress: alias -> the row of that input (or null where a left join found no partner)
  const getFrom = (row) => (ref) => { const s = need(ref.table), k = s.col.get(ref.column.toLowerCase()); if (k === undefined) return undefined; const r = row.get(ref.table.toLowerCase()); return r ? r[k] : ''; };

  const first = q.inputs[0].alias.toLowerCase();
  let rows = need(first).t.rows.map((r) => new Map([[first, r]]));
  const joined = new Set([first]);
  const pending = [...q.joins];
  while (pending.length) {
    const at = pending.findIndex((j) => joined.has(j.left.toLowerCase()) !== joined.has(j.right.toLowerCase()));
    if (at < 0) throw new Error('its joins do not connect its inputs one after another');
    const j = pending.splice(at, 1)[0];
    const haveLeft = joined.has(j.left.toLowerCase());
    const incoming = (haveLeft ? j.right : j.left).toLowerCase(), inc = need(incoming);
    // keys: for each test, which side is the incoming table
    const keys = j.tests.map((t) => (t.a.table.toLowerCase() === incoming ? { inc: t.a, old: t.b } : { inc: t.b, old: t.a }));
    for (const k of keys) { if (inc.col.get(k.inc.column.toLowerCase()) === undefined) throw new Error(`the column ${k.inc.table}.${k.inc.column} is not there`); }
    const index = new Map();
    for (const r of inc.t.rows) {
      const parts = keys.map((k) => r[inc.col.get(k.inc.column.toLowerCase())]);
      if (parts.some((p) => p === '' || p === null)) continue;         // nothing never equals nothing
      const key = parts.map(normKey).join('\u0001');
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(r);
    }
    // which side must be kept whole: "left" keeps j.left, "right" keeps j.right
    const keepOld = (j.kind === 'left' && haveLeft) || (j.kind === 'right' && !haveLeft);
    const keepInc = (j.kind === 'left' && !haveLeft) || (j.kind === 'right' && haveLeft);
    const next = [], used = keepInc ? new Set() : null;
    for (const row of rows) {
      const get = getFrom(row), parts = keys.map((k) => get(k.old));
      if (parts.some((p) => p === undefined)) throw new Error('a join column is not there');
      const hit = parts.some((p) => p === '' || p === null) ? null : index.get(parts.map(normKey).join('\u0001'));
      if (hit) for (const r of hit) { next.push(new Map(row).set(incoming, r)); used?.add(r); if (next.length > maxRows) throw new Error(`it gives more than ${maxRows.toLocaleString()} rows`); }
      else if (keepOld) next.push(new Map(row).set(incoming, null));
    }
    if (keepInc) for (const r of inc.t.rows) if (!used.has(r)) next.push(new Map([[incoming, r]]));
    rows = next; joined.add(incoming);
  }
  if (joined.size !== q.inputs.length) throw new Error('some of its inputs are not joined to the others (that would pair every row with every row)');

  if (q.where.length) rows = rows.filter((row) => { const get = getFrom(row); return q.where.every((t) => passes(t, get)); });
  if (q.order.length) {
    const keyed = rows.map((row) => { const get = getFrom(row); return { row, k: q.order.map((o) => { const v = get(o.ref); if (v === undefined) throw new Error(`the column ${o.ref.table}.${o.ref.column} is not there`); return v; }) }; });
    const num = q.order.map((_, i) => keyed.every((x) => x.k[i] === '' || Number.isFinite(+String(x.k[i]).replace(',', '.'))));
    keyed.sort((a, b) => { for (let i = 0; i < q.order.length; i++) { const x = a.k[i], y = b.k[i]; let c = num[i] ? (x === '' ? -Infinity : +String(x).replace(',', '.')) - (y === '' ? -Infinity : +String(y).replace(',', '.')) : String(x).toLowerCase().localeCompare(String(y).toLowerCase()); if (c) return q.order[i].desc ? -c : c; } return 0; });
    rows = keyed.map((x) => x.row);
  }

  // output columns: a star stands for every column of its input
  const cols = [];
  for (const o of q.outputs) {
    const s = need(o.ref.table);
    if (o.ref.column === '*') for (const c of s.t.columns) cols.push({ ref: { table: o.ref.table, column: c.name }, name: c.name });
    else { if (s.col.get(o.ref.column.toLowerCase()) === undefined) throw new Error(`the column ${o.ref.table}.${o.ref.column} is not there`); cols.push({ ref: o.ref, name: o.as || o.ref.column }); }
  }
  // two outputs with the same name: Access shows them as table.column, and so does this
  const count = new Map(); for (const c of cols) count.set(c.name.toLowerCase(), (count.get(c.name.toLowerCase()) || 0) + 1);
  for (const c of cols) if (count.get(c.name.toLowerCase()) > 1) c.name = `${c.ref.table}.${c.ref.column}`;
  let data = rows.map((row) => { const get = getFrom(row); return cols.map((c) => get(c.ref) ?? ''); });
  if (q.distinct) { const seen = new Set(); data = data.filter((r) => { const k = r.join('\u0001'); if (seen.has(k)) return false; seen.add(k); return true; }); }
  return { header: cols.map((c) => c.name), rows: data };
}

/** Run every query that can be run, those that read other queries after the ones they read. Returns
 *  { tables: [{ name, header, rows }], notRun: [{ name, why }] }. */
export function runQueries(queries, tableOf) {
  const done = new Map(), notRun = [], byName = new Map(queries.map((q) => [q.name.toLowerCase(), q]));
  const busy = new Set();
  const get = (name) => {
    const k = String(name).toLowerCase();
    if (done.has(k)) return done.get(k);
    const q = byName.get(k);
    if (!q) return tableOf(name);
    if (busy.has(k)) throw new Error('it reads itself through another query');
    busy.add(k);
    try {
      const r = runQuery(q, get);
      const t = tableFromRows([r.header, ...r.rows], q.name, '');
      done.set(k, t); return t;
    } finally { busy.delete(k); }
  };
  for (const q of queries) {
    try { get(q.name); } catch (e) { done.set(q.name.toLowerCase(), null); notRun.push({ name: q.name, why: e.message }); }
  }
  return { tables: queries.map((q) => done.get(q.name.toLowerCase())).filter(Boolean), notRun };
}

// ---------------------------------------------------------------------------------------------- reading a file
let readerLib = null;
const loadReader = () => (readerLib ||= import('../vendor/mdb-reader/mdb-reader.esm.min.js'));

/** What an Access file holds, without reading any rows: for the box where the user ticks what to bring in.
 *  -> { reader, tables: [{ name, rows, columns }], queries: [...readQueries], relationships: [...], linked: [names] } */
export async function openAccess(bytes, password = undefined) {
  const { default: MDBReader, Buffer } = await loadReader();
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let reader;
  try { reader = new MDBReader(Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength), password ? { password } : undefined); }
  catch (e) {
    const m = String(e?.message || e);
    if (/password|decrypt|encrypt/i.test(m)) throw Object.assign(new Error(password ? 'that password does not open this database' : 'this database is protected by a password'), { needsPassword: true });
    throw new Error(`this is not an Access database the program can read (${m.slice(0, 80)}). If it opens in Access, use External Data → Export → Excel there for each table`);
  }
  const tables = [];
  for (const name of reader.getTableNames()) {
    try { const t = reader.getTable(name); tables.push({ name, rows: t.rowCount, columns: t.getColumns().map((c) => ({ name: c.name, type: c.type })) }); }
    catch (e) { tables.push({ name, rows: 0, columns: [], error: String(e.message || e).slice(0, 100) }); }
  }
  const sys = (n) => { try { return reader.getTable(n).getData(); } catch { return []; } };
  let linked = [];
  try { linked = reader.getTableNames({ normalTables: false, systemTables: false, linkedTables: true }); } catch { /* an older file */ }
  return { reader, tables, queries: readQueries(sys('MSysObjects'), sys('MSysQueries')), relationships: relationships(sys('MSysRelationships')), linked };
}

/**
 * Tables of the library from an Access file.
 *   bytes, fileName    the file
 *   opts.choose        async ({ tables, queries, relationships, linked }) -> { tables: [names], queries: [names] } | null:
 *                      asks the user what to bring in; without it, every table that has rows and every runnable query
 *   opts.password      for a protected file
 * -> { tables: [library tables], notes: [text] }
 */
export async function readAccess(bytes, fileName, opts = {}) {
  const db = opts.db || await openAccess(bytes, opts.password);        // opts.db: an opened database (the tests hand one in)
  let want = { tables: db.tables.filter((t) => t.rows > 0 && !t.error).map((t) => t.name), queries: db.queries.filter((q) => !q.why).map((q) => q.name) };
  if (opts.choose) { const c = await opts.choose(db); if (!c) return { tables: [], notes: [], cancelled: true }; want = c; }
  const notes = [], out = [], cache = new Map();
  // PICTURES FIRST. For each chosen table that has Attachment or OLE columns, its rows are read a few at a time (a
  // table of photographs can be most of a large database, and must not be held in memory whole), every picture is
  // handed to opts.pictures.save(fileName, bytes), and the names are kept for the table's `pictures` column.
  // opts.pictures = { save: async (fileName, bytes) => void, folder: 'name of the folder they go to' } | undefined
  const picCells = new Map(), picStats = { files: 0, rows: 0, other: 0, tables: [], failed: 0 };
  if (opts.pictures && want.pictures !== false) {
    for (const name of want.tables) {
      const info = db.tables.find((t) => t.name === name);
      if (!info || info.error || !info.columns.some((c) => BINARY.has(c.type))) continue;
      const t = db.reader.getTable(info.name), cells = new Array(info.rows).fill(''), used = new Set();
      const idCol = info.columns.find((c) => !BINARY.has(c.type));
      let got = 0;
      for (let at = 0; at < info.rows; at += 100) {
        const rows = t.getData({ rowOffset: at, rowLimit: 100 });
        for (let k = 0; k < rows.length; k++) {
          const { pictures, other } = rowPictures(info.columns, rows[k]);
          picStats.other += other;
          const names = [];
          for (const [n, pic] of pictures.entries()) {
            // <table>_<the row's first value>[_<attachment name>][_n].<ext>: says where the picture belongs, and is unique
            const base = [safeName(info.name, 30), safeName(idCol ? cellText(rows[k][idCol.name], idCol.type) || `row${at + k + 1}` : `row${at + k + 1}`, 30), pic.name ? safeName(pic.name, 40) : ''].filter(Boolean).join('_');
            let file = `${base}${pictures.length > 1 && !pic.name ? `_${n + 1}` : ''}.${pic.ext}`, i = 2;
            while (used.has(file.toLowerCase())) file = `${base}_${i++}.${pic.ext}`;
            used.add(file.toLowerCase());
            try { await opts.pictures.save(file, pic.bytes); names.push(file); got++; } catch { picStats.failed++; }
          }
          if (names.length) { cells[at + k] = names.join('; '); picStats.rows++; }
        }
      }
      if (got) { picCells.set(info.name.toLowerCase(), cells); picStats.files += got; picStats.tables.push(info.name); }
    }
  }
  // a table is read when asked for: by the user, or by a query that reads it
  const tableOf = (name) => {
    const k = name.toLowerCase();
    if (cache.has(k)) return cache.get(k);
    const info = db.tables.find((t) => t.name.toLowerCase() === k);
    if (!info || info.error) { cache.set(k, null); return null; }
    const t = db.reader.getTable(info.name);
    // text columns only: the bytes of pictures were dealt with above and are not read again
    const text = info.columns.filter((c) => !BINARY.has(c.type)).map((c) => c.name);
    const r = accessTable(info.name, info.columns, t.getData(text.length < info.columns.length ? { columns: text } : undefined), `${fileName} › ${info.name}`, picCells.get(k) || null);
    r.table.skipped = r.pictureColumn ? [] : r.skipped;
    if (r.pictureColumn) r.table.pictureColumn = r.pictureColumn;
    cache.set(k, r.table); return r.table;
  };
  const skippedCols = [];
  for (const name of want.tables) {
    const t = tableOf(name);
    if (!t) { notes.push(`${name}: could not be read.`); continue; }
    if (t.skipped?.length) skippedCols.push(`${name} (${t.skipped.join(', ')})`);
    const { skipped, pictureColumn, ...clean } = t;
    if (pictureColumn) clean.pictures = { column: pictureColumn, folder: opts.pictures?.folder || '' };   // read by the photo register
    out.push(clean);
  }
  if (want.queries.length) {
    const chosen = new Set(want.queries.map((n) => n.toLowerCase()));
    const { tables, notRun } = runQueries(db.queries, tableOf);
    for (const t of tables) if (chosen.has(t.name.toLowerCase())) out.push({ ...t, source: `${fileName} › query ${t.name}` });
    for (const n of notRun) if (chosen.has(n.name.toLowerCase())) notes.push(`The query "${n.name}" was not run: ${n.why}. Export its result from Access (External Data → Excel) to use it.`);
  }
  const empty = db.tables.filter((t) => !t.rows && !t.error).length;
  if (!opts.choose && empty) notes.push(`${empty} empty table${empty === 1 ? ' was' : 's were'} left out.`);
  if (picStats.files) notes.push(`${picStats.files.toLocaleString()} picture${picStats.files === 1 ? ' was' : 's were'} brought out of the database (${picStats.tables.join(', ')}) into the folder "${opts.pictures.folder}" of the project, and each table has a column "${PICTURE_COLUMN}" with their file names.`);
  if (picStats.failed) notes.push(`${picStats.failed} picture${picStats.failed === 1 ? '' : 's'} could not be written into the project folder.`);
  if (picStats.other) notes.push(`${picStats.other.toLocaleString()} thing${picStats.other === 1 ? '' : 's'} kept inside the database ${picStats.other === 1 ? 'is' : 'are'} not a picture the program can bring out (a document, or a picture in a packaging it does not know) and ${picStats.other === 1 ? 'was' : 'were'} left where ${picStats.other === 1 ? 'it is' : 'they are'}.`);
  if (skippedCols.length) notes.push(opts.pictures ? `Columns that hold pictures or files inside the database were left out: ${skippedCols.join('; ')}.`
    : `Columns that hold pictures or files inside the database were left out, because this project has no folder to bring them out into: ${skippedCols.join('; ')}.`);
  if (db.linked.length) notes.push(`${db.linked.length} table${db.linked.length === 1 ? ' is' : 's are'} only linked from this file (kept in another file or on a server) and cannot be read from it: ${db.linked.slice(0, 8).join(', ')}${db.linked.length > 8 ? '…' : ''}. Open the file that holds them.`);
  const rel = describeRelationships(db.relationships.filter((r) => want.tables.some((n) => n.toLowerCase() === r.from.toLowerCase()) && want.tables.some((n) => n.toLowerCase() === r.to.toLowerCase())));
  if (rel) notes.push(rel);
  return { tables: out, notes, relationships: db.relationships, pictures: picStats.files };
}

// ---------------------------------------------------------------------------------------------- the box that asks
/** The box where the user ticks which tables and queries of an Access file to bring in. Resolves to
 *  { tables: [names], queries: [names] }, or null when cancelled. */
export function chooseAccessParts(db, fileName, picFolder = '') {
  return new Promise((resolve) => {
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const binCols = db.tables.filter((t) => t.rows && t.columns.some((c) => BINARY.has(c.type))).map((t) => `${t.name} (${t.columns.filter((c) => BINARY.has(c.type)).map((c) => c.name).join(', ')})`);
    const dlg = document.createElement('dialog');
    dlg.className = 'access-dlg';
    const row = (cls, name, text, on, off, title = '') => `<label class="small" style="display:block${off ? ';opacity:.55' : ''}" title="${esc(title)}"><input type="checkbox" class="${cls}" value="${esc(name)}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''}> ${text}</label>`;
    dlg.innerHTML = `<form method="dialog" style="max-width:46em">
      <h3 style="margin-top:0">${esc(fileName)}</h3>
      <div class="muted small">A Microsoft Access database. It is only read: nothing is changed in the file. Tick what to bring into this project's tables.</div>
      <div class="row wrap small" style="margin:6px 0"><b>Tables</b> <button type="button" class="small-btn" id="ac-all">All with rows</button> <button type="button" class="small-btn" id="ac-none">None</button></div>
      <div id="ac-tables" style="max-height:38vh;overflow:auto;border:1px solid var(--line,#ccc);padding:6px">${db.tables.map((t) => row('ac-t', t.name,
        `<b>${esc(t.name)}</b> <span class="muted">${t.error ? `cannot be read (${esc(t.error)})` : `${t.rows.toLocaleString()} row${t.rows === 1 ? '' : 's'}, ${t.columns.length} columns`}</span>`, t.rows > 0 && !t.error, !!t.error || !t.rows, t.columns.map((c) => c.name).join(', '))).join('') || '<span class="muted">No tables.</span>'}</div>
      ${db.queries.length ? `<div class="small" style="margin:8px 0 4px"><b>Saved queries</b> <span class="muted">a query is run here only when it is a plain selection and join; others must be exported from Access</span></div>
      <div id="ac-queries" style="max-height:22vh;overflow:auto;border:1px solid var(--line,#ccc);padding:6px">${db.queries.map((q) => row('ac-q', q.name,
        `<b>${esc(q.name)}</b> <span class="muted">${q.why ? `cannot be run here: ${esc(q.why)}` : `from ${esc(q.inputs.map((i) => i.name).join(', '))}`}</span>`, false, !!q.why)).join('')}</div>` : ''}
      ${binCols.length ? `<label class="small" style="display:block;margin-top:8px" title="${esc(binCols.join('; '))}"><input type="checkbox" id="ac-pics" ${picFolder ? 'checked' : 'disabled'}> <b>Bring out the pictures kept inside the database</b>
        <span class="muted">${picFolder ? `as files in the folder "${esc(picFolder)}" of this project, so that they show in pop-ups. The database is not changed.` : 'needs a project that has a folder (this one has none).'} Found in: ${esc(binCols.slice(0, 6).join('; '))}${binCols.length > 6 ? '…' : ''}.</span></label>` : ''}
      ${db.linked.length ? `<div class="small muted" style="margin-top:6px">${db.linked.length} linked table${db.linked.length === 1 ? '' : 's'} (kept in another file or on a server) cannot be read from this file: ${esc(db.linked.slice(0, 6).join(', '))}${db.linked.length > 6 ? '…' : ''}.</div>` : ''}
      <div class="row" style="margin-top:10px;justify-content:flex-end;gap:8px"><button type="button" id="ac-cancel">Cancel</button><button type="button" id="ac-go" class="primary">Bring in</button></div>
    </form>`;
    document.body.appendChild(dlg);
    const boxes = (c) => [...dlg.querySelectorAll(`.${c}`)];
    dlg.querySelector('#ac-all').onclick = () => boxes('ac-t').forEach((b) => { if (!b.disabled) b.checked = true; });
    dlg.querySelector('#ac-none').onclick = () => boxes('ac-t').forEach((b) => { b.checked = false; });
    const end = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    dlg.querySelector('#ac-cancel').onclick = () => end(null);
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); end(null); });
    dlg.querySelector('#ac-go').onclick = () => end({ tables: boxes('ac-t').filter((b) => b.checked).map((b) => b.value), queries: boxes('ac-q').filter((b) => b.checked).map((b) => b.value), pictures: !!dlg.querySelector('#ac-pics')?.checked });
    dlg.showModal();
  });
}

// The program says where pictures go (main part 20a): async (databaseName) -> { folder: name, save(fileName, bytes), done() }
// or null when the project has no folder to write into. Kept out of this file so that it knows nothing of projects.
let pictureHost = null;
export const setAccessPictureHost = (fn) => { pictureHost = fn; };

/** For tablelib.readTableFile: the tables of an Access file the user chose. The notes ride on the list (`.notes`). */
export async function readAccessFile(file, bytes) {
  const interactive = typeof document !== 'undefined';
  let password;
  for (;;) {
    try {
      const host = pictureHost ? await pictureHost(file.name.replace(/\.[^.]+$/, '')) : null;
      const r = await readAccess(bytes, file.name, { password, pictures: host, choose: interactive ? (db) => chooseAccessParts(db, file.name, host?.folder || '') : null });
      if (r.pictures && host?.done) await host.done();
      const list = r.tables; list.notes = r.notes; list.cancelled = !!r.cancelled;
      return list;
    } catch (e) {
      if (!e.needsPassword || !interactive) throw e;
      password = window.prompt(`${file.name}: ${e.message}. Type its password (it is used to read the file and is not kept):`) || '';
      if (!password) throw new Error('a password is needed to read this database');
    }
  }
}
