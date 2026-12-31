// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// The Tables pane (Project → Data → Tables): the Table library. Spreadsheets and old-database exports are read (tablelib.js), listed with their
// columns and a preview, and the key column(s) are chosen (trench + context, a find number …). The tables are kept in the project file
// (project.tables), so they open again with the project; "Update from file" reads a changed file again.
import { readTableFile, normKey } from './tablelib.js';
import { planJoin, applyJoin, describePlan } from './tablejoin.js';
import { buildLocalDb, suggestLinks } from './localdb.js';
import { loadSql } from './gpkg.js';
import { toSqlScript } from './sqlexport.js';
import { renderLinksSection } from './linkui.js';
import { forgetTable, tableLinks, linkTablePictures } from './datalinks.js';
import { renderDbTablesSection, copyTable } from './dbtables.js';

import { T, TW } from './profile.js';                       // the words of this project (context, find, sub-unit)
const dbState = { open: false, q: '', show: 'all', cat: null, sel: null, page: 0 };   // the "In the database" fold, kept between redraws

const EXTS = ['csv', 'tsv', 'txt', 'xlsx', 'xlsm', 'dbf', 'xml'];
const MAX_CELLS = 3_000_000, WARN_CELLS = 400_000;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Rows that share a key with an earlier row: { dup: count, example } (a blank key does not count). */
export function keyReport(t) {
  if (!t.key?.length) return null;
  const idx = t.key.map(k => t.columns.findIndex(c => c.name === k)).filter(i => i >= 0);
  if (!idx.length) return null;
  const seen = new Set(); let dup = 0, blank = 0, example = '';
  for (const r of t.rows) {
    const parts = idx.map(i => normKey(r[i]));
    if (parts.every(p => p === '')) { blank++; continue; }
    const k = parts.join('\u0001');
    if (seen.has(k)) { dup++; example ||= parts.join(' / '); } else seen.add(k);
  }
  return { dup, blank, example, unique: seen.size };
}

export function addTables(project, tables) {
  const list = (project.tables ||= []);
  const added = [], refused = [];
  for (const t of tables) {
    const cells = t.rows.length * t.columns.length;
    if (cells > MAX_CELLS) { refused.push(`${t.name} (${t.rows.length.toLocaleString()} rows × ${t.columns.length} columns is too large for the project file)`); continue; }
    let name = t.name, n = 2; while (list.some(x => x.name === name)) name = `${t.name} (${n++})`;
    const rec = { id: 't' + Math.random().toString(36).slice(2, 9), name, source: t.source, columns: t.columns, rows: t.rows, key: guessKey(t), added: new Date().toISOString(),
      ...(t.pictures ? { pictures: t.pictures } : {}) };        // a table whose pictures were brought out of a database (accessdb.js)
    list.push(rec); added.push(rec);
  }
  return { added, refused };
}
/** A suggested key from the column names: trench + context / id / number / find. */
export function guessKey(t) {
  const names = t.columns.map(c => c.name), has = (re) => names.find(n => re.test(n));
  const trench = has(/^(trench|tr|area|unit)$/i), id = has(/^(context|ctx|cxt|id|uuid|find|find_?no|find_?number|number|no|identifier|sample)$/i);
  if (trench && id && trench !== id) return [trench, id];
  return id ? [id] : [];
}

