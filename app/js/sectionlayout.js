// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Sections tab: the layout image. A section picture with its polygons, lines, notes and detailed
// views drawn on it, each carrying one number, and (optionally) the numbered notes listed beside
// it and the detailed views shown as enlarged insets below. The image can also be saved on its
// own (the drawn picture with its numbers, nothing else). Pure canvas drawing, no DOM state.
//
// Numbering: one running number over, in this order, the pinned notes, the detailed views, then
// the polygons and lines, so the number on the picture is the number in the list.
import { T } from './profile.js';                       // the words of this project (context, find, sub-unit)


const LINE_COL = '#ffb703';                 // lines divide, they belong to no context: one colour for all

export const niceMm = (mmPerPx, targetPx) => {
  const want = mmPerPx * targetPx, k = Math.pow(10, Math.floor(Math.log10(want))), f = want / k;
  return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * k;
};

const centroid = (pts) => {
  if (pts.length < 3) return pts[0];
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length], c = x1 * y2 - x2 * y1;
    a += c; cx += (x1 + x2) * c; cy += (y1 + y2) * c;
  }
  return Math.abs(a) < 1e-12 ? pts[0] : [cx / (3 * a), cy / (3 * a)];
};

/** The numbered things on a section: [{ n, kind, x, y, text, type, ref }] with x, y as fractions of the picture. */
export function layoutItems(r) {
  const out = [];
  (r.pins || []).forEach(p => out.push({ kind: 'Note', type: 'pin', x: p.x, y: p.y, text: p.text || '', ref: p }));
  (r.details || []).forEach(d => out.push({ kind: 'Detail', type: 'detail', x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), text: d.text || '', ref: d }));
  (r.anns || []).forEach(a => {
    const c = a.type === 'poly' ? centroid(a.pts) : a.pts[Math.floor(a.pts.length / 2)];
    const text = [a.label, a.type === 'poly' && a.context && `${T.context} ${a.context}`, a.type === 'poly' && a.micro && 'micro-context', a.notes].filter(Boolean).join(' · ');
    out.push({ kind: a.type === 'poly' ? 'Polygon' : 'Line', type: 'ann', x: c[0], y: c[1], text, ref: a });
  });
  out.forEach((it, i) => { it.n = i + 1; });
  return out;
}

function wrap(ctx, text, maxW) {
  const lines = [];
  for (const para of String(text).split(/\n/)) {
    let cur = '';
    for (const w of para.split(/\s+/)) {
      const t = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
    }
    lines.push(cur);
  }
  return lines;
}

