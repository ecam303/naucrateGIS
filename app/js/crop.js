// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Model cropping (Edit tab): remove bad parts of a photogrammetry model, like the
// segment tool of CloudCompare.
//
// How it works
//  * The user draws a lasso (polygon) on the screen. Everything that falls inside it in
//    that view, at ANY depth, is selected: the lasso is a prism through the scene.
//  * "Remove inside" deletes the triangles whose centre is inside the lasso; "Keep inside"
//    deletes all the others.
//  * NON-DESTRUCTIVE: the OBJ file is never changed. Each cut is stored in the project
//    (project.crops[modelPath] = list of cuts) and replayed every time the model loads,
//    so cuts can be undone, and reopening the project shows the cropped model.
//  * A cut stores the camera's view-projection matrix in ABSOLUTE project coordinates
//    (EPSG:32635), not the viewer's shifted local frame, so it stays valid whatever the
//    site origin is when the project is reopened.
//  * A second kind of cut, 'plan', is a polygon in plan view (absolute E, N) used as a vertical
//    prism: a triangle is inside when its centre lies inside the polygon whatever its height,
//    so a context's polygon selects the whole model under it even where the model's heights
//    are far from the polygon's own (see "Select by polygon" in the Crop / divide pane).
//  * "Export cropped OBJ" writes a new OBJ + MTL (+ copies of the textures) to a folder you
//    choose, in absolute coordinates, for use in other software or to replace the original.

import * as THREE from 'three';
import { insidePlan, keptIndex } from './cutmath.js';

/** A cut from the current camera and a lasso in normalised device coordinates. */
export function makeCut(camera, origin, polyNDC, mode) {
  camera.updateMatrixWorld();
  // clip = P * V * (abs - origin)  =>  M = P * V * T(-origin), applied to absolute coords
  const m = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    .multiply(new THREE.Matrix4().makeTranslation(-origin[0], -origin[1], -origin[2]));
  return { kind: 'lasso', m: [...m.elements], poly: polyNDC.map(p => [+p[0].toFixed(5), +p[1].toFixed(5)]), mode };
}

/** A polygon in plan view (absolute E, N) as a cut. polys = [ [outerRing, hole, ...], ... ]. */
export function makePlanCut(polys, mode) {
  return { kind: 'plan', polys: polys.map(rs => rs.map(r => r.map(p => [+p[0].toFixed(3), +p[1].toFixed(3)]))), mode };
}
// Which triangles a cut keeps, and the inside tests: cutmath.js (no three.js, so it also runs in Node and on tiles).
export { insidePlan };

/** Apply a model's cuts (in order) to its meshes. The full triangle list is kept in
 *  userData.fullIndex, so applying is always done from the original: undo = re-apply
 *  without the last cut. Returns the number of triangles left. */
export function applyCuts(rec, cuts, origin) {
  if (!rec?.object3d) return 0;
  const obj = rec.object3d;
  const A = absMatrix(obj, origin);      // local vertex -> absolute (includes any alignment)
  let total = 0;
  for (const mesh of obj.children) {
    const geom = mesh.geometry;
    // detail by distance: start from the full list, and the coarse one is made again later
    if (mesh.userData.lodLevel === 1) { geom.setIndex(mesh.userData.detailIndex); }
    mesh.userData.lodLevel = 0; mesh.userData.coarseIndex = null; mesh.userData.detailIndex = null;
    if (!mesh.userData.fullIndex) mesh.userData.fullIndex = geom.index.array.slice();
    const full = mesh.userData.fullIndex;
    if (!cuts?.length) {
      if (geom.index.array.length !== full.length) geom.setIndex(new THREE.BufferAttribute(full.slice(), 1));
      total += full.length / 3;
      continue;
    }
    const idx = keptIndex(full, geom.attributes.position.array, A, cuts);
    const n = idx.length / 3;
    geom.setIndex(new THREE.BufferAttribute(idx, 1));
    total += n;
  }
  rec.triangles = total;
  return total;
}

