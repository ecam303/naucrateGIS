// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Rasters from file (Project → Rasters): GeoTIFF / Cloud-Optimised GeoTIFF, or an ordinary
// image (JPG / PNG / TIFF) with its world file (.jgw / .pgw / .tfw / .wld).
//
// What is read
//  * DEM (one band of heights: float, or 16/32-bit integers): drawn as a 3D surface, coloured
//    by height and shaded.
//  * Image (RGB / RGBA, or one 8-bit band such as a hillshade): drawn as a picture, either flat
//    at a chosen height or laid on a DEM raster.
//  Big rasters are read at a reduced size (at most `maxDim` pixels on the longer side): a
//  GeoTIFF with overviews is read from the smallest overview that is large enough (overviewFor),
//  otherwise resampled while reading, so a 20 000 px orthophoto does not have to fit in memory.
//
// Coordinates
//  The raster's position comes from its GeoTIFF tags (tie point + pixel size) or from the
//  world file. It is assumed to be in the project CRS (EPSG:32635 by default): rasters are not
//  reprojected; a GeoTIFF that declares another EPSG code is flagged. Rotated rasters (world
//  file terms B / D not 0, or a GeoTIFF ModelTransformation) are drawn unrotated, with a note.

import { fromBlob } from '../vendor/geotiff.js';

/** A raster with no position is shown at this size until it is put in its place: 1 cm for each pixel, so a scanned
 *  plan of a thousand pixels is ten metres across, the size of a trench and not of an island. The number means nothing
 *  else: georeferencing replaces it. */
export const UNPLACED_M_PER_PX = 0.01;
const unplacedNote = (name) => `${name} has no position (no GeoTIFF tags and no world file). It is shown where you were looking, at 1 cm for each pixel, so that you can see it: put it in its place with Georeference (control points, or drag it by hand).`;

/** Read a world file: 6 lines A D B E C F. x = A*col + B*row + C, y = D*col + E*row + F, with
 *  C, F the centre of the top-left pixel. Returns { A, D, B, E, C, F }. */
export function parseWorldFile(text) {
  const v = String(text).split(/\s+/).filter(Boolean).slice(0, 6).map(Number);
  if (v.length < 6 || v.some(n => !Number.isFinite(n))) throw new Error('the world file does not have 6 numbers');
  const [A, D, B, E, C, F] = v;
  return { A, D, B, E, C, F };
}
function bboxFromWorld(w, width, height) {
  const x0 = w.C - w.A / 2, yTop = w.F - w.E / 2;
  return [x0, yTop + w.E * height, x0 + w.A * width, yTop];       // E is negative (north up)
}

const isTiff = (name) => /\.tiff?$/i.test(name);

/**
 * file: the raster (File); world: its world file (File) or null. In place of a File, a GeoTIFF read some other way can be
 * given as { name, openTiff: () => Promise<GeoTIFF> }: the hosted copy reads IKAROS's rasters over HTTP (ikaros/rasters.js).
 * Returns { name, kind: 'dem' | 'image', width, height, bbox: [xmin, ymin, xmax, ymax],
 *           values (Float32Array, NaN = no data) | rgba (Uint8ClampedArray), min, max,
 *           srcWidth, srcHeight, epsg, notes: [] }.
 */
