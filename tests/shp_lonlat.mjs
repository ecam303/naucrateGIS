// 0.9.61: a shapefile in longitude and latitude is projected into the project's grid (app/js/shapefile.js, proj.js).
// The known answer: longitude 25.604160, latitude 36.887588 (WGS 84) is E 375617.60, N 4083311.83 in UTM zone 35N
// (worked out with PostGIS, ST_Transform, on 10 Dec 2026). The degrees were written to 6 decimals, which is about 5 cm on
// the ground, so the comparison allows 6 cm.
import { readShapefile } from '../app/js/shapefile.js';
import { geographicFromPrj, projectGeographic, crsFromEpsg, projectPoint } from '../app/js/proj.js';
let ok = 0, bad = 0;
const check = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
/** A point shapefile (.shp) with the given [x, y] points, written by hand. */
function shpOf(pts) {
  const n = pts.length, len = 100 + n * 28, b = new ArrayBuffer(len), dv = new DataView(b);
  dv.setInt32(0, 9994, false); dv.setInt32(24, len / 2, false); dv.setInt32(28, 1000, true); dv.setInt32(32, 1, true);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  dv.setFloat64(36, Math.min(...xs), true); dv.setFloat64(44, Math.min(...ys), true); dv.setFloat64(52, Math.max(...xs), true); dv.setFloat64(60, Math.max(...ys), true);
  pts.forEach((p, i) => { const o = 100 + i * 28; dv.setInt32(o, i + 1, false); dv.setInt32(o + 4, 10, false); dv.setInt32(o + 8, 1, true); dv.setFloat64(o + 12, p[0], true); dv.setFloat64(o + 20, p[1], true); });
  return new File([b], 'sites.shp');
}
const prj = (t) => new File([t], 'sites.prj');
const WGS = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
const ETRS = 'GEOGCS["GCS_ETRS_1989",DATUM["D_ETRS_1989",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
const GGRS = 'GEOGCS["GCS_GGRS_1987",DATUM["D_GGRS_1987",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
const ED50 = 'GEOGCS["GCS_European_1950",DATUM["D_European_1950",SPHEROID["International_1924",6378388.0,297.0]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
const GREEKGRID = 'PROJCS["GGRS87_Greek_Grid",GEOGCS["GCS_GGRS_1987",DATUM["D_GGRS_1987",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",24.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
const LL = [[25.604160, 36.887588], [25.604140, 36.887562]], WANT = [375617.601, 4083311.827];
const xy = (r, i = 0) => r.features[i].geometry.coordinates;

let r = await readShapefile({ shp: shpOf(LL), prj: prj(WGS) }, 32635);
check('WGS 84 longitude / latitude lands on the known UTM 35N position, within the rounding of the degrees', Math.abs(xy(r)[0] - WANT[0]) < 0.06 && Math.abs(xy(r)[1] - WANT[1]) < 0.06, xy(r).join(', '));
check('the layer says it was projected from longitude / latitude', r.notes.some(n => /Projected from longitude \/ latitude/.test(n) && /EPSG:32635/.test(n)), r.notes.join(' | '));
check('both points are kept, 3.4 m apart as in the degrees', r.features.length === 2 && Math.abs(Math.hypot(xy(r, 1)[0] - xy(r)[0], xy(r, 1)[1] - xy(r)[1]) - 3.4) < 0.3, String(Math.hypot(xy(r, 1)[0] - xy(r)[0], xy(r, 1)[1] - xy(r)[1])));
r = await readShapefile({ shp: shpOf(LL), prj: prj(ETRS) }, 32635);
check('ETRS89 degrees are taken as WGS 84, and the layer says so', Math.abs(xy(r)[0] - WANT[0]) < 0.06 && Math.abs(xy(r)[1] - WANT[1]) < 0.06 && r.notes.some(n => /taken as WGS 84/.test(n)), r.notes.join(' | '));
r = await readShapefile({ shp: shpOf(LL), prj: prj(GGRS) }, 32635);
const off = Math.hypot(xy(r)[0] - WANT[0], xy(r)[1] - WANT[1]);
check('Greek (GGRS87) degrees are shifted to WGS 84: a few hundred metres from the unshifted place', off > 100 && off < 600, `${off.toFixed(1)} m`);
// the same place through the Greek grid must agree with the Greek degrees
const g = projectPoint(crsFromEpsg(32635), crsFromEpsg(2100), xy(r)[0], xy(r)[1]);
const r2 = await readShapefile({ shp: shpOf([g]), prj: prj(GREEKGRID) }, 32635);
check('a file in the Greek grid is still projected as before, and agrees with the Greek degrees', Math.abs(xy(r2)[0] - xy(r)[0]) < 0.01 && Math.abs(xy(r2)[1] - xy(r)[1]) < 0.01 && r2.notes.some(n => /Projected from "GGRS87_Greek_Grid"/.test(n)), `${xy(r2).join(', ')} vs ${xy(r).join(', ')}`);
let threw = '';
try { await readShapefile({ shp: shpOf(LL), prj: prj(ED50) }, 32635); } catch (e) { threw = e.message; }
check('degrees on a datum with no known shift are refused, naming the datum', /no known shift/.test(threw) && /EUROPEAN_1950/.test(threw), threw);
threw = '';
try { await readShapefile({ shp: shpOf([[375617, 4083311]]), prj: prj(WGS) }, 32635); } catch (e) { threw = e.message; }
check('a longitude / latitude .prj beside metre coordinates is refused: the .prj is not this file\'s', /are not degrees/.test(threw), threw);
r = await readShapefile({ shp: shpOf(LL) }, 32635);
check('with no .prj nothing is converted on a guess, but the layer says the numbers look like degrees', Math.abs(xy(r)[0] - 25.604) < 1e-9 && r.notes.some(n => /look like longitude and latitude/.test(n)) && r.notes.some(n => /No \.prj/.test(n)), r.notes.join(' | '));
r = await readShapefile({ shp: shpOf([[375617, 4083311]]) }, 32635);
check('with no .prj and metre coordinates there is no such remark', !r.notes.some(n => /look like longitude/.test(n)));
const gp = geographicFromPrj(GREEKGRID), gw = geographicFromPrj(WGS);
check('a projected .prj is not mistaken for degrees; WGS 84 needs no shift', !!gp.error && !gw.error && gw.toWgs84 === null);
const p0 = projectGeographic(crsFromEpsg(32635), 25.604160, 36.887588);
check('projectGeographic without a source datum is unchanged', Math.abs(p0[0] - WANT[0]) < 0.06 && Math.abs(p0[1] - WANT[1]) < 0.06);
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
