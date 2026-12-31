import { fitTransform, reduceLevel, baselinePoint, ringArea, surfaceFor, confidenceOf, parseDXF, joinLines, looksLikeLevel, levelValue } from '../app/js/plans.js';
let ok = 0, bad = 0; const t = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
// similarity: scale 0.02 m/px, rotated 30 degrees, moved
const rot = 30 * Math.PI / 180, s = 0.02, mk = (x, y) => ({ x, y, E: 500000 + s * (Math.cos(rot) * x - Math.sin(rot) * y), N: 4200000 + s * (Math.sin(rot) * x + Math.cos(rot) * y) });
const P = [mk(0, 0), mk(1000, 0), mk(1000, 800), mk(0, 800)];
const T = fitTransform(P);
t('similarity recovers scale', near(T.scale, 0.02), T.scale); t('similarity recovers rotation', near(T.rotationDeg, 30, 1e-6), T.rotationDeg);
t('similarity residuals are zero for exact points', T.rms < 1e-6, T.rms);
const [E, N] = T.apply(500, 400), q = mk(500, 400); t('apply maps a new point', near(E, q.E, 1e-6) && near(N, q.N, 1e-6));
const [bx, by] = T.inverse(q.E, q.N); t('inverse returns the plan point', near(bx, 500, 1e-6) && near(by, 400, 1e-6));
const noisy = P.map((p, i) => ({ ...p, E: p.E + (i % 2 ? 0.05 : -0.05) })); const Tn = fitTransform(noisy);
t('noise shows up as an rms', Tn.rms > 0.01 && Tn.rms < 0.1, Tn.rms);
t('fewer than 2 points gives nothing', fitTransform([P[0]]) === null);
// affine: stretched x
const aff = P.map(p => ({ x: p.x, y: p.y, E: 100 + 0.03 * p.x + 0.001 * p.y, N: 200 + 0.0 * p.x + 0.02 * p.y }));
const Ta = fitTransform(aff, 'affine'); const [ae, an] = Ta.apply(500, 400);
t('affine fits a stretched plan exactly', Ta.kind === 'affine' && Ta.rms < 1e-9 && near(ae, 100 + 15 + 0.4, 1e-6) && near(an, 208, 1e-6), `${Ta.rms}`);
const [ai, aj] = Ta.inverse(ae, an); t('affine inverse', near(ai, 500, 1e-6) && near(aj, 400, 1e-6));
t('similarity cannot fit the stretch (rms > 0)', fitTransform(aff).rms > 0.01);
// levels
t('instrument level: benchmark 12.000, BS 1.532, FS 2.114 -> 11.418', near(reduceLevel({ datum: 12, bs: 1.532, fs: 2.114 }), 11.418));
t('below datum: 15.000 - 0.62 = 14.38', near(reduceLevel({ mode: 'below', datum: 15, reading: 0.62 }), 14.38));
t('missing number gives NaN', Number.isNaN(reduceLevel({ datum: 12, bs: 1.5 })));
const bp = baselinePoint([0, 0], [10, 0], 4, 1.5); t('baseline along +x, offset left = +y', near(bp[0], 4) && near(bp[1], 1.5));
const bq = baselinePoint([0, 0], [0, 10], 4, 1.5); t('baseline along +y, offset left = -x', near(bq[0], -1.5) && near(bq[1], 4));
// surfaces
const ring = [[0, 0], [10, 0], [10, 10], [0, 10]]; t('area', near(ringArea(ring), 100));
t('no level inside', surfaceFor(ring, [{ x: 20, y: 20, z: 5 }]).method === 'none');
const one = surfaceFor(ring, [{ x: 5, y: 5, z: 7.2 }]); t('one level is flat', one.method === 'flat' && near(one.z, 7.2) && near(one.at(1, 1), 7.2));
const two = surfaceFor(ring, [{ x: 2, y: 2, z: 7 }, { x: 8, y: 8, z: 8 }]); t('two levels are the mean', two.method === 'flat' && near(two.z, 7.5));
const pl = (x, y) => 10 + 0.1 * x + 0.05 * y; const lv = [[1, 1], [9, 2], [5, 9], [2, 7]].map(([x, y]) => ({ x, y, z: pl(x, y) }));
const sp = surfaceFor(ring, lv); t('plane recovers an exact slope', sp.method === 'plane' && near(sp.at(3, 4), pl(3, 4), 1e-9) && near(sp.slopePct, Math.hypot(0.1, 0.05) * 100, 1e-6), `${sp.method} ${sp.slopePct}`);
t('plane falls towards the south-west here', sp.dirDeg > 180 && sp.dirDeg < 270, sp.dirDeg);
const line = surfaceFor(ring, [{ x: 1, y: 1, z: 1 }, { x: 2, y: 2, z: 2 }, { x: 3, y: 3, z: 3 }]); t('levels in a line fall back to flat', line.method.startsWith('flat'), line.method);
t('confidence text', confidenceOf('plane', 3).includes('3-4') && confidenceOf('flat', 1).includes('one level'));
// dxf
const dxf = ['0','SECTION','2','ENTITIES',
 '0','LWPOLYLINE','8','CTX','70','1','10','0','20','0','10','4','20','0','10','4','20','3','10','0','20','3',
 '0','LINE','8','WALL','10','0','20','0','11','5','21','0',
 '0','LINE','8','WALL','10','5','20','0','11','5','21','5',
 '0','LINE','8','WALL','10','5','20','5','11','0','21','0',
 '0','TEXT','8','LEVELS','10','1.5','20','1.5','1','12.345',
 '0','MTEXT','8','LEVELS','10','2','20','2','1','{\\fArial|b0;-0,87}',
 '0','POLYLINE','8','OLD','70','1','0','VERTEX','8','OLD','10','0','20','0','0','VERTEX','8','OLD','10','1','20','0','0','VERTEX','8','OLD','10','1','20','1','0','SEQEND','8','OLD',
 '0','ENDSEC','0','EOF'].join('\n');
const d = parseDXF(dxf);
t('dxf lwpolyline closed with 4 points', d.polys.some(p => p.layer === 'CTX' && p.closed && p.pts.length === 4));
t('dxf joins three lines into one closed triangle', d.polys.some(p => p.layer === 'WALL' && p.closed && p.pts.length === 3), JSON.stringify(d.polys.filter(p => p.layer === 'WALL')));
t('dxf old-style polyline', d.polys.some(p => p.layer === 'OLD' && p.closed && p.pts.length === 3));
t('dxf texts with position', d.texts.some(x => x.text === '12.345' && x.x === 1.5 && x.y === 1.5) && d.texts.some(x => x.text === '-0,87'), JSON.stringify(d.texts));
t('dxf layers counted', d.layers.LEVELS.texts === 2 && d.layers.CTX.closed === 1);
t('level-looking text', looksLikeLevel('12.345') && looksLikeLevel('-0,87') && !looksLikeLevel('A12') && !looksLikeLevel('1234'));
t('level value reads a comma and a minus sign', near(levelValue('-0,87'), -0.87) && near(levelValue('−1.5'), -1.5));
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