export async function readRaster(file, world = null, maxDim = 1024) {
  const notes = [];
  const out = { name: file.name, notes, epsg: null };
  const fit = (w, h) => { const k = Math.min(1, maxDim / Math.max(w, h)); return [Math.max(2, Math.round(w * k)), Math.max(2, Math.round(h * k))]; };

  if (file.openTiff || isTiff(file.name)) {
    const tiff = file.openTiff ? await file.openTiff() : await fromBlob(file);
    const img = await tiff.getImage();
    const W = img.getWidth(), H = img.getHeight();
    out.srcWidth = W; out.srcHeight = H;
    const [w, h] = fit(W, H);
    // position: GeoTIFF tags, else the world file
    let bbox = null;
    try { bbox = img.getBoundingBox(); } catch { /* no georeferencing tags */ }
    if (world) {
      const wf = parseWorldFile(await world.text());
      if (wf.B || wf.D) notes.push('The world file has a rotation: drawn without it.');
      if (!bbox) bbox = bboxFromWorld(wf, W, H);
    }
    // No position at all (a scanned plan, a photograph): it is read all the same, so that it can be seen and put in
    // its place by hand. Its box is a placeholder in metres from (0, 0) at UNPLACED_M_PER_PX; the caller moves it to
    // where the user is looking (out.unplaced tells it to, and that nothing about its position is known).
    if (!bbox) { bbox = [0, 0, W * UNPLACED_M_PER_PX, H * UNPLACED_M_PER_PX]; out.unplaced = true; notes.push(unplacedNote(file.name)); }
    if (img.fileDirectory?.ModelTransformation) notes.push('The GeoTIFF is rotated (ModelTransformation): drawn without the rotation.');
    const keys = img.getGeoKeys?.() || {};
    out.epsg = keys.ProjectedCSTypeGeoKey || keys.GeographicTypeGeoKey || null;
    if (out.epsg === 32767) out.epsg = null;                         // "user defined"
    out.bbox = bbox;
    out.width = w; out.height = h;
    const spp = img.getSamplesPerPixel();
    // the pixels are read from the smallest overview that still has w × h pixels (the position, no-data value and
    // band layout come from the full-resolution image, which overviews do not repeat)
    const src = await overviewFor(tiff, img, w, h);
    if (w < W) notes.push(`Read at ${w} × ${h} px (the file is ${W} × ${H}${src !== img ? `, read from its ${src.getWidth()} × ${src.getHeight()} overview` : ''}).`);

    const bits = img.getBitsPerSample?.() ?? img.fileDirectory?.BitsPerSample?.[0] ?? 8;
    const format = img.fileDirectory?.SampleFormat?.[0] ?? 1;       // 1 uint, 2 int, 3 float
    if (spp === 1 && (format === 3 || bits >= 16)) {
      // DEM: heights
      out.kind = 'dem';
      const nd = img.getGDALNoData?.();
      // Nearest neighbour, not bilinear: bilinear reduction mixes the no-data value (e.g.
      // -32767 in TanDEM-X, -9999 in many others) with real heights along the data's edges,
      // giving values like -16000 that no longer match the no-data tag. Those became the
      // "legs" hanging down from the surface. Nearest keeps every value a real sample.
      const r = await src.readRasters({ samples: [0], width: w, height: h, resampleMethod: 'nearest', interleave: true });
      const vals = new Float32Array(w * h);
      for (let i = 0; i < vals.length; i++) vals[i] = r[i];
      const dropped = cleanHeights(vals, nd);
      if (dropped.sentinel) notes.push(`${dropped.sentinel.toLocaleString()} cells with the no-data value ${dropped.sentinelValue} left open.`);
      if (dropped.outliers) notes.push(`${dropped.outliers.toLocaleString()} cells far outside the DEM's height range (below ${dropped.lo.toFixed(1)} or above ${dropped.hi.toFixed(1)} m) treated as no data.`);
      if (!Number.isFinite(dropped.min)) throw new Error('the DEM has no valid heights');
      Object.assign(out, { values: vals, min: dropped.min, max: dropped.max });
    } else {
      // picture: RGB(A), or one 8-bit band (greyscale, e.g. a hillshade)
      out.kind = 'image';
      const rgba = new Uint8ClampedArray(w * h * 4);
      if (spp >= 3) {
        const r = await src.readRGB({ width: w, height: h, resampleMethod: 'bilinear', interleave: true, enableAlpha: spp >= 4 });
        const n = spp >= 4 ? 4 : 3;
        for (let i = 0, j = 0; i < w * h; i++, j += n) {
          rgba[i * 4] = r[j]; rgba[i * 4 + 1] = r[j + 1]; rgba[i * 4 + 2] = r[j + 2]; rgba[i * 4 + 3] = n === 4 ? r[j + 3] : 255;
        }
      } else {
        const r = await src.readRasters({ samples: [0], width: w, height: h, resampleMethod: 'bilinear', interleave: true });
        let lo = Infinity, hi = -Infinity;
        for (const v of r) { if (v < lo) lo = v; if (v > hi) hi = v; }
        const k = bits > 8 && hi > lo ? 255 / (hi - lo) : 1, base = bits > 8 ? lo : 0;
        for (let i = 0; i < w * h; i++) { const g = (r[i] - base) * k; rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = g; rgba[i * 4 + 3] = 255; }
      }
      out.rgba = rgba;
    }
    return out;
  }

  // JPG / PNG / WebP: its position comes from a world file. Without one it is read all the same (see `unplaced` above).
  const wf = world ? parseWorldFile(await world.text()) : null;
  if (wf && (wf.B || wf.D)) notes.push('The world file has a rotation: drawn without it.');
  if (!wf) { out.unplaced = true; notes.push(unplacedNote(file.name)); }
  const bmp = await createImageBitmap(file);
  const W = bmp.width, H = bmp.height, [w, h] = fit(W, H);
  const c = new OffscreenCanvas(w, h), x = c.getContext('2d');
  x.drawImage(bmp, 0, 0, w, h); bmp.close?.();
  if (w < W) notes.push(`Read at ${w} × ${h} px (the file is ${W} × ${H}).`);
  return Object.assign(out, { kind: 'image', width: w, height: h, srcWidth: W, srcHeight: H, bbox: wf ? bboxFromWorld(wf, W, H) : [0, 0, W * UNPLACED_M_PER_PX, H * UNPLACED_M_PER_PX],
                              rgba: x.getImageData(0, 0, w, h).data });
}

