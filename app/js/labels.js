// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Labels drawn over the 3D view (HTML, so text stays sharp at any zoom).
//
// Sets of labels are registered by name ("models", "layer:<id>", "section"); each label is
// a 3D position in the scene's local frame, a text, a style and an id:
//   'map'      dark text with a white halo (models, database layers)
//   'section'  black text on a white box, placed directly over a context in a section
// On every redraw the labels are projected to the screen; labels behind the camera or
// off screen are hidden, and a label that would overlap one already placed is skipped
// (moved labels first, then section labels, then in the order given).
//
// Moving labels: drag a label to place it somewhere else. A section label moves within
// the section face (its plane); any other label moves horizontally at its own height, so
// it stays put when the view turns. A moved label keeps a thin leader line to the point it
// labels, and is never dropped for overlapping. Double-click a moved label to put it back.
// The new positions are reported through onMove(id, pos | null) and saved by the caller.
// drawTo() paints the same labels (and leader lines) onto a 2D canvas, for "Export JPG".

import * as THREE from 'three';

const MAX = 600;                 // labels drawn at once
const v = new THREE.Vector3();
const SVGNS = 'http://www.w3.org/2000/svg';

export class Labels {
  constructor(container, camera, canvas, { onMove } = {}) {
    this.box = container;
    this.camera = camera;
    this.canvas = canvas;
    this.onMove = onMove || (() => {});
    this.sets = new Map();       // name -> { items: [{ id, pos, anchor?, plane?, text, style }], on }
    this.pool = [];
    this.placed = [];            // last layout: [{ x, y, w, h, cx, cy, ax?, ay?, text, style, item }]
    this.svg = document.createElementNS(SVGNS, 'svg');
    this.svg.setAttribute('class', 'lbl-leaders');
    container.appendChild(this.svg);
    this.drag = null;
    this.hide = null;            // (name) => true: leave that set out for now (e.g. while a section is on)
  }

  set(name, items, on = true) { this.sets.set(name, { items, on }); }
  remove(name) { this.sets.delete(name); }
  removeWhere(test) { for (const k of [...this.sets.keys()]) if (test(k)) this.sets.delete(k); }
  has(name) { return this.sets.has(name); }

  project(p, camera = this.camera, W = this.canvas.clientWidth, H = this.canvas.clientHeight) {
    v.copy(p).project(camera);
    if (v.z > 1 || v.z < -1) return null;
    return [(v.x + 1) / 2 * W, (1 - v.y) / 2 * H];
  }

  update() {
    this.placed = this.layoutFor(this.camera, this.canvas.clientWidth, this.canvas.clientHeight);
    this.updateDom();
  }

  /** Place the labels for a camera and a view W × H (logical px): the screen, or a print map. */
  layoutFor(camera, W, H) {
    const rank = (it, name) => (it.anchor ? 0 : name === 'section' ? 1 : 2);
    const all = [];
    for (const [name, s] of this.sets) if (s.on && !this.hide?.(name)) s.items.forEach((it, i) => all.push({ it, name, i }));
    all.sort((a, b) => rank(a.it, a.name) - rank(b.it, b.name) || a.i - b.i);
    const taken = [];
    const placed = [];
    for (const { it } of all) {
      if (placed.length >= MAX) break;
      const s = this.project(it.pos, camera, W, H);
      if (!s) continue;
      const [x, y] = s;
      if (x < -40 || y < -20 || x > W + 40 || y > H + 20) continue;
      const sec = it.style === 'section';
      const w = it.text.length * (sec ? 7.6 : 7) + (sec ? 10 : 4), h = sec ? 20 : 16;
      const r = { x: x - w / 2, y: y - h / 2, w, h };
      if (!it.anchor && taken.some(t => r.x < t.x + t.w && t.x < r.x + r.w && r.y < t.y + t.h && t.y < r.y + r.h)) continue;
      taken.push(r);
      const a = it.anchor ? this.project(it.anchor, camera, W, H) : null;
      placed.push({ ...r, cx: x, cy: y, ax: a?.[0], ay: a?.[1], text: it.text, style: it.style, item: it });
    }
    return placed;
  }

