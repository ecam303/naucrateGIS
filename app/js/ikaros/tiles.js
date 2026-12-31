// SPDX-License-Identifier: GPL-3.0-or-later
// Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
//
// IKAROS's rasters as map tiles that sharpen as the camera comes closer (NaucrateGIS#16). IKAROS serves every raster as
// Web Mercator tiles from TiTiler at /rasters/<uuid>/tiles/{z}/{x}/{y}, behind the same token as its API (ikaros-mima#68):
//   - an orthophoto as 512-pixel pictures;
//   - a DEM as Terrarium PNGs (algorithm=terrarium): height = R*256 + G + B/256 - 32768, steps of about 4 mm. With
//     tilesize=64 and buffer=0.5 a tile is 65 x 65 pixels whose centres lie ON the tile's edges, so neighbouring tiles
//     share their edge samples and the surface has no cracks. A pixel that is not fully opaque has no data.
// IKAROS's own 3D map (Cesium, ikaros-mima#83) draws the same tiles; the pure parts below follow its
// app/src/helpers/rasterTerrain.js and app/src/helpers/raster.js (GPL-3.0, same author), so the two read tiles alike.
//
// Everything here is pure (no three.js, no DOM): the tile sums, which tiles to draw for a view (selectTiles, drawSet),
// a cache, and a request queue with the token. The three.js side is js/main/10c-raster-tiles.js.

import { tileX, tileY, terrarium } from '../terraintiles.js';

export const TERRAIN_SAMPLES = 65;      // samples per side of a DEM tile: 64 pixels plus the shared edge
export const IMAGE_TILE = 512;          // pixels per side of an orthophoto tile (fewer, larger requests: ikaros-mima#73)
export const GRID_MAX_ZOOM = 24;        // TiTiler's Web Mercator grid ends at zoom 24
const LEVELS_ABOVE_MIN_ZOOM = 3;        // see shallowestLevel

/** Longitude of a (fractional) tile column, latitude of a (fractional) tile row, at zoom z. */
export const tileLon = (x, z) => (x / 2 ** z) * 360 - 180;
export const tileLat = (y, z) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
/** [west, south, east, north] in degrees of a tile. */
export const tileBounds = (x, y, z) => [tileLon(x, z), tileLat(y + 1, z), tileLon(x + 1, z), tileLat(y, z)];
export const boxesOverlap = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
export const tileKey = (t) => `${t.z}/${t.x}/${t.y}`;
/** Ground metres per tile side at a latitude. */
export const tileMetres = (z, lat) => 40075016.686 * Math.cos((lat * Math.PI) / 180) / 2 ** z;

/** The shallowest level worth asking TiTiler for: three above the raster's own minimum zoom. Far above it a tile covers
 *  so much ground that TiTiler cannot compute it (a 2 mm orthophoto at zoom 0 fails), and the raster would be a speck in
 *  it anyway; three levels above, the whole raster still fits in one or a few tiles. 0 when the minimum is not known. */
export function shallowestLevel(minZoom) {
  return Number.isInteger(minZoom) ? Math.max(0, minZoom - LEVELS_ABOVE_MIN_ZOOM) : 0;
}
/** The deepest level tiles exist for (TiTiler's grid ends at 24). */
export function deepestLevel(maxZoom) {
  return Number.isFinite(maxZoom) ? Math.max(0, Math.min(GRID_MAX_ZOOM, Math.round(maxZoom))) : GRID_MAX_ZOOM;
}

/** The tile addresses. Only parameters on ikaros-mima's nginx list ($raster_args_ok) may be used. */
export function terrainTileUrl(base, uuid, z, x, y) {
  return `${base}/rasters/${uuid}/tiles/${z}/${x}/${y}?algorithm=terrarium&format=png&tilesize=${TERRAIN_SAMPLES - 1}&buffer=0.5`;
}
export function imageTileUrl(base, uuid, z, x, y) {
  return `${base}/rasters/${uuid}/tiles/${z}/${x}/${y}?tilesize=${IMAGE_TILE}`;
}

/** Heights from the RGBA pixels of a Terrarium tile (n x n, row by row from the north); `fill` where there is no data. */
export function decodeTerrarium(rgba, n = TERRAIN_SAMPLES, fill = Number.NaN) {
  const h = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const p = i * 4;
    h[i] = rgba[p + 3] === 255 ? terrarium(rgba[p], rgba[p + 1], rgba[p + 2]) : fill;
  }
  return h;
}

/** The part of an ancestor's n x n heights that a tile `depth` levels deeper covers, resampled to n x n (bilinear, so the
 *  surface stays continuous). (col, row): the tile's place among the 2^depth x 2^depth tiles inside the ancestor. */
