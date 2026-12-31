// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// On-the-fly reprojection of models (and later other data) into the project CRS, as ArcGIS
// Pro does: a model whose .prj says it is in another coordinate system is projected into the
// project's (WGS 84 / UTM 35N by default) while it loads. The OBJ is not changed.
//
// What is supported
//  * Transverse Mercator grids (PROJECTION["Transverse_Mercator"] in the .prj): UTM zones and
//    local site grids such as "Keros_Seaways_2013" (a TM on WGS 84 with its own central
//    meridian, origin latitude, false easting / northing and scale), and the Greek Grid
//    (GGRS87 / EPSG:2100: TM on GRS80 with a datum shift to WGS 84).
//  * Datums: WGS 84 (no shift), and others through a 3-parameter shift (TOWGS84 in the .prj,
//    or the standard GGRS87 one when the .prj names that datum).
//  Heights are not changed (both grids use the same heights).
//
// How
//  Transverse Mercator in both directions with Krüger's series to order n^6 (Karney 2011),
//  accurate to a few nanometres within 4000 km of the central meridian: far better than any
//  survey. A model covers a few tens of metres, so instead of projecting every vertex the
//  projection is linearised at the model's own location: the exact projection of that point
//  plus the Jacobian (rotation by the grid convergence and the scale-factor difference,
//  found by projecting points 1 m away). Over 100 m the error of this linear map is far
//  below 0.1 mm, and loading stays as fast as with a plain offset.

const ELL = {
  WGS84: { a: 6378137, f: 1 / 298.257223563 },
  GRS80: { a: 6378137, f: 1 / 298.257222101 },
};
const DATUM_SHIFTS = {           // to WGS 84, metres (3-parameter, as used by GIS software)
  GGRS_1987: [-199.87, 74.79, 246.62],
  D_GGRS_1987: [-199.87, 74.79, 246.62],
  GREEK_GEODETIC_REFERENCE_SYSTEM_1987: [-199.87, 74.79, 246.62],
};
const rad = Math.PI / 180;

// --------------------------------------------------------------------------- Krüger TM
function tmSetup(ell) {
  const { a, f } = ell;
  const n = f / (2 - f), n2 = n * n, n3 = n2 * n, n4 = n3 * n, n5 = n4 * n, n6 = n5 * n;
  const A = a / (1 + n) * (1 + n2 / 4 + n4 / 64 + n6 / 256);
  const alpha = [0,
    n / 2 - 2 * n2 / 3 + 5 * n3 / 16 + 41 * n4 / 180 - 127 * n5 / 288 + 7891 * n6 / 37800,
    13 * n2 / 48 - 3 * n3 / 5 + 557 * n4 / 1440 + 281 * n5 / 630 - 1983433 * n6 / 1935360,
    61 * n3 / 240 - 103 * n4 / 140 + 15061 * n5 / 26880 + 167603 * n6 / 181440,
    49561 * n4 / 161280 - 179 * n5 / 168 + 6601661 * n6 / 7257600,
    34729 * n5 / 80640 - 3418889 * n6 / 1995840,
    212378941 * n6 / 319334400];
  const beta = [0,
    n / 2 - 2 * n2 / 3 + 37 * n3 / 96 - n4 / 360 - 81 * n5 / 512 + 96199 * n6 / 604800,
    n2 / 48 + n3 / 15 - 437 * n4 / 1440 + 46 * n5 / 105 - 1118711 * n6 / 3870720,
    17 * n3 / 480 - 37 * n4 / 840 - 209 * n5 / 4480 + 5569 * n6 / 90720,
    4397 * n4 / 161280 - 11 * n5 / 504 - 830251 * n6 / 7257600,
    4583 * n5 / 161280 - 108847 * n6 / 3991680,
    20648693 * n6 / 638668800];
  const e = Math.sqrt(f * (2 - f));
  return { A, alpha, beta, e };
}
/** Meridian-arc-based "xi" of a latitude, used for the false-origin latitude. */
function tmXY(S, lat, dlon) {
  const { A, alpha, e } = S;
  const t = Math.sinh(Math.atanh(Math.sin(lat)) - e * Math.atanh(e * Math.sin(lat)));
  const xi1 = Math.atan2(t, Math.cos(dlon)), eta1 = Math.atanh(Math.sin(dlon) / Math.sqrt(1 + t * t));
  let xi = xi1, eta = eta1;
  for (let j = 1; j <= 6; j++) {
    xi += alpha[j] * Math.sin(2 * j * xi1) * Math.cosh(2 * j * eta1);
    eta += alpha[j] * Math.cos(2 * j * xi1) * Math.sinh(2 * j * eta1);
  }
  return [A * eta, A * xi];                               // [x east, y north] before k0 / false origin
}
function tmLatLon(S, x, y) {
  const { A, beta, e } = S;
  const xi = y / A, eta = x / A;
  let xi1 = xi, eta1 = eta;
  for (let j = 1; j <= 6; j++) {
    xi1 -= beta[j] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    eta1 -= beta[j] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(xi1) / Math.cosh(eta1));
  const dlon = Math.atan2(Math.sinh(eta1), Math.cos(xi1));
  // conformal latitude chi -> geodetic latitude (Newton on tau = tan(lat))
  const tauP = Math.tan(chi);
  let tau = tauP;
  for (let k = 0; k < 6; k++) {
    const sig = Math.sinh(e * Math.atanh(e * tau / Math.sqrt(1 + tau * tau)));
    const tauPi = tau * Math.sqrt(1 + sig * sig) - sig * Math.sqrt(1 + tau * tau);
    const dtau = (tauP - tauPi) / Math.sqrt(1 + tauPi * tauPi) * (1 + (1 - e * e) * tau * tau) / ((1 - e * e) * Math.sqrt(1 + tau * tau));
    tau += dtau;
    if (Math.abs(dtau) < 1e-14) break;
  }
  return [Math.atan(tau), dlon];
}
/** A TM grid: { ell, lon0, lat0, k0, fe, fn, toWgs84 } (angles in degrees). */
function tmGrid(p) {
  const S = tmSetup(p.ell);
  const lon0 = p.lon0 * rad, k0 = p.k0;
  const y0 = tmXY(S, p.lat0 * rad, 0)[1];                 // northing of the origin latitude
  return {
    ...p,
    forward(lat, lon) {                                    // radians -> E, N
      const [x, y] = tmXY(S, lat, lon - lon0);
      return [p.fe + k0 * x, p.fn + k0 * (y - y0)];
    },
    inverse(E, N) {                                        // E, N -> radians
      const [lat, dlon] = tmLatLon(S, (E - p.fe) / k0, (N - p.fn) / k0 + y0);
      return [lat, dlon + lon0];
    },
  };
}

