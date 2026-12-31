// SPDX-License-Identifier: GPL-3.0-or-later
// Adjusting a layout map inside its frame (app/js/layout.js): zoom, move, turn, plan view.
import { mapAxes, mapZoom, mapPan, mapTurn, mapPlan } from '../app/js/layout.js';
let bad = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); if (!c) bad++; };
const near = (a, b, e = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < e);
const dist = (c) => Math.hypot(...c.position.map((v, i) => v - c.target[i]));
// a plan view 100 m above a point, north up (camera a hair south of the point)
const plan = { position: [500, 4000 - 0.01, 110], target: [500, 4000, 10] };
const ax = mapAxes(plan);
ok('in a plan view north is up the page and east to the right', near(ax.up, [0, 1], 1e-3) && near(ax.right, [1, 0], 1e-3) && ax.elev > 0.999);
// a view looking north-east and 45° down
const tilt = { position: [500 - 50, 4000 - 50, 10 + Math.hypot(50, 50)], target: [500, 4000, 10] };
const at = mapAxes(tilt);
ok('in a tilted view "up the page" is the compass direction looked along (north-east), right is south-east', near(at.up, [Math.SQRT1_2, Math.SQRT1_2]) && near(at.right, [Math.SQRT1_2, -Math.SQRT1_2]) && Math.abs(at.elev - Math.SQRT1_2) < 1e-9);
// zoom
const z1 = mapZoom(plan, null, 2);
ok('zoom in ×2 without a fixed scale halves the distance; the looked-at point stays', Math.abs(dist(z1.camera) - dist(plan) / 2) < 1e-6 && near(z1.camera.target, plan.target) && z1.scale === null);
const z2 = mapZoom(plan, 200, 1.25);
ok('with a fixed scale the scale changes instead (1:200 → 1:160) and the camera is left alone', z2.scale === 160 && z2.camera === plan);
ok('zooming out and in again comes back', Math.abs(dist(mapZoom(mapZoom(plan, null, 1.25).camera, null, 0.8).camera) - dist(plan)) < 1e-6 && mapZoom(plan, 1, 0.5).scale === 2);
// move: 10 mm to the right on the page at 0.5 m per mm = the picture moves 5 m east, so the camera goes 5 m WEST
const p1 = mapPan(plan, 10, 0, 0.5);
ok('dragging the picture right moves the camera the other way (5 m west); heights stay', near(p1.target, [495, 4000, 10], 1e-3) && near(p1.position, [495, 3999.99, 110], 1e-3));
const p2 = mapPan(plan, 0, 10, 0.5);
ok('dragging the picture down moves the view north', near(p2.target, [500, 4005, 10], 1e-2));
ok('camera and target move together: direction, tilt and distance are kept', Math.abs(dist(p2) - dist(plan)) < 1e-9 && Math.abs(dist(mapPan(tilt, 7, -3, 0.2)) - dist(tilt)) < 1e-9 && mapPan(tilt, 7, -3, 0.2).target[2] === 10);
const p3 = mapPan(tilt, 0, 10, 0.5);
ok('in a view tilted 45° a millimetre up the page is more ground than across (÷ sin 45°), along the look direction', Math.abs(Math.hypot(p3.target[0] - 500, p3.target[1] - 4000) - 5 / Math.SQRT1_2) < 1e-6 && Math.abs((p3.target[0] - 500) - (p3.target[1] - 4000)) < 1e-9);
ok('a very flat view is capped so one drag cannot throw the map kilometres away', Math.hypot(...mapPan({ position: [0, -1000, 1], target: [0, 0, 0] }, 0, 10, 1).target) <= 10 / 0.15 + 1e-6);
// turn
const t1 = mapTurn(tilt, 90);
ok('turn 90° clockwise: the top of the page now points south-east; tilt and distance kept', near(mapAxes(t1).up, [Math.SQRT1_2, -Math.SQRT1_2]) && Math.abs(dist(t1) - dist(tilt)) < 1e-9 && Math.abs(mapAxes(t1).elev - at.elev) < 1e-9);
ok('four quarter turns come back', near(mapTurn(mapTurn(mapTurn(t1, 90), 90), 90).position, tilt.position, 1e-6));
// plan
const pl = mapPlan(tilt);
ok('Plan view: straight above the same point at the same distance, north up', near(pl.target, tilt.target) && Math.abs(dist(pl) - dist(tilt)) < 1e-3 && mapAxes(pl).elev > 0.999 && near(mapAxes(pl).up, [0, 1], 1e-9));
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