export function subsampleHeights(heights, n, depth, col, row) {
  const step = (n - 1) / 2 ** depth, out = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    const sy = row * step + (j * step) / (n - 1), y0 = Math.min(Math.floor(sy), n - 2), fy = sy - y0;
    for (let i = 0; i < n; i++) {
      const sx = col * step + (i * step) / (n - 1), x0 = Math.min(Math.floor(sx), n - 2), fx = sx - x0;
      const a = heights[y0 * n + x0], b = heights[y0 * n + x0 + 1], c = heights[(y0 + 1) * n + x0], d = heights[(y0 + 1) * n + x0 + 1];
      out[j * n + i] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    }
  }
  return out;
}

/** The height at (sx, sy), in samples from the north-west corner, of an n x n tile as its mesh draws it: each cell is cut
 *  into two triangles along the diagonal from its north-east to its south-west corner (10c's DEM tiles and picture tiles
 *  both cut it so). NaN where a corner has no data (the DEM draws no triangle there). */
export function triangleHeight(h, n, sx, sy) {
  const x0 = Math.min(Math.max(Math.floor(sx), 0), n - 2), y0 = Math.min(Math.max(Math.floor(sy), 0), n - 2);
  const fx = sx - x0, fy = sy - y0, a = y0 * n + x0;
  const ha = h[a], hb = h[a + 1], hc = h[a + n], hf = h[a + n + 1];
  if (fx + fy <= 1) return ha + (hb - ha) * fx + (hc - ha) * fy;
  return hf + (hc - hf) * (1 - fx) + (hb - hf) * (1 - fy);
}

/**
 * Heights for a picture tile `t` lying on a tiled DEM, from the DEM tiles `sources` ([{ t, heights }]: t itself, one
 * ancestor, or descendants of t), on a grid of 64 * 2^k + 1 points per side. With k as deep as the deepest descendant,
 * every grid point is a sample of the DEM tile that covers it, and the picture's triangles are the DEM's own, so the DEM
 * cannot show through the picture (NaucrateGIS#16: a picture on its own level's DEM tile lay under the finer DEM tiles
 * drawn around it). Where no source covers a point, or the DEM has no data there, the height is NaN.
 */
export function demHeightsFor(t, sources, k = 0) {
  const N = TERRAIN_SAMPLES, n = (N - 1) * 2 ** k + 1, out = new Float32Array(n * n).fill(Number.NaN);
  for (const s of sources) {
    if (!s?.heights) continue;
    const dz = s.t.z - t.z;
    if (dz >= 0) {
      // a descendant (or t): it covers a square of the grid, (n - 1) / 2^dz points a side
      const span = (n - 1) / 2 ** dz, i0 = (s.t.x - t.x * 2 ** dz) * span, j0 = (s.t.y - t.y * 2 ** dz) * span;
      if (i0 < 0 || j0 < 0 || i0 + span > n - 1 || j0 + span > n - 1) continue;        // not inside t
      for (let j = 0; j <= span; j++) for (let i = 0; i <= span; i++) {
        out[(Math.round(j0) + j) * n + Math.round(i0) + i] = triangleHeight(s.heights, N, (i * (N - 1)) / span, (j * (N - 1)) / span);
      }
    } else {
      // an ancestor: t is one of its 2^d x 2^d parts
      const d = -dz, part = (N - 1) / 2 ** d, col = t.x - s.t.x * 2 ** d, row = t.y - s.t.y * 2 ** d;
      if (col < 0 || row < 0 || col >= 2 ** d || row >= 2 ** d) continue;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        out[j * n + i] = triangleHeight(s.heights, N, col * part + (i * part) / (n - 1), row * part + (j * part) / (n - 1));
      }
    }
  }
  return { n, heights: out };
}

/** The tiles at zoom z that cover a [west, south, east, north] extent. */
export function tilesCovering(extent, z) {
  const [w, s, e, n] = extent, max = 2 ** z - 1;
  const x0 = Math.max(0, Math.floor(tileX(w, z))), x1 = Math.min(max, Math.floor(tileX(e, z) - 1e-9));
  const y0 = Math.max(0, Math.floor(tileY(n, z))), y1 = Math.min(max, Math.floor(tileY(s, z) - 1e-9));
  const out = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ z, x, y });
  return out;
}
export const childrenOf = (t) => [0, 1, 2, 3].map((k) => ({ z: t.z + 1, x: t.x * 2 + (k & 1), y: t.y * 2 + (k >> 1) }));
export const parentOf = (t) => ({ z: t.z - 1, x: Math.floor(t.x / 2), y: Math.floor(t.y / 2) });

/**
 * The tiles to show for a view: start from the tiles at `minLevel` covering the raster, and split a tile into its four
 * children while `split(tile)` says it is too coarse for the screen, down to `maxLevel`. Tiles `visible(tile)` rejects
 * are left out (not split, not shown). At most `maxTiles` are returned: splitting stops, coarsest first, when more
 * would be needed, so a view never asks for an unbounded number of tiles.
 */
