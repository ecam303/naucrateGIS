// SPDX-License-Identifier: GPL-3.0-or-later
// Archive package (app/js/archivepack.js): the files, the CSV and WKT text, the data dictionary, the README and the checksums.
import { buildArchive, toCsv, csvCell, wkt, describeColumn, safeFile } from '../app/js/archivepack.js';
import { createHash } from 'node:crypto';
let bad = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); if (!c) bad++; };
const text = (f) => new TextDecoder().decode(f.data);

ok('a CSV cell with a comma, a quote or a line break is quoted, quotes doubled (RFC 4180)', csvCell('a,b') === '"a,b"' && csvCell('say "hi"') === '"say ""hi"""' && csvCell('x\ny') === '"x\ny"' && csvCell(12.5) === '12.5' && csvCell(null) === '');
ok('CSV text starts with a byte-order mark and ends each row with CRLF', toCsv([['a', 'b'], [1, 2]]) === '﻿a,b\r\n1,2\r\n');
ok('WKT keeps the height when there is one', wkt({ type: 'Point', coordinates: [1, 2, 3] }) === 'POINT Z (1 2 3)' && wkt({ type: 'Point', coordinates: [1, 2] }) === 'POINT (1 2)');
ok('WKT of a polygon with a hole and of a multi-part line', wkt({ type: 'Polygon', coordinates: [[[0, 0], [4, 0], [4, 4], [0, 0]], [[1, 1], [2, 1], [2, 2], [1, 1]]] }) === 'POLYGON ((0 0, 4 0, 4 4, 0 0), (1 1, 2 1, 2 2, 1 1))'
  && wkt({ type: 'MultiLineString', coordinates: [[[0, 0, 1], [1, 1, 1]], [[2, 2, 1], [3, 3, 1]]] }) === 'MULTILINESTRING Z ((0 0 1, 1 1 1), (2 2 1, 3 3 1))');
const d = describeColumn(['12', '7', '', null, '12']);
ok('a column is described from its values: whole numbers, 3 of 5 filled, 2 different', d.kind === 'whole number' && d.filled === 3 && d.of === 5 && d.distinct === 2 && d.example === '12', JSON.stringify(d));
ok('decimal commas count as numbers; dates and text are told apart', describeColumn(['1,5', '2.25']).kind === 'number' && describeColumn(['2026-07-01', '2026-07-02 10:30']).kind === 'date' && describeColumn(['a', '1']).kind === 'text' && describeColumn(['', null]).kind === 'empty');
ok('file names are made safe', safeFile('Pottery counts (2008)/final') === 'Pottery_counts_2008_final' && safeFile('') === 'unnamed');

