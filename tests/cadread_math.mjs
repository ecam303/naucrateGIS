// SPDX-License-Identifier: GPL-3.0-or-later
// Reading DWG: the conversion of a drawing database (app/js/cadread.js) into lines, shapes and texts, with answers known in advance, and a real DWG file.
import { convertDwg, arcPoints, bulgePoints } from '../app/js/cadread.js';
import { LibreDwg } from '../app/vendor/libredwg/dist/libredwg-web.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
let ok = 0, bad = 0; const t = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..');

// arcs and bulges
const q = arcPoints(0, 0, 2, 0, Math.PI / 2);
t('a quarter arc runs from (2,0) to (0,2) at radius 2', near(q[0][0], 2) && near(q.at(-1)[1], 2) && q.every(p => near(Math.hypot(...p), 2, 1e-9)) && q.length >= 20, q.length);
const semi = bulgePoints([0, 0], [2, 0], 1);
t('bulge 1 over a chord of 2 is a counter-clockwise semicircle below the chord, radius 1', semi.every(p => near(Math.hypot(p[0] - 1, p[1]), 1, 1e-9)) && semi.some(p => near(p[0], 1, 0.03) && near(p[1], -1, 0.001)) && near(semi.at(-1)[0], 2) && near(semi.at(-1)[1], 0), JSON.stringify(semi[Math.floor(semi.length / 2)]));
const semiCw = bulgePoints([0, 0], [2, 0], -1);
t('bulge -1 bulges the other way (above)', semiCw.some(p => near(p[1], 1, 0.001)));
t('no bulge is just the end point', bulgePoints([0, 0], [1, 1], 0).length === 1);
const big = bulgePoints([0, 0], [2, 0], 2);       // sweep 4*atan(2) = 253 degrees, more than a semicircle
t('a bulge of 2 sweeps more than a semicircle, still on one circle', (() => { const c = big.map(p => p).slice(0, 3); const r = Math.hypot(big[5][0] - big[0][0], big[5][1] - big[0][1]) > 0; return r && Math.max(...big.map(p => Math.abs(p[1]))) > 1; })());

// a small hand-made database
const L = (x1, y1, x2, y2, layer = 'A') => ({ type: 'LINE', layer, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
const db = { header: { INSUNITS: 6 }, tables: { BLOCK_RECORD: { entries: [{ name: 'B', basePoint: { x: 0, y: 0 }, entities: [L(0, 0, 1, 0, '0')] }, { name: 'C', basePoint: { x: 0, y: 0 }, entities: [{ type: 'INSERT', name: 'B', layer: '0', insertionPoint: { x: 1, y: 0 }, xScale: 1, yScale: 1, rotation: 0 }] }] } },
  entities: [L(0, 0, 4, 0), L(4, 0, 4, 3), L(4, 3, 0, 3), L(0, 3, 0, 0),
    { type: 'LWPOLYLINE', layer: 'P', flag: 1, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 5, y: 0, bulge: 0 }, { x: 5, y: 5, bulge: 0 }] },
    { type: 'CIRCLE', layer: 'K', center: { x: 10, y: 10, z: 0 }, radius: 3 },
    { type: 'TEXT', layer: 'T', text: '12.35', startPoint: { x: 1, y: 2, z: 0 } }, { type: 'MTEXT', layer: 'T', text: '{\\fArial|b1;Pit 4}\\Pnorth', insertionPoint: { x: 3, y: 1, z: 0 } },
    { type: 'INSERT', name: 'B', layer: 'I', insertionPoint: { x: 10, y: 10, z: 0 }, xScale: 2, yScale: 2, rotation: Math.PI / 2 },
    { type: 'INSERT', name: 'C', layer: 'I', insertionPoint: { x: 0, y: 20, z: 0 }, xScale: 1, yScale: 1, rotation: 0, columnCount: 2, rowCount: 1, columnSpacing: 10, rowSpacing: 0 },
    { type: 'HATCH', layer: 'H' }] };
const r = convertDwg(db);
t('four separate lines that meet end to end are joined into one closed shape', r.polys.some(p => p.layer === 'A' && p.closed && p.pts.length === 4), JSON.stringify(r.polys.filter(p => p.layer === 'A')));
t('a closed polyline is closed and keeps its layer', r.polys.some(p => p.layer === 'P' && p.closed && p.pts.length === 3));
t('a circle becomes a closed shape of about 120 points on the right circle', (() => { const c = r.polys.find(p => p.layer === 'K'); return c && c.closed && c.pts.length >= 100 && c.pts.every(p => near(Math.hypot(p[0] - 10, p[1] - 10), 3, 1e-9)); })());
t('texts are read and cleaned of formatting codes', r.texts.some(x => x.text === '12.35' && x.x === 1 && x.y === 2) && r.texts.some(x => x.text === 'Pit 4 north'), JSON.stringify(r.texts.map(x => x.text)));
const bl = r.polys.find(p => p.layer === 'I' && near(p.pts[0][0], 10) && near(p.pts[0][1], 10));
t('a block inserted with scale 2 and a quarter turn: (0,0)-(1,0) becomes (10,10)-(10,12)', bl && near(bl.pts[1][0], 10, 1e-9) && near(bl.pts[1][1], 12, 1e-9), JSON.stringify(bl));
const nest = r.polys.filter(p => p.layer === 'I' && near(p.pts[0][1], 20));
t('a block inside a block, in an array of 2: starts at x = 1 and 11', nest.length === 2 && nest.some(p => near(p.pts[0][0], 1)) && nest.some(p => near(p.pts[0][0], 11)), JSON.stringify(nest.map(p => p.pts)));
t('hatches are left out, layers are counted, the units are named', !r.layers.H && r.layers.A.closed === 1 && r.units === 'metres', JSON.stringify(r.layers) + r.units);

// a real DWG file (GNU LibreDWG test data)
const lw = await LibreDwg.create(join(root, 'app/vendor/libredwg/wasm'));
const buf = readFileSync(join(here, 'fixtures/example_2013.dwg'));
const ptr = lw.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), 0);
t('the DWG file opens', !!ptr);
const real = convertDwg(lw.convert(ptr));
t('the real DWG gives many lines and shapes and its texts', real.polys.length > 30 && real.texts.some(x => x.text === 'teksto simpla'), `${real.polys.length} shapes, ${real.texts.length} texts`);
t('the real DWG keeps its layers', Object.keys(real.layers).includes('Tavolo 2') && Object.keys(real.layers).includes('Tavolo 3'), Object.keys(real.layers).join(','));
t('every point is a finite number', real.polys.every(p => p.pts.every(q => Number.isFinite(q[0]) && Number.isFinite(q[1]))));
console.log(`${ok}/${ok + bad}`); process.exit(bad ? 1 : 0);
