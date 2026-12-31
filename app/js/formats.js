// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Other 3D formats: COLLADA (.dae, e.g. ArcGIS Pro / SketchUp exports), FBX, glTF / GLB,
// PLY and STL. They are read with three.js's loaders on the main thread (they need the
// DOM: XML parsing, image decoding) and turned into an OBJ + MTL in memory, which then
// goes through the normal loader (objworker.js) like any OBJ. That way every format gets
// the same placement as an OBJ in the same folder:
//   up axis -> .wld3 / offset sidecar or folder offset -> .prj projected into the project CRS,
// the same float64 handling, welding, texture down-scaling, cropping and export.
//
// Up axis. three.js's loaders hand over Y-up scenes (a Z_UP COLLADA file is turned Y-up by
// the loader itself; glTF is Y-up by definition; FBX files say their axes and the loader
// follows them), so these are always turned Z-up here: (x, y, z) -> (x, -z, y), a rotation
// about the x axis, not a mirror. PLY and STL have no convention (photogrammetry software
// writes them Z-up): left as they are unless the folder's Up axis is set to Y.
//
// Precision. These loaders keep coordinates in float32, which holds ~0.5 m at UTM
// magnitudes. Fine for models in local coordinates with a .wld3 (as ArcGIS writes them);
// a model written directly in UTM is flagged: export it as OBJ for full precision.

import * as THREE from 'three';
import { asFile } from './fsaccess.js';

export const OTHER_FORMATS = /\.(dae|fbx|glb|gltf|ply|stl)$/i;
const Y_UP = /\.(dae|fbx|glb|gltf)$/i;

async function loaderFor(ext, manager) {
  switch (ext) {
    case 'dae': return new (await import('three/addons/loaders/ColladaLoader.js')).ColladaLoader(manager);
    case 'fbx': return new (await import('three/addons/loaders/FBXLoader.js')).FBXLoader(manager);
    case 'glb': case 'gltf': return new (await import('three/addons/loaders/GLTFLoader.js')).GLTFLoader(manager);
    case 'ply': return new (await import('three/addons/loaders/PLYLoader.js')).PLYLoader(manager);
    case 'stl': return new (await import('three/addons/loaders/STLLoader.js')).STLLoader(manager);
  }
  throw new Error(`unsupported format .${ext}`);
}

/** Image of a texture as a PNG blob (for textures embedded in GLB / FBX files). */
async function imageBlob(img) {
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  if (!w || !h) return null;
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  c.getContext('2d').drawImage(img, 0, 0);
  return c.convertToBlob ? c.convertToBlob({ type: 'image/png' }) : new Promise(r => c.toBlob(r, 'image/png'));
}

/**
 * Read a model in another format and return { file: File (OBJ text), siblings: Map
 * (the folder's files plus the generated MTL and any embedded textures), notes: [] }.
 * entry: the model file; siblings: lower-case name -> entry of the model's folder.
 */