/** Local vertex -> absolute coordinates of a model: the site origin plus the model's own
 *  matrix (its float64 shift, and its alignment when it has one; see align.js). */
export function absMatrix(obj, origin) {
  if (obj.matrixAutoUpdate) obj.updateMatrix();
  const e = obj.matrix.elements.slice();
  e[12] += origin[0]; e[13] += origin[1]; e[14] += origin[2];
  return e;
}

/** Write the model as currently cropped (and aligned): OBJ + MTL + texture copies, absolute
 *  coordinates. dirHandle: a folder chosen by the user; siblings: the model folder's files
 *  (textures); stem: the new file name (default <model>_cropped). */
export async function exportCroppedOBJ(rec, origin, siblings, dirHandle, stem = `${rec.stem}_cropped`) {
  const obj = rec.object3d;
  const A = absMatrix(obj, origin);
  const lines = [`# ${stem}.obj written by web3dgis (cropped / aligned copy of ${rec.path})`,
                 '# Coordinates: absolute project CRS (EPSG:32635, EGM2008 heights); no offset sidecar needed.',
                 `mtllib ${stem}.mtl`];
  const mtl = [`# materials of ${stem}.obj`];
  const textures = new Set();
  let vBase = 1, written = 0;
  obj.children.forEach((mesh, mi) => {
    const pos = mesh.geometry.attributes.position.array;
    const uv = mesh.geometry.attributes.uv?.array;
    const index = mesh.geometry.index.array;
    // only the vertices still used by a triangle, renumbered
    const remap = new Map();
    const order = [];
    for (const v of index) if (!remap.has(v)) { remap.set(v, order.length); order.push(v); }
    const matName = mesh.userData.materialName || `material_${mi}`;
    for (const v of order) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      lines.push(`v ${(A[0] * x + A[4] * y + A[8] * z + A[12]).toFixed(4)} ${(A[1] * x + A[5] * y + A[9] * z + A[13]).toFixed(4)} ${(A[2] * x + A[6] * y + A[10] * z + A[14]).toFixed(4)}`);
    }
    if (uv) for (const v of order) lines.push(`vt ${uv[v * 2].toFixed(6)} ${uv[v * 2 + 1].toFixed(6)}`);
    lines.push(`usemtl ${matName}`);
    for (let t = 0; t < index.length; t += 3) {
      const f = [index[t], index[t + 1], index[t + 2]].map(v => remap.get(v) + vBase);
      lines.push(uv ? `f ${f[0]}/${f[0]} ${f[1]}/${f[1]} ${f[2]}/${f[2]}` : `f ${f[0]} ${f[1]} ${f[2]}`);
    }
    written += index.length / 3;
    vBase += order.length;
    const c = mesh.userData.baseColor;
    mtl.push(`newmtl ${matName}`, `Kd ${c ? `${c.r.toFixed(4)} ${c.g.toFixed(4)} ${c.b.toFixed(4)}` : '1 1 1'}`, 'd 1');
    if (mesh.userData.mapFile) { mtl.push(`map_Kd ${mesh.userData.mapFile}`); textures.add(mesh.userData.mapFile); }
  });
  await writeText(dirHandle, `${stem}.obj`, lines.join('\n') + '\n');
  await writeText(dirHandle, `${stem}.mtl`, mtl.join('\n') + '\n');
  for (const t of textures) {
    const entry = siblings.get(t.toLowerCase());
    if (!entry) continue;
    const file = entry instanceof File ? entry : await entry.getFile();
    const fh = await dirHandle.getFileHandle(t, { create: true });
    const w = await fh.createWritable(); await w.write(file); await w.close();
  }
  return { file: `${stem}.obj`, triangles: written, textures: textures.size };
}

async function writeText(dir, name, text) {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable(); await w.write(text); await w.close();
}
