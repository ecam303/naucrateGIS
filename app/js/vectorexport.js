// Export a shapes layer as GeoJSON, CSV or an ESRI shapefile (in a .zip). Pure functions, no DOM.
//
// Features are the viewer's own: { id, properties, geometry } with geometry.type one of Point,
// MultiPoint, LineString, MultiLineString, Polygon, MultiPolygon and coordinates [E, N, Z] in the
// PROJECT's coordinate system (Z optional). Nothing here changes the layer.
//
// Method notes: a shapefile holds ONE geometry type, so a layer with points and polygons is written
// as one shapefile per kind (name_points, name_polygons). Polygon rings are put in the order the
// format asks for (outer ring clockwise, holes counter-clockwise), whatever the input order was.
// Z is written when any vertex of the layer has one (PointZ / PolyLineZ / PolygonZ), M is left empty.
// The zip is written "stored" (no compression): shapefiles are small and this keeps the code short.

const NODATA_M = -1e38;
const enc = new TextEncoder();

export function kindOf(g) {
  if (!g) return '';
  if (g.type === 'Point' || g.type === 'MultiPoint') return 'point';
  if (g.type === 'LineString' || g.type === 'MultiLineString') return 'line';
  if (g.type === 'Polygon' || g.type === 'MultiPolygon') return 'polygon';
  return '';
}

export function toGeoJSON(features, { epsg } = {}) {
  const fc = { type: 'FeatureCollection', features: features.filter(f => f.geometry).map(f => ({ type: 'Feature', id: f.id, properties: { ...(f.properties || {}) }, geometry: f.geometry })) };
  if (epsg) fc.crs = { type: 'name', properties: { name: `urn:ogc:def:crs:EPSG::${epsg}` } };
  return JSON.stringify(fc);
}

export function fieldNames(features) {
  const seen = new Set();
  for (const f of features) for (const k of Object.keys(f.properties || {})) if (!k.startsWith('_') || k === '_fid') seen.add(k);
  return [...seen];
}

const csvCell = (v) => { if (v === null || v === undefined) return ''; const s = typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/** One row per feature: its attributes plus WKT. Points also get x, y, z columns. */
export function toCSV(features) {
  const names = fieldNames(features);
  const pts = features.some(f => f.geometry?.type === 'Point');
  const head = [...names, ...(pts ? ['x', 'y', 'z'] : []), 'wkt'];
  const rows = [head.map(csvCell).join(',')];
  for (const f of features) {
    if (!f.geometry) continue;
    const p = f.properties || {}, c = f.geometry.coordinates;
    rows.push([...names.map(n => csvCell(p[n])), ...(pts ? (f.geometry.type === 'Point' ? [c[0], c[1], c[2] ?? ''] : ['', '', '']) : []), csvCell(toWKT(f.geometry))].join(','));
  }
  return rows.join('\r\n') + '\r\n';
}

const pt = (c) => (Number.isFinite(c[2]) ? `${c[0]} ${c[1]} ${c[2]}` : `${c[0]} ${c[1]}`);
const ring = (r) => `(${r.map(pt).join(', ')})`;
export function toWKT(g) {
  const hasZ = flatCoords(g).some(c => Number.isFinite(c[2]));
  const z = hasZ ? ' Z' : '';
  switch (g.type) {
    case 'Point': return `POINT${z} (${pt(g.coordinates)})`;
    case 'MultiPoint': return `MULTIPOINT${z} (${g.coordinates.map(c => `(${pt(c)})`).join(', ')})`;
    case 'LineString': return `LINESTRING${z} ${ring(g.coordinates)}`;
    case 'MultiLineString': return `MULTILINESTRING${z} (${g.coordinates.map(ring).join(', ')})`;
    case 'Polygon': return `POLYGON${z} (${g.coordinates.map(ring).join(', ')})`;
    case 'MultiPolygon': return `MULTIPOLYGON${z} (${g.coordinates.map(p => `(${p.map(ring).join(', ')})`).join(', ')})`;
    default: return '';
  }
}

function flatCoords(g) {
  const t = g.type, c = g.coordinates;
  if (t === 'Point') return [c];
  if (t === 'MultiPoint' || t === 'LineString') return c;
  if (t === 'MultiLineString' || t === 'Polygon') return c.flat(1);
  return c.flat(2);
}

// ---------- shapefile ----------

const signedArea = (r) => { let a = 0; for (let i = 0; i < r.length - 1; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return a / 2; };
const closed = (r) => (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1]) ? [...r, r[0]] : r);

