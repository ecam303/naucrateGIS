// SPDX-License-Identifier: GPL-3.0-or-later
// Local grids: the calculations of app/js/localgrid.js, with answers known in advance (no browser).
import { newGrid, solveGrid, solveHorizontal, solveVertical, toWorld, toLocal, gridBearing, localXY, unitFactor, describeGrid } from '../app/js/localgrid.js';
let ok = 0, bad = 0; const t = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

// a baseline of 10 m that runs 30 degrees east of north from A = (500000, 4200000); positive offsets to the LEFT
const th = 30 * Math.PI / 180, E0 = 500000, N0 = 4200000;
const truth = (a, o) => [E0 + a * Math.sin(th) - o * Math.cos(th), N0 + a * Math.cos(th) + o * Math.sin(th)];
const grid = (controls, extra = {}) => ({ ...newGrid('Test'), setup: 'points', controls: controls.map(([a, o, label]) => { const [E, N] = truth(a, o); return { label, a, o, E, N }; }), ...extra });

// 1. two exact points recover the rotation, scale and any other point
let g = grid([[0, 0, 'A'], [10, 0, 'B']]);
let r = solveHorizontal(g);
t('two points: placed', r.placed && r.quality === 'checked', r.quality);
t('two points: rotation is the bearing turned to maths angle (60 degrees)', near(r.rotation, 60, 1e-6), r.rotation);
t('two points: scale 1', near(r.scale, 1, 1e-9), r.scale);
let w = toWorld(g, { a: 4, o: 1.5, z: 2 }), [e4, n4] = truth(4, 1.5);
t('a new point is placed where it should be', near(w.E, e4, 1e-6) && near(w.N, n4, 1e-6), `${w.E} ${w.N}`);
t('heights stay relative without benchmarks', near(w.Z, 2) && !w.zPlaced && w.vQuality === 'none');
const back = toLocal(g, { E: w.E, N: w.N, Z: w.Z });
t('toLocal reverses toWorld', near(back.a, 4, 1e-6) && near(back.o, 1.5, 1e-6) && near(back.z, 2, 1e-9), JSON.stringify(back));

// 2. noisy points show up as an error and can fail the tolerance
g = grid([[0, 0, 'A'], [10, 0, 'B'], [10, 6, 'C'], [0, 6, 'D']]);
g.controls[2].E += 0.12; g.controls[0].N -= 0.10;
r = solveHorizontal(g);
t('noise gives a typical error between 2 and 15 cm', r.rmse > 0.02 && r.rmse < 0.15, r.rmse);
t('error larger than a 5 cm tolerance is flagged doubtful', r.quality === 'doubtful', r.quality);
g.tolerance = 0.2; r = solveHorizontal(g);
t('the same data passes a 20 cm tolerance', r.quality === 'checked', r.quality);
t('a residual is given for each point', r.residuals.length === 4 && r.residuals.every(x => Number.isFinite(x.err)));

// 3. mirrored offsets are detected with three or more points
g = grid([[0, 0, 'A'], [10, 0, 'B'], [3, 4, 'C'], [8, -2, 'D']]);
g.hand = 'right';                                      // wrong: the data was made with positive offsets to the left
r = solveHorizontal(g);
t('mirror test warns when the other side fits much better', r.warnings.some(x => /other side/.test(x)), r.warnings.join(' | '));
g.hand = 'left'; r = solveHorizontal(g);
t('no mirror warning when the side is right', !r.warnings.some(x => /other side/.test(x)));

// 4. one point and a bearing: due east, offsets to the left go north, to the right south
let b = { ...newGrid('B'), setup: 'bearing', bearing: { a: 0, o: 0, E: 1000, N: 2000, deg: 90, kind: 'grid', declination: 0, convergence: 0, source: 'compass' } };
let p = toWorld(b, { a: 5, o: 2 });
t('bearing east: along goes east, left offset goes north', near(p.E, 1005) && near(p.N, 2002), `${p.E} ${p.N}`);
t('bearing: measured, no check', solveHorizontal(b).quality === 'measured');
b.hand = 'right'; p = toWorld(b, { a: 5, o: 2 });
t('bearing east with offsets to the right: south', near(p.E, 1005) && near(p.N, 1998), `${p.E} ${p.N}`);
t('bearing from a point that is not the origin', (() => { const q = { ...b, hand: 'left', bearing: { ...b.bearing, a: 3, o: 1 } }; const x = toWorld(q, { a: 3, o: 1 }); return near(x.E, 1000) && near(x.N, 2000); })());
t('magnetic bearing: 80 + declination 10 = grid 90', near(gridBearing({ deg: 80, kind: 'magnetic', declination: 10, convergence: 0 }), 90));
t('true bearing: 91 − convergence 1 = grid 90', near(gridBearing({ deg: 91, kind: 'true', convergence: 1 }), 90));

// 5. shift only is labelled as an assumption
const s = { ...newGrid('S'), setup: 'shift', controls: [{ a: 2, o: 1, E: 102, N: 201 }] };
p = toWorld(s, { a: 5, o: 4 });
t('shift only moves without turning', near(p.E, 105) && near(p.N, 204), `${p.E} ${p.N}`);
t('shift only is assumed', solveHorizontal(s).quality === 'assumed');

