// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
/**
 * Basic vector and raster tools. Pure functions, no DOM.
 *
 * All coordinates are PROJECT coordinates in metres (the grid the models are in), so distances and
 * areas are planar and exact in that grid. The geometry operations (union, intersection, difference,
 * point-in-polygon) come from Turf.js (vendor/turf.mjs, MIT); buffers are built here as planar unions of
 * capsules, because Turf's own buffer works on the globe in degrees.
 *
 * Features are GeoJSON-like: { type:'Feature', properties, geometry:{ type, coordinates } } (Point,
 * MultiPoint, LineString, MultiLineString, Polygon, MultiPolygon), coordinates [E, N] or [E, N, Z].
 * DEM data objects: { kind:'dem', values:Float32Array (row 0 = north, NaN = no data), width, height, bbox:[E0,N0,E1,N1], min, max, notes }.
 */
import * as T from '../vendor/turf.mjs';

// ---- geometry helpers -----------------------------------------------------------------------------
const polysOf = (g) => !g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
const linesOf = (g) => !g ? [] : g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
const pointsOf = (g) => !g ? [] : g.type === 'Point' ? [g.coordinates] : g.type === 'MultiPoint' ? g.coordinates : [];
const ringArea = (r) => { let s = 0; for (let i = 0, n = r.length - 1; i < n; i++) s += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return s / 2; };
const ringLen = (r, d3) => { let s = 0; for (let i = 0; i + 1 < r.length; i++) s += Math.hypot(r[i + 1][0] - r[i][0], r[i + 1][1] - r[i][1], d3 ? (r[i + 1][2] || 0) - (r[i][2] || 0) : 0); return s; };
const closed = (r) => (r.length && (r[0][0] !== r.at(-1)[0] || r[0][1] !== r.at(-1)[1]) ? [...r, r[0]] : r);
export const geomKind = (g) => /Polygon/.test(g?.type) ? 'polygon' : /LineString/.test(g?.type) ? 'line' : 'point';

/** Planar area (m²) of a Polygon / MultiPolygon (holes subtracted). */
export function areaOf(g) {
  let a = 0;
  for (const p of polysOf(g)) { a += Math.abs(ringArea(closed(p[0]))); for (const h of p.slice(1)) a -= Math.abs(ringArea(closed(h))); }
  return a;
}
/** Length (m) of lines, or the perimeter of polygons (all rings). d3: use heights too. */
export function lengthOf(g, d3 = false) {
  let s = 0;
  for (const l of linesOf(g)) s += ringLen(l, d3);
  for (const p of polysOf(g)) for (const r of p) s += ringLen(closed(r), d3);
  return s;
}
/** Point inside a polygon (outer ring, holes subtracted). */
export function inPolygon(x, y, poly) {
  const inRing = (r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  if (!inRing(poly[0])) return false;
  for (let k = 1; k < poly.length; k++) if (inRing(poly[k])) return false;
  return true;
}
const inAny = (x, y, polys) => polys.some(p => inPolygon(x, y, p));
const bboxOf = (polys) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const c of p[0]) { if (c[0] < x0) x0 = c[0]; if (c[0] > x1) x1 = c[0]; if (c[1] < y0) y0 = c[1]; if (c[1] > y1) y1 = c[1]; } return [x0, y0, x1, y1]; };
/** Centroid (area-weighted for polygons, length-weighted for lines, mean for points), with the mean height. */
export function centroidOf(g) {
  const zs = []; const zOf = (c) => { if (c.length > 2 && Number.isFinite(c[2])) zs.push(c[2]); };
  let x = 0, y = 0, w = 0;
  const ps = polysOf(g);
  if (ps.length) {
    for (const p of ps) { const r = closed(p[0]); let a = 0, cx = 0, cy = 0;
      for (let i = 0; i + 1 < r.length; i++) { const f = r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; a += f; cx += (r[i][0] + r[i + 1][0]) * f; cy += (r[i][1] + r[i + 1][1]) * f; r[i] && zOf(r[i]); }
      if (Math.abs(a) > 1e-12) { const A = a / 2; x += cx / (6 * A) * Math.abs(A); y += cy / (6 * A) * Math.abs(A); w += Math.abs(A); } }
  }
  if (!w) {
    for (const l of linesOf(g)) for (let i = 0; i + 1 < l.length; i++) { const s = Math.hypot(l[i + 1][0] - l[i][0], l[i + 1][1] - l[i][1]); x += (l[i][0] + l[i + 1][0]) / 2 * s; y += (l[i][1] + l[i + 1][1]) / 2 * s; w += s; zOf(l[i]); }
  }
  if (!w) { for (const c of [...pointsOf(g), ...polysOf(g).flatMap(p => p[0])]) { x += c[0]; y += c[1]; w++; zOf(c); } }
  if (!w) return null;
  const out = [x / w, y / w];
  if (zs.length) out.push(zs.reduce((a, b) => a + b, 0) / zs.length);
  return out;
}
const asFeature = (geometry, properties = {}) => ({ type: 'Feature', properties, geometry });
const polyFeature = (p) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: p } });
const unionAll = (polys) => {                             // [polygon coordinates] -> Polygon / MultiPolygon geometry or null
  if (!polys.length) return null;
  if (polys.length === 1) return { type: 'Polygon', coordinates: polys[0] };
  const u = T.union(T.featureCollection(polys.map(polyFeature)));
  return u?.geometry || null;
};