// --------------------------------------------------------------------------- datums
function toECEF(lat, lon, h, ell) {
  const e2 = ell.f * (2 - ell.f), N = ell.a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  return [(N + h) * Math.cos(lat) * Math.cos(lon), (N + h) * Math.cos(lat) * Math.sin(lon), (N * (1 - e2) + h) * Math.sin(lat)];
}
function fromECEF(X, Y, Z, ell) {
  const e2 = ell.f * (2 - ell.f), p = Math.hypot(X, Y), lon = Math.atan2(Y, X);
  let lat = Math.atan2(Z, p * (1 - e2)), h = 0;
  for (let k = 0; k < 8; k++) {
    const N = ell.a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
    h = p / Math.cos(lat) - N;
    lat = Math.atan2(Z, p * (1 - e2 * N / (N + h)));
  }
  return [lat, lon, h];
}
function shiftDatum(lat, lon, from, to) {
  // from / to: { ell, toWgs84: [dx, dy, dz] }; through WGS 84
  if (!from.toWgs84 && !to.toWgs84 && from.ell === to.ell) return [lat, lon];
  let [X, Y, Z] = toECEF(lat, lon, 0, from.ell);
  const a = from.toWgs84 || [0, 0, 0], b = to.toWgs84 || [0, 0, 0];
  X += a[0] - b[0]; Y += a[1] - b[1]; Z += a[2] - b[2];
  const r = fromECEF(X, Y, Z, to.ell);
  return [r[0], r[1]];
}

// --------------------------------------------------------------------------- CRS definitions
/** EPSG codes the viewer knows as targets (project CRS) or sources. */
export function crsFromEpsg(code) {
  code = +code;
  if (code >= 32601 && code <= 32660) return { name: `WGS 84 / UTM zone ${code - 32600}N`, ell: ELL.WGS84, lon0: (code - 32600) * 6 - 183, lat0: 0, k0: 0.9996, fe: 500000, fn: 0 };
  if (code >= 32701 && code <= 32760) return { name: `WGS 84 / UTM zone ${code - 32700}S`, ell: ELL.WGS84, lon0: (code - 32700) * 6 - 183, lat0: 0, k0: 0.9996, fe: 500000, fn: 10000000 };
  if (code === 2100) return { name: 'GGRS87 / Greek Grid', ell: ELL.GRS80, lon0: 24, lat0: 0, k0: 0.9996, fe: 500000, fn: 0, toWgs84: DATUM_SHIFTS.GGRS_1987 };
  return null;
}

