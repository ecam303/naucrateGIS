// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// The viewer of the Architecture tab: its own renderer, camera and controls (like the Objects
// gallery), drawing copies of models that the site scene has already loaded (same geometry and
// textures, so nothing is read twice), in the site's own local coordinates:
//   - the reconstruction(s), with one opacity;
//   - the End of Season (EoS) model(s) of the trench, switched on and off;
//   - polygons (Structures and any architectural layers), as outlines;
//   - SEGMENTS: parts of the EoS model painted in a phase colour (lasso or brush).
//
// Segmenting. The model file is never changed. Every triangle of an EoS part has a code (which
// segment it belongs to, or none) kept in an Int16Array; the coloured overlay is a second mesh
// built from just those triangles (sharing the model's vertex buffer) drawn slightly in front.
// Lasso: the EoS is drawn once with depth into an off-screen target; a triangle is taken when
// its centre falls inside the loop AND its depth matches the depth buffer there, i.e. it is
// the surface you can see, not a wall behind it. Brush: the same depth buffer gives the 3D
// point under the pointer; triangles whose centres lie within the brush radius of that point
// and that face the camera are taken (a uniform grid over the centres makes this fast).
// Segments are saved in the project as run-length ranges of triangle numbers, per model part,
// with the triangle count, so a changed model is detected and the segment ignored.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';

const depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });

