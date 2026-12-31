// SPDX-License-Identifier: GPL-3.0-or-later
// Merge layers and spatial join (app/js/geotools.js).
import { mergeFeatures, spatialJoin } from '../app/js/geotools.js';
let pass = 0, fail = 0;
const check = (n, c, i = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i !== '' ? `  [${i}]` : '')); };
const pt = (x, y, p) => ({ type: 'Feature', properties: p, geometry: { type: 'Point', coordinates: [x, y] } });
const sq = (x0, y0, s, p) => ({ type: 'Feature', properties: p, geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s], [x0, y0]]] } });
const A = [pt(1, 1, { find: 'a1', kind: 'pot' }), pt(2, 2, { find: 'a2', kind: 'bone', _fid: 2 })], B = [pt(5, 5, { find: 'b1', weight: 12 })];
const m = mergeFeatures(A, B, 'Old finds', 'New finds');
check('merge: every shape of both layers', m.features.length === 3 && m.counts.join() === '2,1');
check('merge: all columns of both, plus "layer"; hidden columns left out', m.fields.join() === 'find,kind,weight,layer', m.fields.join());
check('merge: a column one layer lacks is empty, not missing', m.features[0].properties.weight === '' && m.features[2].properties.kind === '' && m.features[2].properties.weight === 12);
check('merge: each shape says which layer it came from', m.features.map(f => f.properties.layer).join() === 'Old finds,Old finds,New finds');
check('merge: the originals are not changed', !('layer' in A[0].properties));
let e = ''; try { mergeFeatures(A, [sq(0, 0, 1, {})]); } catch (x) { e = x.message; }
check('merge: points with polygons is refused, with the reason', /different kinds of shape \(points and polygons\)/.test(e), e);
// spatial join
const rooms = [sq(0, 0, 10, { room: 'Building', phase: 'B', find: 'x' }), sq(2, 2, 3, { room: 'Hearth room', phase: 'C' }), sq(20, 20, 5, { room: 'Yard', phase: 'A' })];
const finds = [pt(1, 1, { find: 'f1' }), pt(3, 3, { find: 'f2' }), pt(22, 22, { find: 'f3' }), pt(50, 50, { find: 'f4' })];
const j = spatialJoin(finds, rooms);
const P = j.features.map(f => f.properties);
check('join: a point takes the columns of its polygon', P[0].room === 'Building' && P[0].phase === 'B' && P[2].room === 'Yard');
check('join: in overlapping polygons the smallest wins, and the count is kept', P[1].room === 'Hearth room' && P[1].n_polygons === 2 && P[0].n_polygons === 1);
check('join: a shape in no polygon is kept, with empty columns', P[3].room === '' && P[3].n_polygons === 0 && j.features.length === 4);
check('join: a column name both have is prefixed on the polygon side, the own value kept', P[0].find === 'f1' && P[0].j_find === 'x' && j.added.includes('j_find') && j.added.includes('n_polygons'), j.added.join());
check('join: counts of matched, unmatched and several', j.stats.matched === 3 && j.stats.unmatched === 1 && j.stats.several === 1);
// a C-shaped polygon whose centroid falls outside itself must still be joined by a point inside it
const C = { type: 'Feature', properties: { name: 'C' }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 2], [2, 2], [2, 8], [10, 8], [10, 10], [0, 10], [0, 0]]] } };
const jc = spatialJoin([C], [sq(-1, -1, 12, { zone: 'all' }), sq(4, 3, 4, { zone: 'the hollow' })]);
check('join: a polygon is placed by a point inside it, not by a centre that falls in its hollow', jc.features[0].properties.zone === 'all', jc.features[0].properties.zone);
const line = { type: 'Feature', properties: { id: 1 }, geometry: { type: 'LineString', coordinates: [[21, 21], [24, 24]] } };
check('join: a line is placed by its centre', spatialJoin([line], rooms).features[0].properties.room === 'Yard');
e = ''; try { spatialJoin(finds, finds); } catch (x) { e = x.message; }
check('join: a second layer without polygons is refused', /no polygons/.test(e), e);
console.log(`${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
