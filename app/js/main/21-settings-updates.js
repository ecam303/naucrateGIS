// ---------------------------------------------------------------------------
// Bookmarks
// ---------------------------------------------------------------------------
$('btn-bookmark').onclick = () => {
  if (!project || !manager.origin) return;
  project.bookmarks.push({ name: `View ${project.bookmarks.length + 1}`, ...currentCamera() });
  markDirty(); renderBookmarks();
  setMsg(`Saved view "${project.bookmarks.at(-1).name}"`);
};
$('bookmark-select').onchange = (e) => {
  const b = project?.bookmarks[+e.target.value];
  if (b) applyCamera(b);
  e.target.value = '';
};
function renderBookmarks() {
  $('bookmark-select').innerHTML = `<option value="">Saved views${project?.bookmarks.length ? ` (${project.bookmarks.length})` : ''}…</option>` +
    (project?.bookmarks || []).map((b, i) => `<option value="${i}">${esc(b.name)}</option>`).join('');
  const list = $('bookmark-list');
  list.innerHTML = '';
  (project?.bookmarks || []).forEach((b, i) => {
    const el = document.createElement('div');
    el.className = 'bm';
    el.innerHTML = `<span class="name" title="Click to go, double-click to rename">${esc(b.name)}</span><button title="Delete">×</button>`;
    const name = el.querySelector('.name');
    name.onclick = () => applyCamera(b);
    name.ondblclick = () => {
      name.contentEditable = 'true'; name.focus();
      name.onblur = () => { name.contentEditable = 'false'; b.name = name.textContent.trim() || b.name; markDirty(); };
    };
    el.querySelector('button').onclick = () => { project.bookmarks.splice(i, 1); markDirty(); renderBookmarks(); };
    list.appendChild(el);
  });
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
function syncSettingsUI() {
  if ($('set-name')) { $('set-name').value = project?.name || ''; $('set-name-note').textContent = folder?.name && project && folder.name !== project.name ? `Folder on disk: ${folder.name}` : ''; }
  $('set-texsize').value = String(settings.maxTex);
  if ($('set-light')) { $('set-light').checked = !!lightKept; for (const id of ['set-texsize', 'set-visiblemb', 'set-budget', 'set-maxtris']) $(id).disabled = !!lightKept; }
  $('set-savein').value = settings.saveIn === 'linked' ? 'linked' : 'project';
  $('set-budget').value = settings.budgetMB; $('set-visiblemb').value = settings.visibleMB >= NO_LIMIT ? 0 : (settings.visibleMB || 2000);
  if ($('set-visibleauto')) { $('set-visibleauto').checked = !!settings.visibleAuto && !lightKept; $('set-visibleauto').disabled = !!lightKept; if (!lightKept) $('set-visiblemb').disabled = !!settings.visibleAuto; }
  $('set-drape').checked = settings.drapeFlat !== false; $('set-drape-dem').checked = settings.drapeDem !== false; $('set-drape-dem').disabled = settings.drapeFlat === false;
  $('set-cache').checked = settings.modelCache !== false; $('set-cachemb').value = settings.cacheMB || 6000; showCacheInfo();
  $('set-maxtris').value = settings.maxTris ? +(settings.maxTris / 1e6).toFixed(1) : 0;
  $('set-shade').checked = settings.shade;
  fillCrsSelect($('set-crs'), project?.crs ?? (profile.default_crs || dbSrid), true, !!project?.noCrs);
  $('set-crs').disabled = !project; $('set-crs-other-row').hidden = true;
  $('set-hide-empty').checked = !!project?.hideEmptyTrenches;
  $('set-autosave').checked = autosaveOn();
  $('set-asksave').checked = askSave();
  $('set-tint').checked = !settings.noTint;
  $('set-scale').checked = scaleBarPref();
  $('set-lod').value = settings.lodMode || 'balanced';
  $('set-bg').value = bgPref();
}
// Tint of the selected model: a viewing preference of this computer (all projects), not of a project
function tintPref() { try { return localStorage.getItem('web3dgis.tint') !== 'off'; } catch { return true; } }
settings.noTint = !tintPref();
function lodPref() { try { return localStorage.getItem('web3dgis.lod') || 'balanced'; } catch { return 'balanced'; } }
settings.lodMode = lodPref();
$('set-lod').onchange = (e) => {
  try { localStorage.setItem('web3dgis.lod', e.target.value); } catch { /* private mode */ }
  settings.lodMode = e.target.value; scheduleLod(0);
};
$('set-scale').onchange = (e) => {
  try { localStorage.setItem('web3dgis.scalebar', e.target.checked ? 'on' : 'off'); } catch { /* private mode */ }
  syncScaleBar();
};
$('set-tint').onchange = (e) => {
  try { localStorage.setItem('web3dgis.tint', e.target.checked ? 'on' : 'off'); } catch { /* private mode */ }
  settings.noTint = !e.target.checked; manager.restyleAll();
};
$('set-bg').oninput = (e) => { try { localStorage.setItem('web3dgis.bg', e.target.value); } catch { /* private mode */ } setBg(); requestRender(); };
$('set-bg-reset').onclick = () => { try { localStorage.removeItem('web3dgis.bg'); } catch { /* private mode */ } $('set-bg').value = '#ffffff'; setBg(); requestRender(); };
$('set-asksave').onchange = (e) => setAskSave(e.target.checked);
$('set-autosave').onchange = (e) => { try { localStorage.setItem('web3dgis.autosave', e.target.checked ? 'on' : 'off'); } catch { /* private mode */ } if (e.target.checked) scheduleAutosave(); else clearTimeout(autosaveTimer); };
$('set-hide-empty').onchange = (e) => { if (!project) return; project.hideEmptyTrenches = e.target.checked; markDirty(); rebuildAllFeatures(); renderTree(); renderQueries(); };

// ---- Settings -> Updates: "Update Naucrate GIS" downloads the newest version from GitHub (server side, updater.py), replaces only the
// files that changed (old ones are backed up) and ends with a pop-up listing what is new. Settings, logins and projects are never touched.
const updPost = async (body) => {
  const r = await fetch('api/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
  return r.json();
};
const updMsg = (t, bad) => { const m = $('upd-msg'); m.textContent = t || ''; m.classList.toggle('bad', !!bad); };
async function updInfo() {
  try {
    const i = await (await fetch('api/update')).json();
    $('upd-sum').textContent = `version ${i.version}${i.commit ? ` (${i.commit})` : ''}`;
    $('upd-token-clear').hidden = !i.hasToken;
    $('upd-token').placeholder = i.hasToken ? '(a token is saved: paste a new one to replace it)' : 'github_pat_…';
    if (i.hasToken) $('upd-token-box').dataset.has = '1'; else delete $('upd-token-box').dataset.has;
    return i;
  } catch { $('upd-sum').textContent = ''; return null; }
}
function updShow(out, done) {
  const dlg = $('upd-dlg'), n = (out.files || []).length;
  const upToDate = out.upToDate, ask = !!out.needsConfirm;
  $('upd-title').textContent = upToDate ? 'Naucrate GIS is up to date' : ask ? 'Some files were changed on this computer' : done ? 'Naucrate GIS is updated' : `${n} file${n === 1 ? '' : 's'} would change`;
  $('upd-title').className = upToDate || done ? 'ok' : '';
  $('upd-versions').textContent = upToDate ? `Version ${out.current}: nothing newer on GitHub.`
    : `Version ${out.current}${out.latest && out.latest !== out.current ? ` → ${out.latest}` : ''} · ${out.changed} file${out.changed === 1 ? '' : 's'} ${done ? 'replaced' : 'differ'}${out.new ? `, ${out.new} new` : ''}`;
  const notes = $('upd-notes'); notes.hidden = upToDate || !out.changelog; notes.textContent = (out.changelog || '').replace(/^##\s*/gm, '').replace(/^\s*[-*]\s+/gm, '• ');   // plain text: no markdown marks
  const fl = $('upd-file-list'); fl.textContent = '';
  for (const f of out.files || []) { const li = document.createElement('li'); li.textContent = f.path; if (f.status === 'new') li.className = 'new'; fl.appendChild(li); }
  $('upd-files').hidden = !n; $('upd-files-sum').textContent = `Files ${done ? 'updated' : 'that would change'} (${n})`;
  const warn = $('upd-warn'), reload = $('upd-reload'), force = $('upd-force');
  warn.hidden = true; reload.hidden = true; force.hidden = true; $('upd-relaunch').hidden = true;
  // files changed on this computer since the last update (your own colours, wording, fixes): never replaced unannounced
  const mine = new Set(out.yours || []);
  for (const li of fl.children) if (mine.has(li.textContent)) li.className = 'yours';
  if (mine.size && !done) {
    $('upd-files').open = true; warn.hidden = false; force.hidden = !ask;
    warn.textContent = `${mine.size} of these file${mine.size === 1 ? ' was' : 's were'} changed on this computer since the last update (marked "yours"). `
      + 'Updating replaces them with the new version; your versions are kept in the backup folder, so your changes can be put back in afterwards.';
  }
  if (done && out.needsRestart) {
    warn.hidden = false; $('upd-relaunch').hidden = false;
    warn.textContent = 'One more step: the program itself changed, so it has to start again. Press Relaunch Naucrate GIS (or close the black Naucrate GIS window and open it again from your desktop shortcut). '
      + (dirty ? 'Save your project first (Ctrl+S).' : '');
  } else if (done && out.needsReload) {
    reload.hidden = false; warn.hidden = !dirty; warn.textContent = dirty ? 'You have unsaved changes: save your project (Ctrl+S) before reloading.' : '';
  }
  const kept = out.kept || [];
  $('upd-kept').hidden = !kept.length;
  $('upd-kept').textContent = kept.length ? `Kept as they are, because you changed them and the new version did not: ${kept.join(', ')}` : '';
  $('upd-backup').hidden = !(done && out.backup); $('upd-backup').textContent = out.backup ? `The files that were replaced are kept in: ${out.backup}` : '';
  if (!dlg.open) dlg.showModal();
}
async function updRun(apply, force = false) {
  const go = $('upd-go'); go.disabled = true; $('upd-check').style.pointerEvents = 'none';
  updMsg(apply ? 'Downloading the newest version from GitHub…' : 'Looking on GitHub…');
  try {
    const out = await updPost({ action: apply ? 'apply' : 'check', force });
    if (!out.ok) { updMsg(out.error, true); if (/token|private|refused/i.test(out.error)) $('upd-token-box').open = true; return; }
    updMsg(out.upToDate ? `Up to date (version ${out.current}).` : out.needsConfirm ? 'Not updated yet: some files were changed on this computer (see the box).'
      : apply ? `Updated to ${out.latest}.` : `${out.files.length} file(s) differ from GitHub.`);
    updShow(out, apply && out.updated);
    if (apply && out.updated) toast(`Updated to ${out.latest}`);
    updInfo();
  } catch (e) { updMsg(`Could not update: ${e.message}`, true); }
  finally { go.disabled = false; $('upd-check').style.pointerEvents = ''; }
}
$('upd-go').onclick = () => updRun(true);
$('upd-check').onclick = (e) => { e.preventDefault(); updRun(false); };
$('upd-reload').onclick = () => location.reload();
/** Relaunch after an update that changed the program itself: ask the server to start again, wait until it has gone away and
 *  answers again (a new process), then reload this page. If it does not come back in 40 s, say what to do by hand. */
$('upd-relaunch').onclick = async () => {
  if (dirty && !window.confirm('You have unsaved changes in the project. Relaunch anyway? (Cancel, then Ctrl+S, to save first.)')) return;
  const btn = $('upd-relaunch'), warn = $('upd-warn'); btn.disabled = true; warn.hidden = false; warn.textContent = 'Relaunching Naucrate GIS…';
  try {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms)), t0 = Date.now();
    const before = (await (await fetch('api/update', { cache: 'no-store' })).json().catch(() => ({}))).run?.started;
    const out = await updPost({ action: 'restart' });
    if (!out.ok) throw new Error(out.error || 'the program did not accept the request');
    await sleep(800);
    for (;;) {                                                     // wait for a NEW run: the old one may answer once more before it lets go
      try { const r = await fetch('api/update', { cache: 'no-store' }); if (r.ok) { const j = await r.json(); if (!before || !j.run || j.run.started !== before) break; } } catch { /* not up yet */ }
      if (Date.now() - t0 > 40000) throw new Error('it did not come back within 40 seconds');
      await sleep(500);
    }
    window.__relaunched = true; location.reload();
  } catch (e) { btn.disabled = false; warn.textContent = `Could not relaunch (${e.message}). Close the black Naucrate GIS window and open Naucrate GIS again from your desktop shortcut.`; }
};
$('upd-force').onclick = () => { $('upd-dlg').close(); updRun(true, true); };
async function updToken(clear) {
  try {
    const out = await updPost({ action: 'token', token: clear ? '' : $('upd-token').value });
    $('upd-token').value = ''; updMsg(clear ? 'GitHub access removed.' : 'GitHub access saved.'); await updInfo();
  } catch (e) { updMsg(e.message, true); }
}
$('upd-token-save').onclick = () => { if ($('upd-token').value.trim()) updToken(false); else updMsg('Paste the token first.', true); };
$('upd-token-clear').onclick = () => updToken(true);
$('upd-box').addEventListener('toggle', () => { if ($('upd-box').open) updInfo(); });
if (!api.hosted) updInfo();          // the hosted copy is updated on the server, not from here
$('set-drape').onchange = (e) => { settings.drapeFlat = e.target.checked; $('set-drape-dem').disabled = !settings.drapeFlat; markDirty(); redrapeFlatLayers(); setMsg(settings.drapeFlat ? 'Flat layers (no Z) are draped over the models' + (settings.drapeDem !== false ? ' and the DEM' : '') : 'Flat layers are drawn as the layer settings say (draped only where config.toml asks for it)'); };
$('set-drape-dem').onchange = (e) => { settings.drapeDem = e.target.checked; markDirty(); redrapeFlatLayers(); };
/** Set-up kit (setupkit.py): make one for colleagues, or install one received.
 *  With "Include my project" the kit also carries the project's settings and changes (project.3dgis.json as it is NOW, unsaved changes too)
 *  and the project's small files (pictures, solids, assets), under project/. The 3D models themselves are not packed: the colleague re-links them.
 *  The server checks the kit and installs the set-up; the browser writes the project into a folder the colleague picks. */
(() => {
  const msg = (t, bad) => { const e = $('kit-msg'); e.textContent = t; e.className = `small ${bad ? 'bad-text' : 'muted'}`; };
  let picked = null, pickedBytes = null, pickedInfo = null;
  // A bar that shows the work is going on: a percentage while a file is read and sent, a moving bar (no value) while the program checks it.
  const prog = (pct) => { const e = $('kit-prog'); if (pct === false) { e.hidden = true; return; } e.hidden = false; if (pct == null) e.removeAttribute('value'); else e.value = pct; };
  const postZip = (url, body, label) => new Promise((res, rej) => {                 // fetch cannot report upload progress, XMLHttpRequest can
    const x = new XMLHttpRequest(); x.open('POST', url); x.setRequestHeader('Content-Type', 'application/zip');
    x.upload.onprogress = (e) => { if (e.lengthComputable) { const p = Math.round(e.loaded / e.total * 100); prog(p); msg(`${label} ${p}% (${fmtNum(Math.round(e.loaded / 1048576))} of ${fmtNum(Math.round(e.total / 1048576))} MB)`); } };
    x.upload.onload = () => { prog(null); msg('The program is checking the kit…'); };
    x.onload = () => res({ status: x.status, json: async () => JSON.parse(x.responseText) });
    x.onerror = () => rej(new Error('network')); x.send(body);
  });
  const MODEL_EXT = /\.(obj|mtl|tif|tiff|zip|mp4|mov|las|laz|ply|e57)$/i, IMG_EXT = /\.(jpe?g|png)$/i, SMALL = 8e6, TOTAL = 150e6;
  let kitProjChosen = false;
  $('kit-proj').addEventListener('change', () => { kitProjChosen = true; });
  const refreshMake = () => {
    const ok = !!project && folder?.root?.entries;
    $('kit-proj').disabled = !ok; if (!ok) $('kit-proj').checked = false;
    else if (!kitProjChosen) $('kit-proj').checked = true;       // a colleague should get the data and settings too, unless this is untouched on purpose
    $('kit-proj-note').textContent = ok ? `Project “${project.name}”: its settings and changes go in, the 3D models stay where they are.` : 'Open a project to include it.';
  };
  document.querySelector('#kit-box').addEventListener('toggle', refreshMake);
  /** The project's small files: every file up to 8 MB except models, rasters and the textures lying beside a model. */
  async function projectFiles() {
    const out = [], skipped = []; let total = 0;
    const walk = async (dir, rel, depth) => {
      const here = []; for await (const [name, h] of dir.entries()) here.push([name, h]);
      const hasModel = here.some(([n, h]) => h.kind === 'file' && /\.obj$/i.test(n));
      for (const [name, h] of here) {
        if (name.startsWith('.') && name !== '.assets') continue;
        const path = rel ? `${rel}/${name}` : name;
        if (h.kind === 'directory') { if (depth < 4 && name !== OUTPUT_DIR) await walk(h, path, depth + 1); else if (name === OUTPUT_DIR) skipped.push(`${path}/ (aligned/cropped models)`); continue; }
        if (path === 'project.3dgis.json') continue;                       // written from memory, below
        if (MODEL_EXT.test(name) || (hasModel && IMG_EXT.test(name))) { skipped.push(path); continue; }
        const f = await h.getFile();
        if (f.size > SMALL || total + f.size > TOTAL) { skipped.push(`${path} (${(f.size / 1e6).toFixed(1)} MB)`); continue; }
        total += f.size; out.push({ name: `project/${path}`, data: new Uint8Array(await f.arrayBuffer()) });
      }
    };
    await walk(folder.root, '', 0);
    return { out, skipped };
  }
  $('kit-make').onclick = async () => {
    // The Save-as window is asked for FIRST, while the click is fresh: packing a project can take a long time, after which the browser no longer
    // allows the window, and a download started from a blob that has been revoked meanwhile arrives as an empty (0 KB) file. With a file handle
    // the zip is written straight to the chosen file and its size is checked afterwards.
    let out = null;
    if (window.showSaveFilePicker && askSave() && !(navigator.webdriver && !window.__forceSavePicker)) {
      try { out = await window.showSaveFilePicker({ id: 'web3dgis-export', suggestedName: 'naucrate-setup-kit.zip', types: [{ description: 'ZIP archive', accept: { 'application/zip': ['.zip'] } }] }); }
      catch (e) { if (e?.name === 'AbortError') { msg('Cancelled: nothing was saved.'); return; } out = null; }
    }
    msg('Making the kit…');
    try {
      const r = await fetch(`api/kit/make?note=${encodeURIComponent($('kit-note').value || '')}${$('kit-token').checked ? '&token=1' : ''}`);
      if (!r.ok || (r.headers.get('Content-Type') || '').includes('json')) { const j = await r.json().catch(() => ({})); throw new Error(j.error || `the server answered ${r.status}`); }
      let blob = await r.blob(), extra = '';
      let info = {}; try { info = JSON.parse(r.headers.get('X-Kit-Info') || '{}'); } catch { /* optional */ }
      if ($('kit-proj').checked) {
        msg('Packing the project…'); prog(null);
        const kit = zipEntries(new Uint8Array(await blob.arrayBuffer())), entries = [];
        const { out, skipped } = await projectFiles();
        const json = projectText(project);
        const linked = (project.linkedModels || []).map(l => l.subdir);
        for (const [name, get] of kit) {
          let data = await get();
          if (name === 'kit.json') { const m = JSON.parse(new TextDecoder().decode(data)); m.project = { name: project.name, files: out.length + 1, linked, skipped: skipped.length, savedAt: new Date().toISOString() }; data = new TextEncoder().encode(JSON.stringify(m, null, 1)); }
          entries.push({ name, data });
        }
        entries.push({ name: 'project/project.3dgis.json', data: new TextEncoder().encode(json) }, ...out);
        blob = new Blob([VX.zipStore(entries)], { type: 'application/zip' });
        extra = ` + project “${project.name}” (${out.length + 1} files; ${skipped.length} large file${skipped.length === 1 ? '' : 's'} such as models left out; ${linked.length} linked folder${linked.length === 1 ? '' : 's'} to re-link)`;
      }
      prog(false);
      const nFiles = [...zipEntries(new Uint8Array(await blob.arrayBuffer()))].length;
      if (!blob.size || !nFiles) throw new Error('The kit came out empty: nothing was saved. Try again, and tell me if it repeats.');
      let savedAs = 'naucrate-setup-kit.zip';
      if (out) {
        const w = await out.createWritable(); await w.write(blob); await w.close();
        const got = (await out.getFile()).size; savedAs = out.name;
        if (got !== blob.size) throw new Error(`The file ${out.name} was written with ${got} bytes instead of ${blob.size}: choose another folder or drive and try again.`);
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = 'naucrate-setup-kit.zip'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 300000);   // not 5 s: a Save window left open meant an empty file
      }
      msg(`Kit saved as ${savedAs} (${nFiles} files, ${fmtNum(Math.round(blob.size / 1024))} KB${info.layers != null ? `; ${info.layers} layers, ${info.bulk} ${T.bulk} sources, ${(info.files || []).length - 1} image(s)` : ''})${extra}. Check the file is not 0 KB. Send it to your colleagues by email or a shared drive, not by a public web page.`);
    } catch (e) { prog(false); msg(e.message || String(e), true); }
  };
  // From the start screen: the kit box itself is moved into the start card (same controls, same code), and moved back to Settings when a project opens.
  $('st-kit').onclick = () => {
    const box = $('kit-box'), slot = $('st-kit-slot'); slot.hidden = false; slot.appendChild(box); box.open = true; refreshMake();
    new MutationObserver((_, ob) => { if ($('start').hidden) { document.querySelector('[data-pane="settings"]').appendChild(box); slot.hidden = true; ob.disconnect(); } }).observe($('start'), { attributes: true, attributeFilter: ['hidden'] });
    $('kit-file').click();
  };
  $('kit-pick').onclick = () => $('kit-file').click();
  $('kit-file').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    $('kit-apply').hidden = true; $('kit-opts').hidden = true; $('kit-info').textContent = ''; picked = pickedBytes = pickedInfo = null; msg('Reading the kit…');
    try {
      if (!f.size) throw new Error('This file is empty (0 KB): the kit did not download properly. Make it again.');
      msg(`Reading the kit from its folder… (${fmtNum(Math.round(f.size / 1048576))} MB; a kit on a network drive can take a minute)`); prog(0);
      let resp; try { resp = await postZip('api/kit/inspect', f, 'Reading the kit…'); }
      catch { throw new Error('The program did not answer, or the file could not be read. Most likely the program that is running is an older version than this page: close its black window, start Naucrate GIS again (Start Naucrate GIS.cmd), reload this page with Ctrl+F5 and choose the kit again. If the kit is on a network drive, copy it to the Desktop first.'); }
      if (resp.status === 404) throw new Error('This copy of the program has no set-up kit support: update it and restart it (close the black window, start it again), then try again.');
      const j = await resp.json().catch(() => { throw new Error(`The program answered something unexpected (${resp.status}). Restart it and try again.`); });
      if (!j.ok) throw new Error(j.error || 'this is not a usable set-up kit');
      picked = f; pickedInfo = j;
      const pr = j.project;
      $('kit-info').innerHTML = `<b>${esc(j.profile || 'Set-up kit')}</b>: ${j.layers} layers, ${j.bulk} ${T.bulk} sources, ${(j.files || []).filter(f => f.startsWith('files/')).length} image(s)${j.tables ? ', and your description of the tables' : ''}${j.token ? ', and the update access token' : ''}. Made ${esc(j.made || '?')}${j.program ? ` with Naucrate GIS ${esc(j.program)}` : ''}.${j.note ? `<br>Note: ${esc(j.note)}` : ''}<br>Installing the set-up replaces: ${esc((j.replaces || []).join(', ') || 'nothing')}.`
        + (pr ? `<br>It also holds the project <b>${esc(pr.info?.name || '')}</b> (${pr.files} files, ${fmtNum(Math.round(pr.bytes / 1024))} KB)${(pr.info?.linked || []).length ? `; model folders to re-link afterwards (Project → Relink folders… ${T.finds} them on a disk you choose): ${esc(pr.info.linked.join(', '))}` : ''}.` : '');
      $('kit-opts').hidden = false; $('kit-do-cfg').checked = true;
      $('kit-do-proj-row').hidden = !pr; $('kit-do-proj').checked = !!pr;
      $('kit-apply').hidden = false; msg('Nothing has been changed yet.');
    } catch (err) { msg(err.message || String(err), true); } finally { prog(false); }
  };
  /** Write the kit's project/ files into a folder the person picks (it must not hold a project already). */
  /** Ask for the project's folder. This must be the FIRST thing a click does: the browser only allows the folder window shortly after the click,
   *  and installing the set-up first (which takes seconds) made it refuse ("Must be handling a user gesture"). */
  async function chooseProjectFolder() {
    if (!window.showDirectoryPicker) throw new Error('this browser cannot write to a folder: use Chrome or Edge for the project part');
    const dir = await window.showDirectoryPicker({ mode: 'readwrite' });
    msg(`Checking the folder “${dir.name}”… (if the browser asks to allow editing files there, answer Allow; a network drive can take a minute)`); prog(null);
    let has = false;
    try {
      await Promise.race([dir.getFileHandle('project.3dgis.json'), new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { name: 'KitTimeout' })), 45000))]);
      has = true;
    } catch (e) {
      if (e?.name === 'KitTimeout') { prog(false); throw new Error(`The folder “${dir.name}” did not answer within 45 seconds. If it is on a network drive, choose a folder on this computer first (for example on the Desktop), install into it, and move the folder afterwards.`); }
      /* NotFoundError: no project file there, good */
    }
    prog(false);
    if (has) throw new Error(`“${dir.name}” already holds a project: choose an empty folder`);
    return dir;
  }
  async function installProject(bytes, dir) {
    const z = [...zipEntries(bytes)], total = z.filter(([nm]) => nm.startsWith('project/') && !nm.endsWith('/')).length; let n = 0; prog(0);
    for (const [name, get] of z) {
      if (!name.startsWith('project/') || name.endsWith('/')) continue;
      const parts = name.slice('project/'.length).split('/').filter(Boolean);
      if (parts.some(x => x === '..' || x === '.')) continue;
      let d = dir; for (const part of parts.slice(0, -1)) d = await d.getDirectoryHandle(part, { create: true });
      const w = await (await d.getFileHandle(parts.at(-1), { create: true })).createWritable(); await w.write(await get()); await w.close(); n++;
      if (n % 5 === 0 || n === total) { prog(Math.round(n / total * 100)); msg(`Writing the project files… ${n} of ${total}`); await new Promise(r => setTimeout(r)); }
    }
    prog(false);
    return { name: dir.name, n, root: dir };
  }
  $('kit-apply').onclick = async () => {
    if (!picked) return; $('kit-apply').disabled = true;
    const done = [];
    try {
      let projDir = null;
      if (pickedInfo?.project && $('kit-do-proj').checked) {
        msg('Choose an empty folder for the project… (the folder window may open behind this one: look at the taskbar)');
        try { projDir = await chooseProjectFolder(); }
        catch (e) { if (e?.name === 'AbortError') { msg('Cancelled: nothing was installed.'); $('kit-apply').disabled = false; return; } throw e; }
      }
      msg('Installing…');
      if ($('kit-do-cfg').checked) {
        prog(0); const j = await (await postZip('api/kit/apply', picked, 'Installing the set-up…')).json(); prog(false);
        if (!j.ok) throw new Error(j.error || 'the kit could not be installed');
        done.push(`Set-up installed (${j.written.length} files).${j.backup ? ` Your previous files are in ${j.backup}.` : ''} Close the Naucrate GIS window (the black server window) and start it again to use it.`);
      }
      if (projDir) {
        const r = await installProject(new Uint8Array(await picked.arrayBuffer()), projDir);
        const linked = pickedInfo.project.info?.linked || [];
        if (!project && r.root) { try { await rememberHandle(r.root); lastHandle = r.root; await openHandle(r.root); done.push(`Project opened from the folder “${r.name}”.`); } catch (e) { done.push(`The project could not be opened automatically (${e.message || e}): use Open folder… on “${r.name}”.`); } }
        if (project && done.some(d => d.startsWith('Project opened'))) { const linked2 = linked; done.push(`Next: Project → Relink folders… and choose the disk that holds the models${linked2.length ? ` (${linked2.join(', ')})` : ''}: it finds them for you.`); }
        else         done.push(`Project written to the folder “${r.name}” (${r.n} files). Use Open folder… on it${linked.length ? `, then Project → Relink folders… and choose the disk that holds the models (${linked.join(', ')}): it finds them for you` : ''}.`);
      }
      if (!done.length) throw new Error('Nothing is ticked to install.');
      $('kit-apply').hidden = true; $('kit-opts').hidden = true; picked = pickedInfo = null;
      msg(done.join(' '));
    } catch (err) { msg((done.length ? `${done.join(' ')} But: ` : '') + (err.message || String(err)), true); }
    $('kit-apply').disabled = false;
  };
})();
/** Model cache (cachestore.js): size line, limit, clear. */
async function showCacheInfo() {
  const st = await cacheStats();
  $('cache-info').textContent = st.entries ? `Cache: ${st.entries} model${st.entries > 1 ? 's' : ''}, ${fmtNum(Math.round(st.bytes / 1048576))} MB` : 'Cache: empty';
}
$('set-cache').onchange = (e) => { settings.modelCache = e.target.checked; markDirty(); setMsg(settings.modelCache ? 'Models are remembered from now on' : 'Model cache off (what is stored stays until you clear it)'); };
$('set-cachemb').onchange = async (e) => { settings.cacheMB = Math.max(500, +e.target.value || 6000); markDirty(); await cacheTrim(settings.cacheMB * 1048576); showCacheInfo(); };
$('cache-clear').onclick = async () => { await cacheClear(); showCacheInfo(); setMsg('Model cache cleared: models are read from their files again'); };
manager.addEventListener('built', (() => { let t = null; return () => { clearTimeout(t); t = setTimeout(async () => { if (settings.modelCache !== false) await cacheTrim((settings.cacheMB || 6000) * 1048576); showCacheInfo(); }, 6000); }; })());
$('set-name').onchange = (e) => {
  if (!project) return;
  const n = e.target.value.trim() || folder?.name || 'Project';
  e.target.value = n; if (n === project.name) return;
  const old = project.name; project.name = n; markDirty(); logChange('Project', `renamed from “${old}” to “${n}”`);
  document.title = `• ${n} — Naucrate GIS`; rememberProjectName(folder?.name || '', n); renderTree(); syncSettingsUI(); setMsg(`Project renamed to “${n}”. Save the project to keep it.`);
};
$('set-savein').onchange = (e) => { settings.saveIn = e.target.value; markDirty(); setMsg(settings.saveIn === 'linked' ? `Aligned and cropped models are saved in a ${OUTPUT_DIR} folder inside each model's own folder` : 'Aligned and cropped models are saved in the project folder'); };
/** Light mode on/off for this computer. Models already open are read again so the lower limits really apply. */
function setLightMode(on) {
  try { localStorage.setItem('naucrate.light', on ? '1' : '0'); } catch { /* private window: lasts until the page closes */ }
  if (on && !lightKept) lightApply(); else if (!on && lightKept) lightRelease();
  renderer.setPixelRatio(on ? 1 : Math.min(window.devicePixelRatio, 2));
  const w = canvas.clientWidth, h = canvas.clientHeight; renderer.setSize(w, h, false);
  manager.settings.maxTris = settings.maxTris;
  for (const r of manager.models.values()) if (r.object3d) { manager._dispose(r); r.state = 'idle'; manager._applyWanted(r); }
  manager._enforceBudget(); manager._kick(); syncSettingsUI(); requestRender();
  toast(on ? 'Light mode is on for this computer: smaller textures (1024), less memory, simpler far models. The project itself is not changed.' : 'Light mode is off: the project\'s own limits are back.', 'ok');
}
if ($('set-light')) $('set-light').onchange = (e) => setLightMode(e.target.checked);
$('set-texsize').onchange = (e) => { settings.maxTex = +e.target.value; markDirty(); setMsg('New texture size applies to models loaded from now on'); };
$('set-budget').onchange = (e) => { settings.budgetMB = Math.max(0, +e.target.value || 0); manager._enforceBudget(); markDirty(); };
$('set-visiblemb').onchange = (e) => {
  const v = +e.target.value;
  settings.visibleAuto = false; settings.visibleMB = v === 0 && e.target.value !== '' ? NO_LIMIT : Math.max(300, v || 2000);
  manager._kick(); markDirty(); setMsg(settings.visibleMB >= NO_LIMIT ? 'Models in memory: no limit. If the browser tab crashes with many models on, set a number again.' : `Models in memory: up to ${fmtNum(settings.visibleMB)} MB`);
};
$('set-visibleauto').onchange = (e) => {
  settings.visibleAuto = e.target.checked; if (settings.visibleAuto) settings.visibleMB = autoVisibleMB();
  $('set-visiblemb').disabled = settings.visibleAuto; $('set-visiblemb').value = settings.visibleMB >= NO_LIMIT ? 0 : settings.visibleMB;
  manager._kick(); markDirty(); setMsg(settings.visibleAuto ? `Models in memory: automatic, ${fmtNum(settings.visibleMB)} MB on this computer` : 'Models in memory: your own number (0 = no limit)');
};
$('set-maxtris').onchange = (e) => { const v = Math.max(0, +e.target.value || 0); settings.maxTris = Math.round(v * 1e6); manager.settings.maxTris = settings.maxTris; markDirty(); setMsg(v ? `Models over ${v} M triangles load as a simplified preview, from now on (Load full detail in a model's info shows all of it)` : 'No triangle limit for models loaded from now on'); };
$('set-shade').onchange = (e) => { settings.shade = e.target.checked; manager.restyleAll(); markDirty(); };
// ---- Project coordinate system ---------------------------------------------------------------
// The choices are the grids the viewer can project models and rasters into (proj.js: Transverse
// Mercator grids): the UTM zones over the Aegean and the Greek Grid, plus any other UTM zone or
// EPSG code typed in ("Other…"). A code proj.js cannot do still works for the database (PostGIS
// transforms the features), but models / rasters with a .prj are then shown as they are.
// The grids offered first: [profile] crs_choices of config.toml (a project's usual zones). The plain version offers none and asks
// for the EPSG code: every WGS 84 / UTM zone (326xx north, 327xx south) is built in, other grids apply to the database layers.
const CRS_CHOICES = profile.crs_choices;
// The coordinate system chooser (New project and Settings share it). Its choices:
//   * the grids this installation offers (profile.crs_choices);
//   * "Another grid…": any projected grid of the EPSG register, by its code or by words of its name. The table of grids
//     (proj.js loadCrsBook) is read when this is first chosen, and fills the suggestions under the box;
//   * "No coordinate system": a site grid in metres that is not tied to the Earth (see projCrs in part 01).
function fillCrsSelect(sel, value, withOther, none = false) {
  value = +value || 0;
  const known = !value || CRS_CHOICES.some(([c]) => c === value);          // no grid yet: "Another grid…" is chosen
  sel.innerHTML = CRS_CHOICES.map(([c, n]) => `<option value="${c}">EPSG:${c} · ${esc(n)}</option>`).join('')
    + (!known ? `<option value="${value}">EPSG:${value} · ${esc(crsFromEpsg(value)?.name || 'other (database only)')}</option>` : '')
    + (withOther ? '<option value="other">Another grid: EPSG code or name…</option><option value="none">No coordinate system (site grid in metres)</option>' : '');
  sel.value = none ? 'none' : value ? String(value) : 'other';
  // a grid that is not built in shows its name once the table is there (a project opened in Belgian Lambert, say)
  if (!known && !crsFromEpsg(value)) needCrs(value).then((d) => { const o = sel.querySelector(`option[value="${value}"]`); if (d && o) o.textContent = `EPSG:${value} · ${d.name}`; });
}
/** Suggestions under an "EPSG code or name" box, from the table of grids. */
async function crsSuggest(input, note) {
  const text = input.value.trim();
  if (!crsBookLoaded()) { try { await loadCrsBook(); } catch { note.textContent = 'The list of coordinate systems could not be read: type the EPSG code.'; return; } }
  if (input.value.trim() !== text) return;                                 // typed on while the table loaded
  const found = text.length >= 2 ? findCrs(text, 12) : [];
  $('crs-found').innerHTML = found.map((d) => `<option value="${d.code} · ${esc(d.name)}"></option>`).join('');
  const code = crsCodeTyped(text), d = code ? await needCrs(code) : null;
  note.textContent = !text ? '' : d ? `${d.name}.${d.metres === false ? ' This grid is not in metres.' : ''} ${crsCaution(d)}`
    : code ? (isBuiltInCrs(code) ? '' : `EPSG:${code} is not a projected grid of the register.`)
    : found.length ? `${found.length === 12 ? 'Many grids match' : `${found.length} grid${found.length === 1 ? '' : 's'} match${found.length === 1 ? 'es' : ''}`}: choose one from the list.` : 'No grid has those words in its name.';
}
/** The EPSG code in what was typed: a number, or a suggestion taken from the list ("31370 · BD72 / Belgian Lambert 72"). */
function crsCodeTyped(text) { const m = String(text || '').trim().match(/^(?:EPSG:?\s*)?(\d{4,6})(?:\s*·.*)?$/i); return m ? +m[1] : 0; }
/**
 * What a chooser says: { noCrs: true } | { code, def } | { error }. A grid in feet, or one in degrees, cannot be a
 * project's grid (everything here is measured in metres); a code the table does not have is still let through, since
 * the database may know a grid the register table does not, and then only the database layers follow it.
 */
