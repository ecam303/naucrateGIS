// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Print layouts (Project → Layout), modelled on QGIS's layout manager: a page (A4 / A3 /
// Letter, portrait or landscape) holding items that can be moved, resized, switched off and
// styled: the map (the 3D view), title, subtitle, legend, scale bar, north arrow, logos,
// caption, and any number of text boxes and rectangles. A project can hold several layouts.
//
// This module is drawing and geometry only (no DOM, no three.js): the editor (main.js) owns
// the dialog and renders the map; drawLayout() paints a layout onto any 2D canvas at any
// resolution, so the on-screen editor and the exported file are the same drawing.
//
// Units: item positions and sizes are in millimetres on the page, from the top-left corner;
// font sizes in points (1 pt = 0.3528 mm), so a layout prints at the same size at any dpi.
//
// Scale bar: the map is a perspective view, so a true scale exists only in plan view (looking
// straight down) and only at the height of the point looked at; the bar is drawn for that,
// and the caption's {scalenote} says "approximate" when the view is tilted. The map item can
// be given a fixed scale (e.g. 1:50): the view distance is then set so that 1 mm on paper is
// 50 mm at the point looked at.

export const PAGE_SIZES = { A4: [297, 210], A3: [420, 297], A2: [594, 420], Letter: [279.4, 215.9] };
const PT = 0.3528;                               // mm per point

/** A "nice" length for a scale bar about `target` metres long: 1, 2 or 5 × 10^n. */
export function niceLength(target) {
  if (!(target > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(target)));
  const m = target / p;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p;
}
const fmtLen = (m) => m >= 1 ? `${+m.toFixed(m < 10 ? 1 : 0)} m` : m >= 0.01 ? `${+(m * 100).toFixed(m < 0.1 ? 1 : 0)} cm` : `${Math.round(m * 1000)} mm`;

/** Page size in mm, [width, height], for a page spec { size, orient }. */
export function pageMm(page) {
  const [a, b] = PAGE_SIZES[page.size] || PAGE_SIZES.A4;
  return page.orient === 'portrait' ? [Math.min(a, b), Math.max(a, b)] : [Math.max(a, b), Math.min(a, b)];
}

/**
 * A layout holds PAGES; each page has its own items. `L.items` is the items of the page being
 * edited (L.cur), as a hidden accessor, so the editor code keeps working on "the page" and the
 * saved file lists each page's items once. Layouts saved before pages existed (a flat `items`
 * list) become a layout of one page here.
 */
export function ensurePages(L) {
  if (!L.pages) { L.pages = [{ id: nid('pg'), name: 'Page 1', items: Array.isArray(L.items) ? L.items : [] }]; }
  for (const [i, pg] of L.pages.entries()) { pg.id ||= nid('pg'); pg.name ||= `Page ${i + 1}`; pg.items ||= []; }
  if (!Object.getOwnPropertyDescriptor(L, 'cur') || Object.getOwnPropertyDescriptor(L, 'cur').enumerable) {
    delete L.items;
    Object.defineProperty(L, 'cur', { value: Math.min(L.cur || 0, L.pages.length - 1), writable: true, enumerable: false, configurable: true });
    Object.defineProperty(L, 'items', { get() { return this.pages[this.cur].items; }, set(v) { this.pages[this.cur].items = v; }, enumerable: false, configurable: true });
  }
  return L;
}
/** A page's items from a layout, as laid out for `page` (index). */
export const pageItems = (L, i = L.cur || 0) => L.pages[i]?.items || [];

let idSeq = 0;
const nid = (t) => `${t}${Date.now().toString(36)}${(idSeq++).toString(36)}`;

