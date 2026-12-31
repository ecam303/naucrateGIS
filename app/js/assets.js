// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// The assets library of the reconstruction builder: real models of pots, baskets, doors, hearths... that are
// placed as parts. They are imported once (copied into the project's hidden .assets folder, which the model scan
// skips) and read from there. Supported: OBJ (+ MTL + texture images), GLB / glTF.
//
// What an exported model needs before it can be a part (all done here, once, on a template that parts clone):
//   * up axis: Blender and glTF write Y-up, the site is Z-up: a rotation about x, not a mirror;
//   * origin: the model sits wherever it was in the Blender scene, so it is moved to the middle of its footprint
//     with its base at z = 0, which makes "floor level" the place to put it;
//   * size: the part's height is set in metres afterwards (exports are in arbitrary units);
//   * textures: MTL files point at textures on the maker's own disk (D:/...). Those that were imported along
//     are used, the others are replaced by a plain colour guessed from the material name (clay, basket, stone...),
//     so the model is never left grey-white. Importing the texture images with the model fixes it.
import * as THREE from 'three';

const baseName = (p) => String(p).split(/[\\/]/).pop();
const GUESS = [[/terra|cotta|clay|pith|pot|jar/i, '#b8693f'], [/basket|weave|wicker|reed|carpet|mat/i, '#b89a5e'], [/ocre|ochre/i, '#c9a45c'],
  [/granite|stone|rock|marble/i, '#8d8a84'], [/wood|door|timber|plank/i, '#7a5a3a'], [/buff|ceramic|vessel/i, '#d6b98c']];
export const guessColour = (name) => (GUESS.find(([re]) => re.test(name)) || [0, '#b5a58c'])[1];

/** MTL text with every texture that was not imported replaced by a plain colour (see above). */
export function fixMtl(text, haveImages, stem = '') {
  const out = []; let mat = '', hasKd = false;
  const lines = text.split(/\r?\n/);
  const kdOf = (m) => { const c = new THREE.Color(guessColour(`${m} ${stem}`)); return `Kd ${c.r.toFixed(4)} ${c.g.toFixed(4)} ${c.b.toFixed(4)}`; };
  for (const l of lines) {
    const t = l.trim();
    if (/^newmtl\s/i.test(t)) { mat = t.replace(/^newmtl\s+/i, ''); hasKd = false; out.push(l); continue; }
    if (/^Kd\s/i.test(t)) hasKd = true;
    const m = /^map_Kd\s+(.+)$/i.exec(t);
    if (m) { const b = baseName(m[1].replace(/^-\S+\s+\S+\s*/, '')); if (haveImages.has(b.toLowerCase())) out.push(`map_Kd ${b}`); else if (!hasKd) { out.push(kdOf(mat)); hasKd = true; } continue; }
    if (/^(Ns|Ks|Ke|Ni|illum)\s/i.test(t)) continue;                       // no shininess: parts are shown matt
    out.push(l);
  }
  return out.join('\n');
}

const toLambert = (m) => {
  const n = new THREE.MeshLambertMaterial({ color: m.color || 0xffffff, map: m.map || null, side: THREE.DoubleSide, transparent: !!m.transparent, opacity: m.opacity ?? 1, alphaTest: m.alphaTest || 0 });
  n.name = m.name; return n;
};

/**
 * Read one library model and make its template: Z-up, middle of the footprint at x = y = 0, base at z = 0, natural size.
 * files: Map(lower-case file name -> File) of the .assets folder. onTexture: called when textures finished loading.
 * Returns { tpl: THREE.Group, size: THREE.Vector3 }.
 */
export async function loadTemplate(asset, files, onTexture = () => {}) {
  const f = files.get(asset.file.toLowerCase()); if (!f) throw new Error(`asset file ${asset.file} is not in the project's .assets folder`);
  const ext = f.name.split('.').pop().toLowerCase(), stem = f.name.replace(/\.[^.]+$/, '');
  let inner;
  if (ext === 'obj') {
    const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js'), { MTLLoader } = await import('three/addons/loaders/MTLLoader.js');
    const urls = new Map(); for (const [k, v] of files) if (/\.(jpe?g|png|webp|bmp)$/i.test(k)) urls.set(k, URL.createObjectURL(v));
    const mgr = new THREE.LoadingManager(); mgr.setURLModifier((u) => urls.get(baseName(u).toLowerCase()) || u); mgr.onLoad = () => onTexture();
    const mtlFile = files.get(`${stem}.mtl`.toLowerCase()); const loader = new OBJLoader(mgr);
    if (mtlFile) {
      const mc = new MTLLoader(mgr).setMaterialOptions({ side: THREE.DoubleSide }).parse(fixMtl(await mtlFile.text(), new Set(urls.keys()), stem), '');
      mc.preload(); loader.setMaterials(mc);
    }
    inner = loader.parse(await f.text());
  } else if (ext === 'glb' || ext === 'gltf') {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const data = ext === 'glb' ? await f.arrayBuffer() : await f.text();    // a .gltf must have its data embedded
    inner = (await new Promise((res, rej) => new GLTFLoader().parse(data, '', res, rej))).scene;
  } else throw new Error(`.${ext} is not supported as an asset (use OBJ or GLB)`);
  inner.traverse(o => {
    if (!o.isMesh) return;
    const ms = (Array.isArray(o.material) ? o.material : [o.material]).map(m => { const n = toLambert(m); if (!m.map && (m.color?.getHex() ?? 0xffffff) === 0xffffff) n.color.set(guessColour(`${m.name} ${stem}`)); return n; });
    o.material = Array.isArray(o.material) ? ms : ms[0]; o.userData.asset = true;
  });
  const w = new THREE.Group(); w.add(inner); w.rotation.x = Math.PI / 2;     // Y-up -> Z-up
  const tpl = new THREE.Group(); tpl.add(w); tpl.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(tpl), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  w.position.set(-c.x, -c.y, -box.min.z); tpl.updateMatrixWorld(true);
  return { tpl, size };
}
