// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Field models: a chosen set of models kept in the browser for use where the model folders cannot be reached.
//
// Why: the models are not on the web, only on the lab's folders. A supervisor with a tablet connects to those folders
// in the lab, chooses a trench and the models to keep, and takes the tablet to the site. In the field the records,
// polygons and points still come from the database over the site wifi (or from the offline copy of the database);
// only the models are read from the browser's own storage.
//
// How it works (method note):
//  * Preparing loads each chosen model once from its files, at the chosen texture size. The loader already stores the
//    parsed model (vertex buffers and the decoded texture) in the model cache (cachestore.js); a field model is that same
//    entry, kept by name. The pack lists path, folder, name and cache key of every model, plus a copy of the project
//    (layers, symbology, links, views), so the project opens with no folder.
//  * Field models are never trimmed from the cache to make room (cachestore.js). Clearing the model cache removes them.
//  * Opening the pack builds a FieldFolder: the same object the app gets from a scanned folder, with the pack's models.
//    The loader gets the cache key instead of a file and opens nothing (objworker.js).
//  * A model that is no longer in the cache says so, it is never replaced by something else.
// What it cannot do: it holds only the models chosen. Rasters and other files kept in the project folder are not in it.
import { ProjectFolder } from './fsaccess.js';
import { fieldGet, fieldPut, fieldClear, cacheClear, cacheBytesOf, cacheStats } from './cachestore.js';

/** The folder object for a pack: models from the pack, the project from its copy, nothing read from disk. */
export class FieldFolder extends ProjectFolder {
  constructor(pack) {
    super(pack.name, 'field');
    this.pack = pack;
    this.models = pack.models.map(m => ({ path: m.path, dir: m.dir, stem: m.stem, format: m.format || 'obj', entry: { fieldKey: m.cacheKey } }));
  }
  async readProject() { return this.pack.project ? JSON.parse(JSON.stringify(this.pack.project)) : null; }
  async writeProject(obj) {                                    // saved in the browser, with the pack
    this.pack.project = JSON.parse(JSON.stringify(obj, (k, v) => (k.startsWith('_') ? undefined : v)));
    this.pack.savedAt = new Date().toISOString();
    if (!(await fieldPut(this.pack))) throw new Error('The browser could not store the project copy');
    return 'saved';
  }
  async mergeLinked() { /* linked folders are not reachable: the pack holds the models itself */ }
}

let D = null;                          // services from main.js
export function initFieldPack(deps) { D = deps; }

const mb = (b) => `${Math.round(b / 1048576).toLocaleString()} MB`;
const when = (iso) => { try { return new Date(iso).toLocaleString(); } catch { return iso || ''; } };

/** Open the saved field models as the project (no folders needed). */
export async function openFieldModels() {
  const pack = await fieldGet();
  if (!pack?.models?.length) { D.toast('No field models are saved in this browser yet.', 'warn'); return false; }
  if (!(await D.confirmDiscard())) return false;
  await D.openFolder(new FieldFolder(pack));
  D.setMsg(`Field models: ${pack.models.length} model${pack.models.length === 1 ? '' : 's'} from ${when(pack.created)}; records come from the database, models from this device`);
  return true;
}

/** Wait until a model has finished loading (or failed). Held back for memory: other hidden models are freed first. */
async function loadOne(rec, tries = 0) {
  const m = D.manager;
  m._dispose(rec); rec.state = 'idle'; rec.error = null;
  m.preload(rec.path);
  const t0 = Date.now();
  while (rec.state === 'queued' || rec.state === 'loading' || (rec.state === 'idle' && Date.now() - t0 < 2500)) {
    await new Promise(r => setTimeout(r, 120));
    if (rec.state === 'idle' && Date.now() - t0 >= 2500) break;
  }
  if (rec.state === 'idle' && tries < 2) { m._enforceBudget(0); return loadOne(rec, tries + 1); }
  return rec.state === 'loaded';
}