// ---- vector tools ---------------------------------------------------------------------------------
const circle = (cx, cy, r, n) => { const out = []; for (let i = 0; i < n; i++) { const a = i / n * 2 * Math.PI; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } out.push(out[0]); return [out]; };
const capsule = (a, b, r, n) => {
  const th = Math.atan2(b[1] - a[1], b[0] - a[0]), h = Math.max(4, Math.round(n / 2)), out = [];
  for (let i = 0; i <= h; i++) { const t = th + Math.PI / 2 + i / h * Math.PI; out.push([a[0] + r * Math.cos(t), a[1] + r * Math.sin(t)]); }
  for (let i = 0; i <= h; i++) { const t = th - Math.PI / 2 + i / h * Math.PI; out.push([b[0] + r * Math.cos(t), b[1] + r * Math.sin(t)]); }
  out.push(out[0]); return [out];
};
/** Progress for the processing bar (a worker sets globalThis.__progress; on the main thread this does nothing). */
const prog = (f, text) => globalThis.__progress?.(f, text);
const MAX_SEGMENTS = 30000;
/** Buffer every feature by dist metres (negative: shrink polygons). Result: polygons with the same properties.
 *  opts.segments: points per full circle (default 24); opts.dissolve: merge all buffers into one. */
export function bufferFeatures(features, dist, opts = {}) {
  const n = opts.segments || 24, r = Math.abs(dist), out = [];
  if (!(r > 0)) throw new Error('The distance must not be 0.');
  let segs = 0;
  for (const f of features) for (const l of [...linesOf(f.geometry), ...polysOf(f.geometry).flat()]) segs += Math.max(0, l.length - 1);
  if (segs > MAX_SEGMENTS) throw new Error(`Too many line segments (${segs}) to buffer in the browser: simplify the layer or select part of it.`);
  const around = (rings) => { const parts = [];
    for (const l of rings) { if (l.length === 1) parts.push(circle(l[0][0], l[0][1], r, n)); for (let i = 0; i + 1 < l.length; i++) parts.push(capsule(l[i], l[i + 1], r, n)); }
    return unionAll(parts); };
  let fi = 0;
  for (const f of features) {
    prog(0.95 * fi++ / features.length, `Buffering shape ${fi} of ${features.length}`);
    const g = f.geometry; let res = null;
    const pts = pointsOf(g), lines = linesOf(g), polys = polysOf(g);
    if (polys.length) {
      const edge = around(polys.flatMap(p => p.map(closed)));
      const body = unionAll(polys);
      if (dist > 0) res = unionAll([...polysOf(body), ...polysOf(edge)]);
      else if (body && edge) { const d = T.difference(T.featureCollection([asFeature(body), asFeature(edge)])); res = d?.geometry || null; }
    } else if (lines.length) res = around(lines);
    else if (pts.length) res = unionAll(pts.map(c => circle(c[0], c[1], r, n)));
    if (res && dist < 0 && !polys.length) res = null;                                   // a line / point cannot shrink
    if (res) out.push(asFeature(res, { ...f.properties }));
  }
  prog(0.97, 'Merging the buffers');
  if (opts.dissolve && out.length > 1) { const u = unionAll(out.flatMap(f => polysOf(f.geometry))); return u ? [asFeature(u, { buffer_m: dist })] : []; }
  return out;
}
/** Parts of a line inside any of the polygons (split where it crosses their edges). */
function clipLine(line, polys) {
  const edges = []; for (const p of polys) for (const ring of p) { const c = closed(ring); for (let i = 0; i + 1 < c.length; i++) edges.push([c[i], c[i + 1]]); }
  const parts = []; let cur = [];
  const push = (pt) => { if (!cur.length || Math.hypot(cur.at(-1)[0] - pt[0], cur.at(-1)[1] - pt[1]) > 1e-9) cur.push(pt); };
  const flush = () => { if (cur.length > 1) parts.push(cur); cur = []; };
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1], ts = [0, 1];
    for (const [c, d] of edges) {
      const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1], den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-14) continue;
      const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den, u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
    }
    ts.sort((p, q) => p - q);
    const at = (t) => { const pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; if (a.length > 2 && b.length > 2) pt.push(a[2] + (b[2] - a[2]) * t); return pt; };
    for (let k = 0; k + 1 < ts.length; k++) {
      const m = at((ts[k] + ts[k + 1]) / 2);
      if (inAny(m[0], m[1], polys)) { push(at(ts[k])); push(at(ts[k + 1])); } else flush();
    }
  }
  flush(); return parts;
}
/** Keep what lies inside the clip polygons: points inside, lines cut to the inside, polygons intersected. */
export function clipFeatures(features, clipPolys) {
  const polys = clipPolys.flatMap(f => polysOf(f.geometry)); if (!polys.length) throw new Error('The clip layer has no polygons.');
  const clipU = unionAll(polys), out = []; let ci = 0;
  for (const f of features) {
    prog(ci++ / features.length, `Clipping shape ${ci} of ${features.length}`);
    const g = f.geometry, k = geomKind(g);
    if (k === 'point') { const keep = pointsOf(g).filter(c => inAny(c[0], c[1], polysOf(clipU))); if (keep.length) out.push(asFeature(g.type === 'Point' ? { type: 'Point', coordinates: keep[0] } : { type: 'MultiPoint', coordinates: keep }, { ...f.properties })); }
    else if (k === 'line') { const parts = linesOf(g).flatMap(l => clipLine(l, polysOf(clipU))); if (parts.length) out.push(asFeature(parts.length === 1 ? { type: 'LineString', coordinates: parts[0] } : { type: 'MultiLineString', coordinates: parts }, { ...f.properties })); }
    else { const inter = polysOf(g).map(p => { try { return T.intersect(T.featureCollection([polyFeature(p), asFeature(clipU)]))?.geometry; } catch { return null; } }).filter(Boolean);
      const pieces = inter.flatMap(polysOf); if (pieces.length) out.push(asFeature(pieces.length === 1 ? { type: 'Polygon', coordinates: pieces[0] } : { type: 'MultiPolygon', coordinates: pieces }, { ...f.properties })); }
  }
  return out;
}
/** Merge polygons that share a value of `field` (or all of them when no field): one feature per group. */
export function dissolveFeatures(features, field) {
  const groups = new Map();
  for (const f of features) { const polys = polysOf(f.geometry); if (!polys.length) continue; const k = field ? String(f.properties?.[field] ?? '') : '_all'; (groups.get(k) || groups.set(k, []).get(k)).push(...polys); }
  const out = [];
  let gi = 0;
  for (const [k, polys] of groups) { prog(gi++ / groups.size, `Merging group ${gi} of ${groups.size}`); const u = unionAll(polys); if (u) out.push(asFeature(u, field ? { [field]: k, n_merged: polys.length } : { n_merged: polys.length })); }
  return out;
}
/** One point per feature: the centroid, or (inside: true) a point guaranteed to lie inside the polygon. */
export function centroidFeatures(features, opts = {}) {
  const out = [];
  for (const f of features) {
    let c = centroidOf(f.geometry); if (!c) continue;
    if (opts.inside && geomKind(f.geometry) === 'polygon' && !polysOf(f.geometry).some(p => inPolygon(c[0], c[1], p))) {
      const p = T.pointOnFeature(asFeature(f.geometry))?.geometry?.coordinates; if (p) c = [p[0], p[1], ...(c.length > 2 ? [c[2]] : [])];
    }
    out.push(asFeature({ type: 'Point', coordinates: c }, { ...f.properties }));
  }
  return out;
}
/** Polygons with n_points (points inside) and, for a numeric field, its sum. */
export function countPointsInPolygons(polygons, points, sumField = null) {
  const pts = points.flatMap(f => pointsOf(f.geometry).map(c => ({ c, v: sumField ? Number(f.properties?.[sumField]) : NaN })));
  let pi = 0;
  return polygons.map(f => {
    prog(pi++ / polygons.length, `Counting in polygon ${pi} of ${polygons.length}`);
    const ps = polysOf(f.geometry), bb = bboxOf(ps); let n = 0, s = 0;
    for (const p of pts) { const [x, y] = p.c; if (x < bb[0] || x > bb[2] || y < bb[1] || y > bb[3]) continue; if (inAny(x, y, ps)) { n++; if (Number.isFinite(p.v)) s += p.v; } }
    const props = { ...f.properties, n_points: n }; if (sumField) props[`sum_${sumField}`] = Math.round(s * 1e6) / 1e6;
    return asFeature(f.geometry, props);
  });
}
/** Two layers into one: every feature of both, with all columns of both (empty where a layer has no such column) and a
 *  column `layer` saying which one it came from. Both must hold the same kind of shape. → { features, fields, counts: [a, b] } */
