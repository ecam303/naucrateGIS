// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// "Link your data": the dialog that links a table (CSV / Excel / DBF) to a kind of record and, if wanted, to another table, and the
// "Linked data" list in the Tables pane. The logic is in datalinks.js (pure functions); this file only draws and wires it.
//
// The dialog never changes the table. It shows, before anything is kept, how many rows find their context and which do not (with the
// nearest misses), so a wrong key is fixed by the person and not guessed by the program.
import { readTableFile } from './tablelib.js';
import { KINDS, guessRoles, missingRoles, checkLink, describeCheck, setLink, removeLink, overview, linkTablePictures } from './datalinks.js';
import { looksLikePaths, photoRows, indexFiles, matchPhotos, describeMatch } from './photoreg.js';
import { photoDirs, choosePhotoDir, removePhotoDir, photoFiles, forgetPhotoFiles, projectFolder } from './photostore.js';

import { T } from './profile.js';                       // the words of this project (context, find, sub-unit)
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** All contexts of the trenches the project knows, for matching: [{ trench, identifier, uuid, model_key, title }]. */
export async function loadContexts(ctx) {
  const out = [];
  try { for (const t of (ctx.trenches?.() || [])) for (const c of (await ctx.contextsOf?.(t)) || []) out.push({ ...c, trench: c.trench || t }); } catch { /* no database: rows are kept without a context */ }
  return out;
}

/**
 * ctx: { project(), markDirty(), trenches(), contextsOf(t), addTables(project, tables) }
 * opts: { kind, tableId?, onDone() }
 */
