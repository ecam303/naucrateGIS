// SPDX-License-Identifier: GPL-3.0-or-later
// Tab organisation, for THIS computer (kept in the browser, not in the project, like Light mode: a small laptop or tablet should
// not change how a colleague's screen looks):
//   * the order of the main tabs, chosen in Settings → Tab organisation (arrows, or Reset to the built-in order);
//   * small buttons: smaller tab buttons AND smaller tool buttons in the ribbon, for small screens;
//   * view / hide tools: the eye at the right end of the tab strip folds the tool ribbon away and brings it back
//     (an eye with a line through it while the tools are hidden);
//   * which tabs are shown: a tick box per tab (Project always stays), and Simple mode, which shows a short set of tabs
//     for looking at a site (SIMPLE below) and says so beside the tabs, with one click back to everything.
//     A hidden tab is only hidden: nothing is switched off, and what it made (layers, layouts, analyses) stays.
// Original to this project. Nothing here touches the project file.
const K = { order: 'naucrate.tabOrder', small: 'naucrate.tabsSmall', hide: 'naucrate.ribbonHidden', off: 'naucrate.tabsOff', simple: 'naucrate.simple' };
export const SIMPLE = ['project', 'analysis', 'symbology', 'query', 'layout', 'objects', 'annot'];     // the tabs of Simple mode
const ALWAYS = 'project';                   // can never be hidden: it holds Open, Save and Settings
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } };
const nav = () => document.querySelector('#ribbon nav.tabs');
const tabs = () => [...nav().querySelectorAll('button.tab[data-tab]')];
let builtIn = null;                         // the order the program ships with (read once, before any reordering)

export function tabOrder() { let o = []; try { o = JSON.parse(get(K.order) || '[]'); } catch { /* bad value: built-in */ } return Array.isArray(o) ? o : []; }

/** Put the tab buttons in the saved order. Tabs the saved order does not know (added by a later version) keep their built-in
 *  place after the ones that are known, so an update never hides a new tab. */
export function applyOrder() {
  const n = nav(); if (!n) return;
  builtIn ||= tabs().map(b => b.dataset.tab);
  const saved = tabOrder().filter(t => builtIn.includes(t)), want = [...saved, ...builtIn.filter(t => !saved.includes(t))];
  const by = new Map(tabs().map(b => [b.dataset.tab, b]));
  for (const t of want) n.appendChild(by.get(t));          // appendChild moves the button; the Layers button stays first
  placeEye();
}
export function tabsOff() { let o = []; try { o = JSON.parse(get(K.off) || '[]'); } catch { /* bad value: none */ } return Array.isArray(o) ? o.filter(t => t !== ALWAYS) : []; }
export const simpleOn = () => get(K.simple) === '1';
/** Hide the tabs that are switched off (or not part of Simple mode). If the tab being looked at is hidden, go to Project. */
export function applyShown() {
  const n = nav(); if (!n) return;
  const simple = simpleOn(), off = new Set(tabsOff());
  for (const b of tabs()) b.classList.toggle('tp-off', b.dataset.tab !== ALWAYS && (simple ? !SIMPLE.includes(b.dataset.tab) : off.has(b.dataset.tab)));
  document.body.classList.toggle('simple-mode', simple);
  const active = n.querySelector('button.tab.active');
  if (active?.classList.contains('tp-off')) n.querySelector(`button.tab[data-tab="${ALWAYS}"]`)?.click();
  let badge = document.getElementById('simple-badge');
  const row = n.parentElement.classList.contains('tabrow') ? n.parentElement : null;
  if (simple && row && !badge) {
    badge = document.createElement('button'); badge.type = 'button'; badge.id = 'simple-badge'; badge.className = 'simple-badge';
    badge.textContent = 'Simple mode · show all tabs'; badge.title = 'Simple mode shows a short set of tabs. Click to show every tab again (Settings → Tab organisation switches it back on).';
    badge.onclick = () => { set(K.simple, null); applyShown(); renderSettings(); };
    row.insertBefore(badge, document.getElementById('tools-eye'));
  } else if (!simple && badge) badge.remove();
}
const EYE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>';
const eyeSvg = (off) => EYE + (off ? '<path d="M4 4l16 16"/>' : '') + '</svg>';
export function applyLook() {
  document.body.classList.toggle('btns-small', get(K.small) === '1');
  const hide = get(K.hide) === '1', was = document.body.classList.contains('ribbon-hidden');
  document.body.classList.toggle('ribbon-hidden', hide);
  const eye = document.getElementById('tools-eye');
  if (eye) { eye.innerHTML = eyeSvg(hide); eye.setAttribute('aria-pressed', String(!hide)); eye.title = hide ? 'View / hide tools (the tools are hidden: click to show them)' : 'View / hide tools'; }
  if (hide !== was) window.dispatchEvent(new Event('resize'));       // the view gets the room of the ribbon, or gives it back
}
/** The eye sits at the right end of the row of tabs, OUTSIDE the strip that scrolls on a narrow screen: inside it, it covered
 *  the last tab and stopped that tab from scrolling fully into view. The strip and the eye share a row made here once. */
