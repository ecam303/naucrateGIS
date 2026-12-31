// 0.9.58: regional terrain from map tiles (app/js/terraintiles.js): the tile sums, on made-up tiles whose heights are known.
import { TERRAIN, MAX_TILES, MAX_CELLS, tileX, tileY, terrarium, tilesFor, zoomFor, pixelMetres, tileSampler, cellFor, gridFromSampler, lonLatBox, loadTerrain } from '../app/js/terraintiles.js';
let ok = 0, bad = 0;
const check = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
check('Terrarium decoding: sea level, 100.5 m, -10 m', terrarium(128, 0, 0) === 0 && terrarium(128, 100, 128) === 100.5 && terrarium(127, 246, 0) === -10);
check('tile numbers: the world is one tile at zoom 0, Greenwich / equator is the middle', tileX(0, 0) === 0.5 && Math.abs(tileY(0, 0) - 0.5) < 1e-12 && tileX(-180, 3) === 0 && tileX(180, 3) === 8);
// Dhaskalio, 25.6042 E 36.8876 N, lies in tile 12/2339/1595
check('Dhaskalio is in tile 12/2339/1595', Math.floor(tileX(25.6042, 12)) === 2339 && Math.floor(tileY(36.8876, 12)) === 1595, `${tileX(25.6042, 12)} ${tileY(36.8876, 12)}`);
const one = tilesFor({ w: 25.60, e: 25.61, s: 36.885, n: 36.89 });
check('a small box needs one tile', one.length === 1 && one[0].x === 2339 && one[0].y === 1595 && one[0].z === 12, JSON.stringify(one));
const many = tilesFor({ w: 25.4, e: 25.9, s: 36.7, n: 37.1 });
check('a 45 km box needs a block of tiles, each once', many.length === new Set(many.map(t => `${t.x}/${t.y}`)).size && many.length >= 30 && many.length <= 60, String(many.length));
// A made-up tile set: height = 10 * (world pixel column - c0) + (world pixel row - r0), so interpolation is exact on it.
const size = 8, z = 12, X0 = 2339, Y0 = 1595;
const mk = (X, Y) => { const data = new Uint8ClampedArray(size * size * 4); for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) { const h = 10 * ((X - X0) * size + i) + ((Y - Y0) * size + j), v = h + 32768, k = (j * size + i) * 4; data[k] = Math.floor(v / 256); data[k + 1] = Math.floor(v % 256); data[k + 2] = Math.round((v % 1) * 256); data[k + 3] = 255; } return { size, data }; };
const tiles = new Map([[`${X0}/${Y0}`, mk(X0, Y0)], [`${X0 + 1}/${Y0}`, mk(X0 + 1, Y0)]]);
const s = tileSampler(tiles, z);
const lonOf = (px) => (X0 * size + px) / (size * 2 ** z) * 360 - 180, latOf = (py) => { const n = Math.PI * (1 - 2 * (Y0 * size + py) / (size * 2 ** z)); return Math.atan(Math.sinh(n)) * 180 / Math.PI; };
check('at a pixel centre the height is that pixel', Math.abs(s(lonOf(2.5), latOf(3.5)) - 23) < 1e-6, String(s(lonOf(2.5), latOf(3.5))));
check('between pixels it is interpolated', Math.abs(s(lonOf(3), latOf(3.5)) - 28) < 1e-6 && Math.abs(s(lonOf(2.5), latOf(4)) - 23.5) < 1e-6, `${s(lonOf(3), latOf(3.5))} ${s(lonOf(2.5), latOf(4))}`);
check('across the seam of two tiles it carries on', Math.abs(s(lonOf(8), latOf(3.5)) - 78) < 1e-6, String(s(lonOf(8), latOf(3.5))));
check('where a tile is missing the height is not a number', Number.isNaN(s(lonOf(-5), latOf(3.5))));
// a grid from a sampler: project coordinates are "degrees x 1000" here, so the conversion is easy to follow
const g = gridFromSampler([0, 0, 40, 20], 10, (E, N) => [E / 1000, N / 1000], (lon, lat) => lon * 1000 + lat * 1000 * 100);
check('grid: 4 x 2 cells, row 0 in the north, each cell its centre height', g.width === 4 && g.height === 2 && g.values[0] === 5 + 1500 && g.values[3] === 35 + 1500 && g.values[4] === 5 + 500 && g.kind === 'dem' && g.min === 505 && g.max === 1535, [...g.values].join(','));
check('grid keeps its box and counts cells with no height', JSON.stringify(g.bbox) === '[0,0,40,20]' && g.missing === 0 && gridFromSampler([0, 0, 20, 20], 10, (E, N) => [E, N], () => NaN).missing === 4);
check('the cell grows until the grid fits', cellFor([0, 0, 10000, 10000], 30) === 30 && cellFor([0, 0, 200000, 200000], 30) > 30 && (200000 / cellFor([0, 0, 200000, 200000], 30)) ** 2 <= MAX_CELLS, String(cellFor([0, 0, 200000, 200000], 30)));
const lb = lonLatBox([0, 0, 1000, 2000], (E, N) => [25 + E / 1e5 + N / 1e6, 36 + N / 1e5]);
check('the degree box holds every corner', Math.abs(lb.w - 25) < 1e-12 && Math.abs(lb.e - 25.012) < 1e-12 && Math.abs(lb.s - 36) < 1e-12 && Math.abs(lb.n - 36.02) < 1e-12, JSON.stringify(lb));
// loadTerrain with a stand-in for the fetch: every tile flat at 42 m
const flat = () => { const data = new Uint8ClampedArray(size * size * 4); for (let k = 0; k < data.length; k += 4) { data[k] = 128; data[k + 1] = 42; data[k + 3] = 255; } return { size, data }; };
let asked = 0, prog = [];
const toLL = (E, N) => [25.60 + (E - 375000) / 89000, 36.88 + (N - 4083000) / 111000];
const d = await loadTerrain({ bbox: [375000, 4083000, 376200, 4083900], toLonLat: toLL, fetch: async () => { asked++; return flat(); }, onProgress: (a, b) => prog.push(`${a}/${b}`) });
check('loadTerrain: a 1.2 x 0.9 km box at 30 m is 40 x 30 cells, all 42 m', d.width === 40 && d.height === 30 && d.min === 42 && d.max === 42 && d.missing === 0, `${d.width}x${d.height} ${d.min} ${d.max}`);
check('it asks for each tile once, reports progress, and carries the attribution', asked === d.tiles && prog[prog.length - 1] === `${asked}/${asked}` && d.notes[0] === TERRAIN.attribution && /Copernicus/.test(TERRAIN.attribution) && /Mapterhorn/.test(TERRAIN.attribution), `${asked} ${prog.join(' ')}`);
// a box far too wide for zoom 12 is read from a coarser zoom of the same data, with a larger cell
const wide = { w: 23.5, e: 27.5, s: 35.5, n: 38.5 };
check('a small box stays at zoom 12; the whole southern Aegean drops to a coarser zoom within the tile limit', zoomFor({ w: 25.6, e: 25.7, s: 36.85, n: 36.92 }) === 12 && zoomFor(wide) < 12 && tilesFor(wide, zoomFor(wide)).length <= MAX_TILES && tilesFor(wide, zoomFor(wide) + 1).length > MAX_TILES, `z${zoomFor(wide)} ${tilesFor(wide, zoomFor(wide)).length}`);
check('a tile pixel at zoom 12 near Keros is about 15 m', Math.abs(pixelMetres(12, 36.89) - 15.3) < 0.1, String(pixelMetres(12, 36.89)));
asked = 0;
const big = await loadTerrain({ bbox: [200000, 3950000, 500000, 4250000], toLonLat: (E, N) => [23.6 + (E - 200000) / 89000, 35.7 + (N - 3950000) / 111000], fetch: async () => { asked++; return flat(); } });
check('a 300 km box: coarser zoom, at most the tile limit, a cell no finer than the data', big.zoom < 12 && asked <= MAX_TILES && big.cell >= 2 * pixelMetres(big.zoom, 37) * 0.95 && big.width * big.height <= MAX_CELLS && big.min === 42, `z${big.zoom} ${asked} tiles, cell ${big.cell}, ${big.width}x${big.height}`);
check('never beyond zoom 12, and the label for heights says interpolated', TERRAIN.zoom === 12 && /interpolated/.test(TERRAIN.zSource));
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
