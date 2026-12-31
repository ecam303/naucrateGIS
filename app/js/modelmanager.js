// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Model registry + loading pipeline, built for thousands of models.
//
// Strategy
//  * INDEX, DON'T LOAD: opening a project only records each OBJ's path. Geometry is
//    loaded when a model (or its folder group) is switched on.
//  * WORKER POOL: OBJ parsing and texture decoding run in N workers in parallel.
//  * BUDGET: switched-off models stay on the GPU (instant re-show) only while the
//    total size of hidden models is under the budget; beyond that the least recently
//    hidden are disposed. Visible models are never evicted.
//  * TEXTURE CAP: textures are downscaled in the worker to settings.maxTex.
//
// The site origin: the first loaded model defines it (unless the project already has
// one). All other jobs wait for it, so every model shares one local frame.

import * as THREE from 'three';
import { DEFAULT_NAMING, detectLayout, describeModel, applyKeyRule, groupLabel, keyContext } from './modelnames.js';

const WORKERS = Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));

export class ModelManager extends EventTarget {
  constructor(sceneRoot, settings) {
    super();
    this.root = sceneRoot;               // THREE.Group in local (origin-shifted) coordinates
    this.settings = settings;            // { maxTex, budgetMB, shade }
    this.origin = null;                  // [E, N, Z] float64
    this.folder = null;
    this.models = new Map();             // path -> ModelRecord
    this.groups = new Map();             // dir -> { dir, label, paths[], visible, opacity, object3d, offset }
    this.queue = [];
    this.active = 0;
    this.jobs = new Map();
    this.jobSeq = 0;
    this.hiddenLRU = [];                 // paths of loaded-but-hidden models, oldest first
    this.pickables = [];                 // meshes for picking (kept in sync)
    this.materialHook = null;            // called with every material made for a model mesh
    this.workers = Array.from({ length: WORKERS }, () => {
      const w = new Worker(new URL('./objworker.js', import.meta.url), { type: 'module' });
      w.busy = false;
      w.onmessage = (ev) => this._onResult(w, ev.data);
      w.onerror = (ev) => {
        console.error('worker error', ev.message);
        // a crashed worker must not leave its model 'loading' for ever
        if (w.busy && w.jobId) this._onResult(w, { jobId: w.jobId, ok: false, error: `the loader stopped unexpectedly (${ev.message || 'probably out of memory'}). Try Load full detail off, or export the model with fewer faces` });
      };
      return w;
    });
  }

  get workerCount() { return this.workers.length; }

  /** Register all models of a scanned folder (cheap: no file reads).
   *  naming = { layout, pattern, template } (see modelnames.js): decides each model's
   *  layer group and the key used to join it to the database. */
  index(folder, naming) {
    this.clear();
    this.folder = folder;
    this.naming = { ...DEFAULT_NAMING, ...(naming || {}) };
    this.detectedLayout = detectLayout(folder.models);
    this.layout = this.naming.layout === 'auto' ? this.detectedLayout : this.naming.layout;
    for (const m of folder.models) {
      const d = describeModel(m, this.layout, this.naming, folder.name, this.naming.layout === 'auto');
      if (!this.groups.has(d.group)) {
        const g = new THREE.Group();
        g.name = d.group;
        this.root.add(g);
        this.groups.set(d.group, { dir: d.group, label: groupLabel(d.group, folder.name),
                                   paths: [], visible: false, opacity: 1, object3d: g, offset: null });
      }
      this.groups.get(d.group).paths.push(m.path);
      // name = what the tree shows (context folder or file name); key = database join value;
      // stem stays the OBJ file name (used for sidecar files such as .wld3).
      this.models.set(m.path, { ...m, group: d.group, name: d.name, key: this._keyOf(m.path, d.key), ruleKey: d.key,
                                linked: this._ovr(m.path) !== undefined,
                                wanted: false, state: 'idle',
                                object3d: null, bbox: null, triangles: 0, gpuBytes: 0,
                                georef: null, warning: null, error: null });
    }
  }

  /** A hand-made link: a key, '' (linked to a trench only: no context, so the naming rule
   *  must not join it to one) -> null key, or undefined (no link: the naming rule decides). */
  _ovr(path) {
    const o = this.overrides?.[path];
    return o === undefined ? undefined : (o || null);
  }
  _keyOf(path, rule) { const o = this._ovr(path); return o === undefined ? rule : o; }

