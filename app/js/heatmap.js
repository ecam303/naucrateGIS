// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Find density heatmap on the model surface (Analysis → Find density).
//
// Method: kernel density estimation (KDE) with a Gaussian kernel, evaluated at every vertex
// of the chosen models, so the colour follows the excavated surface itself.
//
//   density(v) = Σ_finds K(|v − f|) ,  K = Gaussian of bandwidth h, truncated at 3h
//
//   * Plan (2D, default): distance measured horizontally (E, N) only, normalised by 2πh²,
//     so the value is FINDS PER m². A find counts for the surface above and below it alike,
//     which suits finds recorded inside a deposit (they lie under its opening surface).
//   * 3D: full distance, normalised by (2π)^{3/2}h³, so the value is FINDS PER m³; a find
//     only lights up the surface it is near (e.g. not the wall top above it).
//
// The bandwidth h sets how far one find "spreads": small (0.2–0.3 m) shows single finds,
// large (1 m) shows broad areas. Rule of thumb printed in the pane: about the typical
// distance between neighbouring finds.
//
// Speed: finds are put in a grid of 3h cells, so each vertex looks only at the 9 (2D) or
// 27 (3D) cells around it; a million vertices with a few thousand finds take a second or two.

import * as THREE from 'three';

/** Densities at the vertices of `geometry` (positions in the mesh's own frame, placed in the
 *  scene by `matrixWorld`). `finds` = array of THREE.Vector3 in the scene frame. */
export function vertexDensity(geometry, matrixWorld, finds, h, mode = '2d') {
  const pos = geometry.attributes.position, n = pos.count;
  const out = new Float32Array(n);
  if (!finds.length || !(h > 0)) return out;
  const cell = 3 * h, inv = 1 / cell, two = mode !== '3d';
  const grid = new Map();
  const keyOf = (x, y, z) => two ? `${Math.floor(x * inv)},${Math.floor(y * inv)}` : `${Math.floor(x * inv)},${Math.floor(y * inv)},${Math.floor(z * inv)}`;
  for (const f of finds) {
    const k = keyOf(f.x, f.y, f.z);
    let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(f.x, f.y, f.z);
  }
  const norm = two ? 1 / (2 * Math.PI * h * h) : 1 / (Math.pow(2 * Math.PI, 1.5) * h * h * h);
  const inv2h2 = 1 / (2 * h * h), cut2 = 9 * h * h;
  const v = new THREE.Vector3(), e = matrixWorld.elements;
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pos, i);
    const x = e[0] * v.x + e[4] * v.y + e[8] * v.z + e[12];
    const y = e[1] * v.x + e[5] * v.y + e[9] * v.z + e[13];
    const z = e[2] * v.x + e[6] * v.y + e[10] * v.z + e[14];
    const cx = Math.floor(x * inv), cy = Math.floor(y * inv), cz = Math.floor(z * inv);
    let s = 0;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = two ? 0 : -1; dz <= (two ? 0 : 1); dz++) {
      const a = grid.get(two ? `${cx + dx},${cy + dy}` : `${cx + dx},${cy + dy},${cz + dz}`);
      if (!a) continue;
      for (let j = 0; j < a.length; j += 3) {
        const ddx = a[j] - x, ddy = a[j + 1] - y, ddz = two ? 0 : a[j + 2] - z;
        const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
        if (d2 < cut2) s += Math.exp(-d2 * inv2h2);
      }
    }
    out[i] = s * norm;
  }
  return out;
}

/** Typical distance from a find to its nearest neighbour (median), as a bandwidth hint. */
export function nearestNeighbourMedian(finds, mode = '2d') {
  if (finds.length < 2) return null;
  const sample = finds.length > 600 ? finds.filter((_, i) => i % Math.ceil(finds.length / 600) === 0) : finds;
  const d = sample.map(a => {
    let best = Infinity;
    for (const b of finds) {
      if (a === b) continue;
      const dd = Math.hypot(a.x - b.x, a.y - b.y, mode === '3d' ? a.z - b.z : 0);
      if (dd > 0 && dd < best) best = dd;
    }
    return best;
  }).filter(Number.isFinite).sort((x, y) => x - y);
  return d.length ? d[Math.floor(d.length / 2)] : null;
}
