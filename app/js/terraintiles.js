// SPDX-License-Identifier: GPL-3.0-or-later
// Regional terrain from map tiles: a coarse DEM of the country around a site, for landscape-scale work (a height for
// survey points that have none, a backdrop under a regional map, line of sight between sites).
//
// SOURCE. The Copernicus DEM GLO-30 (about 30 m cells, the whole world), fetched as map tiles from Mapterhorn
// (https://mapterhorn.com, an open-data project: the tiles are cut from the Copernicus files; where a country publishes
// better open terrain, Mapterhorn uses that instead, which is not the case for Greece at the time of writing).
//   - Address: https://tiles.mapterhorn.com/{z}/{x}/{y}.webp, 512-pixel tiles in the ordinary web-map tiling.
//   - Encoding "Terrarium": height in metres = red * 256 + green + blue / 256 - 32768.
//   - Zoom 12 is the finest level of the 30 m layer: one tile pixel is about 15 m at latitude 37, so nothing is lost.
//   - No key. The service sends the header that lets any web page read the tiles (checked 10 Dec 2026).
//
// WHAT IT IS GOOD FOR, AND NOT. A 30 m cell averages everything inside it. On open country that is fine for landscape
// questions. On a small steep site it is metres off: at two surveyed points on a small islet the tiles read 4 to 6 m
// low (first trial, 10 Dec 2026). So this terrain is never a substitute for a site's own models or DEM, and every height taken from it is
// labelled as interpolated from it.
//
// BEING A GOOD GUEST. The service is run by a small project. A tile is asked for only when it is not already here: tiles
// are kept in the project folder and in the browser's store on this computer after the first fetch (see fetchTile), only the tiles an area needs are asked for, never beyond zoom 12, and the
// number of tiles in one request is capped (MAX_TILES): anything bigger should use their downloadable extract instead.
//
// The tile sums (tileX/tileY, terrarium, tilesFor, gridFromSampler) are pure and tested in Node; fetchTile and
// loadTerrain need a browser.

export const TERRAIN = {
  id: 'copernicus-glo30-mapterhorn',
  name: 'Copernicus GLO-30 (30 m) via Mapterhorn',
  url: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp',
  zoom: 12,
  cell: 30,                                    // metres: the resolution of the data, and the default cell of the grid made from it
  attribution: 'Terrain: Copernicus DEM GLO-30, produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved. Tiles: Mapterhorn (https://mapterhorn.com/attribution).',
  zSource: 'Copernicus GLO-30 via Mapterhorn, interpolated',
};
export const MAX_TILES = 300;                  // one request; about 130 km x 130 km at latitude 37 at the finest zoom (a tile is a few KB)
export const MAX_CELLS = 4_000_000;            // cells of the grid made from the tiles (2000 x 2000)

/** Fractional tile column / row of a longitude / latitude at a zoom (the standard web-map tiling, Web Mercator). */
export const tileX = (lon, z) => (lon + 180) / 360 * 2 ** z;
export const tileY = (lat, z) => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z; };
/** Terrarium: three colour bytes -> metres. */
export const terrarium = (r, g, b) => r * 256 + g + b / 256 - 32768;

/** The tiles that cover a longitude / latitude box { w, s, e, n }: [{ z, x, y }], one extra pixel's margin for the interpolation. */
export function tilesFor(b, z = TERRAIN.zoom) {
  const n = 2 ** z, clamp = v => Math.max(0, Math.min(n - 1, v));
  const pad = 1 / 512;
  const x0 = clamp(Math.floor(tileX(b.w, z) - pad)), x1 = clamp(Math.floor(tileX(b.e, z) + pad));
  const y0 = clamp(Math.floor(tileY(b.n, z) - pad)), y1 = clamp(Math.floor(tileY(b.s, z) + pad));
  const out = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ z, x, y });
  return out;
}

/** The finest zoom (never beyond the source's) at which a box needs no more than MAX_TILES tiles: a site gets the full
 *  30 m detail, a whole island group gets a coarser level of the same data instead of hundreds of tiles. */
export function zoomFor(b, maxZoom = TERRAIN.zoom) {
  let z = maxZoom;
  while (z > 0 && tilesFor(b, z).length > MAX_TILES) z--;
  return z;
}
/** Ground size in metres of one tile pixel at a zoom and latitude (512-pixel tiles). */
export const pixelMetres = (z, lat, size = 512) => 40075016.686 * Math.cos(lat * Math.PI / 180) / (2 ** z * size);