const pack = await buildArchive({
  name: 'Tell Example', version: '0.9.38', date: '2026-12-07T10:00:00Z', author: 'R. Campbell', licence: 'CC BY 4.0', crs: { epsg: 32635, name: 'WGS 84 / UTM zone 35N' }, heights: 'metres above sea level (EGM2008 geoid).',
  naming: 'folder "34b35a" = closing surface of context 34 and opening of 35; the model is linked to 35.',
  projectJson: { name: 'Tell Example', crs: 32635, queries: [] },
  layers: [{ name: 'Annotations', source: 'drawn in the viewer', features: [{ type: 'Feature', id: 1, properties: { title: 'Burnt, patch', author: 'RC', _fid: 1 }, geometry: { type: 'Point', coordinates: [500000.5, 4100000.25, 12.4] } }] },
           { name: 'Annotations', features: [{ type: 'Feature', id: 7, properties: { n: 3 }, geometry: { type: 'Point', coordinates: [1, 2] } }] }, { name: 'empty layer', features: [] }],
  tables: [{ name: 'Pottery counts', columns: [{ name: 'Context' }, { name: 'Fabric' }, { name: 'Sherds' }], rows: [['66', 'Marble ware', '12'], ['67', 'Talc ware', '']] }],
  models: [{ path: 'TrenchP/34b35a/model.obj', name: 'model', trench: 'P', context: '35', linked: 'from the folder name', triangles: 120000, bytes: 5000000, aligned: true, cuts: 2, offset: [0, 0, 15.244], shown: true }],
  changelog: [{ at: '2026-12-01T09:00:00Z', by: 'RC', action: 'alignment applied', detail: 'TrenchP/34b35a/model.obj' }],
  links: [{ table: 'Pottery counts', kind: 'find', roles: { context: 'Context', category: 'Fabric', count: 'Sherds', weight: null } }],
  extraFiles: [{ name: 'layers/layers.gpkg', data: new Uint8Array([1, 2, 3]), about: 'Every layer in one GeoPackage.' }], notes: ['Trench C was recorded on a local grid in 2016-18.'],
});
const names = pack.files.map(f => f.name);
ok('the package holds the README first and the checksums last', names[0] === 'README.txt' && names.at(-1) === 'checksums.sha256', names.join(' '));
ok('…the project file, a CSV per layer and per table, the model list, the change log, the links, the dictionary and the extra files', ['project/project.3dgis.json', 'layers/Annotations.csv', 'layers/Annotations_2.csv', 'tables/Pottery_counts.csv', 'models.csv', 'changelog.csv', 'linked_data.csv', 'data_dictionary.csv', 'layers/layers.gpkg'].every(n => names.includes(n)), names.join(' '));
ok('two layers with one name get two files; a layer without shapes gets none', names.filter(n => /Annotations/.test(n)).length === 2 && !names.some(n => /empty_layer/.test(n)));
const lay = text(pack.files.find(f => f.name === 'layers/Annotations.csv'));
ok('a layer CSV has the attributes (hidden _ columns left out) and the geometry as WKT with its height', lay.includes('id,title,author,geometry_wkt') && lay.includes('1,"Burnt, patch",RC,POINT Z (500000.5 4100000.25 12.4)') && !lay.includes('_fid'), lay);
const dict = text(pack.files.find(f => f.name === 'data_dictionary.csv'));
ok('the dictionary describes each column, with the role a linked column plays', /tables\/Pottery_counts\.csv,Sherds,whole number,1,2,1,12,find: count,/.test(dict) && /tables\/Pottery_counts\.csv,Context,whole number,2,2,2,66,find: context,/.test(dict) && dict.includes('layers/Annotations.csv,geometry_wkt,geometry (WKT)'), dict.slice(0, 600));
const mod = text(pack.files.find(f => f.name === 'models.csv'));
ok('the model list says where the file is, its trench and context, and that it was aligned and cut', mod.includes('TrenchP/34b35a/model.obj,model,P,35,from the folder name,120000,5000000,yes,2,0 0 15.244,yes'), mod);
ok('the README names the grid, the heights, the naming rule, the licence, the version and every file', ['EPSG:32635 (WGS 84 / UTM zone 35N)', 'EGM2008', '34b35a', 'CC BY 4.0', 'Naucrate GIS 0.9.38', 'R. Campbell', 'models.csv', 'layers/layers.gpkg', 'checksums.sha256', 'Trench C was recorded on a local grid', 'not in this package'].every(t => pack.readme.includes(t)), pack.readme.slice(0, 300));
const sums = text(pack.files.at(-1)).trim().split('\n');
ok('there is a checksum for every other file', sums.length === pack.files.length - 1 && sums.every(l => /^[0-9a-f]{64}  \S/.test(l)));
ok('the checksums are right (SHA-256, the form sha256sum -c reads)', pack.files.slice(0, -1).every(f => sums.includes(`${createHash('sha256').update(f.data).digest('hex')}  ${f.name}`)));
ok('the summary counts what went in', pack.summary.layers === 2 && pack.summary.tables === 1 && pack.summary.models === 1 && pack.summary.changes === 1, JSON.stringify(pack.summary));
const bare = await buildArchive({ name: 'Empty' });
ok('a project with nothing in it still gives a README, a dictionary and checksums', bare.files.map(f => f.name).join() === 'README.txt,data_dictionary.csv,checksums.sha256' && bare.readme.includes('no 3D models') && bare.readme.includes('state the licence'));
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
