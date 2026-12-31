// v0.9.18: snapping a cut point to polygon outlines (app/js/snap.js) on shapes whose answer is known.
import { snapToSegments as snap, screenSegments } from '../app/js/snap.js';
let ok = 0, bad = 0;
const check = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
// a 100 x 100 square with corners (0,0) (100,0) (100,100) (0,100), as four segments
const sq = Float64Array.from([0, 0, 100, 0, 100, 0, 100, 100, 100, 100, 0, 100, 0, 100, 0, 0]);
let r = snap(52, 6, sq, 10);
check('6 px above the middle of the bottom edge snaps onto the edge', r && r.kind === 'edge' && Math.abs(r.x - 52) < 1e-9 && r.y === 0, JSON.stringify(r));
r = snap(5, 4, sq, 10);
check('near a corner the corner wins, although the edge is closer', r && r.kind === 'vertex' && r.x === 0 && r.y === 0, JSON.stringify(r));
r = snap(50, 30, sq, 10);
check('30 px from every edge: nothing to snap to', r === null, JSON.stringify(r));
r = snap(103, 50, sq, 10);
check('outside the square the right edge is found too', r && r.kind === 'edge' && r.x === 100 && r.y === 50, JSON.stringify(r));
r = snap(50, 8, sq, 5);
check('the radius is respected (8 px away, radius 5)', r === null);
// a segment of zero length does not break it
r = snap(1, 1, Float64Array.from([0, 0, 0, 0]), 5);
check('a zero-length segment acts as a corner', r && r.kind === 'vertex' && r.x === 0 && r.y === 0, JSON.stringify(r));
// ends behind the camera (NaN) are skipped, the others still work
const withNaN = Float64Array.from([NaN, NaN, NaN, NaN, 0, 0, 100, 0]);
r = snap(40, 3, withNaN, 10);
check('segments with an end behind the camera are ignored', r && r.kind === 'edge' && r.y === 0, JSON.stringify(r));
// projection helper: a simple orthographic "camera" that drops z
const pos = [0, 0, 5, 10, 0, 5, 10, 0, 9, 10, 10, 9];            // two segments
const s = screenSegments(pos, (x, y) => [x * 2, y * 2]);
check('world segments become screen segments', s.join() === [0, 0, 20, 0, 20, 0, 20, 20].join(), s.join());
const s2 = screenSegments(pos, (x, y, z) => z > 7 ? null : [x, y]);
check('a segment with an end the camera cannot see is marked unusable', Number.isNaN(s2[4]) && !Number.isNaN(s2[0]), s2.join());
// many segments: the nearest one is chosen
const many = []; for (let i = 0; i < 2000; i++) many.push(i, 0, i + 1, 0);
r = snap(1000.4, 3, Float64Array.from(many), 10);
check('with 2000 segments the nearest point is found', r && Math.abs(r.x - 1000) < 1 && r.y === 0, JSON.stringify(r));
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