/**
 * A sampler over decoded tiles: heightAt(lon, lat) in metres, interpolated between the four nearest tile pixels
 * (pixel centres), or NaN where a tile is missing. tiles: Map 'x/y' -> { size, data: Uint8ClampedArray RGBA }.
 */
export function tileSampler(tiles, z = TERRAIN.zoom) {
  const px = (gx, gy, size) => {                      // gx, gy: whole pixel indexes in the world grid of this zoom
    const X = Math.floor(gx / size), Y = Math.floor(gy / size), t = tiles.get(`${X}/${Y}`);
    if (!t) return NaN;
    const i = ((gy - Y * size) * size + (gx - X * size)) * 4;
    return terrarium(t.data[i], t.data[i + 1], t.data[i + 2]);
  };
  const size = [...tiles.values()][0]?.size || 512;
  return (lon, lat) => {
    const fx = tileX(lon, z) * size - 0.5, fy = tileY(lat, z) * size - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), a = fx - x0, b = fy - y0;
    const p = px(x0, y0, size), q = px(x0 + 1, y0, size), r = px(x0, y0 + 1, size), s = px(x0 + 1, y0 + 1, size);
    if ([p, q, r, s].some(Number.isNaN)) { const ok = [p, q, r, s].filter(v => !Number.isNaN(v)); return ok.length ? ok.reduce((m, v) => m + v, 0) / ok.length : NaN; }
    return (p * (1 - a) + q * a) * (1 - b) + (r * (1 - a) + s * a) * b;
  };
}

/** The cell size that keeps a box within MAX_CELLS: the asked one, or larger. */
export function cellFor(bbox, cell = TERRAIN.cell) {
  const w = bbox[2] - bbox[0], h = bbox[3] - bbox[1];
  let c = Math.max(1, cell);
  while ((w / c) * (h / c) > MAX_CELLS) c *= 1.25;
  return Math.round(c * 100) / 100;
}

/**
 * A DEM in project coordinates from a height sampler in longitude / latitude.
 * bbox: [E0, N0, E1, N1] (project CRS, metres); toLonLat(E, N) -> [lon, lat]; heightAt(lon, lat) -> metres.
 * Returns the raster the rest of the program reads: { kind: 'dem', width, height, values (row 0 = north), bbox, min, max }.
 * Each cell takes the height at its centre.
 */
export function gridFromSampler(bbox, cell, toLonLat, heightAt) {
  const [E0, N0, E1, N1] = bbox;
  const width = Math.max(2, Math.round((E1 - E0) / cell)), height = Math.max(2, Math.round((N1 - N0) / cell));
  const cw = (E1 - E0) / width, ch = (N1 - N0) / height;
  const values = new Float32Array(width * height); let min = Infinity, max = -Infinity, missing = 0;
  for (let j = 0; j < height; j++) {
    const N = N1 - (j + 0.5) * ch;
    for (let i = 0; i < width; i++) {
      const [lon, lat] = toLonLat(E0 + (i + 0.5) * cw, N);
      const v = heightAt(lon, lat);
      values[j * width + i] = v;
      if (Number.isNaN(v)) missing++; else { if (v < min) min = v; if (v > max) max = v; }
    }
  }
  return { kind: 'dem', width, height, values, bbox: [E0, N0, E1, N1], min: Number.isFinite(min) ? min : 0, max: Number.isFinite(max) ? max : 0, missing, cell: Math.max(cw, ch) };
}

/** The longitude / latitude box that holds a project-coordinate box (its four corners and edge middles, since a grid is not a rectangle in degrees). */
export function lonLatBox(bbox, toLonLat) {
  const [E0, N0, E1, N1] = bbox, Em = (E0 + E1) / 2, Nm = (N0 + N1) / 2;
  const pts = [[E0, N0], [E1, N0], [E0, N1], [E1, N1], [Em, N0], [Em, N1], [E0, Nm], [E1, Nm]].map(([e, n]) => toLonLat(e, n));
  return { w: Math.min(...pts.map(p => p[0])), e: Math.max(...pts.map(p => p[0])), s: Math.min(...pts.map(p => p[1])), n: Math.max(...pts.map(p => p[1])) };
}

// ---------------------------------------------------------------------------------------------
// Browser part
// ---------------------------------------------------------------------------------------------