/** A new layout with the standard items placed for its page. */
export function defaultLayout(name, page = { size: 'A4', orient: 'landscape', dpi: 300 }, texts = {}) {
  const [W, H] = pageMm(page), m = 10;
  const portrait = page.orient === 'portrait';
  const mapY = 28, footH = 20, mapH = H - mapY - footH - m + 4, mapW = W - 2 * m;
  const it = (type, x, y, w, h, extra = {}) => ({ id: nid(type), type, name: extra.name || type, x, y, w, h, visible: true, frame: false, bg: null, ...extra });
  return ensurePages({
    id: nid('lay'), name, page: { size: page.size, orient: page.orient, dpi: page.dpi || 300 },
    items: [
      it('map', m, mapY, mapW, mapH, { name: 'Map', frame: true, frameColor: '#2c2c2a', frameWidth: 0.35, scale: null, labels: true }),
      it('text', m, 7, W - 2 * m - 80, 11, { name: 'Title', role: 'title', text: texts.title || '{project}', fontSize: 20, bold: true, color: '#1f1f1d', align: 'left' }),
      it('text', m, 18, W - 2 * m - 80, 7, { name: 'Subtitle', role: 'subtitle', text: texts.subtitle || '', fontSize: 11, color: '#5f5d56', align: 'left' }),
      it('legend', m + 4, mapY + mapH - 4 - (portrait ? 50 : 45), portrait ? 80 : 75, portrait ? 50 : 45,
        { name: 'Legend', title: 'Legend', fontSize: 8, exclude: [], bg: '#ffffff', bgOpacity: 0.92, frame: true, frameColor: '#9a988f', frameWidth: 0.25, autoHeight: true }),
      it('scale', m + mapW - 54, mapY + mapH - 16, 50, 12, { name: 'Scale bar', segments: 4, fontSize: 8, ratio: false, bg: '#ffffff', bgOpacity: 0.92, frame: true, frameColor: '#9a988f', frameWidth: 0.25 }),
      it('north', m + mapW - 16, mapY + 4, 12, 15, { name: 'North arrow', bg: '#ffffff', bgOpacity: 0.92, frame: true, frameColor: '#9a988f', frameWidth: 0.25 }),
      it('text', m, H - m - footH + 6, W - 2 * m - 85, 13, { name: 'Caption', role: 'caption', text: texts.caption || '{project} · {date}\n{scalenote} · {crs}', fontSize: 9, color: '#2c2c2a', align: 'left' }),
      it('logos', W - m - 80, H - m - footH + 7, 80, 11, { name: 'Logos', align: 'right' }),
    ],
  });
}

/** Add a page to the layout (standard items, texts copied from the first page) and make it current. */
export function addPage(L, texts = {}) {
  const D = defaultLayout(L.name, L.page, texts);
  const first = L.pages[0].items;
  for (const it of D.items) {
    const old = it.role && first.find(x => x.role === it.role);
    if (old && it.type === 'text') it.text = old.text;
  }
  L.pages.push({ id: nid('pg'), name: `Page ${L.pages.length + 1}`, items: D.items });
  L.cur = L.pages.length - 1;
  return L.pages[L.cur];
}

/** Change the page; items keep their place relative to the page (scaled with it). */
export function setPage(L, page) {
  const [w0, h0] = pageMm(L.page);
  L.page = { ...L.page, ...page };
  const [w1, h1] = pageMm(L.page), kx = w1 / w0, ky = h1 / h0;
  for (const pg of L.pages) for (const it of pg.items) { it.x *= kx; it.w *= kx; it.y *= ky; it.h *= ky; }
}

export function newItem(type, L) {
  const [W, H] = pageMm(L.page);
  if (type === 'text') return { id: nid('text'), type: 'text', name: 'Text', x: W / 2 - 30, y: H / 2 - 6, w: 60, h: 12, visible: true, frame: false, bg: null, text: 'Text', fontSize: 11, color: '#1f1f1d', align: 'left' };
  if (type === 'rect') return { id: nid('rect'), type: 'rect', name: 'Rectangle', x: W / 2 - 25, y: H / 2 - 15, w: 50, h: 30, visible: true, frame: true, frameColor: '#1f1f1d', frameWidth: 0.35, bg: null, bgOpacity: 1 };
  if (type === 'map') {
    const n = L.items.filter(i => i.type === 'map').length;        // the second, third… map is an inset
    const tag = String.fromCharCode(64 + Math.max(1, n));
    return { id: nid('map'), type: 'map', name: `Inset ${tag}`, inset: true, tag, locator: true, x: 14, y: 32, w: 80, h: 60, visible: true, frame: true, frameColor: '#1f1f1d', frameWidth: 0.6, bg: null, scale: null, labels: true, camera: null };
  }
  if (type === 'image') return { id: nid('image'), type: 'image', name: 'Picture', x: W / 2 - 25, y: H / 2 - 20, w: 50, h: 40, visible: true, frame: false, bg: null, src: null };
  return null;
}

