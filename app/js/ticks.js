// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Tickboxes, everywhere in the app (one place, so every tab and setting behaves the same):
//  1. SCROLL: ticking a box never throws the list back to the top (the position of every scrolling parent is kept through any re-draw).
//  2. SPEED: the box changes instantly; the heavy re-draws that follow a click (rebuild of layers, panes, tree) are put off for a moment and
//     merged, so ticking ten boxes in a row costs one rebuild, not ten.
//  3. SEVERAL AT ONCE: Shift+click picks a range of boxes in a list, Ctrl (or Cmd)+click adds or removes one; the picked rows are shaded.
//     Then click any picked box: all picked boxes switch to the same state. Esc, or an ordinary click on another box, drops the picking.
//     (Models in the Contents list keep their own, older, picking in main.js.)
const DELAY = 70;                       // ms of quiet before the merged re-draw runs
let gesture = false, gestureTimer = 0, applying = false, deps = { say: () => {} };
const pending = new Map();              // name -> { fn, args }, insertion order = order of the first request
let flushTimer = 0;
const sel = new Set();                  // picked checkboxes
const keys = new Map();                 // input -> stable key, to find the box again after a re-draw
let anchor = null, anchorKey = null;
const setAnchor = (c) => { anchor = c; anchorKey = c ? keyOf(c) : null; };
const liveAnchor = () => { if (anchor && !anchor.isConnected && anchorKey) anchor = resolve(anchorKey); return anchor && anchor.isConnected ? anchor : null; };

/** Called by the heavy functions in main.js: while a tickbox gesture is going on, run later and once. Returns true when put off. */
export function tickDefer(name, fn, args) {
  if (!gesture && !applying && !pending.size) return false;
  pending.delete(name); pending.set(name, { fn, args });
  clearTimeout(flushTimer); flushTimer = setTimeout(flushTicks, DELAY);
  return true;
}
export function flushTicks() {
  clearTimeout(flushTimer); flushTimer = 0;
  const jobs = [...pending.values()]; pending.clear();
  const g = gesture; gesture = false;
  try { for (const j of jobs) j.fn(...j.args); } finally { gesture = g; }
  requestAnimationFrame(repaint);
}
export const ticksState = () => ({ picked: sel.size, pending: pending.size });

const isBox = (el) => el?.tagName === 'INPUT' && el.type === 'checkbox';
const rowOf = (c) => c.closest('label, li, tr, div') || c.parentElement;
const inModelList = (c) => !!c.closest('#layer-tree .mdl');
const textOf = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
function keyOf(c) { const row = rowOf(c); let cid = ''; for (let e = c.parentElement; e; e = e.parentElement) if (e.id) { cid = e.id; break; } return { cid, txt: textOf(row), i: [...(row.parentElement?.children || [])].indexOf(row) }; }
function resolve(k) {
  const root = k.cid ? document.getElementById(k.cid) : document; if (!root) return null;
  const cand = [...root.querySelectorAll('input[type=checkbox]')].filter(c => !inModelList(c));
  return cand.find(c => { const r = rowOf(c); return textOf(r) === k.txt && [...(r.parentElement?.children || [])].indexOf(r) === k.i; }) || cand.find(c => textOf(rowOf(c)) === k.txt) || null;
}
function paint() { document.querySelectorAll('.tick-sel').forEach(el => el.classList.remove('tick-sel')); for (const c of sel) if (c.isConnected) rowOf(c).classList.add('tick-sel'); }
function repaint() {                    // after a re-draw the picked boxes are new elements: find them again
  if (!keys.size) return;
  const next = new Map(); for (const [c, k] of keys) { const n = c.isConnected ? c : resolve(k); if (n) next.set(n, k); }
  sel.clear(); keys.clear(); for (const [c, k] of next) { sel.add(c); keys.set(c, k); } liveAnchor(); paint();
}
function pick(c, on) { if (on) { sel.add(c); keys.set(c, keyOf(c)); } else { sel.delete(c); keys.delete(c); } }
const clearPick = () => { if (!sel.size) return; sel.clear(); keys.clear(); paint(); };
const siblingsBoxes = (c) => { const row = rowOf(c), par = row.parentElement; return par ? [...par.children].map(el => el.matches('input[type=checkbox]') ? el : el.querySelector(':scope > input[type=checkbox], :scope > label input[type=checkbox], input[type=checkbox]')).filter(x => x && !x.disabled && x.offsetParent !== null) : [c]; };