/** Make the pack from the chosen model paths. progress(text, done, total) reports; shouldStop() cancels. */
async function prepare(paths, { texSize, clearFirst, progress, shouldStop }) {
  const m = D.manager, s = D.settings;
  try { await navigator.storage?.persist?.(); } catch { /* the browser decides; asking makes it less likely to free the models */ }
  const wasWanted = new Map(paths.map(p => [p, !!m.models.get(p)?.wanted]));
  if (clearFirst) await cacheClear();
  const keep = { tex: s.maxTex, cache: s.modelCache };
  s.maxTex = texSize; s.modelCache = true; m.fieldPrep = true;
  const old = await fieldGet();
  const pack = { v: 1, name: D.getFolder()?.name || 'project', created: new Date().toISOString(), texSize, project: D.snapshot(), models: [], failed: [] };
  if (old && !clearFirst) {                                      // keep models chosen earlier that are still in the cache
    const have = new Set(paths);
    for (const x of old.models || []) if (!have.has(x.path)) pack.models.push(x);
  }
  try {
    for (let i = 0; i < paths.length; i++) {
      if (shouldStop()) break;
      const rec = m.models.get(paths[i]); if (!rec) continue;
      progress(`Caching ${i + 1} of ${paths.length}: ${rec.name}`, i, paths.length);
      const ok = await loadOne(rec);
      if (ok && rec.cacheKey) {
        pack.models.push({ path: rec.path, dir: rec.dir, stem: rec.stem, format: rec.format || 'obj', cacheKey: rec.cacheKey, name: rec.name, group: rec.group, triangles: rec.triangles });
        await fieldPut(pack);                                    // kept at once: nothing later may trim it away
      } else pack.failed.push({ path: rec.path, why: rec.error || 'it did not load (not enough memory? switch other models off)' });
      m._dispose(rec); rec.state = 'idle';
      m.hiddenLRU = m.hiddenLRU.filter(p => p !== rec.path);
    }
    pack.bytes = await cacheBytesOf(pack.models.map(x => x.cacheKey));
    await fieldPut(pack);
  } finally {
    s.maxTex = keep.tex; s.modelCache = keep.cache; m.fieldPrep = false;
    for (const [p, w] of wasWanted) { const r = m.models.get(p); if (r && w) m._applyWanted(r); }     // what was on screen comes back
  }
  return pack;
}

