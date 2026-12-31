// SPDX-License-Identifier: GPL-3.0-or-later
// Profiles at intervals: a SERIES of sections made from one section line, drawn as one SVG sheet or one DXF file.
//   * "parallel": copies of the section line, each moved sideways by the interval (a trench wall every 0.5 m).
//   * "across": sections at right angles to the line, one at every interval along it (a ditch cut every 1 m).
// All the maths here is pure (numbers in, text out) so it can be tested without a browser; the cutting of the models is done
// by the caller (main.js, with sectionProfiles) and handed in as plain polylines.
// Coordinates: u = distance along the section from its start (m), z = height (m, as in the models).

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const nice = (v) => { const e = Math.pow(10, Math.floor(Math.log10(v))), f = v / e; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * e; };

/** The section lines of a series. a, b: [x, y] (any consistent coordinates). -> [{ label, note, a: [x, y], b: [x, y] }] */
export function seriesLines(a, b, { mode = 'parallel', interval = 1, count = 5, acrossLen = 4, side = 1, max = 80 } = {}) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!(L > 0)) throw new Error('The section line has no length.');
  if (!(interval > 0)) throw new Error('The interval must be more than zero.');
  const dx = (b[0] - a[0]) / L, dy = (b[1] - a[1]) / L, nx = -dy * side, ny = dx * side;
  const out = [];
  if (mode === 'across') {
    if (!(acrossLen > 0)) throw new Error('The length of each cross-section must be more than zero.');
    for (let u = 0; u <= L + 1e-9 && out.length < max; u += interval) {
      const c = [a[0] + dx * u, a[1] + dy * u];
      out.push({ label: `X${out.length + 1}`, note: `at ${u.toFixed(2)} m along A–B, ${acrossLen} m across`,
                 a: [c[0] - nx * acrossLen / 2, c[1] - ny * acrossLen / 2], b: [c[0] + nx * acrossLen / 2, c[1] + ny * acrossLen / 2] });
    }
  } else {
    for (let k = 0; k < Math.min(count, max); k++) {
      const o = k * interval;
      out.push({ label: k === 0 ? 'A–B' : `P${k}`, note: k === 0 ? 'the section as drawn' : `${o.toFixed(2)} m to the ${side > 0 ? 'left' : 'right'} of A–B`,
                 a: [a[0] + nx * o, a[1] + ny * o], b: [b[0] + nx * o, b[1] + ny * o] });
    }
  }
  return out;
}

