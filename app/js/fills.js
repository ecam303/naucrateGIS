// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Filled polygons and dot-density points on top of the models (used by the polygon "fill"
// option in Symbology and by the Bulk finds tab).
//
// Input: polygons in the LOCAL frame, as produced by buildFeatures in main.js:
//   { rings: [[[x, y], ...], ...],   // first ring = outline, others = holes
//     zAt: (x, y) => z }             // height: the model surface for draped layers
// Draped fills are subdivided into ~25 cm triangles so they follow the surface instead
// of cutting through bumps; every new vertex takes its height from zAt.

import * as THREE from 'three';

// Each corner keeps its own height in .z (used for fills that are not draped: a sloping
// polygon is filled through its corners at their real heights).
const v2 = (p) => Object.assign(new THREE.Vector2(p[0], p[1]), { z: p[2] });
function triangulate(rings) {
  const contour = rings[0].map(v2);
  const holes = rings.slice(1).map(r => r.map(v2));
  // drop the repeated closing vertex of GeoJSON rings
  const open = (r) => (r.length > 2 && r[0].equals(r[r.length - 1]) ? r.slice(0, -1) : r);
  const c = open(contour), h = holes.map(open);
  if (c.length < 3) return { pts: [], tris: [] };
  const tris = THREE.ShapeUtils.triangulateShape(c, h);
  return { pts: [c, ...h].flat(), tris };
}

/** Triangles (local x, y) of a polygon, split until no edge is longer than `step`. */
function polygonTriangles(poly, step) {
  const { pts, tris } = triangulate(poly.rings);
  const out = [];
  const split = (a, b, c, depth) => {
    const ab = a.distanceTo(b), bc = b.distanceTo(c), ca = c.distanceTo(a);
    if (depth >= 6 || Math.max(ab, bc, ca) <= step) { out.push(a, b, c); return; }
    const m1 = a.clone().add(b).multiplyScalar(0.5), m2 = b.clone().add(c).multiplyScalar(0.5),
          m3 = c.clone().add(a).multiplyScalar(0.5);
    split(a, m1, m3, depth + 1); split(m1, b, m2, depth + 1); split(m3, m2, c, depth + 1); split(m1, m2, m3, depth + 1);
  };
  for (const [i, j, k] of tris) split(pts[i], pts[j], pts[k], 0);
  return out;                           // flat list of Vector2, 3 per triangle
}

/** Typical height range of the surface under a polygon (10th-90th percentile of ~200
 *  samples inside it). Fills and dots are clamped to it, so a wall or a big stone inside
 *  an ASU doesn't make the fill shoot up into a spike. Cached on the polygon. */
function zRange(poly) {
  if (poly._zr) return poly._zr;
  const ring = poly.rings[0];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of ring) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  const zs = [];
  const inside = (x, y) => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  for (let i = 0; i < 15; i++) for (let j = 0; j < 15; j++) {
    const x = x0 + (x1 - x0) * (i + 0.5) / 15, y = y0 + (y1 - y0) * (j + 0.5) / 15;
    if (inside(x, y)) zs.push(poly.zAt(x, y));
  }
  for (const p of ring) zs.push(poly.zAt(p[0], p[1]));
  zs.sort((a, b) => a - b);
  const q = (t) => zs[Math.min(zs.length - 1, Math.floor(t * (zs.length - 1)))];
  return (poly._zr = zs.length ? [q(0.1) - 0.05, q(0.9) + 0.05] : [-Infinity, Infinity]);
}
const zClamped = (poly, x, y) => { const [lo, hi] = zRange(poly); return Math.min(hi, Math.max(lo, poly.zAt(x, y))); };

/** One mesh for many filled polygons. items: [{ poly, color }]; draped: subdivide. */
export function buildFillMesh(items, { opacity = 0.6, draped = false, lift = 0.015 } = {}) {
  const pos = [], col = [], triItem = [];
  const c = new THREE.Color();
  items.forEach(({ poly, color }, itemIndex) => {
    if (!poly?.rings?.length || !color) return;
    const ring = poly.rings[0];
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of ring) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    const dr = draped && poly.draped !== false;       // a polygon with its own heights (not draped) keeps them
    const step = dr ? Math.max(0.25, Math.hypot(x1 - x0, y1 - y0) / 12) : Infinity;
    c.set(color);
    const tri = polygonTriangles(poly, step);
    for (const v of tri) {
      pos.push(v.x, v.y, (dr ? zClamped(poly, v.x, v.y) : (Number.isFinite(v.z) ? v.z : poly.zAt(v.x, v.y))) + lift);
      col.push(c.r, c.g, c.b);
    }
    for (let t = 0; t < tri.length; t += 3) triItem.push(itemIndex);
  });
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: opacity < 1, opacity, side: THREE.DoubleSide,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  mesh.renderOrder = 2;
  mesh.userData.triItem = Int32Array.from(triItem);      // triangle -> item (for clicking)
  return mesh;
}

// Small deterministic random generator: the same dots appear in the same places every
// time the layer is rebuilt (mulberry32).
function rng(seed) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/** Dot density: items [{ poly, dots: [{ n, color }] }] -> InstancedMesh of small spheres
 *  placed at random inside each polygon (area-weighted), on the surface. */
export function buildDots(items, { size = 0.035, seed = 1, draped = false } = {}) {
  const P = [], C = [], I = [];
  items.forEach(({ poly, dots }, fi) => {
    const total = dots.reduce((s, d) => s + d.n, 0);
    if (!total || !poly?.rings?.length) return;
    const tri = polygonTriangles(poly, Infinity);
    const areas = [];
    let sum = 0;
    for (let i = 0; i < tri.length; i += 3) {
      const a = tri[i], b = tri[i + 1], c = tri[i + 2];
      sum += Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
      areas.push(sum);
    }
    if (!sum) return;
    const rand = rng(seed * 7919 + fi);
    for (const d of dots) {
      for (let k = 0; k < d.n; k++) {
        const r = rand() * sum;
        let t = areas.findIndex(x => x >= r);
        if (t < 0) t = areas.length - 1;
        const a = tri[t * 3], b = tri[t * 3 + 1], c = tri[t * 3 + 2];
        let u = rand(), v = rand();
        if (u + v > 1) { u = 1 - u; v = 1 - v; }
        const x = a.x + (b.x - a.x) * u + (c.x - a.x) * v, y = a.y + (b.y - a.y) * u + (c.y - a.y) * v;
        P.push(new THREE.Vector3(x, y, (draped && poly.draped !== false ? zClamped(poly, x, y) : poly.zAt(x, y)) + size));
        C.push(d.color); I.push(fi);
      }
    }
  });
  if (!P.length) return null;
  const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial(), P.length);
  const m = new THREE.Matrix4(), col = new THREE.Color();
  P.forEach((p, i) => { m.makeScale(size, size, size).setPosition(p); mesh.setMatrixAt(i, m); mesh.setColorAt(i, col.set(C[i])); });
  mesh.computeBoundingSphere();
  mesh.userData.points = P;
  mesh.userData.pointItem = I;                         // dot -> item (for clicking)
  return mesh;
}