function placeEye() {
  const n = nav(); if (!n) return;
  let row = n.parentElement.classList.contains('tabrow') ? n.parentElement : null;
  if (!row) { row = document.createElement('div'); row.className = 'tabrow'; n.before(row); row.appendChild(n); row.style.background = getComputedStyle(n).backgroundColor; }
  let eye = document.getElementById('tools-eye');
  if (!eye) { eye = document.createElement('button'); eye.type = 'button'; eye.id = 'tools-eye'; eye.className = 'tools-eye';
    eye.onclick = () => { set(K.hide, get(K.hide) === '1' ? null : '1'); applyLook(); }; row.appendChild(eye); }
}

function renderSettings() {
  const box = document.getElementById('tabprefs'); if (!box) return;
  const cur = tabs(), open = box.querySelector('details')?.open;
  box.innerHTML = `<details class="tp-fold"${open ? ' open' : ''}><summary><b>Tab organisation</b></summary>
    <label class="small block" title="Smaller tab buttons and smaller tool buttons, for small screens"><input type="checkbox" id="tp-small" ${get(K.small) === '1' ? 'checked' : ''}> Small buttons</label>
    <label class="small block" title="Shows only the tabs most people need to look at a site: ${SIMPLE.map(t => cur.find(b => b.dataset.tab === t)?.textContent.trim().replace(/\s*\(.*$/, '')).filter(Boolean).join(', ')}. Nothing is switched off: the other tabs come back when it is unticked."><input type="checkbox" id="tp-simple" ${simpleOn() ? 'checked' : ''}> Simple mode (a short set of tabs)</label>
    <div class="small" style="margin-top:4px">Tabs: tick the ones to show, and put them in order.</div>
    <ol class="tp-list">${cur.map((b, i) => `<li data-t="${b.dataset.tab}"><input type="checkbox" class="tp-show" title="Show this tab" ${b.dataset.tab === ALWAYS ? 'checked disabled' : simpleOn() ? (SIMPLE.includes(b.dataset.tab) ? 'checked disabled' : 'disabled') : (tabsOff().includes(b.dataset.tab) ? '' : 'checked')}><span class="tp-name">${b.textContent.trim()}${b.hidden ? ' <span class="muted">(not shown now)</span>' : ''}</span>
      <button type="button" class="small-btn" data-mv="-1" title="Earlier" ${i === 0 ? 'disabled' : ''}>↑</button><button type="button" class="small-btn" data-mv="1" title="Later" ${i === cur.length - 1 ? 'disabled' : ''}>↓</button></li>`).join('')}</ol>
    <button type="button" class="small-btn" id="tp-reset" ${tabOrder().length || tabsOff().length ? '' : 'disabled'}>Reset to the built-in order</button></details>`;
  box.querySelector('#tp-simple').onchange = (e) => { set(K.simple, e.target.checked ? '1' : null); applyShown(); renderSettings(); };
  box.querySelectorAll('.tp-show').forEach(cb => { cb.onchange = () => {
    const off = new Set(tabsOff()), t = cb.closest('li').dataset.t; cb.checked ? off.delete(t) : off.add(t);
    set(K.off, off.size ? JSON.stringify([...off]) : null); applyShown(); renderSettings();
  }; });
  box.querySelector('#tp-small').onchange = (e) => { set(K.small, e.target.checked ? '1' : null); applyLook(); };
  box.querySelector('#tp-reset').onclick = () => { set(K.order, null); set(K.off, null); applyOrder(); applyShown(); renderSettings(); };
  box.querySelectorAll('[data-mv]').forEach(btn => { btn.onclick = () => {
    const o = tabs().map(b => b.dataset.tab), i = o.indexOf(btn.closest('li').dataset.t), j = i + Number(btn.dataset.mv); if (j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]]; set(K.order, JSON.stringify(o)); applyOrder(); renderSettings();
    box.querySelector(`li[data-t="${o[j]}"] [data-mv="${btn.dataset.mv}"]:not([disabled])`)?.focus();
  }; });
}

function init() {
  if (!nav()) return;
  applyOrder(); applyLook(); applyShown(); renderSettings();
  // tabs that come and go (Work list, Plan Studio) and their counts ("Work list (1236)") change the list in Settings
  new MutationObserver(() => renderSettings())
    .observe(nav(), { attributes: true, attributeFilter: ['hidden'], subtree: true, characterData: true, childList: true });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