/** Douglas-Peucker: drop points that lie within `tol` of the line between their neighbours (profiles are sampled every 1-2 cm). */
export function simplify(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    const [x1, y1] = pts[i], [x2, y2] = pts[j], dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
    let best = -1, bd = 0;
    for (let k = i + 1; k < j; k++) {
      const t = L2 > 0 ? Math.max(0, Math.min(1, ((pts[k][0] - x1) * dx + (pts[k][1] - y1) * dy) / L2)) : 0;
      const d = Math.hypot(pts[k][0] - (x1 + t * dx), pts[k][1] - (y1 + t * dy));
      if (d > bd) { bd = d; best = k; }
    }
    if (best >= 0 && bd > tol) { keep[best] = 1; stack.push([i, best], [best, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** A profile {u0, step, n, z: Map(id -> Float32Array, NaN = no surface)} -> the polylines of one model [[ [u, z], ... ], ...],
 *  broken where the surface is missing, simplified to `tol` metres. */
export function polylinesOf(prof, id, tol = 0.004) {
  const zs = prof.z.get(id); if (!zs) return [];
  const out = []; let cur = [];
  for (let i = 0; i < prof.n; i++) {
    if (Number.isNaN(zs[i])) { if (cur.length > 1) out.push(simplify(cur, tol)); cur = []; continue; }
    cur.push([prof.u0 + i * prof.step, zs[i]]);
  }
  if (cur.length > 1) out.push(simplify(cur, tol));
  return out;
}

/** series: [{ label, note, length, lines: [{ name, polys: [[[u, z], ...], ...] }] }]  (u from 0..length, z absolute) -> the common z range */
export function zRange(series) {
  let lo = Infinity, hi = -Infinity;
  for (const s of series) for (const l of s.lines) for (const p of l.polys) for (const [, z] of p) { lo = Math.min(lo, z); hi = Math.max(hi, z); }
  return isFinite(lo) ? [lo, hi] : null;
}
const bounds = (series) => {
  const R = zRange(series); if (!R) return null;
  const pad = Math.max(0.05, (R[1] - R[0]) * 0.06);
  return { zLo: R[0] - pad, zHi: R[1] + pad, uMax: Math.max(...series.map(s => s.length || 0), 0.1) };
};
const PALETTE = ['#c0392b', '#2471a3', '#1e8449', '#b9770e', '#7d3c98', '#117a65', '#a04000', '#5d6d7e', '#cb4335', '#2e86c1'];
export const colourFor = (name, names) => PALETTE[Math.max(0, names.indexOf(name)) % PALETTE.length];

/** One SVG sheet: a panel per profile, stacked, all on the same height scale so they can be compared. */
export function toSVG(series, { title = 'Profiles', vexag = 1, credit = '', pxPerM } = {}) {
  const B = bounds(series);
  if (!B) throw new Error('No visible model is cut by any of these sections.');
  const ppm = pxPerM || Math.min(220, Math.max(40, 1100 / B.uMax)), left = 64, right = 190, top = 38, gap = 26;
  const names = [...new Set(series.flatMap(s => s.lines.map(l => l.name)))];
  const hPanel = (B.zHi - B.zLo) * ppm * vexag + 34, W = left + B.uMax * ppm + right;
  const H = top + series.length * (hPanel + gap) + 44;
  const step = nice(Math.max(0.05, (B.zHi - B.zLo) / 5));
  const o = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W.toFixed(0)} ${H.toFixed(0)}" width="${W.toFixed(0)}" height="${H.toFixed(0)}" font-family="Arial, Helvetica, sans-serif">`,
    `<title>${esc(title)}</title><rect width="100%" height="100%" fill="#fff"/>`,
    `<text x="${left}" y="22" font-size="16" font-weight="700">${esc(title)}</text>`,
    `<text x="${W - right}" y="22" font-size="11" fill="#555" text-anchor="end">height scale ${vexag === 1 ? '1 : 1 (same as along)' : vexag + ' × exaggerated'}</text>`];
  series.forEach((s, k) => {
    const y0 = top + k * (hPanel + gap), yz = z => y0 + (B.zHi - z) * ppm * vexag;
    o.push(`<g data-profile="${esc(s.label)}">`,
      `<rect x="${left}" y="${y0}" width="${(s.length * ppm).toFixed(1)}" height="${((B.zHi - B.zLo) * ppm * vexag).toFixed(1)}" fill="none" stroke="#999" stroke-width="0.8"/>`,
      `<text x="${left}" y="${y0 - 6}" font-size="12" font-weight="700">${esc(s.label)} <tspan font-weight="400" fill="#555">${esc(s.note || '')}</tspan></text>`);
    for (let z = Math.ceil(B.zLo / step) * step; z <= B.zHi + 1e-9; z += step) {
      o.push(`<line x1="${left - 4}" x2="${left}" y1="${yz(z).toFixed(1)}" y2="${yz(z).toFixed(1)}" stroke="#555"/><text x="${left - 7}" y="${(yz(z) + 3.5).toFixed(1)}" font-size="10" fill="#555" text-anchor="end">${z.toFixed(2)}</text>`);
    }
    s.lines.forEach(l => {
      const col = colourFor(l.name, names);
      l.polys.forEach(p => o.push(`<polyline fill="none" stroke="${col}" stroke-width="1.6" stroke-linejoin="round" data-context="${esc(l.name)}" points="${p.map(([u, z]) => `${(left + u * ppm).toFixed(1)},${yz(z).toFixed(1)}`).join(' ')}"/>`));
    });
    const bar = nice(Math.max(0.1, s.length / 4)), bx = left + s.length * ppm - bar * ppm - 6, by = y0 + (B.zHi - B.zLo) * ppm * vexag - 10;
    o.push(`<line x1="${bx.toFixed(1)}" x2="${(bx + bar * ppm).toFixed(1)}" y1="${by.toFixed(1)}" y2="${by.toFixed(1)}" stroke="#000" stroke-width="2"/><text x="${(bx + bar * ppm / 2).toFixed(1)}" y="${(by - 4).toFixed(1)}" font-size="10" text-anchor="middle">${bar} m</text></g>`);
  });
  names.forEach((n, i) => o.push(`<line x1="${W - right + 14}" x2="${W - right + 36}" y1="${top + 8 + i * 17}" y2="${top + 8 + i * 17}" stroke="${colourFor(n, names)}" stroke-width="2"/><text x="${W - right + 42}" y="${top + 12 + i * 17}" font-size="11">${esc(n)}</text>`));
  if (credit) o.push(`<text x="${left}" y="${H - 14}" font-size="10" fill="#666">${esc(credit)}</text>`);
  o.push('</svg>');
  return o.join('\n');
}

const dxfLayer = (s) => String(s).replace(/[^A-Za-z0-9_$-]+/g, '_').slice(0, 31) || '0';
/** One DXF (R12, ASCII, metres): the profiles stacked downwards, x = distance along, y = height (times `vexag`) plus the stack offset. */
export function toDXF(series, { vexag = 1, title = 'Profiles' } = {}) {
  const B = bounds(series);
  if (!B) throw new Error('No visible model is cut by any of these sections.');
  const hP = (B.zHi - B.zLo) * vexag, gap = Math.max(1, hP * 0.25);
  const names = [...new Set(series.flatMap(s => s.lines.map(l => l.name)))];
  const layers = new Map([['FRAME', 8], ['LABELS', 7], ['AXIS', 8]]);
  names.forEach((n, i) => layers.set(dxfLayer(n), [1, 5, 3, 2, 6, 4, 30, 8, 11, 140][i % 10]));
  const g = []; const add = (...kv) => kv.forEach(x => g.push(String(x)));
  add(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 0, 'ENDSEC');
  add(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LTYPE', 70, 1, 0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, 0, 0, 'ENDTAB');
  add(0, 'TABLE', 2, 'LAYER', 70, layers.size);
  for (const [n, c] of layers) add(0, 'LAYER', 2, n, 70, 0, 62, c, 6, 'CONTINUOUS');
  add(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  const text = (layer, x, y, h, s) => add(0, 'TEXT', 8, layer, 10, x.toFixed(4), 20, y.toFixed(4), 30, 0, 40, h, 1, s);
  const line = (layer, x1, y1, x2, y2) => add(0, 'LINE', 8, layer, 10, x1.toFixed(4), 20, y1.toFixed(4), 30, 0, 11, x2.toFixed(4), 21, y2.toFixed(4), 31, 0);
  text('LABELS', 0, 0.9 * gap + 0.2, 0.25, `${title}  (heights x${vexag}, metres)`);
  series.forEach((s, k) => {
    const yTop = -k * (hP + gap), yBase = yTop - hP, y = z => yBase + (z - B.zLo) * vexag;
    [[0, yBase, s.length, yBase], [s.length, yBase, s.length, yTop], [s.length, yTop, 0, yTop], [0, yTop, 0, yBase]].forEach(q => line('FRAME', ...q));
    text('LABELS', 0, yTop + 0.12, 0.2, `${s.label} ${s.note || ''}`.trim());
    const step = nice(Math.max(0.05, (B.zHi - B.zLo) / 5));
    for (let z = Math.ceil(B.zLo / step) * step; z <= B.zHi + 1e-9; z += step) { line('AXIS', -0.08, y(z), 0, y(z)); text('AXIS', -0.12 - 0.6, y(z) - 0.05, 0.12, z.toFixed(2)); }
    s.lines.forEach(l => l.polys.forEach(p => {
      add(0, 'POLYLINE', 8, dxfLayer(l.name), 66, 1, 70, 0);
      for (const [u, z] of p) add(0, 'VERTEX', 8, dxfLayer(l.name), 10, u.toFixed(4), 20, y(z).toFixed(4), 30, 0);
      add(0, 'SEQEND', 8, dxfLayer(l.name));
    }));
  });
  add(0, 'ENDSEC', 0, 'EOF');
  return g.join('\r\n') + '\r\n';
}
