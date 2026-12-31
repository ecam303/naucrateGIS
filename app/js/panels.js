// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Panels that can be hidden: ONE mechanism for every tab and module, present and future.
//
// Why: the work on a 3D model needs the whole window, and screens differ. So in every view the
// panels around the main picture can be folded away and brought back, with the same buttons and the
// same keys everywhere:
//     key 1  the left panel      (list; in the main views the Layers column)
//     key 2  the right panel     (details; in the main views the tool pane)
//     key 0  all of them at once (focus mode), pressed again brings them back
// Choices are remembered between sessions, per view.
//
// How a new module gets this (docs/DEVELOPMENT.md, "Panels"): build it as a `.gallery` (three columns:
// list | main | details) and call `registerGallery(element, 'key')` once. Nothing else is needed:
// the buttons, keys, memory and resizing come from here. A view that is not a three-column gallery
// should still call `registerPanel` for each of its side panels (see the app views below).
const typing = (e) => !!(e.target && (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.target.isContentEditable));
const KEY = 'web3dgis.panels';
const mem = (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } })();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch { /* private mode */ } };
const galleries = [];                      // { el, key, state }
let app = null;                            // { setSide, sideShown } for the main views

const refit = () => { setTimeout(() => window.dispatchEvent(new Event('resize')), 30); };

/** Make a three-column `.gallery` (list | main | details) foldable. Safe to call again. */
export function registerGallery(el, key) {
  if (!el || galleries.some(g => g.el === el)) return;
  const state = Object.assign({ l: true, r: true }, mem[key]);
  const g = { el, key, state };
  galleries.push(g);
  const apply = () => {
    const [l, m, r] = [...el.children].filter(c => !c.classList.contains('pn-btns'));
    l?.classList.add('pn-l'); m?.classList.add('pn-m'); r?.classList.add('pn-r');
    el.classList.toggle('hl', !state.l); el.classList.toggle('hr', !state.r);
    if (m && !m.querySelector(':scope > .pn-btns')) {
      const b = document.createElement('div'); b.className = 'pn-btns';
      b.innerHTML = '<button class="small-btn" data-pn="l"></button><button class="small-btn" data-pn="r"></button>';
      b.onclick = (e) => { const k = e.target.closest?.('[data-pn]')?.dataset.pn; if (k) set(g, { [k]: !state[k] }); };
      m.appendChild(b);
    }
    fitBar(m);
    const bl = el.querySelector('.pn-btns [data-pn=l]'), br = el.querySelector('.pn-btns [data-pn=r]');
    if (bl) { bl.innerHTML = `◧<span class="pn-t"> ${state.l ? 'Hide list' : 'List'}</span>`; bl.classList.toggle('on', !state.l); bl.title = 'Hide or show the list on the left (key 1)'; }
    if (br) { br.innerHTML = `<span class="pn-t">${state.r ? 'Hide details' : 'Details'} </span>◨`; br.classList.toggle('on', !state.r); br.title = 'Hide or show the details on the right (key 2)'; }
  };
  g.apply = apply;
  new MutationObserver(() => { if (!el.querySelector(':scope > .pn-m') || !el.querySelector('.pn-btns')) apply(); }).observe(el, { childList: true });
  apply();
}
/** The panel buttons sit top right; the view's own toolbar (top left) wraps onto a new line instead of running under them, and
 *  drops below them when the view is too narrow for both side by side. Nothing may overlap (DEVELOPMENT.md, "Panels"). */
function fitBar(m) {
  const b = m?.querySelector(':scope > .pn-btns'); if (!b || b._fit) return; b._fit = true;
  const fit = () => {
    m.style.setProperty('--pn-w', `${b.offsetWidth}px`); m.style.setProperty('--pn-h', `${b.offsetHeight}px`);
    m.classList.toggle('pn-compact', m.clientWidth < 470);                       // icons only when the view is narrow
    m.classList.toggle('pn-narrow', m.clientWidth - b.offsetWidth < 330);
  };
  new ResizeObserver(fit).observe(m); new ResizeObserver(fit).observe(b); fit();
}
function set(g, p) { Object.assign(g.state, p); mem[g.key] = { l: g.state.l, r: g.state.r }; save(); g.apply(); refit(); }
// the view on screen now: its element is in the page and drawn (a view inside a hidden window, such as Plan Studio when closed, is not)
const visible = () => galleries.find(g => !g.el.hidden && g.el.isConnected && g.el.getClientRects().length > 0);

/** The main views: the Layers column on the left and the tool pane on the right. */
export function initAppPanels(hooks) {
  app = hooks;
  const pane = document.getElementById('pane'), root = document.getElementById('app');
  if (!pane || !root) return;
  const fold = (on, persist = true) => { root.classList.toggle('pane-folded', on); if (persist) { mem.pane = on; save(); } updateRestore(); refit(); };
  const head = pane.querySelector('.pane-head');
  const hide = document.createElement('button'); hide.className = 'small-btn pane-fold'; hide.textContent = 'Hide ◨'; hide.title = 'Hide the panel to see the whole map (key 2)';
  head?.insertBefore(hide, head.querySelector('#pane-close'));
  hide.onclick = () => fold(true);
  const restore = document.createElement('button'); restore.className = 'small-btn pane-restore'; restore.textContent = '◨ Panel'; restore.title = 'Show the panel again (key 2)'; restore.hidden = true;
  restore.onclick = () => fold(false);
  document.getElementById('viewport')?.appendChild(restore);
  const updateRestore = () => { restore.hidden = !(root.classList.contains('pane-folded') && !pane.hidden); };
  new MutationObserver(updateRestore).observe(pane, { attributes: true, attributeFilter: ['hidden'] });
  if (mem.pane) fold(true, false);
  app.foldPane = (on = !root.classList.contains('pane-folded')) => fold(on);
  app.paneFolded = () => root.classList.contains('pane-folded');
}

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || typing(e) || !['0', '1', '2'].includes(e.key)) return;
  if (document.querySelector('dialog[open]')) return;
  const g = visible();
  if (g) {
    if (e.key === '1') set(g, { l: !g.state.l });
    else if (e.key === '2') set(g, { r: !g.state.r });
    else { const hide = g.state.l || g.state.r; set(g, { l: !hide, r: !hide }); app?.setSide?.(!hide); }
    e.preventDefault(); return;
  }
  if (!app) return;
  if (e.key === '1') app.setSide(!app.sideShown());
  else if (e.key === '2') app.foldPane?.();
  else { const hide = app.sideShown() || (!app.paneFolded?.() && !document.getElementById('pane').hidden); app.setSide(!hide); app.foldPane?.(hide); }
  e.preventDefault();
});
