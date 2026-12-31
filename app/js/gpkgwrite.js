// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Write a shapes layer as a GeoPackage (.gpkg, OGC 12-128r18) for ArcGIS Pro and QGIS.
//
// A GeoPackage is a SQLite file, written here in memory with the same sql.js the reader uses.
// Method: the layer's features go into feature tables (ONE geometry kind per table, so a mixed
// layer becomes name_points, name_lines, name_polygons), geometry stored as the standard blob
// (header "GP" + SRS id + ISO well-known binary, with Z when the layer has Z). The attribute columns
// take their type from the values (INTEGER, REAL or TEXT). The coordinate system is the project's
// EPSG code (with its WKT when the viewer knows the grid). Nothing here changes the layer.

import { loadSql } from './gpkg.js';
import { kindOf, fieldNames, prjWKT } from './vectorexport.js';

const GPKG_APP_ID = 0x47504B47, USER_VERSION = 10300;
const WKB = { Point: 1, LineString: 2, Polygon: 3, MultiPoint: 4, MultiLineString: 5, MultiPolygon: 6 };

/** Standard GeoPackage geometry blob for one feature geometry. */
export function gpkgBlob(g, srsId, withZ) {
  const parts = [];
  const u32 = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); parts.push(b); };
  const f64 = (v) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true); parts.push(b); };
  const head = (type) => { parts.push(new Uint8Array([1])); u32(WKB[type] + (withZ ? 1000 : 0)); };
  const pt = (c) => { f64(c[0]); f64(c[1]); if (withZ) f64(Number.isFinite(c[2]) ? c[2] : 0); };
  const line = (cs) => { u32(cs.length); cs.forEach(pt); };
  const poly = (rs) => { u32(rs.length); rs.forEach(line); };
  const body = (t, c) => {
    if (t === 'Point') pt(c); else if (t === 'LineString') line(c); else if (t === 'Polygon') poly(c);
    else if (t === 'MultiPoint') { u32(c.length); c.forEach(p => { head('Point'); pt(p); }); }
    else if (t === 'MultiLineString') { u32(c.length); c.forEach(l => { head('LineString'); line(l); }); }
    else if (t === 'MultiPolygon') { u32(c.length); c.forEach(p => { head('Polygon'); poly(p); }); }
  };
  const h = new Uint8Array(8); h[0] = 0x47; h[1] = 0x50; h[2] = 0; h[3] = 1;      // magic, version 0, flags: little-endian, no envelope
  new DataView(h.buffer).setInt32(4, srsId, true); parts.push(h);
  head(g.type); body(g.type, g.coordinates);
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const hasZ = (g) => { let z = false; const walk = (c) => { if (typeof c[0] === 'number') z = z || Number.isFinite(c[2]); else c.forEach(walk); }; walk(g.coordinates); return z; };
const bbox = (g, b) => { const walk = (c) => { if (typeof c[0] === 'number') { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); } else c.forEach(walk); }; walk(g.coordinates); };
const q = (n) => `"${String(n).replace(/"/g, '""')}"`;
const tableName = (s) => String(s).replace(/[^A-Za-z0-9_]+/g, '_').replace(/^(\d)/, '_$1') || 'layer';

/**
 * GeoPackage bytes for `features` (or for several layers: [{ name, features }]; one table per layer and geometry kind). opts: { epsg, name, description }.
 * Returns { bytes, tables: [{ table, kind, count }], notes: [] }.
 */
