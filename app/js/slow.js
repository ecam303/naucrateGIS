// SPDX-License-Identifier: GPL-3.0-or-later
// "Why is it slow?" (Settings). Measures what the screen costs right now (how long one frame takes, how many triangles are
// drawn, which models are heaviest, whether the browser really uses the graphics card, how fast the database answers)
// and says in plain words what to do about it. `diagnose` is pure (numbers in, advice out) so it can be tested alone.
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtM = n => n >= 1e6 ? (n / 1e6).toFixed(1) + ' M' : n >= 1e3 ? Math.round(n / 1e3) + ' k' : String(Math.round(n));
const fmtB = b => b >= 2 ** 30 ? (b / 2 ** 30).toFixed(1) + ' GB' : Math.round(b / 2 ** 20) + ' MB';

// A graphics chip built into the processor (Intel HD / UHD / Iris, or an AMD "Radeon(TM) Graphics" / Vega with no model
// number). Many laptops have one of these AND a separate, much faster card, and Windows gives the browser the built-in one
// unless told otherwise. A web page cannot see whether there is a second card, nor switch to it (Naucrate already asks for
// "high-performance"; Chrome and Edge on Windows follow the Windows setting instead), so the advice is worded as "if".
// Intel Arc and anything from NVIDIA are separate cards and are not matched.
const BUILT_IN_GPU = /Intel\(R\)? ?(U?HD|Iris)|Intel.*(UHD|HD) Graphics|Iris\(R\)|Radeon\(TM\) (Graphics|Vega)|Radeon Graphics\b/i;
export const builtInGpu = (gpu) => !!gpu && BUILT_IN_GPU.test(gpu) && !/NVIDIA|GeForce|RTX|GTX|\bArc\b/i.test(gpu);

const SOFTWARE_GPU = /swiftshader|llvmpipe|software|microsoft basic|softpipe|mesa offscreen/i;

/** m: { frameMs, gpu, tris (shown), drawn, calls, models: [{name, tris, bytes}], gpuBytes, dbMs, heapUsed, heapLimit, dpr, visible, loaded }
 *  -> [{ level: 'bad'|'warn'|'info', text }] most important first. */
