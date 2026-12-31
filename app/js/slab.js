// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Micromorphology slabs: the block taken from a section face, drawn at true size.
//
// A slab record (saved in the project, project.micro.slabs) holds, in project coordinates:
//   p0      [E, N, Z]  the point on the face where the slab's centre lies (the flush surface)
//   normal  [x, y, z]  direction out of the face, towards the viewer
//   right   [x, y, z]  direction along the face, left to right as seen from outside
//   roll    degrees    turn within the face (the "up" mark of the thin section)
//   w, h, t millimetres width, height, thickness (editable by hand)
//   depth   millimetres how far the image face is pushed INTO the face (the depth slider)
//   recess  boolean    cut the model back where the block was taken
//   outline [[u, v] x4] corners of the sample in the image (top-left, top-right, bottom-right,
//           bottom-left, as fractions of the image, v from the top): the part of the picture
//           that is drawn on the slab, so the stone and resin around a block are left out
//
// The image face is drawn exactly flat at (p0 - normal * depth); the body runs t further back.
// With the recess on, four walls close the gap between that face and the original surface,
// and recess.js hides the model inside the box.

import * as THREE from 'three';

export const MM = 0.001;
const DEFAULT_OUTLINE = [[0, 0], [1, 0], [1, 1], [0, 1]];

/** The slab's frame in scene (local) coordinates. */
export function slabFrame(s, toLocal) {
  const n = new THREE.Vector3(...s.normal).normalize();
  const r = new THREE.Vector3(...s.right);
  r.addScaledVector(n, -r.dot(n)).normalize();               // exactly inside the face
  const u = new THREE.Vector3().crossVectors(n, r).normalize();
  if (s.roll) {
    const q = new THREE.Quaternion().setFromAxisAngle(n, (s.roll * Math.PI) / 180);
    r.applyQuaternion(q); u.applyQuaternion(q);
  }
  const p0 = toLocal(s.p0);
  const front = p0.clone().addScaledVector(n, -(s.depth || 0) * MM);
  const matrix = new THREE.Matrix4().makeBasis(r, u, n).setPosition(front);
  return { n, r, u, p0, front, matrix };
}

/** The box (scene space) inside which the model is not drawn when the recess is on. */
export function recessBox(s, toLocal) {
  const f = slabFrame(s, toLocal);
  const zMin = -((s.t || 0) + 2) * MM, zMax = ((s.depth || 0) + 4) * MM;
  const m = f.matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, (zMin + zMax) / 2));
  return { matrix: m, half: new THREE.Vector3((s.w / 2 + 0.5) * MM, (s.h / 2 + 0.5) * MM, (zMax - zMin) / 2) };
}

