// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Shapefile reader (.shp + .dbf [+ .prj, .cpg]) for Project → Shapes.
//
// Reads every geometry type ArcGIS writes, with heights:
//   1 Point, 8 MultiPoint, 3 PolyLine, 5 Polygon            (2D: no heights, Z = 0)
//   11 PointZ, 18 MultiPointZ, 13 PolyLineZ, 15 PolygonZ    (heights from the Z values)
//   21 PointM, 28 MultiPointM, 23 PolyLineM, 25 PolygonM    (M values ignored, 2D)
//   31 MultiPatch is not drawn (it is a mesh: bring it in as a model).
// and returns GeoJSON-like features: { id, properties, geometry } with coordinates [E, N, Z].
//
// Polygons. A shapefile stores a polygon layer as a list of rings: clockwise rings are outer
// boundaries, counter-clockwise rings are holes. Each hole is given to the smallest outer ring
// that contains it, so a feature with several parts becomes a MultiPolygon with its holes kept.
//
// Heights. Z comes straight from the file. A feature whose Z values are all 0 (or "no data",
// below -1e38) is returned with Z = 0, which the viewer treats as 2D and drapes onto the models.
//
// Coordinates. If a .prj is given and names another Transverse Mercator grid than the project's
// (see proj.js), or is in longitude / latitude (0.9.61), every vertex is projected into the project CRS; a .prj of another kind,
// or with a projection the viewer does not know, is refused with a clear message rather than
// drawn in the wrong place. Without a .prj the file is assumed to be in the project CRS.

import { crsFromPrj, crsFromEpsg, projectPoint, gridToGrid, geographicFromPrj, projectGeographic } from './proj.js';

const NODATA = -1e38;
const TYPE_KIND = { 1: 'point', 3: 'line', 5: 'polygon', 8: 'multipoint', 11: 'point', 13: 'line', 15: 'polygon', 18: 'multipoint',
                    21: 'point', 23: 'line', 25: 'polygon', 28: 'multipoint' };

