// SPDX-License-Identifier: GPL-3.0-or-later
// Any projected grid of the EPSG register as a project's grid or a layer's (proj.js with proj4js and the table of
// grids), the choice of a UTM zone from a latitude and longitude, and the words for a project with no coordinate
// system. Every expected position is PROJ's (tests/fixtures/epsg_sample.json), not this program's.
import { readFileSync } from 'node:fs';
import * as P from '../app/js/proj.js';
let pass = 0, fail = 0;
const check = (n, c, i = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const S = read('./fixtures/epsg_sample.json').grids, d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ---- before the table is read -------------------------------------------------------------------------------
check('the built-in grids need no table: UTM zones and the Greek Grid', P.isBuiltInCrs(32635) && P.isBuiltInCrs(32721) && P.isBuiltInCrs(2100) && !P.isBuiltInCrs(31370) && !P.isBuiltInCrs(0));
check('before the table is read, another grid is not known (and nothing breaks)', P.crsFromEpsg(31370) === null && !P.crsBookLoaded() && P.findCrs('lambert').length === 0);
const esri72 = 'PROJCS["Belge_1972_Belgian_Lambert_72",GEOGCS["GCS_Belge_1972",DATUM["D_Belge_1972",SPHEROID["International_1924",6378388.0,297.0]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Lambert_Conformal_Conic"],PARAMETER["False_Easting",150000.013],PARAMETER["False_Northing",5400088.438],PARAMETER["Central_Meridian",4.367486666666666],PARAMETER["Standard_Parallel_1",51.16666723333333],PARAMETER["Standard_Parallel_2",49.8333339],PARAMETER["Latitude_Of_Origin",90.0],UNIT["Meter",1.0]]';
const early = P.crsFromPrj(esri72);
check('a .prj with no datum shift is refused before the table is read, not guessed at', !!early.error && early.needsBook === true, early.error);
const utm35 = P.crsFromEpsg(32635), before = P.projectGeographic(utm35, 25.65, 36.89);

// ---- the table ----------------------------------------------------------------------------------------------
const doc = read('../app/vendor/epsg/projected.json');
const n = await P.loadCrsBook(async () => doc);
check('the table reads: several thousand grids', n > 5000 && P.crsBookLoaded(), String(n));
check('reading it again changes nothing', (await P.loadCrsBook(async () => { throw new Error('read twice'); })) === n);
const entries = Object.entries(doc.crs);
check('every entry has a name, a PROJ string, an area, metres or not, and an accuracy', entries.every(([c, e]) => /^\d+$/.test(c) && e[0] && /^\+proj=/.test(e[1]) && Array.isArray(e[2]) && e[2].length === 4 && (e[3] === 0 || e[3] === 1) && (e[4] === null || typeof e[4] === 'number')));
check('no entry asks for a grid shift file (proj4js is given none)', !entries.some(([, e]) => /nadgrids=(?!@null)/.test(e[1])));
check('the built-in grids are still computed by the program\'s own Transverse Mercator, to the last bit', !P.crsFromEpsg(32635).p4 && !P.crsFromEpsg(2100).p4 && P.projectGeographic(P.crsFromEpsg(32635), 25.65, 36.89).join() === before.join());

// ---- against PROJ -------------------------------------------------------------------------------------------
let worstSame = 0, worstBack = 0, shiftBad = [];
for (const [code, r] of Object.entries(S)) {
  if (!/^\d+$/.test(code)) continue;
  const def = await P.needCrs(+code);
  if (!def) { shiftBad.push(`${code} missing`); continue; }
  const k = r.metres ? 1 : (/us-ft/.test(def.p4 || '') ? 1200 / 3937 : 0.3048);
  const en = P.projectGeographic(def, r.lon, r.lat), back = P.toGeographic(def, en[0], en[1]);
  worstSame = Math.max(worstSame, d2(en, r.same) * k);
  worstBack = Math.max(worstBack, Math.hypot(back[0] - r.lon, back[1] - r.lat));
  if (r.accuracy !== -1 && d2(en, r.best) * k > Math.max(3 * (r.accuracy || 2), 6)) shiftBad.push(`${code} ${d2(en, r.best).toFixed(1)} m`);
}
check('26 well-known grids (Lambert 72 and 2008, British National Grid, Lambert-93, Dutch RD, Swiss LV95, Gauss-Krüger, State Plane in feet...) agree with PROJ to a millimetre', worstSame < 0.001, `worst ${worstSame.toExponential(2)} m`);
check('and come back to the same longitude and latitude (within a centimetre on the ground)', worstBack < 1e-7, worstBack.toExponential(2));
check('their shift to WGS 84 is within the accuracy the table states', !shiftBad.length, shiftBad.join('; '));
for (const [place, r] of Object.entries(S)) {
  if (/^\d+$/.test(place)) continue;
  const a = await P.needCrs(r.a), b = await P.needCrs(r.b);
  const tol = Math.max(3 * (b.accuracy || 0), 0.01);
  check(`${place}: a point in EPSG:${r.a} lands in EPSG:${r.b} where PROJ puts it (within ${tol} m)`, d2(P.projectPoint(a, b, r.A[0], r.A[1]), r.AtoB) < tol, `${d2(P.projectPoint(a, b, r.A[0], r.A[1]), r.AtoB).toFixed(4)} m`);
  const lin = P.gridToGrid(a, b, r.A[0], r.A[1]);
  const at = [lin.t[0] + lin.m[0] * 30 + lin.m[1] * 40, lin.t[1] + lin.m[2] * 30 + lin.m[3] * 40];
  check(`${place}: the linear map used for models is right 50 m away to a millimetre`, d2(at, P.projectPoint(a, b, r.A[0] + 30, r.A[1] + 40)) < 0.001);
}
check('the same grid twice needs no reprojection', P.gridToGrid(P.crsFromEpsg(31370), P.crsFromEpsg(31370), 150000, 170000) === null && P.projectPoint(P.crsFromEpsg(31370), P.crsFromEpsg(31370), 1, 2).join() === '1,2');

// ---- .prj files ---------------------------------------------------------------------------------------------
const fromEsri = P.crsFromPrj(esri72);
check('an ArcGIS .prj with no datum shift is matched to its grid in the table (Belgian Lambert 72), which carries the shift', fromEsri.code === 31370, JSON.stringify(fromEsri).slice(0, 80));
check('so a point lands where the EPSG code puts it, not 187 m away as proj4js\'s own datum list would have it', d2(P.projectGeographic(fromEsri, 4.35, 50.85), P.projectGeographic(P.crsFromEpsg(31370), 4.35, 50.85)) < 1e-6);
const ogc93 = 'PROJCS["RGF93 / Lambert-93",GEOGCS["RGF93",DATUM["Reseau_Geodesique_Francais_1993",SPHEROID["GRS 1980",6378137,298.257222101],TOWGS84[0,0,0,0,0,0,0]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Lambert_Conformal_Conic_2SP"],PARAMETER["standard_parallel_1",49],PARAMETER["standard_parallel_2",44],PARAMETER["latitude_of_origin",46.5],PARAMETER["central_meridian",3],PARAMETER["false_easting",700000],PARAMETER["false_northing",6600000],UNIT["metre",1],AUTHORITY["EPSG","2154"]]';
check('a .prj that names its EPSG code is taken by the code', P.crsFromPrj(ogc93).code === 2154);
const own = 'PROJCS["Site grid",GEOGCS["GCS_Some_Old_Datum",DATUM["D_Some_Old_Datum",SPHEROID["Bessel_1841",6377397.155,299.1528128]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Lambert_Conformal_Conic"],PARAMETER["False_Easting",1234.5],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",11.11],PARAMETER["Standard_Parallel_1",40.1],PARAMETER["Standard_Parallel_2",41.3],PARAMETER["Latitude_Of_Origin",40.7],UNIT["Meter",1.0]]';
check('a grid of no register on an old ellipsoid, with no shift in the file: refused, with words on what to do', /EPSG code/.test(P.crsFromPrj(own).error || ''), P.crsFromPrj(own).error);
check('the same file with a TOWGS84 in it is used', !!P.crsFromPrj(own.replace('SPHEROID["Bessel_1841",6377397.155,299.1528128]]', 'SPHEROID["Bessel_1841",6377397.155,299.1528128],TOWGS84[580,80,395]]')).p4);
const utmPrj = 'PROJCS["WGS_1984_UTM_Zone_35N",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",27.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
check('a Transverse Mercator .prj is read as before, by the program\'s own code', P.crsFromPrj(utmPrj).lon0 === 27 && !P.crsFromPrj(utmPrj).p4);
check('a .prj in degrees is still said to be geographic', /geographic/.test(P.crsFromPrj('GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]').error));
check('crsFromPrjWithBook gives the same answers', (await P.crsFromPrjWithBook(esri72)).code === 31370 && !(await P.crsFromPrjWithBook(utmPrj)).p4);

// ---- finding a grid, and what to say about it -----------------------------------------------------------------
const found = P.findCrs('belgian lambert');
check('a grid is found by words of its name', found.length === 3 && found.some((d) => d.code === 31370) && found.some((d) => d.code === 3812), found.map((d) => d.code).join());
check('or by its code, which comes first', P.findCrs('27700')[0]?.code === 27700 && P.findCrs('nothing has this name xyz').length === 0 && P.findCrs('').length === 0);
check('grids in metres come before the same grid in feet', (() => { const f = P.findCrs('NAD83 New York Long Island', 6); return f.length >= 2 && f[0].metres && f.some((d) => !d.metres); })());
check('a grid on a WGS 84-like datum needs no caution', P.crsCaution(P.crsFromEpsg(3812)) === '' && P.crsCaution(P.crsFromEpsg(32635)) === '' && P.crsCaution(null) === '');
check('one with a coarse shift says how coarse', /about 1[01] m/.test(P.crsCaution(P.crsFromEpsg(22992))), P.crsCaution(P.crsFromEpsg(22992)));
const none = [...Object.entries(doc.crs)].find(([, e]) => e[4] === -1);
check('one with no known shift says so, and that data already in the grid are not affected', /No shift/.test(P.crsCaution(P.crsFromEpsg(+none[0]))) && /not affected/.test(P.crsCaution(P.crsFromEpsg(+none[0]))), none[1][0]);
check('a grid in feet is marked as not in metres', P.crsFromEpsg(2263).metres === false && P.crsFromEpsg(31370).metres === true);
check('needCrs: a grid, a built-in one, nothing', (await P.needCrs(31370)).code === 31370 && (await P.needCrs(32635)).lon0 === 27 && (await P.needCrs(0)) === null && (await P.needCrs(4326)) === null);

// ---- the UTM zone of a place --------------------------------------------------------------------------------
check('Keros: UTM 35N. Brussels: 31N. Sydney: 56S. Lima: 18S', [P.utmCodeFor(25.65, 36.89), P.utmCodeFor(4.35, 50.85), P.utmCodeFor(151.2, -33.87), P.utmCodeFor(-77.04, -12.05)].join() === '32635,32631,32756,32718');
check('the two exceptions of the zone system: south-west Norway is 32N, Svalbard 33N', P.utmCodeFor(5.3, 60.4) === 32632 && P.utmCodeFor(15.6, 78.2) === 32633);
check('the ends of the world: 180° is zone 60, −180° zone 1', P.utmCodeFor(180, 10) === 32660 && P.utmCodeFor(-180, 10) === 32601);
check('nonsense gives no zone', P.utmCodeFor(NaN, 10) === 0 && P.utmCodeFor(200, 10) === 0 && P.utmCodeFor(10, 95) === 0);

// ---- a project with no coordinate system: the words -----------------------------------------------------------
check('messages name the grid, or say there is none', /EPSG:32635/.test(P.gridWords(32635)) && /no coordinate system/.test(P.gridWords(0)) && /numbers are used as they are/.test(P.usedAsIs(0)) && /Settings/.test(P.cannotConvertInto(0)) && /EPSG:99/.test(P.cannotConvertInto(99)));
const { pointsFromRows } = await import('../app/js/csvpoints.js');
const rows = { header: ['x', 'y'], rows: [['148000', '170000']], num: (v) => +v };
const asIs = pointsFromRows(rows, { x: 0, y: 1, z: -1, label: -1 }, 0, 0);
check('points in "the project\'s" system come into a site grid as their numbers stand', asIs.features[0].geometry.coordinates.slice(0, 2).join() === '148000,170000');
const ll = pointsFromRows({ header: ['lon', 'lat'], rows: [['4.3517', '50.8466']], num: (v) => +v }, { x: 0, y: 1, z: -1, label: -1 }, 4326, 31370);
check('longitude and latitude come into a project in Belgian Lambert 72 where PROJ puts them', d2(ll.features[0].geometry.coordinates, S.brussels.B) < 3, `${d2(ll.features[0].geometry.coordinates, S.brussels.B).toFixed(3)} m`);
const g2g = pointsFromRows({ header: ['e', 'n'], rows: [[String(S.brussels.A[0]), String(S.brussels.A[1])]], num: (v) => +v }, { x: 0, y: 1, z: -1, label: -1 }, 32631, 31370);
check('and UTM numbers come into it too', d2(g2g.features[0].geometry.coordinates, S.brussels.AtoB) < 3 && /EPSG:32631/.test(g2g.notes.join(' ')));

console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
