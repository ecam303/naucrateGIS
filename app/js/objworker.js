// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// OBJ/MTL/texture loader running in a Web Worker (one per CPU core, see modelmanager.js).
//
// Why a custom parser instead of three.js OBJLoader:
//  * PRECISION. OBJLoader stores vertices straight into Float32 arrays. UTM eastings
//    (~380 000) and northings (~4 083 000) only keep ~0.25-0.5 m resolution in float32,
//    which visibly destroys centimetre-level photogrammetry. Here every coordinate is
//    parsed as float64 and the site origin is subtracted BEFORE converting to float32,
//    so local coordinates (tens of metres) keep sub-millimetre resolution.
//  * MEMORY. OBJLoader emits non-indexed geometry (3 vertices per triangle). We weld
//    shared position/uv pairs into an indexed mesh, typically ~5x smaller on the GPU.
//  * THREADS. Parsing and texture decoding happen off the main thread, in parallel,
//    so the viewer stays responsive while hundreds of models stream in.
//
// Normals in the OBJ are ignored: photogrammetric textures already contain the
// scene lighting, so textured models are drawn unlit by default (no normals needed).

import { jobKey, cacheGet, cachePut } from './cachestore.js';

self.onmessage = async (ev) => {
  let ck = null;
  if (ev.data.fieldKey) {                       // a field model: only the cache is used, no file is opened (fieldpack.js)
    const hit = await cacheGet(ev.data.fieldKey);
    if (!hit || !hit.parts?.length) { self.postMessage({ jobId: ev.data.jobId, ok: false, error: 'this model is not in the field cache any more (the cache was cleared or the browser freed its storage): prepare the field models again' }); return; }
    const tr = [];
    for (const p of hit.parts) { tr.push(p.positions.buffer, p.index.buffer); if (p.uvs) tr.push(p.uvs.buffer); }
    for (const bm of new Set(hit.parts.map(p => p.texture).filter(Boolean))) tr.push(bm);
    self.postMessage({ ...hit, jobId: ev.data.jobId, fromCache: true, cacheKey: ev.data.fieldKey }, tr);
    return;
  }
  const { jobId, objEntry, stem, siblings, origin, maxTex, manualOffset, crs, upAxis, maxTris, assumeCrs, swapXY, ownPrj, ownPrjName } = ev.data;
  try {
    const objFile = await asFile(objEntry);
    // Model cache (cachestore.js): the same model with the same files and settings is read back
    // instead of parsed. Any failure inside it just means a normal parse.
    ck = await jobKey(ev.data, objFile, asFile);
    if (ck) {
      const hit = await cacheGet(ck);
      if (hit && hit.parts?.length) {
        const tr = [];
        for (const p of hit.parts) { tr.push(p.positions.buffer, p.index.buffer); if (p.uvs) tr.push(p.uvs.buffer); }
        for (const bm of new Set(hit.parts.map(p => p.texture).filter(Boolean))) tr.push(bm);
        self.postMessage({ ...hit, jobId, fromCache: true, cacheKey: ck }, tr);
        return;
      }
    }
    // The file is read in chunks and never held as one string: a single JS string cannot exceed
    // about 0.5-1 GB, which used to stop very large OBJs before parsing even started.
    const head = await objFile.slice(0, 4096).text();
    // Georeferencing, in this order (see placement() below):
    //  1. up axis: Esri / CityEngine OBJ exports are Y-up -> turned to Z-up first;
    //  2. sidecar (.wld3 / offset file) > manual folder offset > coordinates as written;
    //  3. the .prj, when it names another grid than the project's: projected on the fly.
    let geo = await resolveGeoref(stem, siblings);
    if (!geo && manualOffset && manualOffset.some(v => v)) {
      geo = { kind: 'offset', source: 'manual folder offset', t: manualOffset };
    }
    const place = await placement(head, stem, siblings, geo, crs, upAxis, assumeCrs, ownPrj, ownPrjName);
    place.swap = !!swapXY;                               // folder setting: the file writes X = northing, Y = easting
    if (place.swap) place.notes.push('X and Y swapped (folder setting: X = northing)');
    const parser = makeOBJParser(origin, geo, place);
    {
      const reader = objFile.stream().getReader();
      const dec = new TextDecoder('utf-8');
      let tail = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        tail = parser.feed(tail + dec.decode(value, { stream: true }));
      }
      parser.feed(tail + dec.decode() + '\n');
    }
    const parsed = parser.finish();
    if (!parsed.triangles) {
      // nothing to draw: the file is empty (or has vertices but no faces). Say so, instead of
      // the placement / texture warnings that follow from an empty model.
      throw new Error(`this OBJ contains no geometry (${(objFile.size / 1e6).toFixed(2)} MB, no faces): the export was empty. ` +
        'In Metashape\'s Export Model dialog untick "Clip to boundary shapes" (an empty result usually means the boundary shape does not cover the model, or is in another coordinate system), then export again');
    }
    // Too many triangles for comfortable display: a simplified preview (vertex clustering). The
    // full model stays on disk and can be loaded in full per model ("Load full detail").
    let simplified = null;
    if (maxTris && parsed.triangles > maxTris) {
      const before = parsed.triangles;
      parsed.triangles = decimateParts(parsed.parts, maxTris, parsed.bbox);
      simplified = { from: before, to: parsed.triangles };
    }

    // Materials: read each referenced .mtl from the model's folder.
    const materials = {};
    const notes = [], texInfo = [];
    const mtls = [...siblings.keys()].filter(k => /\.mtl$/i.test(k));
    const libs = parsed.mtllibs.length ? parsed.mtllibs : [];
    if (!libs.length && mtls.length) {
      // no mtllib line: the MTL with the model's name, or the only MTL in the folder
      const m = matchName(stem, mtls) || (mtls.length === 1 ? mtls[0] : null);
      if (m) { libs.push(m); notes.push(`the OBJ names no material file; using ${siblings.get(m)?.name || m}`); }
    }
    for (const lib of libs) {
      let key = baseName(lib).toLowerCase();
      if (!siblings.has(key)) {
        // a naming mismatch (spaces / dashes / underscores, a renamed model): repair it here
        const m = matchName(baseName(lib), mtls) || matchName(stem, mtls) || (mtls.length === 1 ? mtls[0] : null);
        if (m) notes.push(`material file ${baseName(lib)} not found; matched to ${siblings.get(m)?.name || m}`);
        key = m;
      }
      if (!key) { notes.push(`material file ${baseName(lib)} not found next to the OBJ`); continue; }
      Object.assign(materials, parseMTL(await (await asFile(siblings.get(key))).text()));
    }
    // Fallback texture when the MTL is missing, names no texture, or names one that isn't
    // there: <model name>.jpg/.png (allowing for naming differences), else the only image.
    const images = [...siblings.keys()].filter(k => /\.(jpe?g|png|webp|bmp|tiff?)$/i.test(k));
    const fallbackTex = matchName(stem, images) || (images.length === 1 ? images[0] : null);

    const transfer = [];
    const out = [];
    const textureCache = new Map();   // same image used by several materials -> decode once
    for (const part of parsed.parts) {
      const mat = materials[part.material] || { color: [0.8, 0.8, 0.8], opacity: 1, map: null };
      let bitmap = null;
      let key = mat.map ? baseName(mat.map).toLowerCase() : null;
      if (parsed.hasUV && key && !siblings.has(key)) {
        // the MTL's texture name differs from the file (space vs _ or -, case, a renamed copy)
        const m = matchName(baseName(mat.map), images);
        if (m) { notes.push(`texture ${baseName(mat.map)} (named in the MTL) not found; matched to ${siblings.get(m)?.name || m}`); key = m; }
      }
      if (parsed.hasUV && (!key || !siblings.has(key))) {
        const fb = fallbackTex && (siblings.get(fallbackTex)?.name || fallbackTex);
        if (key) notes.push(`texture ${baseName(mat.map)} (named in the MTL) not found${fb ? `; using ${fb}` : ''}`);
        else if (fb && !materials[part.material]) notes.push(`no material for this model; using ${fb}`);
        key = fallbackTex;
      }
      if (key && parsed.hasUV) {
        if (!textureCache.has(key)) {
          const entry = siblings.get(key);
          textureCache.set(key, entry ? decodeTexture(await asFile(entry), maxTex, notes, texInfo) : null);
        }
        bitmap = await textureCache.get(key);
      }
      transfer.push(part.positions.buffer, part.index.buffer);
      if (part.uvs) transfer.push(part.uvs.buffer);
      out.push({ positions: part.positions, uvs: part.uvs, index: part.index,
                 color: mat.color, opacity: mat.opacity, texture: bitmap,
                 mapFile: key ? (siblings.get(key)?.name || key) : (mat.map ? baseName(mat.map) : null),      // for "export cropped OBJ"
                 materialName: part.material });
    }
    if (parsed.hasUV && !out.some(p => p.texture) && !notes.length)
      notes.push(images.length ? 'no texture could be matched to this model' : 'no texture image (jpg/png) next to the OBJ');
    if (!parsed.hasUV && images.length) {
      const named = Object.values(materials).find(m => m.map);
      notes.push(named
        ? `the OBJ has no texture coordinates (vt lines) although its MTL names a texture (${baseName(named.map)}), so the model was exported WITHOUT its texture: export it again with the texture ticked (Metashape: Export Model → Export texture)`
        : 'the OBJ has no texture coordinates (vt lines), so its texture cannot be shown');
    }
    // An ImageBitmap may only be transferred once, even if shared by two parts.
    for (const bm of new Set(out.map(p => p.texture).filter(Boolean))) transfer.push(bm);

    const focus = robustBox(parsed.parts);       // before the buffers are transferred
    const result = { ok: true, parts: out, bbox: parsed.bbox, focus,
                       triangles: parsed.triangles, bytes: objFile.size, simplified,
                       origin: parsed.origin,
                       georef: [geo ? geo.source : null, ...place.notes].filter(Boolean).join(' · ') || null,
                       // Raw coordinates far smaller than UTM values, no sidecar and no .prj:
                       // almost certainly a local model that is not georeferenced.
                       localUngeoreferenced: !geo && !place.crs && parsed.rawMaxAbs < 50000,
                       rawMaxAbs: parsed.rawMaxAbs,
                       rawBox: parsed.rawBox,
                       farNote: farNote(parsed, geo, place),
                       placementError: place.error || null,
                       textureNote: notes.length ? notes.join('; ') : null,
                       texInfo, cacheKey: ck,
                       textured: out.some(p => p.texture) };
    if (ck) await cachePut(ck, result);          // copied into the database now, before the buffers are transferred away
    self.postMessage({ jobId, ...result }, transfer);
  } catch (err) {
    const m = String(err && err.message || err);
    self.postMessage({ jobId, ok: false, error: /allocation|memory|Invalid (typed )?array length|Invalid string length|Map maximum size/i.test(m)
      ? `not enough memory to load this model (${m}). Export it with fewer faces (Metashape: Decimate Mesh, or export in tiles), or close other models and try again` : m });
  }
};

