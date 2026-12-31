// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Table library: reads the tables a project keeps in spreadsheets and old databases, so they can be used like database tables.
//   CSV / TSV / TXT   delimiter guessed (comma, semicolon, tab, pipe); quoted fields with commas and line breaks; text encoding guessed
//                     (UTF-8, UTF-16, Greek Windows-1253, Western Windows-1252)
//   Excel .xlsx       every sheet is a table; shared strings, inline strings, booleans, dates (by the cell's number format); no library needed
//   DBF               dBase / FileMaker / Access exports (the attribute file of a shapefile too)
//   Access .accdb .mdb  its tables, and its saved queries when they are plain selections and joins (accessdb.js; read-only)
//   FileMaker XML     File → Save/Send Records As → XML (the FMPXMLRESULT grammar)
// A table is { name, source, columns: [{ name, type }], rows: [[value, …]] }, type = 'integer' | 'number' | 'date' | 'text'.
// Values are kept as read (a CSV cell "012" stays "012"; keys are matched later with normKey), so nothing is changed by reading.

// ---- text ------------------------------------------------------------------------------------------------------------
export function decodeText(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return new TextDecoder('utf-8').decode(u8.subarray(3));
  if (u8[0] === 0xFF && u8[1] === 0xFE) return new TextDecoder('utf-16le').decode(u8.subarray(2));
  if (u8[0] === 0xFE && u8[1] === 0xFF) return new TextDecoder('utf-16be').decode(u8.subarray(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { /* not UTF-8 */ }
  const greek = new TextDecoder('windows-1253').decode(u8), nonAscii = [...greek].filter(c => c > '\x7f');
  const inGreek = nonAscii.filter(c => /[Ͱ-Ͽἀ-῿]/.test(c)).length;
  return nonAscii.length && inGreek / nonAscii.length > 0.6 ? greek : new TextDecoder('windows-1252').decode(u8);
}

/** Rows of cells from delimited text. */
export function parseDelimited(text, delimiter = null) {
  text = String(text).replace(/^﻿/, '');
  const head = text.split(/\r?\n/).slice(0, 8).filter(l => l.trim());
  const count = (l, d) => { let n = 0, q = false; for (const c of l) { if (c === '"') q = !q; else if (c === d && !q) n++; } return n; };
  const d = delimiter || [',', ';', '\t', '|'].map(x => [x, head.length ? Math.min(...head.map(l => count(l, x))) : 0]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cur = '', q = false, i = 0;
  const endRow = () => { row.push(cur); cur = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = []; };
  while (i < text.length) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"' && cur === '') q = true;
    else if (c === d) { row.push(cur); cur = ''; }
    else if (c === '\n') endRow();
    else if (c === '\r') { if (text[i + 1] === '\n') i++; endRow(); }
    else cur += c;
    i++;
  }
  if (cur !== '' || row.length) endRow();
  return rows;
}

// ---- Excel -----------------------------------------------------------------------------------------------------------
async function inflateRaw(u8) {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([u8]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}
/** Entries of a zip file: name -> () => Promise<Uint8Array>. */
export function zipEntries(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let e = u8.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip / Excel file');
  const n = v.getUint16(e + 10, true); let p = v.getUint32(e + 16, true); const out = new Map();
  for (let k = 0; k < n; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true), nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen));
    out.set(name, async () => {
      const lo = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true), data = u8.subarray(lo, lo + csize);
      return method === 0 ? data : inflateRaw(data);
    });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}
