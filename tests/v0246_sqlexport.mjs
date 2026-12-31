// v0.9.19: plain SQLite output, appending to it, and the SQL script (SQLite and PostgreSQL flavours) that rebuilds the same database.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readTableFile } from '../app/js/tablelib.js';
import { buildLocalDb, suggestLinks } from '../app/js/localdb.js';
import { toSqlScript } from '../app/js/sqlexport.js';
const require = createRequire(import.meta.url), vendor = new URL('../app/vendor/', import.meta.url).pathname;
const SQL = await require(vendor + 'sql-wasm.js')({ locateFile: (f) => vendor + f });
let ok = 0, bad = 0; const check = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const q = (db, sql, p = []) => { const st = db.prepare(sql); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };
const b = readFileSync(new URL('./data/tablelib/sample.xlsx', import.meta.url));
const sheets = await readTableFile({ name: 'sample.xlsx', arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) });
const mk = () => { const [c, f] = JSON.parse(JSON.stringify(sheets)); return [{ id: 'tt', name: 'Trenches', source: 't.csv', columns: [{ name: 'Trench', type: 'text' }], rows: [['A'], ['B']], key: ['Trench'] }, { ...c, id: 'tc', key: ['Trench', 'Context'] }, { ...f, id: 'tf', key: ['Find'] }]; };
const layer = { tableId: 'tc', layerKey: ['T', 'C'], sourceName: 'x.shp', features: [{ id: 1, properties: { T: 'A', C: 12 }, geometry: { type: 'Point', coordinates: [375000.5, 4083000.25, 17.5] } }, { id: 2, properties: { T: 'A', C: 13 }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } }] };
const tables = mk(), links = suggestLinks(tables);
const r1 = await buildLocalDb({ SQL, format: 'sqlite', projectName: 'Demo', tables, links, layers: [layer], epsg: 32635, now: '2026-11-23T10:00:00Z' });
const db = new SQL.Database(r1.bytes), names = q(db, "SELECT name FROM sqlite_master WHERE type='table'").map(r => r.name);
check('plain SQLite: no GeoPackage tables, has _links and _crs', !names.some(n => n.startsWith('gpkg_')) && names.includes('_links') && names.includes('_crs'), names.join());
const ctx = q(db, 'SELECT * FROM Contexts ORDER BY fid');
check('geometry as WKT text, X / Y / Z for the point', ctx[0].geom_wkt === 'POINT Z (375000.5 4083000.25 17.5)' && ctx[0].geom_x === 375000.5 && ctx[0].geom_z === 17.5, ctx[0].geom_wkt);
check('polygon kept as WKT, no X / Y', /^POLYGON/.test(ctx[1].geom_wkt) && ctx[1].geom_x === null);
check('rows without a shape kept, uuids and links present', ctx.length === 3 && ctx.some(r => !r.geom_wkt) && ctx.every(r => r.uuid) && q(db, 'SELECT * FROM _links').length >= 2);
// append into the plain file, flag removed
const t2 = mk(); t2[1].rows = t2[1].rows.filter(r => String(r[1]) !== '13');
const r2 = await buildLocalDb({ SQL, format: 'sqlite', existing: r1.bytes, projectName: 'Demo', tables: t2, links, layers: [layer], epsg: 32635, now: '2026-11-24T10:00:00Z' });
const c2 = q(new SQL.Database(r2.bytes), 'SELECT * FROM Contexts');
check('appending to a plain SQLite file works; vanished row kept and flagged (its shape stays as a row of its own)', c2.length === 4 && c2.some(r => String(r.Context) === '13' && r.removed_from_source === 1), c2.map(r => r.removed_from_source).join());
let e = ''; try { await buildLocalDb({ SQL, format: 'gpkg', existing: r1.bytes, projectName: 'Demo', tables, links, now: '2026-11-25T10:00:00Z' }); } catch (x) { e = x.message; }
check('mixing a plain file with GeoPackage output is explained', /plain SQLite/.test(e), e.slice(0, 60));
// SQL scripts
const lite = toSqlScript(SQL, r1.bytes, 'sqlite', { epsg: 32635 }), pg = toSqlScript(SQL, r1.bytes, 'postgresql', { epsg: 32635 });
const order = [...pg.text.matchAll(/CREATE TABLE "([^"]+)"/g)].map(m => m[1]);
check('parents are created before children', order.indexOf('trenches') < order.indexOf('contexts') && order.indexOf('contexts') < order.indexOf('finds'), order.join());
check('PostgreSQL flavour: UUID and DOUBLE PRECISION types, foreign keys, optional PostGIS block', /"uuid" UUID NOT NULL UNIQUE/.test(pg.text) && /DOUBLE PRECISION/.test(pg.text) && /FOREIGN KEY \("contexts_uuid"\) REFERENCES "contexts" \("uuid"\)/.test(pg.text) && /ST_GeomFromText\(geom_wkt, 32635\)/.test(pg.text));
check('text with quotes and Greek is escaped, not mangled', /Levelling layer, "compact" & small stones/.test(pg.text) && /ΚΕΡΟΣ/.test(pg.text));
// the SQLite script rebuilds the same data
const copy = new SQL.Database(); copy.exec(lite.text);
check('SQLite script runs and gives the same rows', q(copy, 'SELECT count(*) n FROM Contexts')[0].n === 3 && q(copy, 'SELECT count(*) n FROM Finds')[0].n === 3 && q(copy, 'SELECT uuid FROM Contexts ORDER BY uuid').map(r => r.uuid).join() === q(db, 'SELECT uuid FROM Contexts ORDER BY uuid').map(r => r.uuid).join());
// PostgreSQL really runs it (skipped where no server is available)
let pgRan = 'skipped';
try {
  const dir = mkdtempSync(join(tmpdir(), 'sqlx-')), f = join(dir, 'x.sql'); writeFileSync(f, pg.text);
  const args = ['-h', process.env.PGHOST || '/tmp', '-p', process.env.PGPORT || '5433', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'];
  execFileSync('psql', [...args, '-d', 'postgres', '-c', 'DROP DATABASE IF EXISTS sqlexport_test'], { stdio: 'pipe' });
  execFileSync('psql', [...args, '-d', 'postgres', '-c', 'CREATE DATABASE sqlexport_test'], { stdio: 'pipe' });
  execFileSync('psql', [...args, '-d', 'sqlexport_test', '-f', f], { stdio: 'pipe' });
  const n = execFileSync('psql', [...args, '-d', 'sqlexport_test', '-t', '-A', '-c', 'SELECT count(*) FROM finds f JOIN contexts c ON f.contexts_uuid = c.uuid'], { stdio: 'pipe' }).toString().trim();
  execFileSync('psql', [...args, '-d', 'postgres', '-c', 'DROP DATABASE sqlexport_test'], { stdio: 'pipe' });
  pgRan = n;
} catch (x) { pgRan = /ENOENT|could not connect|connection/i.test(String(x.message) + String(x.stderr)) ? 'skipped' : 'FAILED ' + String(x.stderr || x.message).slice(0, 200); }
check('PostgreSQL runs the script and the foreign keys join (2 finds with a context)', pgRan === 'skipped' || pgRan === '2', pgRan);
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
