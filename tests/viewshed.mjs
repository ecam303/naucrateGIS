// SPDX-License-Identifier: GPL-3.0-or-later
// Viewshed and line of sight (app/js/viewshed.js) on small made-up surfaces where the answer is known by geometry.
import { heightAt, lineOfSight, seenStretches, viewshed, thin, useCurvature, EARTH_R, REFRACTION, MAX_CELLS } from '../app/js/viewshed.js';
let pass = 0, fail = 0;
const check = (n, c, i = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i !== '' ? `  [${i}]` : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
// a grid W × H of 1 m cells with its south-west corner at (1000, 2000); f(E, N) gives the height at a cell centre
const grid = (W, H, f, cell = 1) => { const v = new Float32Array(W * H); for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) v[j * W + i] = f(1000 + (i + 0.5) * cell, 2000 + (H - j - 0.5) * cell); return { values: v, width: W, height: H, bbox: [1000, 2000, 1000 + W * cell, 2000 + H * cell] }; };

const plane = grid(40, 30, (x, y) => 10 + 0.1 * (x - 1000) + 0.05 * (y - 2000));
check('height: exact on a tilted plane (bilinear)', near(heightAt(plane, 1012.3, 2017.8), 10 + 1.23 + 0.89, 1e-4), heightAt(plane, 1012.3, 2017.8));
check('height: row 0 is north', heightAt(plane, 1010, 2029.5) > heightAt(plane, 1010, 2000.5));
check('height: off the grid is no height', heightAt(plane, 999, 2010) === null && heightAt(plane, 1010, 2031) === null);
const holes = grid(10, 10, () => 5); holes.values.fill(NaN, 0, 50);
check('height: no data around is no height; next to data uses the data', heightAt(holes, 1005, 2008) === null && near(heightAt(holes, 1005, 2004.9), 5));

// flat ground with a wall 3 m high at E = 1020 (one cell thick)
const wall = grid(40, 21, (x) => (x > 1020 && x < 1021 ? 3 : 0));
const A = { x: 1005.5, y: 2010.5 }, B = { x: 1035.5, y: 2010.5 };
const los = lineOfSight(wall, A, B, { eye: 1.6, target: 0 });
check('line of sight: a 3 m wall hides the ground behind it', !los.visible && near(los.distance, 30) && los.block && Math.abs(los.block.x - 1020.5) <= 1, JSON.stringify(los.block));
check('line of sight: how far the wall stands above the line', los.clearance < -1.5 && los.clearance > -3, los.clearance);
// by similar triangles: eye 1.6 at 0 m, wall top 3 at 15 m → the line reaches 30 m at height 4.4: a target 4.5 m high is seen, 4.3 m is not
check('line of sight: a tall enough target is seen over the wall (similar triangles)', lineOfSight(wall, A, B, { eye: 1.6, target: 4.5 }).visible && !lineOfSight(wall, A, B, { eye: 1.6, target: 4.2 }).visible);
check('line of sight: a higher eye sees over it', lineOfSight(wall, A, B, { eye: 6.1, target: 0 }).visible && !lineOfSight(wall, A, B, { eye: 5.8, target: 0 }).visible);
check('line of sight: nothing in the way on open ground', lineOfSight(wall, A, { x: 1015.5, y: 2010.5 }).visible && lineOfSight(wall, A, { x: 1015.5, y: 2010.5 }).block === null);
const st = seenStretches(los.profile);
check('line of sight: seen up to the wall, hidden behind it', st[0].seen === true && st.at(-1).seen === false && st.at(-1).to === 30 && st.length >= 2, JSON.stringify(st.map(s => [Math.round(s.from), Math.round(s.to), s.seen])));
check('line of sight: the same place is always seen', lineOfSight(wall, A, A).visible);
let threw = ''; try { lineOfSight(holes, { x: 1005, y: 2008 }, { x: 1005, y: 2002 }); } catch (e) { threw = e.message; }
check('line of sight: a viewpoint with no height says so', /no height under the viewpoint/.test(threw), threw);
const gap = grid(40, 5, () => 0); for (let i = 15; i < 20; i++) gap.values[2 * 40 + i] = NaN;
const lg = lineOfSight(gap, { x: 1005.5, y: 2002.5 }, { x: 1035.5, y: 2002.5 });
check('line of sight: a gap in the data does not block, and is counted', lg.visible && lg.gaps > 0, lg.gaps);