export function mergeFeatures(a, b, nameA = 'A', nameB = 'B') {
  if (!a.length || !b.length) throw new Error('Both layers need shapes.');
  const ka = geomKind(a[0].geometry), kb = geomKind(b[0].geometry);
  if (ka !== kb) throw new Error(`The layers hold different kinds of shape (${ka}s and ${kb}s): a layer holds one kind.`);
  const fields = []; for (const f of [...a, ...b]) for (const k of Object.keys(f.properties || {})) if (!k.startsWith('_') && k !== 'layer' && !fields.includes(k)) fields.push(k);
  const row = (f, name) => { const p = {}; for (const k of fields) p[k] = f.properties?.[k] ?? ''; p.layer = name; return asFeature(f.geometry, p); };
  return { features: [...a.map(f => row(f, nameA)), ...b.map(f => row(f, nameB))], fields: [...fields, 'layer'], counts: [a.length, b.length] };
}
/** Spatial join: a copy of `features` with the columns of the polygon each one lies in. A point is tested itself; a line by its
 *  centre; a polygon by a point that is sure to lie inside it. A column name both have gets the prefix on the polygon's side.
 *  When several polygons hold the place, the smallest is taken (the most specific: a room inside a building) and
 *  `n_polygons` says how many there were. → { features, added: [names], stats: { matched, unmatched, several } } */