/** The dialog: choose trench(es), models, texture size, whether to clear the cache first, then cache them. */
export async function openFieldDialog() {
  document.getElementById('fd-modal')?.remove();
  const esc = D.esc, folder = D.getFolder(), pack = await fieldGet(), st = await cacheStats();
  const inField = folder?.kind === 'field';
  const el = document.createElement('div'); el.id = 'fd-modal'; el.className = 'rp-modal';
  const packLine = pack?.models?.length
    ? `<b>${pack.models.length}</b> field model${pack.models.length === 1 ? '' : 's'} saved on this device (${mb(pack.bytes || 0)}), made ${esc(when(pack.created))}${pack.texSize ? `, textures up to ${pack.texSize} px` : ''}.`
    : 'No field models are saved on this device yet.';
  const head = `<h3>Field models</h3>
    <div class="muted small">For use on site without the model folders: the chosen models are kept on this device. Records, polygons and points still come from the database (over the site wifi, or the offline copy of the database).</div>
    <div class="small" style="margin:8px 0">${packLine}</div>`;
  const has = !!pack?.models?.length;
  // always present (hidden until there is a pack), so the buttons appear as soon as preparing has finished
  const useBtn = `<button id="fd-open" class="primary" ${inField ? 'disabled' : ''} ${has ? '' : 'hidden'}>${inField ? 'Field models are open now' : 'Open field models'}</button> <button id="fd-del" class="small-btn danger" ${has ? '' : 'hidden'}>Delete field models</button>`;
  if (inField || !folder || !D.manager.models.size) {
    el.innerHTML = `<div class="rp-box" role="dialog" aria-label="Field models">${head}
      <div class="row">${useBtn}<button id="fd-close" class="small-btn">Close</button></div>
      ${inField ? '' : '<div class="muted small" style="margin-top:8px">To choose models to keep: open the project from its folders in the lab, then open this again.</div>'}</div>`;
  } else {
    const groups = [...D.manager.groups.values()].filter(g => g.paths.length).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    const cur = D.settings.maxTex;
    el.innerHTML = `<div class="rp-box" role="dialog" aria-label="Field models" style="max-width:760px">${head}
      <div class="small"><b>1. Trench</b> (tick one or more)</div>
      <div id="fd-groups" class="small" style="max-height:150px;overflow:auto;border:1px solid var(--line,#ddd);border-radius:8px;padding:6px 10px">${groups.map((g, i) =>
        `<label class="block"><input type="checkbox" data-g="${i}"> ${esc(g.label)} <span class="muted">(${g.paths.length} model${g.paths.length === 1 ? '' : 's'})</span></label>`).join('')}</div>
      <div class="small" style="margin-top:8px"><b>2. Models</b> <button class="small-btn" id="fd-all" type="button">All</button> <button class="small-btn" id="fd-none" type="button">None</button></div>
      <div id="fd-models" class="small" style="max-height:200px;overflow:auto;border:1px solid var(--line,#ddd);border-radius:8px;padding:6px 10px"><span class="muted">Tick a trench above to list its models.</span></div>
      <div class="small" style="margin-top:8px"><b>3. Options</b></div>
      <label class="block small">Texture size <select id="fd-tex">${[1024, 2048, 4096, 8192].map(v => `<option ${v === (cur >= 1024 && cur <= 8192 ? cur : 2048) ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <span class="muted">smaller is lighter: a tablet copes best with 2048 or 4096</span></label>
      <label class="block small"><input type="checkbox" id="fd-clear"> Clear the current model cache first (${st.entries} model${st.entries === 1 ? '' : 's'}, ${mb(st.bytes)}; the field models now saved go too)</label>
      <div class="muted small">On an iPad, add Naucrate to the Home Screen first: Safari can free the storage of a website that has not been opened for a week.</div>
      <div id="fd-status" class="small" style="margin:8px 0;min-height:1.4em"></div>
      <div class="row"><button id="fd-go" class="primary" disabled>Cache the chosen models</button> <button id="fd-stop" class="small-btn" hidden>Stop</button> ${useBtn} <button id="fd-close" class="small-btn">Close</button></div></div>`;
  }
  document.body.appendChild(el);
  const q = (id) => el.querySelector(id), close = () => el.remove();
  q('#fd-close').onclick = close;
  if (q('#fd-open')) q('#fd-open').onclick = async () => { close(); await openFieldModels(); };
  if (q('#fd-del')) q('#fd-del').onclick = async () => {
    if (!window.confirm('Delete the field models and the project copy from this device? The model folders and the database are not touched.')) return;
    await fieldClear(); D.setMsg('Field models deleted from this device'); close();
  };
  if (!q('#fd-groups')) return;
  const groups = [...D.manager.groups.values()].filter(g => g.paths.length).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  const listModels = () => {
    const picked = [...el.querySelectorAll('#fd-groups input:checked')].map(c => groups[+c.dataset.g]);
    const have = new Set((pack?.models || []).map(x => x.path));
    q('#fd-models').innerHTML = picked.length ? picked.map(g => `<div><b>${esc(g.label)}</b></div>` + g.paths.map(p => {
      const r = D.manager.models.get(p);
      return `<label class="block"><input type="checkbox" data-p="${esc(p)}" checked> ${esc(r?.name || p)}${r?.stem && r.stem !== r.name ? ` <span class="muted">${esc(r.stem)}</span>` : ''}${have.has(p) ? ' <span class="muted">(already kept)</span>' : ''}</label>`;
    }).join('')).join('') : '<span class="muted">Tick a trench above to list its models.</span>';
    count();
  };
  const chosen = () => [...el.querySelectorAll('#fd-models input[data-p]:checked')].map(c => c.dataset.p);
  const count = () => { const n = chosen().length; q('#fd-go').disabled = !n; q('#fd-go').textContent = n ? `Cache ${n} model${n === 1 ? '' : 's'} for the field` : 'Cache the chosen models'; };
  el.querySelectorAll('#fd-groups input').forEach(c => { c.onchange = listModels; });
  el.addEventListener('change', (e) => { if (e.target.matches('#fd-models input')) count(); });
  q('#fd-all').onclick = () => { el.querySelectorAll('#fd-models input[data-p]').forEach(c => { c.checked = true; }); count(); };
  q('#fd-none').onclick = () => { el.querySelectorAll('#fd-models input[data-p]').forEach(c => { c.checked = false; }); count(); };
  let stop = false;
  q('#fd-stop').onclick = () => { stop = true; q('#fd-status').textContent = 'Stopping after this model…'; };
  q('#fd-go').onclick = async () => {
    const paths = chosen(); if (!paths.length) return;
    const clearFirst = q('#fd-clear').checked;
    if (clearFirst && !window.confirm('Clear the whole model cache first? Models are read from their files again the next time they are shown.')) return;
    stop = false; q('#fd-go').disabled = true; q('#fd-stop').hidden = false; q('#fd-close').disabled = true;
    try {
      const res = await prepare(paths, { texSize: +q('#fd-tex').value, clearFirst, shouldStop: () => stop, progress: (t) => { q('#fd-status').textContent = t; } });
      const bad = res.failed.length;
      q('#fd-status').innerHTML = `<b>${res.models.length}</b> model${res.models.length === 1 ? ' is' : 's are'} kept for the field (${mb(res.bytes || 0)}).${bad ? ` <span class="bad-text">${bad} did not load: ${esc(res.failed.slice(0, 3).map(f => `${f.path.split('/').pop()} (${f.why})`).join('; '))}</span>` : ''}${stop ? ' Stopped early.' : ''} Next, on site, choose <b>Field models → Open field models</b>.`;
      D.setMsg(`Field models ready: ${res.models.length}`);
    } catch (e) { q('#fd-status').innerHTML = `<span class="bad-text">${esc(e.message || String(e))}</span>`; }
    q('#fd-stop').hidden = true; q('#fd-close').disabled = false;
    if (await fieldGet()) { q('#fd-open').hidden = false; q('#fd-del').hidden = false; }
  };
}