export function selectTiles({ extent, minLevel, maxLevel, split, visible = () => true, maxTiles = 160 }) {
  let level = tilesCovering(extent, minLevel).filter(visible);
  const out = [];
  while (level.length) {
    const next = [];
    for (const t of level) {
      const kids = t.z < maxLevel && split(t) ? childrenOf(t).filter((c) => boxesOverlap(tileBounds(c.x, c.y, c.z), extent) && visible(c)) : null;
      if (kids && out.length + next.length + kids.length + (level.length - level.indexOf(t) - 1) <= maxTiles) next.push(...kids);
      else out.push(t);
    }
    level = next;
  }
  return out;
}

/**
 * What to draw while tiles are still arriving: a wanted tile that is ready is drawn; one that is not is stood in for by
 * its nearest ready ancestor, which then replaces all of its wanted descendants (so tiles never overlap and nothing
 * goes blank). A wanted tile with no ready ancestor draws nothing yet.
 */
export function drawSet(wanted, ready) {
  const chosen = new Map();
  for (const t of wanted) {
    let a = t;
    while (a && !ready(tileKey(a))) a = a.z > 0 ? parentOf(a) : null;
    if (a) chosen.set(tileKey(a), a);
  }
  const keys = new Set(chosen.keys());
  return [...chosen.values()].filter((t) => {
    for (let a = t; a.z > 0;) { a = parentOf(a); if (keys.has(tileKey(a))) return false; }
    return true;
  });
}

/** How many screen pixels one texel of a tile covers, seen from `distance` metres with a vertical field of view `fovDeg`
 *  on a view `viewHeight` pixels high. */
export function texelPixels({ texelMetres, distance, viewHeight, fovDeg }) {
  return (texelMetres / Math.max(distance, 1e-6)) * (viewHeight / (2 * Math.tan((fovDeg * Math.PI) / 360)));
}

/** A cache that forgets the least recently used entries beyond `max`, calling `drop(value)` for each (to free textures). */
export class LruCache {
  constructor(max, drop = () => {}) { this.max = max; this.drop = drop; this.map = new Map(); }
  get size() { return this.map.size; }
  has(k) { return this.map.has(k); }
  get(k) { const v = this.map.get(k); if (v !== undefined) { this.map.delete(k); this.map.set(k, v); } return v; }
  peek(k) { return this.map.get(k); }
  set(k, v, keep = () => false) {
    if (this.map.has(k)) this.map.delete(k);
    this.map.set(k, v);
    // the oldest first; entries `keep` protects (drawn right now) are passed over
    for (const [ok, ov] of this.map) {
      if (this.map.size <= this.max) break;
      if (keep(ok)) continue;
      this.map.delete(ok); this.drop(ov);
    }
  }
  delete(k) { const v = this.map.get(k); if (this.map.delete(k)) this.drop(v); }
  clear() { for (const v of this.map.values()) this.drop(v); this.map.clear(); }
}

/**
 * Requests for tiles, at most `parallel` at a time, the lowest priority number first (coarse levels first, so the view
 * is covered quickly). Each GET carries a fresh token; a 401 is tried once more with a renewed token. Resolves the
 * response's Blob, or null for 404 (no data there). A request no longer wanted is cancelled with `cancel(key)`.
 */
export function tileQueue({ token, fetch: fetchImpl = (...a) => fetch(...a), parallel = 6 }) {
  const waiting = [], running = new Map(), byKey = new Map();
  let active = 0;
  const pump = () => {
    while (active < parallel && waiting.length) {
      waiting.sort((a, b) => a.priority - b.priority);
      const job = waiting.shift();
      active++;
      running.set(job.key, job);
      run(job).then(job.resolve, job.reject).finally(() => { active--; running.delete(job.key); if (byKey.get(job.key) === job) byKey.delete(job.key); pump(); });
    }
  };
  const run = async (job) => {
    const get = async () => {
      const t = token ? await token() : null;
      return fetchImpl(job.url, { headers: t ? { Authorization: `Bearer ${t}` } : {}, signal: job.ctl.signal });
    };
    let r = await get();
    if (r.status === 401) r = await get();
    if (r.status === 404) return null;
    if (!r.ok) throw Object.assign(new Error(`tile HTTP ${r.status}`), { status: r.status });
    return r.blob();
  };
  return {
    get(key, url, priority = 0) {
      if (byKey.has(key)) return byKey.get(key).promise;
      const job = { key, url, priority, ctl: new AbortController() };
      job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
      byKey.set(key, job);
      waiting.push(job);
      pump();
      return job.promise;
    },
    cancel(key) {
      const job = byKey.get(key);
      if (!job) return;
      const i = waiting.indexOf(job);
      if (i >= 0) waiting.splice(i, 1);
      byKey.delete(key);
      job.ctl.abort();
      job.reject(Object.assign(new Error('cancelled'), { cancelled: true }));
    },
    pending: () => [...byKey.keys()],
    get active() { return active; },
  };
}
