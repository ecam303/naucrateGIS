// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// GeoPackage (.gpkg) reader for Project → Shapes.
//
// A GeoPackage is a SQLite database. It is opened in the browser with sql.js (vendor/sql-wasm.*),
// read-only and in memory: the file is not changed. Feature layers are listed from
// gpkg_contents / gpkg_geometry_columns, so the user can choose which to bring in; a chosen layer
// is read row by row into the same GeoJSON-like features as a shapefile (coordinates [E, N, Z]).
//
// Geometry. Each geometry is the GeoPackage blob (header "GP", flags, SRS id, optional envelope)
// followed by standard WKB. Point, LineString, Polygon and their Multi versions, with Z (and M,
// which is dropped), are read; curved types are not.
//
// Coordinates. The layer's SRS gives an EPSG code. If it is not the project's, the vertices are
// projected when the grid is known to the viewer (UTM, Greek Grid, or longitude / latitude
// EPSG:4326); otherwise the layer is refused with a message instead of being drawn in the wrong place.

import { crsFromEpsg, crsFromPrj, projectPoint, projectGeographic, gridToGrid } from './proj.js';

let sqlP = null;
export function loadSql() {
  if (sqlP) return sqlP;
  sqlP = new Promise((resolve, reject) => {
    const go = () => window.initSqlJs({ locateFile: (f) => `vendor/${f}` }).then(resolve, reject);
    if (window.initSqlJs) return go();
    const sc = document.createElement('script');
    sc.src = 'vendor/sql-wasm.js'; sc.onload = go; sc.onerror = () => reject(new Error('could not load the SQLite reader (vendor/sql-wasm.js)'));
    document.head.appendChild(sc);
  });
  return sqlP;
}

const q = (db, sql, params = []) => {
  const st = db.prepare(sql); st.bind(params);
  const rows = []; while (st.step()) rows.push(st.getAsObject()); st.free();
  return rows;
};
const quote = (n) => `"${String(n).replace(/"/g, '""')}"`;

/** Open a .gpkg File and list its feature layers: [{ table, geomCol, geomType, epsg, srsName, hasZ, count, idCol }]. */
export async function openGeoPackage(file) {
  const SQL = await loadSql();
  const db = new SQL.Database(new Uint8Array(await file.arrayBuffer()));
  let rows;
  try {
    rows = q(db, `SELECT c.table_name AS tbl, c.identifier AS ident, g.column_name AS col, g.geometry_type_name AS gt, g.srs_id AS srs, g.z AS z
                  FROM gpkg_contents c JOIN gpkg_geometry_columns g ON g.table_name = c.table_name WHERE c.data_type = 'features' ORDER BY c.table_name`);
  } catch { db.close(); throw new Error('not a GeoPackage (no gpkg_contents / gpkg_geometry_columns tables)'); }
  const layers = rows.map(r => {
    const s = q(db, 'SELECT organization, organization_coordsys_id AS id, srs_name AS name, definition FROM gpkg_spatial_ref_sys WHERE srs_id = ?', [r.srs])[0] || {};
    let count = 0; try { count = q(db, `SELECT count(*) AS n FROM ${quote(r.tbl)}`)[0].n; } catch { /* view without rowcount */ }
    return { table: r.tbl, title: r.ident || r.tbl, geomCol: r.col, geomType: String(r.gt || '').toUpperCase(), srsId: r.srs, epsg: /epsg/i.test(s.organization || '') ? +s.id : null,
             srsName: s.name || '', definition: s.definition || '', hasZ: r.z === 1 || r.z === 2, count };
  });
  return { db, layers };
}

function readWKB(dv, o, le, out) {                      // out: { hasZ }
  const order = dv.getUint8(o); le = order === 1; o += 1;
  let t = dv.getUint32(o, le); o += 4;
  let z = false, m = false;
  if (t & 0x80000000) z = true; if (t & 0x40000000) m = true; if (t & 0x20000000) o += 4;     // EWKB flags, SRID
  t &= 0x0fffffff;
  if (t >= 3000) { z = m = true; t -= 3000; } else if (t >= 2000) { m = true; t -= 2000; } else if (t >= 1000) { z = true; t -= 1000; }
  const pt = () => { const x = dv.getFloat64(o, le), y = dv.getFloat64(o + 8, le); o += 16; let zz = 0; if (z) { zz = dv.getFloat64(o, le); o += 8; if (zz) out.hasZ = true; } if (m) o += 8; return [x, y, Number.isFinite(zz) ? zz : 0]; };
  const pts = () => { const n = dv.getUint32(o, le); o += 4; const a = new Array(n); for (let i = 0; i < n; i++) a[i] = pt(); return a; };
  const sub = () => { const r = readWKB(dv, o, le, out); o = r.end; return r.geom; };
  let geom = null;
  switch (t) {
    case 1: geom = { type: 'Point', coordinates: pt() }; break;
    case 2: geom = { type: 'LineString', coordinates: pts() }; break;
    case 3: { const n = dv.getUint32(o, le); o += 4; const rings = []; for (let i = 0; i < n; i++) rings.push(pts()); geom = { type: 'Polygon', coordinates: rings }; break; }
    case 4: case 5: case 6: case 7: {
      const n = dv.getUint32(o, le); o += 4; const parts = []; for (let i = 0; i < n; i++) parts.push(sub());
      geom = t === 4 ? { type: 'MultiPoint', coordinates: parts.map(g => g.coordinates) }
        : t === 5 ? { type: 'MultiLineString', coordinates: parts.map(g => g.coordinates) }
        : t === 6 ? { type: 'MultiPolygon', coordinates: parts.map(g => g.coordinates) }
        : { type: 'GeometryCollection', geometries: parts };
      break; }
    default: throw new Error(`geometry type ${t} (curves, surfaces) is not supported`);
  }
  return { geom, end: o };
}

