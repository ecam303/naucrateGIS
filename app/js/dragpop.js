// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// The find / context pop-ups (and any other element given the class "popup") can be moved by dragging their title (or the thin strip
// at the top). The new place is kept while the pop-up is used again with other content; double-click the title to put it back.
// Pointer events, so mouse, pen and touch all work. The text, tables, buttons and links inside never start a drag.
const GRIP = 22;                               // px of the top edge that also drags (the title is usually the first thing there)
const moved = new WeakMap();                   // popup -> { left, top } in px of its offset parent
export function initDraggablePopups(selector = '.popup') {
  const popups = [...document.querySelectorAll(selector)];
  for (const p of popups) {
    p.style.touchAction = 'pan-y';
    p.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (e.target.closest('button, a, input, select, textarea, label, summary, td, th, pre, code, .no-drag')) return;
      const r = p.getBoundingClientRect(), onTitle = !!e.target.closest('h1, h2, h3, h4, .pop-title'), onStrip = e.clientY - r.top <= GRIP;
      if (!onTitle && !onStrip) return;
      const par = p.offsetParent || document.body, pr = par.getBoundingClientRect();
      const now = performance.now(), last = p._lastDown;                 // a second press on the title within 350 ms = double-click: back to the usual place
      p._lastDown = onTitle ? { t: now, x: e.clientX, y: e.clientY } : null;
      if (onTitle && last && now - last.t < 350 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 8) { p.style.left = p.style.top = p.style.right = p.style.bottom = ''; moved.delete(p); p._lastDown = null; return; }
      const start = { x: e.clientX, y: e.clientY, left: r.left - pr.left, top: r.top - pr.top };
      p.setPointerCapture?.(e.pointerId); e.preventDefault();
      p.classList.add('dragging');
      const move = (ev) => {
        let left = start.left + ev.clientX - start.x, top = start.top + ev.clientY - start.y;
        left = Math.max(0, Math.min(pr.width - 60, left)); top = Math.max(0, Math.min(pr.height - 30, top));   // never lose the title
        p.style.left = left + 'px'; p.style.top = top + 'px'; p.style.right = 'auto'; p.style.bottom = 'auto';
        moved.set(p, { left, top });
      };
      const up = () => { p.removeEventListener('pointermove', move); p.removeEventListener('pointerup', up); p.removeEventListener('pointercancel', up); p.classList.remove('dragging'); };
      p.addEventListener('pointermove', move); p.addEventListener('pointerup', up); p.addEventListener('pointercancel', up);
    });
    const cursor = (e) => { const r = p.getBoundingClientRect(); p.style.cursor = (e.target.closest('h1, h2, h3, h4, .pop-title') || e.clientY - r.top <= GRIP) && !e.target.closest('button, a, input, select, textarea, label, summary, td, th') ? 'move' : ''; };
    p.addEventListener('pointermove', cursor);
  }
  // after the window is resized, bring a pop-up that is now outside back inside
  window.addEventListener('resize', () => { for (const p of popups) { const m = moved.get(p); if (!m) continue; const par = p.offsetParent; if (!par) continue; const w = par.clientWidth, h = par.clientHeight;
    const left = Math.max(0, Math.min(w - 60, m.left)), top = Math.max(0, Math.min(h - 30, m.top)); p.style.left = left + 'px'; p.style.top = top + 'px'; moved.set(p, { left, top }); } });
}
export const popupMoved = (p) => moved.has(p);
