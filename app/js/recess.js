// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Recesses: boxes in the scene inside which the models are not drawn.
//
// A micromorphology slab is set INTO the section face (Micromorphology tab): the block was
// taken out of the face, so the model is cut back where it was. This is a drawing effect only,
// done in the shader of every model material: a fragment inside any recess box is discarded.
// Nothing in the model, its OBJ file or its saved cuts changes, and switching a slab's
// recess off (or removing the slab) brings the surface back at once.
//
// All materials share the same uniform objects, so a change is one update, not one per model.
// ModelManager calls patchMaterial() for every material it makes (materialHook).

import * as THREE from 'three';

export const MAX_RECESSES = 8;
export const uniforms = {
  uRecN: { value: 0 },
  uRecInv: { value: Array.from({ length: MAX_RECESSES }, () => new THREE.Matrix4()) },
  uRecHalf: { value: Array.from({ length: MAX_RECESSES }, () => new THREE.Vector3()) },
};

/** Make a material discard fragments inside the recess boxes. Safe to call twice. */
export function patchMaterial(mat) {
  if (!mat || mat.userData.recess) return mat;
  mat.userData.recess = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    shader.uniforms.uRecN = uniforms.uRecN;
    shader.uniforms.uRecInv = uniforms.uRecInv;
    shader.uniforms.uRecHalf = uniforms.uRecHalf;
    shader.vertexShader = 'varying vec3 vRecW;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n  vRecW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = `varying vec3 vRecW;
uniform int uRecN;
uniform mat4 uRecInv[${MAX_RECESSES}];
uniform vec3 uRecHalf[${MAX_RECESSES}];
` + shader.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
  for (int i = 0; i < ${MAX_RECESSES}; i++) {
    if (i >= uRecN) break;
    vec3 q = (uRecInv[i] * vec4(vRecW, 1.0)).xyz;
    if (abs(q.x) < uRecHalf[i].x && abs(q.y) < uRecHalf[i].y && abs(q.z) < uRecHalf[i].z) discard;
  }`);
  };
  mat.customProgramCacheKey = () => 'recess1';
  return mat;
}

/** boxes: [{ matrix: Matrix4 (box space -> scene), half: Vector3 }], at most MAX_RECESSES. */
export function setRecesses(boxes) {
  const list = (boxes || []).slice(0, MAX_RECESSES);
  uniforms.uRecN.value = list.length;
  list.forEach((b, i) => {
    uniforms.uRecInv.value[i].copy(b.matrix).invert();
    uniforms.uRecHalf.value[i].copy(b.half);
  });
}