export function openLinkDialog(ctx, opts = {}) {
  const project = ctx.project(); project.links ||= [];
  document.getElementById('ld-dlg')?.remove();
  const dlg = document.createElement('dialog'); dlg.id = 'ld-dlg'; dlg.className = 'login-dlg';
  dlg.innerHTML = `<form method="dialog"><h2>Link your data</h2>
    <p class="small muted">Say once what a table holds and which column is what. Every tab that needs this kind of record then uses it. You can link as many tables as you have; tables of the same kind are merged, and a table can belong to another table (for example results to their samples). The files are never changed.</p>
    <div class="row wrap"><label class="small">These are <select id="ld-kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select></label></div>
    <div class="row wrap"><label class="small">Table <select id="ld-table"></select></label>
      <label class="small-btn file-btn">Add files…<input id="ld-files" type="file" multiple accept=".csv,.tsv,.txt,.xlsx,.xlsm,.dbf,.xml,.accdb,.mdb" hidden></label></div>
    <div id="ld-roles" class="small" style="display:grid;grid-template-columns:auto 1fr;gap:4px 10px;align-items:center;margin:6px 0"></div>
    <div id="ld-photo" class="small" hidden>
      <label title="Ticked: one column holds the folder and the file name together, for example D:\\Photos\\2018\\IMG_0412.jpg. Not ticked: the column holds only the file name, and the folder (if the register has one) is in its own column."><input type="checkbox" id="ld-fullpath"> The file column holds the whole path (the folder and the picture's name together)</label>
      <div class="muted">The folders written in a register are from the computer it was made on, so each picture is looked for by its name, in the project folder and in the photo folders below. The folders in the register only decide between two pictures of the same name.</div>
      <div class="row wrap" style="margin-top:4px"><button type="button" id="ld-photodir" class="small-btn" title="Photos kept outside the project folder: choose the folder that holds them (its subfolders are searched too). It is read where it is, never copied or changed.">Choose photo folder…</button>
        <button type="button" id="ld-photoscan" class="small-btn" title="Walk the photo folders again, after pictures were added or moved">Look again</button></div>
      <div id="ld-photodirs"></div></div>
    <details id="ld-parent-box" class="small"><summary>This table belongs to another table (optional)</summary>
      <div class="muted">For example results that belong to samples: they share the sample number. This builds the relation in the local database.</div>
      <label>Parent table <select id="ld-parent"></select></label><div id="ld-parent-cols"></div></details>
    <div id="ld-check" class="small" style="white-space:pre-wrap;margin:8px 0"></div>
    <div id="ld-list" class="small" style="max-height:160px;overflow:auto"></div>
    <p class="small bad-text" id="ld-err" role="alert"></p>
    <div class="row login-btns"><button type="button" id="ld-cancel" class="small-btn">Cancel</button><button type="button" id="ld-save" class="primary">Keep this link</button></div></form>`;
  document.body.appendChild(dlg);
  const $ = (id) => dlg.querySelector('#' + id);
  let contexts = null; const ctxReady = loadContexts(ctx).then(c => { contexts = c; });
  const tables = () => project.tables || [];
  const table = () => tables().find(t => t.id === $('ld-table').value);
  const kind = () => $('ld-kind').value;
  let map = {};

  const fillTables = (select) => {
    $('ld-table').innerHTML = tables().length ? tables().map(t => `<option value="${esc(t.id)}">${esc(t.name)} (${t.rows.length.toLocaleString()} rows)</option>`).join('') : '<option value="">(no tables yet: add files)</option>';
    if (select) $('ld-table').value = select;
  };
  const colSelect = (id, value, extra = '<option value="">(none)</option>') => `<select data-role="${id}">${extra}${table().columns.map(c => `<option ${c.name === value ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;

  function drawRoles() {
    const t = table(); if (!t) { $('ld-roles').innerHTML = ''; $('ld-check').textContent = 'Add a CSV, Excel or DBF file to begin.'; $('ld-list').innerHTML = ''; return; }
    $('ld-roles').innerHTML = KINDS[kind()].roles.map(r => `<span>${esc(r.label)}${r.req ? ' *' : ''}</span>${colSelect(r.id, map[r.id])}`).join('');
    $('ld-roles').querySelectorAll('select').forEach(s => { s.onchange = () => { map[s.dataset.role] = s.value; if (!s.value) delete map[s.dataset.role]; if (s.dataset.role === 'file') drawPhoto(); check(); }; });
    drawParent(); check();
  }
  function drawParent() {
    const t = table(), others = tables().filter(x => x.id !== t.id), existing = project.links.find(l => l.tableId === t.id && l.kind === kind())?.parent;
    $('ld-parent').innerHTML = '<option value="">(none)</option>' + others.map(x => `<option value="${esc(x.id)}" ${existing?.tableId === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
    const drawCols = () => {
      const p = tables().find(x => x.id === $('ld-parent').value);
      if (!p) { $('ld-parent-cols').innerHTML = ''; return; }
      if (!p.key?.length) { $('ld-parent-cols').innerHTML = '<div class="muted">Tick the key column(s) of that table first (Tables pane).</div>'; return; }
      $('ld-parent-cols').innerHTML = p.key.map((k, i) => `<label class="small">${esc(k)} of ${esc(p.name)} = this table's <select class="ld-pc" data-i="${i}"><option value="">(choose)</option>${t.columns.map(c => `<option ${(existing?.cols?.[i] ?? t.columns.find(x => x.name.toLowerCase() === k.toLowerCase())?.name) === c.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>`).join('<br>');
    };
    $('ld-parent').onchange = drawCols; drawCols();
  }
  // ---- a photo register: its own choices, and a check of the FILES in place of the check of contexts ----
  let fullPath = null;                       // null: not chosen yet, the column decides (photoreg.js looksLikePaths)
  const photoOpts = () => (kind() === 'photo' ? { fullPath: $('ld-fullpath').checked } : null);
  async function drawPhoto() {
    $('ld-photo').hidden = kind() !== 'photo'; $('ld-parent-box').hidden = kind() === 'photo';
    if (kind() !== 'photo') return;
    const t = table(), i = t ? t.columns.findIndex(c => c.name === map.file) : -1;
    $('ld-fullpath').checked = fullPath ?? (i >= 0 && looksLikePaths(t.rows.map(r => r[i])));
    const dirs = await photoDirs(project);
    $('ld-photodirs').innerHTML = `<div>Looked in: the project folder${dirs.map(d => `; <b>${esc(d.name)}</b>${d.ready ? '' : ' <span class="bad-text">(choose it again: this browser no longer has it)</span>'} <button type="button" class="small-btn ld-rmdir" data-key="${esc(d.key)}" title="Stop looking in this folder. The folder and its pictures are not touched.">remove</button>`).join('')}</div>`;
    $('ld-photodirs').querySelectorAll('.ld-rmdir').forEach(b => { b.onclick = () => { removePhotoDir(project, b.dataset.key); ctx.markDirty(); drawPhoto(); check(); }; });
  }
  async function checkPhotos(t) {
    $('ld-check').textContent = 'Looking for the pictures…';
    const { files, waiting } = await photoFiles(project, projectFolder(), { ask: true });
    const trial = { tables: project.tables, links: [{ tableId: t.id, kind: 'photo', map, opts: photoOpts() }] };
    const m = matchPhotos(photoRows(trial), indexFiles(files));
    $('ld-check').textContent = describeMatch(m, t.name) + `\n${files.length.toLocaleString()} picture files in the folders looked in.`
      + (waiting.length ? `\nNot looked in (choose again): ${waiting.join(', ')}.` : '');
    const lost = m.photos.filter(p => p.how === 'missing' || p.how === 'no file'), twice = m.photos.filter(p => p.several);
    $('ld-list').innerHTML = (lost.length ? `<b>Pictures not found</b> (the first ${Math.min(lost.length, 12)} of ${lost.length}):<ul style="margin:2px 0 0 16px">${lost.slice(0, 12).map(p => `<li>row ${p.row + 2}: ${p.name ? `“${esc(p.name)}”` : 'no file written'}</li>`).join('')}</ul>` : '')
      + (twice.length ? `<b>Several files have the same name</b> (the first ${Math.min(twice.length, 8)} of ${twice.length}):<ul style="margin:2px 0 0 16px">${twice.slice(0, 8).map(p => `<li>row ${p.row + 2}: “${esc(p.name)}” is there ${p.several} times; used ${esc(p.file.path)}</li>`).join('')}</ul>` : '');
  }
  async function check() {
    const t = table(); if (!t) return;
    $('ld-check').textContent = 'Checking…'; await ctxReady;
    const miss = missingRoles(kind(), map);
    if (miss.length) { $('ld-check').textContent = `Choose a column for: ${miss.join(', ')}.`; $('ld-list').innerHTML = ''; return; }
    if (kind() === 'photo') return checkPhotos(t);
    const chk = checkLink(t, kind(), map, contexts);
    $('ld-check').textContent = describeCheck(chk, t.name);
    $('ld-list').innerHTML = chk.unmatched.length ? `<b>Rows that found no ${T.context}</b> (the first ${Math.min(chk.unmatched.length, 12)}):<ul style="margin:2px 0 0 16px">${chk.unmatched.slice(0, 12).map(u => `<li>row ${u.row + 2}: “${esc(u.text)}” ${u.how === 'no trench' ? '(the number is in several trenches: name the trench)' : `(no such ${T.context})`}${u.near.length ? ` — did you mean ${u.near.map(n => `${esc(n.ctx.trench)}/${esc(n.ctx.identifier)} (${esc(n.why)})`).join(', ')}?` : ''}</li>`).join('')}</ul>` : '';
  }
  function choose() {
    const t = table(); if (!t) return;
    const old = project.links.find(l => l.tableId === t.id && l.kind === kind());
    map = old ? { ...old.map } : guessRoles(t, kind());
    fullPath = old?.opts?.fullPath ?? null;
    drawRoles(); drawPhoto();
  }

  $('ld-kind').value = opts.kind || 'sample';
  fillTables(opts.tableId); choose();
  $('ld-kind').onchange = choose; $('ld-table').onchange = choose;
  $('ld-files').onchange = async (e) => {
    const files = [...e.target.files]; e.target.value = ''; const out = [], problems = [];
    const notes = [];
    for (const f of files) { try { const got = await readTableFile(f); out.push(...got); notes.push(...(got.notes || [])); } catch (x) { problems.push(`${f.name}: ${x.message}`); } }
    const { added, refused } = ctx.addTables(project, out);
    for (const x of added) linkTablePictures(project, x);
    if (added.length) { ctx.markDirty(); fillTables(added[0].id); choose(); }
    $('ld-err').textContent = [...refused.map(r => `Not added: ${r}`), ...problems, ...notes].join('\n');
  };
  $('ld-fullpath').onchange = () => { fullPath = $('ld-fullpath').checked; check(); };
  $('ld-photodir').onclick = async () => { if (await choosePhotoDir(project)) { ctx.markDirty(); await drawPhoto(); check(); } };
  $('ld-photoscan').onclick = () => { forgetPhotoFiles(); check(); };
  $('ld-cancel').onclick = () => dlg.close();
  dlg.addEventListener('close', () => dlg.remove());
  $('ld-save').onclick = () => {
    const t = table(); if (!t) { $('ld-err').textContent = 'Add a table first.'; return; }
    const miss = missingRoles(kind(), map); if (miss.length) { $('ld-err').textContent = `Choose a column for: ${miss.join(', ')}.`; return; }
    let parent = null; const pid = $('ld-parent').value;
    if (pid) {
      const p = tables().find(x => x.id === pid), cols = [...dlg.querySelectorAll('.ld-pc')].map(s => s.value);
      if (!p.key?.length || cols.length !== p.key.length || cols.some(c => !c)) { $('ld-err').textContent = 'Choose which column of this table matches each key column of the parent table, or set the parent to (none).'; return; }
      parent = { tableId: pid, cols, key: [...p.key] };
    }
    const l = setLink(project, { tableId: t.id, kind: kind(), map, parent, opts: photoOpts() });
    if (kind() === 'photo') delete l.auto;                 // made or changed by hand: it is the user's from now on
    else linkTablePictures(project, t, l);                 // the table's own pictures follow what it was just said to be
    forgetPhotoFiles(); ctx.markDirty(); dlg.close(); opts.onDone?.(l);
  };
  dlg.showModal();
}

/** The "Linked data" list for the Tables pane: one line per link, with Change and Remove, and a button per kind. */
export function renderLinksSection(root, ctx, onChange = () => {}) {
  const project = ctx.project(), rows = overview(project);
  root.innerHTML = `<h4 class="small" style="margin:8px 0 2px">Linked data</h4>
    <div class="muted small">Which table holds which kind of record. Every tab that needs samples, objects or ${T.finds} uses these.</div>
    ${rows.length ? `<ul class="small" style="margin:4px 0 4px 16px">${rows.map(r => `<li><b>${esc(r.table)}</b> → ${esc(r.kind)} (${r.rows.toLocaleString()} rows) <span class="muted">${esc(r.roles)}${r.parent ? ` · belongs to ${esc(r.parent)}` : ''}</span> <button class="small-btn ld-edit" data-id="${esc(r.id)}">Change</button> <button class="small-btn ld-rm" data-id="${esc(r.id)}">Unlink</button></li>`).join('')}</ul>` : '<div class="muted small">Nothing linked yet.</div>'}
    <div class="row wrap">${Object.entries(KINDS).map(([k, v]) => `<button class="small-btn ld-new" data-kind="${k}">Link a table as: ${esc(v.label)}</button>`).join('')}</div>`;
  root.querySelectorAll('.ld-new').forEach(b => { b.onclick = () => openLinkDialog(ctx, { kind: b.dataset.kind, onDone: () => { renderLinksSection(root, ctx, onChange); onChange(); } }); });
  root.querySelectorAll('.ld-edit').forEach(b => { b.onclick = () => { const l = project.links.find(x => x.id === b.dataset.id); openLinkDialog(ctx, { kind: l.kind, tableId: l.tableId, onDone: () => { renderLinksSection(root, ctx, onChange); onChange(); } }); }; });
  root.querySelectorAll('.ld-rm').forEach(b => { b.onclick = () => { removeLink(project, b.dataset.id); ctx.markDirty(); renderLinksSection(root, ctx, onChange); onChange(); }; });
}
