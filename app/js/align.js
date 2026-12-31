// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Align by point picking (Edit → Align), as "Align (point pairs picking)" in CloudCompare.
//
// How it works
//  * Split screen. LEFT: the reference model, already in the right place (usually an
//    end-of-season model: the empty trench, georeferenced). RIGHT: the model to align.
//    Each side has its own camera, so both can be turned to show the same features.
//  * Click a point on the left, then the same feature on the right (a stone corner, a
//    nail, a GCP). Pairs are numbered 1, 2, 3… on both sides. At least 3 pairs, spread
//    out (not in a line), are needed; 5–8 well spread pairs give a reliable result.
//  * The transformation that moves the right-hand points onto the left-hand ones with the
//    smallest squared error is computed from all pairs (Horn 1987, closed-form absolute
//    orientation with unit quaternions). Default: rigid (rotation + translation, the
//    model keeps its size, as photogrammetry models made with a scale bar should).
//    Options: also adjust scale (one uniform factor, e.g. a model built without scale),
//    or rotate about the vertical axis only (the model is already level: safer with few
//    or poorly spread points, because tilt cannot go wrong).
//  * Each pair's residual (distance left after alignment) is listed in mm, with the RMS.
//    A pair with a much larger residual than the others is usually a mis-click: delete it.
//  * NON-DESTRUCTIVE: the OBJ file is not changed. The transformation is stored in the
//    project (project.transforms[modelPath], a 4x4 matrix in ABSOLUTE coordinates) and
//    applied every time the model loads, like crops. "Export OBJ" (Crop/Divide) writes
//    the aligned model in absolute coordinates when a permanent copy is wanted.
//  * All maths in float64 with coordinates centred on the pairs' centroids, so UTM
//    coordinates (millions of metres) lose no precision.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';

// ---------------------------------------------------------------------------
// Maths
// ---------------------------------------------------------------------------

/** Eigen-decomposition of a symmetric 4x4 matrix (cyclic Jacobi). Returns the
 *  eigenvector of the largest eigenvalue. */
function maxEigenvector4(N) {
  const a = N.map(r => r.slice());
  const v = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += a[p][q] * a[p][q];
    if (off < 1e-22) break;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 4; k++) {               // rotate columns p, q
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 4; k++) {               // rotate rows p, q
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 4; k++) {
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq;
      }
    }
  }
  let best = 0;
  for (let i = 1; i < 4; i++) if (a[i][i] > a[best][best]) best = i;
  return [v[0][best], v[1][best], v[2][best], v[3][best]];
}

/** Rotation matrix (row-major 3x3) of a unit quaternion [w, x, y, z]. */
function quatToR([w, x, y, z]) {
  const n = Math.hypot(w, x, y, z); w /= n; x /= n; y /= n; z /= n;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
}

const mul3 = (R, p) => [R[0][0] * p[0] + R[0][1] * p[1] + R[0][2] * p[2],
                        R[1][0] * p[0] + R[1][1] * p[1] + R[1][2] * p[2],
                        R[2][0] * p[0] + R[2][1] * p[1] + R[2][2] * p[2]];

/**
 * Best-fit transformation moving `from` points onto `to` points (arrays of [E, N, Z]).
 * opts.scale: also fit one uniform scale factor. opts.vertical: rotate about Z only.
 * Returns { m (THREE.Matrix4, absolute -> absolute), scale, residuals [m], rms [m],
 *           angle (deg, about Z), shift [dE, dN, dZ] of the centroid, warning }.
 */