// 6. not placed keeps the local numbers and says so
const none = newGrid('N'); p = toWorld(none, { a: 3, o: 1, z: 4 });
t('not placed: E and N are empty, level is kept', !Number.isFinite(p.E) && near(p.Z, 4) && !p.placed);
t('not placed is described as such', /Not placed/.test(describeGrid({ result: solveGrid(none) })));

// 7. fixed scale: the tape is trusted, so scale is 1, and the scale the points imply is still shown
g = grid([[0, 0, 'A'], [10, 0, 'B']]); g.controls[1].E = E0 + 10.1 * Math.sin(th); g.controls[1].N = N0 + 10.1 * Math.cos(th);
r = solveHorizontal(g);
t('fitted scale picks up a 1% stretch', near(r.scale, 1.01, 1e-6) && r.warnings.some(x => /scale/.test(x)), r.scale);
t('two points with a 10 cm length difference are doubtful, not checked, even with a fitted scale', r.quality === 'doubtful', r.quality);
g.fixScale = true; r = solveHorizontal(g);
t('fixed scale stays at 1 and reports the implied scale', near(r.scale, 1) && near(r.impliedScale, 1.01, 1e-6), `${r.scale} ${r.impliedScale}`);
t('a 10 cm length difference over 10 m is doubtful at 5 cm tolerance', r.quality === 'doubtful', r.quality);

// 8. weak geometry
g = grid([[0, 0], [0.4, 0]]);
t('points under a metre apart give a warning', solveHorizontal(g).warnings.some(x => /apart/.test(x)));
t('one point cannot be linked by points', !!solveHorizontal({ ...grid([[0, 0]]) }).error);

// 9. units: centimetres and feet become metres
const cm = { ...newGrid('cm'), units: 'cm', setup: 'shift', controls: [{ a: 0, o: 0, E: 100, N: 100 }] };
p = toWorld(cm, { a: 250, o: 50 }); t('centimetres to metres', near(p.E, 102.5) && near(p.N, 100.5), `${p.E} ${p.N}`);
const ft = { ...newGrid('ft'), units: 'ft', setup: 'shift', controls: [{ a: 0, o: 0, E: 0, N: 0 }] };
p = toWorld(ft, { a: 10, o: 0 }); t('feet to metres', near(p.E, 3.048), p.E);
t('unitFactor', unitFactor('m') === 1 && unitFactor('cm') === 0.01 && near(unitFactor('ft'), 0.3048));
t('left and right hand frames', localXY({ units: 'm', hand: 'left' }, 2, 1)[1] === 1 && localXY({ units: 'm', hand: 'right' }, 2, 1)[1] === -1);

// 10. heights
const v = (mode, extra) => ({ ...newGrid('V'), vertical: { mode, benchmarks: [], dz: NaN, ...extra } });
let hv = solveVertical(v('benchmarks', { benchmarks: [{ z: 10, Z: 112.34 }, { z: 9.5, Z: 111.84 }] }));
t('two benchmarks: offset is the mean difference, checked', near(hv.dz, 102.34, 1e-9) && hv.quality === 'checked' && near(hv.spread, 0, 1e-9), `${hv.dz} ${hv.quality}`);
hv = solveVertical(v('benchmarks', { benchmarks: [{ z: 10, Z: 112.34 }, { z: 9.5, Z: 111.9 }] }));
t('benchmarks that disagree by 6 cm are doubtful at 5 cm', hv.quality === 'doubtful' && near(hv.spread, 0.06, 1e-9), `${hv.quality} ${hv.spread}`);
hv = solveVertical(v('benchmarks', { benchmarks: [{ z: 10, Z: 112 }] }));
t('one benchmark: measured, not checked', hv.quality === 'measured' && near(hv.dz, 102));
hv = solveVertical(v('geoid', { dz: 28.5 })); t('geoid undulation 28.5 m lowers ellipsoidal heights by 28.5', near(hv.dz, -28.5) && hv.quality === 'measured');
hv = solveVertical(v('none')); t('no heights: relative', !hv.placed && hv.quality === 'none');
hv = solveVertical({ ...v('benchmarks', { benchmarks: [{ z: 1000, Z: 12.5 }] }), units: 'cm' });
t('benchmark levels in centimetres', near(hv.dz, 12.5 - 10, 1e-9), hv.dz);
const gz = { ...grid([[0, 0], [10, 0]]), vertical: { mode: 'benchmarks', benchmarks: [{ z: 10, Z: 112.34 }] } };
w = toWorld(gz, { a: 1, o: 0, z: 9.5 }); t('a level is moved by the offset', near(w.Z, 111.84) && w.zPlaced, w.Z);

// 11. the whole result
const res = solveGrid(gz);
t('solveGrid gives both links and a quality for each', res.ok && res.quality.h === 'checked' && res.quality.v === 'measured', JSON.stringify(res.quality));
t('describeGrid is one readable line', /Measured and checked/.test(describeGrid({ result: res })) && /heights measured/.test(describeGrid({ result: res })), describeGrid({ result: res }));

console.log(`${ok}/${ok + bad}`); process.exit(bad ? 1 : 0);