async function readCrsChoice(sel, other) {
  if (sel.value === 'none') return { noCrs: true, code: 0 };
  if (sel.value !== 'other') return { code: +sel.value, def: crsFromEpsg(+sel.value) };
  let code = crsCodeTyped(other.value);
  if (!code && /[a-z]/i.test(other.value) && other.value.trim().length >= 2) {                           // words of a name: fine when they single one grid out
    try { await loadCrsBook(); } catch { /* answered below */ }
    const found = findCrs(other.value, 3);
    if (found.length === 1) code = found[0].code;
    else return { error: found.length ? 'Several grids match those words: choose one from the list, or type its EPSG code.' : 'No grid has those words in its name. Type its EPSG code (for example 32635 for WGS 84 / UTM zone 35N).' };
  }
  if (!(code >= 1024 && code <= 998999)) return { error: 'Choose the coordinate system: the EPSG code or the name of your site grid in metres (for example 32635 for WGS 84 / UTM zone 35N), or "No coordinate system".' };
  if (code === 4326 || code === 4258 || code === 4979) return { error: `EPSG:${code} is longitude and latitude in degrees. A project works in metres: use the UTM zone of your site (open "Only have a latitude and longitude?" to find it).` };
  const def = await needCrs(code);
  if (def && def.metres === false) return { error: `EPSG:${code} (${def.name}) is not in metres. A project works in metres; layers in that grid can still be brought into one.` };
  return { code, def };
}
/** Change the project CRS: everything is rebuilt in the new grid (models reloaded, rasters
 *  resampled, database layers asked again in it). Positions the project stored as coordinates
 *  (alignments, cuts, measurements, sections, imported shapefiles, the site origin) are in the
 *  OLD grid and are not converted, so the user is warned first. `code` 0 = no coordinate system. */