export async function toGeoPackage(features, baseName, { epsg } = {}) {
  // one layer (features, baseName) or several: features = [{ name, features }, ...]
  const layers = features.length && features[0]?.features && !features[0].geometry ? features : [{ name: baseName, features }];
  const SQL = await loadSql(), db = new SQL.Database();
  const notes = [], srs = epsg || -1, now = new Date().toISOString();
  db.run(`PRAGMA application_id = ${GPKG_APP_ID}; PRAGMA user_version = ${USER_VERSION};`);
  db.run(`CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER PRIMARY KEY, organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT);
    CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE, description TEXT DEFAULT '', last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER, CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id));
    CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL, CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name), CONSTRAINT fk_gc_tn FOREIGN KEY (table_name) REFERENCES gpkg_contents(table_name), CONSTRAINT fk_gc_srs FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys (srs_id));`);
  const ins = db.prepare('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)');
  ins.run(['Undefined cartesian SRS', -1, 'NONE', -1, 'undefined', 'undefined Cartesian coordinate reference system']);
  ins.run(['Undefined geographic SRS', 0, 'NONE', 0, 'undefined', 'undefined geographic coordinate reference system']);
  if (epsg) { let wkt = ''; try { wkt = prjWKT(epsg) || ''; } catch { /* unknown grid */ } ins.run([`EPSG:${epsg}`, epsg, 'EPSG', epsg, wkt || 'undefined', null]); if (!wkt) notes.push(`The coordinate system EPSG:${epsg} is named but its definition is not included.`); }
  else notes.push('The project has no EPSG code: the layer is written with an undefined coordinate system.');
  ins.free();

  const tables = [], usedNames = new Set();
  for (const L of layers) {
  const kinds = { point: [], line: [], polygon: [] };
  for (const f of L.features) { const k = kindOf(f.geometry); if (k) kinds[k].push(f); }
  const used = Object.entries(kinds).filter(([, a]) => a.length);
  for (const [kind, fs] of used) {
    let table = tableName(used.length > 1 ? `${L.name}_${kind}s` : L.name);
    for (let n = 2; usedNames.has(table.toLowerCase()); n++) table = `${tableName(used.length > 1 ? `${L.name}_${kind}s` : L.name)}_${n}`;
    usedNames.add(table.toLowerCase());
    const names = fieldNames(fs).filter(n => n !== '_fid' && n.toLowerCase() !== 'fid' && n.toLowerCase() !== 'geom');
    const cols = [], seen = new Set(['fid', 'geom']);
    for (const n of names) {
      let c = n.replace(/\s+/g, '_'); while (seen.has(c.toLowerCase())) c += '_'; seen.add(c.toLowerCase());
      const vals = fs.map(f => f.properties?.[n]).filter(v => v !== null && v !== undefined && v !== '');
      const type = vals.length && vals.every(v => typeof v === 'number' && Number.isFinite(v)) ? (vals.every(Number.isInteger) ? 'INTEGER' : 'REAL') : vals.length && vals.every(v => typeof v === 'boolean') ? 'BOOLEAN' : 'TEXT';
      cols.push({ n, c, type });
    }
    const z = fs.some(f => hasZ(f.geometry)), types = new Set(fs.map(f => f.geometry.type));
    const gtype = types.size === 1 ? [...types][0].toUpperCase() : 'GEOMETRY';
    db.run(`CREATE TABLE ${q(table)} (fid INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom ${gtype === 'GEOMETRY' ? 'GEOMETRY' : gtype}${cols.map(c => `, ${q(c.c)} ${c.type}`).join('')})`);
    const st = db.prepare(`INSERT INTO ${q(table)} (geom${cols.map(c => `, ${q(c.c)}`).join('')}) VALUES (?${cols.map(() => ',?').join('')})`);
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const f of fs) {
      bbox(f.geometry, b);
      st.run([gpkgBlob(f.geometry, srs, z), ...cols.map(c => { const v = f.properties?.[c.n]; return v === undefined || v === '' ? null : typeof v === 'boolean' ? +v : typeof v === 'object' && v !== null ? JSON.stringify(v) : v; })]);
    }
    st.free();
    db.run('INSERT INTO gpkg_contents (table_name, data_type, identifier, description, last_change, min_x, min_y, max_x, max_y, srs_id) VALUES (?,?,?,?,?,?,?,?,?,?)', [table, 'features', table, '', now, b[0], b[1], b[2], b[3], srs]);
    db.run('INSERT INTO gpkg_geometry_columns VALUES (?,?,?,?,?,?)', [table, 'geom', gtype, srs, z ? 1 : 0, 0]);
    tables.push({ table, kind, count: fs.length });
  }
  }
  const bytes = db.export(); db.close();
  return { bytes, tables, notes };
}