function badge(ctx, n, x, y, r, col = '#d62828') {
  ctx.fillStyle = col; ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.5, r / 6);
  ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.font = `bold ${r * 1.15}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(n), x, y + r * 0.05); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
}

/** The picture at k canvas pixels per picture pixel, drawn at (ox, oy), with everything numbered. */
function drawPicture(ctx, r, img, k, ox, oy, items, colourOf) {
  const W = img.width * k, H = img.height * k;
  ctx.drawImage(img, ox, oy, W, H);
  const P = (x, y) => [ox + x * W, oy + y * H], lw = Math.max(2, 2.5 * k * 1.2), br = Math.max(11, Math.min(W, H) / 60);
  (r.anns || []).forEach((a, i) => {
    const pts = a.pts.map(([x, y]) => P(x, y)), poly = a.type === 'poly', col = poly ? colourOf(a, i) : LINE_COL;
    ctx.beginPath(); pts.forEach(([x, y], j) => ctx[j ? 'lineTo' : 'moveTo'](x, y)); if (poly) ctx.closePath();
    if (poly) { ctx.globalAlpha = 0.25; ctx.fillStyle = col; ctx.fill(); ctx.globalAlpha = 1; }
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.setLineDash(poly && a.micro ? [lw * 2.5, lw * 1.6] : []); ctx.stroke(); ctx.setLineDash([]);
  });
  for (const m of r.measures || []) {
    const [x1, y1] = P(m.a[0], m.a[1]), [x2, y2] = P(m.b[0], m.b[1]);
    ctx.strokeStyle = '#2bd1ff'; ctx.lineWidth = lw * 0.7; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  (r.details || []).forEach(d => {
    const [x1, y1] = P(Math.min(d.x0, d.x1), Math.min(d.y0, d.y1)), [x2, y2] = P(Math.max(d.x0, d.x1), Math.max(d.y0, d.y1));
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = lw * 1.8; ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    ctx.strokeStyle = '#111'; ctx.lineWidth = lw * 0.8; ctx.setLineDash([lw * 3, lw * 2]); ctx.strokeRect(x1, y1, x2 - x1, y2 - y1); ctx.setLineDash([]);
  });
  for (const it of items) { const [x, y] = P(it.x, it.y); badge(ctx, it.n, x, y, br, it.type === 'detail' ? '#1d3557' : it.type === 'pin' ? '#d62828' : '#2a6f97'); }
  return { W, H };
}

/**
 * The layout canvas.
 *   opts.list   : the numbered notes listed beside the picture
 *   opts.insets : each detailed view enlarged below the picture, with its number
 *   opts.title  : name and trench above, scale bar below
 *   opts.colourOf(a, i) : polygon colour; opts.scale : { pxPerMm } or null; opts.trench : text
 * With everything off it is just the drawn picture (the numbers stay on it).
 */
export function buildLayout(r, img, { list = true, insets = true, title = true, colourOf = () => '#e63946', scale = null, trench = '' } = {}) {
  const items = layoutItems(r), k = Math.min(1, 1800 / img.width), pad = 24;
  const pw = Math.round(img.width * k), ph = Math.round(img.height * k);
  const listW = list && items.length ? 460 : 0;
  const details = insets ? items.filter(it => it.type === 'detail') : [];
  const insH = details.length ? 300 : 0;
  const head = title ? 58 : 0, foot = title && scale?.pxPerMm > 0 ? 44 : 0;
  const m = document.createElement('canvas').getContext('2d');
  // the list decides the height when it is longer than the picture
  m.font = '15px sans-serif';
  let listH = 0;
  if (listW) for (const it of items) listH += Math.max(1, wrap(m, `${it.kind}: ${it.text || '(no text)'}`, listW - 56).length) * 19 + 12;
  const bodyH = Math.max(ph + foot + (insH ? insH + pad : 0), listH);
  const margin = title || listW || insH ? pad : 0;
  const c = document.createElement('canvas');
  c.width = Math.round(margin * 2 + pw + (listW ? listW + pad : 0)); c.height = Math.round(margin * 2 + head + bodyH);
  const ctx = c.getContext('2d');
  if (margin) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
  const ox = margin, oy = margin + head;
  drawPicture(ctx, r, img, k, ox, oy, items, colourOf);
  if (title) {
    ctx.fillStyle = '#111'; ctx.font = 'bold 26px sans-serif'; ctx.fillText(r.name || 'Section', margin, margin + 26);
    ctx.fillStyle = '#555'; ctx.font = '15px sans-serif';
    ctx.fillText([trench && `Trench ${trench}`, new Date().toISOString().slice(0, 10)].filter(Boolean).join(' · '), margin, margin + 50);
    if (scale?.pxPerMm > 0) {                    // scale bar under the picture
      const mmPerCanvasPx = 1 / (scale.pxPerMm * k), mm = niceMm(mmPerCanvasPx, 160), len = mm / mmPerCanvasPx, y = oy + ph + 24;
      ctx.fillStyle = '#111'; ctx.fillRect(ox, y, len, 6); ctx.fillRect(ox, y - 5, 2, 16); ctx.fillRect(ox + len - 2, y - 5, 2, 16);
      ctx.font = '15px sans-serif'; ctx.fillText(mm >= 10 ? `${mm / 10} cm` : `${+mm.toFixed(2)} mm`, ox + len + 10, y + 8);
    }
  }
  if (details.length) {
    let x = ox, y = oy + ph + foot + pad;
    for (const it of details) {
      const d = it.ref, sx = Math.min(d.x0, d.x1) * img.width, sy = Math.min(d.y0, d.y1) * img.height, sw = Math.abs(d.x1 - d.x0) * img.width, sh = Math.abs(d.y1 - d.y0) * img.height;
      if (sw < 2 || sh < 2) continue;
      const kk = Math.min(260 / sh, 360 / sw), dw = sw * kk, dh = sh * kk;
      if (x + dw > ox + pw) break;
      ctx.drawImage(img, sx, sy, sw, sh, x, y + 28, dw, dh);
      ctx.strokeStyle = '#111'; ctx.lineWidth = 1.5; ctx.strokeRect(x, y + 28, dw, dh);
      badge(ctx, it.n, x + 12, y + 12, 12, '#1d3557');
      x += dw + pad;
    }
  }
  if (listW) {
    const lx = ox + pw + pad; let y = oy;
    ctx.font = '15px sans-serif';
    for (const it of items) {
      badge(ctx, it.n, lx + 14, y + 10, 12, it.type === 'detail' ? '#1d3557' : it.type === 'pin' ? '#d62828' : '#2a6f97');
      ctx.fillStyle = '#111'; ctx.font = '15px sans-serif';
      const lines = wrap(ctx, `${it.kind}: ${it.text || '(no text)'}`, listW - 56);
      lines.forEach((ln, j) => ctx.fillText(ln, lx + 40, y + 15 + j * 19));
      y += Math.max(1, lines.length) * 19 + 12;
    }
  }
  return c;
}