export async function convertToOBJ(entry, stem, siblings, upAxis = 'auto') {
  const file = await asFile(entry);
  const ext = file.name.split('.').pop().toLowerCase();
  const notes = [`${ext.toUpperCase()} read and converted in memory`];
  const urls = new Map();                                 // blob URL -> file name (textures)
  const made = [];
  const blobURL = async (name) => {
    const key = name.toLowerCase();
    const e = siblings.get(key) || [...siblings.entries()].find(([k]) => k.endsWith(`/${key}`))?.[1];
    if (!e) return null;
    const u = URL.createObjectURL(await asFile(e)); made.push(u); urls.set(u, e.name || name); return u;
  };
  // the loaders ask for textures / .bin files by relative URL: hand them the folder's files
  const pending = new Map();
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (/^(blob|data):/.test(url)) return url;
    const name = decodeURIComponent(url.split(/[\\/]/).pop().split('?')[0]);
    return pending.get(name) || url;
  });
  // resolve every sibling the file may reference up front (URL modifier must be synchronous)
  for (const [k, e] of siblings) if (/\.(jpe?g|png|webp|bmp|tga|bin|tiff?)$/i.test(k)) {
    const u = await blobURL(k); if (u) { pending.set(e.name || k, u); pending.set(k, u); }
  }
  const main = URL.createObjectURL(file); made.push(main);
  let root;
  try {
    const loader = await loaderFor(ext, manager);
    const res = await loader.loadAsync(main);
    root = res.scene || res.isObject3D && res || (res.isBufferGeometry ? new THREE.Mesh(res, new THREE.MeshBasicMaterial({ vertexColors: !!res.attributes.color })) : null);
    if (!root) throw new Error('no geometry in the file');
  } finally {
    setTimeout(() => made.forEach(u => URL.revokeObjectURL(u)), 60000);   // textures may still be decoding
  }
  root.updateMatrixWorld(true);

  const yUp = upAxis === 'y' || (upAxis !== 'z' && Y_UP.test(file.name));
  if (yUp) notes.push('Y-up turned Z-up');
  const lines = [`# converted by web3dgis from ${file.name}`, `mtllib ${stem}__conv.mtl`];
  const mtl = [];
  const out = new Map(siblings);
  const matNames = new Map();
  let vBase = 1, tBase = 1, nTex = 0, maxAbs = 0;
  const v = new THREE.Vector3();
  const meshes = [];
  root.traverse(o => { if ((o.isMesh || o.isPoints) && o.geometry?.attributes?.position) meshes.push(o); });
  if (!meshes.length) throw new Error('no meshes in the file');
  for (const mesh of meshes) {
    if (!mesh.isMesh) { notes.push('point clouds are not shown (only meshes)'); continue; }
    const g = mesh.geometry, pos = g.attributes.position, uv = g.attributes.uv;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      const x = v.x, y = yUp ? -v.z : v.y, z = yUp ? v.y : v.z;
      maxAbs = Math.max(maxAbs, Math.abs(x), Math.abs(y));
      lines.push(`v ${x} ${y} ${z}`);
    }
    // glTF puts the texture origin top-left (its loader sets flipY = false); OBJ bottom-left
    const flipV = ext === 'glb' || ext === 'gltf';
    if (uv) for (let i = 0; i < uv.count; i++) lines.push(`vt ${uv.getX(i)} ${flipV ? 1 - uv.getY(i) : uv.getY(i)}`);
    const idx = g.index ? g.index.array : null;
    const nTri = (idx ? idx.length : pos.count) / 3;
    const groups = g.groups?.length ? g.groups : [{ start: 0, count: idx ? idx.length : pos.count, materialIndex: 0 }];
    // a mirrored node (negative determinant) flips the winding: keep faces facing out
    const flip = mesh.matrixWorld.determinant() < 0;
    for (const gr of groups) {
      const m = mats[gr.materialIndex] || mats[0];
      if (!matNames.has(m)) {
        const name = `m${matNames.size}`;
        matNames.set(m, name);
        const c = m?.color || new THREE.Color(0.8, 0.8, 0.8);
        mtl.push(`newmtl ${name}`, `Kd ${c.r} ${c.g} ${c.b}`, `d ${m?.opacity ?? 1}`);
        const img = m?.map?.image;
        if (img) {
          let texName = img.src && urls.get(img.src);
          if (!texName) {                                    // embedded: write it out as PNG
            const b = await imageBlob(img).catch(() => null);
            if (b) { texName = `${stem}__tex${nTex++}.png`; out.set(texName.toLowerCase(), new File([b], texName, { type: 'image/png' })); }
          }
          if (texName) mtl.push(`map_Kd ${texName}`);
        }
      }
      lines.push(`usemtl ${matNames.get(m)}`);
      for (let k = gr.start; k < Math.min(gr.start + gr.count, idx ? idx.length : pos.count); k += 3) {
        let a = idx ? idx[k] : k, b = idx ? idx[k + 1] : k + 1, c = idx ? idx[k + 2] : k + 2;
        if (flip) [b, c] = [c, b];
        lines.push(uv ? `f ${a + vBase}/${a + tBase} ${b + vBase}/${b + tBase} ${c + vBase}/${c + tBase}`
                      : `f ${a + vBase} ${b + vBase} ${c + vBase}`);
      }
    }
    vBase += pos.count; if (uv) tBase += uv.count;
    if (!nTri) continue;
  }
  if (maxAbs > 50000) notes.push('coordinates are large (written in the map grid): this format keeps them in float32 (~0.5 m), so export as OBJ for full precision');
  out.set(`${stem}__conv.mtl`.toLowerCase(), new File([mtl.join('\n')], `${stem}__conv.mtl`));
  // the original's sidecars (.wld3, .prj, offset files) are found under the model's stem as usual
  return { file: new File([lines.join('\n')], `${stem}.obj`), siblings: out, notes, yUpDone: true };
}
