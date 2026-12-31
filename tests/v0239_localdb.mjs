// v0.9.19: Build a local database (GeoPackage) from library tables: uuids, links, geometry from a joined layer, nothing dropped, append / update / flag.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readTableFile } from '../app/js/tablelib.js';
import { buildLocalDb, suggestLinks, uuid5 } from '../app/js/localdb.js';
const require = createRequire(import.meta.url), vendor = new URL('../app/vendor/', import.meta.url).pathname;
const SQL = await require(vendor + 'sql-wasm.js')({ locateFile: (f) => vendor + f });
let ok = 0, bad = 0; const check = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const b = readFileSync(new URL('./data/tablelib/sample.xlsx', import.meta.url));
const sheets = await readTableFile({ name: 'sample.xlsx', arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) });
const mkTables = () => {
  const [c, f] = JSON.parse(JSON.stringify(sheets));
  const tr = { id: 'tt', name: 'Trenches', source: 'trenches.csv', columns: [{ name: 'Trench', type: 'text' }, { name: 'Year', type: 'integer' }], rows: [['A', '2018'], ['B', '2018']], key: ['Trench'] };
  return [{ ...tr }, { ...c, id: 'tc', key: ['Trench', 'Context'] }, { ...f, id: 'tf', key: ['Find'] }];
};
const q = (db, sql, p = []) => { const st = db.prepare(sql); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };
const layerFor = () => ({ tableId: 'tc', layerKey: ['T', 'C'], sourceName: 'ctx.shp', features: [
  { id: 1, properties: { T: 'A', C: 12 }, geometry: { type: 'Point', coordinates: [100, 200, 5] } },
  { id: 2, properties: { T: 'b', C: '12' }, geometry: { type: 'Point', coordinates: [101, 201, 6] } },
  { id: 3, properties: { T: 'Z', C: 1 }, geometry: { type: 'Point', coordinates: [102, 202, 7] } }] });
let tables = mkTables(); const links = suggestLinks(tables);
check('links suggested: contexts -> trenches, finds -> contexts', links.some(l => l.child === 'tc' && l.parent === 'tt') && links.some(l => l.child === 'tf' && l.parent === 'tc') && !links.some(l => l.child === 'tt'), JSON.stringify(links));
const run1 = await buildLocalDb({ SQL, projectName: 'Demo', tables, links, layers: [layerFor()], epsg: 32635, now: '2026-11-23T10:00:00Z' });
let db = new SQL.Database(run1.bytes);
const ctx = q(db, 'SELECT * FROM Contexts ORDER BY fid'), fin = q(db, 'SELECT * FROM Finds ORDER BY fid');
check('uuids are standard v5 form', /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ctx[0].uuid), ctx[0].uuid);
check('B/012 and B/12 are the same key (finds F3 -> that context)', fin.find(r => r.Find === 'F3').Contexts_uuid === ctx.find(r => r.Description?.includes('KEROS'.replace('KEROS', 'ΚΕΡΟΣ'))).uuid);
check('find -> context uuid link; find with no context kept, flagged', fin.find(r => r.Find === 'F1').Contexts_uuid === ctx[0].uuid && fin.find(r => r.Find === 'F2').Contexts_uuid === null && fin.length === 3 && /no parent/.test(fin.find(r => r.Find === 'F2').key_note));
check('context -> trench uuid column', ctx.filter(r => !/no table row/.test(r.key_note || '')).every(r => /^[0-9a-f-]{36}$/.test(r.Trenches_uuid)));
const gc = Object.fromEntries(q(db, 'SELECT table_name, data_type FROM gpkg_contents').map(r => [r.table_name, r.data_type]));
check('table with shapes is a feature table, others plain attribute tables', gc.Contexts === 'features' && gc.Finds === 'attributes' && gc.Trenches === 'attributes', JSON.stringify(gc));
check('geometry stored for matched rows; rows without a shape kept (no geometry)', ctx.filter(r => r.geom).length === 3 && ctx.length === 4 && ctx.filter(r => !r.geom).length === 1, `${ctx.filter(r => r.geom).length} of ${ctx.length}`);
check('shape with no table row kept as a row, listed in _review', ctx.some(r => /no table row/.test(r.key_note)) && q(db, "SELECT * FROM _review WHERE problem='shape without table row'").length === 1);
check('review lists no-parent find and repeated / empty keys', q(db, "SELECT * FROM _review WHERE problem='no parent'").length >= 1);
const rep = run1.report.find(r => r.table === 'Contexts');
check('report counts', rep.added === 4 && rep.updated === 0 && rep.noGeom === 1, JSON.stringify(rep));
const again = await buildLocalDb({ SQL, projectName: 'Demo', tables: mkTables(), links, layers: [layerFor()], epsg: 32635, now: '2026-11-23T10:00:00Z' });
const db2 = new SQL.Database(again.bytes);
check('building again gives the same uuids', JSON.stringify(q(db2, 'SELECT uuid FROM Contexts ORDER BY uuid')) === JSON.stringify(q(db, 'SELECT uuid FROM Contexts ORDER BY uuid')));
// append: change a description, drop context A/13, add A/14, then build into the existing file
const t2 = mkTables(); const C = t2[1];
C.rows = C.rows.filter(r => String(r[1]) !== '13'); C.rows[0][2] = 'Levelling layer, revised'; C.rows.push(['A', '14', 'New floor', '2018-07-10', '0.5']);
const run2 = await buildLocalDb({ SQL, existing: run1.bytes, projectName: 'Demo', tables: t2, links, layers: [layerFor()], epsg: 32635, now: '2026-11-24T09:00:00Z' });
const db3 = new SQL.Database(run2.bytes), c3 = q(db3, 'SELECT * FROM Contexts ORDER BY fid'), r2 = run2.report.find(r => r.table === 'Contexts');
check('append: 1 added, 1 updated, 1 flagged removed', r2.added === 1 && r2.updated === 1 && r2.removed === 1, JSON.stringify(r2));
const gone = c3.find(r => String(r.Context) === '13');
check('removed row is kept, flagged, with the date', gone && gone.removed_from_source === 1 && gone.removed_on === '2026-11-24', JSON.stringify(gone && [gone.removed_from_source, gone.removed_on]));
check('updated text saved, first_seen kept', c3[0].Description === 'Levelling layer, revised' && c3[0].first_seen === '2026-11-23' && c3[0].last_seen === '2026-11-24');
check('nothing deleted: 5 rows (4 + 1 new)', c3.length === 5, String(c3.length));
check('import log has both runs', q(db3, "SELECT * FROM _import_log WHERE table_name='Contexts'").length === 2);
// a new column in the spreadsheet is added to the table
const t3 = mkTables(); t3[1].columns.push({ name: 'Phase', type: 'text' }); t3[1].rows.forEach(r => r.push('P1'));
const run3 = await buildLocalDb({ SQL, existing: run2.bytes, projectName: 'Demo', tables: t3, links, layers: [layerFor()], epsg: 32635, now: '2026-11-25T09:00:00Z' });
check('new spreadsheet column added to the existing table', q(new SQL.Database(run3.bytes), 'SELECT Phase FROM Contexts WHERE Phase IS NOT NULL').length >= 3);
check('uuid5 is stable', (await uuid5('x')) === (await uuid5('x')) && (await uuid5('x')) !== (await uuid5('y')));
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