  /** Models linked to a context by hand (path -> key, saved in the project): the link wins
   *  over the naming rule, so a file needn't be renamed to be linked. */
  setKeyOverrides(map) {
    this.overrides = { ...(map || {}) };
    for (const r of this.models.values()) {
      r.key = this._keyOf(r.path, r.ruleKey || r.key);
      r.linked = this._ovr(r.path) !== undefined;
    }
    this._changed();
  }

  /** Recompute join keys after the pattern/template changed (no reload needed). */
  rekey(naming) {
    this.naming = { ...this.naming, ...naming };
    for (const r of this.models.values()) {
      const extra = keyContext(r.group, this.folder?.name, r.dir);
      let k = applyKeyRule(r.name, this.naming, extra);
      if (k === r.name && r.stem !== r.name) { const k2 = applyKeyRule(r.stem, this.naming, extra); if (k2 !== r.stem) k = k2; }
      r.ruleKey = k;
      r.key = this._keyOf(r.path, k);
      r.linked = this._ovr(r.path) !== undefined;
    }
    for (const r of this.models.values()) this._applyWanted(r);
    for (const r of this.models.values()) if (r.object3d) this._styleModel(r);
    this._kick(); this._changed();
  }

  clear() {
    for (const rec of this.models.values()) this._dispose(rec);
    for (const g of this.groups.values()) this.root.remove(g.object3d);
    this.models.clear(); this.groups.clear();
    this.queue = []; this.held = new Set(); this.hiddenLRU = []; this.pickables = [];
    this.jobs.clear();
  }

  // ---- visibility ------------------------------------------------------------
  setGroupVisible(dir, visible) {
    const g = this.groups.get(dir);
    if (!g) return;
    g.visible = visible;
    for (const p of g.paths) this._applyWanted(this.models.get(p));
    this._enforceBudget(); this._kick(); this._changed();
  }

  /** Load a model in the background without showing it (e.g. for a gallery picture). The model
   *  is hidden again as soon as it is built, so it never appears on the site by itself. */
  preload(path) {
    const r = this.models.get(path);
    if (!r || r.object3d || r.state === 'queued' || r.state === 'loading') return;
    r.preload = true; r.state = 'queued';
    this.queue.push(path); this._kick();
  }

  /** Paths of the models that are reconstructions (Architecture items): shown by their own tick in the Reconstructions layer. */
  setReconPaths(set) {
    const old = this.reconPaths || new Set();
    if (old.size === set.size && [...set].every(p => old.has(p))) return;
    this.reconPaths = set;
    for (const p of new Set([...old, ...set])) { const r = this.models.get(p); if (r) this._applyWanted(r); }
    this._enforceBudget(); this._kick(); this._changed();
  }

  setModelVisible(path, visible) {
    const rec = this.models.get(path);
    if (!rec) return;
    rec.hiddenByUser = !visible;
    this._applyWanted(rec);
    this._enforceBudget(); this._kick(); this._changed();
  }

  /** filter: Set of join keys allowed, or null for no filter (query "filter models"). */
  setFilter(keys) {
    this.filterKeys = keys;
    for (const rec of this.models.values()) this._applyWanted(rec);
    this._enforceBudget(); this._kick(); this._changed();
  }

  /** highlight: Map(joinKey -> THREE.Color) or null. */
  setHighlight(map) {
    this.highlight = map;
    for (const rec of this.models.values()) if (rec.object3d) this._styleModel(rec);
    this._changed();
  }

  /** One model's own opacity (multiplied by its folder's). */
  setModelOpacity(path, opacity) {
    const r = this.models.get(path);
    if (!r) return;
    r.opacity = opacity;
    if (r.object3d) this._styleModel(r);
    this._changed();
  }

  /**
   * Timeline fade: fades: Map(path -> 0..1) for the models the timeline governs (0 = not shown
   * at this moment), or null to end it. A light touch on the existing materials (no restyle),
   * so it can follow a slider; nothing is saved and a model's own opacity is kept.
   */
  setTimeFades(fades) {
    for (const r of this.models.values()) {
      const f = fades ? fades.get(r.path) : undefined;
      if (f === r.timeFade) continue;
      r.timeFade = f;
      if (!r.object3d) continue;
      for (const mesh of r.object3d.children) {
        const m = mesh.material, base = mesh.userData.styledOpacity ?? 1, o = base * (f ?? 1);
        mesh.visible = (f ?? 1) > 0;
        if (!m) continue;
        const wasT = m.transparent;
        m.opacity = o; m.transparent = o < 1; m.depthWrite = o >= 1;
        if (wasT !== m.transparent) m.needsUpdate = true;
      }
    }
  }