export function renderTablesPane(root, ctx) {
  const project = ctx.project(), list = project.tables || [];
  const open = new Set([...root.querySelectorAll('details[open]')].map(d => d.dataset.id));
  root.innerHTML = `<p>Spreadsheets and old-database exports used as tables of the project: <b>CSV, TSV, Excel (.xlsx, every sheet), Microsoft Access (.accdb, .mdb), DBF, FileMaker XML</b>.
    The files are not changed; the tables are kept in the project. Tick the <b>key</b> column(s) of each table (for example Trench + ${T.Context}): rows are matched between tables by their keys.</p>
    <div class="row wrap"><label class="small-btn file-btn">Add files…<input id="tb-files" type="file" multiple accept=".csv,.tsv,.txt,.xlsx,.xlsm,.dbf,.xml,.accdb,.mdb" hidden></label>
      ${window.showDirectoryPicker ? '<button id="tb-folder" class="small-btn" type="button">Add a folder…</button>' : ''}</div>
    <div id="tb-msg" class="small" style="white-space:pre-wrap"></div>
    <div id="tb-links"></div>
    <div class="muted small">A Microsoft Access database (.accdb, .mdb) is read as it is: you tick which of its tables and saved queries to bring in, and the file is never changed. FileMaker (.fmp12) files cannot be read directly: export their tables from FileMaker as Excel, CSV or XML first.</div>
    <div id="tb-list">${list.length ? '' : '<div class="muted">No tables yet.</div>'}</div>`;
  const msg = (t) => { root.querySelector('#tb-msg').textContent = t; };
  renderLinksSection(root.querySelector('#tb-links'), { project: ctx.project, markDirty: ctx.markDirty, trenches: ctx.trenches, contextsOf: ctx.contextsOf, addTables }, () => rerender());
  const rerender = () => renderTablesPane(root, ctx);
  const readFiles = async (files, replaceId = null) => {
    const out = [], problems = [], notes = [];
    for (const f of files) {
      try { const got = await readTableFile(f); out.push(...got); notes.push(...(got.notes || [])); } catch (e) { problems.push(`${f.name}: ${e.message}`); }
    }
    if (replaceId) {
      const old = (project.tables || []).find(t => t.id === replaceId), t = out[0];
      if (old && t) {
        const key = old.key.filter(k => t.columns.some(c => c.name === k));
        Object.assign(old, { columns: t.columns, rows: t.rows, source: t.source, key, updated: new Date().toISOString() });
        ctx.markDirty(); msg(`${old.name} updated from ${t.source}: ${t.rows.length.toLocaleString()} rows.${old.key.length !== key.length ? ' A key column is no longer in the file.' : ''}`);
        return rerender();
      }
    }
    const { added, refused } = addTables(project, out);
    if (added.length) ctx.markDirty();
    // a table that came with pictures is linked as Photos at once when its columns say whose they are
    for (const t of added) { const l = linkTablePictures(project, t); if (t.pictures) notes.push(l ? `${t.name}: its pictures are shown in the pop-ups of ${[l.map.find ? `${TW.finds} (by ${l.map.find})` : '', l.map.context ? `${TW.contexts} (by ${[l.map.trench, l.map.context].filter(Boolean).join(' + ')})` : ''].filter(Boolean).join(' and ')}.` : `${t.name}: to show its pictures in pop-ups, link the table (Linked data) and say which column holds the ${TW.find} or ${TW.context} number.`); }
    const big = added.filter(t => t.rows.length * t.columns.length > WARN_CELLS).map(t => t.name);
    rerender();                       // the pane is drawn again first: drawing it empties the message line
    msg([added.length ? `Added ${added.length} table${added.length === 1 ? '' : 's'}: ${added.map(t => `${t.name} (${t.rows.length.toLocaleString()} rows)`).join(', ')}.` : '',
      big.length ? `Large (kept in the project file): ${big.join(', ')}.` : '', ...refused.map(r => `Not added: ${r}`), ...problems, ...notes].filter(Boolean).join('\n'));
  };
  root.querySelector('#tb-files').onchange = async (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) await readFiles(fs); };
  root.querySelector('#tb-folder')?.addEventListener('click', async () => {
    let dir; try { dir = await window.showDirectoryPicker({ id: 'web3dgis-tables' }); } catch { return; }
    const files = [];
    const walk = async (h, depth) => {
      for await (const [name, e] of h.entries()) {
        if (name.startsWith('.') || name.startsWith('~$')) continue;
        if (e.kind === 'file' && EXTS.includes((name.split('.').pop() || '').toLowerCase())) files.push(await e.getFile());
        else if (e.kind === 'directory' && depth < 2) await walk(e, depth + 1);
      }
    };
    await walk(dir, 0);
    if (!files.length) return msg('No CSV, Excel, DBF or XML files found in that folder.');
    await readFiles(files);
  });
  const host = root.querySelector('#tb-list');
  for (const t of list) {
    const layers = ctx.layers ? ctx.layers() : [], rep = keyReport(t), det = document.createElement('details');
    det.dataset.id = t.id; if (open.has(t.id) || list.length === 1) det.open = true;
    const keyTxt = t.key?.length ? t.key.join(' + ') : 'no key yet';
    det.innerHTML = `<summary><b>${esc(t.name)}</b> <span class="muted">· ${t.rows.length.toLocaleString()} rows · ${t.columns.length} columns · key: ${esc(keyTxt)}</span></summary>
      <div class="small muted">${esc(t.source)}</div>
      <label class="small">Name <input class="tb-name" value="${esc(t.name)}" style="width:14em"></label>
      <div class="small"><b>Key column(s)</b> (tick one, or two for trench + ${T.context}):</div>
      <div class="tb-cols small">${t.columns.map(c => `<label style="display:inline-block;margin:0 10px 2px 0"><input type="checkbox" data-col="${esc(c.name)}" ${t.key?.includes(c.name) ? 'checked' : ''}> ${esc(c.name)} <span class="muted">${c.type}</span></label>`).join('')}</div>
      <div class="tb-keyrep small ${rep && rep.dup ? 'bad-text' : 'muted'}">${rep ? (rep.dup ? `${rep.dup.toLocaleString()} row${rep.dup === 1 ? '' : 's'} repeat an earlier key (for example ${esc(rep.example)}). Rows are kept; a join will list them.` : `Keys are unique (${rep.unique.toLocaleString()} rows).`) + (rep.blank ? ` ${rep.blank} row${rep.blank === 1 ? ' has' : 's have'} an empty key.` : '') : 'Tick a key column to check it.'}</div>
      <div style="overflow:auto;max-height:200px;border:1px solid var(--border,#ccc)"><table class="tb-prev small"><thead><tr>${t.columns.map(c => `<th>${esc(c.name)}</th>`).join('')}</tr></thead><tbody>${t.rows.slice(0, 8).map(r => `<tr>${r.map(v => `<td>${esc(String(v).slice(0, 60))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <div class="tb-join small"><b>Join to a shapes layer</b> <span class="muted">(the layer keeps its shapes; this table's columns are added as fields)</span>
        ${t.key?.length ? (layers.length ? `<div class="row wrap"><label>Layer <select class="tj-layer">${layers.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')}</select></label></div>
        <div class="tj-keys"></div>
        <div class="row wrap"><button class="small-btn tj-check" type="button">Check the match</button><button class="small-btn tj-go" type="button">Add the columns to the layer</button><button class="small-btn tj-off" type="button" hidden>Stop using this table with the layer</button></div>
        <div class="tj-hint muted"></div>
        <div class="tj-msg" style="white-space:pre-wrap"></div>` : '<div class="muted">Add a shapes layer first (Data → Shapes…).</div>') : '<div class="muted">Tick the key column(s) above first.</div>'}</div>
      <div class="row wrap">${t.db && ctx.api ? '<button class="small-btn tb-dbupd" type="button" title="Read this table from the database again: new and changed rows replace the copy in the project">Update from the database</button>' : ''}<label class="small-btn file-btn">Update from file…<input class="tb-upd" type="file" accept=".csv,.tsv,.txt,.xlsx,.xlsm,.dbf,.xml" hidden></label>
        <button class="small-btn tb-rm" type="button">Remove from the project</button></div>`;
    host.appendChild(det);
    const jl = det.querySelector('.tj-layer');
    if (jl) {
      const keysEl = det.querySelector('.tj-keys'), jm = det.querySelector('.tj-msg');
      const drawKeys = () => {
        const L = layers.find(l => l.id === jl.value);
        keysEl.innerHTML = t.key.map((k, i) => `<label class="small">${esc(k)} = layer field <select class="tj-k" data-i="${i}">${L.columns.map(c => `<option ${c.toLowerCase() === k.toLowerCase() ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label> `).join('');
        jm.textContent = '';
      };
      jl.onchange = drawKeys; drawKeys();
      const plan = () => { const L = layers.find(l => l.id === jl.value), lk = [...det.querySelectorAll('.tj-k')].map(x => x.value); return { L, p: planJoin(L.features, lk, t, t.key) }; };
      det.querySelector('.tj-check').onclick = () => { try { const { L, p } = plan(); jm.textContent = describePlan(p, L.features.length, t.name, t.rows.length); } catch (e) { jm.textContent = e.message; } };
      const hint = () => { const L = layers.find(l => l.id === jl.value); det.querySelector('.tj-hint').textContent = L.local ? 'The fields are saved in your layer.' : 'A database layer is never written to: the table\'s columns are added when the layer is drawn, and stay with the layer in this project.'; det.querySelector('.tj-off').hidden = !(L.join && L.join.tableId === t.id); };
      jl.addEventListener('change', hint); hint();
      det.querySelector('.tj-go').onclick = async () => {
        try {
          const { L, p } = plan(); const lk = [...det.querySelectorAll('.tj-k')].map(x => x.value);
          let added;
          if (L.local) { const r = applyJoin(L.features, t, p, L.columns); ctx.joined(L.id, r); added = r.added; }
          else added = await ctx.joinVirtual(L.id, t.id, lk);
          L.join = { tableId: t.id, keys: lk }; hint();
          jm.textContent = describePlan(p, L.features.length, t.name, t.rows.length) + `\nAdded ${added.length} field${added.length === 1 ? '' : 's'} to "${L.name}": ${added.join(', ')}. Use them in Symbology, labels and the attribute table.`;
        } catch (e) { jm.textContent = e.message; }
      };
      det.querySelector('.tj-off').onclick = async () => { const L = layers.find(l => l.id === jl.value); await ctx.unjoin(L.id); jm.textContent = `"${L.name}" no longer uses ${t.name}.`; };
    }
    det.querySelector('.tb-name').onchange = (e) => {
      const v = e.target.value.trim(); if (!v || list.some(x => x !== t && x.name === v)) { e.target.value = t.name; return; }
      t.name = v; ctx.markDirty(); rerender();
    };
    det.querySelectorAll('input[data-col]').forEach(cb => cb.onchange = () => {
      const k = [...det.querySelectorAll('input[data-col]:checked')].map(x => x.dataset.col);
      if (k.length > 3) { cb.checked = false; return msg('A key is at most three columns.'); }
      t.key = k; ctx.markDirty(); rerender();
    });
    det.querySelector('.tb-upd').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) await readFiles([f], t.id); };
    det.querySelector('.tb-dbupd')?.addEventListener('click', async (e) => {
      e.target.disabled = true; msg(`Reading ${t.db.schema}.${t.db.table} from the database…`);
      try {
        const cat = await ctx.api.dbTables(), entry = cat.tables.find(x => x.schema === t.db.schema && x.table === t.db.table);
        if (!entry) throw new Error(`${t.db.schema}.${t.db.table} is no longer in the database (or this login cannot see it)`);
        const r = await copyTable(ctx, entry, t);
        if (r.ok) ctx.markDirty();
        rerender(); root.querySelector('#tb-msg').textContent = r.text;
      } catch (err) { e.target.disabled = false; msg(`Not updated: ${err.message}`); }
    });
    det.querySelector('.tb-rm').onclick = () => {
      if (!window.confirm(`Remove the table "${t.name}" from this project?\n\n${t.db ? 'The table in the database' : 'The file'} is not touched.`)) return;
      project.tables = list.filter(x => x !== t); forgetTable(project, t.id); ctx.markDirty(); msg(`Removed ${t.name}.`); rerender();
    };
  }
  if (list.length) {
    const sec = document.createElement('details'); sec.className = 'tb-build'; sec.open = open.has('build');
    sec.dataset.id = 'build';
    const sugg = tableLinks(project, suggestLinks(list)), off = new Set(project.tableLinkOff || []), lk = (l) => `${l.child}>${l.parent}`;
    const nm = (id) => list.find(t => t.id === id)?.name || id, geo = project.tableGeom || {}, layers = ctx.layers ? ctx.layers() : [];
    sec.innerHTML = `<summary><b>Build a local database</b> <span class="muted">· one file with a UUID for every record</span></summary>
      <div class="small">Every record gets a stable <b>uuid</b> (made from the table and its key, so building again gives the same ones), and the links below become matching <b>…_uuid</b> columns. Nothing is dropped: records without a shape or without a parent stay, and are listed in the <code>_review</code> table inside the file. Open it in QGIS, ArcGIS or here.</div>
      <div class="small"><b>Links between tables</b> (a table's columns that match another table's key):</div>
      <div class="tb-links small">${sugg.length ? sugg.map(l => `<label style="display:block"><input type="checkbox" data-link="${esc(lk(l))}" ${off.has(lk(l)) ? '' : 'checked'}> ${esc(nm(l.child))} (${l.cols.map(esc).join(' + ')}) → ${esc(nm(l.parent))}${l.confirmed ? ' <span class="muted">(you linked these)</span>' : ''}</label>`).join('') : '<span class="muted">None found: link columns need the same names as the other table\'s key.</span>'}</div>
      <div class="small"><b>Shapes for a table's geometry</b> (optional):</div>
      ${list.map(t => `<div class="tb-geo small" data-t="${esc(t.id)}">${esc(t.name)}: <select class="tg-layer"><option value="">no shapes (plain table)</option>${layers.map(l => `<option value="${esc(l.id)}" ${geo[t.id]?.layerId === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select> <span class="tg-keys"></span></div>`).join('')}
      <div class="row wrap"><label class="small">Output <select class="tb-format">
        <option value="gpkg">GeoPackage (.gpkg): opens in QGIS / ArcGIS, geometry in the standard form</option>
        <option value="sqlite">SQLite database (.sqlite): plain tables, geometry as text (WKT) and X / Y</option>
        <option value="sql-postgresql">SQL script for PostgreSQL (.sql): CREATE TABLE + INSERT</option>
        <option value="sql-sqlite">SQL script for SQLite (.sql): CREATE TABLE + INSERT</option></select></label></div>
      <div class="row wrap"><label class="small">Name <input class="tb-dbname" value="${esc((project.name || 'project').replace(/[^\w-]+/g, '_'))}_local" style="width:12em"><span class="tb-ext">.gpkg</span></label>
        <label class="small-btn file-btn">Add to an earlier file…<input class="tb-prev-db" type="file" accept=".gpkg,.sqlite,.sqlite3,.db" hidden></label><span class="tb-prev-name small muted"></span></div>
      <div class="tb-fmt-note small muted"></div>
      <div class="row wrap"><button class="small-btn tb-build-go" type="button">Build and download</button></div>
      <div class="tb-build-msg small" style="white-space:pre-wrap"></div>`;
    host.appendChild(sec);
    let prev = null; const bm = sec.querySelector('.tb-build-msg'), fmt = sec.querySelector('.tb-format');
    const EXT = { gpkg: '.gpkg', sqlite: '.sqlite', 'sql-postgresql': '.sql', 'sql-sqlite': '.sql' };
    const NOTE = { gpkg: '', sqlite: 'A plain SQLite file: any SQLite tool opens it. Choose it again under "Add to an earlier file…" to keep building the same file.',
      'sql-postgresql': 'A text file of SQL commands: in PostgreSQL run psql -d yourdatabase -f file.sql. Foreign keys link the tables; PostGIS commands for real geometry are at the end (commented out). A script cannot be added to later: build again from the tables, or keep a .sqlite file and make a script from it each time.',
      'sql-sqlite': 'A text file of SQL commands: sqlite3 new.db < file.sql. It cannot be added to later: build again from the tables.' };
    fmt.onchange = () => { sec.querySelector('.tb-ext').textContent = EXT[fmt.value]; sec.querySelector('.tb-fmt-note').textContent = NOTE[fmt.value]; }; fmt.onchange();
    sec.querySelectorAll('input[data-link]').forEach(cb => cb.onchange = () => { const o = new Set(project.tableLinkOff || []); cb.checked ? o.delete(cb.dataset.link) : o.add(cb.dataset.link); project.tableLinkOff = [...o]; ctx.markDirty(); });
    sec.querySelectorAll('.tb-geo').forEach(row => {
      const t = list.find(x => x.id === row.dataset.t), sel = row.querySelector('.tg-layer'), keys = row.querySelector('.tg-keys');
      const draw = () => {
        const L = layers.find(l => l.id === sel.value), g = (project.tableGeom ||= {});
        if (!L || !t.key?.length) { keys.innerHTML = sel.value && !t.key?.length ? '<span class="muted">tick this table\'s key first</span>' : ''; delete g[t.id]; return; }
        const cur = g[t.id]?.keys || [];
        keys.innerHTML = t.key.map((k, i) => `${esc(k)} = <select class="tg-k">${L.columns.map(c => `<option ${(cur[i] ? cur[i] === c : c.toLowerCase() === k.toLowerCase()) ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>`).join(' ');
        const save = () => { g[t.id] = { layerId: L.id, keys: [...keys.querySelectorAll('.tg-k')].map(x => x.value) }; ctx.markDirty(); }; keys.querySelectorAll('.tg-k').forEach(x => x.onchange = save); save();
      };
      sel.onchange = () => { draw(); }; draw();
    });
    sec.querySelector('.tb-prev-db').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; prev = new Uint8Array(await f.arrayBuffer()); sec.querySelector('.tb-prev-name').textContent = ` adding to ${f.name}`; };
    sec.querySelector('.tb-build-go').onclick = async () => {
      bm.textContent = 'Building…';
      try {
        const SQL = await loadSql(), g = project.tableGeom || {}, links = sugg.filter(l => !off.has(lk(l)));
        const lay = Object.entries(g).map(([tableId, v]) => { const L = layers.find(l => l.id === v.layerId); return L ? { tableId, features: L.features, layerKey: v.keys, sourceName: L.name } : null; }).filter(Boolean);
        const f = fmt.value, scriptFlavour = f.startsWith('sql-') ? f.slice(4) : null;
        if (scriptFlavour && prev) throw new Error('A SQL script cannot be added to an earlier file: leave "Add to an earlier file" empty, or choose GeoPackage / SQLite.');
        const run = (fn) => (ctx.tasks ? ctx.tasks.run('Building the local database', fn) : fn({ set() {}, tick() {} }));
        const r = await run((T) => buildLocalDb({ SQL, format: f === 'gpkg' ? 'gpkg' : 'sqlite', existing: prev, projectName: project.name || 'project', tables: list, links, dataLinks: project.links || [], layers: lay, epsg: project.crs || null,
          progress: async (fr, text) => { T.set(fr, text); await T.tick?.(true); } }));
        ctx.markDirty();
        const name = (sec.querySelector('.tb-dbname').value.trim() || 'local') + EXT[f];
        if (scriptFlavour) { const sc = toSqlScript(SQL, r.bytes, scriptFlavour, { epsg: project.crs || null }); ctx.download(name, new TextEncoder().encode(sc.text), 'application/sql'); }
        else ctx.download(name, r.bytes);
        bm.textContent = `Saved ${name}.\n` + r.report.map(x => `${x.table}: ${x.rows} records (${x.added} new, ${x.updated} changed, ${x.unchanged} same${x.removed ? `, ${x.removed} no longer in the source: kept and flagged` : ''}${x.noGeom && lay.some(l => list.find(t => t.id === l.tableId)?.name === x.table) ? `, ${x.noGeom} without a shape` : ''}); ${x.review} to review`).join('\n') + (r.notes.length ? '\n' + r.notes.join('\n') : '') + (prev || scriptFlavour ? '' : '\nTo keep adding to this database later, choose this file under "Add to an earlier file…".');
      } catch (e) { bm.textContent = 'Could not build: ' + e.message; }
    };
  }
  // the hosted copy reads IKAROS's views, not the database's own tables (ikaros-mima#99): no "In the database" there
  if (ctx.api && !ctx.api.hosted) renderDbTablesSection(root, { ...ctx, addTables, rerender }, dbState);
}