/**
 * "Focus box" for zooming: the 1st-99th percentile of the vertex coordinates on each
 * axis. Photogrammetry exports occasionally contain a few stray vertices (or a vertex at
 * 0,0,0); the full bounding box would then span kilometres and "zoom to" would show a
 * dot. Percentiles ignore those outliers. Up to ~30,000 vertices are sampled evenly,
 * which is plenty for percentiles and costs a few milliseconds.
 */
function robustBox(parts) {
  const total = parts.reduce((n, p) => n + p.positions.length / 3, 0);
  if (!total) return null;
  const step = Math.max(1, Math.floor(total / 30000));
  const xs = [], ys = [], zs = [];
  for (const p of parts) {
    const a = p.positions;
    for (let i = 0; i < a.length / 3; i += step) { xs.push(a[i * 3]); ys.push(a[i * 3 + 1]); zs.push(a[i * 3 + 2]); }
  }
  const q = (arr) => {
    arr.sort((x, y) => x - y);
    const at = (f) => arr[Math.min(arr.length - 1, Math.max(0, Math.round(f * (arr.length - 1))))];
    return [at(0.01), at(0.99)];
  };
  const [x, y, z] = [q(xs), q(ys), q(zs)];
  return [[x[0], y[0], z[0]], [x[1], y[1], z[1]]];
}