  setGroupOpacity(dir, opacity) {
    const g = this.groups.get(dir);
    if (!g) return;
    g.opacity = opacity;
    for (const p of g.paths) { const r = this.models.get(p); if (r.object3d) this._styleModel(r); }
    this._changed();
  }

  setGroupOffset(dir, offset) {
    const g = this.groups.get(dir);
    if (!g) return;
    g.offset = offset && offset.some(v => v) ? offset : null;
    // Reload models of this group so the new offset is applied in float64.
    for (const p of g.paths) { const r = this.models.get(p); this._dispose(r); r.state = 'idle'; this._applyWanted(r); }
    this._enforceBudget(); this._kick(); this._changed();
  }

  /** 'auto' | 'z' | 'y': how the models of this folder are turned upright (reloads them). */
  setGroupUpAxis(dir, up) {
    const g = this.groups.get(dir);
    if (!g) return;
    g.upAxis = up || 'auto';
    for (const p of g.paths) { const r = this.models.get(p); this._dispose(r); r.state = 'idle'; this._applyWanted(r); }
    this._enforceBudget(); this._kick(); this._changed();
  }

  /** One go for the folder's placement settings (reloads its models once): { assumeCrs, swapXY, upAxis, offset }. */
  setGroupFix(dir, fix) {
    const g = this.groups.get(dir);
    if (!g) return;
    if ('assumeCrs' in fix) g.assumeCrs = fix.assumeCrs ? +fix.assumeCrs : null;
    if ('prjText' in fix) { g.prjText = fix.prjText || ''; g.prjName = fix.prjText ? (fix.prjName || 'chosen.prj') : ''; }
    if ('swapXY' in fix) g.swapXY = !!fix.swapXY;
    if ('upAxis' in fix) g.upAxis = fix.upAxis || 'auto';
    if ('offset' in fix) g.offset = fix.offset && fix.offset.some(v => v) ? fix.offset : null;
    for (const p of g.paths) { const r = this.models.get(p); this._dispose(r); r.state = 'idle'; this._applyWanted(r); }
    this._enforceBudget(); this._kick(); this._changed();
  }

  /** Placement for ONE model: { assumeCrs, prjText, prjName, swapXY, upAxis, offset }, or null = back to its folder's settings. Reloads just that model. */
  setModelFix(path, fix) {
    const r = this.models.get(path);
    if (!r) return;
    r.fix = fix || null;
    this._dispose(r); r.state = 'idle'; this._applyWanted(r);
    this._enforceBudget(); this._kick(); this._changed();
  }

  /** EPSG code the models of this folder are in when they have no .prj (null = the project's own). Reloads them. */
  setGroupAssumeCrs(dir, code) {
    const g = this.groups.get(dir);
    if (!g) return;
    g.assumeCrs = code ? +code : null;
    for (const p of g.paths) { const r = this.models.get(p); this._dispose(r); r.state = 'idle'; this._applyWanted(r); }
    this._enforceBudget(); this._kick(); this._changed();
  }

  isWanted(rec) {
    const g = this.groups.get(rec.group);
    // reconstruction models (Architecture) have their own layer in Contents: only their own tick matters, not their folder's
    if (!(g.visible || this.reconPaths?.has(rec.path)) || rec.hiddenByUser) return false;
    if (this.filterKeys && !this.filterKeys.has(rec.key)) return false;
    return true;
  }

  _applyWanted(rec) {
    rec.wanted = this.isWanted(rec);
    if (rec.wanted) {
      if (rec.object3d) {
        rec.object3d.visible = true;
        this.hiddenLRU = this.hiddenLRU.filter(p => p !== rec.path);
      } else if (rec.state === 'idle' || rec.state === 'error') {
        rec.state = 'queued';
        this.queue.push(rec.path);
      }
    } else {
      if (rec.object3d && rec.object3d.visible) {
        rec.object3d.visible = false;
        this.hiddenLRU.push(rec.path);
      }
      if (rec.state === 'queued') { rec.state = 'idle'; }
    }
  }

