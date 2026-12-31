// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// "Take a real-world point from recent data": a small bar over the viewer while a person zooms to a trench or layer and clicks a model,
// a point, a line or a polygon. The viewer (main.js) asks for the bar, sends it each click, and gets the point back in project coordinates.
// Only the bar is here; what a click means (model surface, corner of a polygon ...) is decided in main.js.
//   const pick = startWorldPick({ zooms: [{ value, label }], onZoom: (value) => {}, title });
//   pick.said('text')   show a message in the bar;   pick.snap()  is the "snap to the nearest corner" box;   pick.finish(result | null)
//   const result = await pick.promise;          // { E, N, Z, what } or null when cancelled
import { T } from './profile.js';                       // the words of this project (context, find, sub-unit)

let CSS = false;
export function startWorldPick({ zooms = [], onZoom = () => {}, title = 'Pick a point from recent data', snapDefault = true, onDone = () => {} }) {
  if (!CSS) { const st = document.createElement('style'); st.textContent = `#wp-bar{position:fixed;top:150px;left:calc(50% + 190px);transform:translateX(-50%);z-index:5200;background:#fff;color:#111;border:2px solid #1565c0;border-radius:10px;padding:8px 12px;box-shadow:0 6px 24px rgba(0,0,0,.35);font:13px system-ui,sans-serif;max-width:min(900px,96vw)}
#wp-bar .wp-r{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:3px 0}#wp-bar b{font-size:14px}#wp-bar select,#wp-bar button{padding:3px 9px;font:inherit}#wp-bar .wp-m{opacity:.75}#wp-bar .wp-m.bad{color:#b00020;opacity:1}`; document.head.appendChild(st); CSS = true; }
  document.getElementById('wp-bar')?.remove();
  const bar = document.createElement('div'); bar.id = 'wp-bar'; bar.setAttribute('role', 'dialog'); bar.setAttribute('aria-label', title);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  bar.innerHTML = `<div class="wp-r"><b>${esc(title)}</b><span class="wp-m" id="wp-msg">Zoom to the place, then click a model, ${T.aFind}, a line or a polygon.</span></div>
   <div class="wp-r"><label>Zoom to <select id="wp-zoom">${zooms.map(z => `<option value="${esc(z.value)}">${esc(z.label)}</option>`).join('')}</select></label><button id="wp-go" type="button">Zoom</button>
   <label><input type="checkbox" id="wp-snap"${snapDefault ? ' checked' : ''}> snap to the nearest corner of a polygon or line</label><button id="wp-cancel" type="button">Cancel (Esc)</button></div>`;
  document.body.appendChild(bar);
  let res; const promise = new Promise(r => { res = r; });
  const finish = (v) => { document.removeEventListener('keydown', key, true); bar.remove(); onDone(); res(v); };
  const key = (e) => { if (e.key === 'Escape' && !/INPUT|TEXTAREA/.test(e.target.tagName)) { e.preventDefault(); finish(null); } };
  document.addEventListener('keydown', key, true);
  bar.querySelector('#wp-cancel').onclick = () => finish(null);
  bar.querySelector('#wp-go').onclick = () => onZoom(bar.querySelector('#wp-zoom').value);
  bar.querySelector('#wp-zoom').onchange = () => onZoom(bar.querySelector('#wp-zoom').value);
  return { promise, finish, snap: () => bar.querySelector('#wp-snap').checked, said: (t, bad) => { const m = bar.querySelector('#wp-msg'); m.textContent = t; m.className = 'wp-m' + (bad ? ' bad' : ''); } };
}