async function asFile(entry) { return entry instanceof File ? entry : entry.getFile(); }
function baseName(p) { return p.replace(/\\/g, '/').split('/').pop().trim(); }

/** Width and height from an image file's header (JPEG / PNG), without decoding it. */
async function imageSize(file) {
  const b = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  if (b[0] === 0x89 && b[1] === 0x50) {                         // PNG: IHDR
    const dv = new DataView(b.buffer);
    return [dv.getUint32(16), dv.getUint32(20)];
  }
  if (b[0] === 0xff && b[1] === 0xd8) {                         // JPEG: first SOFn marker
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
        return [(b[i + 7] << 8) | b[i + 8], (b[i + 5] << 8) | b[i + 6]];
      i += 2 + len;
    }
  }
  return null;
}

/** Decode an image off-thread, flipped for OBJ texture coordinates, capped at maxTex px.
 *  Large images are decoded straight to the reduced size (a 16k texture would otherwise
 *  need ~1 GB to decode in full and can fail). Problems are added to `notes`. */
async function decodeTexture(file, maxTex, notes = [], info = null) {
  // a texture too big to decode at the wanted size (memory) is tried again at half the size, never dropped
  for (let cap = maxTex; cap >= 1024; cap = Math.floor(cap / 2)) {
    const bm = await decodeTextureAt(file, cap, notes, info, cap > 1024 && cap > maxTex / 4);
    if (bm !== undefined) return bm;
    notes.push(`texture ${file.name || ''} was too large to decode at ${cap} px; trying ${Math.floor(cap / 2)} px`);
  }
  return null;
}
async function decodeTextureAt(file, maxTex, notes, info, mayRetry) {
  const name = file.name || 'texture';
  if (/\.tiff?$/i.test(name)) {
    notes.push(`texture ${name} is a TIFF, which browsers cannot read: export the model's texture as JPG or PNG`);
    return null;
  }
  try {
    const size = await imageSize(file).catch(() => null);
    if (size) {
      const scale = Math.min(1, maxTex / Math.max(size[0], size[1]));
      const opts = { imageOrientation: 'flipY' };
      if (scale < 1) Object.assign(opts, { resizeWidth: Math.max(1, Math.round(size[0] * scale)),
                                           resizeHeight: Math.max(1, Math.round(size[1] * scale)), resizeQuality: 'high' });
      const bm = await createImageBitmap(file, opts);
      if (info) info.push({ name, w0: size[0], h0: size[1], w: bm.width, h: bm.height });
      return bm;
    }
    const full = await createImageBitmap(file);
    const scale = Math.min(1, maxTex / Math.max(full.width, full.height));
    if (scale >= 1) {
      full.close();
      return await createImageBitmap(file, { imageOrientation: 'flipY' });
    }
    const w = Math.max(1, Math.round(full.width * scale));
    const h = Math.max(1, Math.round(full.height * scale));
    const bm = await createImageBitmap(full, { imageOrientation: 'flipY',
      resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
    full.close();
    return bm;
  } catch (e) {
    if (mayRetry && /memory|allocation|too large|resource/i.test(String(e && e.message))) return undefined;
    notes.push(`texture ${name} could not be read (${e && e.message || 'unknown image format'})`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Georeferencing sidecars (models exported in local coordinates)
// ---------------------------------------------------------------------------
// Returns null when no sidecar exists, otherwise a transform applied in float64:
//   kind 'offset':     world = local + t
//   kind 'similarity': world = s * R(theta) * (local - a) + b   (XY), Z: s*(z - az) + bz
// Formats handled:
//   <stem>.wld3            Esri 3D world file: 1 line = shift; 2 lines = shift+rotation+scale.
//                          Each line: "x,y,z X,Y,Z" (local point, then real-world point).
//   <stem>_offset.xyz,     Offset files (Pix4D style and similar): first 3 numbers = offset.
//   <stem>.xyz, offset.xyz (folder-wide offset.xyz applies to every model in the folder)
//   <stem>.json            ArcGIS "Export 3D Objects" style: looks for an offset/origin
//                          object or array with x, y, z. (Best effort: verify with a sample.)
async function resolveGeoref(stem, siblings) {
  const s = stem.toLowerCase();
  const read = async (name) => {
    const e = siblings.get(name);
    return e ? (await asFile(e)).text() : null;
  };
  let txt;
  if ((txt = await read(`${s}.wld3`))) {
    const lines = txt.split(/\r?\n/).map(l => (l.match(/-?\d+(\.\d+)?(e-?\d+)?/gi) || []).map(Number))
                     .filter(n => n.length >= 4);
    const pt = (n) => n.length >= 6 ? [[n[0], n[1], n[2]], [n[3], n[4], n[5]]]
                                    : [[n[0], n[1], 0], [n[2], n[3], 0]];
    if (lines.length === 1) {
      const [a, b] = pt(lines[0]);
      return { kind: 'offset', source: `${stem}.wld3`, t: [b[0] - a[0], b[1] - a[1], b[2] - a[2]] };
    }
    if (lines.length >= 2) {
      const [a1, b1] = pt(lines[0]), [a2, b2] = pt(lines[1]);
      const la = Math.atan2(a2[1] - a1[1], a2[0] - a1[0]), lb = Math.atan2(b2[1] - b1[1], b2[0] - b1[0]);
      const da = Math.hypot(a2[0] - a1[0], a2[1] - a1[1]), db = Math.hypot(b2[0] - b1[0], b2[1] - b1[1]);
      return { kind: 'similarity', source: `${stem}.wld3`, a: a1, b: b1,
               theta: lb - la, s: da > 0 ? db / da : 1 };
    }
  }
  for (const name of [`${s}_offset.xyz`, `${s}.xyz`, 'offset.xyz']) {
    if ((txt = await read(name))) {
      const n = (txt.match(/-?\d+(\.\d+)?(e-?\d+)?/gi) || []).map(Number);
      if (n.length >= 3) return { kind: 'offset', source: name, t: [n[0], n[1], n[2]] };
    }
  }
  if ((txt = await read(`${s}.json`))) {
    try {
      const t = findOffset(JSON.parse(txt));
      if (t) return { kind: 'offset', source: `${stem}.json`, t };
    } catch { /* not JSON we understand */ }
  }
  return null;
}

function findOffset(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 5) return null;
  for (const [k, v] of Object.entries(obj)) {
    if (/offset|origin|translation/i.test(k)) {
      if (Array.isArray(v) && v.length >= 3 && v.every(x => typeof x === 'number')) return v.slice(0, 3);
      if (v && typeof v === 'object') {
        const x = v.x ?? v.X, y = v.y ?? v.Y, z = v.z ?? v.Z ?? 0;
        if (typeof x === 'number' && typeof y === 'number') return [x, y, z];
      }
    }
  }
  for (const v of Object.values(obj)) {
    const r = findOffset(v, depth + 1);
    if (r) return r;
  }
  return null;
}

/**
 * How the raw OBJ coordinates become project coordinates, besides the sidecar:
 *  up:  'y' when the OBJ is Y-up. ArcGIS Pro's Export 3D Objects (Esri3DObject / ArcGIS
 *       Procedural Runtime, as CityEngine) writes x = east, y = up, z = south; its .wld3 is
 *       in the usual Z-up terms. (x, y, z) -> (x, -z, y) is a 90° turn about the x axis
 *       (not a mirror), so faces keep their orientation. Detected from the file header, or
 *       set per folder (Up axis: auto / Z / Y).
 *  crs: the linear map from the .prj's grid into the project CRS (proj.js), worked out at
 *       the model's own location; null when the grid is the project's or there is no .prj.
 */
async function placement(head, stem, siblings, geo, crsCode, upAxis = 'auto', assumeCrs = null, ownPrj = null, ownPrjName = '') {
  const notes = [];
  const esri = /Esri3DObject|ArcGIS Procedural Runtime|CityEngine/i.test(head);
  const up = upAxis === 'y' || (upAxis !== 'z' && esri) ? 'y' : 'z';
  if (up === 'y') notes.push(esri && upAxis === 'auto' ? 'Y-up (ArcGIS export) turned Z-up' : 'Y-up turned Z-up (folder setting)');
  // the .prj: <stem>.prj, else the only .prj in the folder
  const prjs = [...siblings.keys()].filter(k => /\.prj$/i.test(k));
  // The folder's single .prj is only trusted for an ArcGIS export or a model with a .wld3,
  // so an OBJ written in UTM (e.g. a part saved by Divide) next to one is not projected twice.
  const own = `${stem.toLowerCase()}.prj`;
  const key = siblings.has(own) ? own : (prjs.length === 1 && (esri || geo?.source?.endsWith('.wld3'))) ? prjs[0] : null;
  let crs = null, error = null;
  // (any projected grid of the EPSG register can be a source or the project's grid: proj.js loads its table when a grid
  // is not one of the built-in ones. A project with no coordinate system, crsCode 0, takes every model as written.)
  const NO_DST = (c) => (c ? `project CRS EPSG:${c} is not one the viewer can project into` : 'the project has no coordinate system: coordinates used as written');
  if (ownPrj) {
    // a .prj chosen by the person for this folder (Reproject / fix position): it wins over any .prj beside the files
    const { crsFromPrjWithBook, needCrs, gridToGrid } = await import('./proj.js');
    const src = await crsFromPrjWithBook(ownPrj), dst = await needCrs(crsCode);
    if (src.error) { error = `${ownPrjName || 'chosen .prj'}: ${src.error}; coordinates used as written`; notes.push(error); }
    else if (!dst) notes.push(NO_DST(crsCode));
    else crs = { src, dst, gridToGrid, file: `${ownPrjName || 'chosen .prj'} (chosen by hand)` };
  } else if (key) {
    const { crsFromPrjWithBook, needCrs, gridToGrid } = await import('./proj.js');
    const src = await crsFromPrjWithBook(await (await asFile(siblings.get(key))).text());
    const dst = await needCrs(crsCode);
    if (src.error) { error = `${siblings.get(key)?.name || key}: ${src.error}; coordinates used as written`; notes.push(error); }
    else if (!dst) { notes.push(NO_DST(crsCode)); }
    else crs = { src, dst, gridToGrid, file: siblings.get(key)?.name || key };
  }
  // no .prj: the folder may say which grid the files are in (Folder setting "Coordinate system when there is no .prj")
  if (!key && !ownPrj && assumeCrs && +assumeCrs !== +crsCode) {
    const { needCrs, gridToGrid } = await import('./proj.js');
    const src = await needCrs(assumeCrs), dst = await needCrs(crsCode);
    if (!crsCode) { /* no coordinate system: nothing to project into, and nothing to say for every model */ }
    else if (!src || !dst) notes.push(`EPSG:${assumeCrs} is not one the viewer can project: coordinates used as written`);
    else crs = { src, dst, gridToGrid, file: `assumed EPSG:${assumeCrs} (folder setting)` };
  }
  return { up, crs, notes, error };
}

/** A model that lands far from the site (the origin is the first model's place): say so, and say what probably went wrong. */
function farNote(parsed, geo, place) {
  try {
    const bb = parsed.bbox, o = parsed.origin; if (!bb || !o) return null;
    const cx = (bb[0][0] + bb[1][0]) / 2, cy = (bb[0][1] + bb[1][1]) / 2, d = Math.hypot(cx, cy);
    if (d < 100000) return null;
    const km = Math.round(d / 1000).toLocaleString();
    const r = parsed.rawBox; let swapNear = false;
    if (r && !geo && !place.crs && !place.swap) {
      const rx = (r[0][0] + r[1][0]) / 2, ry = (r[0][1] + r[1][1]) / 2;
      swapNear = Math.hypot(ry - o[0], rx - o[1]) < 100000;
    }
    return `This model lies ${km} km from the site (and is drawn coarse and blocky there). ` + (swapNear
      ? 'Its X looks like a northing and its Y like an easting: use "Reproject / fix position…" and choose X = Northing.'
      : 'Its coordinates are probably in another coordinate system, or swapped, or local: use "Reproject / fix position…".');
  } catch { return null; }
}

function makeTransform(geo) {
  if (!geo) return null;
  if (geo.kind === 'offset') {
    const [tx, ty, tz] = geo.t;
    return (x, y, z, out) => { out[0] = x + tx; out[1] = y + ty; out[2] = z + tz; };
  }
  const { a, b, s } = geo, c = Math.cos(geo.theta) * s, sn = Math.sin(geo.theta) * s;
  return (x, y, z, out) => {
    const dx = x - a[0], dy = y - a[1];
    out[0] = b[0] + c * dx - sn * dy;
    out[1] = b[1] + sn * dx + c * dy;
    out[2] = b[2] + s * (z - a[2]);
  };
}


/** Find the file meant by `name` among `candidates` (lower-case file names) when the names
 *  differ only in spelling: case, spaces vs "_" or "-", dots, a doubled separator, or a
 *  small typo. In order of safety:
 *    1. equal once case, separators and the extension are ignored ("V SoS 2026.jpg" = "v_sos-2026.JPG");
 *    2. one name contains the other ("V_SoS_2026_texture.jpg" for "V_SoS_2026");
 *    3. very similar (edit distance <= 15% of the length), and clearly better than the
 *       runner-up, so tiles like model_u1_v1 / model_u1_v2 are never confused.
 *  Returns the candidate, or null. */
function matchName(name, candidates) {
  const norm = (n) => String(n).toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[\s_.\-]+/g, '');
  const want = norm(baseName(name));
  if (!want || !candidates.length) return null;
  const c = candidates.map(k => [k, norm(k)]);
  const eq = c.filter(([, n]) => n === want);
  if (eq.length === 1) return eq[0][0];
  if (eq.length > 1) return eq.find(([k]) => /\.(jpe?g|png|webp|mtl)$/i.test(k))?.[0] || eq[0][0];
  const sub = c.filter(([, n]) => n.length >= 4 && want.length >= 4 && (n.includes(want) || want.includes(n)));
  if (sub.length === 1) return sub[0][0];
  const scored = c.map(([k, n]) => [k, lev(n, want) / Math.max(n.length, want.length)]).sort((a, b) => a[1] - b[1]);
  if (scored[0][1] <= 0.15 && (scored.length === 1 || scored[1][1] - scored[0][1] >= 0.1)) return scored[0][0];
  return null;
}
function lev(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length];
}

/** Minimal MTL: Kd, d/Tr, map_Kd (enough for photogrammetry exports). */
/** The file name of a map_Kd line, without its options (-s 1 1 1, -bm 0.5, -clamp on…),
 *  keeping spaces inside the name ("map_Kd V SoS 2026.jpg" -> "V SoS 2026.jpg"). */
function textureName(rest) {
  const t = rest.split(/\s+/);
  let i = 0;
  while (i < t.length - 1 && t[i].startsWith('-')) {
    i++;
    while (i < t.length - 1 && /^(-?[\d.]+(e-?\d+)?|on|off)$/i.test(t[i])) i++;
  }
  return t.slice(i).join(' ').replace(/^"|"$/g, '');
}

function parseMTL(text) {
  const mats = {};
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const sp = line.indexOf(' ');
    const key = (sp < 0 ? line : line.slice(0, sp)).toLowerCase();
    const rest = sp < 0 ? '' : line.slice(sp + 1).trim();
    if (key === 'newmtl') { cur = mats[rest] = { color: [1, 1, 1], opacity: 1, map: null }; }
    else if (!cur) continue;
    else if (key === 'kd') cur.color = rest.split(/\s+/).slice(0, 3).map(Number);
    else if (key === 'd') cur.opacity = Number(rest);
    else if (key === 'tr') cur.opacity = 1 - Number(rest);
    else if (key === 'map_kd') cur.map = textureName(rest);
  }
  return mats;
}

/**
 * Parse OBJ text into indexed parts, one per material.
 * origin: [E, N, Z] subtracted in float64 before float32 conversion.
 */
/** Growable typed arrays (a plain JS array costs ~8 bytes per number and its boxed-number
 *  growth is slow for millions of values). */
class GrowF32 {
  constructor(c = 1 << 16) { this.a = new Float32Array(c); this.n = 0; }
  _g(m) { let c = this.a.length; while (c < this.n + m) c *= 2; const b = new Float32Array(c); b.set(this.a.subarray(0, this.n)); this.a = b; }
  push2(x, y) { if (this.n + 2 > this.a.length) this._g(2); this.a[this.n++] = x; this.a[this.n++] = y; }
  push3(x, y, z) { if (this.n + 3 > this.a.length) this._g(3); this.a[this.n++] = x; this.a[this.n++] = y; this.a[this.n++] = z; }
  done() { return this.n === this.a.length ? this.a : this.a.slice(0, this.n); }
}
class GrowU32 {
  constructor(c = 1 << 16) { this.a = new Uint32Array(c); this.n = 0; }
  push3(x, y, z) {
    if (this.n + 3 > this.a.length) { const b = new Uint32Array(this.a.length * 2); b.set(this.a.subarray(0, this.n)); this.a = b; }
    this.a[this.n++] = x; this.a[this.n++] = y; this.a[this.n++] = z;
  }
}
/** Open-addressing hash table: numeric key (up to 2^53) -> int. Replaces a JS Map, which cannot
 *  hold more than ~16.7 million entries and is far heavier per entry. */
class WeldTable {
  constructor() { this.cap = 1 << 16; this.keys = new Float64Array(this.cap).fill(-1); this.vals = new Int32Array(this.cap); this.size = 0; }
  static hash(key) {
    const lo = key >>> 0, hi = Math.floor(key / 4294967296);
    let h = Math.imul(lo ^ Math.imul(hi, 0x9E3779B1), 0x85EBCA6B);
    h ^= h >>> 15; h = Math.imul(h, 0xC2B2AE35); return (h ^ (h >>> 13)) >>> 0;
  }
  get(key) {
    const mask = this.cap - 1; let h = WeldTable.hash(key) & mask;
    for (;;) { const k = this.keys[h]; if (k === -1) return -1; if (k === key) return this.vals[h]; h = (h + 1) & mask; }
  }
  set(key, val) {
    if ((this.size + 1) * 2 > this.cap) this._grow();
    const mask = this.cap - 1; let h = WeldTable.hash(key) & mask;
    while (this.keys[h] !== -1) h = (h + 1) & mask;
    this.keys[h] = key; this.vals[h] = val; this.size++;
  }
  _grow() {
    const ok = this.keys, ov = this.vals;
    this.cap *= 2; this.keys = new Float64Array(this.cap).fill(-1); this.vals = new Int32Array(this.cap); this.size = 0;
    for (let i = 0; i < ok.length; i++) if (ok[i] !== -1) this.set(ok[i], ov[i]);
  }
}

/**
 * Incremental OBJ parser: feed(text) takes any number of complete lines plus a partial last
 * line, parses the lines and returns the unparsed remainder; finish() returns the result.
 */
function makeOBJParser(origin, geo, place = { up: 'z', crs: null, notes: [] }) {
  const xf0 = makeTransform(geo);
  const yUp = place.up === 'y';
  let lin = undefined;                               // grid -> project CRS (worked out at the first vertex)
  const xf = (yUp || xf0 || place.crs || place.swap) ? (X, Y, Z, out) => {
    if (place.swap) { const t = X; X = Y; Y = t; }      // before everything else: the axes as the file means them
    if (yUp) { const n = -Z; Z = Y; Y = n; }          // (x, y, z) Y-up -> (x, -z, y) Z-up
    if (xf0) { xf0(X, Y, Z, out); X = out[0]; Y = out[1]; Z = out[2]; }
    if (place.crs) {
      if (lin === undefined) {
        lin = place.crs.gridToGrid(place.crs.src, place.crs.dst, X, Y);
        place.notes.push(`${place.crs.file}: ${place.crs.src.name || 'grid'} → ${place.crs.dst.name}` +
          (lin ? ` (turned ${lin.convergence.toFixed(3)}°, scale ${lin.scale.toFixed(6)})` : ' (same grid)'));
      }
      if (lin) {
        const dx = X - lin.at[0], dy = Y - lin.at[1];
        X = lin.t[0] + lin.m[0] * dx + lin.m[1] * dy;
        Y = lin.t[1] + lin.m[2] * dx + lin.m[3] * dy;
      }
    }
    out[0] = X; out[1] = Y; out[2] = Z;
  } : null;
  const w = [0, 0, 0];
  let ox, oy, oz;
  if (origin) [ox, oy, oz] = origin;
  let rawMaxAbs = 0;
  const rawMn = [Infinity, Infinity, Infinity], rawMx = [-Infinity, -Infinity, -Infinity];   // the range as written in the file
  let vx = new Float64Array(1 << 16), vn = 0;       // xyz triples
  let tx = new Float32Array(1 << 15), tn = 0;       // uv pairs
  const mtllibs = [];
  const parts = new Map();                           // material -> builder
  let cur = null;
  const getPart = (name) => {
    if (!parts.has(name)) parts.set(name, { name, map: new WeldTable(), pos: new GrowF32(), uv: new GrowF32(), idx: new GrowU32(), n: 0 });
    return parts.get(name);
  };
  let triangles = 0;
  const minB = [Infinity, Infinity, Infinity], maxB = [-Infinity, -Infinity, -Infinity];
  const fv = [], ft = [], local = [];

  /** Parse the complete lines of `text`; returns the unfinished last line (if any). */
  function feed(text) {
    const last = text.lastIndexOf('\n');
    if (last < 0) return text;
    let start = 0;
    const len = last + 1;
    while (start < len) {
      let end = text.indexOf('\n', start);
      if (end < 0 || end >= len) end = len - 1;
      const c0 = text.charCodeAt(start), c1 = text.charCodeAt(start + 1);
      if (c0 === 118 /* v */) {
        if (c1 === 32 || c1 === 9) {                   // "v x y z"
          const t = text.slice(start + 2, end).trim().split(/\s+/);
          if (vn + 3 > vx.length) { const n = new Float64Array(vx.length * 2); n.set(vx); vx = n; }
          vx[vn++] = +t[0]; vx[vn++] = +t[1]; vx[vn++] = +t[2];
        } else if (c1 === 116 /* t */) {                // "vt u v"
          const t = text.slice(start + 3, end).trim().split(/\s+/);
          if (tn + 2 > tx.length) { const n = new Float32Array(tx.length * 2); n.set(tx); tx = n; }
          tx[tn++] = +t[0]; tx[tn++] = +t[1];
        }
      } else if (c0 === 102 /* f */ && (c1 === 32 || c1 === 9)) {
        if (!cur) cur = getPart('');
        const toks = text.slice(start + 2, end).trim().split(/\s+/);
        fv.length = 0; ft.length = 0;
        const nV = vn / 3, nT = tn / 2;
        let bad = false;
        for (const tok of toks) {
          const s1 = tok.indexOf('/');
          let vi = parseInt(s1 < 0 ? tok : tok.slice(0, s1), 10);
          vi = vi < 0 ? nV + vi : vi - 1;
          let ti = -1;
          if (s1 >= 0) {
            const s2 = tok.indexOf('/', s1 + 1);
            const ts = s2 < 0 ? tok.slice(s1 + 1) : tok.slice(s1 + 1, s2);
            if (ts.length) { ti = parseInt(ts, 10); ti = ti < 0 ? nT + ti : ti - 1; }
          }
          if (!(vi >= 0 && vi < nV)) bad = true;      // an index that points nowhere: skip this face
          fv.push(vi); ft.push(ti);
        }
        if (!bad) {
          // Fan-triangulate polygons; weld identical (position, uv) pairs into one index.
          local.length = 0;
          for (let k = 0; k < fv.length; k++) {
            const key = fv[k] * 16777216 + (ft[k] + 1);   // exact up to 2^29 vertices, 2^24 uvs
            let id = cur.map.get(key);
            if (id < 0) {
              id = cur.n++;
              cur.map.set(key, id);
              const p = fv[k] * 3;
              let X = vx[p], Y = vx[p + 1], Z = vx[p + 2];
              const m = Math.max(Math.abs(X), Math.abs(Y));
              if (m > rawMaxAbs) rawMaxAbs = m;
              if (X < rawMn[0]) rawMn[0] = X; if (X > rawMx[0]) rawMx[0] = X; if (Y < rawMn[1]) rawMn[1] = Y; if (Y > rawMx[1]) rawMx[1] = Y; if (Z < rawMn[2]) rawMn[2] = Z; if (Z > rawMx[2]) rawMx[2] = Z;
              if (xf) { xf(X, Y, Z, w); X = w[0]; Y = w[1]; Z = w[2]; }
              if (ox === undefined) {
                // First model of a new project defines the site origin: rounded to 100 m in
                // plan and 1 m in height so it is a readable, stable number.
                ox = Math.round(X / 100) * 100; oy = Math.round(Y / 100) * 100; oz = Math.floor(Z);
              }
              const x = X - ox, y = Y - oy, z = Z - oz;   // float64 subtraction, then float32
              cur.pos.push3(x, y, z);
              if (x < minB[0]) minB[0] = x; if (x > maxB[0]) maxB[0] = x;
              if (y < minB[1]) minB[1] = y; if (y > maxB[1]) maxB[1] = y;
              if (z < minB[2]) minB[2] = z; if (z > maxB[2]) maxB[2] = z;
              if (ft[k] >= 0) cur.uv.push2(tx[ft[k] * 2], tx[ft[k] * 2 + 1]); else cur.uv.push2(0, 0);
            }
            local.push(id);
          }
          for (let k = 1; k + 1 < local.length; k++) {
            cur.idx.push3(local[0], local[k], local[k + 1]);
            triangles++;
          }
        }
      } else if (c0 === 117 && text.startsWith('usemtl', start)) {
        cur = getPart(text.slice(start + 6, end).trim());
      } else if (c0 === 109 && text.startsWith('mtllib', start)) {
        mtllibs.push(text.slice(start + 6, end).trim());
      }
      start = end + 1;
    }
    return text.slice(len);
  }

  function finish() {
    const hasUV = tn > 0;
    const outParts = [];
    for (const p of parts.values()) {
      if (!p.idx.n) continue;
      outParts.push({
        material: p.name,
        positions: p.pos.done(),
        uvs: hasUV ? p.uv.done() : null,
        index: p.n > 65535 ? p.idx.a.slice(0, p.idx.n) : Uint16Array.from(p.idx.a.subarray(0, p.idx.n)),
      });
    }
    return { parts: outParts, mtllibs, hasUV, triangles, rawMaxAbs, rawBox: [rawMn, rawMx],
             origin: ox === undefined ? origin : [ox, oy, oz],
             bbox: triangles ? [minB, maxB] : null };
  }
  return { feed, finish };
}

/**
 * Simplify the parts in place to about `target` triangles in total, by VERTEX CLUSTERING: space is
 * cut into cubic cells, all vertices in a cell become one (their average position, the texture
 * coordinate of the first), and triangles that collapse are dropped. Fast, needs no neighbour
 * lists, and keeps the overall shape of photogrammetry surfaces; fine detail is lost, which is
 * what a preview is for. Returns the new triangle count.
 */
function decimateParts(parts, target, bbox) {
  const total = parts.reduce((n, p) => n + p.index.length / 3, 0);
  const ext = Math.max(bbox[1][0] - bbox[0][0], bbox[1][1] - bbox[0][1], bbox[1][2] - bbox[0][2], 1e-6);
  const minC = ext / 60000;                           // keeps the cell index well inside 2^53
  const lo = bbox[0];
  for (const part of parts) {
    const share = Math.max(2000, Math.round(target * (part.index.length / 3) / total));
    const P = part.positions, nv = P.length / 3, I = part.index;
    // choose a cell size that gives about `share` triangles: start from the surface-like estimate
    // (triangles ~ 2 x occupied cells, cells ~ area / c^2) and correct a few times by measuring
    let c = Math.max(minC, ext / Math.sqrt(share / 2) * 0.9);
    let best = null;
    for (let iter = 0; iter < 6; iter++) {
      const r = clusterOnce(P, part.uvs, I, nv, lo, c);
      best = r;
      const t = r.index.length / 3;
      if (t <= share && t >= share * 0.6) break;
      c = Math.max(minC, c * Math.pow(t / share, 0.5));
      if (t < share * 0.6 && c <= minC) break;
    }
    part.positions = best.positions; part.uvs = best.uvs; part.index = best.index;
  }
  return parts.reduce((n, p) => n + p.index.length / 3, 0);
}
function clusterOnce(P, UV, I, nv, lo, c) {
  const inv = 1 / c;
  // cells per axis, for the linear cell key
  let maxx = -Infinity, maxy = -Infinity, maxz = -Infinity;
  for (let i = 0; i < nv; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    if (x > maxx) maxx = x; if (y > maxy) maxy = y; if (z > maxz) maxz = z;
  }
  const nx = Math.floor((maxx - lo[0]) * inv) + 2, ny = Math.floor((maxy - lo[1]) * inv) + 2;
  const table = new WeldTable();
  const map = new Int32Array(nv);                      // old vertex -> cluster id
  let n = 0, sx = new Float64Array(1 << 16), sy = new Float64Array(1 << 16), sz = new Float64Array(1 << 16);
  let cnt = new Int32Array(1 << 16), first = new Int32Array(1 << 16);
  for (let i = 0; i < nv; i++) {
    const ix = Math.max(0, Math.floor((P[i * 3] - lo[0]) * inv)), iy = Math.max(0, Math.floor((P[i * 3 + 1] - lo[1]) * inv)), iz = Math.max(0, Math.floor((P[i * 3 + 2] - lo[2]) * inv));
    const key = ix + nx * (iy + ny * iz);
    let id = table.get(key);
    if (id < 0) {
      id = n++; table.set(key, id);
      if (id >= sx.length) {
        const g = (a, T) => { const b = new T(a.length * 2); b.set(a); return b; };
        sx = g(sx, Float64Array); sy = g(sy, Float64Array); sz = g(sz, Float64Array); cnt = g(cnt, Int32Array); first = g(first, Int32Array);
      }
      first[id] = i; cnt[id] = 0; sx[id] = sy[id] = sz[id] = 0;
    }
    cnt[id]++; sx[id] += P[i * 3]; sy[id] += P[i * 3 + 1]; sz[id] += P[i * 3 + 2];
    map[i] = id;
  }
  const positions = new Float32Array(n * 3), uvs = UV ? new Float32Array(n * 2) : null;
  for (let k = 0; k < n; k++) {
    positions[k * 3] = sx[k] / cnt[k]; positions[k * 3 + 1] = sy[k] / cnt[k]; positions[k * 3 + 2] = sz[k] / cnt[k];
    if (uvs) { uvs[k * 2] = UV[first[k] * 2]; uvs[k * 2 + 1] = UV[first[k] * 2 + 1]; }
  }
  const out = new Uint32Array(I.length); let m = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = map[I[t]], b = map[I[t + 1]], d = map[I[t + 2]];
    if (a !== b && b !== d && a !== d) { out[m++] = a; out[m++] = b; out[m++] = d; }
  }
  const index = n > 65535 ? out.slice(0, m) : Uint16Array.from(out.subarray(0, m));
  return { positions, uvs, index };
}
