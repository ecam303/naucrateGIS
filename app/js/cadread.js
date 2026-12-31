// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Reading PDF and DWG files for the plan tools.
//  * DWG: read by LibreDWG (compiled to WebAssembly, bundled in app/vendor/libredwg, GPL-3.0). The drawing database it returns is turned into the
//    same lines, closed shapes and texts as a DXF (plans.js parseDXF): LINE, LWPOLYLINE (with arcs from bulges), POLYLINE, ARC, CIRCLE, ELLIPSE, SPLINE
//    (through its fit points, or its control points when it has none: approximate), TEXT, MTEXT, and blocks (INSERT, with scale, turn and arrays).
//    Hatches, dimensions, images, 3D solids and proxy objects are not drawn. Everything is in the drawing's own units.
//  * PDF: read by pdf.js (bundled in app/vendor/pdfjs, Apache-2.0). Each page is drawn to a picture (at most 4096 px on its long side) and used as a plan.
//    A page keeps its size in points (1/72 inch); the scale of a plotted drawing is not guessed, it comes from control points like any scan.
// The conversion of a DWG database (convertDwg) is pure: it takes the database and returns { polys, texts, layers, units }; the reading (readDWG, readPDF)
// loads the libraries only when a file of that kind is opened.
import { joinLines, byLayer } from './plans.js';

const clean = (s) => String(s ?? '').replace(/\\[A-Za-z][^;]*;/g, '').replace(/\\P/g, ' ').replace(/[{}]/g, '').trim();
const TAU = Math.PI * 2;
const INSUNITS = { 1: 'inches', 2: 'feet', 3: 'miles', 4: 'millimetres', 5: 'centimetres', 6: 'metres', 7: 'kilometres', 14: 'decimetres' };

/** Points along a counter-clockwise arc from angle a0 to a1 (radians) about (cx, cy), at most 3 degrees apart. */
export function arcPoints(cx, cy, rx, a0, a1, ry = rx, rot = 0) {
  let d = a1 - a0; while (d <= 0) d += TAU; if (d > TAU) d = TAU;
  const n = Math.max(2, Math.ceil(d / (Math.PI / 60))), c = Math.cos(rot), s = Math.sin(rot), out = [];
  for (let i = 0; i <= n; i++) { const a = a0 + d * i / n, x = rx * Math.cos(a), y = ry * Math.sin(a); out.push([cx + x * c - y * s, cy + x * s + y * c]); }
  return out;
}
/** The points of the arc that a polyline "bulge" puts between p and q (not including p, including q). bulge = tan(sweep / 4), positive = counter-clockwise. */
export function bulgePoints(p, q, bulge) {
  if (!bulge || !Number.isFinite(bulge)) return [q];
  const dx = q[0] - p[0], dy = q[1] - p[1], chord = Math.hypot(dx, dy); if (chord < 1e-12) return [q];
  const sweep = 4 * Math.atan(bulge), r = chord / (2 * Math.sin(Math.abs(sweep) / 2));
  const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2, h = Math.sqrt(Math.max(0, r * r - chord * chord / 4)) * Math.sign(bulge) * (Math.abs(sweep) > Math.PI ? -1 : 1);
  const cx = mx - dy / chord * h, cy = my + dx / chord * h;                                  // the centre lies to the left of p→q for a counter-clockwise arc
  const a0 = Math.atan2(p[1] - cy, p[0] - cx), n = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 60))), out = [];
  for (let i = 1; i <= n; i++) { const a = a0 + sweep * i / n; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  out[out.length - 1] = q; return out;
}

