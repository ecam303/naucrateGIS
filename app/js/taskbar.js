// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Processing bar with a percentage, for every tool that takes more than a moment (geoprocessing, exports, builds).
//
// Method: a tool runs inside tasks.run(title, async (t) => { ... }). The tool reports how far it is with t.set(fraction, text)
// or, for a loop, `await t.each(items, (item, i) => ...)`, which also gives the browser a turn to repaint every ~40 ms, so the
// bar really moves and the page never looks frozen. Work whose size is not known in advance calls t.set(null, text) and the bar
// shows a sliding stripe instead of a made-up percentage. Several tasks can run together; each gets its own bar. A tool that can
// stop safely passes {cancel: true}: a Cancel button appears and t.cancelled turns true (t.each then stops by itself).
const CSS = `#task-bars{position:fixed;right:14px;bottom:14px;z-index:99990;display:flex;flex-direction:column;gap:8px;width:min(360px,calc(100vw - 28px));pointer-events:none}
#task-bars .tb-task{pointer-events:auto;background:var(--panel,#fff);color:var(--text,#222);border:2px solid var(--text,#222);border-radius:10px;padding:9px 12px;box-shadow:0 4px 18px rgba(0,0,0,.25);font:13px system-ui,sans-serif}
#task-bars .tb-top{display:flex;justify-content:space-between;gap:8px;align-items:baseline}
#task-bars .tb-title{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#task-bars .tb-pct{font-variant-numeric:tabular-nums;font-weight:700}
#task-bars .tb-track{height:10px;background:rgba(128,128,128,.25);border-radius:6px;overflow:hidden;margin:6px 0 4px;position:relative}
#task-bars .tb-fill{height:100%;width:0;background:var(--accent,#2b7de9);border-radius:6px;transition:width .15s}
#task-bars .tb-task.indet .tb-fill{width:30%;position:absolute;animation:tbslide 1.2s ease-in-out infinite;transition:none}
@keyframes tbslide{0%{left:-30%}100%{left:100%}}
#task-bars .tb-msg{opacity:.8;font-size:12px;min-height:1.2em;word-break:break-word}
#task-bars .tb-foot{display:flex;justify-content:space-between;align-items:center;font-size:11px;opacity:.75}
#task-bars .tb-task.err{border-color:#b3261e}#task-bars .tb-task.err .tb-fill{background:#b3261e}`;

const frame = () => new Promise(r => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => setTimeout(r, 0)) : setTimeout(r, 0)));