  // ---- loading pipeline ----------------------------------------------------
  /** Bytes of all models that are in memory now (shown or hidden). */
  _residentBytes() { let n = 0; for (const r of this.models.values()) if (r.object3d) n += r.gpuBytes || 0; return n; }
  /** Memory guard: the browser tab dies ("Aw, Snap! STATUS_BREAKPOINT") when too many large models are in memory at once.
   *  Above the limit (Settings → models in memory, default 2000 MB) no further model is started: it waits (held) until room
   *  is made by switching other models off. Close to the limit only one model loads at a time. */
  _memoryRoom(inflight) {
    const cap = (this.settings.visibleMB || 2000) * 1024 * 1024, transient = 200 * 1024 * 1024;
    let used = this._residentBytes() + inflight * transient;
    if (used > cap) { this._enforceBudget(0); used = this._residentBytes() + inflight * transient; }   // hidden models go first
    return { cap, used, ok: used < cap, tight: used > cap * 0.6 };
  }
  _kick() {
    this.queue = this.queue.filter(p => this.models.get(p)?.state === 'queued');
    // models held back earlier start again as soon as there is room
    if (this.held?.size && this.origin && this._memoryRoom(this.active).used < (this.settings.visibleMB || 2000) * 1024 * 1024 * 0.8) {
      for (const p of [...this.held]) { const r = this.models.get(p); this.held.delete(p); if (r && r.wanted && !r.object3d && r.state === 'idle') { r.state = 'queued'; this.queue.push(p); } }
    }
    // Until the site origin exists, only one job may run: it defines the origin.
    let limit = this.origin ? this.workers.length : 1;
    while (this.queue.length && this.active < limit) {
      const room = this.origin ? this._memoryRoom(this.active) : { ok: true, tight: false };
      if (!room.ok) {                                 // over the limit: hold back what is still waiting
        this.held ||= new Set(); let n = 0;
        for (const p of this.queue) { const r = this.models.get(p); if (r) { r.state = 'idle'; r.memoryHeld = true; this.held.add(p); n++; } }
        this.queue = [];
        if (n) this.dispatchEvent(Object.assign(new Event('memlimit'), { held: this.held.size, limitMB: this.settings.visibleMB || 2000 }));
        break;
      }
      if (room.tight) limit = Math.min(limit, 1);
      if (this.active >= limit) break;
      const worker = this.workers.find(w => !w.busy);
      if (!worker) break;
      const rec = this.models.get(this.queue.shift());
      rec.state = 'loading';
      worker.busy = true;
      this.active++;
      const jobId = ++this.jobSeq;
      worker.jobId = jobId;
      this.jobs.set(jobId, rec.path);
      const group = this.groups.get(rec.group);
      // a placement chosen for this one model (Reproject mesh) replaces the folder's settings for it
      const f = rec.fix || null;
      const place = (k, folderValue) => f ? (k === 'offset' ? (f.offset?.some(v => v) ? f.offset : null) : f[k]) : folderValue;
      const job = {
        jobId, objEntry: rec.entry, stem: rec.stem, path: rec.path,
        cacheMB: this.settings.modelCache === false ? 0 : (this.settings.cacheMB || 6000),   // model cache (cachestore.js); 0 = off
        siblings: this.folder.siblings(rec.dir),
        fieldKey: rec.entry?.fieldKey || null,                       // field model: read from the cache only
        origin: this.origin, maxTex: Math.min((this.isFullRes?.(rec.path) && !this.fieldPrep) ? Math.max(this.settings.maxTex, this.gpuMaxTex || 8192) : this.settings.maxTex, this.gpuMaxTex || 16384),   // a model chosen for full resolution keeps its largest texture (up to the GPU limit)
        maxTris: (rec.fullDetail || (this.isFullRes?.(rec.path) && !this.fieldPrep)) ? 0 : (this.settings.maxTris || 0),   // 0 = no limit (Load full detail)
        manualOffset: place('offset', group.offset),
        crs: this.settings.crs || 32635,          // project CRS (EPSG): a model's .prj is projected into it
        upAxis: place('upAxis', group.upAxis) || 'auto',           // 'auto' | 'z' | 'y' (folder setting)
        assumeCrs: place('assumeCrs', group.assumeCrs) || null,       // EPSG of models without a .prj (folder setting)
        ownPrj: place('prjText', group.prjText) || null, ownPrjName: (f ? f.prjName : group.prjName) || '',   // a .prj chosen by hand for the folder (wins over a .prj beside the files)
        swapXY: !!place('swapXY', group.swapXY),                   // the files write X = northing, Y = easting (folder setting)
      };
      if (!rec.format || rec.format === 'obj') worker.postMessage(job);
      else {
        // DAE / FBX / glTF / PLY / STL: read on this thread (needs the DOM), converted to an
        // OBJ in memory, then placed and loaded by the worker like any OBJ (formats.js)
        import('./formats.js').then(f => f.convertToOBJ(rec.entry, rec.stem, job.siblings, job.upAxis))
          .then(c => { rec.convertNotes = c.notes; worker.postMessage({ ...job, objEntry: c.file, siblings: c.siblings, upAxis: 'z', origin: this.origin }); })
          .catch(err => this._onResult(worker, { jobId, ok: false, error: `${rec.format.toUpperCase()}: ${err?.message || err}` }));
      }
    }
    this._emit('queue');
  }