export function spatialJoin(features, polygons, { prefix = 'j_' } = {}) {
  const P = polygons.filter(f => geomKind(f.geometry) === 'polygon').map(f => { const ps = polysOf(f.geometry); return { f, ps, bb: bboxOf(ps), area: areaOf(f.geometry) }; });
  if (!P.length) throw new Error('The second layer has no polygons.');
  const own = new Set(); for (const f of features) for (const k of Object.keys(f.properties || {})) own.add(k);
  const cols = []; for (const p of P) for (const k of Object.keys(p.f.properties || {})) if (!k.startsWith('_') && !cols.includes(k)) cols.push(k);
  const out = (k) => (own.has(k) || k === 'n_polygons' ? prefix + k : k);
  let matched = 0, several = 0, i = 0;
  const res = features.map(f => {
    prog(i++ / features.length, `Feature ${i} of ${features.length}`);
    const kind = geomKind(f.geometry);
    const c = kind === 'point' ? pointsOf(f.geometry)[0] : centroidFeatures([f], { inside: true })[0]?.geometry.coordinates;
    const hits = c ? P.filter(p => c[0] >= p.bb[0] && c[0] <= p.bb[2] && c[1] >= p.bb[1] && c[1] <= p.bb[3] && inAny(c[0], c[1], p.ps)) : [];
    hits.sort((a, b) => a.area - b.area);
    const props = { ...f.properties };
    for (const k of cols) props[out(k)] = hits.length ? (hits[0].f.properties?.[k] ?? '') : '';
    props.n_polygons = hits.length;
    if (hits.length) matched++; if (hits.length > 1) several++;
    return asFeature(f.geometry, props);
  });
  return { features: res, added: [...cols.map(out), 'n_polygons'], stats: { matched, unmatched: features.length - matched, several } };
}
/** Copies with area_m2 and perimeter_m (polygons) or length_m and length3d_m (lines). */
export function addGeometryColumns(features) {
  const r = (v) => Math.round(v * 1000) / 1000;
  return features.map(f => { const k = geomKind(f.geometry), props = { ...f.properties };
    if (k === 'polygon') { props.area_m2 = r(areaOf(f.geometry)); props.perimeter_m = r(lengthOf(f.geometry)); }
    else if (k === 'line') { props.length_m = r(lengthOf(f.geometry)); props.length3d_m = r(lengthOf(f.geometry, true)); }
    return asFeature(f.geometry, props); });
}

// ---- raster tools ---------------------------------------------------------------------------------
const cellSize = (d) => [(d.bbox[2] - d.bbox[0]) / d.width, (d.bbox[3] - d.bbox[1]) / d.height];
const heightRange = (values) => { let lo = Infinity, hi = -Infinity; for (const z of values) if (Number.isFinite(z)) { if (z < lo) lo = z; if (z > hi) hi = z; } return [lo, hi]; };
/** A DEM data object from a grid of heights. */
export function makeDem(values, width, height, bbox, notes = []) { const [min, max] = heightRange(values); return { kind: 'dem', values, width, height, bbox, min, max, notes }; }
/** Slope (degrees) and aspect (degrees clockwise from north the surface FACES, −1 on flat ground) per cell (Horn's method). */
export function slopeAspect(d, zFactor = 1) {
  const { width: W, height: H, values: v } = d, [dx, dy] = cellSize(d);
  const slope = new Float32Array(W * H).fill(NaN), aspect = new Float32Array(W * H).fill(NaN);
  const z = (i, j, c) => { const q = v[Math.min(H - 1, Math.max(0, j)) * W + Math.min(W - 1, Math.max(0, i))]; return Number.isFinite(q) ? q : c; };
  for (let j = 0; j < H; j++) { if (j % 32 === 0) prog(0.9 * j / H, 'Working out slopes');
   for (let i = 0; i < W; i++) {
    const c = v[j * W + i]; if (!Number.isFinite(c)) continue;
    const a = z(i - 1, j - 1, c), b = z(i, j - 1, c), cc = z(i + 1, j - 1, c), dd = z(i - 1, j, c), f = z(i + 1, j, c), g = z(i - 1, j + 1, c), h = z(i, j + 1, c), ii = z(i + 1, j + 1, c);
    const dzdx = ((cc + 2 * f + ii) - (a + 2 * dd + g)) / (8 * dx) * zFactor;            // east is +x
    const dzdy = ((a + 2 * b + cc) - (g + 2 * h + ii)) / (8 * dy) * zFactor;            // row 0 is north, so north is +y
    slope[j * W + i] = Math.atan(Math.hypot(dzdx, dzdy)) * 180 / Math.PI;
    aspect[j * W + i] = (dzdx === 0 && dzdy === 0) ? -1 : ((Math.atan2(-dzdx, -dzdy) * 180 / Math.PI) + 360) % 360;   // downhill direction
   }
  }
  return { slope, aspect };
}
/** Hillshade as an 8-bit grey picture (0 = dark, 255 = lit). azimuth: where the light comes from (° from north), altitude: its height (°). */
export function hillshade(d, { azimuth = 315, altitude = 45, zFactor = 1 } = {}) {
  const { slope, aspect } = slopeAspect(d, zFactor), n = d.width * d.height, rgba = new Uint8ClampedArray(n * 4);
  const zen = (90 - altitude) * Math.PI / 180, az = azimuth * Math.PI / 180;
  for (let k = 0; k < n; k++) {
    if (!Number.isFinite(slope[k])) { rgba[k * 4 + 3] = 0; continue; }
    const s = slope[k] * Math.PI / 180, a = aspect[k] < 0 ? 0 : aspect[k] * Math.PI / 180;
    const sh = Math.max(0, Math.cos(zen) * Math.cos(s) + Math.sin(zen) * Math.sin(s) * Math.cos(az - a)), g = Math.round(255 * sh);
    rgba[k * 4] = rgba[k * 4 + 1] = rgba[k * 4 + 2] = g; rgba[k * 4 + 3] = 255;
  }
  return { kind: 'image', rgba, width: d.width, height: d.height, bbox: [...d.bbox], notes: [`Hillshade: light from ${azimuth}° at ${altitude}° (grey: 0 dark, 255 lit).`] };
}
const lerp = (stops, t) => { t = Math.min(1, Math.max(0, t)); const k = t * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(k)), f = k - i;
  return stops[i].map((c, m) => Math.round(c + (stops[i + 1][m] - c) * f)); };
