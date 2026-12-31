// SPDX-License-Identifier: GPL-3.0-or-later
// Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
//
// Photo register: photos kept as files in folders, with a table (CSV / Excel) that says what each one shows.
//
// Why: many projects have no image server. They have a folder of photos and a register, a spreadsheet with one row
// per photo: its file, the context or find it shows, perhaps a caption, a date and who took it. This module reads
// such a register (a table of the project, linked as the kind "photo" in datalinks.js) and finds each file, so the
// photos show in the pop-up of their context or find like photos from a database.
//
// Two ways a register names its file, chosen with a tick box in the linking dialog (link.opts.fullPath):
//   * the whole path in one column:  D:\Keros2018\Photos\TrenchP\IMG_0412.jpg      (the usual case)
//   * the file name in one column and, optionally, its folder in another:  IMG_0412.jpg | Photos\TrenchP
// When the box has not been set, the column decides: a value with a slash or backslash in it is a path.
// A web address (http, https) in the file column is used as it is, without looking for a file.
//
// How a file is found. The path in a register was written on someone's computer, years ago, and that drive letter
// and those top folders are not here. So the file is looked for BY NAME, wherever it is in the photo folder(s):
//   1. the name is compared without regard to capitals, and without its extension when the register left it out
//      or names another one (.JPG / .jpeg / .tif registered, .jpg on disk);
//   2. when several files have that name, the one whose folders agree with the END of the registered path for the
//      most steps wins ("…\TrenchP\IMG_0412.jpg" prefers "2018/TrenchP/IMG_0412.jpg" to "2019/TrenchQ/IMG_0412.jpg");
//   3. when that does not decide either, the first in alphabetical order is taken and the row is reported as
//      "several files have this name", so it can be put right in the register. Nothing is guessed silently.
// A row whose file is not found is kept and listed. This is original work: no published method is followed.
//
// What a photo belongs to: a context (trench + number, read like every linked table: "P 61", "P/61", or two
// columns), a find (by its number), or both. One cell may name several ("12, 13, 15"): the photo then belongs to
// each. Contexts are matched on their written key, so this works with or without a database.
//
// Pure functions, no browser: tested in Node (tests/photoreg.mjs). Reading the files and drawing them is in
// photostore.js and main/20a-photo-register.js.

import { normKey } from './tablelib.js';
import { splitContext } from './datalinks.js';

/** Files a browser can show as a picture. TIFF, HEIC and raw files are found and listed, but cannot be drawn. */
export const SHOWN = /\.(jpe?g|png|gif|webp|bmp|avif|svg)$/i;
export const IMAGE = /\.(jpe?g|png|gif|webp|bmp|avif|svg|tiff?|heic|heif|dng|cr2|nef|arw)$/i;

const isUrl = (s) => /^https?:\/\//i.test(s);
const fold = (s) => String(s ?? '').normalize('NFC').toLowerCase().trim();
/** The name of a file without its extension, for comparing: "IMG_0412.JPG" -> "img_0412". */
export const stem = (name) => fold(name).replace(/\.[a-z0-9]{2,5}$/, '');

/** A path as a register writes it, taken apart: { dirs: ['Keros2018', 'Photos'], name: 'IMG_0412.jpg', url }.
 *  Windows and Unix separators both count; a drive letter ("D:") and empty steps are dropped; quotes are taken off. */