/** The slab as scene objects; `texture` is a THREE.Texture of the sample image, or null. */
export function buildSlab(s, toLocal, texture) {
  const f = slabFrame(s, toLocal);
  const w = s.w * MM, h = s.h * MM, t = Math.max(s.t || 0, 0.5) * MM;
  const g = new THREE.Group();
  g.userData.slabId = s.id;
  g.matrixAutoUpdate = false;
  g.matrix.copy(f.matrix);
  g.matrixWorldNeedsUpdate = true;

  // image face
  const face = new THREE.BufferGeometry();
  face.setAttribute('position', new THREE.Float32BufferAttribute([-w / 2, h / 2, 0, w / 2, h / 2, 0, w / 2, -h / 2, 0, -w / 2, -h / 2, 0], 3));
  const o = s.outline?.length === 4 ? s.outline : DEFAULT_OUTLINE;
  face.setAttribute('uv', new THREE.Float32BufferAttribute(o.flatMap(([u, v]) => [u, 1 - v]), 2));
  face.setIndex([0, 3, 1, 1, 3, 2]);
  const fm = new THREE.MeshBasicMaterial({ map: texture || null, color: texture ? 0xffffff : 0xd8c9a3, side: THREE.DoubleSide, toneMapped: false });
  const front = new THREE.Mesh(face, fm);
  front.userData.slabId = s.id; front.userData.part = 'face';
  g.add(front);

  // body, behind the face
  const bg = new THREE.BoxGeometry(w, h, t);
  bg.translate(0, 0, -t / 2);
  const body = new THREE.Mesh(bg, new THREE.MeshLambertMaterial({ color: 0x7a766b }));
  body.position.z = -0.00005;                                  // keeps the body clear of the image face
  body.userData.slabId = s.id; body.userData.part = 'body';
  g.add(body);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(w, h)),
                                       new THREE.LineBasicMaterial({ color: 0xffd23f, depthTest: false, transparent: true }));
  edges.renderOrder = 998; edges.visible = false; edges.userData.part = 'edge';
  g.add(edges);

  // walls of the recess: from the image face out to the original surface
  if (s.recess && (s.depth || 0) > 0) {
    const d = s.depth * MM;
    const c = [[-w / 2, h / 2], [w / 2, h / 2], [w / 2, -h / 2], [-w / 2, -h / 2]];
    const pos = [], idx = [];
    c.forEach(([x, y], i) => { pos.push(x, y, 0, x, y, d); });
    for (let i = 0; i < 4; i++) { const a = 2 * i, b = 2 * ((i + 1) % 4); idx.push(a, b, a + 1, b, b + 1, a + 1); }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    lg.setIndex(idx); lg.computeVertexNormals();
    const liner = new THREE.Mesh(lg, new THREE.MeshLambertMaterial({ color: 0x5e5a50, side: THREE.DoubleSide }));
    liner.userData.slabId = s.id; liner.userData.part = 'liner';
    g.add(liner);
  }
  g.userData.dispose = () => {
    g.traverse(o => { o.geometry?.dispose(); if (o.material) { o.material.dispose(); } });
  };
  return g;
}

export function disposeSlab(g) { g?.userData.dispose?.(); }

/** Corners (scene space) of the image face, for zooming and tests. */
export function slabCorners(s, toLocal) {
  const f = slabFrame(s, toLocal);
  const w = s.w * MM / 2, h = s.h * MM / 2;
  return [[-w, h], [w, h], [w, -h], [-w, -h]].map(([x, y]) => new THREE.Vector3(x, y, 0).applyMatrix4(f.matrix));
}

// ---------------------------------------------------------------------------
// Fitting to the face
// ---------------------------------------------------------------------------
function faceBasis(points, normals, toward) {
  const n = new THREE.Vector3();
  for (const v of normals) n.add(v);
  if (n.lengthSq() < 1e-12) n.set(0, 0, 1);
  n.normalize();
  if (toward && n.dot(toward) < 0) n.negate();               // pointing at the viewer
  return n;
}

/** Two clicks on the top-left and top-right corners of where the block was; size entered by hand. */
export function fitTwoCorners(pA, pB, normals, toward, w, h) {
  const n = faceBasis([pA, pB], normals, toward);
  const r = pB.clone().sub(pA);
  r.addScaledVector(n, -r.dot(n));
  if (r.lengthSq() < 1e-12) return null;
  r.normalize();
  const u = new THREE.Vector3().crossVectors(n, r).normalize();
  const mid = pA.clone().add(pB).multiplyScalar(0.5);
  const centre = mid.addScaledVector(u, -(h * MM) / 2);       // the clicks are on the top edge
  return { p0: centre, normal: n, right: r, w, h };
}

/** Four clicks (top-left, top-right, bottom-right, bottom-left): size and angle come from the clicks. */
export function fitFourCorners(p, normals, toward) {
  const n = faceBasis(p, normals, toward);
  const r = p[1].clone().sub(p[0]).add(p[2].clone().sub(p[3]));
  r.addScaledVector(n, -r.dot(n));
  if (r.lengthSq() < 1e-12) return null;
  r.normalize();
  const u = new THREE.Vector3().crossVectors(n, r).normalize();
  const along = (a, b, dir) => Math.abs(b.clone().sub(a).dot(dir));
  const w = (along(p[0], p[1], r) + along(p[3], p[2], r)) / 2 / MM;
  const h = (along(p[0], p[3], u) + along(p[1], p[2], u)) / 2 / MM;
  const centre = p.reduce((a, v) => a.add(v), new THREE.Vector3()).multiplyScalar(0.25);
  return { p0: centre, normal: n, right: r, w, h };
}
