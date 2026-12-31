// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Model cache: the parsed result of a model (vertex buffers, UVs, indices, the decoded texture)
// is kept in the browser's own database (IndexedDB), so the second time a model is opened it
// is read back in a fraction of the time the OBJ takes to parse and its texture to decode.
//
// What is stored and why this is safe:
//  * The cache holds exactly what the loader worker would have produced: float32 positions
//    relative to the site origin, UVs, triangle indices, material colours and the texture
//    already decoded and flipped at the chosen texture size. Nothing is re-encoded, so no
//    detail is lost compared with a fresh parse.
//  * The key is built from the model's path, the size and last-modified time of the OBJ and of
//    every file beside it that can change the result (MTL, textures, .prj, sidecars), the load
//    settings (texture size, triangle limit, CRS, up axis, folder offsets) and a version
//    number for this code. Change any of them and the model is simply parsed again.
//  * The site origin is not part of the key: the entry remembers the origin it was parsed
//    with and the loader shifts the model by the difference (as it always does).
//  * The cache is a convenience, never a source of truth: any error (quota, a damaged entry,
//    a browser without IndexedDB) falls back to a normal parse.
//
// Used both inside the loader worker (read/write) and on the main thread (size, clear, trim).

const DB = 'web3dgis-cache', MODELS = 'models', META = 'meta', FIELD = 'field';
export const CACHE_VERSION = 1;               // bump when the worker's output format changes

let dbp = null;
function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    if (typeof indexedDB === 'undefined') return rej(new Error('no IndexedDB'));
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => { const d = r.result; for (const n of [MODELS, META, FIELD]) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}
const wrap = (rq) => new Promise((res, rej) => { rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });

/** Bytes a worker result occupies (typed arrays plus decoded bitmaps). */
export function payloadBytes(msg) {
  let n = 0;
  const seen = new Set();
  for (const p of msg.parts || []) {
    n += (p.positions?.byteLength || 0) + (p.uvs?.byteLength || 0) + (p.index?.byteLength || 0);
    if (p.texture && !seen.has(p.texture)) { seen.add(p.texture); n += p.texture.width * p.texture.height * 4; }
  }
  return n;
}

/** The entry for a key, or null. Touches its time so the least recently used go first. */
export async function cacheGet(key) {
  try {
    const db = await open();
    const val = await wrap(db.transaction(MODELS).objectStore(MODELS).get(key));
    if (!val) return null;
    const tx = db.transaction(META, 'readwrite');
    tx.objectStore(META).put({ at: Date.now(), bytes: val.bytes || 0 }, key);
    return val.msg || null;
  } catch { return null; }
}

/** Store a worker result. Resolves once the write has been handed to the database (the arrays are
 *  copied at that moment, so the caller may transfer them straight afterwards). */
export async function cachePut(key, msg) {
  try {
    const db = await open();
    const bytes = payloadBytes(msg);
    const tx = db.transaction([MODELS, META], 'readwrite');
    tx.objectStore(MODELS).put({ msg, bytes }, key);
    tx.objectStore(META).put({ at: Date.now(), bytes }, key);
    tx.onerror = tx.onabort = () => {};          // quota or similar: the model simply is not cached
    return true;
  } catch { return false; }
}

// ---- Field models: a chosen set of models kept for use with no model folders (fieldpack.js) -----------------
// The pack lists the cached models (path, cache key) and keeps a copy of the project. Its cache entries are never
// trimmed away: they are what the pack is made of.
export async function fieldGet() {
  try { const db = await open(); return (await wrap(db.transaction(FIELD).objectStore(FIELD).get('pack'))) || null; } catch { return null; }
}
export async function fieldPut(pack) {
  try {
    const db = await open(), tx = db.transaction(FIELD, 'readwrite');
    tx.objectStore(FIELD).put(pack, 'pack');
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error); });
    return true;
  } catch { return false; }
}
export async function fieldClear() {
  try {
    const db = await open(), tx = db.transaction(FIELD, 'readwrite');
    tx.objectStore(FIELD).clear();
    await new Promise(res => { tx.oncomplete = tx.onerror = tx.onabort = res; });
    return true;
  } catch { return false; }
}
/** Bytes held by these cache keys. */
export async function cacheBytesOf(keys) {
  try {
    const db = await open(), store = db.transaction(META).objectStore(META);
    let n = 0; for (const k of keys) n += (await wrap(store.get(k)))?.bytes || 0;
    return n;
  } catch { return 0; }
}

/** { entries, bytes } of everything cached. */
export async function cacheStats() {
  try {
    const db = await open();
    const store = db.transaction(META).objectStore(META);
    const keys = await wrap(store.getAllKeys()), vals = await wrap(store.getAll());
    return { entries: keys.length, bytes: vals.reduce((a, v) => a + (v?.bytes || 0), 0) };
  } catch { return { entries: 0, bytes: 0 }; }
}

/** Remove everything (the field pack goes too: it would point at nothing). */
export async function cacheClear() {
  try {
    const db = await open();
    const tx = db.transaction([MODELS, META, FIELD], 'readwrite');
    tx.objectStore(MODELS).clear(); tx.objectStore(META).clear(); tx.objectStore(FIELD).clear();
    await new Promise(res => { tx.oncomplete = tx.onerror = tx.onabort = res; });
    return true;
  } catch { return false; }
}

/** Keep the cache within maxBytes: the least recently used entries go first. Returns what was removed. */
export async function cacheTrim(maxBytes) {
  try {
    const db = await open();
    const store = db.transaction(META).objectStore(META);
    const keys = await wrap(store.getAllKeys()), vals = await wrap(store.getAll());
    let total = vals.reduce((a, v) => a + (v?.bytes || 0), 0);
    if (total <= maxBytes) return { removed: 0, bytes: total };
    const pinned = new Set(((await fieldGet())?.models || []).map(m => m.cacheKey));          // field models stay
    const order = keys.map((k, i) => ({ k, at: vals[i]?.at || 0, bytes: vals[i]?.bytes || 0 })).filter(e => !pinned.has(e.k)).sort((a, b) => a.at - b.at);
    const tx = db.transaction([MODELS, META], 'readwrite');
    let removed = 0;
    for (const e of order) {
      if (total <= maxBytes) break;
      tx.objectStore(MODELS).delete(e.k); tx.objectStore(META).delete(e.k);
      total -= e.bytes; removed++;
    }
    await new Promise(res => { tx.oncomplete = tx.onerror = tx.onabort = res; });
    return { removed, bytes: total };
  } catch { return { removed: 0, bytes: 0 }; }
}

/** The key for one load job (called in the worker): path + file stamps + settings. null when the cache is off. */
export async function jobKey(job, objFile, asFile) {
  if (!job.cacheMB) return null;
  try {
    const stamp = (f) => `${f.name}:${f.size}:${f.lastModified}`;
    const parts = [stamp(objFile)];
    const relevant = /\.(mtl|jpe?g|png|webp|bmp|tiff?|prj|wld3?|txt|json|xml|offset)$/i;
    for (const [k, e] of job.siblings) {
      if (!relevant.test(k)) continue;
      try { parts.push(stamp(await asFile(e))); } catch { parts.push(k); }
    }
    parts.sort();
    const settings = [job.maxTex, job.maxTris, job.crs, job.upAxis, job.assumeCrs, job.swapXY ? 1 : 0, job.ownPrj ? `prj:${job.ownPrj.length}:${[...job.ownPrj].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)}` : '', (job.manualOffset || []).join(',')].join('|');
    return `v${CACHE_VERSION}|${job.path || ''}|${settings}|${parts.join(';')}`;
  } catch { return null; }
}