/** Replace {project}, {date}, {crs}, {scale}, {scalenote}, {title} in a text. */
export function fillText(t, vars) {
  return String(t || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
}

/** Wrap text to a width (font set on c). Keeps explicit line breaks. */
function wrap(c, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      const t = line + word;
      if (line && c.measureText(t.trimEnd()).width > maxW) { out.push(line.trimEnd()); line = word.trimStart(); }
      else line = t;
    }
    out.push(line.trimEnd());
  }
  return out;
}
function rgba(hex, a = 1) {
  const h = String(hex || '#ffffff').replace('#', ''), n = parseInt(h.length === 3 ? h.split('').map(x => x + x).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/**
 * Legend content height in mm for a legend item and its groups (used for auto height).
 * groups: [{ title, items: [{ color, image?, label }], gradient?: { stops, min, max, unit } }]
 */
function legendLines(c, it, groups, px, u) {
  const fs = (it.fontSize || 8) * PT * px, sw = fs * 1.15, lh = fs * 1.55, padX = 2.5 * px;
  const maxW = it.w * px - 2 * padX;
  const rows = [];
  if (it.title) { c.font = `600 ${fs * 1.2}px ${u}`; for (const l of wrap(c, it.title, maxW)) rows.push({ kind: 'head', text: l, h: lh * 1.2 }); }
  for (const g of groups) {
    c.font = `600 ${fs}px ${u}`;
    wrap(c, g.title, maxW).forEach(l => rows.push({ kind: 'group', text: l, h: lh }));
    c.font = `italic 400 ${fs}px ${u}`;
    if (g.subtitle) wrap(c, g.subtitle, maxW).forEach(l => rows.push({ kind: 'sub', text: l, h: lh * 0.95 }));
    c.font = `400 ${fs}px ${u}`;
    for (const e of g.items || []) {
      const ls = wrap(c, e.label, maxW - sw - 1.5 * px);
      ls.forEach((l, k) => rows.push({ kind: 'item', text: l, h: lh * (k ? 0.85 : 1), sw: k === 0 ? e : null }));
    }
    if (g.gradient) rows.push({ kind: 'grad', g: g.gradient, h: lh * 2 });
    rows.push({ kind: 'gap', h: lh * 0.35 });
  }
  return { rows, fs, sw, padX, total: rows.reduce((s, r) => s + r.h, 0) + 2 * px };
}

/**
 * Paint layout L on a 2D context at `px` pixels per mm.
 * assets: { map: canvas rendered for the map item (same aspect), mapInfo: { mPerMm (metres per
 *   paper mm at the point looked at), tilted, bearing }, legend: groups, logos: [img],
 *   images: Map(src -> img), vars: {...} for texts }
 * opts: { selected: id, editing: bool } draws selection handles and placeholders.
 */
export function drawLayout(c, L, px, assets, opts = {}) {
  const [W, H] = pageMm(L.page);
  const items = opts.pageIndex != null ? pageItems(L, opts.pageIndex) : L.items;
  const u = '"Segoe UI", system-ui, sans-serif';
  c.save();
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, W * px, H * px);
  const info0 = assets.mapInfo || {}, info = info0;
  const vars = { ...(assets.vars || {}) };
  if (info.mPerMm > 0) vars.scale = `1:${Math.round(info.mPerMm * 1000).toLocaleString('en-GB')}`;
  vars.scalenote = !info.mPerMm ? '' : info.tilted ? 'Scale approximate (tilted view: true at the centre of the view only)' : `Scale ${vars.scale} at the centre of the view (plan view)`;
  for (const it of items) {
    if (!it.visible) continue;
    const x = it.x * px, y = it.y * px, w = it.w * px, h = it.h * px;
    const info = (it.mapId && assets.maps?.get(it.mapId)?.info) || info0;
    c.save();
    c.beginPath(); c.rect(x, y, w, h); c.clip();
    if (it.bg) { c.fillStyle = rgba(it.bg, it.bgOpacity ?? 1); c.fillRect(x, y, w, h); }
    if (it.type === 'map') {
      const mc = assets.maps ? assets.maps.get(it.id)?.canvas : assets.map;      // every map item has its own picture
      if (mc) c.drawImage(mc, x, y, w, h);
      const vp = !it.inset && info.vp;                                // locator boxes: where each inset looks, on the main map
      if (mc && vp) for (const o of items) {
        if (o.type !== 'map' || !o.inset || !o.visible || !o.locator) continue;
        const cs = assets.maps?.get(o.id)?.info?.corners; if (!cs) continue;
        const P = cs.map(([X, Y, Z]) => { const cw = vp[3] * X + vp[7] * Y + vp[11] * Z + vp[15]; if (cw <= 0) return null;
          return [x + ((vp[0] * X + vp[4] * Y + vp[8] * Z + vp[12]) / cw * 0.5 + 0.5) * w, y + (1 - ((vp[1] * X + vp[5] * Y + vp[9] * Z + vp[13]) / cw * 0.5 + 0.5)) * h]; });
        if (P.some(p => !p)) continue;
        c.save(); c.strokeStyle = o.frameColor || '#1f1f1d'; c.lineWidth = Math.max(1, 0.5 * px); c.setLineDash([2 * px, 1 * px]);
        c.beginPath(); P.forEach(([a, b], k) => (k ? c.lineTo(a, b) : c.moveTo(a, b))); c.closePath(); c.stroke(); c.setLineDash([]);
        const r = 2.6 * px, lx = Math.min(...P.map(p => p[0])) + r, ly = Math.min(...P.map(p => p[1])) + r;
        c.fillStyle = o.frameColor || '#1f1f1d'; c.beginPath(); c.arc(lx, ly, r, 0, 7); c.fill();
        c.fillStyle = '#fff'; c.font = `700 ${r * 1.25}px ${u}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(o.tag || '', lx, ly + r * 0.05); c.restore();
      }
      else { c.fillStyle = '#e7e5df'; c.fillRect(x, y, w, h); c.fillStyle = '#6f6e68'; c.font = `${4 * px}px ${u}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('Map (Refresh map)', x + w / 2, y + h / 2); }
    } else if (it.type === 'text') {
      const fs = (it.fontSize || 10) * PT * px;
      c.font = `${it.italic ? 'italic ' : ''}${it.bold ? 700 : 400} ${fs}px ${u}`;
      c.fillStyle = it.color || '#1f1f1d'; c.textBaseline = 'top';
      c.textAlign = it.align === 'center' ? 'center' : it.align === 'right' ? 'right' : 'left';
      const tx = it.align === 'center' ? x + w / 2 : it.align === 'right' ? x + w - 1 * px : x + (it.bg || it.frame ? 1.5 * px : 0);
      let ty = y + (it.bg || it.frame ? 1 * px : 0);
      const text = fillText(it.text, vars);
      if (!text && opts.editing) { c.fillStyle = '#b4b2a9'; c.fillText(`(${it.name || 'text'})`, tx, ty); }
      for (const line of wrap(c, text, w - 2 * px)) { c.fillText(line, tx, ty); ty += fs * 1.25; }
    } else if (it.type === 'legend') {
      // the item's choices: which layers, their names, the "what it shows" line, which entries
      const groups = (assets.legend || []).filter(g => !(it.exclude || []).includes(g.title)).map(g => ({ ...g,
        title: it.rename?.[g.title] || g.title, subtitle: (it.noSub || []).includes(g.title) ? null : g.subtitle,
        items: (g.items || []).filter(e => !(it.hideItems || []).includes(`${g.title}\u0001${e.label}`)) }));
      const { rows, fs, sw, padX, total } = legendLines(c, it, groups, px, u);
      // auto height: the legend grows or shrinks with its content, keeping its bottom edge
      // (it sits in the lower corner of the map) unless anchored at the top
      if (it.autoHeight && Math.abs(total / px - it.h) > 0.3 && !opts.noAuto) {
        const nh = Math.max(8, total / px);
        if (it.anchor !== 'top') it.y = Math.max(0, it.y + it.h - nh);
        it.h = nh;
        c.restore(); c.save(); c.beginPath(); c.rect(it.x * px, it.y * px, it.w * px, it.h * px); c.clip();
        if (it.bg) { c.fillStyle = rgba(it.bg, it.bgOpacity ?? 1); c.fillRect(it.x * px, it.y * px, it.w * px, it.h * px); }
      }
      const x = it.x * px, y = it.y * px, w = it.w * px;
      let yy = y + 1 * px;
      c.textBaseline = 'middle'; c.textAlign = 'left';
      for (const r of rows) {
        if (r.kind === 'head') { c.font = `600 ${fs * 1.2}px ${u}`; c.fillStyle = '#1f1f1d'; c.fillText(r.text, x + padX, yy + r.h / 2); }
        else if (r.kind === 'group') { c.font = `600 ${fs}px ${u}`; c.fillStyle = '#1f1f1d'; c.fillText(r.text, x + padX, yy + r.h / 2); }
        else if (r.kind === 'sub') { c.font = `italic 400 ${fs}px ${u}`; c.fillStyle = '#5f5d56'; c.fillText(r.text, x + padX, yy + r.h / 2); }
        else if (r.kind === 'item') {
          if (r.sw) {
            const sy = yy + (r.h - sw) / 2;
            if (r.sw.image?.naturalWidth) { try { c.drawImage(r.sw.image, x + padX, sy, sw, sw); } catch { /* not loaded */ } }
            else { c.fillStyle = r.sw.color || '#888'; c.fillRect(x + padX, sy, sw, sw); c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = Math.max(1, 0.15 * px); c.strokeRect(x + padX, sy, sw, sw); }
          }
          c.font = `400 ${fs}px ${u}`; c.fillStyle = '#2c2c2a'; c.fillText(r.text, x + padX + sw + 1.5 * px, yy + r.h / 2);
        } else if (r.kind === 'grad') {
          const gw = Math.min(w - 2 * padX, 45 * px), gr = c.createLinearGradient(x + padX, 0, x + padX + gw, 0);
          r.g.stops.forEach((s, i) => gr.addColorStop(i / (r.g.stops.length - 1), s));
          c.fillStyle = gr; c.fillRect(x + padX, yy + 0.5 * px, gw, fs * 0.9);
          c.font = `400 ${fs * 0.9}px ${u}`; c.fillStyle = '#2c2c2a'; c.textBaseline = 'top';
          c.fillText(String(r.g.min), x + padX, yy + fs * 1.15);
          c.textAlign = 'right'; c.fillText(`${r.g.max} ${r.g.unit || ''}`, x + padX + gw, yy + fs * 1.15); c.textAlign = 'left'; c.textBaseline = 'middle';
        }
        yy += r.h;
      }
    } else if (it.type === 'scale') {
      const fs = (it.fontSize || 8) * PT * px;
      if (info.mPerMm > 0) {
        const n = Math.max(1, Math.min(10, it.segments || 4));
        const L0 = niceLength((it.w - 8) * info.mPerMm), barMm = L0 / info.mPerMm, bx = x + (w - barMm * px) / 2, bh = Math.min(2 * px, h * 0.18);
        const by = y + h - bh - (it.ratio ? fs * 1.6 : 2 * px);
        for (let i = 0; i < n; i++) { c.fillStyle = i % 2 ? '#ffffff' : '#1f1f1d'; c.fillRect(bx + i * barMm * px / n, by, barMm * px / n, bh); }
        c.strokeStyle = '#1f1f1d'; c.lineWidth = Math.max(1, 0.2 * px); c.strokeRect(bx, by, barMm * px, bh);
        c.font = `500 ${fs}px ${u}`; c.fillStyle = '#1f1f1d'; c.textAlign = 'center'; c.textBaseline = 'bottom';
        c.fillText('0', bx, by - 0.6 * px); c.fillText(fmtLen(L0 / 2), bx + barMm * px / 2, by - 0.6 * px); c.fillText(fmtLen(L0), bx + barMm * px, by - 0.6 * px);
        if (it.ratio) { c.textBaseline = 'top'; c.fillText(`${info.tilted ? '≈ ' : ''}${vars.scale}`, x + w / 2, by + bh + 0.6 * px); }
      } else if (opts.editing) { c.fillStyle = '#6f6e68'; c.font = `${fs}px ${u}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('scale bar (refresh map)', x + w / 2, y + h / 2); }
    } else if (it.type === 'north') {
      const r = Math.min(w, h) * 0.38, cx = x + w / 2, cy = y + h / 2;
      c.translate(cx, cy); c.rotate(-(info.bearing || 0) * Math.PI / 180);
      c.beginPath(); c.moveTo(0, -r); c.lineTo(r * 0.42, r * 0.3); c.lineTo(0, r * 0.05); c.closePath(); c.fillStyle = '#1f1f1d'; c.fill();
      c.beginPath(); c.moveTo(0, -r); c.lineTo(-r * 0.42, r * 0.3); c.lineTo(0, r * 0.05); c.closePath(); c.fillStyle = '#ffffff'; c.fill();
      c.strokeStyle = '#1f1f1d'; c.lineWidth = Math.max(1, 0.2 * px); c.stroke();
      c.font = `700 ${r * 0.62}px ${u}`; c.fillStyle = '#1f1f1d'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('N', 0, r * 0.78);
      c.setTransform(1, 0, 0, 1, 0, 0);
    } else if (it.type === 'logos') {
      const imgs = (assets.logos || []).filter(i => i?.naturalWidth);
      const gap = 3 * px, ws = imgs.map(i => i.naturalWidth * h / i.naturalHeight), tot = ws.reduce((s, v) => s + v, 0) + gap * Math.max(0, imgs.length - 1);
      const k = tot > w ? w / tot : 1;
      let xx = it.align === 'left' ? x : it.align === 'center' ? x + (w - tot * k) / 2 : x + w - tot * k;
      imgs.forEach((im, i) => { c.drawImage(im, xx, y + (h - h * k) / 2, ws[i] * k, h * k); xx += (ws[i] + gap) * k; });
    } else if (it.type === 'image') {
      const im = it.src && assets.images?.get(it.src);
      if (im?.naturalWidth) { const k = Math.min(w / im.naturalWidth, h / im.naturalHeight); c.drawImage(im, x + (w - im.naturalWidth * k) / 2, y + (h - im.naturalHeight * k) / 2, im.naturalWidth * k, im.naturalHeight * k); }
      else if (opts.editing) { c.fillStyle = '#e7e5df'; c.fillRect(x, y, w, h); c.fillStyle = '#6f6e68'; c.font = `${3.5 * px}px ${u}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('Picture: choose a file', x + w / 2, y + h / 2); }
    }
    c.restore();
    if (it.type === 'map' && it.inset && it.tag) {                  // inset letter, top-left
      const r = Math.min(4.2 * px, it.h * px / 3), bx = it.x * px + r + 1 * px, by = it.y * px + r + 1 * px;
      c.fillStyle = '#1f1f1d'; c.beginPath(); c.arc(bx, by, r, 0, 7); c.fill(); c.strokeStyle = '#fff'; c.lineWidth = Math.max(1, 0.3 * px); c.stroke();
      c.fillStyle = '#fff'; c.font = `700 ${r * 1.2}px ${u}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(it.tag, bx, by + r * 0.05);
    }
    if (it.frame) { c.strokeStyle = it.frameColor || '#1f1f1d'; c.lineWidth = Math.max(1, (it.frameWidth || 0.3) * px); c.strokeRect(it.x * px, it.y * px, it.w * px, it.h * px); }
  }
  // selection
  const sel = opts.selected && items.find(i => i.id === opts.selected);
  if (sel) {
    const x = sel.x * px, y = sel.y * px, w = sel.w * px, h = sel.h * px;
    c.setLineDash([4, 3]); c.strokeStyle = '#ee5a24'; c.lineWidth = 1.5; c.strokeRect(x, y, w, h); c.setLineDash([]);
    c.fillStyle = '#ffffff'; c.strokeStyle = '#ee5a24';
    for (const [hx, hy] of handlePoints(sel, px)) { c.fillRect(hx - 4, hy - 4, 8, 8); c.strokeRect(hx - 4, hy - 4, 8, 8); }
  }
  c.restore();
}

/** The 8 resize handles of an item, in canvas pixels: [x, y, code]. */
// ---- adjusting a map inside its frame (zoom, move, turn, plan view) without going back to the 3D view ----
// A layout map keeps a camera: { position, target } in real-world coordinates (E, N, Z). These are plain functions of that
// camera, so they are tested in Node. "Looked-at point" = target; it stays at its height, so a fixed scale stays true there.
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], len3 = (v) => Math.hypot(v[0], v[1], v[2]);
/** The directions on the page, on the ground: `right` (towards the right edge) and `up` (towards the top edge), unit vectors in E, N;
 *  `elev` = sine of the angle the view makes with the ground (1 straight down, small when looking along it). */
export function mapAxes(cam) {
  const f = sub3(cam.target, cam.position), L = len3(f) || 1, h = Math.hypot(f[0], f[1]);
  // straight down the look direction has no compass bearing: north is then up the page (how the 3D view shows a plan)
  const up = h / L < 1e-4 ? [0, 1] : [f[0] / h, f[1] / h];
  return { right: [up[1], -up[0]], up, elev: Math.abs(f[2]) / L, dist: L };
}
/** Zoom by a factor (> 1 = closer). With a fixed scale the scale changes (1:200 → 1:160); without, the camera moves along its line of sight. */
export function mapZoom(cam, scale, factor) {
  if (scale > 0) return { camera: cam, scale: Math.max(1, Math.round(scale / factor)) };
  const d = sub3(cam.position, cam.target);
  return { camera: { position: cam.target.map((t, i) => t + d[i] / factor), target: [...cam.target] }, scale: scale || null };
}
/** Move what the frame shows by (dxMm, dyMm) on the page: +x = the picture moves right, +y = down (as a mouse drag). `mPerMm` =
 *  metres per page millimetre at the looked-at point. The camera and its target move together along the ground, so heights,
 *  direction, tilt and scale stay. In a tilted view a millimetre up the page is more ground than a millimetre across (÷ elev). */
export function mapPan(cam, dxMm, dyMm, mPerMm) {
  const a = mapAxes(cam), e = Math.max(0.15, a.elev), mx = -dxMm * mPerMm, my = dyMm * mPerMm / e;
  const d = [a.right[0] * mx + a.up[0] * my, a.right[1] * mx + a.up[1] * my, 0];
  return { position: cam.position.map((v, i) => v + d[i]), target: cam.target.map((v, i) => v + d[i]) };
}
/** Turn the map about the looked-at point by `deg` (clockwise on the page = the bearing at the top grows). Tilt and distance stay. */
export function mapTurn(cam, deg) {
  const r = -deg * Math.PI / 180, d = sub3(cam.position, cam.target), c = Math.cos(r), s = Math.sin(r);
  return { position: [cam.target[0] + d[0] * c - d[1] * s, cam.target[1] + d[0] * s + d[1] * c, cam.position[2]], target: [...cam.target] };
}
/** Plan view, north up: straight above the looked-at point at the same distance (a hair south of it, so "up the page" is defined as north). */
export function mapPlan(cam) {
  const L = len3(sub3(cam.position, cam.target)) || 1;
  return { position: [cam.target[0], cam.target[1] - L * 1e-4, cam.target[2] + L], target: [...cam.target] };
}

export function handlePoints(it, px) {
  const x = it.x * px, y = it.y * px, w = it.w * px, h = it.h * px;
  return [[x, y, 'nw'], [x + w / 2, y, 'n'], [x + w, y, 'ne'], [x + w, y + h / 2, 'e'], [x + w, y + h, 'se'], [x + w / 2, y + h, 's'], [x, y + h, 'sw'], [x, y + h / 2, 'w']];
}
/** What is under (cx, cy) canvas px: { item, handle } (top-most first; handles of the selected item first). */
export function hitTest(L, px, cx, cy, selectedId) {
  const sel = selectedId && L.items.find(i => i.id === selectedId);
  if (sel) for (const [hx, hy, code] of handlePoints(sel, px)) if (Math.abs(cx - hx) <= 6 && Math.abs(cy - hy) <= 6) return { item: sel, handle: code };
  for (let i = L.items.length - 1; i >= 0; i--) {
    const it = L.items[i];
    if (!it.visible) continue;
    if (cx >= it.x * px && cx <= (it.x + it.w) * px && cy >= it.y * px && cy <= (it.y + it.h) * px) return { item: it, handle: null };
  }
  return null;
}

/**
 * A PDF with one page per JPEG, each sized wMm × hMm. Written by hand (PDF 1.4: catalog, pages,
 * per page a page object, a content stream drawing the image and the image as a DCTDecode
 * XObject), so no library is needed. The PDF prints at the true page size; the text is part of
 * the pictures (not selectable). `pages` = [{ jpeg, pxW, pxH }].
 */
export function jpegsToPdf(pages, wMm, hMm) {
  const wPt = wMm / 25.4 * 72, hPt = hMm / 25.4 * 72, n = pages.length;
  const enc = new TextEncoder(), parts = [], offsets = [];
  let len = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (k, body) => { offsets[k] = len; push(`${k} 0 obj\n`); for (const b of [].concat(body)) push(b); push('\nendobj\n'); };
  // objects: 1 catalog, 2 pages, then for page i: 3+3i page, 4+3i content, 5+3i image
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + 3 * i} 0 R`).join(' ')}] /Count ${n} >>`);
  pages.forEach((pg, i) => {
    obj(3 + 3 * i, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt.toFixed(2)} ${hPt.toFixed(2)}] /Resources << /XObject << /Im0 ${5 + 3 * i} 0 R >> >> /Contents ${4 + 3 * i} 0 R >>`);
    const content = `q ${wPt.toFixed(2)} 0 0 ${hPt.toFixed(2)} 0 0 cm /Im0 Do Q`;
    obj(4 + 3 * i, [`<< /Length ${content.length} >>\nstream\n`, content, '\nendstream']);
    obj(5 + 3 * i, [`<< /Type /XObject /Subtype /Image /Width ${pg.pxW} /Height ${pg.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpeg.length} >>\nstream\n`, pg.jpeg, '\nendstream']);
  });
  const total = 3 + 3 * n, xref = len;
  push(`xref\n0 ${total}\n0000000000 65535 f \n${Array.from({ length: total - 1 }, (_, k) => `${String(offsets[k + 1]).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
/** A one-page PDF holding a JPEG of the page (bytes), sized wMm × hMm. */
export const jpegToPdf = (jpeg, pxW, pxH, wMm, hMm) => jpegsToPdf([{ jpeg, pxW, pxH }], wMm, hMm);
