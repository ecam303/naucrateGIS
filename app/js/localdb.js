// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// "Build a local database": the Table library (and shapes layers joined to it) written into ONE GeoPackage (SQLite) file.
//   * every record gets a `uuid`, made from the project, the table and the record's natural key (version-5 style), so building again after a
//     spreadsheet is corrected gives the same UUIDs; "12" and "012" are the same key;
//   * links between tables (finds -> contexts -> trench) become `<parent>_uuid` columns, as in the PostgreSQL database;
//   * a layer joined to a table gives that table its geometry; tables with no geometry are kept as plain tables (GeoPackage "attributes");
//   * NOTHING IS DROPPED: rows without geometry, rows without a parent, repeated keys, shapes with no table row are all kept and listed in `_review`;
//   * building again into an existing file adds new rows, updates changed ones, and marks rows that vanished from the source as
//     removed_from_source (kept, never deleted); every run is logged in `_import_log`. The original spreadsheets are never changed.
import { gpkgBlob } from './gpkgwrite.js';
import { prjWKT, toWKT } from './vectorexport.js';
import { normKey } from './tablelib.js';

const NS = new Uint8Array([0x6b, 0x2a, 0x91, 0x3c, 0x7e, 0x44, 0x4d, 0x0f, 0x9a, 0x51, 0x2c, 0x8e, 0x17, 0x5b, 0xd3, 0x60]);
const GPKG_APP_ID = 0x47504B47, USER_VERSION = 10300;
const RESERVED = new Set(['fid', 'uuid', 'geom', 'removed_from_source', 'removed_on', 'first_seen', 'last_seen', 'source_file', 'key_note']);
const qi = (n) => `"${String(n).replace(/"/g, '""')}"`;
export const safeName = (s) => String(s).normalize('NFKD').replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, '_$1') || 'table';

/** Version-5 style UUID (SHA-1 of a namespace + name). */
export async function uuid5(name) {
  const data = new Uint8Array([...NS, ...new TextEncoder().encode(name)]);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-1', data)).slice(0, 16);
  h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
  const x = [...h].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** Suggested links child -> parent: the child has columns named like all of the parent's key columns. Returns [{ child, parent, cols }]. */
export function suggestLinks(tables) {
  const out = [];
  for (const c of tables) for (const p of tables) {
    if (c === p || !p.key?.length) continue;
    const cols = p.key.map(k => c.columns.find(x => x.name.toLowerCase() === k.toLowerCase())?.name);
    if (cols.some(x => !x)) continue;
    if (c.key?.length && c.key.length <= p.key.length && c.key.every(k => p.key.some(y => y.toLowerCase() === k.toLowerCase()))) continue;   // same key = not a child
    out.push({ child: c.id, parent: p.id, cols });
  }
  return out;
}

const hasZ = (g) => { let z = false; const walk = (c) => { if (typeof c[0] === 'number') z = z || Number.isFinite(c[2]); else c.forEach(walk); }; walk(g.coordinates); return z; };
const growBox = (g, b) => { const walk = (c) => { if (typeof c[0] === 'number') { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); } else c.forEach(walk); }; walk(g.coordinates); };
const sqlType = (t) => t === 'integer' ? 'INTEGER' : t === 'number' ? 'REAL' : 'TEXT';
const cell = (v, type) => { if (v === '' || v == null) return null; if (type === 'integer' || type === 'number') { const x = Number(String(v).replace(',', '.')); return Number.isFinite(x) ? x : String(v); } return String(v); };
const all = (db, sql, p = []) => { const st = db.prepare(sql); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };

/**
 * opts: { format: 'gpkg' (default) | 'sqlite' (plain SQLite: geometry as WKT text + X / Y / Z columns), SQL (sql.js), existing (bytes of an earlier file or null), projectName, tables (project.tables), links: [{child,parent,cols}],
 *         layers: [{ tableId, features, layerKey: [fields] }], epsg, now (ISO) }
 * Returns { bytes, report: [{ table, rows, added, updated, unchanged, removed, noGeom, review }], notes, review: [...] }.
 */
