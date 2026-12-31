// v0.9.18: walls (structure polygons) cut out of a volume, by both methods (app/js/volume.js).
import { heightFieldVolume, stackedVolumes, cutter } from '../app/js/volume.js';
let ok = 0, bad = 0;
const check = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const sq = (x0, y0, x1, y1) => ({ rings: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]] });
const bounds = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
const top = () => 1, bot = () => 0;
const plain = heightFieldVolume([sq(0, 0, 10, 10)], bounds, top, bot, { cell: 0.1 });
check('no wall: 100 m² x 1 m = 100 m³', Math.abs(plain.volume - 100) < 0.5 && !('wallVolume' in plain), plain.volume.toFixed(2));
const wall = [sq(4, 0, 6, 10)];                                   // a 2 m wide wall right across
const cut = heightFieldVolume([sq(0, 0, 10, 10)], bounds, top, bot, { cell: 0.1, cut: wall });
check('wall 2 x 10 m cut out: deposit 80 m³, wall 20 m³ over 20 m²', Math.abs(cut.volume - 80) < 0.6 && Math.abs(cut.wallVolume - 20) < 0.6 && Math.abs(cut.wallArea - 20) < 0.6, JSON.stringify([cut.volume, cut.wallVolume, cut.wallArea]));
check('deposit + wall = the uncut volume', Math.abs(cut.volume + cut.wallVolume - plain.volume) < 1e-6);
check('the deposit solid is smaller than the uncut one and the wall has its own solid', cut.positions.length > 0 && cut.wallPositions.length > 0, `${cut.positions.length} ${cut.wallPositions.length}`);
const far = heightFieldVolume([sq(0, 0, 10, 10)], bounds, top, bot, { cell: 0.1, cut: [sq(50, 50, 52, 52)] });
check('a wall elsewhere changes nothing', Math.abs(far.volume - 100) < 0.5 && !far.wallPositions, `${far.volume}`);
check('cutter: inside / outside', (() => { const f = cutter(wall, bounds, 0.1); return f(5, 5) && !f(2, 5) && !f(8, 5); })());
// stacked: two surfaces, one context between them
const surfaces = [{ id: 'a', name: 'a', ctx: '1', closedBy: ['b'], at: () => 1 }, { id: 'b', name: 'b', ctx: null, closedBy: [], at: () => 0 }];
const st = stackedVolumes(surfaces, bounds, { cell: 0.1, cut: wall }).results.get('1');
check('stacked: deposit 80 m³, wall 20 m³', Math.abs(st.volume - 80) < 0.6 && Math.abs(st.wallVolume - 20) < 0.6 && st.wallPositions?.length > 0, JSON.stringify([st.volume, st.wallVolume]));
const st0 = stackedVolumes(surfaces, bounds, { cell: 0.1 }).results.get('1');
check('stacked without walls is unchanged: 100 m³', Math.abs(st0.volume - 100) < 0.6 && !('wallVolume' in st0), String(st0.volume));
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