const RAMP_SEQ = [[255, 255, 204], [253, 141, 60], [189, 0, 38], [60, 0, 20]], RAMP_DIV = [[33, 102, 172], [247, 247, 247], [178, 24, 43]], RAMP_ASPECT = [[255, 0, 0], [255, 255, 0], [0, 200, 0], [0, 200, 255], [0, 0, 255], [255, 0, 255], [255, 0, 0]];
const toImage = (d, values, ramp, lo, hi, note, flat = null) => {
  const n = d.width * d.height, rgba = new Uint8ClampedArray(n * 4);
  for (let k = 0; k < n; k++) { const v = values[k]; if (!Number.isFinite(v)) continue;
    const c = flat !== null && v === flat ? [200, 200, 200] : lerp(ramp, (v - lo) / ((hi - lo) || 1)); rgba[k * 4] = c[0]; rgba[k * 4 + 1] = c[1]; rgba[k * 4 + 2] = c[2]; rgba[k * 4 + 3] = 255; }
  return { kind: 'image', rgba, width: d.width, height: d.height, bbox: [...d.bbox], notes: [note] };
};
/** Slope as a picture (0° pale to steep dark red) with the range in its notes. */
export function slopeImage(d, zFactor = 1) {
  const { slope } = slopeAspect(d, zFactor), [lo, hi] = heightRange(slope);
  const top = Math.min(90, Math.max(5, Math.ceil(hi)));
  return toImage(d, slope, RAMP_SEQ, 0, top, `Slope in degrees: pale = 0°, dark red = ${top}° or more (steepest cell ${hi.toFixed(1)}°).`);
}
/** Aspect (the direction the ground faces) as a colour wheel: red N, yellow E, green S-E… grey = flat. */
export function aspectImage(d, zFactor = 1) {
  const { aspect } = slopeAspect(d, zFactor);
  return toImage(d, aspect, RAMP_ASPECT, 0, 360, 'Aspect: the direction each cell faces, as a colour wheel (red = north, then yellow, green, cyan = south, blue, magenta; grey = flat).', -1);
}
/** Height at a point of a DEM (nearest cell), NaN outside or on no data. */
export function sampleDem(d, x, y) {
  const i = Math.floor((x - d.bbox[0]) / (d.bbox[2] - d.bbox[0]) * d.width), j = Math.floor((d.bbox[3] - y) / (d.bbox[3] - d.bbox[1]) * d.height);
  return i < 0 || j < 0 || i >= d.width || j >= d.height ? NaN : d.values[j * d.width + i];
}
/** The DEM cut to the polygons: cells outside are no data, and the grid shrinks to the polygons' extent. */
export function clipDemToPolygons(d, polyFeatures) {
  const polys = polyFeatures.flatMap(f => polysOf(f.geometry)); if (!polys.length) throw new Error('The clip layer has no polygons.');
  const bb = bboxOf(polys), [dx, dy] = cellSize(d);
  const i0 = Math.max(0, Math.floor((bb[0] - d.bbox[0]) / dx)), i1 = Math.min(d.width - 1, Math.ceil((bb[2] - d.bbox[0]) / dx) - 1);
  const j0 = Math.max(0, Math.floor((d.bbox[3] - bb[3]) / dy)), j1 = Math.min(d.height - 1, Math.ceil((d.bbox[3] - bb[1]) / dy) - 1);
  if (i1 < i0 || j1 < j0) throw new Error('The polygons do not overlap the DEM.');
  const W = i1 - i0 + 1, H = j1 - j0 + 1, vals = new Float32Array(W * H).fill(NaN); let kept = 0;
  for (let j = 0; j < H; j++) { if (j % 32 === 0) prog(j / H, 'Clipping the grid'); for (let i = 0; i < W; i++) {
    const x = d.bbox[0] + (i0 + i + 0.5) * dx, y = d.bbox[3] - (j0 + j + 0.5) * dy;
    if (inAny(x, y, polys)) { const z = d.values[(j0 + j) * d.width + i0 + i]; vals[j * W + i] = z; if (Number.isFinite(z)) kept++; }
  } }
  if (!kept) throw new Error('No DEM cells fall inside the polygons.');
  const out = makeDem(vals, W, H, [d.bbox[0] + i0 * dx, d.bbox[3] - (j1 + 1) * dy, d.bbox[0] + (i1 + 1) * dx, d.bbox[3] - j0 * dy], [`Clipped to ${polys.length} polygon${polys.length === 1 ? '' : 's'}: ${kept} cells kept.`]);
  if (d.epsg) out.epsg = d.epsg; return out;
}
/** Polygons with the DEM's heights inside them: dem_count (cells), dem_min, dem_max, dem_mean, dem_median, dem_std. */
export function zonalStatistics(d, polygons, prefix = 'dem') {
  const [dx, dy] = cellSize(d), r = (v) => Math.round(v * 1000) / 1000;
  let zi = 0;
  return polygons.map(f => {
    prog(zi++ / polygons.length, `Polygon ${zi} of ${polygons.length}`);
    const ps = polysOf(f.geometry), bb = bboxOf(ps), vals = [];
    const i0 = Math.max(0, Math.floor((bb[0] - d.bbox[0]) / dx)), i1 = Math.min(d.width - 1, Math.ceil((bb[2] - d.bbox[0]) / dx) - 1);
    const j0 = Math.max(0, Math.floor((d.bbox[3] - bb[3]) / dy)), j1 = Math.min(d.height - 1, Math.ceil((d.bbox[3] - bb[1]) / dy) - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const z = d.values[j * d.width + i]; if (!Number.isFinite(z)) continue;
      if (inAny(d.bbox[0] + (i + 0.5) * dx, d.bbox[3] - (j + 0.5) * dy, ps)) vals.push(z); }
    const props = { ...f.properties, [`${prefix}_count`]: vals.length };
    if (vals.length) { vals.sort((a, b) => a - b); const m = vals.reduce((a, b) => a + b, 0) / vals.length, sd = Math.sqrt(vals.reduce((a, b) => a + (b - m) * (b - m), 0) / vals.length);
      Object.assign(props, { [`${prefix}_min`]: r(vals[0]), [`${prefix}_max`]: r(vals.at(-1)), [`${prefix}_mean`]: r(m),
        [`${prefix}_median`]: r(vals.length % 2 ? vals[(vals.length - 1) / 2] : (vals[vals.length / 2 - 1] + vals[vals.length / 2]) / 2), [`${prefix}_std`]: r(sd) }); }
    return asFeature(f.geometry, props);
  });
}
/** A − B on A's grid (B sampled at each cell centre). Result: the picture (blue = A lower, red = A higher) and the numbers,
 *  with the volume gained and lost (m³, A relative to B) over the cells both cover. */
