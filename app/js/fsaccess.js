// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Folder access abstraction.
//
// Two back-ends produce the same "ProjectFolder" interface:
//  1. File System Access API (Chrome/Edge): read + write in place, and the folder
//     handle can be stored in IndexedDB so "Reopen last" works across sessions.
//  2. <input webkitdirectory> fallback (Firefox/Safari): read-only snapshot;
//     saving the project downloads the file instead.
//  3. No folder at all (noFolder): a project of database layers with no models, which the hosted copy opens
//     straight after sign-in (NaucrateGIS#4, ikaros-mima#150). Saving downloads the file, or, in Chrome / Edge,
//     moves the project into a folder the user chooses (main.js save). A project kept in IKAROS (ikaros-mima#150)
//     is one of these too, holding the document it was opened with and `remote`, the IKAROS row it came from.
//
// Scale note: scanning only collects *handles* and paths (no file contents), so
// indexing thousands of models is fast. Files are read lazily when a model loads.

export const PROJECT_FILE = 'project.3dgis.json';
/** Folders of single-object models (Objects, 3D objects, Object models): left out of the scene. */
export const OBJECTS_DIR = /^(3d[ _-]?)?objects?([ _-]?models?)?$|^object[ _-]?models?$/i;
/** How many folder levels below a bulk-imported parent folder are searched for models. */
export const MAX_DEPTH = 3;
/** The folder placed inside a model's own folder when aligned / cropped models are saved there (Settings → Save aligned and cropped models). */
export const LOCK_FILE = 'project.3dgis.lock';
export const OUTPUT_DIR = 'NaucrateGIS';
const MODEL_EXT = /\.(obj|dae|fbx|glb|gltf|ply|stl)$/i;   // OBJ, plus formats converted on load (formats.js)
// Sidecars: materials, textures, and georeferencing files (.wld3/.xyz/.json/.prj)
const SIDECAR_EXT = /\.(mtl|jpe?g|png|webp|bmp|tga|tiff?|wld3|xyz|json|prj|bin)$/i;

/** The project as text: indented (readable) while small; a project with imported shapefiles is 2-3 times smaller, and much faster to save over a network, without the indentation. '_' keys are runtime flags. */
export function projectText(obj) {
  const rep = (k, v) => (k.startsWith('_') ? undefined : v), compact = JSON.stringify(obj, rep);
  return compact.length < 3_000_000 ? JSON.stringify(obj, rep, 2) : compact;
}

export class ProjectFolder {
  constructor(name, kind) {
    this.name = name;
    this.kind = kind;            // 'fsa' | 'input' | 'none' (no folder) | 'field' (fieldpack.js)
    this.models = [];            // [{path, dir, stem, entry}]
    this.dirs = new Map();       // dir -> Map(lowercase basename -> entry)
    this.projectEntry = null;
    this.root = null;            // FileSystemDirectoryHandle (fsa only)
    this.document = null;        // 'none' only: the project it opens with (one kept in IKAROS)
    this.remote = null;          // 'none' only: the IKAROS row that project is kept in
  }
  get canWrite() { return this.kind === 'fsa'; }

  /** Sibling files (mtl, textures) of a model's directory, basename -> File|Handle. */
  siblings(dir) { return this.dirs.get(dir) || new Map(); }

  async readProject() {
    if (this.kind === 'none') return this.document ? structuredClone(this.document) : null;
    if (!this.projectEntry) return null;
    const file = await asFile(this.projectEntry);
    this.stamp = file.lastModified ?? null;          // when the project file was last written: a save checks it first (see main.js save)
    return JSON.parse(await file.text());
  }

