// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Draping 2D features (e.g. ASU polygons stored without Z) onto the loaded models.
//
// Method: render the visible models from directly above with an orthographic camera into
// a floating-point "height map": every pixel stores the world height (local Z) of the
// highest model surface at that X/Y. A 2D vertex then gets its height with one lookup.
//
// Why not ray-casting each vertex: a context outline may have dozens of vertices, a site
// thousands of ASUs, and each model ~250,000 triangles; testing rays against triangles on
// the CPU would take seconds to minutes. The GPU renders the height map in milliseconds.
//
// Resolution: about 2 cm per pixel, capped at 2048 x 2048 pixels (so a 40 m area gets
// 2 cm, a 200 m area ~10 cm). Vertices outside every model get the median height of the
// vertices that did hit a model (or the site origin height if none did), so outlines that
// extend past the models stay level instead of dropping to sea level.
// The "highest surface" is draped onto: hide later (higher) layers to drape lower down.

import * as THREE from 'three';

const VERT = `
  varying float vZ;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vZ = w.z;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const FRAG = `
  varying float vZ;
  void main() { gl_FragColor = vec4(vZ, 1.0, 0.0, 1.0); }`;   // g = 1 marks "a model was hit"

// One material for every height map: three.js deletes a shader program when its last material is disposed, so a
// material made and disposed per call compiled the shader again for every height map. Opening a project drapes each
// layer once per context (drape_by), and on a software GPU (the CI machines) those compiles were about half the time
// of opening the test project. Kept for the page's lifetime: it holds no textures, only the compiled program.
let heightMat = null;

function isShown(o) {
  for (let p = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

/**
 * Build a height sampler for an X/Y area (local coordinates).
 * Returns null when no visible model overlaps the area.
 */
export function heightSampler(renderer, scene, meshes, bounds, cellSize = 0.02, maxRes = 2048) {
  const visible = meshes.filter(isShown);
  if (!visible.length) return null;
  const pad = 0.5;                                   // metres around the features
  const minX = bounds.minX - pad, minY = bounds.minY - pad;
  const w = bounds.maxX - bounds.minX + 2 * pad, h = bounds.maxY - bounds.minY + 2 * pad;
  const scale = Math.min(1 / cellSize, maxRes / Math.max(w, h));
  const resX = Math.max(8, Math.ceil(w * scale)), resY = Math.max(8, Math.ceil(h * scale));

  renderer.extensions.get('EXT_color_buffer_float');          // float render targets (WebGL2)
  const target = new THREE.WebGLRenderTarget(resX, resY, { type: THREE.FloatType, format: THREE.RGBAFormat });
  const mat = heightMat ||= new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide });
  const cam = new THREE.OrthographicCamera(minX, minX + w, minY + h, minY, 0.1, 40000);
  cam.up.set(0, 1, 0);
  cam.position.set(0, 0, 20000);                     // straight above, looking down -Z
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();

  // Draw only the visible models, with the height material; everything else hidden.
  // detail by distance: sample the full triangles, not a mesh's coarse far-away version
  const coarse = visible.filter(m => m.userData.lodLevel === 1);
  for (const m of coarse) m.geometry.setIndex(m.userData.detailIndex);
  const swapped = visible.map(m => [m, m.material]);
  visible.forEach(m => { m.material = mat; });
  // Everything except the chosen meshes is hidden for this render: other models would
  // otherwise draw their photo textures into the height map, and a colour would be read
  // as a height (e.g. when draping an ASU onto its own context's model only).
  const chosen = new Set(visible);
  const hidden = [];
  scene.traverse(o => {
    if (!o.visible) return;
    if (o.isInstancedMesh || o.isLine || o.isPoints || o.isSprite || (o.isMesh && !chosen.has(o))) {
      hidden.push(o); o.visible = false;
    }
  });
  const planes = renderer.clippingPlanes;
  renderer.clippingPlanes = [];                      // sections must not cut the height map
  const bg = scene.background;
  scene.background = null;
  const prevColor = new THREE.Color(); renderer.getClearColor(prevColor);
  const prevAlpha = renderer.getClearAlpha();
  renderer.setClearColor(0x000000, 0);

  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.render(scene, cam);
  const data = new Float32Array(resX * resY * 4);
  renderer.readRenderTargetPixels(target, 0, 0, resX, resY, data);
  renderer.setRenderTarget(null);

  renderer.setClearColor(prevColor, prevAlpha);
  scene.background = bg;
  renderer.clippingPlanes = planes;
  hidden.forEach(o => { o.visible = true; });
  swapped.forEach(([m, mt]) => { m.material = mt; });
  for (const m of coarse) if (m.userData.lodLevel === 1) m.geometry.setIndex(m.userData.coarseIndex);
  target.dispose();                                  // the material is kept (see heightMat)

  // Median height of the model surface in this area: the fallback for vertices that lie
  // beyond the model's edge (sampled on every 4th pixel; plenty for a median).
  const zs = [];
  for (let i = 0; i < data.length; i += 16) if (data[i + 1] > 0.5) zs.push(data[i]);
  if (!zs.length) return null;
  zs.sort((a, b) => a - b);
  const median = zs[Math.floor(zs.length / 2)];

  const at = (i, j) => {
    if (i < 0 || j < 0 || i >= resX || j >= resY) return null;
    const k = (j * resX + i) * 4;
    return data[k + 1] > 0.5 ? data[k] : null;
  };
  return {
    /** Height (local Z) of the top model surface at x, y; searches up to 3 px around gaps. */
    sample(x, y) {
      const i = Math.floor((x - minX) / w * resX), j = Math.floor((y - minY) / h * resY);
      for (let r = 0; r <= 3; r++) {
        for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          const z = at(i + di, j + dj);
          if (z !== null) return z;
        }
      }
      return null;
    },
    resolution: [resX, resY],
    median,
  };
}