export function demDifference(a, b) {
  const [dx, dy] = cellSize(a), diff = new Float32Array(a.width * a.height).fill(NaN); let gain = 0, loss = 0, n = 0, lo = Infinity, hi = -Infinity;
  for (let j = 0; j < a.height; j++) { if (j % 32 === 0) prog(j / a.height, 'Subtracting'); for (let i = 0; i < a.width; i++) {
    const za = a.values[j * a.width + i]; if (!Number.isFinite(za)) continue;
    const zb = sampleDem(b, a.bbox[0] + (i + 0.5) * dx, a.bbox[3] - (j + 0.5) * dy); if (!Number.isFinite(zb)) continue;
    const v = za - zb; diff[j * a.width + i] = v; n++; if (v > 0) gain += v * dx * dy; else loss -= v * dx * dy; if (v < lo) lo = v; if (v > hi) hi = v;
  } }
  if (!n) throw new Error('The two surfaces do not overlap.');
  const m = Math.max(Math.abs(lo), Math.abs(hi)) || 1;
  const img = toImage(a, diff, RAMP_DIV, -m, m, `Difference A − B: blue = A lower, white = same, red = A higher (±${m.toFixed(2)} m scale); ${n} cells.`);
  return { image: img, stats: { cells: n, min: lo, max: hi, gain, loss, net: gain - loss } };
}

