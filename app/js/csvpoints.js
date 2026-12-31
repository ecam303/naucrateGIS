// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Points from a CSV / TXT file for Project → Shapes: the user chooses which columns hold
// X (easting), Y (northing) and, optionally, Z and a label; every column is kept as an attribute.
//
// Reading: the delimiter (comma, semicolon, tab or space) is guessed from the first lines;
// quoted fields ("a, b") and a decimal comma (4083300,25) are handled; a first line that is not
// numeric in the chosen X / Y columns is taken to be the header. Column guesses come from the
// header names (E / X / easting, N / Y / northing, Z / H / elevation, name / id / label).
//
// Coordinates: assumed to be in the project CRS, or in the CRS chosen (UTM, Greek Grid, or
// longitude / latitude), in which case they are projected into the project CRS.

import { crsFromEpsg, projectPoint, projectGeographic, gridToGrid } from './proj.js';

export function parseCSV(text) {
  text = String(text).replace(/^﻿/, '');
  const lines = text.split(/\r?\n/).filter(l => l.trim() !== '' && !/^\s*#/.test(l));
  if (!lines.length) throw new Error('the file is empty');
  const sample = lines.slice(0, 5);
  const count = (l, ch) => (l.match(new RegExp(ch === '\t' ? '\t' : `\\${ch}`, 'g')) || []).length;
  const delim = [',', ';', '\t', ' '].map(d => [d, Math.min(...sample.map(l => count(l.trim(), d)))]).sort((a, b) => b[1] - a[1])[0];
  const d = delim[1] > 0 ? delim[0] : (sample.some(l => /\s/.test(l.trim())) ? ' ' : ',');
  const split = (line) => {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === d && !(d === ' ' && cur === '' && out.length && false)) { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return (d === ' ' ? out.filter((v, i) => v !== '' || i === 0) : out).map(v => v.trim());
  };
  const rows = lines.map(split);
  const num = (v) => { const n = Number(String(v).replace(',', '.')); return String(v).trim() !== '' && Number.isFinite(n) ? n : NaN; };
  const width = Math.max(...rows.map(r => r.length));
  // header: the first row, when most of its cells are not numbers
  const first = rows[0], isHeader = first.filter(v => isNaN(num(v))).length > first.length / 2;
  const header = isHeader ? first.map((h, i) => h || `column ${i + 1}`) : Array.from({ length: width }, (_, i) => `column ${i + 1}`);
  const body = isHeader ? rows.slice(1) : rows;
  const low = header.map(h => h.toLowerCase());
  const find = (re) => { const i = low.findIndex(h => re.test(h)); return i < 0 ? -1 : i; };
  const guess = {
    x: find(/^(e|x|east|easting|lon|long|longitude)$|^x[_ ]|easting/), y: find(/^(n|y|north|northing|lat|latitude)$|^y[_ ]|northing/),
    z: find(/^(z|h|elev|elevation|height|alt|altitude)$|elev|height/), label: find(/^(name|id|label|point|pt|target|no|number|identifier)$|name|label/),
  };
  if (!isHeader && width >= 3) {                           // no header: PNEZ / PENZ / ENZ: the larger horizontal value is the northing
    const a = body.slice(0, 20).map(r => [num(r[width >= 4 ? 1 : 0]), num(r[width >= 4 ? 2 : 1])]).filter(p => !isNaN(p[0]) && !isNaN(p[1]));
    const off = width >= 4 ? 1 : 0, nFirst = a.length && a.every(p => p[0] > p[1]);
    Object.assign(guess, { label: width >= 4 ? 0 : -1, x: nFirst ? off + 1 : off, y: nFirst ? off : off + 1, z: off + 2 });
  }
  return { delim: d, header, rows: body, hasHeader: isHeader, guess, num };
}

/** cols: { x, y, z (-1 none), label (-1 none) }; srcEpsg: 0 = the project CRS. Returns { features, hasZ, fields, notes, skipped }. */
export function pointsFromRows(parsed, cols, srcEpsg, projectCrs = 32635) {
  const { header, rows, num } = parsed, notes = [];
  let toProject = null;
  if (srcEpsg && +srcEpsg !== +projectCrs) {
    const dst = crsFromEpsg(projectCrs);
    if (!dst) notes.push(`The project CRS (EPSG:${projectCrs}) is not one the viewer can convert to: used as it is.`);
    else if (+srcEpsg === 4326) { toProject = (x, y) => projectGeographic(dst, x, y); notes.push(`Projected from longitude / latitude into EPSG:${projectCrs}.`); }
    else {
      const src = crsFromEpsg(srcEpsg);
      if (src && gridToGrid(src, dst, 500000, 4000000)) { toProject = (x, y) => projectPoint(src, dst, x, y); notes.push(`Projected from EPSG:${srcEpsg} into EPSG:${projectCrs}.`); }
    }
  }
  const features = []; let skipped = 0, hasZ = false;
  rows.forEach((r, i) => {
    let x = num(r[cols.x]), y = num(r[cols.y]);
    if (isNaN(x) || isNaN(y)) { skipped++; return; }
    let z = cols.z >= 0 ? num(r[cols.z]) : 0; if (isNaN(z)) z = 0; if (z) hasZ = true;
    if (toProject) { const p = toProject(x, y); x = p[0]; y = p[1]; }
    const props = {}; header.forEach((h, k) => { const v = r[k]; const n = num(v); props[h] = v === undefined || v === '' ? null : (isNaN(n) ? v : n); });
    props._fid = i + 1;
    features.push({ id: i + 1, properties: props, geometry: { type: 'Point', coordinates: [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000, Math.round(z * 1000) / 1000] } });
  });
  if (skipped) notes.push(`${skipped} row(s) without a number in the X or Y column left out.`);
  return { features, hasZ, fields: [...header, '_fid'], notes, geomType: 'point', labelField: cols.label >= 0 ? header[cols.label] : null };
}
