// SPDX-License-Identifier: GPL-3.0-or-later
// Measuring a wall's thickness from the model (wallmeasure.js) on made-up walls whose thickness is known.
import { measureThickness } from '../app/js/wallmeasure.js';
let pass = 0, fail = 0;
const check = (n, c, i = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i !== '' ? `  [${i}]` : '')); };
// a surface sampled every 2 cm: ground at z = 10, a wall `w` thick and `h` high whose middle follows f(x) (y of the centre line)
const cloud = (w, h, f = () => 0, { x0 = 0, x1 = 6, gap = null, noise = 0 } = {}) => { const out = []; let s = 1;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
  for (let x = x0; x <= x1; x += 0.02) for (let y = -2; y <= 2; y += 0.02) { const on = Math.abs(y - f(x)) <= w / 2 && !(gap && x > gap[0] && x < gap[1]); out.push([x, y, 10 + (on ? h : 0) + noise * rnd()]); }
  return out; };
const line = (f = () => 0, top = 10.8, xs = [0.2, 2, 4, 5.8]) => xs.map(x => [x, f(x), top]);
let m = measureThickness(line(), cloud(0.6, 0.8));
check('a straight wall 0.60 m thick reads 0.60 m (within one 2.5 cm step)', m && Math.abs(m.width - 0.6) <= 0.03, JSON.stringify(m));
check('every station agreed, and the range is tight', m.stations === m.of && m.hi - m.lo <= 0.06);
m = measureThickness(line(() => 0, 10.5), cloud(1.1, 0.5));
check('a wall 1.10 m thick', m && Math.abs(m.width - 1.1) <= 0.03, m?.width);
m = measureThickness(line(() => 0.12), cloud(0.6, 0.8));
check('clicked 12 cm off the middle: the thickness is still right and the shift is reported', m && Math.abs(m.width - 0.6) <= 0.03 && Math.abs(Math.abs(m.shift) - 0.12) <= 0.03, JSON.stringify(m));
m = measureThickness(line(), cloud(0.6, 0.8, () => 0, { noise: 0.04 }));
check('a rough surface (±2 cm) changes little', m && Math.abs(m.width - 0.6) <= 0.06, m?.width);
m = measureThickness(line(), cloud(0.6, 0.8, () => 0, { gap: [2.2, 3.4] }));
check('a robbed stretch does not pull the answer (median of the stations)', m && Math.abs(m.width - 0.6) <= 0.03 && m.stations < m.of, JSON.stringify(m));
const bend = (x) => 0.15 * Math.sin(x);
m = measureThickness([0.2, 1, 2, 3, 4, 5, 5.8].map(x => [x, bend(x), 10.8]), cloud(0.5, 0.8, bend));
check('a wall that wanders, clicked along its middle', m && Math.abs(m.width - 0.5) <= 0.06, m?.width);
m = measureThickness(line(() => 0, 10.12), cloud(0.6, 0.12));
check('a footing only 12 cm high is still read', m && Math.abs(m.width - 0.6) <= 0.03 && m.drop <= 0.06, JSON.stringify(m));
check('flat ground: no thickness (nothing stands clear)', measureThickness(line(() => 0, 10), cloud(0.6, 0)) === null);
check('a wall wider than the reach on both sides: not measured', measureThickness(line(), cloud(3.6, 0.8)) === null);
check('too few points or no model: not measured', measureThickness([[0, 0, 1]], cloud(0.6, 0.8)) === null && measureThickness(line(), []) === null);
const slope = [[0.2, 0, 10.8], [5.8, 0, 11.36]];           // top rising 10 cm a metre on ground rising the same
const sc = cloud(0.6, 0.8).map(p => [p[0], p[1], p[2] + 0.1 * (p[0] - 0.2)]);
m = measureThickness(slope, sc);
check('a wall on sloping ground (heights are taken relative to the clicked top)', m && Math.abs(m.width - 0.6) <= 0.03, m?.width);
console.log(`${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