/** Parts (arrays of [x, y, z]) of a feature, ready for a polyline / polygon record. */
function partsOf(g, kind) {
  if (kind === 'line') return (g.type === 'LineString' ? [g.coordinates] : g.coordinates).filter(p => p.length >= 2);
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates, out = [];
  for (const poly of polys) poly.forEach((r0, i) => {
    const r = closed(r0); if (r.length < 4) return;
    const cw = signedArea(r) < 0;                       // clockwise has negative signed area
    out.push((i === 0) === cw ? r : [...r].reverse());  // outer: clockwise, holes: counter-clockwise
  });
  return out;
}

function shpRecord(g, kind, hasZ) {
  // returns { bytes: Uint8Array content, box:[xmin,ymin,xmax,ymax], z:[min,max] }
  let pts, parts = [0], type;
  if (kind === 'point') {
    pts = g.type === 'Point' ? [g.coordinates] : g.coordinates;
    type = pts.length === 1 && g.type === 'Point' ? (hasZ ? 11 : 1) : (hasZ ? 18 : 8);
  } else {
    const ps = partsOf(g, kind); if (!ps.length) return null;
    parts = []; pts = []; for (const p of ps) { parts.push(pts.length); pts.push(...p); }
    type = (kind === 'line' ? 3 : 5) + (hasZ ? 10 : 0);
  }
  if (!pts.length) return null;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), zs = pts.map(p => (Number.isFinite(p[2]) ? p[2] : 0));
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], z = [Math.min(...zs), Math.max(...zs)];
  const n = pts.length;
  let size;
  if (type === 1) size = 4 + 16; else if (type === 11) size = 4 + 32;
  else if (type === 8 || type === 18) size = 4 + 32 + 4 + 16 * n + (type === 18 ? 16 + 8 * n + 16 + 8 * n : 0);
  else size = 4 + 32 + 8 + 4 * parts.length + 16 * n + (hasZ ? 16 + 8 * n + 16 + 8 * n : 0);
  const buf = new ArrayBuffer(size), dv = new DataView(buf); let o = 0;
  const i32 = (v) => { dv.setInt32(o, v, true); o += 4; }, f64 = (v) => { dv.setFloat64(o, v, true); o += 8; };
  i32(type);
  if (type === 1 || type === 11) { f64(pts[0][0]); f64(pts[0][1]); if (type === 11) { f64(zs[0]); f64(NODATA_M); } }
  else {
    box.forEach(f64);
    if (type === 8 || type === 18) i32(n); else { i32(parts.length); i32(n); parts.forEach(i32); }
    for (const p of pts) { f64(p[0]); f64(p[1]); }
    if (hasZ) { f64(z[0]); f64(z[1]); zs.forEach(f64); f64(NODATA_M); f64(NODATA_M); for (let i = 0; i < n; i++) f64(NODATA_M); }
  }
  return { bytes: new Uint8Array(buf), box, z };
}