// viewshed on the wall surface
const vs = viewshed(wall, A, { eye: 1.6 });
const at = (r, x, y) => r.values[(r.height - 1 - Math.floor(y - r.bbox[1])) * r.width + Math.floor(x - r.bbox[0])];
check('viewshed: ground before the wall is seen, behind it hidden', at(vs, 1012, 2010) === 1 && at(vs, 1030, 2010) === 0 && at(vs, 1003, 2015) === 1);
check('viewshed: the face of the wall itself is seen', at(vs, 1020.5, 2010.5) === 1);
check('viewshed: numbers add up', vs.stats.seen + vs.stats.hidden === 40 * 21 && near(vs.stats.areaSeen, vs.stats.seen) && near(vs.stats.percent, 100 * vs.stats.seen / 840), JSON.stringify(vs.stats));
const flat = viewshed(grid(30, 30, () => 2), { x: 1015.5, y: 2015.5 }, {});
check('viewshed: on flat ground everything is seen', flat.stats.hidden === 0 && flat.stats.seen === 900);
const rad = viewshed(grid(60, 60, () => 2), { x: 1030, y: 2030 }, { radius: 10 });
check('viewshed: the radius limits it to a circle (area ≈ π r²)', Math.abs(rad.stats.areaSeen - Math.PI * 100) < 12 && Number.isNaN(at(rad, 1050, 2030)) && rad.stats.radius === 10, rad.stats.areaSeen);
// a hill: from the top you see all of a cone; from the foot you do not see the far side
const hill = grid(61, 61, (x, y) => Math.max(0, 20 - Math.hypot(x - 1030.5, y - 2030.5)));
const top = viewshed(hill, { x: 1030.5, y: 2030.5 }, { eye: 1.6 }), foot = viewshed(hill, { x: 1005.5, y: 2030.5 }, { eye: 1.6 });
check('viewshed: from the top of a cone everything is seen', top.stats.hidden === 0, top.stats.hidden);
check('viewshed: from the foot the far side is hidden, the near side seen', at(foot, 1050.5, 2030.5) === 0 && at(foot, 1020.5, 2030.5) === 1 && foot.stats.hidden > 300, foot.stats.hidden);
check('viewshed: agrees with single sight lines', [[1050.5, 2030.5], [1020.5, 2030.5], [1030.5, 2050.5], [1042.5, 2012.5]].every(([x, y]) => (at(foot, x, y) === 1) === lineOfSight(hill, { x: 1005.5, y: 2030.5 }, { x, y }).visible));
// from 10 m up the wall's shadow is short: 3 m of wall at 15 m hides ground up to 15 × 10 / 7 = 21.4 m away, not beyond
const up = viewshed(wall, { ...A, z: 10 }, { eye: 0 });
check('viewshed: a viewpoint given with its own height uses it (short shadow behind the wall)', at(up, 1024.5, 2010.5) === 0 && at(up, 1030.5, 2010.5) === 1 && up.stats.hidden < vs.stats.hidden, up.stats.hidden);
// curvature: flat sea, eye 2 m: the horizon is at sqrt(2 R h / (1 - k)) ≈ 5.4 km
const horizon = Math.sqrt(2 * EARTH_R * 2 / (1 - REFRACTION));
const sea = grid(400, 3, () => 0, 25);       // 10 km of flat water in 25 m cells
const sA = { x: 1012.5, y: 2037.5 };
check('curvature: on only beyond 1 km unless asked', useCurvature('auto', 900) === false && useCurvature('auto', 1500) === true && useCurvature(false, 9e6) === false && useCurvature(true, 1) === true);
check('curvature: flat water is seen before the horizon and not after it', lineOfSight(sea, sA, { x: 1012.5 + horizon - 400, y: 2037.5 }, { eye: 2 }).visible && !lineOfSight(sea, sA, { x: 1012.5 + horizon + 600, y: 2037.5 }, { eye: 2 }).visible, Math.round(horizon));
check('curvature: switched off, flat water is seen to any distance', lineOfSight(sea, sA, { x: 1012.5 + 9000, y: 2037.5 }, { eye: 2, curvature: false }).visible);
// thinning
const big = grid(300, 300, (x, y) => x - 1000 + y - 2000), t3 = thin(big, 3);
check('thin: 3 × 3 cells become one, same extent, mean height', t3.width === 100 && t3.height === 100 && near(t3.bbox[2], 1300) && near(heightAt(t3, 1150, 2150), 300, 0.5));
const huge = { values: new Float32Array(1200 * 1200).fill(1), width: 1200, height: 1200, bbox: [0, 0, 1200, 1200] };
const hv = viewshed(huge, { x: 600, y: 600 }, { radius: 30 });
check('viewshed: a small radius on a large grid is not thinned', hv.stats.thinned === 1 && hv.width === 1200);
check('viewshed: a grid larger than the limit would be thinned (factor)', Math.ceil(Math.sqrt(1200 * 1200 / MAX_CELLS)) === 2);
console.log(`${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