export function solveAlignment(from, to, opts = {}) {
  const n = Math.min(from.length, to.length);
  if (n < (opts.vertical ? 2 : 3)) return null;
  const cf = [0, 0, 0], ct = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { cf[k] += from[i][k] / n; ct[k] += to[i][k] / n; }
  const A = [], B = [];
  for (let i = 0; i < n; i++) {
    A.push([from[i][0] - cf[0], from[i][1] - cf[1], from[i][2] - cf[2]]);
    B.push([to[i][0] - ct[0], to[i][1] - ct[1], to[i][2] - ct[2]]);
  }
  let R;
  if (opts.vertical) {
    // 2D Procrustes in plan: the angle that best turns A onto B about the Z axis
    let sc = 0, ss = 0;
    for (let i = 0; i < n; i++) { sc += A[i][0] * B[i][0] + A[i][1] * B[i][1]; ss += A[i][0] * B[i][1] - A[i][1] * B[i][0]; }
    const th = Math.atan2(ss, sc), c = Math.cos(th), s = Math.sin(th);
    R = [[c, -s, 0], [s, c, 0], [0, 0, 1]];
  } else {
    // Horn: the quaternion is the top eigenvector of N, built from the cross-covariance S
    const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < n; i++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += A[i][r] * B[i][c];
    const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
    const N = [
      [xx + yy + zz, yz - zy, zx - xz, xy - yx],
      [yz - zy, xx - yy - zz, xy + yx, zx + xz],
      [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
      [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
    ];
    R = quatToR(maxEigenvector4(N));
  }
  // least-squares scale (1 when not fitted)
  let scale = 1;
  if (opts.scale) {
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) {
      const ra = mul3(R, A[i]);
      num += ra[0] * B[i][0] + ra[1] * B[i][1] + ra[2] * B[i][2];
      den += A[i][0] * A[i][0] + A[i][1] * A[i][1] + A[i][2] * A[i][2];
    }
    if (den > 0 && num > 0) scale = num / den;
  }
  const rcf = mul3(R, cf);
  const t = [ct[0] - scale * rcf[0], ct[1] - scale * rcf[1], ct[2] - scale * rcf[2]];
  const residuals = [];
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const ra = mul3(R, A[i]);
    const d = Math.hypot(scale * ra[0] - B[i][0], scale * ra[1] - B[i][1], scale * ra[2] - B[i][2]);
    residuals.push(d); ss += d * d;
  }
  const m = new THREE.Matrix4().set(
    scale * R[0][0], scale * R[0][1], scale * R[0][2], t[0],
    scale * R[1][0], scale * R[1][1], scale * R[1][2], t[1],
    scale * R[2][0], scale * R[2][1], scale * R[2][2], t[2],
    0, 0, 0, 1);
  // geometry check: points nearly in a line leave the rotation about that line undefined
  let warning = '';
  if (!opts.vertical) {
    const len = A.map(a => Math.hypot(...a));
    const far = A[len.indexOf(Math.max(...len))];
    let area = 0;
    for (const a of A) {
      const cx = far[1] * a[2] - far[2] * a[1], cy = far[2] * a[0] - far[0] * a[2], cz = far[0] * a[1] - far[1] * a[0];
      area = Math.max(area, Math.hypot(cx, cy, cz));
    }
    const spread = Math.max(...len);
    if (spread > 0 && area / (spread * spread) < 0.05) warning = 'The points are almost in a straight line: the model can still turn about that line. Add a point off the line.';
  }
  const angle = Math.atan2(R[1][0], R[0][0]) * 180 / Math.PI;
  return { m, scale, residuals, rms: Math.sqrt(ss / n), angle,
           shift: [ct[0] - cf[0], ct[1] - cf[1], ct[2] - cf[2]], warning };
}

/** The matrix moving a model in the viewer's LOCAL frame, from an absolute -> absolute one:
 *  local' = T(-origin) · M · T(origin) · local. */
export function localMatrix(mAbs, origin) {
  return new THREE.Matrix4().makeTranslation(-origin[0], -origin[1], -origin[2])
    .multiply(mAbs).multiply(new THREE.Matrix4().makeTranslation(origin[0], origin[1], origin[2]));
}

// ---------------------------------------------------------------------------
// Split view
// ---------------------------------------------------------------------------
const MARK_COLORS = { left: '#1d4ed8', right: '#d85a30' };
// Loupe: a magnified view of what is under the pointer, top right of each side, so a point
// can be placed on the exact pebble corner. It is the same camera with a narrower window
// (setViewOffset), so it shows exactly the pixels around the cursor, enlarged; the
// numbered markers are left out of it so they don't hide the spot. Size in CSS pixels.
const LOUPE = { size: 170, zoom: 5, margin: 8 };
const markTex = new Map();
function marker(text, side, active) {
  const key = `${side}|${text}|${active ? 1 : 0}`;
  if (!markTex.has(key)) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d');
    x.fillStyle = active ? '#f5d33b' : MARK_COLORS[side]; x.strokeStyle = '#ffffff'; x.lineWidth = 5;
    x.beginPath(); x.arc(32, 32, 26, 0, Math.PI * 2); x.fill(); x.stroke();
    x.fillStyle = active ? '#111' : '#fff'; x.font = `bold ${text.length > 2 ? 18 : 28}px system-ui, sans-serif`;
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 32, 34);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    markTex.set(key, t);
  }
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: markTex.get(key), depthTest: false, sizeAttenuation: false }));
  sp.scale.set(0.03, 0.03, 1);
  sp.renderOrder = 1000;
  return sp;
}

