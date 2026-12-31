// SPDX-License-Identifier: GPL-3.0-or-later
// Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
//
// Relink wizard (Project → Relink folders…, or "Relink all…" in the notice about folders that were not found).
//
// Why: a project made on one computer links the model folders in place (the browser keeps a permission to each folder, not a path).
// On another computer, or after a drive letter changed, every linked folder is "not found". Relinking them one by one is slow when
// the same files are all on one disk (the NAS). Here the person points at ONE search folder (the NAS, or a folder of it) and the
// wizard finds each linked folder below it.
//
// Method (so that the choice is checked, not guessed):
//   1. Walk the search folder breadth-first (shallow folders first), at most MAX_DEPTH levels and MAX_DIRS folders, with a Stop button.
//      Hidden and system folders are skipped. Nothing is read except folder names.
//   2. A linked folder is looked for by NAME: the name of the folder it was made from (bulk links remember it as `source`), else the
//      last part of its name in the project (`subdir`). Same name, any letter case = a candidate.
//   3. Each candidate is VERIFIED against what the project knows about that link: the model folders a bulk link was made with
//      (link.folders) and the model files the project has settings for (trench moves, offsets, alignments, crops, links...: their paths
//      start with the link's name). Score = share of those that exist in the candidate.
//   4. The best candidate is proposed, with its score and path, and the runners-up can be picked. Weak or missing matches are not ticked.
//   5. Applying points each ticked link at the found folder (the same step as the single "Relink…") and rebuilds the project once.
// Nothing is changed in the project's settings: they are keyed by the model's path inside the linked folder, which does not change.

const MAX_DEPTH = 7, MAX_DIRS = 25000, SAMPLE = 25;
let D = null;
export function initRelinkWizard(deps) { D = deps; }