const CACHE_NAME = 'naucrate-terrain-v1';
const mem = new Map();                         // decoded tiles of this session: url -> { size, data }
/** Forget this session's decoded tiles (for tests: what is in the project folder and the browser's store stays). */
export const forgetTiles = () => mem.clear();

/**
 * One tile, decoded: { size, data (RGBA), from }. A tile is asked of the service only when it is nowhere on this side:
 *   1. this session's memory;
 *   2. the project folder, when a `store` is given ({ get(rel) -> bytes | null, put(rel, bytes) }; rel is "z/x/y.webp").
 *      Tiles kept there travel with the project: a colleague opening the same folder, or the same project on another
 *      computer, fetches nothing that is already in it, and the terrain can be added again without the internet;
 *   3. the browser's Cache Storage on this computer (shared by every project);
 *   4. the service. What comes from 3 or 4 is copied into the project folder, and what comes from 4 into the browser's store.
 * `from` says which: 'memory', 'project', 'browser' or 'network'.
 * The picture is decoded without colour management or premultiplied alpha: the bytes ARE the heights.
 */
export async function fetchTile(t, src = TERRAIN, store = null) {
  const url = src.url.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y), rel = `${t.z}/${t.x}/${t.y}.webp`;
  if (mem.has(url)) return { ...mem.get(url), from: 'memory' };
  let blob = null, from = '';
  try { const b = await store?.get(rel); if (b && b.byteLength) { blob = new Blob([b]); from = 'project'; } } catch { /* not in the folder */ }
  let cache = null;
  if (!blob) {
    let resp = null;
    try { cache = await caches.open(CACHE_NAME); resp = await cache.match(url); } catch { /* no Cache Storage here */ }
    if (resp) from = 'browser';
    else {
      resp = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!resp.ok) throw new Error(`The terrain service answered ${resp.status} for tile ${t.z}/${t.x}/${t.y}`);
      try { await cache?.put(url, resp.clone()); } catch { /* storage full or refused: not kept, still used */ }
      from = 'network';
    }
    blob = await resp.blob();
    try { await store?.put(rel, new Uint8Array(await blob.arrayBuffer())); } catch { /* folder not writable: not kept there */ }
  }
  const bm = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(bm.width, bm.height) : Object.assign(document.createElement('canvas'), { width: bm.width, height: bm.height });
  const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(bm, 0, 0);
  const out = { size: bm.width, data: g.getImageData(0, 0, bm.width, bm.height).data };
  bm.close?.(); mem.set(url, out);
  return { ...out, from };
}

/**
 * The terrain of a box in project coordinates, as a DEM raster.
 * o: { bbox: [E0, N0, E1, N1], cell (m, default 30), toLonLat(E, N) -> [lon, lat], onProgress(done, of), src, store (the project
 *      folder, see fetchTile), fetch (for tests) }
 * The result's `sources` counts where the tiles came from: { network, project, browser, memory }.
 * A box too wide for MAX_TILES tiles at the finest zoom is read from a coarser zoom of the same data (zoomFor), with a
 * larger cell to match. Tiles are fetched a few at a time.
 */
export async function loadTerrain(o) {
  const src = o.src || TERRAIN, get = o.fetch || fetchTile;
  const box = lonLatBox(o.bbox, o.toLonLat), z = zoomFor(box, src.zoom), want = tilesFor(box, z);
  if (want.length > MAX_TILES) throw new Error(`This area needs ${want.length} terrain tiles; the most fetched at once is ${MAX_TILES}. Choose a smaller distance.`);
  const tiles = new Map(); let done = 0;
  const sources = { network: 0, project: 0, browser: 0, memory: 0 };
  const queue = [...want], worker = async () => { for (let t; (t = queue.shift());) { const got = await get(t, src, o.store || null); tiles.set(`${t.x}/${t.y}`, got); if (got.from in sources) sources[got.from]++; o.onProgress?.(++done, want.length); } };
  await Promise.all(Array.from({ length: Math.min(4, want.length) }, worker));
  // The cell is never finer than the data fetched: 30 m at the finest zoom, twice the tile pixel at a coarser one.
  const native = z >= src.zoom ? src.cell : 2 * pixelMetres(z, (box.s + box.n) / 2);
  const cell = cellFor(o.bbox, Math.max(o.cell || src.cell, native));
  const d = gridFromSampler(o.bbox, cell, o.toLonLat, tileSampler(tiles, z));
  return Object.assign(d, { tiles: want.length, zoom: z, source: src.id, sources, notes: [src.attribution] });
}