/** Read an ESRI / OGC WKT .prj. Returns a TM definition, or { error } when it cannot be used. */
export function crsFromPrj(wkt) {
  const s = String(wkt || '');
  const name = (s.match(/PROJCS\s*\[\s*"([^"]*)"/i) || [])[1] || '';
  if (!/PROJCS/i.test(s)) return { error: /GEOGCS/i.test(s) ? 'the .prj is geographic (longitude / latitude), not a projected grid' : 'not a coordinate system file', name };
  const proj = (s.match(/PROJECTION\s*\[\s*"([^"]+)"/i) || [])[1] || '';
  const param = (re) => { const m = s.match(new RegExp(`PARAMETER\\s*\\[\\s*"(?:${re})"\\s*,\\s*(-?[\\d.eE+-]+)`, 'i')); return m ? +m[1] : null; };
  // UTM by name, e.g. "WGS_1984_UTM_Zone_35N"
  const utm = name.match(/UTM[_ ]?zone[_ ]?(\d{1,2})\s*([NS])/i);
  if (!/Transverse_Mercator|Gauss_Kruger/i.test(proj) && !utm) return { error: `projection "${proj || name}" is not supported (only Transverse Mercator grids)`, name };
  const datum = ((s.match(/DATUM\s*\[\s*"([^"]+)"/i) || [])[1] || '').toUpperCase();
  const spheroid = ((s.match(/SPHEROID\s*\[\s*"([^"]+)"\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i)) || []);
  let ell = ELL.WGS84;
  if (spheroid[2]) ell = { a: +spheroid[2], f: +spheroid[3] ? 1 / +spheroid[3] : 0 };
  const tw = s.match(/TOWGS84\s*\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/i);
  let toWgs84 = tw ? [+tw[1], +tw[2], +tw[3]] : null;
  if (!toWgs84 && !/WGS_?1984|WGS84/.test(datum)) toWgs84 = DATUM_SHIFTS[datum] || null;
  if (!toWgs84 && !/WGS_?1984|WGS84/.test(datum)) return { error: `datum "${datum}" has no known shift to WGS 84`, name };
  const unit = +(((s.match(/UNIT\s*\[\s*"[^"]*"\s*,\s*([\d.eE+-]+)\s*\]\s*\]?\s*$/i)) || [])[1] || 1);
  const lon0 = param('Central_Meridian|Longitude_Of_Origin|longitude_of_center') ?? (utm ? +utm[1] * 6 - 183 : 0);
  return {
    name, ell, toWgs84,
    lon0, lat0: param('Latitude_Of_Origin|latitude_of_center') ?? 0,
    k0: param('Scale_Factor') ?? (utm ? 0.9996 : 1),
    fe: (param('False_Easting') ?? (utm ? 500000 : 0)) * unit,
    fn: (param('False_Northing') ?? (utm && /S/i.test(utm[2]) ? 10000000 : 0)) * unit,
    unit,
  };
}

/** Are two definitions the same grid (no reprojection needed)? */
function sameGrid(a, b) {
  const near = (x, y, t) => Math.abs(x - y) <= t;
  return near(a.lon0, b.lon0, 1e-9) && near(a.lat0, b.lat0, 1e-9) && near(a.k0, b.k0, 1e-12) && near(a.fe, b.fe, 1e-6) && near(a.fn, b.fn, 1e-6)
    && near(a.ell.a, b.ell.a, 1e-6) && near(a.ell.f, b.ell.f, 1e-15) && JSON.stringify(a.toWgs84 || null) === JSON.stringify(b.toWgs84 || null);
}

/**
 * The linear map that takes coordinates of the `src` grid near (E, N) into the `dst` grid:
 * returns { m: [a, b, c, d], t: [E', N'], at: [E, N] } so that
 *   E2 = t0 + a (E - E0) + b (N - N0),  N2 = t1 + c (E - E0) + d (N - N0).
 * null when the two grids are the same.
 */
export function gridToGrid(src, dst, E, N) {
  if (sameGrid(src, dst)) return null;
  const S = tmGrid(src), D = tmGrid(dst);
  const project = (e, n) => {
    let [lat, lon] = S.inverse(e, n);
    [lat, lon] = shiftDatum(lat, lon, src, dst);
    return D.forward(lat, lon);
  };
  const p0 = project(E, N), pe = project(E + 1, N), pn = project(E, N + 1);
  return { m: [pe[0] - p0[0], pn[0] - p0[0], pe[1] - p0[1], pn[1] - p0[1]], t: p0, at: [E, N],
           convergence: Math.atan2(pe[1] - p0[1], pe[0] - p0[0]) / rad, scale: Math.hypot(pe[0] - p0[0], pe[1] - p0[1]) };
}

/** Exact projection of one point (for checks). */
export function projectPoint(src, dst, E, N) {
  const S = tmGrid(src), D = tmGrid(dst);
  let [lat, lon] = S.inverse(E, N);
  [lat, lon] = shiftDatum(lat, lon, src, dst);
  return D.forward(lat, lon);
}
export const _test = { tmGrid };

/** E, N of the grid `src` -> longitude / latitude in degrees on WGS 84 (the inverse of
 *  projectGeographic). Used to resample rasters into the project grid. */
export function toGeographic(src, E, N) {
  const S = tmGrid(src);
  let [lat, lon] = S.inverse(E, N);
  [lat, lon] = shiftDatum(lat, lon, src, { ell: ELL.WGS84 });
  return [lon / rad, lat / rad];
}

/** Longitude / latitude in degrees -> E, N of the grid `dst`. The degrees are on WGS 84 (e.g. EPSG:4326) unless `src`
 *  gives another datum ({ ell, toWgs84 }, from geographicFromPrj): then they are shifted to the grid's datum first. */
export function projectGeographic(dst, lonDeg, latDeg, src = null) {
  const D = tmGrid(dst);
  const [lat, lon] = shiftDatum(latDeg * rad, lonDeg * rad, src || { ell: ELL.WGS84 }, dst);
  return D.forward(lat, lon);
}

/**
 * Read a .prj that is in longitude and latitude (a GEOGCS with no projection). Returns { name, ell, toWgs84, note } for
 * projectGeographic, or { error } when the datum is one whose shift to WGS 84 is not known here.
 *   - WGS 84: used as it is.
 *   - ETRS89, and other datums on the GRS 80 ellipsoid tied to it: taken as WGS 84. The two differ by the drift of the
 *     European plate since 1989, well under a metre, which is below what a map of sites or a 30 m terrain can show; the
 *     note says so, so a survey that needs centimetres knows.
 *   - GGRS87 (Greek) in degrees: shifted with the same three parameters as the Greek grid.
 */
export function geographicFromPrj(wkt) {
  const s = String(wkt || '');
  if (!/GEOGCS|GEOGCRS/i.test(s) || /PROJCS|PROJCRS|PROJECTION\s*\[/i.test(s)) return { error: 'not a longitude / latitude coordinate system' };
  const name = (s.match(/GEOG(?:CS|CRS)\s*\[\s*"([^"]*)"/i) || [])[1] || 'longitude / latitude';
  const datum = ((s.match(/DATUM\s*\[\s*"([^"]+)"/i) || [])[1] || '').toUpperCase().replace(/\s+/g, '_');
  const sph = s.match(/(?:SPHEROID|ELLIPSOID)\s*\[\s*"([^"]+)"\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i) || [];
  const ell = sph[2] ? { a: +sph[2], f: +sph[3] ? 1 / +sph[3] : 0 } : ELL.WGS84;
  const unit = +((s.match(/UNIT\s*\[\s*"[^"]*"\s*,\s*([\d.eE+-]+)/i) || [])[1] || 0.0174532925199433);
  if (Math.abs(unit - 0.0174532925199433) > 1e-9) return { error: `"${name}" is not in degrees`, name };
  const tw = s.match(/TOWGS84\s*\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/i);
  if (/WGS_?(19)?84/.test(datum) || /^(D_)?WGS/.test(datum)) return { name, ell: ELL.WGS84, toWgs84: null, note: '' };
  if (tw) return { name, ell, toWgs84: [+tw[1], +tw[2], +tw[3]], note: '' };
  if (DATUM_SHIFTS[datum]) return { name, ell, toWgs84: DATUM_SHIFTS[datum], note: '' };
  if (/ETRS|EUROPEAN_TERRESTRIAL_REFERENCE_SYSTEM_1989|ITRF|GRS_?(19)?80/.test(datum))
    return { name, ell: ELL.WGS84, toWgs84: null, note: `"${name}" is taken as WGS 84 (they differ by less than a metre).` };
  return { error: `the datum of "${name}" (${datum || 'not named'}) has no known shift to WGS 84`, name };
}