async function setProjectCrs(code, def = undefined) {
  code = +code || 0;
  if (!project || code === projCrs()) { fillCrsSelect($('set-crs'), project?.crs, true, !!project?.noCrs); return; }
  const has = Object.keys(project.transforms || {}).length + Object.keys(project.crops || {}).length + (project.measurements || []).length
    + (project.section ? 1 : 0) + Object.keys(project.localLayers || {}).length;
  if (def === undefined) def = code ? await needCrs(code) : null;
  const was = crsText(), now = code ? `EPSG:${code}${def ? ` (${def.name})` : ''}` : 'no coordinate system (a site grid in metres)';
  if (!window.confirm(`Change the project coordinate system from ${was} to ${now}?\n\n`
      + (code ? 'Everything is reloaded in the new grid.' : 'Models, rasters and layers are then taken as their numbers stand, with nothing reprojected. Web maps, terrain from the web and data in longitude and latitude cannot be used until the project has a coordinate system again.')
      + (has ? `\n\nThis project already holds ${has} position${has === 1 ? '' : 's'} in the present grid (alignments, cuts, measurements, sections or imported shapes). They are NOT converted and will be out of place.` : '')
      + (code && !def ? `\n\nEPSG:${code} is not in the program's table of grids, so it cannot reproject 3D models or rasters into it: only the database layers will follow it.` : '')
      + (def && crsCaution(def) ? `\n\n${crsCaution(def)}` : ''))) {
    fillCrsSelect($('set-crs'), project.crs, true, !!project.noCrs); return;
  }
  snapshot();
  project.crs = code; if (code) delete project.noCrs; else project.noCrs = true;
  project.origin = null; project.camera = null; manager.origin = null;
  logChange('coordinate system', `${was} → ${crsText()}`);
  markDirty();
  setMsg(`Reloading in ${crsText()}…`);
  try { folder = await scanHandle(folder.root); await applyProject(true); } catch (e) { alertError(e); }
  fillCrsSelect($('set-crs'), project.crs, true, !!project.noCrs);
  $('set-crs-note').textContent = `Now ${crsText()}. Save the project to keep it.${def ? ` ${crsCaution(def)}` : ''}`;
}
fillCrsSelect($('set-crs'), profile.default_crs, true); $('set-crs').disabled = true;     // until a project is open
$('set-crs').onchange = (e) => {
  if (e.target.value === 'other') { $('set-crs-other-row').hidden = false; $('set-crs-other').focus(); crsSuggest($('set-crs-other'), $('set-crs-note')); return; }
  $('set-crs-other-row').hidden = true;
  setProjectCrs(e.target.value === 'none' ? 0 : +e.target.value);
};
$('set-crs-other').oninput = () => crsSuggest($('set-crs-other'), $('set-crs-note'));
$('set-crs-apply').onclick = async () => {
  const c = await readCrsChoice($('set-crs'), $('set-crs-other'));
  if (c.error) { $('set-crs-note').textContent = c.error; return; }
  $('set-crs-other-row').hidden = true; $('set-crs-other').value = ''; setProjectCrs(c.code, c.def ?? null);
};
$('set-crs-other').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('set-crs-apply').click(); } };

