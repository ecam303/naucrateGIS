// SPDX-License-Identifier: GPL-3.0-or-later
// Writes a raster the viewer holds (a DEM of heights, or a picture) as a plain GeoTIFF that QGIS, ArcGIS and GDAL open:
//   DEM     -> one Float32 band, no-data -9999 (the GDAL_NODATA tag says so)
//   picture -> RGBA, 8 bits per band (the 4th band is the transparency)
// Uncompressed, in strips, with the position (ModelTiepoint + ModelPixelScale) and the EPSG code of the grid.
// Classic TIFF (up to 4 GB), which is far more than the viewer ever holds (4096 × 4096 cells at most for the tools).
const T = { SHORT: 3, LONG: 4, DOUBLE: 12, ASCII: 2 };
const SIZE = { [T.SHORT]: 2, [T.LONG]: 4, [T.DOUBLE]: 8, [T.ASCII]: 1 };

export function writeGeoTiff(d, epsg = null) {
  const W = d.width, H = d.height, dem = d.kind === 'dem', spp = dem ? 1 : 4, bytesPer = dem ? 4 : 1;
  const rowBytes = W * spp * bytesPer, rowsPer = Math.max(1, Math.min(H, Math.floor((8 << 20) / rowBytes)));
  const nStrips = Math.ceil(H / rowsPer);
  let pix;
  if (dem) { const f = new Float32Array(d.values); for (let i = 0; i < f.length; i++) if (!Number.isFinite(f[i])) f[i] = -9999; pix = new Uint8Array(f.buffer); }
  else pix = new Uint8Array(d.rgba.buffer, d.rgba.byteOffset, d.rgba.byteLength);
  const code = Number(epsg || d.epsg) || 0;
  const [x0, y0, x1, y1] = d.bbox;
  const geoKeys = [1, 1, 0, code ? 3 : 2, 1024, 0, 1, 1, 1025, 0, 1, 1, ...(code ? [3072, 0, 1, code] : [])];
  const tags = [];                                                       // [tag, type, values]
  const add = (tag, type, values) => tags.push([tag, type, values]);
  add(256, T.LONG, [W]); add(257, T.LONG, [H]);
  add(258, T.SHORT, Array(spp).fill(bytesPer * 8)); add(259, T.SHORT, [1]); add(262, T.SHORT, [dem ? 1 : 2]);
  add(273, T.LONG, Array(nStrips).fill(0));                              // StripOffsets: filled in below
  add(277, T.SHORT, [spp]); add(278, T.LONG, [rowsPer]);
  add(279, T.LONG, Array.from({ length: nStrips }, (_, k) => Math.min(rowsPer, H - k * rowsPer) * rowBytes));
  add(284, T.SHORT, [1]);
  if (!dem) add(338, T.SHORT, [2]);                                      // extra sample: unassociated alpha
  if (dem) add(339, T.SHORT, [3]);                                       // sample format: IEEE float
  add(33550, T.DOUBLE, [(x1 - x0) / W, (y1 - y0) / H, 0]);
  add(33922, T.DOUBLE, [0, 0, 0, x0, y1, 0]);
  add(34735, T.SHORT, geoKeys);
  if (dem) { const s = '-9999\0'; add(42113, T.ASCII, [...s].map(c => c.charCodeAt(0))); }
  tags.sort((a, b) => a[0] - b[0]);

  const ifdSize = 2 + tags.length * 12 + 4;
  let extra = 0; const place = new Map();                                // tag -> offset of its values (when more than 4 bytes)
  const extraStart = 8 + ifdSize;
  for (const [tag, type, vals] of tags) {
    const n = vals.length * SIZE[type];
    if (n > 4) { if (extra % 2) extra++; place.set(tag, extraStart + extra); extra += n; }
  }
  const dataStart = extraStart + extra + (extra % 2);
  const strips = tags.find(t => t[0] === 273)[2]; for (let k = 0; k < nStrips; k++) strips[k] = dataStart + k * rowsPer * rowBytes;
  const buf = new ArrayBuffer(dataStart + pix.byteLength), v = new DataView(buf), u8 = new Uint8Array(buf);
  v.setUint8(0, 0x49); v.setUint8(1, 0x49); v.setUint16(2, 42, true); v.setUint32(4, 8, true);
  v.setUint16(8, tags.length, true);
  const put = (o, type, val) => { if (type === T.SHORT) v.setUint16(o, val, true); else if (type === T.LONG) v.setUint32(o, val, true); else if (type === T.DOUBLE) v.setFloat64(o, val, true); else v.setUint8(o, val); };
  tags.forEach(([tag, type, vals], i) => {
    const e = 10 + i * 12; v.setUint16(e, tag, true); v.setUint16(e + 2, type, true); v.setUint32(e + 4, vals.length, true);
    const o = place.has(tag) ? place.get(tag) : e + 8;
    if (place.has(tag)) v.setUint32(e + 8, o, true);
    vals.forEach((val, k) => put(o + k * SIZE[type], type, val));
  });
  v.setUint32(10 + tags.length * 12, 0, true);                           // no next IFD
  u8.set(pix, dataStart);
  return buf;
}