function shapefileOf(feats, kind, hasZ) {
  const recs = [];
  for (const f of feats) { const r = shpRecord(f.geometry, kind, hasZ); recs.push(r); }
  const keep = recs.map((r, i) => (r ? i : -1)).filter(i => i >= 0);
  const shpLen = 100 + keep.reduce((s, i) => s + 8 + recs[i].bytes.length, 0), shxLen = 100 + 8 * keep.length;
  const shp = new DataView(new ArrayBuffer(shpLen)), shx = new DataView(new ArrayBuffer(shxLen));
  const type = recs.find(Boolean) ? new DataView(recs.find(Boolean).bytes.buffer).getInt32(0, true) : 0;
  const all = keep.map(i => recs[i]);
  const bx = all.length ? [Math.min(...all.map(r => r.box[0])), Math.min(...all.map(r => r.box[1])), Math.max(...all.map(r => r.box[2])), Math.max(...all.map(r => r.box[3]))] : [0, 0, 0, 0];
  const zr = all.length ? [Math.min(...all.map(r => r.z[0])), Math.max(...all.map(r => r.z[1]))] : [0, 0];
  for (const [dv, len] of [[shp, shpLen], [shx, shxLen]]) {
    dv.setInt32(0, 9994); dv.setInt32(24, len / 2); dv.setInt32(28, 1000, true); dv.setInt32(32, type, true);
    bx.forEach((v, i) => dv.setFloat64(36 + 8 * i, v, true));
    if (hasZ) { dv.setFloat64(68, zr[0], true); dv.setFloat64(76, zr[1], true); }
  }
  const u8 = new Uint8Array(shp.buffer); let off = 100, k = 0;
  for (const i of keep) {
    const r = recs[i]; k++;
    shx.setInt32(100 + 8 * (k - 1), off / 2); shx.setInt32(104 + 8 * (k - 1), r.bytes.length / 2);
    shp.setInt32(off, k); shp.setInt32(off + 4, r.bytes.length / 2); u8.set(r.bytes, off + 8); off += 8 + r.bytes.length;
  }
  return { shp: u8, shx: new Uint8Array(shx.buffer), keep };
}

function uniqueNames(names) {
  const out = [], used = new Set();
  for (const n of names) {
    let b = n.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 10) || 'F', s = b, i = 1;
    while (used.has(s.toUpperCase())) { const t = String(++i); s = b.slice(0, 10 - t.length) + t; }
    used.add(s.toUpperCase()); out.push(s);
  }
  return out;
}

function dbfOf(feats, names) {
  const dbfNames = uniqueNames(names);
  const cols = names.map((n, i) => {
    const vals = feats.map(f => f.properties?.[n]).filter(v => v !== null && v !== undefined && v !== '');
    const numeric = vals.length > 0 && vals.every(v => typeof v === 'number' && Number.isFinite(v));
    if (numeric) { const int = vals.every(Number.isInteger); return { name: dbfNames[i], key: n, type: 'N', len: int ? 18 : 24, dec: int ? 0 : 8 }; }
    const bytes = Math.max(1, ...feats.map(f => { const v = f.properties?.[n]; return enc.encode(v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)).length; }));
    return { name: dbfNames[i], key: n, type: 'C', len: Math.min(254, bytes), dec: 0 };
  });
  if (!cols.length) cols.push({ name: 'ID', key: null, type: 'N', len: 10, dec: 0 });
  const recLen = 1 + cols.reduce((s, c) => s + c.len, 0), headLen = 33 + 32 * cols.length;
  const out = new Uint8Array(headLen + recLen * feats.length + 1), dv = new DataView(out.buffer), d = new Date();
  out[0] = 3; out[1] = d.getFullYear() - 1900; out[2] = d.getMonth() + 1; out[3] = d.getDate();
  dv.setUint32(4, feats.length, true); dv.setUint16(8, headLen, true); dv.setUint16(10, recLen, true);
  cols.forEach((c, i) => { const o = 32 + 32 * i; out.set(enc.encode(c.name), o); out[o + 11] = c.type.charCodeAt(0); out[o + 16] = c.len; out[o + 17] = c.dec; });
  out[32 + 32 * cols.length] = 0x0d;
  let o = headLen;
  feats.forEach((f, ri) => {
    out[o] = 0x20; let p = o + 1;
    for (const c of cols) {
      const raw = c.key === null ? ri + 1 : f.properties?.[c.key];
      let s = raw === null || raw === undefined ? '' : (c.type === 'N' ? (c.dec ? Number(raw).toFixed(c.dec) : String(Math.trunc(Number(raw)))) : (typeof raw === 'object' ? JSON.stringify(raw) : String(raw)));
      if (c.type === 'N') { s = s.padStart(c.len, ' ').slice(-c.len); out.set(enc.encode(s), p); }
      else { let b = enc.encode(s); if (b.length > c.len) { b = b.slice(0, c.len); while (b.length && (b[b.length - 1] & 0xc0) === 0x80) b = b.slice(0, -1); } out.fill(0x20, p, p + c.len); out.set(b, p); }
      p += c.len;
    }
    o += recLen;
  });
  out[out.length - 1] = 0x1a;
  return out;
}

