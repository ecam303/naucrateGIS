// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// "Click first, then type": a small box that opens beside a point you have just clicked, asks for what that point needs
// (a level, a pair of coordinates, a find number ...), and returns the values when you press OK or Enter. Esc, the cross or
// a click somewhere else cancels. It replaces the old way of typing a value into a box on the side and THEN clicking the point.
// One box is open at a time: clicking again moves it to the new point.
//
//   const v = await askAt({ host, x, y, title: 'Level', fields: [{ key: 'z', label: 'Level (m)', value: '12.30' }] });
//   if (v) use(v.z);                 // null when cancelled
//
// host   the element the box sits in (positioned: relative, absolute or fixed); x, y are pixels from its top-left corner
// fields [{ key, label, value, placeholder, hint, options (a drop-down), optional }]; the first field is focused and selected
// extras [{ key, label, title }] : extra buttons at the left of the row; pressing one closes the box with the typed values plus _action: key (no check)
// check  (values) => text | null : shown inside the box and the box stays open until the values are accepted
// Values come back as strings, exactly as typed, with the keys of the fields.

let CSS = false;
let open = null;                                         // { box, finish }

const STYLE = `.eb{position:absolute;z-index:40;background:#fff;color:#111;border:2px solid #1565c0;border-radius:8px;padding:8px 10px;box-shadow:0 4px 18px rgba(0,0,0,.28);min-width:190px;font:13px system-ui,sans-serif}
.eb .eb-t{font-weight:600;margin:0 18px 6px 0}.eb .eb-x{position:absolute;top:2px;right:6px;border:none;background:none;cursor:pointer;font-size:16px;color:#666}
.eb label{display:block;margin:4px 0}.eb label span{display:block;font-size:11.5px;opacity:.7}.eb input,.eb select{width:100%;box-sizing:border-box;padding:3px 5px;border:1px solid #888;border-radius:4px;font:inherit}
.eb .eb-b{display:flex;gap:6px;justify-content:flex-end;margin-top:8px}.eb .eb-b button{padding:3px 12px;border:1px solid #888;border-radius:5px;background:#f3f3f3;cursor:pointer;font:inherit}
.eb .eb-b .eb-extra{margin-right:auto;background:#e8f0fb;border-color:#1565c0;color:#0d47a1}.eb .eb-b .eb-ok{background:#1565c0;color:#fff;border-color:#1565c0}.eb .eb-err{color:#b00020;margin-top:4px;font-size:12px}.eb .eb-h{opacity:.65;font-size:11.5px;margin-top:4px}
.eb-dot{position:absolute;z-index:39;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:#1565c0;border:2px solid #fff;box-shadow:0 0 0 1px #1565c0;pointer-events:none}`;

/** Close the open box (if any) without a result. */
export function closeEntry() { if (open) open.finish(null); }
export const entryIsOpen = () => !!open;

export function askAt({ host, x, y, title = '', fields = [], okText = 'OK', check = null, hint = '', extras = [] }) {
  if (!CSS) { const st = document.createElement('style'); st.textContent = STYLE; document.head.appendChild(st); CSS = true; }
  closeEntry();
  return new Promise((resolve) => {
    const box = document.createElement('div'); box.className = 'eb'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', title || 'Enter a value');
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    box.innerHTML = `<button class="eb-x" type="button" title="Cancel (Esc)" aria-label="Cancel">×</button>${title ? `<div class="eb-t">${esc(title)}</div>` : ''}
      ${fields.map(f => `<label><span>${esc(f.label || f.key)}</span>${f.options
        ? `<select data-k="${esc(f.key)}">${f.options.map(o => `<option value="${esc(o.value ?? o)}"${String(o.value ?? o) === String(f.value ?? '') ? ' selected' : ''}>${esc(o.label ?? o)}</option>`).join('')}</select>`
        : `<input type="text" data-k="${esc(f.key)}" value="${esc(f.value)}" placeholder="${esc(f.placeholder || '')}" autocomplete="off">`}${f.hint ? `<span>${esc(f.hint)}</span>` : ''}</label>`).join('')}
      <div class="eb-err" hidden></div>${hint ? `<div class="eb-h">${esc(hint)}</div>` : ''}
      <div class="eb-b">${extras.map(x => `<button type="button" class="eb-extra" data-x="${esc(x.key)}" title="${esc(x.title || '')}">${esc(x.label)}</button>`).join('')}<button type="button" class="eb-cancel">Cancel</button><button type="button" class="eb-ok">${esc(okText)}</button></div>`;
    const dot = document.createElement('div'); dot.className = 'eb-dot'; dot.style.left = `${x}px`; dot.style.top = `${y}px`;
    host.appendChild(dot); host.appendChild(box);
    // beside the point, kept inside the host: to the right and a little below, or flipped when there is no room
    const place = () => {
      const W = host.clientWidth, H = host.clientHeight, bw = box.offsetWidth, bh = box.offsetHeight;
      let L = x + 16, T = y + 10; if (L + bw > W - 6) L = x - bw - 16; if (T + bh > H - 6) T = y - bh - 10;
      box.style.left = `${Math.max(6, L)}px`; box.style.top = `${Math.max(6, T)}px`;
    };
    place();
    const finish = (v) => { document.removeEventListener('pointerdown', away, true); box.remove(); dot.remove(); if (open && open.box === box) open = null; resolve(v); };
    const values = () => Object.fromEntries([...box.querySelectorAll('[data-k]')].map(e => [e.dataset.k, e.value]));
    const accept = () => {
      const v = values(), problem = check ? check(v) : null, err = box.querySelector('.eb-err');
      if (problem) { err.textContent = problem; err.hidden = false; place(); return; }
      finish(v);
    };
    box.querySelectorAll('.eb-extra').forEach(b => { b.onclick = () => finish({ ...values(), _action: b.dataset.x }); });
    const away = (e) => { if (!box.contains(e.target)) finish(null); };       // a click anywhere else cancels
    box.querySelector('.eb-ok').onclick = accept; box.querySelector('.eb-cancel').onclick = () => finish(null); box.querySelector('.eb-x').onclick = () => finish(null);
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); accept(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); } });
    box.addEventListener('pointerdown', (e) => e.stopPropagation());
    // the pointer-down that is the click which opened the box has already happened; listen from the next turn
    setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
    open = { box, finish };
    const first = box.querySelector('[data-k]'); if (first) { first.focus(); if (first.select) first.select(); }
  });
}