// --- 1. scroll: remember every scrolling parent, put it back after the re-draw ---
// If the scrolling list itself is thrown away and rebuilt, it is found again by its place under the nearest element with an id.
function pathFromRoot(e) { const idx = []; let n = e; while (n && !n.id && n.parentElement) { idx.unshift([...n.parentElement.children].indexOf(n)); n = n.parentElement; } return n?.id ? { rootId: n.id, idx } : null; }
function followPath(p) { let n = p && document.getElementById(p.rootId); for (const i of p?.idx || []) n = n?.children?.[i]; return n || null; }
function keepScroll(c) {
  const recs = [];
  for (let e = c.parentElement; e; e = e.parentElement) {
    if (e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) recs.push({ e, id: e.id, top: e.scrollTop, path: pathFromRoot(e) });
  }
  if (!recs.length) return;
  const back = () => { for (const r of recs) { const t = r.e.isConnected ? r.e : (r.id && document.getElementById(r.id)) || followPath(r.path); if (t && Math.abs(t.scrollTop - r.top) > 1 && t.scrollHeight > r.top) t.scrollTop = r.top; } };
  queueMicrotask(back); requestAnimationFrame(() => { back(); requestAnimationFrame(back); });
  for (const ms of [DELAY + 30, DELAY + 150, DELAY + 400]) setTimeout(back, ms);
}

export function initTicks(d = {}) {
  deps = { ...deps, ...d };
  document.addEventListener('click', (e) => {
    if (applying) return;
    const label = !isBox(e.target) ? e.target.closest?.('label') : null;
    const c = isBox(e.target) ? e.target : label?.control && isBox(label.control) ? label.control : null;
    if (!c || c.disabled) return;
    if (inModelList(c)) return;
    const mod = e.shiftKey || e.ctrlKey || e.metaKey;
    if (mod) {                                              // pick, do not tick
      e.preventDefault(); e.stopPropagation();
      if (e.shiftKey && liveAnchor() && anchor !== c) {
        const all = siblingsBoxes(c), a = all.indexOf(anchor), b = all.indexOf(c);
        if (a >= 0 && b >= 0) { clearPick(); for (const x of all.slice(Math.min(a, b), Math.max(a, b) + 1)) pick(x, true); }
        else pick(c, true);
      } else { if (!sel.size && liveAnchor() && anchor !== c && e.ctrlKey) pick(anchor, true); pick(c, !sel.has(c) || e.shiftKey); setAnchor(c); }
      paint(); deps.say?.(`${sel.size} picked: click one of them to switch them all (Esc to drop the picking)`);
      return;
    }
    // an ordinary click
    gesture = true; clearTimeout(gestureTimer); gestureTimer = setTimeout(() => { gesture = false; }, 400);
    keepScroll(c);
    if (sel.has(c) && sel.size > 1) {                       // the box is one of the picked: switch the others to the same state
      const state = c.checked, ks = [...sel].filter(x => x !== c).map(x => [x, keys.get(x) || keyOf(x)]);
      setTimeout(() => {
        applying = true;
        try {
          for (const [x0, k] of ks) {                      // a click can make the app re-draw the list: find each box again if it was replaced
            const x = x0.isConnected ? x0 : resolve(k);
            if (x && !x.disabled && x.checked !== state) x.click();
          }
        } finally { applying = false; }
        deps.say?.(`${ks.length + 1} switched ${state ? 'on' : 'off'}`); keepScroll(c); requestAnimationFrame(repaint);
      }, 0);
      setAnchor(c);
    } else { clearPick(); setAnchor(c); }
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sel.size && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName === 'INPUT' && document.activeElement.type === 'checkbox' ? '' : document.activeElement?.tagName || '')) clearPick(); });
  document.addEventListener('mousedown', (e) => { if (e.shiftKey && (isBox(e.target) || e.target.closest?.('label'))) e.preventDefault(); }, true);   // Shift+click picks a range: no text selection
}