/** WKT of the project CRS for the .prj: only WGS 84 / UTM zones are written (others: no .prj). */
export function prjWKT(epsg) {
  const n = +epsg;
  if (n === 4326) return 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
  const north = n >= 32601 && n <= 32660, south = n >= 32701 && n <= 32760;
  if (!north && !south) return '';
  const zone = n - (north ? 32600 : 32700), cm = zone * 6 - 183;
  return `PROJCS["WGS_1984_UTM_Zone_${zone}${north ? 'N' : 'S'}",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",${south ? '10000000.0' : '0.0'}],PARAMETER["Central_Meridian",${cm}.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]`;
}

/** Files of a shapefile set: [{ name, data: Uint8Array }]. One set per geometry kind. */
export function toShapefiles(features, baseName, { epsg } = {}) {
  const base = (baseName || 'layer').replace(/[^\w-]+/g, '_');
  const names = fieldNames(features);
  const byKind = { point: [], line: [], polygon: [] };
  for (const f of features) { const k = kindOf(f.geometry); if (k) byKind[k].push(f); }
  const kinds = Object.keys(byKind).filter(k => byKind[k].length), files = [], notes = [];
  const wkt = epsg ? prjWKT(epsg) : '';
  if (epsg && !wkt) notes.push(`No .prj written: EPSG:${epsg} is not a UTM zone. The coordinates are in the project's system.`);
  for (const k of kinds) {
    const feats = byKind[k], hasZ = feats.some(f => flatCoords(f.geometry).some(c => Number.isFinite(c[2])));
    const nm = kinds.length > 1 ? `${base}_${k}s` : base;
    const { shp, shx, keep } = shapefileOf(feats, k, hasZ);
    const kept = keep.map(i => feats[i]);
    files.push({ name: `${nm}.shp`, data: shp }, { name: `${nm}.shx`, data: shx }, { name: `${nm}.dbf`, data: dbfOf(kept, names) }, { name: `${nm}.cpg`, data: enc.encode('UTF-8') });
    if (wkt) files.push({ name: `${nm}.prj`, data: enc.encode(wkt) });
    if (kept.length < feats.length) notes.push(`${feats.length - kept.length} ${k} shape(s) with no usable geometry were left out.`);
  }
  return { files, notes, kinds };
}

// ---------- zip (stored) ----------

let CRC;
function crc32(u8) {
  if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
  let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0;
}

export function zipStore(files) {
  const parts = [], central = []; let off = 0;
  const d = new Date(), dosT = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosD = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const nm = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true); lh.setUint16(10, dosT, true); lh.setUint16(12, dosD, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, n, true); lh.setUint32(22, n, true); lh.setUint16(26, nm.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), nm, f.data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, dosT, true); ch.setUint16(14, dosD, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, n, true); ch.setUint32(24, n, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), nm);
    off += 30 + nm.length + n;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)], out = new Uint8Array(all.reduce((s, p) => s + p.length, 0)); let o = 0;
  for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}