  _onResult(worker, msg) {
    worker.busy = false;
    this.active--;
    const path = this.jobs.get(msg.jobId);
    this.jobs.delete(msg.jobId);
    const rec = path && this.models.get(path);
    if (!rec) { this._kick(); return; }              // project was closed meanwhile
    if (!msg.ok) {
      rec.state = 'error'; rec.error = msg.error;
      console.warn('load failed', rec.path, msg.error);
    } else {
      if (!this.origin && msg.origin) {
        this.origin = msg.origin;
        this._emit('origin');
      }
      // The site origin can be set by something else (e.g. database points) while this
      // model was being parsed with its own provisional origin. The model is then moved by
      // the exact difference, so the order in which things load never matters.
      const o = msg.origin || this.origin;
      msg.shift = [o[0] - this.origin[0], o[1] - this.origin[1], o[2] - this.origin[2]];
      rec.fromCache = !!msg.fromCache;
      this._build(rec, msg);
      if (!rec.wanted) {                             // switched off while loading
        rec.object3d.visible = false;
        this.hiddenLRU.push(rec.path);
      }
    }
    this._enforceBudget();
    this._kick();
    this._changed();
  }

  _build(rec, msg) {
    const obj = new THREE.Group();
    obj.name = rec.name;
    obj.userData.modelPath = rec.path;
    let bytes = 0;
    for (const part of msg.parts) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(part.positions, 3));
      if (part.uvs) geom.setAttribute('uv', new THREE.BufferAttribute(part.uvs, 2));
      geom.setIndex(new THREE.BufferAttribute(part.index, 1));
      geom.computeBoundingSphere();
      geom.computeBoundingBox();
      bytes += part.positions.byteLength + (part.uvs?.byteLength || 0) + part.index.byteLength;
      let tex = null;
      if (part.texture) {
        tex = new THREE.Texture(part.texture);
        tex.flipY = false;                          // already flipped while decoding
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        bytes += part.texture.width * part.texture.height * 4 * 1.33;   // + mipmaps
      }
      const mesh = new THREE.Mesh(geom, null);
      mesh.userData.modelPath = rec.path;
      mesh.userData.baseColor = new THREE.Color().fromArray(part.color);
      mesh.userData.map = tex;
      mesh.userData.baseOpacity = part.opacity;
      mesh.userData.materialName = part.materialName;
      mesh.userData.mapFile = part.mapFile;
      obj.add(mesh);
    }
    const shift = new THREE.Vector3(...(msg.shift || [0, 0, 0]));
    obj.position.copy(shift);                       // usually (0, 0, 0)
    obj.userData.shift = shift.clone();             // kept: an alignment is applied on top (align.js)
    rec.object3d = obj;
    rec.state = 'loaded';
    rec.triangles = msg.triangles;
    rec.simplified = msg.simplified || null;      // { from, to }: a vertex-clustered preview of a model over the triangle limit
    rec.gpuBytes = bytes;
    rec.georef = [msg.georef, ...(rec.convertNotes || [])].filter(Boolean).join(' · ') || null;
    rec.rawBox = msg.rawBox || null;               // x, y, z range as written in the file (before any placement)
    rec.cacheKey = msg.cacheKey || null;          // the model cache entry of this load (field models are made from these)
    rec.texInfo = msg.texInfo || [];             // [{ name, w0, h0, w, h }]: original and loaded texture size
    rec.textureNote = msg.textureNote || null;    // why a texture is missing / replaced (objworker.js)
    rec.warning = [msg.farNote || null, msg.localUngeoreferenced ? `Local coordinates (largest value ${Math.round(msg.rawMaxAbs || 0).toLocaleString()}) with no georeference sidecar: this model was probably exported with a SHIFT (Metashape: Export Model → Shift). Export it again with Shift 0, 0, 0, or enter that shift under Georeference offset (local models).` : null,
                   msg.textureNote && !msg.textured ? `No texture: ${msg.textureNote}.` : null].filter(Boolean).join(' ') || null;
    // focus = outlier-proof box used for zooming (see robustBox in objworker.js)
    const fb = msg.focus || msg.bbox;
    rec.focus = fb ? new THREE.Box3(new THREE.Vector3(...fb[0]), new THREE.Vector3(...fb[1])).translate(shift) : null;
    rec.bbox = msg.bbox ? new THREE.Box3(new THREE.Vector3(...msg.bbox[0]),
                                         new THREE.Vector3(...msg.bbox[1])).translate(shift) : null;
    this._styleModel(rec);
    this.groups.get(rec.group).object3d.add(obj);
    this._rebuildPickables();
    // e.g. re-apply the model's saved crop (see crop.js)
    this.dispatchEvent(Object.assign(new Event('built'), { rec }));
  }

  /** Load one model again WITHOUT the triangle limit (after it came in as a simplified preview). */
  loadFullDetail(path) {
    const rec = this.models.get(path); if (!rec) return;
    rec.fullDetail = true;
    const shown = !rec.object3d || rec.object3d.visible;       // a model that was hidden (loaded for a gallery) stays hidden
    this._dispose(rec); rec.state = 'queued'; rec.wanted = shown; rec.error = null;
    this.queue.push(path);
    this._rebuildPickables(); this._kick(); this._changed();
  }

  /** (Re)create materials from current group opacity, highlight and shading settings. */
  /** Tint the selected model blue (texture kept) so you can see which model a pop-up is about. null = none. */
  setTint(path) {
    const old = this.tintPath;
    this.tintPath = path || null;
    for (const p of [old, this.tintPath]) { const r = p && this.models.get(p); if (r?.object3d) this._styleModel(r); }
    this._changed();
  }

  _styleModel(rec) {
    const g = this.groups.get(rec.group);
    const tint = !this.settings.noTint && rec.path === this.tintPath;   // Settings → Tint the selected model
    const hl = this.highlight?.get(`path:${rec.path}`) || this.highlight?.get(rec.key);   // one model by path, or every model of a join key
    const dim = this.highlight && !hl;
    for (const mesh of rec.object3d.children) {
      const u = mesh.userData;
      const styled = g.opacity * (rec.opacity ?? 1) * u.baseOpacity * (dim ? 0.35 : 1);
      u.styledOpacity = styled;                           // without the timeline's fade
      const opacity = styled * (rec.timeFade ?? 1);
      mesh.visible = (rec.timeFade ?? 1) > 0;
      const lit = this.settings.shade || !u.map;
      const Mat = lit ? THREE.MeshLambertMaterial : THREE.MeshBasicMaterial;
      if (lit && !mesh.geometry.attributes.normal) mesh.geometry.computeVertexNormals();
      mesh.material?.dispose();
      mesh.material = new Mat({
        map: hl ? null : u.map,
        color: hl ? hl : tint ? (u.map ? 0x8fbfff : 0x6aa6ff) : (u.map ? 0xffffff : u.baseColor),
        side: THREE.DoubleSide,                 // sections look inside single surfaces
        transparent: opacity < 1,
        opacity,
        depthWrite: opacity >= 1,
      });
      this.materialHook?.(mesh.material);       // e.g. recess.js: slabs set into a section face
    }
  }

  // ---- detail by distance (level of detail) ------------------------------------------
  // A model far away covers few pixels: drawing all its triangles costs time and shows nothing
  // more. Each heavy mesh (over LOD_MIN triangles) gets, the first time it is far, a COARSE
  // triangle list made by vertex clustering of its current (cut) triangles: the mesh is divided
  // into a grid of LOD_GRID cells along its longest side, every vertex is moved to the first
  // vertex of its cell, and triangles that collapse are dropped. The coarse list reuses the same
  // vertices (positions, texture coordinates), so it costs only an index buffer, and the texture
  // stays. updateLod() swaps each mesh between its detailed and coarse list from its size on
  // screen (diameter in pixels): near = full detail, far = coarse. The files are never changed.
  //  Settings: lodMode 'off' | 'balanced' (coarse under 350 px) | 'fast' (under 700 px).
  //  Anything that needs exact triangles (exporting, saving parts, height sampling) calls
  //  lodFull() first, or swaps the detail back itself (drape.js).
  updateLod(camera, viewportH) {
    const mode = this.settings.lodMode || 'balanced';
    const limit = mode === 'off' || this.lodSuspended ? 0 : mode === 'fast' ? 700 : 350;
    const k = viewportH / (2 * Math.tan((camera.fov * Math.PI / 180) / 2));
    const c = new THREE.Vector3();
    let built = 0, swapped = 0;
    for (const rec of this.models.values()) {
      const obj = rec.object3d;
      if (!obj?.visible) continue;
      for (const mesh of obj.children) {
        const g = mesh.geometry, u = mesh.userData;
        if (!g?.index || (u.lodLevel !== 1 && g.index.count / 3 < LOD_MIN)) continue;
        if (!g.boundingSphere) g.computeBoundingSphere();
        c.copy(g.boundingSphere.center).applyMatrix4(mesh.matrixWorld);
        const d = Math.max(1e-3, camera.position.distanceTo(c));
        const px = 2 * g.boundingSphere.radius * k / d;
        const far = limit > 0 && px < limit;
        if (far && u.lodLevel !== 1) {
          if (!u.coarseIndex) { if (built >= 2) continue; u.coarseIndex = coarseIndexOf(g); built++; }   // at most 2 new per call: no stall
          if (!u.coarseIndex) continue;
          u.detailIndex = g.index; g.setIndex(u.coarseIndex); u.lodLevel = 1; swapped++;
        } else if (!far && u.lodLevel === 1) {
          g.setIndex(u.detailIndex); u.lodLevel = 0; swapped++;
        }
      }
    }
    if (swapped) this._changed();
    return { built, swapped };                     // built > 0: call again soon (more may be waiting)
  }
  /** Every mesh back to its full triangle list (before exporting, saving parts, sampling). */
  lodFull() {
    for (const rec of this.models.values()) for (const mesh of rec.object3d?.children || []) {
      const u = mesh.userData;
      if (u.lodLevel === 1) { mesh.geometry.setIndex(u.detailIndex); u.lodLevel = 0; }
    }
  }
  /** After a model's triangles changed (cuts): its coarse list must be made again. */
  lodReset(rec) {
    for (const mesh of rec?.object3d?.children || []) { const u = mesh.userData; u.coarseIndex = null; u.detailIndex = null; u.lodLevel = 0; }
  }
  /** Triangles drawn now (coarse where coarse), for the status bar. */
  drawnTriangles() {
    let n = 0;
    for (const rec of this.models.values()) if (rec.object3d?.visible) for (const m of rec.object3d.children) n += (m.geometry?.index?.count || 0) / 3;
    return n;
  }

  restyleAll() { for (const r of this.models.values()) if (r.object3d) this._styleModel(r); this._changed(); }

  _dispose(rec) {
    if (!rec?.object3d) return;
    rec.object3d.parent?.remove(rec.object3d);
    for (const mesh of rec.object3d.children) {
      mesh.geometry.dispose();
      mesh.material?.dispose();
      if (mesh.userData.map) {
        mesh.userData.map.image?.close?.();      // free the ImageBitmap
        mesh.userData.map.dispose();
      }
      mesh.userData.pickMaterial?.dispose();
    }
    rec.object3d = null;
    rec.state = 'idle';
    rec.gpuBytes = 0;
  }

  _enforceBudget(toMB) {
    const budget = (toMB ?? this.settings.budgetMB) * 1024 * 1024;
    let hidden = this.hiddenLRU.reduce((s, p) => s + (this.models.get(p)?.gpuBytes || 0), 0);
    let evicted = false;
    while (hidden > budget && this.hiddenLRU.length) {
      const rec = this.models.get(this.hiddenLRU.shift());
      if (!rec || rec.wanted) continue;
      hidden -= rec.gpuBytes;
      this._dispose(rec);
      evicted = true;
    }
    if (evicted) this._rebuildPickables();
  }

  _rebuildPickables() {
    this.pickables = [];
    for (const rec of this.models.values()) {
      if (rec.object3d) for (const m of rec.object3d.children) this.pickables.push(m);
    }
  }

  // ---- queries ---------------------------------------------------------------
  stats() {
    let loaded = 0, visible = 0, tris = 0, bytes = 0, loading = 0, errors = 0, warnings = 0;
    for (const r of this.models.values()) {
      if (r.object3d) { loaded++; bytes += r.gpuBytes; if (r.object3d.visible) { visible++; tris += r.triangles; } }
      if (r.state === 'loading' || r.state === 'queued') loading++;
      if (r.state === 'error') errors++;
      if (r.warning) warnings++;
    }
    return { total: this.models.size, loaded, visible, tris, bytes, loading, errors, warnings };
  }

  /**
   * Box to frame for "zoom to all": the focus boxes of the visible models, keeping only
   * models near the main cluster. A model kilometres away (e.g. demo data, or one in the
   * wrong CRS) would otherwise shrink everything else to a dot. "Near" = within 200 m, or
   * 20x the typical spread of model centres, of the median centre.
   * Models flagged as not georeferenced are skipped for the same reason.
   */
  visibleBox(paths = null) {
    const boxes = [];
    for (const r of this.models.values()) {
      if (paths && !paths.includes(r.path)) continue;
      if (r.object3d?.visible && r.focus && !r.warning) boxes.push(r.focus);
    }
    return clusterBox(boxes);
  }

  /** Focus box of the given model paths (loaded ones), without cluster filtering. */
  boxOf(paths) {
    const box = new THREE.Box3();
    for (const p of paths) { const r = this.models.get(p); if (r?.focus && r.object3d) box.union(r.focus); }
    return box;
  }

  _changed() { this._emit('change'); }
  _emit(type) { this.dispatchEvent(new Event(type)); }
}

