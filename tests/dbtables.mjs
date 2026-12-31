// SPDX-License-Identifier: GPL-3.0-or-later
// The pure parts of "In the database" (app/js/dbtables.js): types, the search, the size limits, the copy into the table library.
import { libType, describeEntry, filterEntries, toLibraryTable, sizeCheck, addable, copyTable, MAX_CELLS } from '../app/js/dbtables.js';
let pass = 0, fail = 0;
const check = (n, c, i = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const T = [
  { schema: 'prod', table: 'trench', kind: 'table', rows: 4, readable: true, pk: 'uuid', columns: [{ name: 'uuid', type: 'uuid' }, { name: 'geom', type: 'geometry' }], geometry: [{ column: 'geom', type: 'MULTIPOLYGON', srid: 32635 }], layers: [{ name: 'trenches', label: 'Trenches', geom: 'geom', added: false }], used_by: [] },
  { schema: 'newdata', table: 'survey_tracts', kind: 'table', rows: 12, readable: true, pk: 'tract_id', columns: [{ name: 'tract_id', type: 'int4' }, { name: 'walker', type: 'text' }, { name: 'geom', type: 'geometry' }], geometry: [{ column: 'geom', type: 'POLYGON', srid: 32635 }], layers: [], used_by: [] },
  { schema: 'newdata', table: 'soil_chem', kind: 'table', rows: 1, readable: true, pk: null, columns: [{ name: 'sample_no', type: 'text' }, { name: 'ph', type: 'numeric' }], geometry: [], layers: [], used_by: ['Samples'] },
  { schema: 'newdata', table: 'never', kind: 'view', rows: null, readable: false, pk: null, columns: [{ name: 'a', type: 'date' }], geometry: [], layers: [], used_by: [] }];
check('types: whole numbers, decimals, dates, the rest is text', libType('int4') === 'integer' && libType('numeric') === 'number' && libType('timestamptz') === 'date' && libType('uuid') === 'text' && libType(undefined) === 'text');
check('a table in words', describeEntry(T[1]) === 'table · about 12 rows · 3 columns · shapes: polygon', describeEntry(T[1]));
check('one row, one column, never counted', describeEntry(T[3]) === 'view · rows not counted yet · 1 column' && describeEntry(T[2]).includes('about 1 row ·'), describeEntry(T[3]));
check('search finds table names', filterEntries(T, 'tract').map(t => t.table).join() === 'survey_tracts');
check('search finds column names and schema, every word must match', filterEntries(T, 'walker').length === 1 && filterEntries(T, 'newdata ph').map(t => t.table).join() === 'soil_chem' && filterEntries(T, 'newdata zzz').length === 0);
check('show: with shapes / without / not used yet', filterEntries(T, '', 'shapes').length === 2 && filterEntries(T, '', 'plain').length === 2 && filterEntries(T, '', 'unused').map(t => t.table).join() === 'survey_tracts,never');
check('a geometry column that is a layer already is not offered again', addable(T[0]).length === 0 && addable(T[1]).length === 1 && addable(T[2]).length === 0);
const lib = toLibraryTable(T[2], { columns: ['sample_no', 'ph', 'geom_x'], types: { sample_no: 'text', ph: 'numeric', geom: 'geometry' }, rows: [['SC1', '6.5', 12.5], ['SC2', null, 3]] });
check('library table: name, source, column kinds, no nulls', lib.name === 'soil_chem' && lib.source === 'database: newdata.soil_chem' && lib.columns.map(c => c.type).join() === 'text,number,number' && lib.rows[1][1] === '' && lib.db.table === 'soil_chem', JSON.stringify(lib.columns));
check('size: fine, large, too large', sizeCheck(100, 10).ok && !sizeCheck(100, 10).warn && sizeCheck(100000, 5).warn && !sizeCheck(MAX_CELLS, 2).ok);
// copyTable against a pretend server
const calls = [];
const api = { dbTableRows: async (s, t, o) => { calls.push(o); return o.limit === 1 ? { columns: ['sample_no', 'ph'], types: {}, rows: [['SC1', '6.5']], total: 2, estimate: 2, left_out: ['raw'] }
  : { columns: ['sample_no', 'ph'], types: { sample_no: 'text', ph: 'numeric' }, rows: [['SC1', '6.5'], ['SC2', '7.1']], left_out: ['raw'] }; } };
const project = { tables: [] };
const addTables = (p, ts) => { const added = ts.map(t => ({ id: 't1', key: [], ...t })); p.tables.push(...added); return { added, refused: [] }; };
const r = await copyTable({ api, project: () => project, addTables }, T[2]);
check('copy: rows arrive in the project, remembers where they came from, says what was left out', r.ok && project.tables[0].rows.length === 2 && project.tables[0].db.schema === 'newdata' && /Left out: raw/.test(r.text) && calls[1].full === 1, r.text);
project.tables[0].key = ['sample_no', 'gone'];
const r2 = await copyTable({ api, project: () => project, addTables }, T[2], project.tables[0]);
check('update: same table refreshed, a key column that vanished is dropped and said', r2.ok && project.tables.length === 1 && project.tables[0].key.join() === 'sample_no' && /no longer in the table/.test(r2.text), r2.text);
const big = { dbTableRows: async () => ({ columns: ['a', 'b'], types: {}, rows: [], total: 300000, estimate: 300000 }) };
const r3 = await copyTable({ api: big, project: () => project, addTables }, T[2]);
check('copy: more rows than one go allows is refused with the reason', !r3.ok && /at most 200,000/.test(r3.text), r3.text);
const huge = { dbTableRows: async () => ({ columns: Array.from({ length: 40 }, (_, i) => 'c' + i), types: {}, rows: [], total: 150000 }) };
const r4 = await copyTable({ api: huge, project: () => project, addTables }, T[2]);
check('copy: too many cells for the project file is refused', !r4.ok && /too large for the project file/.test(r4.text), r4.text);
console.log(`${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