const xmlText = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const colIndex = (ref) => { let n = 0; for (const c of ref.replace(/[0-9]/g, '')) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
const BUILTIN_DATE_FMTS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const serialToISO = (x) => { const ms = Math.round((x - 25569) * 86400000), d = new Date(ms); const iso = d.toISOString(); return Math.abs(x % 1) < 1e-9 ? iso.slice(0, 10) : iso.slice(0, 19).replace('T', ' '); };

export async function readXlsx(bytes, fileName = 'workbook.xlsx') {
  const z = zipEntries(bytes), get = async (n) => z.has(n) ? new TextDecoder().decode(await z.get(n)()) : null;
  const wb = await get('xl/workbook.xml'); if (!wb) throw new Error('no workbook in this Excel file');
  const rels = await get('xl/_rels/workbook.xml.rels') || '';
  const target = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map(m => [/Id="([^"]*)"/.exec(m[0])?.[1], /Target="([^"]*)"/.exec(m[0])?.[1]]));
  const shared = [];
  const sst = await get('xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(xmlText([...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')));
  const styles = await get('xl/styles.xml') || '';
  const customDate = new Set([...styles.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)].filter(m => /[dmyh]/i.test(m[2].replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''))).map(m => +m[1]));
  const xfs = (/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] || '').match(/<xf\b[^>]*?(\/>|>)/g) || [];
  const isDateStyle = xfs.map(x => { const id = +(/numFmtId="(\d+)"/.exec(x)?.[1] || 0); return BUILTIN_DATE_FMTS.has(id) || customDate.has(id); });
  const tables = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = xmlText(/name="([^"]*)"/.exec(m[0])?.[1] || 'Sheet'), rid = /r:id="([^"]*)"/.exec(m[0])?.[1];
    let path = target.get(rid) || ''; path = path.startsWith('/') ? path.slice(1) : 'xl/' + path;
    const xml = await get(path); if (!xml) continue;
    const rows = [];
    for (const r of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const rn = +(/\br="(\d+)"/.exec(r[0])?.[1] || rows.length + 1) - 1, cells = [];
      for (const c of (r[1] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attr = c[1], ref = /\br="([A-Z]+)\d+"/.exec(attr)?.[1], t = /\bt="([^"]*)"/.exec(attr)?.[1], s = +(/\bs="(\d+)"/.exec(attr)?.[1] || 0), inner = c[2] || '';
        const val = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        let out = '';
        if (t === 'inlineStr') out = xmlText([...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(''));
        else if (val === undefined) out = '';
        else if (t === 's') out = shared[+val] ?? '';
        else if (t === 'str' || t === 'e') out = xmlText(val);
        else if (t === 'b') out = val === '1' ? 'TRUE' : 'FALSE';
        else out = isDateStyle[s] ? serialToISO(+val) : (Number.isFinite(+val) ? String(+val) : xmlText(val));
        if (ref) cells[colIndex(ref)] = out;
      }
      rows[rn] = Array.from(cells, v => v ?? '');
    }
    tables.push(tableFromRows(Array.from(rows, r => r || []), name, `${fileName} › ${name}`));
  }
  return tables;
}

// ---- DBF and FileMaker XML -------------------------------------------------------------------------------------------
export function readDbf(bytes, encoding = null, name = 'table') {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const n = v.getUint32(4, true), hlen = v.getUint16(8, true), rlen = v.getUint16(10, true);
  const dec = new TextDecoder(encoding || ((u8[29] === 0xA1 || u8[29] === 0x6A) ? 'windows-1253' : u8[29] === 0x03 ? 'windows-1252' : 'utf-8'));
  const fields = []; let p = 32;
  while (p < hlen - 1 && u8[p] !== 0x0D) { fields.push({ name: dec.decode(u8.subarray(p, p + 11)).replace(/\0.*$/, ''), type: String.fromCharCode(u8[p + 11]), len: u8[p + 16] }); p += 32; }
  const rows = [hlen && fields.map(f => f.name)];
  for (let r = 0; r < n; r++) {
    const o = hlen + r * rlen; if (u8[o] === 0x2A) continue;                     // deleted record
    let q = o + 1; const row = [];
    for (const f of fields) {
      let s = dec.decode(u8.subarray(q, q + f.len)).trim(); q += f.len;
      if (f.type === 'D' && /^\d{8}$/.test(s)) s = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
      if (f.type === 'L') s = /^[TtYy]$/.test(s) ? 'TRUE' : /^[FfNn]$/.test(s) ? 'FALSE' : '';
      row.push(s);
    }
    rows.push(row);
  }
  return tableFromRows(rows, name, name);
}
export function readFmpXml(text, name = 'FileMaker export') {
  const cols = [...text.matchAll(/<FIELD\b[^>]*\bNAME="([^"]*)"/g)].map(m => xmlText(m[1]));
  const rows = [cols];
  for (const r of text.matchAll(/<ROW\b[^>]*>([\s\S]*?)<\/ROW>/g)) {
    const cells = [...r[1].matchAll(/<COL\b[^>]*>([\s\S]*?)<\/COL>/g)].map(c => xmlText([...c[1].matchAll(/<DATA\b[^>]*>([\s\S]*?)<\/DATA>/g)].map(d => d[1]).join('\n')));
    rows.push(cells);
  }
  return tableFromRows(rows, name, name);
}