function alertError(e) { console.error(e); setMsg(`Error: ${e.message}`); }

// ---------------------------------------------------------------------------
// Close project. Closing disconnects from the database: the server forgets the login typed
// in this run and refuses database requests until a project is opened again (a login saved
// on this computer is used again then without asking). Closing the browser tab or window
// disconnects the same way (pagehide sends it even while the page goes away).
// Implementation: disconnect, then reload the page: every model, layer and buffer is freed by
// the browser at once, and the page comes back on the start screen ("project closed" flag in
// sessionStorage keeps it from connecting again on its own).
// ---------------------------------------------------------------------------
async function closeProject() {
  if (!project) return;
  if (dirty) {
    if (window.confirm(`Save the changes to ${project.name} before closing?\n\nOK = save and close · Cancel = close without saving (or stay)`)) {
      if (!(await save())) return;
    } else if (!window.confirm('Close without saving? The changes since the last save are lost.')) return;
  }
  try { await api.disconnect(); } catch { /* server gone: nothing to disconnect */ }
  try { sessionStorage.setItem('web3dgis.closed', '1'); } catch { /* private mode */ }
  dirty = false;
  location.reload();
}
$('btn-close').onclick = closeProject;
window.addEventListener('pagehide', () => {
  if (api.hosted) return;          // the hosted copy has no server.py to disconnect from
  try { navigator.sendBeacon('api/login', new Blob([JSON.stringify({ disconnect: true, page: api.pageId() })], { type: 'application/json' })); } catch { /* ignore */ }
});