  // ---- sharing the project folder (e.g. on a NAS): a lock file says who is editing; saves check nobody else wrote in between ----
  async readLock() { if (this.kind !== 'fsa') return null; try { const f = await (await this.root.getFileHandle(LOCK_FILE)).getFile(); return JSON.parse(await f.text()); } catch { return null; } }
  async writeLock(obj) { const w = await (await this.root.getFileHandle(LOCK_FILE, { create: true })).createWritable(); await w.write(JSON.stringify(obj)); await w.close(); }
  async removeLock() { try { await this.root.removeEntry(LOCK_FILE); } catch { /* already gone */ } }
  async projectStamp() { try { return (await (await this.root.getFileHandle(PROJECT_FILE)).getFile()).lastModified; } catch { return null; } }
  /** A copy of the project next to the real file (never replaces it): used when somebody else changed the file, or took over editing. */
  async saveCopy(obj, who = '') {
    const text = projectText(obj);
    const name = `project.3dgis.copy-${(who || 'mine').replace(/[^\w-]+/g, '_')}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
    const w = await (await this.root.getFileHandle(name, { create: true })).createWritable(); await w.write(text); await w.close();
    return name;
  }

  async writeProject(obj) {
    if (this.readOnly) throw new Error('This project is open read-only (someone else is editing it): nothing was saved.');
    const text = projectText(obj);
    if (this.kind === 'fsa') {
      const fh = await this.root.getFileHandle(PROJECT_FILE, { create: true });
      const w = await fh.createWritable();
      await w.write(text);
      await w.close();
      this.projectEntry = fh; this.stamp = await this.projectStamp();
      return 'saved';
    }
    // Fallback: download; the user puts it in the project folder themselves.
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = PROJECT_FILE;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return 'downloaded';
  }

  _add(path, entry) {
    const parts = path.split('/');
    // Object models (single finds in their own coordinates, e.g. Objects/SFU177_mould.obj)
    // are never part of the site scene: they are shown in the Objects tab only.
    if (parts.slice(0, -1).some(p => OBJECTS_DIR.test(p))) return;
    const base = parts.pop();
    const dir = parts.join('/');
    if (path === PROJECT_FILE) { this.projectEntry = entry; return; }
    if (MODEL_EXT.test(base)) {
      this.models.push({ path, dir, stem: base.replace(MODEL_EXT, ''), entry,
                         format: base.split('.').pop().toLowerCase() });
    } else if (SIDECAR_EXT.test(base)) {
      if (!this.dirs.has(dir)) this.dirs.set(dir, new Map());
      this.dirs.get(dir).set(base.toLowerCase(), entry);
    }
  }
  _finish() {
    // the same model exported twice (A.obj and A.dae, as ArcGIS can): the OBJ is used
    const objs = new Set(this.models.filter(m => m.format === 'obj').map(m => `${m.dir}/${m.stem}`.toLowerCase()));
    this.models = this.models.filter(m => m.format === 'obj' || !objs.has(`${m.dir}/${m.stem}`.toLowerCase()));
    // one entry per path, whatever happened before (a linked folder merged twice must not
    // list its models twice)
    const seen = new Set();
    this.models = this.models.filter(m => (seen.has(m.path) ? false : (seen.add(m.path), true)));
    this.models.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  }

  /** Merge in models that live outside this folder (added with "Link in place"): each entry
   *  of `project.linkedModels` names a virtual path inside the project (e.g. "TrenchV/V_2026")
   *  that is really a remembered external folder handle. The files are never copied — only the
   *  handles are kept, and read live from wherever they actually sit. `resolve(key)` looks up
   *  the remembered handle for a linked entry (see recallHandle); entries whose folder can't be
   *  reached (moved, renamed, unmounted drive) are skipped here and flagged by the caller instead,
   *  so one missing link doesn't stop the rest of the project from opening. */
  async mergeLinked(linked, resolve, onProgress, opts = {}) {
    // One merge at a time: two overlapping runs (e.g. two quick changes that each rebuild the
    // project) would both add the linked models, and lose track of which were linked.
    const prev = this._merging || Promise.resolve();
    let done; this._merging = new Promise(r => { done = r; });
    await prev.catch(() => {});
    try { await this._mergeLinked(linked, resolve, onProgress, opts); } finally { done(); }
  }
  /** `opts.reuse`: use the folder listings read earlier in this page session instead of reading every linked folder again (for changes that
   *  cannot alter the files, such as removing a model from the project). Folders not read successfully before are still read. */
  async _mergeLinked(linked, resolve, onProgress, opts = {}) {
    const memo = this._linkListing || (this._linkListing = new Map());
    // applyProject can run several times on one scan: drop what an earlier pass merged in
    // (linked models are recognised by their flag and by lying under a linked sub-folder)
    const subs = (linked || []).map(l => l.subdir).filter(Boolean);
    const isLinked = (m) => m.external || subs.some(sd => m.path.startsWith(`${sd}/`) && m.linkKey);
    const gone = new Set(this.models.filter(isLinked).map(m => m.dir));
    this.models = this.models.filter(m => !isLinked(m));
    for (const d of gone) this.dirs.delete(d);
    // Reading the linked folders is the slow part (every folder is listed, on a network drive or OneDrive each listing costs time), so
    // up to 4 folders are listed at the same time; the models are added afterwards in the project's own order. Progress is reported.
    const list = linked || [], total = list.length; let doneN = 0;
    const label = (l) => l.source || l.subdir;
    const scanOne0 = async (link) => {
      const t0 = performance.now(); let dirHandle; const found = []; link._timedOut = false;
      try {
        onProgress?.(`Checking the linked model folders… ${doneN} of ${total} done · looking up ${label(link)}`);
        dirHandle = await resolve(link.key);
        if (!dirHandle) { link._missing = true; link._noHandle = true; return found; }
        if (dirHandle.queryPermission) {
          onProgress?.(`Checking the linked model folders… ${doneN} of ${total} done · asking permission for ${label(link)}`);
          // The browser can be slow to answer this question; after 4 s the folder is simply read: if access is not given, the read
          // fails at once with NotAllowedError (no pop-up) and the folder is listed as "needs access".
          const perm = await Promise.race([dirHandle.queryPermission({ mode: 'read' }), new Promise(r => setTimeout(() => r('unknown'), 4000))]);
          if (perm === 'prompt' || perm === 'denied') { link._needsAccess = true; return found; }
        }
      } catch { link._missing = true; return found; }
      link._missing = false; link._needsAccess = false; link._noHandle = false;
      try {
        // Bulk links (linkParent): ONE handle for a parent folder, with the model sub-folders
        // chosen at import time (link.folders, relative paths; '' = the parent itself). Ortho
        // TIFFs are left out (link.skipTiff): browsers cannot show them and they are not models.
        const only = link.folders ? new Set(link.folders) : null;
        const wanted = (rel) => !only || [...only].some(f => f === rel || f.startsWith(rel ? `${rel}/` : ''));
        const walk = async (h, rel, depth) => {
          for await (const [name, child] of h.entries()) {
            if (name.startsWith('.')) continue;
            if (child.kind === 'directory') {
              const r = rel ? `${rel}/${name}` : name;
              if (name === OUTPUT_DIR) { await walkOutputs(child, r); continue; }        // models this program saved beside the originals
              if (link.recursive && depth < MAX_DEPTH && wanted(r)) await walk(child, r, depth + 1);
              continue;
            }
            if (link.skipTiff && /\.tiffs?$/i.test(name)) continue;
            if (only && !only.has(rel)) continue;
            found.push([`${link.subdir}${rel ? `/${rel}` : ''}/${name}`, child]);
            if (found.length % 100 === 0) onProgress?.(`Checking the linked model folders… ${doneN} of ${total} done · listing ${label(link)}: ${found.length} files so far (${((performance.now() - t0) / 1000).toFixed(0)} s)`);
          }
        };
        // the NaucrateGIS folder of a linked folder (aligned / cropped models written there) is always read, whatever was chosen at import
        const walkOutputs = async (h, rel) => {
          for await (const [name, child] of h.entries()) {
            if (name.startsWith('.')) continue;
            if (child.kind === 'directory') await walkOutputs(child, `${rel}/${name}`);
            else found.push([`${link.subdir}/${rel}/${name}`.replace(/\/\//g, '/'), child]);
          }
        };
        await walk(dirHandle, '', 0);
      } catch (e) {                               // folder moved / deleted since the handle was stored, or access not given
        if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') link._needsAccess = true; else link._missing = true; return [];
      } finally {
        link._ms = Math.round(performance.now() - t0); link._files = found.length;
        onProgress?.(`Checking the linked model folders… ${++doneN} of ${total} (${link.source || link.subdir}: ${found.length} files, ${(link._ms / 1000).toFixed(1)} s)`);
      }
      return found;
    };
    // A folder that does not answer (a network drive or NAS that is off, a OneDrive folder that is stuck) must not keep the whole project
    // from opening: after LINK_TIMEOUT_MS it is given up on, shown as not reachable (the "Link problems" list), and the rest opens.
    const LINK_TIMEOUT_MS = 90000;
    const scanOne = (link) => new Promise((resolveP) => {
      if (opts.reuse && memo.has(link.key)) { const r = memo.get(link.key); link._missing = false; link._needsAccess = false; link._noHandle = false; link._timedOut = false; doneN++; return resolveP(r); }
      const timer = setTimeout(() => { link._missing = true; link._timedOut = true; link._ms = LINK_TIMEOUT_MS; onProgress?.(`Checking the linked model folders… ${++doneN} of ${total} (${link.source || link.subdir} did not answer, skipped)`); resolveP([]); }, LINK_TIMEOUT_MS);
      scanOne0(link).then((r) => { clearTimeout(timer); if (!link._timedOut && !link._missing && !link._needsAccess) memo.set(link.key, r); else memo.delete(link.key); resolveP(link._timedOut ? [] : r); }, () => { clearTimeout(timer); link._missing = true; resolveP([]); });
    });
    const results = new Array(total); let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, total) }, async () => { while (next < total) { const i = next++; results[i] = await scanOne(list[i]); } }));
    list.forEach((link, i) => {
      if (link._timedOut || link._missing || link._needsAccess) { link._missing = link._missing || link._timedOut; this.dirs.delete(link.subdir); return; }
      const before = this.models.length;
      for (const [path, child] of results[i] || []) this._add(path, child);
      for (const m of this.models.slice(before)) { m.external = true; m.linkKey = link.key; }
    });
    const timedOut = list.filter(l => l._timedOut); if (timedOut.length) console.warn('Linked folders that did not answer in 90 s (drive or network off?):', timedOut.map(l => l.source || l.subdir).join(', '));
    const slow = list.filter(l => l._ms > 3000).sort((a, b) => b._ms - a._ms);
    if (slow.length) console.info('Slow linked folders:', slow.map(l => `${l.source || l.subdir}: ${(l._ms / 1000).toFixed(1)} s, ${l._files} files`).join(' | '));
    this._finish();
  }
}

export async function asFile(entry) {
  return entry instanceof File ? entry : entry.getFile();
}

export const hasFSA = () => typeof window.showDirectoryPicker === 'function';

/** Walk a directory handle. Hidden folders (".cache", ".git") are skipped. */
export async function scanHandle(dirHandle, onProgress) {
  const folder = new ProjectFolder(dirHandle.name, 'fsa');
  folder.root = dirHandle;
  let n = 0;
  async function walk(handle, prefix) {
    for await (const [name, child] of handle.entries()) {
      if (name.startsWith('.')) continue;
      const path = prefix ? `${prefix}/${name}` : name;
      if (child.kind === 'directory') await walk(child, path);
      else { folder._add(path, child); if (++n % 500 === 0) onProgress?.(n); }
    }
  }
  await walk(dirHandle, '');
  folder._finish();
  return folder;
}

/** A project with no folder: no files, nothing to write into. `name` is the project's name until it is saved somewhere.
 *  `document`: the project it opens with (one kept in IKAROS), else a new one; `remote`: where in IKAROS it is kept
 *  ({ uuid, updatedAt, canWrite, ... }, see 03a-ikaros-projects.js), else null. */
export function noFolder(name, { document = null, remote = null } = {}) {
  const folder = new ProjectFolder(name, 'none');
  folder.document = document;
  folder.remote = remote;
  folder._finish();
  return folder;
}

/** Build a folder from an <input webkitdirectory> FileList. */
export function scanFileList(fileList) {
  const files = [...fileList];
  const rootName = files[0]?.webkitRelativePath.split('/')[0] || 'project';
  const folder = new ProjectFolder(rootName, 'input');
  for (const f of files) {
    const rel = f.webkitRelativePath.split('/').slice(1).join('/');
    if (rel.split('/').some(p => p.startsWith('.'))) continue;
    folder._add(rel, f);
  }
  folder._finish();
  return folder;
}

/** Copy files the user picked (an OBJ with its MTL, textures and sidecars) into
 *  `subdir` of the project folder (created if needed), e.g. "TrenchP/43b61a". Existing
 *  files with the same name are not overwritten. Returns the names copied. */
export async function copyIntoFolder(root, subdir, fileHandles, { overwrite = false } = {}) {
  let dir = root;
  for (const part of subdir.split('/').filter(Boolean)) dir = await dir.getDirectoryHandle(part, { create: true });
  const copied = [], skipped = [];
  for (const h of fileHandles) {
    const file = h instanceof File ? h : await h.getFile();
    if (!overwrite) { try { await dir.getFileHandle(file.name); skipped.push(file.name); continue; } catch { /* new file */ } }
    const fh = await dir.getFileHandle(file.name, { create: true });
    const w = await fh.createWritable(); await w.write(file); await w.close();
    copied.push(file.name);
  }
  return { copied, skipped };
}

/** "Link in place": record an external model folder (OBJ/DAE/… + its MTL, textures and
 *  georeference sidecars) under `subdir` of the project, e.g. "TrenchP/43b61a", WITHOUT
 *  copying any bytes. Returns the project.linkedModels entry to save; the handle itself is
 *  kept in IndexedDB (see rememberHandle), never in the project JSON (handles aren't
 *  serializable), so every browser that opens this project must grant access to the
 *  external folder once (the same "Allow access" step rasters already use). */
export async function linkFolder(dirHandle, subdir) {
  const key = `linkedmodel:${crypto.randomUUID?.() || String(Date.now() + Math.random())}`;
  linkedHandles.set(key, dirHandle);
  await rememberHandle(dirHandle, key);
  return { key, subdir };
}
/** Bulk import: one linked entry for a PARENT folder holding many model folders (one handle,
 *  so the browser asks for access once, not once per model). `folders` = relative paths of the
 *  model folders to bring in; they appear under `subdir` (e.g. "TrenchP"). */
export function linkParent(dirHandle, subdir, folders) {
  return linkFolder(dirHandle, subdir).then(l => ({ ...l, recursive: true, skipTiff: true, folders: [...folders], source: dirHandle.name }));
}

/** Find the folders below `parent` that hold a 3D model (an OBJ and its MTL / textures, as
 *  exported from Metashape). Returns [{rel, name, models:[file names], textures, tiffs, mtl, files}],
 *  where `files` are the handles worth copying (everything except TIFFs: the ortho images). */
export async function scanModelFolders(parent, onProgress) {
  const out = [];
  async function walk(h, rel, depth) {
    const files = [], subs = [];
    for await (const [name, child] of h.entries()) {
      if (name.startsWith('.')) continue;
      if (child.kind === 'directory') subs.push([name, child]); else files.push([name, child]);
    }
    const models = files.filter(([n]) => MODEL_EXT.test(n)).map(([n]) => n);
    if (models.length && !(rel && OBJECTS_DIR.test(rel.split('/').pop()))) {
      out.push({ rel, name: rel ? rel.split('/').pop() : h.name, models,
                 textures: files.filter(([n]) => /\.(jpe?g|png|webp|bmp|tga)$/i.test(n)).length,
                 tiffs: files.filter(([n]) => /\.tiffs?$/i.test(n) || /\.tif$/i.test(n)).map(([n]) => n),
                 mtl: files.some(([n]) => /\.mtl$/i.test(n)),
                 files: files.filter(([n]) => SIDECAR_EXT.test(n) || MODEL_EXT.test(n)).filter(([n]) => !/\.tiff?$/i.test(n)).map(([, c]) => c) });
      onProgress?.(out.length);
    }
    if (depth < MAX_DEPTH) for (const [name, child] of subs) await walk(child, rel ? `${rel}/${name}` : name, depth + 1);
  }
  await walk(parent, '', 0);
  return out.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true }));
}

/** Relink: point an existing linked entry (same key, so the project keeps its paths,
 *  alignments and cuts) at the folder where the files are now. */
export async function relinkHandle(key, dirHandle) {
  linkedHandles.set(key, dirHandle);
  await rememberHandle(dirHandle, key);
}

/** Handles linked or recalled earlier in this page session are served from memory; only a
 *  fresh page load has to read IndexedDB. */
const linkedHandles = new Map();
export async function recallLinkedHandle(key) {
  if (!linkedHandles.has(key)) { const h = await recallHandle(key); if (h) linkedHandles.set(key, h); }
  return linkedHandles.get(key) || null;
}

// ---- "Reopen last" support: persist the directory handle in IndexedDB ------
const DB = 'web3dgis', STORE = 'handles';
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
export async function rememberHandle(handle, key = 'last') {
  try {
    const db = await idb();
    await new Promise((res, rej) => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(handle, key); t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
  } catch (e) { console.warn('could not remember folder', e); }
}
export async function recallHandle(key = 'last') {
  try {
    const db = await idb();
    return await new Promise(res => {
      const r = db.transaction(STORE).objectStore(STORE).get(key);
      r.onsuccess = () => res(r.result || null);
      r.onerror = () => res(null);
    });
  } catch { return null; }
}
/** Ask (inside a click handler) for read/write permission on a remembered handle. */
export async function ensurePermission(handle, mode = 'readwrite') {
  if (!handle.queryPermission) return true;            // e.g. OPFS handles in tests
  const opts = { mode };
  if ((await handle.queryPermission(opts)) === 'granted') return true;
  return (await handle.requestPermission(opts)) === 'granted';
}

/** Write / read a binary side file in a sub-folder of the project folder (e.g. solids/<id>.bin.gz). */
export async function writeSidecar(root, subdir, name, bytes) {
  let dir = root;
  for (const part of subdir.split('/').filter(Boolean)) dir = await dir.getDirectoryHandle(part, { create: true });
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable(); await w.write(bytes); await w.close();
}
export async function readSidecar(root, relPath) {
  const parts = relPath.split('/').filter(Boolean), name = parts.pop();
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part);
  const fh = await dir.getFileHandle(name);
  return new Uint8Array(await (await fh.getFile()).arrayBuffer());
}