export function splitPath(text) {
  const s = String(text ?? '').trim().replace(/^["']|["']$/g, '');
  if (!s) return { dirs: [], name: '', url: null };
  if (isUrl(s)) { const tail = s.split(/[?#]/)[0].split('/'); return { dirs: [], name: decodeURIComponent(tail[tail.length - 1] || ''), url: s }; }
  const steps = s.replace(/^file:\/+/i, '').split(/[\\/]+/).map(x => x.trim()).filter(x => x && !/^[a-z]:$/i.test(x) && x !== '.');
  return { dirs: steps.slice(0, -1), name: steps[steps.length - 1] || '', url: null };
}

/** Does this column hold whole paths? True when most of its filled values have a slash or backslash in them. */
export function looksLikePaths(values) {
  const filled = (values || []).map(v => String(v ?? '').trim()).filter(Boolean);
  if (!filled.length) return false;
  return filled.filter(v => /[\\/]/.test(v) && !isUrl(v)).length > filled.length / 2;
}

/** Several things written in one cell: "12, 13; 15" or "12 and 13" -> ['12', '13', '15']. A slash is NOT a break
 *  (it is how trench and number are written together: "P/61"). */
export const splitMany = (text) => String(text ?? '').split(/\s*[,;&+]\s*|\s+and\s+/i).map(x => x.trim()).filter(Boolean);

/** The key a context is matched on: 'P/61' (trench in capitals, number as normKey makes it); '/61' when no trench is given. */
export const contextKey = (trench, number) => `${String(trench ?? '').trim().toUpperCase()}/${normKey(number)}`;

/** The rows of every table linked as a photo register, read: one entry per row, never dropped.
 *  { id, table, row, name, dirs, url, contexts: [key], finds: [key], caption, date, by, facing, fields }
 *  fields: the row's other columns, for the caption's tool tip. */
export function photoRows(project) {
  const out = [];
  for (const link of project.links || []) {
    if (link.kind !== 'photo') continue;
    const table = (project.tables || []).find(t => t.id === link.tableId); if (!table) continue;
    const at = (id) => table.columns.findIndex(c => c.name === link.map?.[id]);
    const iFile = at('file'), iFolder = at('folder'), iTrench = at('trench'), iCtx = at('context'), iFind = at('find');
    const extra = ['caption', 'date', 'by', 'facing'].map(id => [id, at(id)]);
    const mapped = new Set(Object.values(link.map || {}).filter(Boolean));
    const fullPath = link.opts?.fullPath ?? looksLikePaths(table.rows.map(r => r[iFile]));
    table.rows.forEach((r, n0) => {
      // one row may name several pictures ("a.jpg; b.jpg": the pictures brought out of one row of an Access table)
      const names = String(r[iFile] ?? '').split(/\s*;\s*/).filter(Boolean);
      if (!names.length && table.pictures) return;       // a table whose pictures came out of a database: a row with none is not a photo
      (names.length ? names : ['']).forEach((one, k) => {
      const n = names.length > 1 ? `${n0}.${k}` : n0;
      const p = splitPath(one);
      // the folder column is used when the file column holds only the name; with whole paths it is ignored
      const dirs = p.url ? [] : fullPath ? p.dirs : [...splitPath(`${iFolder >= 0 ? r[iFolder] ?? '' : ''}/x`).dirs, ...p.dirs];
      const trench = iTrench >= 0 ? String(r[iTrench] ?? '').trim() : '';
      const contexts = iCtx < 0 ? [] : splitMany(r[iCtx]).map(c => { const sp = splitContext(c); return contextKey(trench || sp.trench, sp.number); }).filter(k => !k.endsWith('/'));
      const finds = iFind < 0 ? [] : splitMany(r[iFind]).map(normKey).filter(Boolean);
      const fields = {};
      table.columns.forEach((c, i) => { if (!mapped.has(c.name) && r[i] !== '' && r[i] != null) fields[c.name.replace(/_/g, ' ')] = String(r[i]).slice(0, 300); });
      const rec = { id: `photo:${link.tableId}:${n}`, table: table.name, row: n0, name: p.name, dirs, url: p.url, contexts: [...new Set(contexts)], finds: [...new Set(finds)], fields };
      for (const [id, i] of extra) rec[id] = i >= 0 ? String(r[i] ?? '').trim() : '';
      out.push(rec);
      });
    });
  }
  return out;
}

/** An index of the picture files that are there: Map(stem -> [{ path, name, dirs, ...entry }]).
 *  files: [{ path: 'Photos/2018/IMG_0412.jpg', ... }] with forward slashes; anything else on an entry is kept. */
export function indexFiles(files) {
  const index = new Map();
  for (const f of files || []) {
    const steps = String(f.path).split('/').filter(Boolean), name = steps[steps.length - 1] || '';
    if (!IMAGE.test(name)) continue;
    const k = stem(name);
    if (!index.has(k)) index.set(k, []);
    index.get(k).push({ ...f, name, dirs: steps.slice(0, -1) });
  }
  for (const list of index.values()) list.sort((a, b) => a.path.localeCompare(b.path));
  return index;
}

/** How many steps the two folder lists agree on, counted from the end (the file's own folder first). */
export function tailAgreement(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && fold(a[a.length - 1 - n]) === fold(b[b.length - 1 - n])) n++;
  return n;
}

/** Find the file of each row. Returns { photos, total, found, web, missing, several, notShown }:
 *  each photo is the row plus { how: 'found' | 'web' | 'missing' | 'no file', file (the index entry), several: n }.
 *  See the top of this file for the rule. A candidate with the same extension is preferred to one with another. */
export function matchPhotos(rows, index) {
  const photos = [], count = { total: rows.length, found: 0, web: 0, missing: 0, several: 0, notShown: 0 };
  for (const r of rows) {
    if (r.url) { photos.push({ ...r, how: 'web', file: null }); count.web++; continue; }
    if (!r.name) { photos.push({ ...r, how: 'no file', file: null }); count.missing++; continue; }
    const all = index.get(stem(r.name)) || [];
    if (!all.length) { photos.push({ ...r, how: 'missing', file: null }); count.missing++; continue; }
    const sameExt = all.filter(f => fold(f.name) === fold(r.name)), cands = sameExt.length ? sameExt : all;
    let best = [], top = -1;
    for (const f of cands) { const a = tailAgreement(r.dirs, f.dirs); if (a > top) { top = a; best = [f]; } else if (a === top) best.push(f); }
    const several = best.length > 1 ? best.length : 0;
    if (several) count.several++;
    if (!SHOWN.test(best[0].name)) count.notShown++;
    photos.push({ ...r, how: 'found', file: best[0], several });
    count.found++;
  }
  return { photos, ...count };
}

/** The photos of a context and / or a find. want: { trench, context, find }. A register row with no trench
 *  ('/61') matches that number in any trench; a row with a trench matches only that trench. */
export function photosOf(photos, want = {}) {
  const ctx = want.context != null && String(want.context).trim() !== '' ? contextKey(want.trench, want.context) : null;
  const loose = ctx ? `/${ctx.split('/')[1]}` : null;
  const find = want.find != null && String(want.find).trim() !== '' ? normKey(want.find) : null;
  return (photos || []).filter(p => (ctx && (p.contexts.includes(ctx) || p.contexts.includes(loose))) || (find && p.finds.includes(find)));
}

/** One sentence on a register, for the linking dialog: what was found and what was not. */
export function describeMatch(m, tableName) {
  if (!m.total) return `${tableName} has no rows.`;
  const bits = [`${m.found.toLocaleString()} of ${(m.total - m.web).toLocaleString()} photos found`];
  if (m.web) bits.push(`${m.web.toLocaleString()} are web addresses`);
  if (m.missing) bits.push(`${m.missing.toLocaleString()} not found`);
  if (m.several) bits.push(`${m.several.toLocaleString()} have a name that several files share (the first was taken)`);
  if (m.notShown) bits.push(`${m.notShown.toLocaleString()} are in a format a browser cannot show (TIFF, HEIC, raw)`);
  const linked = m.photos.filter(p => p.contexts.length || p.finds.length).length;
  bits.push(linked === m.total ? 'every row names a context or a find' : `${(m.total - linked).toLocaleString()} rows name no context and no find`);
  return `${tableName}: ${bits.join('; ')}.`;
}
