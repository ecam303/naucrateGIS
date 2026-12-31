// v0.9.19: raster to polygons, the field calculator and raster statistics.
import { polygonizeClasses, breaksFrom } from '../app/js/polygonize.js';
import { parseExpression, fieldCalculate, evaluateFor } from '../app/js/fieldcalc.js';
import { rasterStats, rasterInfoHTML } from '../app/js/rasterinfo.js';
let ok = 0, bad = 0; const check = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
// ---- polygonize
const W = 8, H = 6, v = new Float32Array(W * H).fill(0);
for (let j = 1; j < 5; j++) for (let i = 1; i < 5; i++) v[j * W + i] = 10; v[2 * W + 2] = 0; v[3 * W + 3] = 0; v[0 * W + 7] = 10; v[1 * W + 6] = 10;
const dem = { kind: 'dem', values: v, width: W, height: H, bbox: [100, 200, 108, 206] };
const r = polygonizeClasses(dem, { breaks: [5] });
check('every cell ends up in exactly one polygon (area is conserved)', Math.abs(r.features.reduce((s, f) => s + f.properties.area_m2, 0) - W * H) < 1e-9);
const big = r.features.find(f => f.properties.class === 2 && f.properties.cells === 14);
check('the high block has its two diagonal low cells as two separate holes', big && big.geometry.coordinates.length === 3 && big.geometry.coordinates.slice(1).every(h => h.length === 5));
check('cells touching only at a corner stay separate patches', r.patches === 6 && r.features.filter(f => f.properties.cells === 1).length === 4);
check('class, range and mean height are filled in', big.properties.lo === 5 && big.properties.hi === null && big.properties.mean_z === 10);
check('coordinates are in the DEM\'s map units', big.geometry.coordinates[0].every(([x, y]) => x >= 100 && x <= 108 && y >= 200 && y <= 206));
check('the outer ring is counter-clockwise, as GeoJSON wants', (() => { const ring = big.geometry.coordinates[0]; let s = 0; for (let i = 0; i + 1 < ring.length; i++) s += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]; return s > 0; })());
check('a minimum patch size leaves small patches out', polygonizeClasses(dem, { breaks: [5], minCells: 2 }).kept === 2);
check('one interval makes classes from the lowest height', JSON.stringify(breaksFrom(dem, '4')) === '[4,8]' && JSON.stringify(breaksFrom(dem, '2, 5')) === '[2,5]');
let msg = ''; try { breaksFrom(dem, 'abc'); } catch (e) { msg = e.message; }
check('a bad interval is explained', /one interval/.test(msg));
// ---- field calculator
const feats = [{ type: 'Feature', properties: { Weight_g: '12.5', Count: 3, Fabric: 'Coarse', Date: '2025-07-03' }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [4, 0], [4, 3], [0, 3], [0, 0]]] } },
  { type: 'Feature', properties: { Weight_g: '', Count: 2, Fabric: 'Fine' }, geometry: { type: 'Point', coordinates: [5, 6, 7] } }];
const calc = (e) => fieldCalculate(feats, 'x', e).out.map(f => f.properties.x);
check('arithmetic, with text numbers read as numbers and empty cells as null', JSON.stringify(calc('[Weight_g] / [Count]')) === '[4.166666667,null]');
check('precedence: 2+3*4^2 = 50 and -2^2 = -4', calc('2+3*4^2')[0] === 50 && calc('-2^2')[0] === -4);
check('if / text join / upper', JSON.stringify(calc('if([Count] > 2, "many", "few")')) === '["many","few"]' && calc('upper([Fabric]) & "-" & [Count]')[0] === 'COARSE-3');
check('shape values: $area, $z, $type', calc('$area')[0] === 12 && calc('$z')[1] === 7 && calc('$type')[1] === 'point');
check('a column some shapes lack is empty there, not an error', JSON.stringify(calc('year([Date])')) === '[2025,null]');
check('round, coalesce, and/or/not', calc('round(10/3, 2)')[0] === 3.33 && calc('coalesce([Weight_g], 0)')[1] === 0 && calc('not [Count] = 3 or [Fabric] = "Fine"')[1] === true);
const fails = (e) => { try { parseExpression(e); fieldCalculate(feats, 'x', e); return ''; } catch (err) { return err.message; } };
check('an unknown column is named', /There is no column "Nope"/.test(fails('[Nope] + 1')));
check('nothing outside the list can run (eval, constructor, process)', /Unknown function/.test(fails('eval(1)')) && fails('constructor') !== '' && fails('process.exit()') !== '' && fails('this.constructor') !== '');
check('syntax errors are explained', /ends too early/.test(fails('1 +')) && /missing its/.test(fails('(1')) && /closing quote/.test(fails('"abc')));
check('divide by zero gives empty, not Infinity', calc('1/0')[0] === null);
check('a column name starting with _ is refused', /underscore/.test((() => { try { fieldCalculate(feats, '_hidden', '1'); } catch (e) { return e.message; } return ''; })()));
check('the original features are not changed', feats[0].properties.x === undefined);
// ---- raster info
const st = rasterStats({ kind: 'dem', values: Float32Array.from([1, 2, 3, 4, NaN, NaN, 5, 6]), width: 4, height: 2, bbox: [0, 0, 8, 4] });
check('DEM numbers: min, max, mean, no-data share', st.min === 1 && st.max === 6 && Math.abs(st.mean - 3.5) < 1e-9 && st.nodata === 2 && Math.abs(st.nodataPct - 25) < 1e-9);
check('cell size and area', st.cellX === 2 && st.cellY === 2 && st.areaM2 === 32);
check('the histogram counts every valid cell', st.hist.reduce((a, b) => a + b, 0) === 6);
const html = rasterInfoHTML({ name: 'x.tif' }, { kind: 'dem', values: Float32Array.from([1, 2, 3, 4]), width: 2, height: 2, bbox: [0, 0, 2, 2], epsg: 32635 });
check('the panel has a table, a histogram picture and the plain-words note', /<table/.test(html) && /<svg/.test(html) && /EPSG:32635/.test(html) && /The bars show/.test(html));
const img = rasterStats({ kind: 'image', rgba: new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 0, 10, 10, 10, 255]), width: 2, height: 2, bbox: [0, 0, 2, 2] });
check('picture numbers: transparent share', img.kind === 'image' && img.transparentPct === 25 && img.valid === 3);
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
