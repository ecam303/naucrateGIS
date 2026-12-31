// v0.9.19: mosaic / resample / clip-picture raster tools (pure functions in geotools.js).
import * as G from '../app/js/geotools.js';
let ok = 0, bad = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('PASS ' + n); } else { bad++; console.log('FAIL ' + n + (i ? `  [${i}]` : '')); } };
const dem = (w, h, bbox, f) => { const v = new Float32Array(w * h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) v[j * w + i] = f(i, j); return G.makeDem(v, w, h, bbox); };
const img = (w, h, bbox, rgb, a = 255) => { const p = new Uint8ClampedArray(w * h * 4); for (let k = 0; k < w * h; k++) { p.set([...rgb, a], k * 4); } return { kind: 'image', rgba: p, width: w, height: h, bbox, notes: [] }; };

// ---- mosaic: two DEMs side by side, 1 m cells, A = 10 (x 0-4), B = 20 (x 4-8), overlap 3-4 taken from A
const A = dem(4, 4, [0, 0, 4, 4], () => 10), B = dem(5, 4, [3, 0, 8, 4], () => 20);
const M = G.mosaicRasters([A, B]);
check('mosaic: grid covers both (8 × 4)', M.width === 8 && M.height === 4 && M.bbox.join() === '0,0,8,4', M.width + 'x' + M.height);
check('mosaic: A where only A, B where only B', M.values[0] === 10 && M.values[7] === 20);
check('mosaic: the first raster wins in the overlap (x 3-4)', M.values[3] === 10 && M.values[4] === 20);
const A2 = dem(4, 4, [0, 0, 4, 4], (i) => (i === 3 ? NaN : 10));
check('mosaic: a gap in the first is filled from the next', G.mosaicRasters([A2, B]).values[3] === 20);
check('mosaic: min/max updated', M.min === 10 && M.max === 20);
let err = ''; try { G.mosaicRasters([A, img(2, 2, [0, 0, 2, 2], [1, 2, 3])]); } catch (e) { err = e.message; }
check('mosaic: DEM + picture refused with the reason', /cannot be merged/.test(err), err);
err = ''; try { G.mosaicRasters([A]); } catch (e) { err = e.message; }
check('mosaic: needs two', /at least two/.test(err));
const big1 = dem(2, 2, [0, 0, 100000, 100], () => 1), big2 = dem(2, 2, [100000, 0, 200000, 100], () => 2);
const MB = G.mosaicRasters([big1, big2], { cell: 1 });
check('mosaic: a huge grid is capped at 4096 with a note', Math.max(MB.width, MB.height) <= 4096 && MB.notes.some(n => /raised/.test(n)), MB.width + 'x' + MB.height);
const P1 = img(2, 2, [0, 0, 2, 2], [255, 0, 0]), P2 = img(2, 2, [2, 0, 4, 2], [0, 0, 255]);
const MP = G.mosaicRasters([P1, P2]);
check('mosaic: pictures keep their colours', MP.width === 4 && MP.rgba[0] === 255 && MP.rgba[2] === 0 && MP.rgba[(3) * 4 + 2] === 255 && MP.rgba[3] === 255);

// ---- resample
const R = dem(4, 4, [0, 0, 4, 4], (i, j) => i + j * 10);              // 1 m cells
const half = G.resampleRaster(R, { cell: 2, method: 'average' });
check('resample average: 2 × 2 grid, each the mean of 4 cells', half.width === 2 && half.height === 2 && Math.abs(half.values[0] - (0 + 1 + 10 + 11) / 4) < 1e-6, [...half.values].join());
const near = G.resampleRaster(R, { cell: 2, method: 'nearest' });
check('resample nearest: real values only', [...near.values].every(v => [...R.values].includes(v)));
const up = G.resampleRaster(R, { cell: 0.5, method: 'bilinear' });
check('resample bilinear: finer grid (8 × 8), values inside the range', up.width === 8 && up.min >= R.min - 1e-6 && up.max <= R.max + 1e-6);
const holes = dem(4, 4, [0, 0, 4, 4], (i, j) => (i < 2 && j < 2 ? NaN : 5));
const hm = G.resampleRaster(holes, { cell: 2, method: 'average' });
check('resample average: no-data cells are not counted (top-left stays empty, the others are 5)', Number.isNaN(hm.values[0]) && hm.values[1] === 5 && hm.values[3] === 5, [...hm.values].join());
err = ''; try { G.resampleRaster(R, { cell: 0 }); } catch (e) { err = e.message; }
check('resample: a zero cell is refused', /more than 0/.test(err));
err = ''; try { G.resampleRaster(big1, { cell: 1 }); } catch (e) { err = e.message; }
check('resample: a huge result is refused with the reason', /more than 4096/.test(err), err);
const pic = G.resampleRaster(img(4, 4, [0, 0, 4, 4], [100, 150, 200]), { cell: 2, method: 'average' });
check('resample a picture: colour kept', pic.rgba[0] === 100 && pic.rgba[1] === 150 && pic.rgba[2] === 200 && pic.rgba[3] === 255);

// ---- clip a picture
const sq = { geometry: { type: 'Polygon', coordinates: [[[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]]] } };
const C = G.clipImageToPolygons(img(4, 4, [0, 0, 4, 4], [9, 9, 9]), [sq]);
check('clip picture: cropped to the polygon (2 × 2) at the right place', C.width === 2 && C.height === 2 && C.bbox.join() === '1,1,3,3', C.bbox.join());
check('clip picture: kept pixels opaque', C.rgba[3] === 255);
const tri = { geometry: { type: 'Polygon', coordinates: [[[0, 0], [4, 0], [0, 4], [0, 0]]] } };
const CT = G.clipImageToPolygons(img(4, 4, [0, 0, 4, 4], [9, 9, 9]), [tri]);
const clear = [...Array(16).keys()].filter(k => CT.rgba[k * 4 + 3] === 0).length;
check('clip picture: outside a triangle is transparent', clear > 0 && clear < 16, String(clear));
err = ''; try { G.clipImageToPolygons(img(4, 4, [0, 0, 4, 4], [9, 9, 9]), [{ geometry: { type: 'Polygon', coordinates: [[[10, 10], [11, 10], [11, 11], [10, 10]]] } }]); } catch (e) { err = e.message; }
check('clip picture: a polygon elsewhere is refused', /do not overlap/.test(err), err);
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