export async function buildLocalDb(o) {
  const { SQL, projectName = 'project', tables, links = [], epsg = null } = o, now = o.now || new Date().toISOString(), today = now.slice(0, 10);
  const plain = o.format === 'sqlite';
  const db = o.existing ? new SQL.Database(o.existing) : new SQL.Database(), notes = [], review = [], report = [];
  const gp = !plain;
  if (o.existing && plain === all(db, "SELECT name FROM sqlite_master WHERE name='gpkg_contents'").length > 0) throw new Error(plain ? 'The earlier file is a GeoPackage: build a GeoPackage again, or start a new plain SQLite file.' : 'The earlier file is a plain SQLite file: choose "SQLite database" as the output, or start a new GeoPackage.');
  if (!o.existing && plain) { db.run('CREATE TABLE _crs (epsg INTEGER, note TEXT)'); db.run('INSERT INTO _crs VALUES (?,?)', [epsg, 'coordinates (geom_x, geom_y, geom_z and geom_wkt) are in this coordinate system']); }
  if (!o.existing && gp) {
    db.run(`PRAGMA application_id = ${GPKG_APP_ID}; PRAGMA user_version = ${USER_VERSION};`);
    db.run(`CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER PRIMARY KEY, organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT);
      CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE, description TEXT DEFAULT '', last_change DATETIME NOT NULL, min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER);
      CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL, CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name));
      INSERT INTO gpkg_spatial_ref_sys VALUES ('Undefined cartesian SRS', -1, 'NONE', -1, 'undefined', 'undefined Cartesian coordinate reference system');
      INSERT INTO gpkg_spatial_ref_sys VALUES ('Undefined geographic SRS', 0, 'NONE', 0, 'undefined', 'undefined geographic coordinate reference system');`);
    if (epsg) { let wkt = ''; try { wkt = prjWKT(epsg) || ''; } catch { /* unknown grid */ } db.run('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)', [`EPSG:${epsg}`, epsg, 'EPSG', epsg, wkt || 'undefined', null]); if (!wkt) notes.push(`The coordinate system EPSG:${epsg} is stored without its full definition.`); }
  }
  db.run('CREATE TABLE IF NOT EXISTS _import_log (run_at TEXT, table_name TEXT, rows_in INTEGER, added INTEGER, updated INTEGER, unchanged INTEGER, flagged_removed INTEGER, no_geometry INTEGER, review INTEGER, source TEXT)');
  db.run('CREATE TABLE IF NOT EXISTS _review (run_at TEXT, table_name TEXT, uuid TEXT, problem TEXT, detail TEXT)');
  db.run('CREATE TABLE IF NOT EXISTS _links (table_name TEXT, column_name TEXT, parent_table TEXT, parent_column TEXT)');
  const srs = epsg || -1, byId = new Map(tables.map(t => [t.id, t]));
  for (const t of tables) t.dbName ||= safeName(t.name);
  // what each table is and what its columns mean (the links the person made), so the file explains itself to whoever opens it later
  if ((o.dataLinks || []).length) {
    db.run('CREATE TABLE IF NOT EXISTS _data_links (table_name TEXT, kind TEXT, role TEXT, column_name TEXT)');
    db.run('DELETE FROM _data_links');
    for (const l of o.dataLinks) {
      const t = byId.get(l.tableId); if (!t) continue;
      for (const [role, col] of Object.entries(l.map || {})) if (col) db.run('INSERT INTO _data_links VALUES (?,?,?,?)', [t.dbName, l.kind, role, safeName(col)]);
    }
  }
  // pass 1: a uuid for every row, and a lookup key -> uuid for the parents
  const prep = new Map();
  let ti = 0;
  for (const t of tables) {
    await o.progress?.(0.4 * ti++ / tables.length, `Reading ${t.name}`);
    const keyIdx = (t.key || []).map(k => t.columns.findIndex(c => c.name === k)).filter(i => i >= 0), seen = new Map(), rows = [];
    for (let n = 0; n < t.rows.length; n++) {
      const r = t.rows[n], parts = keyIdx.map(i => normKey(r[i]));
      const noKey = !keyIdx.length || parts.every(p => p === '');
      let base = noKey ? 'row~' + r.map(normKey).join('\u0001') : parts.join('\u0001'), c = (seen.get(base) || 0) + 1; seen.set(base, c);
      const key = c > 1 ? `${base}#${c}` : base;
      rows.push({ n, r, base, key, first: c === 1, noKey, dup: c > 1, uuid: await uuid5(`${projectName}|${t.dbName}|${key}`) });
    }
    const map = new Map(); for (const x of rows) if (x.first && !x.noKey) map.set(x.base, x.uuid);
    prep.set(t.id, { rows, map, keyIdx });
  }
  let tj = 0;
  for (const t of tables) {
    await o.progress?.(0.4 + 0.58 * tj++ / tables.length, `Writing ${t.name}`);
    const P = prep.get(t.id), colName = new Map(), used = new Set(RESERVED);
    const cols = t.columns.map(c => { let n = safeName(c.name); while (used.has(n.toLowerCase())) n += '_'; used.add(n.toLowerCase()); return { src: c.name, name: n, type: c.type }; });
    const fks = links.filter(l => l.child === t.id && byId.has(l.parent)).map(l => { const par = byId.get(l.parent); let n = `${par.dbName}_uuid`; while (used.has(n.toLowerCase())) n += '_'; used.add(n.toLowerCase()); return { ...l, name: n, par }; });
    const layer = (o.layers || []).find(l => l.tableId === t.id);
    // geometry per row, from the layer joined on the table key
    const geomOf = new Map(), extraShapes = [];
    if (layer) {
      const idx = new Map(); P.rows.forEach(x => { if (x.first && !x.noKey) idx.set(x.base, x); });
      for (const f of layer.features) {
        const base = layer.layerKey.map(k => normKey(f.properties?.[k])).join('\u0001'), hit = f.geometry && !layer.layerKey.every(k => normKey(f.properties?.[k]) === '') ? idx.get(base) : null;
        if (hit && f.geometry) { if (!geomOf.has(hit.n)) geomOf.set(hit.n, f.geometry); } else extraShapes.push({ f, base });
      }
    }
    const geoms = [...geomOf.values(), ...extraShapes.map(e => e.f.geometry).filter(Boolean)];
    const gtypes = new Set(geoms.map(g => g.type)), z = geoms.some(hasZ), gtype = gtypes.size === 1 ? [...gtypes][0].toUpperCase() : (gtypes.size ? 'GEOMETRY' : null);
    const table = t.dbName, exists = all(db, "SELECT name FROM sqlite_master WHERE type='table' AND name=?", [table]).length > 0;
    const allCols = [...cols.map(c => ({ name: c.name, sql: sqlType(c.type) })), ...fks.map(f => ({ name: f.name, sql: 'TEXT' })), { name: 'source_file', sql: 'TEXT' }, { name: 'key_note', sql: 'TEXT' }];
    if (!exists) {
      const geomDef = !gtype ? '' : plain ? ', geom_wkt TEXT, geom_x REAL, geom_y REAL, geom_z REAL' : `, geom ${gtype}`;
      db.run(`CREATE TABLE ${qi(table)} (fid INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, uuid TEXT NOT NULL UNIQUE${geomDef}${allCols.map(c => `, ${qi(c.name)} ${c.sql}`).join('')}, first_seen TEXT, last_seen TEXT, removed_from_source INTEGER NOT NULL DEFAULT 0, removed_on TEXT)`);
      if (gp) {
        db.run('INSERT INTO gpkg_contents (table_name, data_type, identifier, description, last_change, srs_id) VALUES (?,?,?,?,?,?)', [table, gtype ? 'features' : 'attributes', table, t.source || '', now, gtype ? srs : null]);
        if (gtype) db.run('INSERT INTO gpkg_geometry_columns VALUES (?,?,?,?,?,?)', [table, 'geom', gtype, srs, z ? 1 : 0, 0]);
      }
    } else {
      const have = new Set(all(db, `PRAGMA table_info(${qi(table)})`).map(r => String(r.name).toLowerCase()));
      for (const c of allCols) if (!have.has(c.name.toLowerCase())) db.run(`ALTER TABLE ${qi(table)} ADD COLUMN ${qi(c.name)} ${c.sql}`);
      if (gtype && !have.has(plain ? 'geom_wkt' : 'geom')) notes.push(`${t.name}: the existing table has no geometry column, so the shapes of this run were not stored.`);
    }
    const hasGeomCol = all(db, `PRAGMA table_info(${qi(table)})`).some(r => r.name === (plain ? 'geom_wkt' : 'geom'));
    const geomNames = plain ? ['geom_wkt', 'geom_x', 'geom_y', 'geom_z'] : ['geom'];
    const geomVals = (g) => { if (!g) return plain ? [null, null, null, null] : [null]; if (!plain) return [gpkgBlob(g, srs, z)]; const c = g.type === 'Point' ? g.coordinates : null; return [toWKT(g), c ? c[0] : null, c ? c[1] : null, c && Number.isFinite(c[2]) ? c[2] : null]; };
    const old = new Map(all(db, `SELECT * FROM ${qi(table)}`).map(r => [r.uuid, r]));
    const rec = { table: t.name, rows: 0, added: 0, updated: 0, unchanged: 0, removed: 0, noGeom: 0, review: 0 };
    const bbox = [Infinity, Infinity, -Infinity, -Infinity], seenU = new Set();
    const problem = (uuid, p, d) => { review.push({ table: t.name, uuid, problem: p, detail: d }); rec.review++; };
    const write = (uuid, vals, geom, noteTxt, srcName) => {
      seenU.add(uuid); rec.rows++;
      const rowVals = { ...vals, source_file: srcName, key_note: noteTxt };
      const gv = hasGeomCol ? geomVals(geom) : []; if (geom) growBox(geom, bbox); else rec.noGeom++;
      const o0 = old.get(uuid), names = Object.keys(rowVals);
      if (!o0) {
        db.run(`INSERT INTO ${qi(table)} (uuid${hasGeomCol ? ', ' + geomNames.map(qi).join(', ') : ''}, ${names.map(qi).join(', ')}, first_seen, last_seen) VALUES (?${gv.map(() => ',?').join('')}, ${names.map(() => '?').join(',')}, ?, ?)`, [uuid, ...gv, ...names.map(n => rowVals[n] ?? null), today, today]); rec.added++;
      } else {
        const changed = names.some(n => String(o0[n] ?? '') !== String(rowVals[n] ?? '')) || o0.removed_from_source;
        db.run(`UPDATE ${qi(table)} SET ${names.map(n => `${qi(n)}=?`).join(', ')}${hasGeomCol && geom ? ', ' + geomNames.map(n => `${qi(n)}=?`).join(', ') : ''}, last_seen=?, removed_from_source=0, removed_on=NULL WHERE uuid=?`, [...names.map(n => rowVals[n] ?? null), ...(hasGeomCol && geom ? gv : []), today, uuid]);
        changed ? rec.updated++ : rec.unchanged++;
      }
    };
    for (const x of P.rows) {
      const vals = {}; cols.forEach((c, i) => { vals[c.name] = cell(x.r[t.columns.findIndex(k => k.name === c.src)], c.type); });
      let note = null;
      for (const f of fks) {
        const parts = f.cols.map(cn => normKey(x.r[t.columns.findIndex(k => k.name === cn)]));
        if (parts.every(p => p === '')) { vals[f.name] = null; continue; }
        const pu = prep.get(f.parent).map.get(parts.join('\u0001'));
        vals[f.name] = pu || null;
        if (!pu) { problem(x.uuid, 'no parent', `${f.cols.join(' + ')} = ${parts.join(' / ')} matches no row of ${f.par.name}`); note = (note ? note + '; ' : '') + `no parent in ${f.par.name}`; }
      }
      if (x.dup) { problem(x.uuid, 'repeated key', `key ${x.base.split('\u0001').join(' / ')} appears more than once (this is occurrence ${x.key.split('#').pop()})`); note = (note ? note + '; ' : '') + 'repeated key'; }
      if (x.noKey) { problem(x.uuid, 'empty key', `row ${x.n + 2} of the source has no key value`); note = (note ? note + '; ' : '') + 'empty key'; }
      if (layer && !geomOf.has(x.n)) note = (note ? note + '; ' : '') + 'no shape';
      write(x.uuid, vals, geomOf.get(x.n) || null, note, t.source || '');
    }
    for (const e of extraShapes) {                                 // shapes with no table row: kept, with their layer attributes
      const keyVals = layer.layerKey.map(k => e.f.properties?.[k]), vals = {};
      t.key.forEach((k, i) => { const c = cols.find(cc => cc.src === k); if (c && keyVals[i] !== undefined) vals[c.name] = cell(keyVals[i], c.type); });
      const u = await uuid5(`${projectName}|${t.dbName}|shape~${e.base}|${JSON.stringify(e.f.id ?? '')}`);
      problem(u, 'shape without table row', `shape with key ${keyVals.join(' / ') || '(empty)'} has no row in ${t.name}`);
      write(u, vals, e.f.geometry || null, 'shape with no table row', layer.sourceName || 'shapes layer');
    }
    for (const [u, r] of old) if (!seenU.has(u) && !r.removed_from_source) { db.run(`UPDATE ${qi(table)} SET removed_from_source=1, removed_on=? WHERE uuid=?`, [today, u]); rec.removed++; problem(u, 'removed from source', `a row that was in the source earlier is no longer there; kept and flagged`); }
    if (plain) { /* no extents table in a plain SQLite file */ } else if (gtype && Number.isFinite(bbox[0])) {
      const c = all(db, 'SELECT min_x,min_y,max_x,max_y FROM gpkg_contents WHERE table_name=?', [table])[0] || {};
      const mn = (a, b) => a == null ? b : Math.min(a, b), mx = (a, b) => a == null ? b : Math.max(a, b);
      db.run('UPDATE gpkg_contents SET min_x=?, min_y=?, max_x=?, max_y=?, last_change=? WHERE table_name=?', [mn(c.min_x, bbox[0]), mn(c.min_y, bbox[1]), mx(c.max_x, bbox[2]), mx(c.max_y, bbox[3]), now, table]);
    } else db.run('UPDATE gpkg_contents SET last_change=? WHERE table_name=?', [now, table]);
    db.run('DELETE FROM _links WHERE table_name=?', [table]);
    for (const f of fks) db.run('INSERT INTO _links VALUES (?,?,?,?)', [table, f.name, f.par.dbName, 'uuid']);
    db.run('INSERT INTO _import_log VALUES (?,?,?,?,?,?,?,?,?,?)', [now, t.name, rec.rows, rec.added, rec.updated, rec.unchanged, rec.removed, rec.noGeom, rec.review, t.source || '']);
    report.push(rec);
  }
  for (const r of review) db.run('INSERT INTO _review VALUES (?,?,?,?,?)', [now, r.table, r.uuid, r.problem, r.detail]);
  const bytes = db.export(); db.close();
  return { bytes, report, notes, review };
}