/** Geometry blob (Uint8Array) -> geometry, or null when empty. */
function gpkgGeometry(blob, out) {
  if (!blob || blob.length < 8 || blob[0] !== 0x47 || blob[1] !== 0x50) return null;
  const flags = blob[3], le = (flags & 1) === 1, env = (flags >> 1) & 7, empty = (flags & 0x10) !== 0;
  if (empty) return null;
  const envBytes = [0, 32, 48, 48, 64][env] ?? 0;
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  return readWKB(dv, 8 + envBytes, le, out).geom;
}

const mapCoords = (g, f) => {
  const c = (p) => f(p);
  switch (g.type) {
    case 'Point': return { type: g.type, coordinates: c(g.coordinates) };
    case 'MultiPoint': case 'LineString': return { type: g.type, coordinates: g.coordinates.map(c) };
    case 'Polygon': case 'MultiLineString': return { type: g.type, coordinates: g.coordinates.map(r => r.map(c)) };
    case 'MultiPolygon': return { type: g.type, coordinates: g.coordinates.map(p => p.map(r => r.map(c))) };
    case 'GeometryCollection': return { type: g.type, geometries: g.geometries.map(x => mapCoords(x, f)) };
  }
  return g;
};

/** Read one layer: { features, hasZ, fields, notes }. */
export function readGeoPackageLayer(db, layer, projectCrs = 32635, crsOverride = null) {
  const notes = [];
  // crsOverride: { epsg } or { prjText, name } chosen by the user when the file does not say (or says wrongly)
  // which coordinate system its layers are in. It replaces what the file declares.
  if (crsOverride) {
    layer = { ...layer, epsg: crsOverride.epsg || null, definition: crsOverride.prjText || '', srsName: crsOverride.name || (crsOverride.epsg ? `EPSG:${crsOverride.epsg}` : ''), override: true };
  }
  let toProject = null;
  if (layer.epsg && layer.epsg !== projectCrs) {
    const dst = crsFromEpsg(projectCrs);
    if (!dst) notes.push(`The project CRS (EPSG:${projectCrs}) is not one the viewer can convert to: used as it is.`);
    else if (layer.epsg === 4326) { toProject = (x, y) => projectGeographic(dst, x, y); notes.push(`Projected from longitude / latitude (EPSG:4326) into EPSG:${projectCrs}.`); }
    else {
      const src = crsFromEpsg(layer.epsg) || crsFromPrj(layer.definition);
      if (!src || src.error) throw new Error(`its coordinate system EPSG:${layer.epsg} (${layer.srsName || 'unknown'}) is not one the viewer can project. Export the layer in EPSG:${projectCrs}.`);
      if (gridToGrid(src, dst, 500000, 4000000)) { toProject = (x, y) => projectPoint(src, dst, x, y); notes.push(`Projected from EPSG:${layer.epsg} into EPSG:${projectCrs}.`); }
    }
  } else if (!layer.epsg && layer.override && layer.definition) {
    const src = crsFromPrj(layer.definition), dst = crsFromEpsg(projectCrs);
    if (!src || src.error) throw new Error(`the chosen .prj cannot be used: ${src?.error || 'unreadable'}`);
    if (!dst) notes.push(`The project CRS (EPSG:${projectCrs}) is not one the viewer can convert to: used as it is.`);
    else if (gridToGrid(src, dst, 500000, 4000000)) { toProject = (x, y) => projectPoint(src, dst, x, y); notes.push(`Projected from ${layer.srsName || 'the chosen coordinate system'} into EPSG:${projectCrs}.`); }
  } else if (!layer.epsg) notes.push(`No EPSG code for this layer: coordinates taken to be in the project CRS (EPSG:${projectCrs}).`);
  const fix = (p) => {
    let x = p[0], y = p[1];
    if (toProject) { const r = toProject(x, y); x = r[0]; y = r[1]; }
    return [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000, Math.round((p[2] || 0) * 1000) / 1000];
  };
  const out = { hasZ: false };
  const features = []; const fields = new Set();
  const st = db.prepare(`SELECT * FROM ${quote(layer.table)}`);
  let n = 0, bad = 0;
  while (st.step()) {
    const row = st.getAsObject(); n++;
    let geom = null;
    try { geom = gpkgGeometry(row[layer.geomCol], out); } catch { bad++; }
    delete row[layer.geomCol];
    if (!geom) continue;
    for (const k of Object.keys(row)) { fields.add(k); if (row[k] instanceof Uint8Array) row[k] = '(binary)'; }
    features.push({ id: row.fid ?? row.id ?? n, properties: row, geometry: mapCoords(geom, fix) });
  }
  st.free();
  if (bad) notes.push(`${bad} geometr${bad > 1 ? 'ies' : 'y'} could not be read (unsupported type) and ${bad > 1 ? 'were' : 'was'} left out.`);
  return { features, hasZ: out.hasZ, fields: [...fields], notes, geomType: /POINT/.test(layer.geomType) ? 'point' : /LINE|CURVE/.test(layer.geomType) ? 'line' : /POLYGON|SURFACE/.test(layer.geomType) ? 'polygon' : 'shape' };
}
