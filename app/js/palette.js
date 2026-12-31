// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Search / command box (Ctrl+K, or ⌘K): type a few letters to jump to a tab, start a tool, or zoom to a model.
//   Enter runs the first (highlighted) result, ↑ ↓ move, Esc closes. The tabs and tools are read from the ribbon
//   itself, so a new button appears here without anything being added; models come from `extra()`.

const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Score a label against the typed words: every word must occur; earlier and word-start matches rank higher. 0 = no match. */
export function score(label, query) {
  const l = label.toLowerCase(), words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  let s = 0;
  for (const w of words) {
    const i = l.indexOf(w); if (i < 0) return 0;
    s += 10 - Math.min(i, 8) + (i === 0 || /[\s·:/_-]/.test(l[i - 1]) ? 6 : 0);
  }
  return s;
}

/** Everything the ribbon offers: its tabs and its enabled buttons. */
function ribbonItems() {
  const out = [], seen = new Set();
  document.querySelectorAll('nav.tabs .tab[data-tab]').forEach(t => out.push({ kind: 'Tab', label: t.textContent.trim(), run: () => t.click() }));
  document.querySelectorAll('.rtab button, .rtab select').forEach(b => {
    if (b.tagName === 'SELECT' || b.disabled || b.hidden || !(b.id || b.dataset.tool)) return;
    const label = (b.textContent || '').trim().replace(/\s+/g, ' ');
    if (!label || label.length > 40 || /^[×✕+−\-]$/.test(label) || seen.has(label)) return;
    const tab = b.closest('.rtab')?.dataset.tab, tabName = tab && document.querySelector(`nav.tabs .tab[data-tab="${tab}"]`)?.textContent.trim();
    seen.add(label);
    out.push({ kind: tabName || 'Tool', label, hint: b.title || '', run: () => { document.querySelector(`nav.tabs .tab[data-tab="${tab}"]`)?.click(); b.click(); } });
  });
  return out;
}

export function initPalette({ extra = () => [], search = null } = {}) {
  const box = document.createElement('div');
  box.id = 'cmdk'; box.className = 'cmdk'; box.hidden = true;
  box.innerHTML = '<div class="cmdk-card" role="dialog" aria-label="Search"><input id="cmdk-in" type="text" autocomplete="off" spellcheck="false" placeholder="Jump to a tab, tool or model…  (Esc closes)"><div id="cmdk-list" class="cmdk-list" role="listbox"></div></div>';
  document.body.appendChild(box);
  const input = box.querySelector('#cmdk-in'), list = box.querySelector('#cmdk-list');
  let items = [], shown = [], cur = 0, found = [], seq = 0, timer = 0;
  const close = () => { box.hidden = true; input.blur(); };
  function render() {
    const q = input.value.trim();
    shown = [...items.map(it => ({ it, s: score(`${it.label} ${it.sub || ''}`, q) })).filter(x => x.s > 0).map(x => ({ it: x.it, s: x.s + (x.it.kind === 'Tab' ? 1 : 0) })).sort((a, b) => b.s - a.s).slice(0, 12).map(x => x.it), ...found];
    cur = Math.min(cur, Math.max(shown.length - 1, 0));
    list.innerHTML = shown.length ? shown.map((it, i) => `<div class="cmdk-row${i === cur ? ' on' : ''}" role="option" data-i="${i}" title="${esc(it.hint || '')}"><span class="cmdk-kind">${esc(it.kind)}</span><span class="cmdk-lbl">${esc(it.label)}</span>${it.sub ? `<span class="cmdk-sub">${esc(it.sub)}</span>` : ''}</div>`).join('')
      : '<div class="cmdk-none muted small">Nothing matches.</div>';
  }
  const run = (i) => { const it = shown[i]; if (!it) return; close(); try { it.run(); } catch (e) { console.error(e); } };
  // Records from the database (contexts, finds): asked for after a short pause, newest answer wins.
  function ask() {
    clearTimeout(timer); const q = input.value.trim(), my = ++seq;
    if (!search || q.length < 2) { if (found.length) { found = []; render(); } return; }
    timer = setTimeout(async () => { try { const r = await search(q); if (my === seq && !box.hidden) { found = r || []; render(); } } catch { /* no database: nothing to add */ } }, 250);
  }
  function open() { items = [...ribbonItems(), ...extra()]; found = []; seq++; input.value = ''; cur = 0; box.hidden = false; render(); input.focus(); }
  input.addEventListener('input', () => { cur = 0; render(); ask(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(cur); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); cur = (cur + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % Math.max(shown.length, 1); render(); list.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); }
  });
  list.addEventListener('mousedown', (e) => { const r = e.target.closest('.cmdk-row'); if (r) { e.preventDefault(); run(+r.dataset.i); } });
  box.addEventListener('mousedown', (e) => { if (e.target === box) close(); });
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); box.hidden ? open() : close(); }
  });
  return { open, close, el: box };
}
