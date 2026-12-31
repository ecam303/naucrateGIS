// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Click identification that stays fast with thousands of overlapping models.
//
// Ray-casting every triangle of every stacked stratum under the cursor would take
// seconds at Keros scale. Instead:
//  1. GPU pick: render the scene once into a 1x1 pixel target, each mesh drawn in a
//     flat colour that encodes its index. Reading that pixel tells us which mesh is
//     in front, honouring clipping planes (sections) and hidden layers for free.
//  2. Exact point: ray-cast only that one mesh to get the 3D coordinate.
//  3. Points (finds) are tested in screen space (nearest within a few pixels), which
//     is O(n) and trivially fast for tens of thousands of points.

import * as THREE from 'three';

const target = new THREE.WebGLRenderTarget(1, 1);
const pixel = new Uint8Array(4);
const raycaster = new THREE.Raycaster();

const depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });

/**
 * opts.point:
 *  'ray' (default, clicks): the exact point by ray-casting the one mesh in front. Exact, but it
 *        tests every triangle of that mesh: tens of milliseconds for a model of millions.
 *  'depth' (hover): the point from the GPU's depth at that pixel: the mesh is drawn once more
 *        into the 1 x 1 target with its depth packed into the colour, and the pixel is
 *        unprojected. No triangle is tested on the CPU, so it costs the same for any model
 *        size; accurate to about one screen pixel (the click still uses the exact ray-cast).
 */
export function pickMesh(renderer, scene, camera, meshes, clientX, clientY, canvas, opts = {}) {
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left, y = clientY - rect.top;
  const dpr = renderer.getPixelRatio();
  const W = rect.width * dpr, H = rect.height * dpr;

  // Swap every visible mesh to its unique flat pick colour.
  const swapped = [];
  meshes.forEach((m, i) => {
    if (!isShown(m)) return;
    const id = i + 1;
    if (!m.userData.pickMaterial) {
      m.userData.pickMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    }
    // Linear colour space -> exact bytes in the (linear) render target.
    m.userData.pickMaterial.color.setRGB((id & 255) / 255, ((id >> 8) & 255) / 255,
                                         ((id >> 16) & 255) / 255, THREE.LinearSRGBColorSpace);
    swapped.push([m, m.material]);
    m.material = m.userData.pickMaterial;
  });
  const hiddenOthers = [];
  scene.traverse(o => {                       // hide points, lines, helpers during pick
    if ((o.isInstancedMesh || o.isLine || o.isPoints || o.isSprite) && o.visible) {
      hiddenOthers.push(o); o.visible = false;
    }
  });
  const bg = scene.background;
  scene.background = null;
  const prevClear = new THREE.Color(); renderer.getClearColor(prevClear);
  const prevAlpha = renderer.getClearAlpha();
  renderer.setClearColor(0x000000, 0);

  camera.setViewOffset(W, H, Math.floor(x * dpr), Math.floor(y * dpr), 1, 1);
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.readRenderTargetPixels(target, 0, 0, 1, 1, pixel);
  const id0 = pixel[0] | (pixel[1] << 8) | (pixel[2] << 16);
  let depthPoint = null;
  if (opts.point === 'depth' && id0 && meshes[id0 - 1]) {
    // the mesh in front, alone, with its depth as colour (clipping planes still apply)
    const m = meshes[id0 - 1], pickMat = m.material;
    m.material = depthMat;
    renderer.clear();
    renderer.render(m, camera);
    m.material = pickMat;
    renderer.readRenderTargetPixels(target, 0, 0, 1, 1, pixel);
    const k = 255 / 256 / 255;
    const depth = pixel[0] * k + pixel[1] * k / 256 + pixel[2] * k / 65536 + pixel[3] / 255 / 16777216;
    if (depth > 0 && depth < 1) depthPoint = depth;
  }
  renderer.setRenderTarget(null);
  camera.clearViewOffset();

  renderer.setClearColor(prevClear, prevAlpha);
  scene.background = bg;
  for (const o of hiddenOthers) o.visible = true;
  for (const [m, mat] of swapped) m.material = mat;

  const id = id0;
  if (!id || !meshes[id - 1]) return null;
  const mesh = meshes[id - 1];
  if (opts.point === 'depth') {
    if (depthPoint === null) return { mesh, point: null, distance: Infinity };
    camera.updateMatrixWorld();
    // the centre of the pixel that was drawn
    const pxc = (Math.floor(x * dpr) + 0.5) / W, pyc = (Math.floor(y * dpr) + 0.5) / H;
    const pt = new THREE.Vector3(pxc * 2 - 1, -(pyc * 2 - 1), depthPoint * 2 - 1).unproject(camera);
    return { mesh, point: pt, distance: pt.distanceTo(camera.position) };
  }

  // Exact surface point on that single mesh, skipping parts removed by clip planes.
  const ndc = new THREE.Vector2((x / rect.width) * 2 - 1, -(y / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const planes = renderer.clippingPlanes || [];
  const hit = raycaster.intersectObject(mesh, false)
    .find(h => planes.every(p => p.distanceToPoint(h.point) >= -1e-6));
  let normal = null;                          // the face's normal in scene space (used to fit a slab flush to the surface)
  if (hit?.face) normal = hit.face.normal.clone().transformDirection(mesh.matrixWorld);
  return { mesh, point: hit ? hit.point : null, distance: hit ? hit.distance : Infinity, normal };
}

function isShown(o) {
  for (let p = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

/** Nearest instanced point within `tol` CSS pixels. layers: [{mesh, positions[], ...}] */
export function pickPoint(layers, camera, clientX, clientY, canvas, tol = 8) {
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left, y = clientY - rect.top;
  const v = new THREE.Vector3();
  let best = null;
  for (const L of layers) {
    if (!L.mesh || !L.mesh.visible) continue;
    for (let i = 0; i < L.local.length; i++) {
      v.copy(L.local[i]).project(camera);
      if (v.z > 1 || v.z < -1) continue;
      const sx = (v.x + 1) / 2 * rect.width, sy = (1 - v.y) / 2 * rect.height;
      const d = Math.hypot(sx - x, sy - y);
      if (d <= tol && (!best || d < best.d)) {
        best = { d, layer: L, index: i, distance: camera.position.distanceTo(L.local[i]) };
      }
    }
  }
  return best;
}

/** Nearest line segment within `tol` CSS pixels. layers: [{lines, segLocal: Float64Array(6n)}] */
export function pickLine(layers, camera, clientX, clientY, canvas, tol = 6) {
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left, y = clientY - rect.top;
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  const toScreen = (v) => [(v.x + 1) / 2 * rect.width, (1 - v.y) / 2 * rect.height];
  let best = null;
  for (const L of layers) {
    if (!L.lines || !L.lines.visible) continue;
    const s = L.segLocal;
    for (let i = 0, n = s.length / 6; i < n; i++) {
      a.set(s[i * 6], s[i * 6 + 1], s[i * 6 + 2]);
      b.set(s[i * 6 + 3], s[i * 6 + 4], s[i * 6 + 5]);
      const wa = a.clone(), wb = b.clone();
      a.project(camera); b.project(camera);
      if (Math.abs(a.z) > 1 && Math.abs(b.z) > 1) continue;      // both ends off-screen in depth
      const [ax, ay] = toScreen(a), [bx, by] = toScreen(b);
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
      const d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
      if (d <= tol && (!best || d < best.d)) {
        const p = wa.lerp(wb, t);
        best = { d, layer: L, segment: i, point: p, distance: camera.position.distanceTo(p) };
      }
    }
  }
  return best;
}