  updateDom() {
    while (this.pool.length < this.placed.length) this.pool.push(this.makeDiv());
    this.pool.forEach((d, i) => {
      const p = this.placed[i];
      if (!p) { d.hidden = true; d._p = null; return; }
      d.hidden = false;
      d._p = p;
      d.className = `lbl ${p.style}${p.item.anchor ? ' moved' : ''}`;
      d.title = p.item.anchor ? 'Drag to move · double-click to put it back' : 'Drag to move this label';
      if (d.textContent !== p.text) d.textContent = p.text;
      d.style.transform = `translate(${Math.round(p.cx)}px, ${Math.round(p.cy)}px) translate(-50%, -50%)`;
    });
    // leader lines from moved labels to what they label
    this.svg.innerHTML = this.placed.filter(p => p.ax !== undefined)
      .map(p => `<line x1="${p.ax}" y1="${p.ay}" x2="${p.cx}" y2="${p.cy}"/><circle cx="${p.ax}" cy="${p.ay}" r="2.5"/>`).join('');
  }

  makeDiv() {
    const d = document.createElement('div');
    this.box.appendChild(d);
    d.addEventListener('pointerdown', (e) => {
      const p = d._p;
      if (!p || e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      d.setPointerCapture(e.pointerId);
      const it = p.item;
      // the surface the label slides on: the section face, or level at its own height
      const plane = it.plane || new THREE.Plane(new THREE.Vector3(0, 0, 1), -(it.anchor || it.pos).z);
      this.drag = { it, plane, anchor: (it.anchor || it.pos).clone(), moved: false };
    });
    d.addEventListener('pointermove', (e) => {
      const g = this.drag;
      if (!g || !d.hasPointerCapture(e.pointerId)) return;
      const r = this.canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, this.camera);
      const hit = ray.ray.intersectPlane(g.plane, new THREE.Vector3());
      if (!hit) return;
      g.it.pos = hit; g.it.anchor = g.anchor; g.moved = true;
      this.update();
    });
    const end = (e) => {
      const g = this.drag;
      if (!g) return;
      this.drag = null;
      if (d.hasPointerCapture(e.pointerId)) d.releasePointerCapture(e.pointerId);
      if (g.moved) this.onMove(g.it.id, g.it.pos.clone());
    };
    d.addEventListener('pointerup', end);
    d.addEventListener('pointercancel', end);
    d.addEventListener('dblclick', (e) => {
      const it = d._p?.item;
      if (!it?.anchor) return;
      e.stopPropagation();
      it.pos = it.anchor; it.anchor = undefined;
      this.onMove(it.id, null);
      this.update();
    });
    return d;
  }

  /** Paint the labels laid out by the last update() onto a 2D context, scaled. */
  drawTo(ctx, scale, placed = this.placed) {
    const keep = this.placed; this.placed = placed;
    try { this._drawTo(ctx, scale); } finally { this.placed = keep; }
  }
  _drawTo(ctx, scale) {
    ctx.save();
    ctx.strokeStyle = '#000'; ctx.fillStyle = '#000'; ctx.lineWidth = Math.max(1, scale);
    for (const p of this.placed) {
      if (p.ax === undefined) continue;
      ctx.beginPath(); ctx.moveTo(p.ax * scale, p.ay * scale); ctx.lineTo(p.cx * scale, p.cy * scale); ctx.stroke();
      ctx.beginPath(); ctx.arc(p.ax * scale, p.ay * scale, 2.5 * scale, 0, Math.PI * 2); ctx.fill();
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const p of this.placed) {
      const sec = p.style === 'section';
      ctx.font = `${sec ? 600 : 500} ${Math.round((sec ? 13 : 12) * scale)}px system-ui, sans-serif`;
      const tw = ctx.measureText(p.text).width;
      const x = p.cx * scale, y = p.cy * scale;
      if (sec) {
        const pw = tw + 10 * scale, ph = 19 * scale;
        ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#000000'; ctx.lineWidth = Math.max(1, scale);
        ctx.fillRect(x - pw / 2, y - ph / 2, pw, ph); ctx.strokeRect(x - pw / 2, y - ph / 2, pw, ph);
        ctx.fillStyle = '#000000'; ctx.fillText(p.text, x, y + scale * 0.5);
      } else {
        ctx.lineWidth = 3 * scale; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.strokeText(p.text, x, y);
        ctx.fillStyle = '#1f1f1d'; ctx.fillText(p.text, x, y);
      }
    }
    ctx.restore();
  }
}