function makeSide(host, side, label) {
  const div = document.createElement('div');
  div.className = `align-half ${side}`;
  div.innerHTML = `<div class="align-cap">${label}</div>
    <div class="align-loupe" hidden><span class="lp-x"></span><span class="lp-y"></span><span class="lp-z">×${LOUPE.zoom}</span></div>`;
  host.appendChild(div);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8170, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(-0.5, -0.8, 1.2); scene.add(sun);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 50000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, div);
  controls.zoomToCursor = true; controls.screenSpacePanning = true;
  const marks = new THREE.Group(); scene.add(marks);
  return { side, div, scene, camera, controls, marks, model: null, preview: null };
}

/** The two-panel picking view, drawn by the main renderer into two halves of its canvas. */
export class AlignView {
  constructor(renderer, canvas, host, { onChange, onPick }) {
    this.renderer = renderer; this.canvas = canvas; this.host = host;
    this.onChange = onChange; this.onPick = onPick;
    this.root = null; this.L = null; this.R = null;
  }
  get active() { return !!this.root; }

  open(refObj, srcObj, labels) {
    this.close();
    this.root = document.createElement('div');
    this.single = !refObj;                    // known points: no reference model, one big view
    this.root.className = `align-view${this.single ? ' single' : ''}`;
    this.host.appendChild(this.root);
    this.L = makeSide(this.root, 'left', labels[0]);
    this.R = makeSide(this.root, 'right', labels[1]);
    for (const s of [this.L, this.R]) s.scene.background = this.background || null;
    if (refObj) this.setModel(this.L, refObj);
    this.setModel(this.R, srcObj);
    for (const s of [this.L, this.R]) {
      s.controls.addEventListener('change', this.onChange);
      let down = null;
      s.div.addEventListener('pointermove', (e) => {
        const r = s.div.getBoundingClientRect();
        s.mouse = { x: e.clientX - r.left, y: e.clientY - r.top };
        s.div.querySelector('.align-loupe').hidden = false;
        this.onChange();
      });
      s.div.addEventListener('pointerleave', () => {
        s.mouse = null; s.div.querySelector('.align-loupe').hidden = true; this.onChange();
      });
      s.div.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
      s.div.addEventListener('pointerup', (e) => {
        if (!down || e.button !== 0 || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
        const p = this.pick(s, e.clientX, e.clientY);
        if (p) this.onPick(s.side, p);
      });
    }
    if (refObj) this.frame(this.L);
    this.frame(this.R);
    this.onChange();
  }

  /** A copy of a model in this view: same geometry and materials (no extra GPU memory),
   *  placed where the model currently is (its world matrix). */
  setModel(s, obj) {
    if (s.model) s.scene.remove(s.model);
    obj.updateMatrixWorld(true);
    const c = obj.clone(true);
    // a model that finished loading while switched off (or was hidden since) has visible = false,
    // and the clone inherits it: that side of the split view would stay blank
    c.traverse(o => { o.visible = true; });
    c.matrixAutoUpdate = false; c.matrix.copy(obj.matrixWorld); c.matrixWorldNeedsUpdate = true;
    s.scene.add(c); s.model = c;
  }

  /** Change the ghost's transparency without rebuilding it. */
  setGhostOpacity(v) {
    this.ghostOpacity = v;
    this.L?.preview?.traverse(o => { if (o.isMesh) o.material.opacity = v; });
    this.onChange();
  }

  /** The aligned model drawn semi-transparent over the reference (left), to check the fit. */
  setPreview(srcObj, matLocal) {
    const s = this.L;
    if (!s || this.single) return;
    if (s.preview) { s.scene.remove(s.preview); s.preview.traverse(o => { if (o.isMesh) o.material.dispose(); }); s.preview = null; }
    if (srcObj && matLocal) {
      srcObj.updateMatrixWorld(true);
      const c = srcObj.clone(true);
      c.traverse(o => { o.visible = true; if (o.isMesh) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = this.ghostOpacity ?? 0.55; o.material.depthWrite = false; } });
      c.matrixAutoUpdate = false; c.matrix.copy(matLocal).multiply(srcObj.matrixWorld); c.matrixWorldNeedsUpdate = true;
      s.scene.add(c); s.preview = c;
    }
    this.onChange();
  }