const lc = (s) => String(s || '').toLowerCase();
const basename = (p) => String(p || '').split('/').filter(Boolean).pop() || '';
const SKIP = /^(\$recycle\.bin|system volume information|@eadir|#recycle|\.|lost\+found)/i;

/** Model paths (relative to the link) that the project has something to say about: the evidence used to recognise the right folder. */
export function expectedPaths(project, subdir) {
  const pre = `${subdir}/`, out = new Set();
  const add = (p) => { if (typeof p === 'string' && p.startsWith(pre) && p.length > pre.length) out.add(p.slice(pre.length)); };
  for (const k of ['modelTrench', 'modelKeys', 'transforms', 'crops', 'modelFixes', 'modelOpacity', 'eosModels', 'divideParts', 'divideDone']) {
    for (const [key, v] of Object.entries(project?.[k] || {})) { add(key); if (Array.isArray(v)) v.forEach(add); }
  }
  for (const k of ['fullRes', 'removedModels', 'bulkQueue']) (project?.[k] || []).forEach(add);
  for (const k of Object.keys(project?.architecture?.items || {})) add(k);
  return [...out].filter(p => !/(^|\/)NaucrateGIS\//.test(p));       // parts this program saved are not in the original folder
}

async function exists(dir, rel, wantDir) {
  const parts = String(rel).split('/').filter(Boolean);
  try {
    let h = dir;
    for (let i = 0; i < parts.length - (wantDir ? 0 : 1); i++) h = await h.getDirectoryHandle(parts[i]);
    if (!wantDir) await h.getFileHandle(parts[parts.length - 1]);
    return true;
  } catch { return false; }
}

/** Breadth-first index of the folders below `root`: name (lower case) -> [{ h, path, depth }]. */
export async function indexTree(root, { maxDepth = MAX_DEPTH, maxDirs = MAX_DIRS, onProgress, stop = { v: false }, enough } = {}) {
  const byName = new Map(); let n = 0;
  const add = (name, rec) => { const k = lc(name); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(rec); };
  add(root.name, { h: root, path: '', depth: 0 });                  // the chosen folder itself may be the one
  let level = [{ h: root, path: '', depth: 0 }], truncated = false;
  for (let depth = 1; level.length && depth <= maxDepth; depth++) {
    const next = [];
    for (const { h, path } of level) {
      if (stop.v || n >= maxDirs) { truncated = true; break; }
      try {
        for await (const [name, child] of h.entries()) {
          if (child.kind !== 'directory' || SKIP.test(name)) continue;
          const p = path ? `${path}/${name}` : name, rec = { h: child, path: p, depth };
          n++; add(name, rec); next.push(rec);
        }
      } catch { /* unreadable folder: skip it */ }
      onProgress?.(n);
    }
    if (stop.v || truncated) break;
    if (enough?.(byName)) break;                                    // every wanted folder has a same-named candidate: no need to go deeper
    level = next;
  }
  return { byName, n, truncated: truncated || stop.v };
}

/** For each link: the candidates below the search folder, best first. Each has { rec, score, found, total, nameExact, how }. */
export async function matchLinks(links, project, index, onStep) {
  const out = [];
  for (const link of links) {
    const want = lc(link.source || basename(link.subdir)), alt = lc(basename(link.subdir));
    const names = new Set([want, alt]);
    let cands = [...names].flatMap(nm => index.byName.get(nm) || []);
    const seen = new Set(); cands = cands.filter(c => !seen.has(c.path) && seen.add(c.path));
    const exp = expectedPaths(project, link.subdir).slice(0, SAMPLE), dirs = (link.folders || []).slice(0, 12);
    const scored = [];
    for (const rec of cands) {
      onStep?.(link.subdir);
      let total = 0, found = 0;
      for (const f of dirs) { total++; if (await exists(rec.h, f, true)) found++; }
      for (const r of exp) { total++; if (await exists(rec.h, r, false)) found++; }
      const nameExact = lc(rec.h.name) === want || (rec.path === '' && lc(rec.h.name) === alt);
      scored.push({ rec, found, total, nameExact, score: total ? found / total : null,
        how: total ? `${found} of ${total} expected ${total === 1 ? 'item' : 'items'} found` : 'name only (nothing in the project to check it against)' });
    }
    scored.sort((a, b) => ((b.score ?? 0.5) - (a.score ?? 0.5)) || (Number(b.nameExact) - Number(a.nameExact)) || (a.rec.depth - b.rec.depth));
    out.push({ link, cands: scored });
  }
  return out;
}

const confidence = (c) => !c ? 'none' : c.score === null ? (c.nameExact ? 'name' : 'weak') : c.score >= 0.9 ? 'good' : c.score >= 0.4 ? 'partial' : 'weak';

/** The dialog. `which`: 'missing' (default) = only folders that were not found; 'all' = every linked folder. */
export async function openRelinkWizard(which = 'missing') {
  document.getElementById('rl-modal')?.remove();
  const project = D.getProject();
  const all = project?.linkedModels || [];
  if (!all.length) { D.setMsg('This project has no linked model folders.'); return; }
  const issues = new Set(D.getIssues());
  let links = which === 'all' ? all : all.filter(l => issues.has(l));
  const esc = D.esc;
  const el = document.createElement('div'); el.id = 'rl-modal'; el.className = 'rp-modal';
  document.body.appendChild(el);
  const stop = { v: false };
  const close = () => { stop.v = true; el.remove(); };
  const box = (inner) => { el.innerHTML = `<div class="rp-box" role="dialog" aria-label="Relink folders" style="max-width:860px">${inner}</div>`; };

  const start = () => {
    box(`<h3>Relink model folders</h3>
      <div class="muted small">${links.length ? `<b>${links.length}</b> linked folder${links.length === 1 ? '' : 's'} to find: ${esc(links.map(l => l.subdir).join(', '))}.` : 'Every linked folder was found already.'}
        Choose the folder that holds them: for example the disk on the NAS, or the folder of the project on it. The wizard looks below it for folders with the right names, checks that
        they hold the models your project has settings for, and proposes the match. Nothing is changed until you press <b>Relink</b>.</div>
      <label class="small block"><input type="checkbox" id="rl-all" ${which === 'all' ? 'checked' : ''}> include folders that are linked fine already (to move them to another disk)</label>
      <div class="row" style="margin-top:8px"><button id="rl-pick" class="primary" ${links.length ? '' : 'disabled'}>Choose the search folder…</button> <button id="rl-close" class="small-btn">Close</button></div>`);
    el.querySelector('#rl-close').onclick = close;
    el.querySelector('#rl-all').onchange = (e) => { links = e.target.checked ? all : all.filter(l => issues.has(l)); start(); };
    el.querySelector('#rl-pick').onclick = pick;
  };

  const pick = async () => {
    if (!window.showDirectoryPicker) { D.setMsg('Relinking needs Chrome or Edge (folder access).'); return; }
    let root; try { root = await window.showDirectoryPicker({ id: 'web3dgis-relink-root' }); } catch (e) { if (e.name !== 'AbortError') D.alertError(e); return; }
    try { if (!(await D.ensurePermission(root, 'read'))) { D.setMsg('No permission to read that folder.'); return; } } catch (e) { D.alertError(e); return; }
    stop.v = false;
    box(`<h3>Looking in “${esc(root.name)}”…</h3><div id="rl-prog" class="small">0 folders looked at</div>
      <div class="muted small">Only folder names are read. This stops by itself once every folder has a same-named candidate, or at ${MAX_DIRS.toLocaleString()} folders.</div>
      <div class="row" style="margin-top:8px"><button id="rl-stop" class="small-btn">Stop looking and use what was found</button></div>`);
    el.querySelector('#rl-stop').onclick = () => { stop.v = true; };
    const wanted = links.map(l => [lc(l.source || basename(l.subdir)), lc(basename(l.subdir))]);
    const index = await indexTree(root, { stop, onProgress: (n) => { const p = el.querySelector('#rl-prog'); if (p) p.textContent = `${n.toLocaleString()} folders looked at`; },
      enough: (byName) => wanted.every(ws => ws.some(w => byName.has(w))) });
    box(`<h3>Checking what was found…</h3><div id="rl-prog" class="small">…</div>`);
    const results = await matchLinks(links, project, index, (s) => { const p = el.querySelector('#rl-prog'); if (p) p.textContent = `Checking ${s}`; });
    show(root, index, results);
  };

  const show = (root, index, results) => {
    const chosen = results.map(r => ({ r, i: confidence(r.cands[0]) === 'good' || confidence(r.cands[0]) === 'name' ? 0 : (confidence(r.cands[0]) === 'partial' ? 0 : -1) }));
    const label = (c) => `${c.rec.path || '(the folder you chose)'} — ${c.how}`;
    box(`<h3>Relink model folders</h3>
      <div class="muted small">Searched ${index.n.toLocaleString()} folders below “${esc(root.name)}”${index.truncated ? ' (stopped before the end)' : ''}. Tick the matches you accept, change a proposal if another candidate is right, then <b>Relink</b>.</div>
      <div style="max-height:380px;overflow:auto;border:1px solid var(--line,#ddd);border-radius:8px;margin:8px 0">
      <table class="desc-table small" style="margin:0"><thead><tr><th></th><th>Linked folder</th><th>Found at</th><th>How sure</th></tr></thead><tbody>
      ${results.map((x, k) => {
        const c = x.cands[0], conf = confidence(c);
        const tick = conf === 'good' || conf === 'name';
        return `<tr data-k="${k}"><td><input type="checkbox" class="rl-on" ${tick ? 'checked' : ''} ${c ? '' : 'disabled'}></td><td><b>${esc(x.link.subdir)}</b></td>
          <td>${c ? `<select class="rl-sel">${x.cands.slice(0, 6).map((cc, j) => `<option value="${j}">${esc(label(cc))}</option>`).join('')}</select>` : '<span class="muted">not found below this folder</span>'}</td>
          <td class="rl-conf">${c ? esc({ good: 'good', name: 'name only', partial: 'partly', weak: 'weak' }[conf]) : '—'}</td></tr>`;
      }).join('')}</tbody></table></div>
      <div class="small muted">${results.some(x => !x.cands.length) ? 'Folders that were not found can be relinked one by one with their own Relink… button, or search a different folder. ' : ''}${results.some(x => ['weak', 'partial'].includes(confidence(x.cands[0]))) ? 'Partly and weak matches are not ticked: check them before accepting. ' : ''}</div>
      <div class="row"><button id="rl-go" class="primary" ${results.some(x => x.cands.length) ? '' : 'disabled'}>Relink the ticked folders</button> <button id="rl-again" class="small-btn">Search another folder…</button> <button id="rl-close" class="small-btn">Close</button> <span id="rl-msg" class="muted small"></span></div>`);
    el.querySelector('#rl-close').onclick = close;
    el.querySelector('#rl-again').onclick = pick;
    el.querySelectorAll('.rl-sel').forEach(sel => sel.onchange = () => {
      const tr = sel.closest('tr'), x = results[+tr.dataset.k], c = x.cands[+sel.value], conf = confidence(c);
      tr.querySelector('.rl-conf').textContent = { good: 'good', name: 'name only', partial: 'partly', weak: 'weak' }[conf];
      tr.querySelector('.rl-on').checked = conf === 'good' || conf === 'name';
    });
    el.querySelector('#rl-go').onclick = async () => {
      const picks = [...el.querySelectorAll('tbody tr')].map(tr => { const x = results[+tr.dataset.k], sel = tr.querySelector('.rl-sel'); return { x, on: tr.querySelector('.rl-on').checked, c: sel ? x.cands[+sel.value] : null }; }).filter(p => p.on && p.c);
      if (!picks.length) { el.querySelector('#rl-msg').textContent = 'Nothing ticked.'; return; }
      el.querySelector('#rl-go').disabled = true; el.querySelector('#rl-msg').textContent = 'Relinking…';
      try {
        D.snapshot();
        for (const { x, c } of picks) { await D.relinkHandle(x.link.key, c.rec.h); D.logChange('relink', `${x.link.subdir} → ${root.name}${c.rec.path ? `/${c.rec.path}` : ''}`); }
        await D.applyProject(true); D.markDirty();
        D.toast(`Relinked ${picks.length} folder${picks.length === 1 ? '' : 's'}`);
        const left = picks.length < links.length ? ` ${links.length - picks.length} left: use Relink… on them or search another folder.` : '';
        D.setMsg(`Relinked ${picks.length} folder${picks.length === 1 ? '' : 's'}.${left}`);
        close();
      } catch (e) { D.alertError(e); el.querySelector('#rl-go').disabled = false; }
    };
  };

  start();
  if (links.length) setTimeout(() => el.querySelector('#rl-pick')?.focus());
}