const THREE_MOUSE = THREE.MOUSE;
export class ArchView {
  constructor(host, deps) {
    this.D = deps;
    this.host = host;
    this.canvas = host.querySelector('canvas.av-gl');
    this.lasso = host.querySelector('canvas.av-lasso');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xe9e7e1);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8678, 2.2));
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.01, 2000);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.zoomToCursor = true;
    this.controls.addEventListener('change', () => { this.depthSnap = null; this.draw(); });
    this.reconG = new THREE.Group(); this.eosG = new THREE.Group(); this.segG = new THREE.Group(); this.polyG = new THREE.Group();
    this.buildG = new THREE.Group(); this.handleG = new THREE.Group();   // the reconstruction being built (recon.js) and its drag handles
    this.cutG = new THREE.Group(); this.scene.add(this.cutG); this.sliceMode = false; this.placeMode = false; this.traceMode = false; this.traceG = new THREE.Group(); this.scene.add(this.traceG);
    this.scene.add(this.reconG, this.eosG, this.segG, this.polyG, this.buildG, this.handleG);
    this.cache = new Map();            // path -> { group, meshes[] } (copies of the site's meshes)
    this.seg = new Map(); this.staleInfo = new Map();              // `${path}#${part}` -> { mesh, n, code Int16Array, cen, grid }
    this.regions = [];                 // the project's segments (shared array)
    this.flags = { recon: true, eos: true, segs: true, polys: true };
    this.opacity = 1;
    this.tool = 'orbit'; this.erase = false; this.size = 0.05; this.active = -1;
    this.phaseOnly = null;      // Set of phases to show (null = all segments); the EoS model is then drawn faded
    this.eosFade = 0.12;        // opacity of the EoS model while only some phases are shown
    this.undo = []; this.redo = [];
    this.depthSnap = null; this.need = false;
    this.rt = null;
    this._bind(); this._bindHandles();
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
  }

  // ---- drawing ------------------------------------------------------------
  draw() { if (this.need) return; this.need = true; requestAnimationFrame(() => { this.need = false; this._scaleHandles(); this.renderer.render(this.scene, this.camera); }); }
  _scaleHandles() { for (const h of this.handleG.children) { const d = this.camera.position.distanceTo(h.position); h.scale.setScalar(Math.max(d * 0.014, 1e-3)); } }
  resize() {
    const b = this.host.getBoundingClientRect();
    if (b.width < 10) return;
    this.renderer.setSize(b.width, b.height, false);
    this.canvas.style.width = '100%'; this.canvas.style.height = '100%';
    this.lasso.width = b.width; this.lasso.height = b.height;
    this.camera.aspect = b.width / b.height; this.camera.updateProjectionMatrix();
    this.depthSnap = null; this.draw();
  }

  // ---- model copies -------------------------------------------------------
  /** Copy of a site model for this viewer; null while the site has not loaded it.
   *  The copy has its OWN geometry object (vertex and texture buffers shared, so no extra memory) with the
   *  model's FULL triangle list: the map's distance-based detail (modelmanager.updateLod) swaps a coarse
   *  list into the map's geometry, and a shared geometry would show that coarse list here, with smeared
   *  texture and a triangle count that no longer matches the saved segments. Here nothing is simplified. */
  copyOf(path) {
    const rec = this.D.manager.models.get(path);
    const fullIndex = (c) => (c.userData.lodLevel === 1 && c.userData.detailIndex) || c.geometry.index;
    const old = this.cache.get(path);
    if (old) {
      // still the same loaded model with the same triangles? otherwise build the copy again
      const src = rec?.object3d?.children.filter(c => c.isMesh) || [];
      if (src.length === old.meshes.length && src.every((c, i) => old.meshes[i].userData.src === fullIndex(c))) return old;
      this.cache.delete(path);
    }
    if (!rec?.object3d) return null;
    rec.object3d.updateWorldMatrix(true, true);
    const group = new THREE.Group();
    group.matrixAutoUpdate = false; group.matrix.copy(rec.object3d.matrixWorld);
    const meshes = [];
    rec.object3d.children.forEach((c, i) => {
      if (!c.isMesh) return;
      const s = c.material;
      const g = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(c.geometry.attributes)) g.setAttribute(k, a);
      const fi = fullIndex(c); if (fi) g.setIndex(fi);
      for (const gr of c.geometry.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
        map: s?.map || null, color: s?.map ? 0xffffff : (s?.color || 0xcccccc), side: THREE.DoubleSide,
        vertexColors: !!s?.vertexColors, transparent: true, opacity: 1 }));
      m.matrixAutoUpdate = false; m.matrix.copy(c.matrix); m.userData = { path, part: i, src: fi };
      group.add(m); meshes.push(m);
    });
    const o = { group, meshes };
    this.cache.set(path, o);
    return o;
  }

  /** Show these reconstructions and EoS models; returns the paths still loading. */
  setModels(reconPaths, eosPaths) {
    this.reconG.clear(); this.eosG.clear();
    const wait = [];
    for (const p of reconPaths) { const c = this.copyOf(p); if (c) this.reconG.add(c.group); else wait.push(p); }
    for (const p of eosPaths) { const c = this.copyOf(p); if (c) this.eosG.add(c.group); else wait.push(p); }
    this.setOpacity(this.opacity);
    this.buildSeg(eosPaths);
    this.applyEosFade();
    this.applyFlags();
    this.scene.updateMatrixWorld(true);
    return wait;
  }
  setFlags(f) { Object.assign(this.flags, f); this.applyFlags(); }
  applyFlags() {
    const only = this.phaseOnly?.size > 0;                    // showing chosen phases: segments + faded EoS, nothing else
    // every box does what it says; ticking phases in the list sets them for you (see applyPhaseSel) and you can change them after
    this.reconG.visible = !!this.flags.recon; this.eosG.visible = !!this.flags.eos;
    this.segG.visible = !!this.flags.segs; this.polyG.visible = !!this.flags.polys; this.buildG.visible = this.flags.build !== false;
    this.applyEosFade();
    this.depthSnap = null; this.draw();
  }
  /** The EoS model sits behind the chosen phases, very faded, so they can be seen in place. */
  applyEosFade() {
    const base = this.phaseOnly?.size > 0 ? this.eosFade : 1;
    for (const g of this.eosG.children) {                       // each End of Season model has its own see-through value (Multi view), kept in eosOpacity[path]
      const v = base * (this.eosOpacity?.[g.children[0]?.userData?.path] ?? 1);
      g.traverse(o => { if (o.isMesh) { o.material.transparent = true; o.material.opacity = v; o.material.depthWrite = v >= 0.99; } });
    }
  }
  setOpacity(v) {
    this.opacity = v;
    for (const g of this.reconG.children) g.traverse(o => { if (o.isMesh) { o.material.opacity = v; o.material.depthWrite = v >= 0.99; } });
    this.draw();
  }
  frame(which = 'any') {
    const box = new THREE.Box3();
    const add = (g) => g.visible && g.children.length && box.union(new THREE.Box3().setFromObject(g));
    if (which === 'eos') add(this.eosG); else { add(this.reconG); if (box.isEmpty()) add(this.eosG); }
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3()), r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.3);
    this.camera.near = r / 200; this.camera.far = r * 200; this.camera.updateProjectionMatrix();
    this.camera.position.copy(c).add(new THREE.Vector3(0.7, -1, 0.75).normalize().multiplyScalar(r / Math.sin(THREE.MathUtils.degToRad(20)) * 1.1));
    this.controls.target.copy(c); this.controls.update(); this.draw();
  }
  /** The render look: a white background, no drag handles, cuts or outlines, and no picking of elements (so a click only moves the camera). */
  setLook(render) {
    this.renderLook = !!render;
    this.scene.background = new THREE.Color(render ? 0xffffff : 0xe9e7e1);
    for (const g of [this.handleG, this.cutG, this.traceG]) g.visible = !render;
    this.draw();
  }
  getCamera() { const p = this.camera.position, t = this.controls.target; return { p: [p.x, p.y, p.z], t: [t.x, t.y, t.z] }; }
  setCamera(c) {
    if (!c?.p || !c?.t) return;
    const box = new THREE.Box3().setFromObject(this.buildG), r = box.isEmpty() ? 5 : Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.3);
    this.camera.near = r / 200; this.camera.far = r * 200; this.camera.updateProjectionMatrix();
    this.camera.position.set(...c.p); this.controls.target.set(...c.t); this.controls.update(); this.draw();
  }
  /** Frame the reconstruction that is being built (not the site models). */
  frameBuild() {
    this.buildG.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.buildG); if (box.isEmpty()) return false;
    const c = box.getCenter(new THREE.Vector3()), r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.3);
    this.camera.near = r / 200; this.camera.far = r * 200; this.camera.updateProjectionMatrix();
    this.camera.position.copy(c).add(new THREE.Vector3(0.7, -1, 0.75).normalize().multiplyScalar(r / Math.sin(THREE.MathUtils.degToRad(20)) * 1.1));
    this.controls.target.copy(c); this.controls.update(); this.draw(); return true;
  }
  /** A JPG of the view at `scale` times the size on screen (a sharper picture than the window), with optional caption lines at the bottom left. */
  async renderPicture(scale = 2, caption = []) {
    const r = this.renderer, b = this.host.getBoundingClientRect(), pr = r.getPixelRatio();
    r.setPixelRatio(1); r.setSize(Math.round(b.width * scale), Math.round(b.height * scale), false);
    r.render(this.scene, this.camera);
    const W = this.canvas.width, H = this.canvas.height, out = document.createElement('canvas'); out.width = W; out.height = H;
    const c = out.getContext('2d'); c.drawImage(this.canvas, 0, 0);
    const lines = caption.filter(Boolean);
    if (lines.length) {
      const k = scale; c.font = `${Math.round(12 * k)}px system-ui, sans-serif`; c.textBaseline = 'top';
      const lh = 16 * k, wmax = Math.max(...lines.map(t => c.measureText(t).width), 10);
      c.fillStyle = 'rgba(255,255,255,0.88)'; c.fillRect(8 * k, H - 12 * k - lh * lines.length, wmax + 14 * k, lh * lines.length + 8 * k);
      c.fillStyle = '#222'; lines.forEach((t, i) => c.fillText(t, 14 * k, H - 8 * k - lh * (lines.length - i)));
    }
    r.setPixelRatio(pr); r.setSize(b.width, b.height, false); this.draw();
    return { blob: await new Promise(res => out.toBlob(res, 'image/jpeg', 0.92)), w: W, h: H };
  }
  /** The reconstruction seen straight from above, as a picture with a clear background and its extent on the ground:
   *  { blob (PNG), w, h, box: [x0, y0, x1, y1] in the view's own coordinates }. Only the reconstruction is drawn (the End of
   *  Season model, handles and outlines are left out), so the picture can lie on the site as a map layer. An orthographic
   *  camera is used: every wall is at true plan scale, `pxPerM` pixels a metre (fewer when the longest side would pass `maxPx`). */
  async planPicture(pxPerM = 100, maxPx = 3000) {
    const g = this.buildG; if (!g || !g.children.length) return null;
    const box = new THREE.Box3().setFromObject(g); if (box.isEmpty()) return null;
    const pad = 0.2, x0 = box.min.x - pad, y0 = box.min.y - pad, x1 = box.max.x + pad, y1 = box.max.y + pad;
    const k = Math.min(pxPerM, maxPx / Math.max(x1 - x0, y1 - y0)), W = Math.max(8, Math.round((x1 - x0) * k)), H = Math.max(8, Math.round((y1 - y0) * k));
    const cam = new THREE.OrthographicCamera(x0, x1, y1, y0, 0.1, 10000);
    cam.up.set(0, 1, 0); cam.position.set(0, 0, box.max.z + 1000); cam.lookAt(0, 0, box.max.z); cam.updateMatrixWorld();
    const inBuild = (o) => { for (let p = o; p; p = p.parent) if (p === g) return true; return false; };
    const hidden = []; this.scene.traverse(o => { if (o.visible && (o.isMesh || o.isLine || o.isPoints || o.isSprite) && !inBuild(o)) { hidden.push(o); o.visible = false; } });
    const r = this.renderer, rt = new THREE.WebGLRenderTarget(W, H), col = new THREE.Color(); r.getClearColor(col); const al = r.getClearAlpha(), bg = this.scene.background;
    this.scene.background = null; r.setClearColor(0x000000, 0); r.setRenderTarget(rt); r.clear(); r.render(this.scene, cam);
    const px = new Uint8Array(W * H * 4); r.readRenderTargetPixels(rt, 0, 0, W, H, px);
    r.setRenderTarget(null); r.setClearColor(col, al); this.scene.background = bg; hidden.forEach(o => { o.visible = true; }); rt.dispose(); this.draw();
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d'), im = c.createImageData(W, H);
    for (let j = 0; j < H; j++) im.data.set(px.subarray((H - 1 - j) * W * 4, (H - j) * W * 4), j * W * 4);      // the read-back is bottom row first
    c.putImageData(im, 0, 0);
    return { blob: await new Promise(res => cv.toBlob(res, 'image/png')), w: W, h: H, box: [x0, y0, x1, y1], zTop: box.max.z, pxPerM: k };
  }
  topView() {
    const c = this.controls.target, d = this.camera.position.distanceTo(c);
    this.camera.position.set(c.x, c.y - 0.0001, c.z + d); this.controls.update(); this.draw();
  }

  // ---- polygons -----------------------------------------------------------
  /** groups: [{ color, features: [GeoJSON feature with absolute coordinates] }] */
  setPolygons(groups, toLocal, zFallback) {
    for (const o of [...this.polyG.children]) { this.polyG.remove(o); o.geometry.dispose(); o.material.dispose(); }
    for (const g of groups) {
      const pos = [];
      const ring = (r) => { for (let i = 0; i + 1 < r.length; i++) { for (const q of [r[i], r[i + 1]]) {
        const v = toLocal([q[0], q[1], Number.isFinite(q[2]) && q[2] !== 0 ? q[2] : zFallback]); pos.push(v.x, v.y, v.z + 0.01); } } };
      const geom = (gm) => {
        if (!gm) return;
        if (gm.type === 'Polygon') gm.coordinates.forEach(ring);
        else if (gm.type === 'MultiPolygon') gm.coordinates.forEach(p => p.forEach(ring));
        else if (gm.type === 'LineString') ring(gm.coordinates);
        else if (gm.type === 'MultiLineString') gm.coordinates.forEach(ring);
      };
      for (const f of g.features) geom(f.geometry);
      if (!pos.length) continue;
      const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const l = new THREE.LineSegments(bg, new THREE.LineBasicMaterial({ color: g.color || 0xd9381e, depthTest: false, transparent: true }));
      l.renderOrder = 50; this.polyG.add(l);
    }
    this.draw();
  }

  // ---- segments -----------------------------------------------------------
  /** Per-triangle codes for the EoS parts on show; the saved ranges of every segment applied. */
  buildSeg(eosPaths) {
    this.clearSegMeshes();
    this.seg.clear();
    for (const p of eosPaths) {
      const c = this.cache.get(p); if (!c) continue;
      for (const mesh of c.meshes) {
        const idx = mesh.geometry.index;
        const n = idx ? idx.count / 3 : mesh.geometry.attributes.position.count / 3;
        this.seg.set(`${p}#${mesh.userData.part}`, { mesh, n: Math.floor(n), code: new Int16Array(Math.floor(n)).fill(-1), cen: null, grid: null });
      }
    }
    this.staleInfo.clear();
    this.regions.forEach((r, i) => {
      r.stale = false;                                                  // worked out afresh each time the models on show change
      for (const [key, ranges] of Object.entries(r.faces || {})) {
        const s = this.seg.get(key); if (!s) continue;
        if (r.tri?.[key] !== s.n) { r.stale = true; this.staleInfo.set(r.id, { saved: r.tri?.[key], now: s.n }); continue; }   // painted on a model with another triangle count (e.g. a simplified preview): not applied, and never erased by a save (see persist)
        for (let k = 0; k < ranges.length; k += 2) s.code.fill(i, ranges[k], ranges[k] + ranges[k + 1]);
      }
    });
    this.rebuildOverlay();
  }
  clearSegMeshes() { for (const o of [...this.segG.children]) { this.segG.remove(o); o.geometry.dispose(); o.material.dispose(); } }
  /** The coloured meshes: one per segment and model part, from that segment's triangles. */
  rebuildOverlay() {
    this.clearSegMeshes();
    const colorOf = (i) => this.D.colorOf(this.regions[i]);
    for (const [key, s] of this.seg) {
      const by = new Map();
      for (let t = 0; t < s.n; t++) { const c = s.code[t]; if (c >= 0 && this.regions[c] && (!this.phaseOnly?.size || this.phaseOnly.has(this.regions[c].phase || ''))) { let a = by.get(c); if (!a) by.set(c, a = []); a.push(t); } }
      const src = s.mesh.geometry, idx = src.index;
      for (const [c, tris] of by) {
        const arr = new Uint32Array(tris.length * 3);
        tris.forEach((t, k) => { for (let j = 0; j < 3; j++) arr[3 * k + j] = idx ? idx.getX(3 * t + j) : 3 * t + j; });
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', src.attributes.position); g.setIndex(new THREE.BufferAttribute(arr, 1));
        const m = new THREE.MeshBasicMaterial({ color: colorOf(c), transparent: true, opacity: c === this.active ? 0.8 : (this.phaseOnly?.size ? 0.85 : 0.55), side: THREE.DoubleSide,
                                                depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        const o = new THREE.Mesh(g, m);
        o.matrixAutoUpdate = false;
        o.matrix.copy(s.mesh.parent.matrix).multiply(s.mesh.matrix);       // the model's own placement
        this.segG.add(o);
      }
    }
    this.draw();
  }
  /** World-space points [x, y, z] of the vertices of the triangles of segment i (the model's own placement applied), at most `max` of them. */
  regionPoints(i, max = 60000) {
    const out = [], v = new THREE.Vector3();
    for (const [key, s] of this.seg) {
      const m = new THREE.Matrix4().copy(s.mesh.parent.matrix).multiply(s.mesh.matrix), pos = s.mesh.geometry.attributes.position, idx = s.mesh.geometry.index;
      let cnt = 0; for (let t = 0; t < s.n; t++) if (s.code[t] === i) cnt++;
      if (!cnt) continue;
      const step = Math.max(1, Math.ceil(cnt * 3 / max));
      let k = 0;
      for (let t = 0; t < s.n; t++) {
        if (s.code[t] !== i || (k++ % step)) continue;
        for (let j = 0; j < 3; j++) { v.fromBufferAttribute(pos, idx ? idx.getX(3 * t + j) : 3 * t + j).applyMatrix4(m); out.push([v.x, v.y, v.z]); }
      }
    }
    return out;
  }

  // ---- the reconstruction being built (recon.js): its meshes and drag handles ------
  /** Show a three.js group as the reconstruction being built (null clears it). */
  setBuild(group) {
    for (const o of [...this.buildG.children]) this.buildG.remove(o);
    if (group) this.buildG.add(group);
    this.draw();
  }
  /** Handles: [{ id, kind, pos: [x, y, z], origin: [x, y, z], dir: [dx, dy, dz], colour }]; dragging one moves it along origin + t*dir and calls onHandle(handle, t). */
  setHandles(list) {
    for (const o of [...this.handleG.children]) { this.handleG.remove(o); o.geometry.dispose(); o.material.dispose(); }
    this.handles = list || [];
    for (const h of this.handles) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), new THREE.MeshBasicMaterial({ color: h.colour || 0xe63946, depthTest: false, transparent: true, opacity: 0.95 }));
      m.position.set(...h.pos); m.renderOrder = 100; m.userData.handle = h; this.handleG.add(m);
    }
    this.draw();
  }
  _hitHandle(e) {
    if (!this.handles?.length) return null;
    const b = this.canvas.getBoundingClientRect(), ndc = new THREE.Vector2((e.clientX - b.left) / b.width * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
    const rc = new THREE.Raycaster(); rc.setFromCamera(ndc, this.camera); this._scaleHandles(); this.handleG.updateMatrixWorld(true);
    const hit = rc.intersectObjects(this.handleG.children, false)[0]; return hit ? { h: hit.object.userData.handle, ray: rc.ray } : null;
  }
  /** Parameter t of the point on the line origin + t*dir that is nearest to the ray. */
  static lineParam(ray, origin, dir) {
    const o = new THREE.Vector3(...origin), d = new THREE.Vector3(...dir).normalize(), w = o.clone().sub(ray.origin), r = ray.direction;
    const a = d.dot(d), b = d.dot(r), c = r.dot(r), dd = d.dot(w), e = r.dot(w), den = a * c - b * b;
    return Math.abs(den) < 1e-9 ? 0 : (b * e - c * dd) / den;           // closest approach of two lines
  }
  _bindHandles() {
    const host = this.host; let drag = null;
    host.addEventListener('pointerdown', (e) => {
      const hit = this._hitHandle(e); if (!hit || e.button !== 0) return;
      e.stopPropagation(); e.preventDefault(); drag = hit.h; this.controls.enabled = false; host.setPointerCapture?.(e.pointerId);
    }, true);
    host.addEventListener('pointermove', (e) => {
      if (drag) {
        const b = this.canvas.getBoundingClientRect(), rc = new THREE.Raycaster();
        rc.setFromCamera(new THREE.Vector2((e.clientX - b.left) / b.width * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1), this.camera);
        e.stopPropagation(); this.onHandle?.(drag, ArchView.lineParam(rc.ray, drag.origin, drag.dir)); return;
      }
      if (this.handles?.length) this.canvas.style.cursor = this._hitHandle(e) ? 'grab' : '';
    }, true);
    const end = (e) => { if (!drag) return; drag = null; this.controls.enabled = true; this.onHandleEnd?.(); };
    host.addEventListener('pointerup', end, true); host.addEventListener('pointercancel', end, true);
    let sdown = null;
    host.addEventListener('pointerdown', (e) => { sdown = e.button === 0 && (this.sliceMode || this.placeMode || this.traceMode) && e.target === this.canvas ? { x: e.clientX, y: e.clientY } : null; });
    host.addEventListener('pointerup', (e) => {
      if (!sdown || !(this.sliceMode || this.placeMode || this.traceMode)) { sdown = null; return; }
      const moved = Math.hypot(e.clientX - sdown.x, e.clientY - sdown.y); sdown = null; if (moved > 4) return;
      const b = this.canvas.getBoundingClientRect(), p = this.pointAt(e.clientX - b.left, e.clientY - b.top);
      if (p) (this.traceMode ? this.onTracePoint : this.placeMode ? this.onPlacePoint : this.onSlicePoint)?.(p);
    });
    host.addEventListener('dblclick', (e) => { if (this.traceMode && e.target === this.canvas) { e.preventDefault(); this.onTraceClose?.(); } });
    // a plain click on the built reconstruction selects that element (wall, roof, floor, part) while navigating
    let down = null;
    host.addEventListener('pointerdown', (e) => { down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null; });
    host.addEventListener('pointerup', (e) => {
      if (!down || this.renderLook || !this.onPickBuild || this.tool !== 'orbit' || this.sliceMode || this.placeMode || this.traceMode || !this.buildG.children.length) { down = null; return; }
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y); down = null; if (moved > 4) return;
      const b = this.canvas.getBoundingClientRect(), rc = new THREE.Raycaster();
      rc.setFromCamera(new THREE.Vector2((e.clientX - b.left) / b.width * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1), this.camera);
      this.buildG.updateMatrixWorld(true);
      const hit = rc.intersectObjects(this.buildG.children, true).find(h => h.object.userData.elementId);
      if (hit) this.onPickBuild(hit.object.userData.elementId, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey });
    });
  }
  /** The cuts across a footing, drawn in red on top of the model; pending = the first point of a cut being drawn. cuts: [x1, y1, z1, x2, y2, z2]. */
  setCuts(cuts, pending) {
    for (const o of [...this.cutG.children]) { this.cutG.remove(o); o.geometry.dispose(); }
    const pos = []; for (const c of cuts || []) pos.push(c[0], c[1], c[2] + 0.03, c[3], c[4], c[5] + 0.03);
    if (pos.length) { const l = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)), new THREE.LineBasicMaterial({ color: 0xe5173f, depthTest: false, transparent: true })); l.renderOrder = 999; l.raycast = () => {}; this.cutG.add(l); }
    if (pending) { const pt = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([pending[0], pending[1], pending[2] + 0.03], 3)), new THREE.PointsMaterial({ color: 0xe5173f, size: 11, sizeAttenuation: false, depthTest: false })); pt.renderOrder = 999; pt.raycast = () => {}; this.cutG.add(pt); }
    this.draw();
  }
  /** Slice mode: a plain click (not a drag) on the model gives a point for a cut; navigating works as usual. */
  setTraceMode(on) { this.traceMode = !!on; this.canvas.style.cursor = on ? 'crosshair' : (this.tool === 'orbit' ? '' : 'crosshair'); if (!on) this.setTrace([]); }
  /** The outline being clicked along a wall top: red dots and a line through them (closed once there are 3 or more). */
  setTrace(pts, closed = true) {
    for (const o of [...this.traceG.children]) { this.traceG.remove(o); o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); }
    if (pts?.length) {
      const flat = pts.flatMap(p => [p[0], p[1], p[2] + 0.03]), mk = (o) => { o.renderOrder = 999; o.raycast = () => {}; this.traceG.add(o); return o; };
      if (pts.length > 1) { const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(flat, 3)), mat = new THREE.LineBasicMaterial({ color: 0xe5173f, depthTest: false }); mk(closed && pts.length > 2 ? new THREE.LineLoop(g, mat) : new THREE.Line(g, mat)); }
      // every picked point is a small dot (a third of the size of the numbered discs of 0.9.26 and before; the count is in the status line), the last one rimmed in yellow
      pts.forEach((p, k) => {
        const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d');
        x.beginPath(); x.arc(16, 16, 12, 0, Math.PI * 2); x.fillStyle = '#e5173f'; x.fill(); x.lineWidth = 5; x.strokeStyle = k === pts.length - 1 ? '#ffd400' : '#ffffff'; x.stroke();
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), sizeAttenuation: false, depthTest: false, transparent: true }));
        sp.scale.set(0.015, 0.015, 1); sp.position.set(p[0], p[1], p[2] + 0.03); mk(sp);
      });
    }
    this.draw();
  }
  /** The surface of the End of Season model near a line of points: the centres of its triangles within `margin` (plan
   *  distance) of the line, as [x, y, z]. At most `max` are returned (every k-th beyond that). For measuring a wall's thickness. */
  pointsAlong(line, margin = 1.5, max = 150000) {
    const out = [], xs = line.map(p => p[0]), ys = line.map(p => p[1]), x0 = Math.min(...xs) - margin, x1 = Math.max(...xs) + margin, y0 = Math.min(...ys) - margin, y1 = Math.max(...ys) + margin;
    const dseg = (px, py, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2)); return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy); };
    for (const s of this.seg.values()) {
      s.mesh.updateWorldMatrix(true, false); const m = s.mesh.matrixWorld.elements, cen = this.centres(s);
      for (let t = 0; t < s.n; t++) {
        const x = cen[3 * t], y = cen[3 * t + 1], z = cen[3 * t + 2];
        const X = m[0] * x + m[4] * y + m[8] * z + m[12], Y = m[1] * x + m[5] * y + m[9] * z + m[13];
        if (X < x0 || X > x1 || Y < y0 || Y > y1) continue;
        let ok = false; for (let i = 0; i + 1 < line.length && !ok; i++) ok = dseg(X, Y, line[i], line[i + 1]) <= margin;
        if (ok) out.push([X, Y, m[2] * x + m[6] * y + m[10] * z + m[14]]);
      }
    }
    if (out.length <= max) return out;
    const k = Math.ceil(out.length / max); return out.filter((_, i) => i % k === 0);
  }
  /** Low ground beside a plan outline: the 3rd-percentile height of the EoS model within `margin` of it (null if nothing there). */
  groundNear(poly, margin = 0.3) {
    const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), x0 = Math.min(...xs) - margin, x1 = Math.max(...xs) + margin, y0 = Math.min(...ys) - margin, y1 = Math.max(...ys) + margin, zs = [];
    const dseg = (px, py, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2)); return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy); };
    for (const s of this.seg.values()) {
      s.mesh.updateWorldMatrix(true, false); const m = s.mesh.matrixWorld.elements, cen = this.centres(s);
      for (let t = 0; t < s.n; t++) {
        const x = cen[3 * t], y = cen[3 * t + 1], z = cen[3 * t + 2];
        const X = m[0] * x + m[4] * y + m[8] * z + m[12], Y = m[1] * x + m[5] * y + m[9] * z + m[13];
        if (X < x0 || X > x1 || Y < y0 || Y > y1) continue;
        let ok = inside(poly, X, Y); if (!ok) for (let i = 0; i < poly.length && !ok; i++) ok = dseg(X, Y, poly[i], poly[(i + 1) % poly.length]) <= margin;
        if (ok) zs.push(m[2] * x + m[6] * y + m[10] * z + m[14]);
      }
    }
    if (!zs.length) return null; zs.sort((a, b) => a - b); return zs[Math.floor(zs.length * 0.03)];
  }
  setPlaceMode(on) { this.placeMode = !!on; this.depthSnap = null; this.canvas.style.cursor = on ? 'crosshair' : (this.tool === 'orbit' ? '' : 'crosshair'); }
  setSliceMode(on) { this.sliceMode = !!on; this.canvas.style.cursor = on ? 'crosshair' : (this.tool === 'orbit' ? '' : 'crosshair'); }
  /** Write the codes back into the regions as run-length ranges. */
  persist() {
    // Only the parts on show are rewritten, and only where the saved paint was applied:
    //  - a segment painted across two End of Season models keeps its paint on the one that is not on show now;
    //  - paint made for another version of a model (different triangle count, so it was NOT applied and shows as "the model changed") is kept as it is:
    //    it is replaced only if that segment is painted again on that part. Before 0.9.24 any save erased it.
    this.regions.forEach((r, i) => { r.faces ||= {}; r.tri ||= {}; for (const k of Object.keys(r.faces)) { const s = this.seg.get(k); if (!s) continue; if (r.tri[k] !== s.n && !s.code.includes(i)) continue; delete r.faces[k]; delete r.tri[k]; } });
    for (const [key, s] of this.seg) {
      const open = new Map();
      for (let t = 0; t <= s.n; t++) {
        const c = t < s.n ? s.code[t] : -1;
        for (const [rc, st] of [...open]) if (rc !== c) { const r = this.regions[rc]; if (r) { ((r.faces[key] ||= []).push(st, t - st)); r.tri[key] = s.n; } open.delete(rc); }
        if (c >= 0 && !open.has(c)) open.set(c, t);
      }
    }
    this.D.changed();
  }

  // ---- depth buffer and tools ---------------------------------------------
  snapshot() {
    if (this.depthSnap) return this.depthSnap;
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    if (!this.rt || this.rt.width !== W || this.rt.height !== H) { this.rt?.dispose(); this.rt = new THREE.WebGLRenderTarget(W, H); }
    this.camera.updateMatrixWorld();
    const hide = [this.reconG, this.segG, this.polyG, this.cutG, this.traceG, this.handleG, ...(this.placeMode ? [] : [this.buildG])].filter(Boolean), was = hide.map(g => g.visible);
    hide.forEach(g => { g.visible = false; });
    const eosWas = this.eosG.visible; this.eosG.visible = true;
    const swapped = [];
    this.eosG.traverse(o => { if (o.isMesh) { swapped.push([o, o.material]); o.material = depthMat; } });
    const bg = this.scene.background; this.scene.background = null;
    this.renderer.setRenderTarget(this.rt); this.renderer.setClearColor(0x000000, 0); this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    const px = new Uint8Array(W * H * 4); this.renderer.readRenderTargetPixels(this.rt, 0, 0, W, H, px);
    this.renderer.setRenderTarget(null);
    for (const [o, m] of swapped) o.material = m;
    hide.forEach((g, i) => { g.visible = was[i]; }); this.eosG.visible = eosWas; this.scene.background = bg;
    const k = 255 / 256 / 255;
    const depth = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) { const a = px[4 * i + 3]; depth[i] = a === 0 && px[4 * i] === 0 && px[4 * i + 1] === 0 && px[4 * i + 2] === 0 ? 1
      : px[4 * i] * k + px[4 * i + 1] * k / 256 + px[4 * i + 2] * k / 65536 + a / 255 / 16777216; }
    this.depthSnap = { W, H, depth };
    this.draw();
    return this.depthSnap;
  }
  linear(d) { const n = this.camera.near, f = this.camera.far; return 2 * n * f / (f + n - (2 * d - 1) * (f - n)); }
  centres(s) {
    if (s.cen) return s.cen;
    const pos = s.mesh.geometry.attributes.position, idx = s.mesh.geometry.index, c = new Float32Array(s.n * 3);
    for (let t = 0; t < s.n; t++) {
      let x = 0, y = 0, z = 0;
      for (let j = 0; j < 3; j++) { const v = idx ? idx.getX(3 * t + j) : 3 * t + j; x += pos.getX(v); y += pos.getY(v); z += pos.getZ(v); }
      c[3 * t] = x / 3; c[3 * t + 1] = y / 3; c[3 * t + 2] = z / 3;
    }
    return (s.cen = c);
  }
  /** Triangles of every EoS part whose centre is inside the loop (CSS px) and visible. */
  lassoTriangles(poly) {
    const sn = this.snapshot(), out = [];
    const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const W = sn.W, H = sn.H, m = new THREE.Matrix4();
    for (const [key, s] of this.seg) {
      s.mesh.updateWorldMatrix(true, false);
      m.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).multiply(s.mesh.matrixWorld);
      const e = m.elements, cen = this.centres(s), hit = [];
      for (let t = 0; t < s.n; t++) {
        const x = cen[3 * t], y = cen[3 * t + 1], z = cen[3 * t + 2];
        const w = e[3] * x + e[7] * y + e[11] * z + e[15]; if (w <= 0) continue;
        const nx = (e[0] * x + e[4] * y + e[8] * z + e[12]) / w, ny = (e[1] * x + e[5] * y + e[9] * z + e[13]) / w, nz = (e[2] * x + e[6] * y + e[10] * z + e[14]) / w;
        const sx = (nx * 0.5 + 0.5) * W, sy = (1 - (ny * 0.5 + 0.5)) * H;
        if (sx < x0 || sx > x1 || sy < y0 || sy > y1 || !inside(poly, sx, sy)) continue;
        const col = Math.min(W - 1, Math.max(0, Math.floor(sx))), row = Math.min(H - 1, Math.max(0, Math.floor(H - sy)));
        const dsn = sn.depth[row * W + col]; if (dsn >= 1) continue;
        const lz = this.linear(nz * 0.5 + 0.5), lf = this.linear(dsn);
        if (Math.abs(lz - lf) <= 0.006 * lf + 0.01) hit.push(t);
      }
      if (hit.length) out.push([key, hit]);
    }
    return out;
  }
  /** The scene point under a CSS-pixel position, from the depth buffer. */
  pointAt(cx, cy) {
    const sn = this.snapshot();
    const col = Math.floor(cx), row = Math.floor(sn.H - cy);
    if (col < 0 || row < 0 || col >= sn.W || row >= sn.H) return null;
    const d = sn.depth[row * sn.W + col]; if (d >= 1) return null;
    return new THREE.Vector3((col + 0.5) / sn.W * 2 - 1, (row + 0.5) / sn.H * 2 - 1, d * 2 - 1).unproject(this.camera);
  }
  brushTriangles(pt) {
    const out = [], r2 = this.size * this.size, view = this.camera.position; let best = null;
    for (const [key, s] of this.seg) {
      const cen = this.centres(s);
      if (!s.grid) {                                   // uniform grid over the centres (cell = 10 cm)
        const cell = 0.1, g = new Map(), mw = s.mesh.matrixWorld.elements;
        s.gridCell = cell; s.gridWorld = new Float32Array(s.n * 3);
        for (let t = 0; t < s.n; t++) {
          const x = cen[3 * t], y = cen[3 * t + 1], z = cen[3 * t + 2];
          const X = mw[0] * x + mw[4] * y + mw[8] * z + mw[12], Y = mw[1] * x + mw[5] * y + mw[9] * z + mw[13], Z = mw[2] * x + mw[6] * y + mw[10] * z + mw[14];
          s.gridWorld[3 * t] = X; s.gridWorld[3 * t + 1] = Y; s.gridWorld[3 * t + 2] = Z;
          const k = `${Math.floor(X / cell)},${Math.floor(Y / cell)},${Math.floor(Z / cell)}`;
          let a = g.get(k); if (!a) g.set(k, a = []); a.push(t);
        }
        s.grid = g;
      }
      const c = s.gridCell, R = Math.ceil(this.size / c), bx = Math.floor(pt.x / c), by = Math.floor(pt.y / c), bz = Math.floor(pt.z / c), hit = [];
      for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) for (let k = -R; k <= R; k++) {
        const a = s.grid.get(`${bx + i},${by + j},${bz + k}`); if (!a) continue;
        for (const t of a) {
          const dx = s.gridWorld[3 * t] - pt.x, dy = s.gridWorld[3 * t + 1] - pt.y, dz = s.gridWorld[3 * t + 2] - pt.z;
          const d2 = dx * dx + dy * dy + dz * dz; if (d2 <= r2) { hit.push(t); if (!best || d2 < best.d) best = { key, t, d: d2 }; }
        }
      }
      void view;
      if (hit.length) out.push([key, hit]);
    }
    out.seed = best;
    return out;
  }
  /** Keep only triangles that are joined to each other (they share a corner). A loop or a brush dab reaches surfaces that are
   *  only behind the one you see (the far side of a wall, loose bits of the model): those are not painted.
   *  seed = { key, t }: keep the piece that holds that triangle (the brush). With no seed (the lasso) keep the big pieces and drop small loose bits. */
  connectedOnly(sel) {
    if (this.erase) return sel;                              // erasing takes whatever is under the tool
    const seed = sel.seed || null, comps = [];
    for (const [key, tris] of sel) {
      const s = this.seg.get(key), pos = s.mesh.geometry.attributes.position, idx = s.mesh.geometry.index;
      const par = new Map(), find = (a) => { while (par.get(a) !== a) { par.set(a, par.get(par.get(a))); a = par.get(a); } return a; };
      const first = new Map(), keysOf = new Map();
      for (const t of tris) {
        par.set(t, t); const ks = [];
        for (let j = 0; j < 3; j++) { const v = idx ? idx.getX(3 * t + j) : 3 * t + j; ks.push(`${Math.round(pos.getX(v) * 1e4)},${Math.round(pos.getY(v) * 1e4)},${Math.round(pos.getZ(v) * 1e4)}`); }
        keysOf.set(t, ks);
        for (const k of ks) { const o = first.get(k); if (o === undefined) first.set(k, t); else { const a = find(o), b = find(t); if (a !== b) par.set(a, b); } }
      }
      const groups = new Map();
      for (const t of tris) { const r = find(t); let g = groups.get(r); if (!g) groups.set(r, g = []); g.push(t); }
      for (const g of groups.values()) comps.push({ key, tris: g, seed: !!seed && seed.key === key && g.includes(seed.t) });
    }
    if (!comps.length) return sel;
    let keep;
    if (seed && comps.some(c => c.seed)) keep = comps.filter(c => c.seed);
    else { const big = Math.max(...comps.map(c => c.tris.length)); keep = comps.filter(c => c.tris.length >= Math.max(10, 0.15 * big)); }
    const out = new Map(); for (const c of keep) out.set(c.key, (out.get(c.key) || []).concat(c.tris));
    return [...out];
  }
  /** Give triangles to the active segment (or take them away when erasing). Triangles already in a segment are left alone: erase first to repaint. */
  apply(sel) {
    if (!sel.length) return;
    const to = this.erase ? -1 : this.active;
    if (!this.erase && !(this.active >= 0)) { this.onNoActive?.(); return; }
    for (const [key, tris] of sel) {
      const s = this.seg.get(key), idx = [], prev = [];
      for (const t of tris) {
        const c = s.code[t];
        if (c === to) continue;
        if (!this.erase && c >= 0) continue;                                       // never paint over what is already phased
        if (this.erase && this.active >= 0 && c !== this.active) continue;     // erasing takes only the active segment's triangles
        idx.push(t); prev.push(c); s.code[t] = to;
      }
      if (idx.length) { this.undo.push({ key, idx, prev }); (this.redo ||= []).length = 0; }
    }
    if (this.undo.length > 60) this.undo.shift();
  }
  undoLast() {
    const u = this.undo.pop(); if (!u) return false;
    const s = this.seg.get(u.key); if (!s) return false;
    u.next = u.idx.map(t => s.code[t]); this.redo.push(u);                    // what the triangles hold now, so Redo can put it back
    u.idx.forEach((t, i) => { s.code[t] = u.prev[i]; });
    this.rebuildOverlay(); this.persist(); return true;
  }
  redoLast() {
    const u = this.redo.pop(); if (!u) return false;
    const s = this.seg.get(u.key); if (!s) return false;
    u.idx.forEach((t, i) => { s.code[t] = u.next[i]; }); this.undo.push(u);
    this.rebuildOverlay(); this.persist(); return true;
  }
  /** Share out the triangles of segment i between shapes: a triangle goes to the first shape whose outline holds its centre (in plan).
   *  shapes: [{ rings: [[ [x, y], ... ], ...], code }] in absolute coordinates; off = the shift from the model's local coordinates to absolute (abs = local + off).
   *  Returns the number of triangles given to each shape. One undo step. */
  splitRegion(i, shapes, off) {
    const counts = shapes.map(() => 0), v = new THREE.Vector3();
    const inside = (rings, x, y) => { let c = false; for (const r of rings) for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
      const [xi, yi] = r[a], [xj, yj] = r[b]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
    for (const [key, s] of this.seg) {
      const m = new THREE.Matrix4().copy(s.mesh.parent.matrix).multiply(s.mesh.matrix), cen = this.centres(s), idx = [], prev = [];
      for (let t = 0; t < s.n; t++) {
        if (s.code[t] !== i) continue;
        v.set(cen[3 * t], cen[3 * t + 1], cen[3 * t + 2]).applyMatrix4(m);
        const x = v.x + off[0], y = v.y + off[1];
        const k = shapes.findIndex(sh => inside(sh.rings, x, y));
        if (k < 0) continue;
        idx.push(t); prev.push(i); s.code[t] = shapes[k].code; counts[k]++;
      }
      if (idx.length) { this.undo.push({ key, idx, prev }); (this.redo ||= []).length = 0; }
    }
    if (this.undo.length > 60) this.undo.shift();
    this.rebuildOverlay(); this.persist();
    return counts;
  }
  /** Take every triangle of one segment away (before deleting it). */
  dropRegion(i) { for (const s of this.seg.values()) for (let t = 0; t < s.n; t++) if (s.code[t] === i) s.code[t] = -1; }
  /** After a segment was deleted from the list: codes above it move down by one. */
  shiftCodes(i) { for (const s of this.seg.values()) for (let t = 0; t < s.n; t++) if (s.code[t] > i) s.code[t]--; }

  // ---- pointer handling (lasso / brush) -------------------------------------
  _bind() {
    // Painting happens on the GL canvas itself (the overlay canvas only shows the loop / brush ring and takes no events), so
    // the mouse does the rest as usual: with a paint tool on, left-drag paints, right-drag rotates, middle-drag pans, the wheel zooms.
    const L = this.lasso, ctx = L.getContext('2d'), host = this.host;
    let path = null, brushing = false;
    const rel = (e) => { const b = L.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    const clear = () => ctx.clearRect(0, 0, L.width, L.height);
    const ring = (x, y) => { clear(); ctx.strokeStyle = '#d9381e'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, this._pxRadius(x, y), 0, 7); ctx.stroke(); };
    host.addEventListener('pointerdown', (e) => {
      if (this.tool === 'orbit' || e.button !== 0 || e.target !== this.canvas || this._hitHandle(e)) return;
      e.stopPropagation(); e.preventDefault(); this.canvas.setPointerCapture(e.pointerId);
      if (this.tool === 'lasso') path = [rel(e)];
      if (this.tool === 'brush') { brushing = true; this.snapshot(); const p = this.pointAt(...rel(e)); if (p) this.apply(this.connectedOnly(this.brushTriangles(p))); this.rebuildOverlay(); }
    }, true);
    host.addEventListener('pointermove', (e) => {
      if (this.tool === 'orbit' || e.target !== this.canvas) return;
      const [x, y] = rel(e);
      if (path) { e.stopPropagation(); path.push([x, y]); clear(); ctx.strokeStyle = '#d9381e'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.beginPath(); path.forEach(([a, b], i) => ctx[i ? 'lineTo' : 'moveTo'](a, b)); ctx.stroke(); ctx.setLineDash([]); }
      else if (this.tool === 'brush' && !(e.buttons & 2)) { ring(x, y); if (brushing) { e.stopPropagation(); const p = this.pointAt(x, y); if (p) { this.apply(this.connectedOnly(this.brushTriangles(p))); this.rebuildOverlayLater(); } } }
    }, true);
    const end = (e) => {
      if (!path && !brushing) return;
      if (e.type === 'pointerup' && e.button !== 0) return;
      e.stopPropagation();
      // whatever happens while painting, the stroke is closed, the lasso is wiped and the toolbar is drawn again
      try {
        if (path && path.length > 3) { this.apply(this.connectedOnly(this.lassoTriangles(path))); this.rebuildOverlay(); this.persist(); }
        if (brushing) { this.rebuildOverlay(); this.persist(); }
      } catch (err) { console.error('segment paint failed', err); this.onPaintError?.(err); }
      finally { path = null; brushing = false; if (this.tool !== 'brush') clear(); this.onStrokeEnd?.(); }
    };
    host.addEventListener('pointerup', end, true); host.addEventListener('pointercancel', end, true);
    host.addEventListener('pointerleave', () => { if (this.tool === 'brush' && !brushing) clear(); });
    let rdown = null;
    host.addEventListener('pointerdown', (e) => { if (e.button === 2) rdown = { x: e.clientX, y: e.clientY }; }, true);
    host.addEventListener('contextmenu', (e) => {
      if (e.target !== this.canvas) return;
      // a right-click that did not drag: a menu for the reconstruction element under the cursor
      const still = rdown && Math.hypot(e.clientX - rdown.x, e.clientY - rdown.y) <= 4; rdown = null;
      if (still && !this.renderLook && this.onContextBuild && this.buildG.children.length) {
        const b = this.canvas.getBoundingClientRect(), rc = new THREE.Raycaster();
        rc.setFromCamera(new THREE.Vector2((e.clientX - b.left) / b.width * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1), this.camera);
        this.buildG.updateMatrixWorld(true);
        const hit = rc.intersectObjects(this.buildG.children, true).find(h => h.object.userData.elementId);
        if (hit) { e.preventDefault(); this.onContextBuild(hit.object.userData.elementId, e.clientX, e.clientY, hit.point); return; }
      }
      if (this.tool !== 'orbit') e.preventDefault();
    });
  }
  rebuildOverlayLater() { if (this._rb) return; this._rb = setTimeout(() => { this._rb = null; this.rebuildOverlay(); }, 120); }
  _pxRadius(x, y) {
    const p = this.pointAt(x, y); if (!p) return 10;
    const v = p.clone().project(this.camera), q = p.clone().add(new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).multiplyScalar(this.size)).project(this.camera);
    return Math.max(4, Math.abs(q.x - v.x) * 0.5 * this.canvas.clientWidth);
  }
  setTool(tool) {
    this.tool = tool;
    this.lasso.style.pointerEvents = 'none';
    this.canvas.style.cursor = tool === 'orbit' ? '' : 'crosshair';
    const M = THREE_MOUSE;   // paint tools: left paints, right rotates, middle pans; Navigate: left rotates, right pans
    this.controls.mouseButtons = tool === 'orbit' ? { LEFT: M.ROTATE, MIDDLE: M.DOLLY, RIGHT: M.PAN } : { LEFT: -1, MIDDLE: M.PAN, RIGHT: M.ROTATE };
    this.lasso.getContext('2d').clearRect(0, 0, this.lasso.width, this.lasso.height);
  }

  /** A JPG of the view. */
  toJPG(caption) {
    this.renderer.render(this.scene, this.camera);
    const W = this.canvas.width, H = this.canvas.height, k = W / this.canvas.clientWidth;
    const out = document.createElement('canvas'); out.width = W; out.height = H;
    const c = out.getContext('2d'); c.drawImage(this.canvas, 0, 0);
    const lines = caption.filter(Boolean);
    c.font = `${Math.round(12 * k)}px system-ui, sans-serif`; c.textBaseline = 'top';
    const lh = 16 * k, wmax = Math.max(...lines.map(t => c.measureText(t).width), 10);
    c.fillStyle = 'rgba(255,255,255,0.88)'; c.fillRect(8 * k, H - 12 * k - lh * lines.length, wmax + 14 * k, lh * lines.length + 8 * k);
    c.fillStyle = '#222'; lines.forEach((t, i) => c.fillText(t, 14 * k, H - 8 * k - lh * (lines.length - i)));
    return new Promise(res => out.toBlob(res, 'image/jpeg', 0.92));
  }
  dispose() { this.renderer.dispose(); }
}

function inside(poly, x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