export function diagnose(m) {
  const out = [], add = (level, text) => out.push({ level, text });
  const fps = m.frameMs > 0 ? 1000 / m.frameMs : null;
  if (m.gpu && SOFTWARE_GPU.test(m.gpu)) {
    add('bad', `The browser is drawing with the processor, not the graphics card (${m.gpu}). This alone can make everything 10 to 50 times slower. In Chrome or Edge: Settings, System, "Use graphics acceleration when available", then restart the browser.`);
  }
  if (builtInGpu(m.gpu)) {
    add('warn', 'The browser is using the graphics chip built into the processor. If this computer has a dedicated graphics card, tell Windows to use it: Windows Settings, System, Display, Graphics; choose your browser (add it with Browse if it is not listed), Options, High performance, Save. Then close the browser completely and open it again, and keep the laptop plugged in. Measure again: the line "Graphics card" below should then name the other card. If this computer has only the built-in chip, "Light mode" below is the thing to try.');
  }
  const software = !!(m.gpu && SOFTWARE_GPU.test(m.gpu));        // then the speed is explained by the line above, not by the models
  if (fps != null && fps < 20 && !software) {
    add('bad', `One picture takes ${Math.round(m.frameMs)} ms, about ${fps.toFixed(0)} per second. Smooth movement needs about 30.`);
  } else if (fps != null && fps < 40 && !software) {
    add('warn', `One picture takes ${Math.round(m.frameMs)} ms (${fps.toFixed(0)} per second): usable, but turning the model will feel a little heavy.`);
  }
  const total = m.drawn || m.tris || 0;
  if (total > 12e6) add('bad', `${fmtM(total)} triangles are drawn at once. Untick the models you are not working on (Models list), or lower "Detail by distance" in Settings so far models use fewer triangles.`);
  else if (total > 6e6) add('warn', `${fmtM(total)} triangles are drawn at once. If it feels slow, hide the models you do not need right now.`);
  const heavy = [...(m.models || [])].sort((a, b) => b.tris - a.tris);
  const sum = heavy.reduce((s, x) => s + x.tris, 0);
  if (heavy.length > 2 && sum > 0 && heavy[0].tris / sum > 0.4 && heavy[0].tris > 1.5e6) {
    add('warn', `One model, "${heavy[0].name}", is ${Math.round(100 * heavy[0].tris / sum)} % of everything drawn (${fmtM(heavy[0].tris)} triangles). Hiding it while you work elsewhere helps most.`);
  }
  if (m.gpuBytes > 2.5 * 2 ** 30) add('bad', `The models use ${fmtB(m.gpuBytes)} of graphics memory, more than many computers have. Hide or close models, or use smaller textures.`);
  else if (m.gpuBytes > 1.2 * 2 ** 30) add('warn', `The models use ${fmtB(m.gpuBytes)} of graphics memory. Close to the limit of a typical laptop.`);
  if (m.calls > 3000) add('warn', `${m.calls} separate drawing steps per picture: very many small models. Merging small models into groups would help.`);
  if (m.dbMs != null && m.dbMs > 800) add('warn', `The database takes ${Math.round(m.dbMs)} ms to answer a simple question. It is far away or the connection (VPN?) is slow: records and charts will wait for it, the 3D view will not.`);
  if (m.heapLimit && m.heapUsed / m.heapLimit > 0.75) add('warn', `The browser has used ${Math.round(100 * m.heapUsed / m.heapLimit)} % of the memory it allows for this page. Close other tabs, or save and reload the page.`);
  if (m.dpr > 1.5 && total > 4e6 && fps != null && fps < 30) add('info', 'The screen has a very fine pixel grid (retina). Using a smaller browser window makes the picture cheaper to draw.');
  if (!out.length) add('info', 'Nothing stands out: the picture is drawn quickly, the numbers of triangles and memory are moderate and the database answers fast. If something still feels slow, tell me which action it is.');
  const rank = { bad: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

export function installSlow({ root, manager, renderer, render, api, toast, lightOn, setLight }) {
  root.innerHTML = `<div class="muted small">Measures what the screen costs right now and says what to change. Nothing is changed or sent anywhere.</div>
    <div class="row small"><button type="button" id="slow-go" class="small-btn">Measure now</button> <span id="slow-note" class="muted"></span></div>
    <div id="slow-out" class="small"></div>`;
  const $ = id => root.querySelector('#' + id);
  async function measure() {
    $('slow-go').disabled = true; $('slow-note').textContent = 'measuring…';
    try {
      await new Promise(r => requestAnimationFrame(() => setTimeout(r, 30)));
      const gl = renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';
      // time whole pictures: gl.finish() waits for the graphics card, so the time is real and not just the time to hand work over
      render(); gl.finish();
      const N = 6, t0 = performance.now();
      for (let i = 0; i < N; i++) { render(); gl.finish(); }
      const frameMs = (performance.now() - t0) / N;
      const info = renderer.info;
      const st = manager.stats();
      const models = [...manager.models.values()].filter(r => r.object3d && r.object3d.visible)
        .map(r => ({ name: r.name || r.path, tris: r.triangles || 0, bytes: r.gpuBytes || 0 }));
      let dbMs = null;
      try { const a = performance.now(); await api.health(); await api.health(); dbMs = (performance.now() - a) / 2; } catch { /* no database: nothing to say */ }
      const mem = performance.memory;
      const m = { frameMs, gpu, tris: st.tris, drawn: info.render.triangles || st.tris, calls: info.render.calls, models, gpuBytes: st.bytes, dbMs,
                  heapUsed: mem?.usedJSHeapSize, heapLimit: mem?.jsHeapSizeLimit, dpr: devicePixelRatio, visible: st.visible, loaded: st.loaded };
      show(m);
      return m;
    } finally { $('slow-go').disabled = false; $('slow-note').textContent = ''; }
  }
  function show(m) {
    const advice = diagnose(m);
    const top = [...m.models].sort((a, b) => b.tris - a.tris).slice(0, 6), mx = top[0]?.tris || 1;
    const tile = (big, small) => `<div class="slow-tile"><b>${big}</b><span>${small}</span></div>`;
    const icon = { bad: '✖', warn: '▲', info: '✔' };
    $('slow-out').innerHTML = `<div class="slow-tiles">${tile(m.frameMs < 1 ? '< 1 ms' : Math.round(m.frameMs) + ' ms', 'one picture (' + (m.frameMs <= 0 ? '–' : m.frameMs < 8 ? 'over 120' : (1000 / m.frameMs).toFixed(0)) + ' per second)')}
        ${tile(fmtM(m.drawn), 'triangles drawn')}${tile(m.calls, 'drawing steps')}${tile(fmtB(m.gpuBytes), 'graphics memory')}${m.dbMs != null ? tile(Math.round(m.dbMs) + ' ms', 'database answer') : ''}</div>
      <ul class="slow-advice">${advice.map(a => `<li class="slow-${a.level}"><span>${icon[a.level]}</span> ${esc(a.text)}</li>`).join('')}</ul>
      ${top.length ? `<div class="muted">The shown models that give your graphics card most work (a longer bar = more triangles):</div>
      <div class="slow-bars">${top.map(x => `<div class="slow-bar"><span class="slow-name" title="${esc(x.name)}">${esc(x.name)}</span><span class="slow-fill" style="width:${Math.max(2, 100 * x.tris / mx)}%"></span><span class="slow-n">${fmtM(x.tris)}</span></div>`).join('')}</div>` : ''}
      <div class="muted">Graphics card: ${esc(m.gpu || 'unknown')}</div>
      ${setLight ? `<div style="margin-top:6px"><button type="button" id="slow-light" class="small-btn">${lightOn?.() ? 'Turn light mode off' : 'Turn light mode on (this computer)'}</button> <span class="muted">smaller textures, less memory; only on this computer</span></div>` : ''}`;
    const lb = $('slow-light'); if (lb) lb.onclick = () => { setLight(!lightOn()); show(m); };
  }
  $('slow-go').onclick = () => measure().catch(e => { toast?.('Could not measure: ' + (e.message || e), 'bad'); });
  return { measure, show };
}