export function createTasks(doc = document) {
  let host = null;
  const live = new Set();
  const ensure = () => {
    if (host) return host;
    const st = doc.createElement('style'); st.textContent = CSS; doc.head.appendChild(st);
    host = doc.createElement('div'); host.id = 'task-bars'; host.setAttribute('role', 'status'); host.setAttribute('aria-live', 'polite');
    doc.body.appendChild(host); return host;
  };

  function start(title, { cancel = false } = {}) {
    const el = doc.createElement('div'); el.className = 'tb-task indet'; el.dataset.title = title;
    el.innerHTML = `<div class="tb-top"><span class="tb-title"></span><span class="tb-pct">…</span></div><div class="tb-track"><div class="tb-fill"></div></div>
      <div class="tb-msg"></div><div class="tb-foot"><span class="tb-time">0 s</span>${cancel ? '<button type="button" class="small-btn tb-cancel">Cancel</button>' : '<span></span>'}</div>`;
    el.querySelector('.tb-title').textContent = title; el.querySelector('.tb-title').title = title;
    ensure().appendChild(el);
    const t0 = Date.now();
    const timer = setInterval(() => {
      const s = Math.round((Date.now() - t0) / 1000), eta = t.fraction > 0.05 && t.fraction < 1 ? Math.round(s * (1 - t.fraction) / t.fraction) : null;
      el.querySelector('.tb-time').textContent = `${s} s${eta !== null && s >= 3 ? ` · about ${eta} s left` : ''}`;
    }, 500);
    let lastYield = Date.now();
    const t = {
      el, fraction: null, cancelled: false,
      /** fraction 0..1 (or null = unknown size) and an optional line of text */
      set(f, text) {
        if (f === null || f === undefined || Number.isNaN(f)) { t.fraction = null; el.classList.add('indet'); el.querySelector('.tb-pct').textContent = '…'; }
        else {
          t.fraction = Math.max(0, Math.min(1, f)); el.classList.remove('indet');
          el.querySelector('.tb-fill').style.width = `${(t.fraction * 100).toFixed(1)}%`;
          el.querySelector('.tb-pct').textContent = `${Math.floor(t.fraction * 100)}%`;
        }
        if (text !== undefined) el.querySelector('.tb-msg').textContent = text;
      },
      /** let the browser repaint (at most every ~40 ms, so a tight loop is not slowed down) */
      async tick(force = false) { if (force || Date.now() - lastYield > 40) { await frame(); lastYield = Date.now(); } },
      /** progress for a sub-range of the bar: a tool with several stages gives each stage its slice (a: 0.2, b: 0.6) */
      slice(a, b) { return { set: (f, text) => t.set(f === null ? null : a + (b - a) * f, text), tick: (x) => t.tick(x), get cancelled() { return t.cancelled; } }; },
      /** loop over items with progress and repainting; stops quietly when cancelled. Returns the results (undefined for skipped ones). */
      async each(items, fn, text) {
        const arr = Array.isArray(items) ? items : [...items], out = new Array(arr.length);
        for (let i = 0; i < arr.length; i++) {
          if (t.cancelled) break;
          out[i] = await fn(arr[i], i);
          t.set((i + 1) / arr.length, typeof text === 'function' ? text(arr[i], i) : text);
          await t.tick();
        }
        return out;
      },
      done(text) {
        clearInterval(timer); live.delete(t); t.set(1, text ?? 'Done');
        setTimeout(() => el.remove(), 900);
      },
      fail(message) {
        t.failed = true; clearInterval(timer); live.delete(t); el.classList.add('err'); el.classList.remove('indet');
        el.querySelector('.tb-pct').textContent = 'stopped'; el.querySelector('.tb-msg').textContent = message || 'Failed';
        setTimeout(() => el.remove(), 6000);
      },
    };
    el.querySelector('.tb-cancel')?.addEventListener('click', (e) => { t.cancelled = true; e.target.disabled = true; e.target.textContent = 'Stopping…'; });
    live.add(t);
    return t;
  }

  /** Run `fn(t)` with a bar. Resolves with fn's result; the bar closes (or shows the error, which is re-thrown). */
  async function run(title, fn, opts = {}) {
    const t = start(title, opts);
    await t.tick(true);                                         // the bar is on screen before the work starts
    try { const r = await fn(t); if (!t.failed) t.cancelled ? t.fail('Cancelled') : t.done(); return r; }
    catch (e) { t.fail(e?.message || String(e)); throw e; }
  }
  return { start, run, get active() { return live.size; } };
}

/** Run `fn` of `mod` (a path relative to this folder, e.g. './geotools.js') in a worker, reporting its progress on the bar `t`.
 *  The arguments are copied to the worker (typed arrays are moved when listed in `transfer`). Cancelling stops the worker at once.
 *  If workers are not available the function runs here, still correctly, only without a live bar. */
export function calc(t, mod, fn, args = [], transfer = []) {
  const url = new URL(mod, import.meta.url).href;
  let w;
  try { w = new Worker(new URL('./calcworker.js', import.meta.url), { type: 'module' }); }
  catch { return import(url).then(m => m[fn](...args)); }
  return new Promise((resolve, reject) => {
    const poll = setInterval(() => { if (t?.cancelled) { clearInterval(poll); w.terminate(); reject(new Error('Cancelled')); } }, 150);
    w.onmessage = (e) => {
      const d = e.data;
      if (d.progress !== undefined) { t?.set(d.progress, d.text); return; }
      clearInterval(poll); w.terminate();
      d.error ? reject(new Error(d.error)) : resolve(d.result);
    };
    w.onerror = (e) => { clearInterval(poll); w.terminate(); reject(new Error(e.message || 'The worker failed')); };
    w.postMessage({ mod: url, fn, args }, transfer);
  });
}
