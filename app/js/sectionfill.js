// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Section drawing: the faces of the contexts in a vertical section.
//
// Each context model is a surface (the top of one context, which is also the bottom of
// the context above it). Cutting every visible model with the section plane gives one
// profile line per surface. A context's deposit, as seen in the section face, is the
// band between its own surface (top) and the surface of the context below it (bottom):
//   - the bottom is the model whose name records this context's closing surface (a model
//     "43B_61A" is the top of 61 and the bottom of 43), when it is visible;
//   - otherwise the next surface down at each point along the section.
// The band is filled with a flat colour (amplifying the context's face, like a drawn
// section) and the context's label goes where the band is thickest.
//
// Profiles are computed on a common grid along the section (1 cm steps): for each grid
// position, the HIGHEST point of the model's cut there (photogrammetric surfaces can fold
// over stones; the top is the surface that matters for the deposit above it).

import * as THREE from 'three';

/** Cut segments of meshes with the plane through `a` with normal `n` (world = local frame),
 *  in section coordinates (u along `dir` from `a`, z up). */
function cutSegments(meshes, a, dir, n) {
  const segs = [];
  const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const d = [0, 0, 0];
  for (const mesh of meshes) {
    const pos = mesh.geometry.attributes.position;
    if (!pos) continue;
    const idx = mesh.geometry.index;
    mesh.updateWorldMatrix(true, false);
    const m = mesh.matrixWorld.elements;
    const X = pos.array, nTri = idx ? idx.count / 3 : pos.count / 3;
    const I = idx ? idx.array : null;
    for (let t = 0; t < nTri; t++) {
      let pos3 = 0, neg = 0;
      for (let k = 0; k < 3; k++) {
        const vi = (I ? I[t * 3 + k] : t * 3 + k) * 3;
        const x = X[vi], y = X[vi + 1], z = X[vi + 2];
        p[k].set(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13],
                 m[2] * x + m[6] * y + m[10] * z + m[14]);
        d[k] = n.x * (p[k].x - a.x) + n.y * (p[k].y - a.y);
        if (d[k] > 0) pos3++; else neg++;
      }
      if (!pos3 || !neg) continue;
      const out = [];
      for (let k = 0; k < 3; k++) {
        const k2 = (k + 1) % 3;
        if ((d[k] > 0) === (d[k2] > 0)) continue;
        const f = d[k] / (d[k] - d[k2]);
        const x = p[k].x + (p[k2].x - p[k].x) * f, y = p[k].y + (p[k2].y - p[k].y) * f;
        out.push(dir.x * (x - a.x) + dir.y * (y - a.y), p[k].z + (p[k2].z - p[k].z) * f);
      }
      if (out.length === 4) segs.push(out[0], out[1], out[2], out[3]);
    }
  }
  return segs;
}

/** Top-surface profiles of several models on one grid.
 *  models: [{ id, meshes }]  ->  { u0, step, n, z: Map(id -> Float32Array, NaN = no surface) } */
export function sectionProfiles(models, a, dir, n, step = 0.01) {
  const segsOf = new Map();
  let uMin = Infinity, uMax = -Infinity;
  for (const m of models) {
    const s = cutSegments(m.meshes, a, dir, n);
    segsOf.set(m.id, s);
    for (let i = 0; i < s.length; i += 2) { uMin = Math.min(uMin, s[i]); uMax = Math.max(uMax, s[i]); }
  }
  if (!isFinite(uMin)) return null;
  const count = Math.min(20000, Math.ceil((uMax - uMin) / step) + 1);
  step = Math.max(step, (uMax - uMin) / (count - 1 || 1));
  const z = new Map();
  for (const [id, s] of segsOf) {
    const zs = new Float32Array(count).fill(NaN);
    for (let i = 0; i < s.length; i += 4) {
      let u1 = s[i], z1 = s[i + 1], u2 = s[i + 2], z2 = s[i + 3];
      if (u2 < u1) [u1, z1, u2, z2] = [u2, z2, u1, z1];
      const b1 = Math.ceil((u1 - uMin) / step), b2 = Math.floor((u2 - uMin) / step);
      for (let b = b1; b <= b2; b++) {
        const u = uMin + b * step;
        const zz = u2 > u1 ? z1 + (z2 - z1) * (u - u1) / (u2 - u1) : Math.max(z1, z2);
        if (!(zs[b] >= zz)) zs[b] = zz;
      }
      // a segment shorter than one step still marks its nearest column
      const bn = Math.round((u1 - uMin) / step);
      if (b2 < b1 && bn >= 0 && bn < count && !(zs[bn] >= Math.max(z1, z2))) zs[bn] = Math.max(z1, z2);
    }
    z.set(id, zs);
  }
  return { u0: uMin, step, n: count, z };
}

/** Bands (filled faces) of contexts: for each model id, the area between its profile and
 *  its bottom (pairedLower(id) -> id of the model recording its bottom, or null).
 *  Returns [{ id, tris: [u,z,...], label: { u, z } | null, lines: [[u,z,...], ...] }]. */
export function sectionBands(prof, ids, pairedLower, minThick = 0.005) {
  const out = [];
  for (const id of ids) {
    const up = prof.z.get(id);
    if (!up) continue;
    const pl = pairedLower(id);
    const low = new Float32Array(prof.n).fill(NaN);
    for (let i = 0; i < prof.n; i++) {
      const top = up[i];
      if (!(top === top)) continue;
      const own = pl && prof.z.get(pl)?.[i];
      if (own === own && own != null && own < top - minThick) { low[i] = own; continue; }
      let best = NaN;
      for (const [other, zs] of prof.z) {
        if (other === id) continue;
        const v = zs[i];
        if (v === v && v < top - minThick && !(best >= v)) best = v;
      }
      low[i] = best;
    }
    const tris = [];
    let bestT = 0, label = null;
    for (let i = 0; i + 1 < prof.n; i++) {
      const t0 = up[i], t1 = up[i + 1], b0 = low[i], b1 = low[i + 1];
      if (!(t0 === t0 && t1 === t1 && b0 === b0 && b1 === b1)) continue;
      const u0 = prof.u0 + i * prof.step, u1 = u0 + prof.step;
      tris.push(u0, t0, u0, b0, u1, t1,  u1, t1, u0, b0, u1, b1);
      // label where the band is thickest (averaged over ~10 cm, so a spike doesn't win)
      let s = 0, k = 0;
      for (let j = Math.max(0, i - 5); j <= Math.min(prof.n - 1, i + 5); j++) {
        if (up[j] === up[j] && low[j] === low[j]) { s += up[j] - low[j]; k++; }
      }
      const th = k ? s / k : 0;
      if (th > bestT) { bestT = th; label = { u: u0, z: (t0 + b0) / 2 }; }
    }
    // the surface line itself (where the model was cut), split at gaps
    const lines = [];
    let cur = null;
    for (let i = 0; i < prof.n; i++) {
      const zz = up[i];
      if (zz === zz) { (cur ||= []).push(prof.u0 + i * prof.step, zz); }
      else if (cur) { if (cur.length > 2) lines.push(cur); cur = null; }
    }
    if (cur && cur.length > 2) lines.push(cur);
    out.push({ id, tris, label, lines, thickness: bestT });
  }
  return out;
}