let closedFlag = false;
try { closedFlag = sessionStorage.getItem('web3dgis.closed') === '1'; sessionStorage.removeItem('web3dgis.closed'); } catch { /* private mode */ }
if (closedFlag) {
  const pill = $('db-status');
  pill.textContent = 'disconnected'; pill.className = 'pill'; pill.title = 'The project was closed. Opening a project connects again.';
  setMsg('Project closed and disconnected from the database.');
} else {
  initDatabase();
  // the hosted copy opens with a project, not the start screen (ikaros-mima#150): the one you chose in IKAROS, else the
  // site's default, else the database's layers with no folder
  if (api.hosted) { $('start').hidden = true; startHosted(); }
}

// ---------------------------------------------------------------------------
// Button icons. Small line drawings (16 x 16, drawn for this project, no icon library, so the
// viewer still works offline) put in front of the ribbon buttons' text.
// ---------------------------------------------------------------------------
const ICON = {
  new: 'M4 2h5l3 3v9H4z M9 2v3h3 M8 8v4 M6 10h4', open: 'M2 5h4l1.5 1.5H14V13H2z', reopen: 'M3 8a5 5 0 1 0 1.6-3.6 M3 3v3h3',
  save: 'M3 2h8l2 2v10H3z M5 2v4h5V2 M5 14v-5h6v5', close: 'M4 4l8 8 M12 4l-8 8', log: 'M4 2h8v12H4z M6 5h4 M6 8h4 M6 11h3',
  health: 'M2 8h3l1.5-4 3 8L11 8h3', dupes: 'M3 3h7v7H3z M6 6h7v7H6z', add: 'M8 3v10 M3 8h10', raster: 'M2 3h12v10H2z M2 10l3.5-3.5 3 3 2-2L14 11', shapes: 'M3 12l2-8 7 2-1 7z',
  view: 'M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4z M8 6.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4', zoom: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9 M10.5 10.5L14 14',
  settings: 'M3 4h10 M3 8h10 M3 12h10 M6 2.5v3 M10 6.5v3 M5 10.5v3', identify: 'M3 2l9 5-4 1.2L6.8 12z', measure: 'M2 11l9-9 3 3-9 9z M5 8l1.5 1.5 M7 6l1.5 1.5 M9 4l1.5 1.5',
  section: 'M2 12c2-5 4-5 6-2s4 2 6-3 M8 2v12', bulk: 'M3 13V8 M7 13V4 M11 13V9 M2 13.5h12', time: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11 M8 5v3l2 1.5',
  heat: 'M8 2c2.5 3 4 4.6 4 7a4 4 0 0 1-8 0c0-1.4.6-2.4 1.6-3.4.2 1.2.8 1.8 1.4 2C7 6 7.2 4 8 2z', volume: 'M8 2l5 2.7v6.2L8 14l-5-3.1V4.7z M3 4.7L8 7.6l5-2.9 M8 7.6V14',
  align: 'M3 4h4 M5 2v4 M9 12h4 M11 10v4 M6 5l5 6', crop: 'M4 1v11h11 M1 4h11v11', edit: 'M3 13l1-3 7-7 2 2-7 7z M9.5 4.5l2 2',
  layout: 'M2 3h12v10H2z M2 6h12 M6 6v7', jpg: 'M2 4h3l1-1.5h4L11 4h3v9H2z M8 6.5a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4', label: 'M2 3h7l5 5-5 5H2z M5 7.9h.1',
  query: 'M2 3h12l-4.5 5.5V13l-3-1.5V8.5z', objects: 'M3 6h10l-1 8H4z M5 6c0-2 1-3.5 3-3.5S11 4 11 6', work: 'M3 4h1.5 M3 8h1.5 M3 12h1.5 M7 4h6 M7 8h6 M7 12h6',
};
const ICON_FOR = {
  'btn-new': 'new', 'btn-open': 'open', 'btn-reopen': 'reopen', 'btn-save': 'save', 'btn-close': 'close', 'btn-changelog': 'log', 'btn-health': 'health', 'btn-dupes': 'dupes',
  'btn-add3d': 'add', 'btn-rasters': 'raster', 'btn-shapes': 'shapes', 'btn-bookmark': 'view', 'btn-zoom-all': 'zoom', 'btn-settings': 'settings',
  'btn-bulk': 'bulk', 'btn-time': 'time', 'btn-heat': 'heat', 'btn-volume': 'volume', 'btn-align': 'align', 'btn-crop': 'crop', 'btn-geomedit': 'edit',
  'btn-layout': 'layout', 'btn-layout-new': 'add', 'btn-view-jpg': 'jpg', 'btn-zoom-all2': 'zoom', 'btn-objects': 'objects',
  'tool:select': 'identify', 'tool:measure': 'measure', 'tool:section': 'section',
};
const iconSvg = (name) => `<svg class="bi" viewBox="0 0 16 16" aria-hidden="true"><path d="${ICON[name]}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
for (const [k, name] of Object.entries(ICON_FOR)) {
  const el = k.startsWith('tool:') ? document.querySelector(`.tool[data-tool="${k.slice(5)}"]`) : document.getElementById(k);
  if (el && !el.querySelector('.bi')) el.insertAdjacentHTML('afterbegin', iconSvg(name));
}

// ---------------------------------------------------------------------------
// Panels that can be dragged larger / smaller. A thin bar under the model list, the Layers
// panel and the Analyses panel sets that panel's height; a bar on the edge of the Contents
// column and of the tool pane sets their widths. Sizes are kept on this computer
// (localStorage); double-click a bar to go back to the automatic size.
// ---------------------------------------------------------------------------
function makeResizable(el, key, axis, opts = {}) {
  if (!el) return;
  const bar = document.createElement('div');
  bar.className = `resize-bar resize-${axis}${opts.before ? ' before' : ''}`; bar.title = 'Drag to resize · double-click: automatic size';
  if (axis === 'y') el.insertAdjacentElement('afterend', bar); else { bar.classList.add(opts.before ? 'at-right' : 'at-left'); $('viewport').appendChild(bar); }
  const prop = axis === 'y' ? 'height' : 'width';
  const apply = (v) => {
    if (v == null) { el.style[prop] = ''; el.style.maxHeight = ''; el.classList.remove('sized'); if (opts.cssVar) document.getElementById('app').style.removeProperty(opts.cssVar); }
    else if (opts.cssVar) document.getElementById('app').style.setProperty(opts.cssVar, `${v}px`);
    else { el.style[prop] = `${v}px`; if (axis === 'y') { el.style.maxHeight = 'none'; el.classList.add('sized'); } }
    window.dispatchEvent(new Event('resize'));
  };
  let saved = null; try { saved = JSON.parse(localStorage.getItem(`web3dgis.size.${key}`)); } catch { /* none */ }
  if (typeof saved === 'number') apply(saved);
  bar.addEventListener('pointerdown', (e) => {
    e.preventDefault(); bar.setPointerCapture(e.pointerId);
    const r = el.getBoundingClientRect(), start = axis === 'y' ? e.clientY : e.clientX, size0 = axis === 'y' ? r.height : r.width;
    let v = size0;
    const move = (ev) => {
      const d = (axis === 'y' ? ev.clientY : ev.clientX) - start;
      v = Math.round(Math.max(opts.min ?? 60, Math.min(opts.max ?? 2000, size0 + (opts.before ? -d : d))));
      apply(v);
    };
    const up = () => { bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); try { localStorage.setItem(`web3dgis.size.${key}`, JSON.stringify(v)); } catch { /* ignore */ } };
    bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', up);
  });
  bar.addEventListener('dblclick', () => { apply(null); try { localStorage.removeItem(`web3dgis.size.${key}`); } catch { /* ignore */ } });
}
makeResizable($('layer-tree'), 'models', 'y', { min: 80 });
makeResizable($('panel-dblayers'), 'layers', 'y', { min: 70 });
makeResizable($('panel-analyses'), 'analyses', 'y', { min: 50 });
makeResizable($('sidebar'), 'sidebar', 'x', { min: 240, max: 800, cssVar: '--side-w' });
makeResizable($('pane'), 'pane', 'x', { min: 280, max: 800, before: true });

// The view itself can be narrow (tablet, or both side panels open): #viewport gets the class
// "narrow" under 640 px, which the timeline bar and the banners use to rearrange themselves.
new ResizeObserver(([e]) => $('viewport').classList.toggle('narrow', e.contentRect.width < 640)).observe($('viewport'));
// Small screens (tablets): the Contents column can be folded away with ☰; it starts folded
// when the window is narrower than 900 px.
// The Layers (Contents) column can be hidden from any tab: ☰ Layers at the left of the tab row (the
// gallery tabs cover the small ☰ on the map), or Ctrl+B. The choice is remembered on this computer.
const setSide = (show, save = true) => {
  document.getElementById('app').classList.toggle('no-side', !show);
  $('side-toggle-top').setAttribute('aria-pressed', String(show));
  if (save) { try { localStorage.setItem('web3dgis.sidebar', show ? 'on' : 'off'); } catch { /* private mode */ } }
  window.dispatchEvent(new Event('resize'));
};
const sideShown = () => !document.getElementById('app').classList.contains('no-side');
$('side-toggle').onclick = () => setSide(!sideShown());
$('side-toggle-top').onclick = () => setSide(!sideShown());
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) { e.preventDefault(); setSide(!sideShown()); }
});
{ let saved = null; try { saved = localStorage.getItem('web3dgis.sidebar'); } catch { /* */ }
  setSide(saved ? saved === 'on' : window.innerWidth >= 900, false); }
initAppPanels({ setSide: (on) => setSide(on), sideShown });

// ---- Your words (js/words.js): what this project calls a context, the excavated part of one, and a find -------------
// The words are the project's own (project.words, in the project file). useProjectWords() puts them in use when a
// project opens; the form is in Settings, in the New project box (03) and in Describe my tables (06).
// profile.js fills the static texts again and sends 'naucrate:words'; the lists that code draws are drawn again here.
let wordsQuiet = false;          // true while a project is being opened: it draws everything itself
/** Put the open project's words in use (the installation's, with no project). True when a word changed. */
function useProjectWords() {
  wordsQuiet = true;
  try { return setTerms({ ...baseTerms, ...(project?.words || {}) }); } finally { wordsQuiet = false; fillSettingsWords(); }
}
/** Take the words typed into a form as the open project's. True when they changed; throws for a word that cannot be used. */
async function saveProjectWords(id) {
  if (!project) return false;
  const words = readWordsForm(id);
  if (JSON.stringify(words) === JSON.stringify(project.words || {})) return false;
  project.words = words; markDirty();
  setTerms({ ...baseTerms, ...words });
  return true;
}
$('np-words-host').innerHTML = wordsFormHTML('np-words');
$('set-words-host').innerHTML = wordsFormHTML('set-words');
function fillSettingsWords() {
  fillWordsForm('set-words');
  for (const el of $('set-words').querySelectorAll('input')) el.disabled = !project;
  $('set-words-save').disabled = !project;
  if (!project) $('set-words-note').textContent = 'Open a project first: the words are kept in the project file.';
}
fillSettingsWords();
$('words-box').addEventListener('toggle', fillSettingsWords);
$('set-words-save').onclick = async () => {
  const msg = $('set-words-msg');
  try { msg.textContent = (await saveProjectWords('set-words')) ? 'In use now, and kept when the project is saved. A panel that is already open shows them when it is next drawn.' : 'Nothing to change.'; msg.className = 'muted small'; }
  catch (e) { msg.textContent = e.message; msg.className = 'bad-text small'; }
};
window.addEventListener('naucrate:words', async () => {
  fillSettingsWords();
  if (wordsQuiet) return;
  // labels and pop-up titles written with a word ("{word:Units}" in config.toml) are filled when the layers arrive:
  // ask for them again. (A layer already in the project keeps the name it was saved under; rename it in the Layers list.)
  if (dbLayers.length) { try { dbLayers = await api.layers(); dbDefaults = await api.defaults().catch(() => dbDefaults); } catch { /* keep what we have */ } }
  refreshQueryLayers(); renderQueries(); renderJoinSelect(); renderTree(); renderUnlinked();
});

// Test/debug hook (harmless in production): lets automated tests inspect state.