/**
 * The image of a GeoTIFF to read w × h pixels from: the smallest reduced-resolution image (overview: NewSubfileType bit
 * 1, not a mask: bit 4) with at least w × h pixels and the same bands, else the full-resolution image. Reading
 * the full-resolution image at a reduced size still reads all of it (geotiff.js resamples after reading every tile;
 * only GeoTIFF.readRasters, which raster.js does not use, chooses an overview by itself). For a Cloud-Optimised GeoTIFF read
 * over HTTP that was the whole file: 1-3 GB for IKAROS's large orthophotos.
 */
export async function overviewFor(tiff, img, w, h) {
  const n = await tiff.getImageCount();
  let best = img;
  for (let i = 1; i < n; i++) {
    const im = await tiff.getImage(i), t = im.fileDirectory?.NewSubfileType ?? 0;
    if (!(t & 1) || (t & 4) || im.getSamplesPerPixel() !== img.getSamplesPerPixel()) continue;
    if (im.getWidth() >= w && im.getHeight() >= h && im.getWidth() < best.getWidth()) best = im;
  }
  return best;
}

/**
 * Mark cells without a real height as NaN, in place. Returns counts and the height range.
 *  1. Not a number, or the file's no-data value (GDAL_NODATA tag).
 *  2. Common no-data values used without a tag: -32768 / -32767 (16-bit DEMs, TanDEM-X,
 *     SRTM), -9999, and the float extremes (±3.4e38) - only when they lie far from the rest.
 *  3. Spikes: anything more than 3 × the 1-99 % height range below the 1st percentile or
 *     above the 99th. A real site rarely spans more than that, a stray value always does.
 *     (Percentiles from up to 200 000 evenly spread cells, so this stays fast.)
 */
export function cleanHeights(vals, nd) {
  const SENTINELS = [-32768, -32767, -9999, -99999, 3.4028234663852886e38, -3.4028234663852886e38];
  let sentinel = 0, sentinelValue = nd ?? null;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (!Number.isFinite(v) || Math.abs(v) > 1e20 || (nd !== null && nd !== undefined && Math.abs(v - nd) < 1e-6)) {
      if (Number.isFinite(v)) sentinel++;
      vals[i] = NaN;
    }
  }
  // A no-data value without a tag (-32767 etc.) can fill a large share of the raster (the
  // area outside an island), too much for the percentile test below: drop such a value when
  // it lies more than 1000 m away from every other height.
  {
    let lo = Infinity, hi = -Infinity;
    for (const v of vals) if (!Number.isNaN(v) && !SENTINELS.includes(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
    if (Number.isFinite(lo)) for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (SENTINELS.includes(v) && (v < lo - 1000 || v > hi + 1000)) { sentinel++; sentinelValue ??= v; vals[i] = NaN; }
    }
  }
  // percentiles of what is left
  const stride = Math.max(1, Math.floor(vals.length / 200000)), sample = [];
  for (let i = 0; i < vals.length; i += stride) if (!Number.isNaN(vals[i])) sample.push(vals[i]);
  sample.sort((a, b) => a - b);
  const q = (t) => sample[Math.min(sample.length - 1, Math.floor(t * (sample.length - 1)))];
  let lo = -Infinity, hi = Infinity, outliers = 0;
  if (sample.length > 20) {
    const p1 = q(0.01), p99 = q(0.99), span = Math.max(1, p99 - p1);
    lo = p1 - 3 * span; hi = p99 + 3 * span;
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (Number.isNaN(v)) continue;
      if (v < lo || v > hi) {
        if (SENTINELS.includes(v)) { sentinel++; sentinelValue ??= v; } else outliers++;
        vals[i] = NaN;
      }
    }
  }
  let min = Infinity, max = -Infinity;
  for (const v of vals) if (!Number.isNaN(v)) { if (v < min) min = v; if (v > max) max = v; }
  return { sentinel, sentinelValue, outliers, lo, hi, min, max };
}