  frame(s) {
    const box = new THREE.Box3().setFromObject(s.model);
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3()), r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.5);
    s.controls.target.copy(c);
    s.camera.position.copy(c).add(new THREE.Vector3(0.6, -1, 0.9).normalize().multiplyScalar(r * 2.2));
    s.camera.near = r / 500; s.camera.far = r * 100; s.camera.updateProjectionMatrix();
    s.controls.update();
  }

  /** Copy the view direction and distance of one side to the other (same features face you). */
  matchView(fromSide) {
    const a = fromSide === 'left' ? this.L : this.R, b = fromSide === 'left' ? this.R : this.L;
    const off = a.camera.position.clone().sub(a.controls.target);
    const box = new THREE.Box3().setFromObject(b.model);
    if (!box.isEmpty()) b.controls.target.copy(box.getCenter(new THREE.Vector3()));
    b.camera.position.copy(b.controls.target).add(off);
    b.controls.update(); this.onChange();
  }

  pick(s, x, y) {
    const r = s.div.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, 1 - (y - r.top) / r.height * 2), s.camera);
    const h = ray.intersectObject(s.model, true)[0];
    return h ? h.point.clone() : null;
  }

  /** Numbered markers; `local` = { left: [Vector3], right: [Vector3] }; `labels` (optional) =
   *  { right: ['T1', ...] } to show names instead of numbers (known points). */
  setMarks(local, waiting, labels = {}) {
    for (const s of [this.L, this.R]) {
      if (!s) continue;
      for (const o of [...s.marks.children]) { s.marks.remove(o); o.material.dispose(); }
      (local[s.side] || []).forEach((p, i) => {
        if (!p) return;
        const text = labels[s.side]?.[i] != null ? String(labels[s.side][i]).slice(0, 4) : String(i + 1);
        const m = marker(text, s.side, waiting === s.side && i === local[s.side].length - 1);
        m.position.copy(p); s.marks.add(m);
      });
    }
    this.onChange();
  }

  render() {
    const R = this.renderer, size = R.getSize(new THREE.Vector2());
    const w = Math.floor(size.x / 2), h = size.y;
    const clip = R.clippingPlanes;
    R.clippingPlanes = [];
    R.setScissorTest(true);
    const parts = this.single ? [[this.R, 0, size.x]] : [[this.L, 0, w], [this.R, w, size.x - w]];
    for (const [s, x0, ww] of parts) {
      s.camera.aspect = ww / Math.max(h, 1); s.camera.updateProjectionMatrix();
      R.setViewport(x0, 0, ww, h); R.setScissor(x0, 0, ww, h);
      R.render(s.scene, s.camera);
      if (s.mouse && this.loupe !== false) {
        const L = LOUPE.size, Z = LOUPE.zoom, m = LOUPE.margin;
        const zc = s.camera.clone();
        zc.setViewOffset(ww, h, s.mouse.x - L / (2 * Z), s.mouse.y - L / (2 * Z), L / Z, L / Z);
        zc.updateProjectionMatrix();
        const lx = x0 + ww - L - m, ly = h - L - m;          // GL origin is bottom left
        R.setViewport(lx, ly, L, L); R.setScissor(lx, ly, L, L);
        s.marks.visible = false;
        R.render(s.scene, zc);
        s.marks.visible = true;
      }
    }
    R.setScissorTest(false);
    R.setViewport(0, 0, size.x, size.y);
    R.clippingPlanes = clip;
  }

  close() {
    if (!this.root) return;
    this.setPreview(null);
    for (const s of [this.L, this.R]) {
      s.controls.dispose();
      for (const o of [...s.marks.children]) o.material.dispose();
      s.scene.clear();                       // the model copies share GPU data with the main view: not disposed
    }
    this.root.remove();
    this.root = this.L = this.R = null;
    this.onChange();
  }
}


