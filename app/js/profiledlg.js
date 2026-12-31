// SPDX-License-Identifier: GPL-3.0-or-later
// The "Profiles at intervals" dialog (Section options): choose how the series is made, see how many sections it means, export SVG / DXF.
// The maths is in profileseries.js; the cutting of the models is done by `compute` (main.js).
import { seriesLines, toSVG, toDXF } from './profileseries.js';

import { T } from './profile.js';                       // the words of this project (context, find, sub-unit)
export function installProfileDialog({ toast, getSection, compute, projectName, save }) {
  const dlg = document.createElement('dialog');
  dlg.id = 'ps-dlg'; dlg.className = 'login-dlg ps-dlg';
  dlg.innerHTML = `<form method="dialog"><h2>Profiles at intervals</h2>
    <p class="small muted">Makes a whole series of sections from your section line A–B and puts them on one sheet, all on the same height scale so they can be compared.</p>
    <svg class="ps-diagram" viewBox="0 0 440 92" role="img" aria-label="Parallel copies of the section line, or sections across it">
      <g class="pd-a"><text x="4" y="12" class="pd-t">Parallel copies</text>
        <line x1="20" y1="30" x2="190" y2="30" class="pd-main"/><line x1="20" y1="48" x2="190" y2="48"/><line x1="20" y1="66" x2="190" y2="66"/><line x1="20" y1="84" x2="190" y2="84"/>
        <text x="196" y="33" class="pd-s">A–B</text><text x="196" y="69" class="pd-s">each one interval apart</text></g>
      <g class="pd-b"><text x="250" y="12" class="pd-t">Across the line</text>
        <line x1="250" y1="58" x2="430" y2="58" class="pd-main"/>
        <line x1="270" y1="26" x2="270" y2="88"/><line x1="320" y1="26" x2="320" y2="88"/><line x1="370" y1="26" x2="370" y2="88"/><line x1="420" y1="26" x2="420" y2="88"/></g>
    </svg>
    <label class="small"><input type="radio" name="ps-mode" value="parallel" checked> <b>Parallel copies</b> of the section, each moved sideways by the interval (a trench wall every 0.5 m)</label>
    <label class="small"><input type="radio" name="ps-mode" value="across"> <b>Sections across</b> the line, one at every interval along it (a ditch cut every 1 m)</label>
    <div class="ps-grid small">
      <label>Interval (m) <input id="ps-int" type="number" min="0.01" step="0.1" value="0.5"></label>
      <label id="ps-count-l">How many copies <input id="ps-count" type="number" min="1" max="80" step="1" value="5"></label>
      <label id="ps-across-l" hidden>Length of each section (m) <input id="ps-across" type="number" min="0.1" step="0.5" value="4"></label>
      <label>Side <select id="ps-side"><option value="1">left of A–B</option><option value="-1">right of A–B</option></select></label>
      <label>Height scale <select id="ps-vex"><option value="1">1 : 1 (true shape)</option><option value="2">2 × taller</option><option value="5">5 × taller</option></select></label>
    </div>
    <div class="small"><label class="check"><input type="checkbox" id="ps-svg" checked> SVG sheet (opens in a browser, Illustrator, Inkscape)</label>
      <label class="check"><input type="checkbox" id="ps-dxf" checked> DXF drawing (opens in AutoCAD, QGIS, Inkscape; metres)</label></div>
    <p class="small" id="ps-sum"></p>
    <p class="small bad-text" id="ps-msg" role="alert"></p>
    <div class="row login-btns"><button type="button" id="ps-close" class="small-btn">Close</button><button type="button" id="ps-go" class="primary">Cut and export</button></div></form>`;
  document.body.appendChild(dlg);
  const $ = id => dlg.querySelector('#' + id), mode = () => dlg.querySelector('input[name=ps-mode]:checked').value;
  const opts = () => ({ mode: mode(), interval: +$('ps-int').value, count: +$('ps-count').value, acrossLen: +$('ps-across').value, side: +$('ps-side').value });
  function lines() { const S = getSection(); return seriesLines([S.a[0], S.a[1]], [S.b[0], S.b[1]], opts()); }
  function summary() {
    $('ps-count-l').hidden = mode() !== 'parallel'; $('ps-across-l').hidden = mode() !== 'across';
    try { const n = lines().length; $('ps-sum').textContent = `${n} section${n === 1 ? '' : 's'} will be cut through the models that are switched on.`; $('ps-msg').textContent = ''; $('ps-go').disabled = false; }
    catch (e) { $('ps-sum').textContent = ''; $('ps-msg').textContent = e.message; $('ps-go').disabled = true; }
  }
  dlg.addEventListener('input', summary); dlg.addEventListener('change', summary);
  $('ps-close').onclick = () => dlg.close();
  $('ps-go').onclick = async () => {
    $('ps-msg').textContent = '';
    try {
      const L = lines(), vex = +$('ps-vex').value, S = getSection();
      if (!$('ps-svg').checked && !$('ps-dxf').checked) throw new Error('Tick SVG or DXF (or both).');
      $('ps-go').disabled = true; $('ps-sum').textContent = `Cutting ${L.length} sections…`;
      const series = await compute(L);
      const title = `${projectName() || 'Project'}: ${mode() === 'across' ? 'sections across A–B' : 'profiles parallel to A–B'} every ${opts().interval} m`;
      const credit = `${L.length} sections cut through the visible models (surface of each ${T.context}). Made with web3dgis. Section A–B = ${Math.hypot(S.b[0] - S.a[0], S.b[1] - S.a[1]).toFixed(2)} m.`;
      const base = (projectName() || 'project').replace(/[^\w-]+/g, '_') + '_profiles';
      if ($('ps-svg').checked) save(base + '.svg', toSVG(series, { title, vexag: vex, credit }), 'image/svg+xml');
      if ($('ps-dxf').checked) save(base + '.dxf', toDXF(series, { title, vexag: vex }), 'application/dxf');
      const cut = series.filter(s => s.lines.length).length;
      toast(`Exported ${cut} profile${cut === 1 ? '' : 's'}${cut < L.length ? ` (${L.length - cut} had no visible model to cut)` : ''}`);
      dlg.close();
    } catch (e) { $('ps-msg').textContent = e.message || String(e); }
    finally { $('ps-go').disabled = false; summary(); }
  };
  return { open: () => { if (!getSection()) { toast('Draw a section first (Analysis → Section)', 'bad'); return; } summary(); dlg.showModal(); } };
}