/**
 * Resample a raster read by readRaster into another grid (the project CRS), in place.
 * `toSrc(E, N)` gives the source raster's own coordinates of a point of the target grid
 * (longitude / latitude for a geographic raster). The target grid has the same number of
 * cells and covers the projected outline of the source; each cell takes the nearest source
 * cell (nearest, so heights are never blended with no-data). `fromSrc(x, y)` projects the
 * other way, for the outline.
 */
export function warpRaster(d, fromSrc, toSrc) {
  const [x0, y0, x1, y1] = d.bbox;
  // outline: 9 points along each edge
  let E0 = Infinity, N0 = Infinity, E1 = -Infinity, N1 = -Infinity;
  for (let k = 0; k <= 8; k++) for (const [x, y] of [[x0 + (x1 - x0) * k / 8, y0], [x0 + (x1 - x0) * k / 8, y1], [x0, y0 + (y1 - y0) * k / 8], [x1, y0 + (y1 - y0) * k / 8]]) {
    const [E, N] = fromSrc(x, y);
    E0 = Math.min(E0, E); E1 = Math.max(E1, E); N0 = Math.min(N0, N); N1 = Math.max(N1, N);
  }
  d.resampled = true;                                  // its cells are no longer the picture's own pixels (a world file cannot describe it)
  const W = d.width, H = d.height, dem = d.kind === 'dem';
  const vals = dem ? new Float32Array(W * H).fill(NaN) : null, rgba = dem ? null : new Uint8ClampedArray(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const E = E0 + (i + 0.5) / W * (E1 - E0), N = N1 - (j + 0.5) / H * (N1 - N0);
    const [x, y] = toSrc(E, N);
    const si = Math.floor((x - x0) / (x1 - x0) * W), sj = Math.floor((y1 - y) / (y1 - y0) * H);
    if (si < 0 || sj < 0 || si >= W || sj >= H) continue;          // outside: no data / transparent
    const s = sj * W + si, t = j * W + i;
    if (dem) vals[t] = d.values[s];
    else { rgba[t * 4] = d.rgba[s * 4]; rgba[t * 4 + 1] = d.rgba[s * 4 + 1]; rgba[t * 4 + 2] = d.rgba[s * 4 + 2]; rgba[t * 4 + 3] = d.rgba[s * 4 + 3]; }
  }
  d.bbox = [E0, N0, E1, N1];
  if (dem) d.values = vals; else d.rgba = rgba;
}

/** Height of a DEM raster at (x, y) in its own coordinates (bilinear), or NaN. */
export function demHeightAt(r, x, y) {
  const [x0, y0, x1, y1] = r.bbox;
  const fx = (x - x0) / (x1 - x0) * r.width - 0.5, fy = (y1 - y) / (y1 - y0) * r.height - 0.5;
  if (fx < -0.5 || fy < -0.5 || fx > r.width - 0.5 || fy > r.height - 0.5) return NaN;
  const i = Math.max(0, Math.min(r.width - 2, Math.floor(fx))), j = Math.max(0, Math.min(r.height - 2, Math.floor(fy)));
  const tx = Math.min(1, Math.max(0, fx - i)), ty = Math.min(1, Math.max(0, fy - j));
  const v = (a, b) => r.values[b * r.width + a];
  const a = v(i, j), b = v(i + 1, j), c = v(i, j + 1), d = v(i + 1, j + 1);
  if ([a, b, c, d].some(Number.isNaN)) {
    const ok = [a, b, c, d].filter(z => !Number.isNaN(z));
    return ok.length ? ok.reduce((s, z) => s + z, 0) / ok.length : NaN;
  }
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/** Colour of a height between min and max: a terrain ramp (green → yellow → brown → white). */
export function terrainColor(t) {
  const stops = [[0, [0.29, 0.55, 0.30]], [0.35, [0.85, 0.80, 0.45]], [0.7, [0.62, 0.45, 0.30]], [1, [0.97, 0.97, 0.97]]];
  t = Math.min(1, Math.max(0, t));
  for (let k = 1; k < stops.length; k++) {
    if (t <= stops[k][0]) {
      const [t0, c0] = stops[k - 1], [t1, c1] = stops[k], u = (t - t0) / (t1 - t0);
      return c0.map((c, i) => c + (c1[i] - c) * u);
    }
  }
  return stops[stops.length - 1][1];
}
