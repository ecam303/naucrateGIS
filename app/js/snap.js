// SPDX-License-Identifier: GPL-3.0-or-later
// Snapping a cut (lasso) point to the outline of a polygon that is drawn on the site (context / sub-unit polygons, shapes).
// Pure screen-space maths: the caller projects the outlines to screen pixels and gives them as one flat array of segments
// [x1, y1, x2, y2, ...]; this finds the closest corner or edge point within `radius` pixels.
// A corner wins over an edge when it is almost as close (within `cornerBias` px), so the corners of a polygon are easy to hit.

/** -> { x, y, kind: 'vertex' | 'edge', d } or null when nothing is within `radius`. */
export function snapToSegments(px, py, S, radius = 10, cornerBias = 4) {
  let bv = null, bvd = Infinity, be = null, bed = Infinity;
  for (let i = 0; i + 3 < S.length; i += 4) {
    const ax = S[i], ay = S[i + 1], bx = S[i + 2], by = S[i + 3];
    if (!(Number.isFinite(ax) && Number.isFinite(ay) && Number.isFinite(bx) && Number.isFinite(by))) continue;     // an end behind the camera
    // quick reject: the segment's box, grown by the radius, must hold the point
    if (px < Math.min(ax, bx) - radius || px > Math.max(ax, bx) + radius || py < Math.min(ay, by) - radius || py > Math.max(ay, by) + radius) continue;
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
    const cx = ax + t * dx, cy = ay + t * dy, d = Math.hypot(px - cx, py - cy);
    if (d < bed) { bed = d; be = [cx, cy]; }
    const da = Math.hypot(px - ax, py - ay), db = Math.hypot(px - bx, py - by);
    if (da < bvd) { bvd = da; bv = [ax, ay]; }
    if (db < bvd) { bvd = db; bv = [bx, by]; }
  }
  if (bv && bvd <= radius && bvd <= bed + cornerBias) return { x: bv[0], y: bv[1], kind: 'vertex', d: bvd };
  if (be && bed <= radius) return { x: be[0], y: be[1], kind: 'edge', d: bed };
  return null;
}

/** Project world-space segment endpoints (Float32Array/array of x,y,z triples, pairs of points = one segment) to screen pixels.
 *  `project(x, y, z)` -> [sx, sy] or null (behind the camera). */
export function screenSegments(pos, project, out = []) {
  const n = Math.floor(pos.length / 3);
  for (let i = 0; i + 1 < n; i += 2) {
    const a = project(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]), b = project(pos[3 * i + 3], pos[3 * i + 4], pos[3 * i + 5]);
    if (!a || !b) { out.push(NaN, NaN, NaN, NaN); continue; }
    out.push(a[0], a[1], b[0], b[1]);
  }
  return out;
}