// ---- merge, resample, clip a picture ----------------------------------------------------------------
const MAX_SIDE = 4096;                       // largest grid these tools make, cells a side (memory)
const isDem = (d) => d.kind === 'dem';
/** True where the cell at index s holds data: a real height, or a picture pixel that is not transparent. */
const hasData = (d, s) => isDem(d) ? Number.isFinite(d.values[s]) : d.rgba[s * 4 + 3] > 0;
function newRaster(like, W, H, bbox, notes) {
  if (isDem(like)) { const out = makeDem(new Float32Array(W * H).fill(NaN), W, H, bbox, notes); return out; }
  return { kind: 'image', rgba: new Uint8ClampedArray(W * H * 4), width: W, height: H, bbox, notes };
}
function copyCell(src, s, dst, t) {
  if (isDem(src)) dst.values[t] = src.values[s];
  else { const a = s * 4, b = t * 4; dst.rgba[b] = src.rgba[a]; dst.rgba[b + 1] = src.rgba[a + 1]; dst.rgba[b + 2] = src.rgba[a + 2]; dst.rgba[b + 3] = src.rgba[a + 3]; }
}
function finish(out, srcs) {
  if (isDem(out)) { const [lo, hi] = heightRange(out.values); out.min = lo; out.max = hi; }
  const e = srcs.map(s => s.epsg).filter(Boolean); if (e.length && e.every(x => x === e[0])) out.epsg = e[0];
  return out;
}
/**
 * Merge rasters of one kind (all DEMs, or all pictures) onto one grid that covers them all.
 * Where they overlap the FIRST one in the list that has data wins; gaps in it are filled from the later ones.
 * cell: the output cell size in metres (0 = the finest of the sources). Never more than 4096 cells a side:
 * the cell is raised and a note says so. Nearest cell, so heights are never blended.
 */
export function mosaicRasters(list, { cell = 0 } = {}) {
  if (!list || list.length < 2) throw new Error('Choose at least two rasters to merge.');
  if (list.some(d => d.kind !== list[0].kind)) throw new Error('DEMs and pictures cannot be merged together: merge the DEMs with each other and the pictures with each other.');
  const x0 = Math.min(...list.map(d => d.bbox[0])), y0 = Math.min(...list.map(d => d.bbox[1]));
  const x1 = Math.max(...list.map(d => d.bbox[2])), y1 = Math.max(...list.map(d => d.bbox[3]));
  const finest = Math.min(...list.map(d => Math.min(...cellSize(d))));
  let c = cell > 0 ? cell : finest; const notes = [];
  let W = Math.max(1, Math.round((x1 - x0) / c)), H = Math.max(1, Math.round((y1 - y0) / c));
  if (Math.max(W, H) > MAX_SIDE) {
    const k = Math.max(W, H) / MAX_SIDE; c *= k; W = Math.max(1, Math.round((x1 - x0) / c)); H = Math.max(1, Math.round((y1 - y0) / c));
    notes.push(`Cell size raised to ${c.toFixed(3)} m: the merged grid would have been more than ${MAX_SIDE} cells across.`);
  }
  const out = newRaster(list[0], W, H, [x0, y0, x1, y1], notes), cx = (x1 - x0) / W, cy = (y1 - y0) / H;
  let filled = 0;
  for (let j = 0; j < H; j++) {
    const y = y1 - (j + 0.5) * cy;
    for (let i = 0; i < W; i++) {
      const x = x0 + (i + 0.5) * cx;
      for (const d of list) {
        if (x < d.bbox[0] || x >= d.bbox[2] || y <= d.bbox[1] || y > d.bbox[3]) continue;
        const si = Math.min(d.width - 1, Math.floor((x - d.bbox[0]) / (d.bbox[2] - d.bbox[0]) * d.width));
        const sj = Math.min(d.height - 1, Math.floor((d.bbox[3] - y) / (d.bbox[3] - d.bbox[1]) * d.height));
        const s = sj * d.width + si;
        if (!hasData(d, s)) continue;
        copyCell(d, s, out, j * W + i); filled++; break;
      }
    }
  }
  if (!filled) throw new Error('The rasters have no data to merge.');
  notes.unshift(`Merged ${list.length} ${isDem(out) ? 'DEMs' : 'pictures'} onto a ${W} × ${H} grid of ${cx.toFixed(3)} × ${cy.toFixed(3)} m cells (where they overlap the first in the list wins).`);
  return finish(out, list);
}
/**
 * The same raster on a grid of another cell size (metres), covering the same area.
 * method: 'nearest' (keeps real values: for classes and heights you must not blend), 'bilinear' (smooth, for
 * enlarging), 'average' (box mean of the cells under each new cell: the right choice for shrinking).
 * Cells with no data never count towards an average or a bilinear blend.
 */