function area2(r) { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return s; }   // > 0 = clockwise
function inRing(x, y, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Rings (arrays of [x, y, z]) -> Polygon / MultiPolygon coordinates, holes given to their outer ring. */
export function ringsToPolygons(rings) {
  const outers = [], holes = [];
  for (const r of rings) {
    if (r.length < 4) continue;
    (area2(r) >= 0 ? outers : holes).push(r);       // clockwise = outer (ESRI convention)
  }
  if (!outers.length && holes.length) { return holes.map(h => [h.slice().reverse()]); }   // wound the wrong way: treat as outers
  const polys = outers.map(o => ({ o, h: [], a: Math.abs(area2(o)) }));
  for (const h of holes) {
    const p = h[0];
    const host = polys.filter(q => inRing(p[0], p[1], q.o)).sort((a, b) => a.a - b.a)[0];
    if (host) host.h.push(h);
  }
  return polys.map(q => [q.o, ...q.h]);
}

function readDBF(buf, encoding) {
  const dv = new DataView(buf);
  if (dv.byteLength < 32) return { fields: [], rows: [] };
  const n = dv.getUint32(4, true), hdr = dv.getUint16(8, true), recLen = dv.getUint16(10, true);
  const fields = [];
  for (let o = 32; o < hdr - 1 && dv.getUint8(o) !== 0x0d; o += 32) {
    const name = new TextDecoder().decode(new Uint8Array(buf, o, 11)).replace(/\0.*$/, '').trim();
    fields.push({ name, type: String.fromCharCode(dv.getUint8(o + 11)), len: dv.getUint8(o + 16), dec: dv.getUint8(o + 17) });
  }
  let dec;
  try { dec = new TextDecoder(encoding); } catch { dec = new TextDecoder('windows-1252'); }
  const rows = [];
  for (let i = 0; i < n; i++) {
    const base = hdr + i * recLen;
    if (base + recLen > buf.byteLength) break;
    const deleted = dv.getUint8(base) === 0x2a;
    let p = base + 1;
    const rec = {};
    for (const f of fields) {
      const raw = dec.decode(new Uint8Array(buf, p, f.len)).replace(/\0/g, '').trim();
      p += f.len;
      let v = raw;
      if (f.type === 'N' || f.type === 'F') v = raw === '' || /^\*+$/.test(raw) ? null : (Number.isFinite(+raw) ? +raw : raw);
      else if (f.type === 'L') v = /^[TtYy]/.test(raw) ? true : /^[FfNn]/.test(raw) ? false : null;
      else if (f.type === 'D') v = /^\d{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6)}` : (raw || null);
      else if (raw === '') v = null;
      rec[f.name] = v;
    }
    rows.push(deleted ? null : rec);
  }
  return { fields, rows };
}

/**
 * files: { shp: File, dbf?: File, prj?: File, cpg?: File }; projectCrs: EPSG of the project.
 * Returns { features, geomType, hasZ, fields, notes: [], epsgNote }.
 */
export async function readShapefile({ shp, dbf, prj, cpg }, projectCrs = 32635) {
  const buf = await shp.arrayBuffer();
  if (buf.byteLength < 100) throw new Error('the .shp file is too short to be a shapefile');
  const dv = new DataView(buf);
  if (dv.getInt32(0, false) !== 9994) throw new Error('not a shapefile (.shp header missing)');
  const notes = [];

  // coordinate system
  let toProject = null, degrees = false;
  if (prj) {
    const wkt = await prj.text();
    const geo = geographicFromPrj(wkt);
    const dst = crsFromEpsg(projectCrs);
    if (!geo.error) {
      // A file in longitude and latitude (site lists and gazetteers usually are): every vertex is projected into the
      // project's grid. x is the longitude, y the latitude, as a shapefile stores them.
      if (!dst) throw new Error(`${prj.name}: the file is in longitude and latitude, and the project's coordinate system (EPSG:${projectCrs}) is not one the viewer can convert to.`);
      const srcDatum = geo.toWgs84 || geo.ell ? { ell: geo.ell, toWgs84: geo.toWgs84 } : null;
      toProject = (x, y) => projectGeographic(dst, x, y, srcDatum); degrees = true;
      notes.push(`Projected from longitude / latitude ("${geo.name}") into EPSG:${projectCrs}.${geo.note ? ' ' + geo.note : ''}`);
    } else {
      const src = crsFromPrj(wkt);
      if (src.error) throw new Error(`${prj.name}: ${/geographic/.test(src.error) ? geo.error : src.error}. Export the shapefile in the project's coordinate system (EPSG:${projectCrs}) or in WGS 84 longitude / latitude and try again.`);
      if (!dst) notes.push(`The project CRS (EPSG:${projectCrs}) is not one the viewer can convert to: the file is used as it is.`);
      else {
        // exact projection when the grids differ (gridToGrid is null when they are the same grid)
        const probe = gridToGrid(src, dst, 500000, 4000000);
        if (probe) {
          toProject = (x, y) => projectPoint(src, dst, x, y);
          notes.push(`Projected from "${src.name || 'the .prj grid'}" into EPSG:${projectCrs}.`);
        }
      }
    }
  } else {
    notes.push(`No .prj: the coordinates are taken to be in the project CRS (EPSG:${projectCrs}).`);
    // The file's own bounding box (bytes 36-67 of the header). Numbers that all fit inside ±180 / ±90 are what longitude and
    // latitude look like, but so do shapes drawn in a small local grid, so nothing is converted on a guess: it is said.
    const bx0 = dv.getFloat64(36, true), by0 = dv.getFloat64(44, true), bx1 = dv.getFloat64(52, true), by1 = dv.getFloat64(60, true);
    if ([bx0, by0, bx1, by1].every(Number.isFinite) && bx0 >= -180 && bx1 <= 180 && by0 >= -90 && by1 <= 90 && (bx1 - bx0 > 0 || by1 - by0 > 0) && crsFromEpsg(projectCrs))
      notes.push('Its coordinates look like longitude and latitude. If that is what they are, add the file again together with its .prj file and it will be put in the right place.');
  }
  if (degrees) {
    const bx0 = dv.getFloat64(36, true), by0 = dv.getFloat64(44, true), bx1 = dv.getFloat64(52, true), by1 = dv.getFloat64(60, true);
    if (bx0 < -180 || bx1 > 180 || by0 < -90 || by1 > 90) throw new Error(`${prj.name} says longitude and latitude, but the coordinates in the file (${bx0.toFixed(1)} to ${bx1.toFixed(1)}, ${by0.toFixed(1)} to ${by1.toFixed(1)}) are not degrees. The .prj does not belong to this file.`);
  }

  const vertex = (x, y, z) => {
    if (toProject) { const p = toProject(x, y); x = p[0]; y = p[1]; }
    return [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000, Math.round(z * 1000) / 1000];
  };
  const zOf = (v) => (Number.isFinite(v) && v > NODATA ? v : 0);

  const features = [];
  let hasZ = false, off = 100, geomType = null;
  const L = buf.byteLength;
  while (off + 12 <= L) {
    const recNo = dv.getInt32(off, false), len = dv.getInt32(off + 4, false) * 2;
    const p = off + 8;
    off = p + len;
    if (p + 4 > L) break;
    const t = dv.getInt32(p, true);
    const kind = TYPE_KIND[t] || null, zType = t >= 11 && t <= 18;     // 11, 13, 15, 18 carry heights
    if (t === 0) { features.push({ id: recNo, properties: {}, geometry: null }); continue; }
    if (!kind) { if (t === 31) notes.length < 6 && !notes.some(n => /MultiPatch/.test(n)) && notes.push('MultiPatch features (3D meshes) are not drawn: bring them in as models.'); features.push({ id: recNo, properties: {}, geometry: null }); continue; }
    geomType ||= kind;
    let geometry = null;
    if (kind === 'point') {
      const x = dv.getFloat64(p + 4, true), y = dv.getFloat64(p + 12, true);
      const z = zType ? zOf(dv.getFloat64(p + 20, true)) : 0;
      if (z) hasZ = true;
      geometry = { type: 'Point', coordinates: vertex(x, y, z) };
    } else {
      const nParts = kind === 'multipoint' ? 1 : dv.getInt32(p + 36, true);
      const nPts = dv.getInt32(p + (kind === 'multipoint' ? 36 : 40), true);
      const partsAt = p + 44, ptsAt = partsAt + 4 * nParts;
      const starts = kind === 'multipoint' ? [0] : Array.from({ length: nParts }, (_, i) => dv.getInt32(partsAt + 4 * i, true));
      const xyAt = kind === 'multipoint' ? p + 40 : ptsAt;
      const zAt = xyAt + 16 * nPts + 16;                   // after the Z range (min, max)
      const pts = new Array(nPts);
      for (let i = 0; i < nPts; i++) {
        const z = zType ? zOf(dv.getFloat64(zAt + 8 * i, true)) : 0;
        if (z) hasZ = true;
        pts[i] = vertex(dv.getFloat64(xyAt + 16 * i, true), dv.getFloat64(xyAt + 16 * i + 8, true), z);
      }
      const parts = starts.map((s, i) => pts.slice(s, i + 1 < starts.length ? starts[i + 1] : nPts));
      if (kind === 'multipoint') geometry = pts.length === 1 ? { type: 'Point', coordinates: pts[0] } : { type: 'MultiPoint', coordinates: pts };
      else if (kind === 'line') geometry = parts.length === 1 ? { type: 'LineString', coordinates: parts[0] } : { type: 'MultiLineString', coordinates: parts };
      else {
        const polys = ringsToPolygons(parts);
        geometry = polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
      }
    }
    features.push({ id: recNo, properties: {}, geometry });
  }

  // attributes
  let fields = [];
  if (dbf) {
    let enc = 'windows-1252';
    if (cpg) { const c = (await cpg.text()).trim().toLowerCase(); enc = /utf-?8|65001/.test(c) ? 'utf-8' : /1253/.test(c) ? 'windows-1253' : /1251/.test(c) ? 'windows-1251' : /1252/.test(c) ? 'windows-1252' : enc; }
    else notes.push('No .cpg file: text attributes read as Windows-1252 (Greek letters may look wrong).');
    const d = readDBF(await dbf.arrayBuffer(), enc);
    fields = d.fields.map(f => f.name);
    if (d.rows.length !== features.length) notes.push(`The .dbf has ${d.rows.length} rows but the .shp has ${features.length} shapes.`);
    features.forEach((f, i) => { f.properties = d.rows[i] || {}; });
    const gone = features.filter((f, i) => d.rows[i] === null).length;
    if (gone) { notes.push(`${gone} deleted record(s) left out.`); for (let i = features.length - 1; i >= 0; i--) if (d.rows[i] === null) features.splice(i, 1); }
  } else notes.push('No .dbf file: the shapes have no attributes.');
  features.forEach((f, i) => { f.properties = { ...f.properties }; if (f.properties.shape_id === undefined) f.properties._fid = f.id ?? i + 1; });
  return { features: features.filter(f => f.geometry), geomType, hasZ, fields, notes, nEmpty: features.filter(f => !f.geometry).length };
}