/** A DWG database (LibreDwg.convert) as { polys: [{layer, pts, closed}], texts: [{layer, text, x, y}], layers, units }. */
export function convertDwg(db) {
  const polys = [], lines = [], texts = [];
  const blocks = new Map((db?.tables?.BLOCK_RECORD?.entries || []).map(b => [b.name, b]));
  const P = (v) => (v && Number.isFinite(v.x) && Number.isFinite(v.y) ? [v.x, v.y] : null);
  const walk = (ents, M, depth, layer0) => {
    const T = (p) => [M[0] * p[0] + M[1] * p[1] + M[4], M[2] * p[0] + M[3] * p[1] + M[5]];
    const add = (layer, pts, closed) => { if (pts.length >= 2) polys.push({ layer, pts: pts.map(T), closed }); };
    for (const e of ents || []) {
      const layer = e.layer && e.layer !== '0' ? e.layer : (layer0 || e.layer || '0');
      switch (e.type) {
        case 'LINE': { const a = P(e.startPoint), b = P(e.endPoint); if (a && b) lines.push({ layer, pts: [T(a), T(b)], closed: false }); break; }
        case 'LWPOLYLINE': case 'POLYLINE2D': case 'POLYLINE3D': case 'POLYLINE': {
          const vs = (e.vertices || []).filter(v => !(v.flag & 16)).map(v => ({ p: P(v), b: v.bulge || 0 })).filter(v => v.p), closed = !!(e.flag & 1);
          if (vs.length < 2) break; const pts = [vs[0].p], n = closed ? vs.length : vs.length - 1;
          for (let i = 0; i < n; i++) { const a = vs[i], b = vs[(i + 1) % vs.length]; pts.push(...bulgePoints(a.p, b.p, a.b)); }
          if (closed) pts.pop(); add(layer, pts, closed); break;
        }
        case 'ARC': { const c = P(e.center); if (c && e.radius > 0) add(layer, arcPoints(c[0], c[1], e.radius, e.startAngle, e.endAngle), false); break; }
        case 'CIRCLE': { const c = P(e.center); if (c && e.radius > 0) { const pts = arcPoints(c[0], c[1], e.radius, 0, TAU); pts.pop(); add(layer, pts, true); } break; }
        case 'ELLIPSE': {
          const c = P(e.center), m = P(e.majorAxisEndPoint); if (!c || !m) break;
          const rx = Math.hypot(m[0], m[1]), ry = rx * (e.axisRatio ?? 1), rot = Math.atan2(m[1], m[0]), full = Math.abs((e.endAngle ?? TAU) - (e.startAngle ?? 0) - TAU) < 1e-6 || (e.endAngle ?? TAU) === (e.startAngle ?? 0);
          const pts = arcPoints(c[0], c[1], rx, e.startAngle ?? 0, e.endAngle ?? TAU, ry, rot); if (full) pts.pop(); add(layer, pts, full); break;
        }
        case 'SPLINE': { const src = e.fitPoints?.length ? e.fitPoints : e.controlPoints || []; add(layer, src.map(P).filter(Boolean), !!(e.flag & 1)); break; }
        case 'TEXT': { const p = P(e.startPoint); if (p && e.text != null) { const q = T(p); texts.push({ layer, text: clean(e.text), x: q[0], y: q[1] }); } break; }
        case 'MTEXT': { const p = P(e.insertionPoint); if (p && e.text != null) { const q = T(p); texts.push({ layer, text: clean(e.text), x: q[0], y: q[1] }); } break; }
        case 'INSERT': {
          const b = blocks.get(e.name), ip = P(e.insertionPoint); if (!b || !ip || depth >= 4) break;
          const bp = P(b.basePoint) || [0, 0], sx = e.xScale || 1, sy = e.yScale || 1, rot = e.rotation || 0, co = Math.cos(rot), si = Math.sin(rot);
          for (let r = 0; r < Math.max(1, e.rowCount || 1); r++) for (let c = 0; c < Math.max(1, e.columnCount || 1); c++) {
            // the point of the block (x, y) becomes: scale about the base point, turn, move to the insertion point (+ the array step), then the outer transform
            const ox = ip[0] + (c * (e.columnSpacing || 0)) * co - (r * (e.rowSpacing || 0)) * si, oy = ip[1] + (c * (e.columnSpacing || 0)) * si + (r * (e.rowSpacing || 0)) * co;
            const A = [co * sx, -si * sy, si * sx, co * sy, ox - (co * sx * bp[0] - si * sy * bp[1]), oy - (si * sx * bp[0] + co * sy * bp[1])];
            const M2 = [M[0] * A[0] + M[1] * A[2], M[0] * A[1] + M[1] * A[3], M[2] * A[0] + M[3] * A[2], M[2] * A[1] + M[3] * A[3], M[0] * A[4] + M[1] * A[5] + M[4], M[2] * A[4] + M[3] * A[5] + M[5]];
            walk(b.entities, M2, depth + 1, layer);
          }
          break;
        }
        default: break;                                                                      // hatches, dimensions, images, 3D solids ...
      }
    }
  };
  walk(db?.entities || [], [1, 0, 0, 1, 0, 0], 0, null);
  const all = [...polys, ...joinLines(lines)];
  return { polys: all, texts, layers: byLayer(all, texts), units: INSUNITS[db?.header?.INSUNITS] || '' };
}

let dwgLib = null;
/** Read a DWG file (ArrayBuffer) into { polys, texts, layers, units }. */
export async function readDWG(buf) {
  if (!dwgLib) {
    const { LibreDwg } = await import('../vendor/libredwg/dist/libredwg-web.js');
    dwgLib = await LibreDwg.create(new URL('../vendor/libredwg/wasm', import.meta.url).href);
  }
  const FILE_TYPE_DWG = 0;                                                                   // Dwg_File_Type.DWG
  const ptr = dwgLib.dwg_read_data(buf, FILE_TYPE_DWG);
  if (!ptr) throw new Error('This DWG file could not be read. Save it from your CAD program as an older DWG version (2000 or 2010), or as DXF or PDF, and try again.');
  const db = dwgLib.convert(ptr); try { dwgLib.dwg_free(ptr); } catch { /* already freed */ }
  const out = convertDwg(db);
  if (!out.polys.length && !out.texts.length) throw new Error('No lines or texts could be read from this DWG file (it may hold only 3D solids, hatches or images). Save it as DXF or PDF and try again.');
  return out;
}

/** Read a PDF (ArrayBuffer): one entry per page, { kind: 'image', w, h, bitmap (a canvas), page, pages, pdfPt: [width, height] in points }. At most `maxPages` pages. */
export async function readPDF(buf, { maxPx = 4096, maxPages = 30 } = {}) {
  const pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), wasmUrl: new URL('../vendor/pdfjs/wasm/', import.meta.url).href, isEvalSupported: false });
  let doc; try { doc = await task.promise; } catch (e) { throw new Error(e?.name === 'PasswordException' ? 'This PDF is password protected. Remove the password and try again.' : `This PDF could not be read (${e?.message || e}).`); }
  const out = [];
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const page = await doc.getPage(i), v1 = page.getViewport({ scale: 1 }), k = Math.min(4, maxPx / Math.max(v1.width, v1.height)), vp = page.getViewport({ scale: Math.max(0.2, k) });
    const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(vp.width)); cv.height = Math.max(1, Math.round(vp.height));
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvas: cv, canvasContext: g, viewport: vp }).promise;
    out.push({ kind: 'image', w: cv.width, h: cv.height, bitmap: cv, page: i, pages: doc.numPages, pdfPt: [v1.width, v1.height] });
  }
  try { await doc.destroy(); } catch { /* ignore */ }
  return out;
}