export function resampleRaster(d, { cell, method = 'nearest' } = {}) {
  if (!(cell > 0)) throw new Error('Give the new cell size in metres (more than 0).');
  const [x0, y0, x1, y1] = d.bbox, W = Math.max(1, Math.round((x1 - x0) / cell)), H = Math.max(1, Math.round((y1 - y0) / cell));
  if (Math.max(W, H) > MAX_SIDE) throw new Error(`A cell of ${cell} m would make a grid of ${W} × ${H}: more than ${MAX_SIDE} cells across. Use a larger cell.`);
  const cx = (x1 - x0) / W, cy = (y1 - y0) / H, sx = (x1 - x0) / d.width, sy = (y1 - y0) / d.height;
  const dem = isDem(d), out = newRaster(d, W, H, [...d.bbox], []);
  const at = (i, j) => Math.min(d.height - 1, Math.max(0, j)) * d.width + Math.min(d.width - 1, Math.max(0, i));
  const put = (t, acc) => {                                            // acc: [sum..., weight]
    if (dem) { out.values[t] = acc[1] > 0 ? acc[0] / acc[1] : NaN; return; }
    if (acc[4] > 0) { out.rgba[t * 4] = acc[0] / acc[4]; out.rgba[t * 4 + 1] = acc[1] / acc[4]; out.rgba[t * 4 + 2] = acc[2] / acc[4]; out.rgba[t * 4 + 3] = acc[3] / acc[5]; }
  };
  const add = (acc, s, w) => {
    if (dem) { const z = d.values[s]; if (Number.isFinite(z)) { acc[0] += z * w; acc[1] += w; } return; }
    const a = d.rgba[s * 4 + 3]; acc[5] += w; if (a > 0) { acc[0] += d.rgba[s * 4] * a * w; acc[1] += d.rgba[s * 4 + 1] * a * w; acc[2] += d.rgba[s * 4 + 2] * a * w; acc[3] += a * w; acc[4] += a * w; }
  };
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const t = j * W + i, x = x0 + (i + 0.5) * cx, y = y1 - (j + 0.5) * cy, fi = (x - x0) / sx, fj = (y1 - y) / sy;
    if (method === 'nearest' || (method === 'average' && cx <= sx && cy <= sy)) {
      const s = at(Math.floor(fi), Math.floor(fj)); if (hasData(d, s)) copyCell(d, s, out, t); continue;
    }
    const acc = dem ? [0, 0] : [0, 0, 0, 0, 0, 0];
    if (method === 'bilinear') {
      const gi = fi - 0.5, gj = fj - 0.5, i0 = Math.floor(gi), j0 = Math.floor(gj), tx = gi - i0, ty = gj - j0;
      for (const [di, dj, w] of [[0, 0, (1 - tx) * (1 - ty)], [1, 0, tx * (1 - ty)], [0, 1, (1 - tx) * ty], [1, 1, tx * ty]]) if (w > 0) add(acc, at(i0 + di, j0 + dj), w);
    } else {                                                            // average of the cells under this one
      const a0 = Math.max(0, Math.floor((x - cx / 2 - x0) / sx)), a1 = Math.min(d.width - 1, Math.ceil((x + cx / 2 - x0) / sx) - 1);
      const b0 = Math.max(0, Math.floor((y1 - y - cy / 2) / sy)), b1 = Math.min(d.height - 1, Math.ceil((y1 - y + cy / 2) / sy) - 1);
      for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) add(acc, b * d.width + a, 1);
    }
    put(t, acc);
  }
  out.notes.push(`Resampled (${method}) from ${d.width} × ${d.height} to ${W} × ${H} cells of ${cx.toFixed(3)} × ${cy.toFixed(3)} m.`);
  return finish(out, [d]);
}
/** A picture (orthophoto, hillshade…) cut to polygons: the area outside them becomes transparent and the picture is cropped to their extent. (DEMs: clipDemToPolygons.) */
export function clipImageToPolygons(d, polyFeatures) {
  const polys = polyFeatures.flatMap(f => polysOf(f.geometry)); if (!polys.length) throw new Error('The clip layer has no polygons.');
  const bb = bboxOf(polys), [dx, dy] = cellSize(d);
  const i0 = Math.max(0, Math.floor((bb[0] - d.bbox[0]) / dx)), i1 = Math.min(d.width - 1, Math.ceil((bb[2] - d.bbox[0]) / dx) - 1);
  const j0 = Math.max(0, Math.floor((d.bbox[3] - bb[3]) / dy)), j1 = Math.min(d.height - 1, Math.ceil((d.bbox[3] - bb[1]) / dy) - 1);
  if (i1 < i0 || j1 < j0) throw new Error('The polygons do not overlap the picture.');
  const W = i1 - i0 + 1, H = j1 - j0 + 1, rgba = new Uint8ClampedArray(W * H * 4); let kept = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = d.bbox[0] + (i0 + i + 0.5) * dx, y = d.bbox[3] - (j0 + j + 0.5) * dy;
    if (!inAny(x, y, polys)) continue;
    const s = ((j0 + j) * d.width + i0 + i) * 4, t = (j * W + i) * 4;
    rgba[t] = d.rgba[s]; rgba[t + 1] = d.rgba[s + 1]; rgba[t + 2] = d.rgba[s + 2]; rgba[t + 3] = d.rgba[s + 3]; if (d.rgba[s + 3]) kept++;
  }
  if (!kept) throw new Error('No picture pixels fall inside the polygons.');
  const out = { kind: 'image', rgba, width: W, height: H, bbox: [d.bbox[0] + i0 * dx, d.bbox[3] - (j1 + 1) * dy, d.bbox[0] + (i1 + 1) * dx, d.bbox[3] - j0 * dy],
                notes: [`Clipped to ${polys.length} polygon${polys.length === 1 ? '' : 's'}: ${kept.toLocaleString()} pixels kept, the rest transparent.`] };
  if (d.epsg) out.epsg = d.epsg; return out;
}