// ---------------------------------------------------------------------------
// Known points (georeference from targets): read a CSV / text file of surveyed points.
// Columns are recognised from a header (name/id/point, E/X/easting, N/Y/northing,
// Z/H/height/elevation; extra columns such as a code or description are ignored).
// Without a header: a first column that is not a number is the name; the three numbers
// that follow are taken as E, N, Z, except that when both horizontal values are large
// (projected coordinates) the larger one is N: in UTM 35N northings are millions of metres
// and eastings hundreds of thousands, so PNEZ and PENZ files both read correctly.
// Delimiter: comma, semicolon, tab or spaces (whichever splits the first line best).
// ---------------------------------------------------------------------------
export function parseKnownPoints(text) {
  const lines = String(text).split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  if (!lines.length) return { points: [], note: 'The file is empty.' };
  // tab or semicolon win over comma when present: with "375601,234;4083366,120" the comma
  // is a decimal separator (European exports), not the column separator
  const delim = lines[0].includes('\t') ? ['\t', 2] : lines[0].includes(';') ? [';', 2]
    : lines[0].includes(',') ? [',', 2] : [' ', 1];
  const split = delim[1] > 1 ? (l) => l.split(delim[0]).map(c => c.trim().replace(/^"|"$/g, '')) : (l) => l.split(/\s+/);
  const num = (v) => v !== undefined && v !== '' && !isNaN(+String(v).replace(',', '.'));
  const val = (v) => +String(v).replace(',', '.');
  let rows = lines.map(split);
  const head = rows[0].map(h => h.toLowerCase());
  const find = (re) => head.findIndex(h => re.test(h));
  let iName = -1, iE = -1, iN = -1, iZ = -1, note = '';
  if (!rows[0].some(num)) {                                    // header line
    iName = find(/^(name|id|point|pt|label|code|target|station|no|nr|number)\b/);
    iE = find(/^(e|east|easting|x)\b/); iN = find(/^(n|north|northing|y)\b/); iZ = find(/^(z|h|height|elev|elevation|alt|altitude)\b/);
    rows = rows.slice(1);
    if (iE < 0 || iN < 0) return { points: [], note: `Columns not recognised in the header "${lines[0]}": name them E, N, Z (or X, Y, Z).` };
    note = `Columns from the header: ${[iName >= 0 ? `name = "${head[iName]}"` : null, `E = "${head[iE]}"`, `N = "${head[iN]}"`, iZ >= 0 ? `Z = "${head[iZ]}"` : 'no Z column (Z = 0)'].filter(Boolean).join(', ')}.`;
  } else {
    const first = rows[0];
    iName = num(first[0]) ? -1 : 0;
    const nums = first.map((c, i) => (i !== iName && num(c) ? i : -1)).filter(i => i >= 0);
    if (nums.length < 2) return { points: [], note: 'Could not find coordinates: each line needs at least E and N.' };
    // a leading point number before the coordinates (e.g. "12, 375601.2, 4083366.1, 17.2")
    if (iName < 0 && nums.length >= 4) { iName = nums.shift(); }
    [iE, iN, iZ] = [nums[0], nums[1], nums[2] ?? -1];
    const a = val(first[iE]), b = val(first[iN]);
    if (Math.abs(a) > 1e5 && Math.abs(b) > 1e5 && Math.abs(a) > Math.abs(b)) { [iE, iN] = [iN, iE]; note = 'No header: read as name, N, E, Z (the larger horizontal value is the northing).'; }
    else note = 'No header: read as name, E, N, Z.';
  }
  const points = [];
  rows.forEach((r, k) => {
    if (!num(r[iE]) || !num(r[iN])) return;
    points.push({ name: iName >= 0 && r[iName] ? String(r[iName]) : String(k + 1),
                  E: val(r[iE]), N: val(r[iN]), Z: iZ >= 0 && num(r[iZ]) ? val(r[iZ]) : 0 });
  });
  return { points, note: `${points.length} point${points.length === 1 ? '' : 's'} read. ${note}` };
}