// ---- tables ----------------------------------------------------------------------------------------------------------
/** First non-empty row = header (blank / repeated names made unique), the rest = data; column types guessed; empty trailing rows / columns dropped. */
export function tableFromRows(rows, name = 'table', source = '') {
  rows = rows.filter(r => r && r.some(c => String(c ?? '').trim() !== ''));
  const header = rows[0] || [], width = Math.max(header.length, ...rows.map(r => r.length), 0);
  const seen = new Map(), names = [];
  for (let i = 0; i < width; i++) {
    let h = String(header[i] ?? '').trim() || `column_${i + 1}`; const k = h.toLowerCase();
    if (seen.has(k)) { seen.set(k, seen.get(k) + 1); h = `${h}_${seen.get(k)}`; } else seen.set(k, 1);
    names.push(h);
  }
  const data = rows.slice(1).map(r => Array.from({ length: width }, (_, i) => { const v = r[i]; return typeof v === 'string' ? v.trim() : (v ?? ''); }));
  const keep = names.map((_, i) => data.some(r => r[i] !== '') || String(header[i] ?? '').trim() !== '');
  const cols = names.map((n, i) => ({ name: n, type: guessType(data.map(r => r[i])) })).filter((_, i) => keep[i]);
  return { name, source, columns: cols, rows: data.map(r => r.filter((_, i) => keep[i])) };
}
export function guessType(values) {
  const v = values.filter(x => x !== '' && x !== null && x !== undefined).slice(0, 2000);
  if (!v.length) return 'text';
  if (v.every(x => /^-?\d+$/.test(String(x)) && !/^0\d/.test(String(x)))) return 'integer';
  if (v.every(x => /^-?\d*[.,]?\d+(e[+-]?\d+)?$/i.test(String(x)) && !/^0\d/.test(String(x)))) return 'number';
  if (v.every(x => /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/.test(String(x)) || /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(String(x)))) return 'date';
  return 'text';
}
/** A key made comparable between tables: trimmed, case-folded, "012" = "12" = "12.0" for numbers. */
export function normKey(v) {
  let s = String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (/^0*\d+(\.0+)?$/.test(s)) s = String(parseInt(s, 10));
  return s;
}

/** Tables from one file chosen by the user ({ name, arrayBuffer() }): .csv .tsv .txt .xlsx .dbf .xml (FileMaker) .accdb .mdb (Access).
 *  The list may carry `.notes` (texts for the user: what was left out, and why). */
export async function readTableFile(file) {
  const base = file.name.replace(/\.[^.]+$/, ''), ext = (file.name.match(/\.([^.]+)$/)?.[1] || '').toLowerCase(), bytes = new Uint8Array(await file.arrayBuffer());
  if (ext === 'xlsx' || ext === 'xlsm') return readXlsx(bytes, file.name);
  if (ext === 'xls') throw new Error('old Excel (.xls) files cannot be read: in Excel use Save As → Excel Workbook (.xlsx) or CSV');
  if (ext === 'dbf') return [readDbf(bytes, null, base)];
  if (ext === 'xml') { const t = decodeText(bytes); if (!/<FMPXMLRESULT/.test(t)) throw new Error('this XML is not a FileMaker export (FMPXMLRESULT)'); return [readFmpXml(t, base)]; }
  // Microsoft Access: read with the mdb-reader library, which is only loaded now (accessdb.js). The user ticks which
  // tables and saved queries to bring in; what was left out or could not be run rides on the list as `.notes`.
  if (ext === 'accdb' || ext === 'mdb') { const { readAccessFile } = await import('./accessdb.js'); return readAccessFile(file, bytes); }
  if (ext === 'fmp12' || ext === 'fp7') throw new Error('FileMaker files cannot be read from outside FileMaker: use File → Save/Send Records As → Excel, CSV or XML');
  const t = tableFromRows(parseDelimited(decodeText(bytes), ext === 'tsv' ? '\t' : null), base, file.name);
  return [t];
}