/** Union of boxes near the median centre (outlier models left out). */
export function clusterBox(boxes) {
  const box = new THREE.Box3();
  if (!boxes.length) return box;
  const centres = boxes.map(b => b.getCenter(new THREE.Vector3()));
  const med = (k) => { const v = centres.map(c => c[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
  const m = new THREE.Vector3(med('x'), med('y'), med('z'));
  const d = centres.map(c => c.distanceTo(m));
  const spread = [...d].sort((a, b) => a - b)[Math.floor(d.length / 2)];
  const limit = Math.max(200, 20 * spread);
  boxes.forEach((b, i) => { if (d[i] <= limit) box.union(b); });
  return box;
}

const LOD_MIN = 60000;        // meshes with fewer triangles are always drawn in full
const LOD_GRID = 160;         // cells along the longest side of a mesh for its coarse version
/** Vertex clustering of a mesh's current triangles (see updateLod). */
function coarseIndexOf(g) {
  const idx = g.index.array, pos = g.attributes.position.array;
  if (!g.boundingBox) g.computeBoundingBox();
  const b = g.boundingBox, size = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z) || 1;
  const cell = size / LOD_GRID, inv = 1 / cell, N = LOD_GRID + 2;
  const rep = new Map();                       // cell -> representative vertex
  const out = new (idx.constructor)(idx.length);
  let k = 0;
  const repOf = (v) => {
    const key = (Math.floor((pos[3 * v] - b.min.x) * inv) * N + Math.floor((pos[3 * v + 1] - b.min.y) * inv)) * N + Math.floor((pos[3 * v + 2] - b.min.z) * inv);
    let r = rep.get(key); if (r === undefined) { rep.set(key, v); r = v; } return r;
  };
  for (let t = 0; t < idx.length; t += 3) {
    const a = repOf(idx[t]), c1 = repOf(idx[t + 1]), c2 = repOf(idx[t + 2]);
    if (a === c1 || a === c2 || c1 === c2) continue;          // collapsed: dropped
    out[k++] = a; out[k++] = c1; out[k++] = c2;
  }
  if (k > idx.length * 0.7) return null;       // hardly smaller: not worth it
  return new THREE.BufferAttribute(out.slice(0, k), 1);
}
