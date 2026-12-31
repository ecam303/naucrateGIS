// SPDX-License-Identifier: GPL-3.0-or-later
// Naucrate GIS, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// "In the database" (Project → Tables): every table and view of the connected database that this login can see.
// Open one to look at its columns and rows; a table with shapes can be added to the Layers list, any table can be copied
// into the project's tables (and then linked to contexts, finds or samples like a spreadsheet). Nothing is written to the
// database: the server only reads (db_tables.py), and it only accepts names it has just read from the database itself.
//
// The functions at the top are pure (no page, no server) and are tested in tests/dbtables.mjs.
import { T } from './profile.js';                       // the words of this project (context, find, sub-unit)


const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const PAGE = 50;                     // rows of one preview page
export const WARN_CELLS = 400_000;          // the same limits as files in the Tables pane (tablespane.js)
export const MAX_CELLS = 3_000_000;
export const COPY_ROWS = 200_000;          // most rows copied in one go (the server has the same limit, db_tables.py)

/** PostgreSQL type name → the three kinds the table library knows. */
export function libType(pg) {
  const t = String(pg || '').toLowerCase();
  if (/^(int2|int4|int8|serial|bigserial|oid)$/.test(t)) return 'integer';
  if (/^(float4|float8|numeric|money)$/.test(t)) return 'number';
  if (/^(date|timestamp|timestamptz)$/.test(t)) return 'date';
  return 'text';
}

/** What a table is, in a few words: "table · about 340 rows · shapes: POLYGON". */
export function describeEntry(t) {
  const rows = t.rows == null ? 'rows not counted yet' : `about ${Number(t.rows).toLocaleString('en-GB')} row${t.rows === 1 ? '' : 's'}`;
  const shapes = t.geometry?.length ? ` · shapes: ${t.geometry.map(g => g.type.toLowerCase()).join(', ')}` : '';
  return `${t.kind} · ${rows} · ${t.columns.length} column${t.columns.length === 1 ? '' : 's'}${shapes}`;
}

/** The list after the search box and the "Show" choice. Words are matched in the schema, the table and the column names. */
export function filterEntries(tables, text = '', show = 'all') {
  const words = String(text).toLowerCase().split(/\s+/).filter(Boolean);
  return tables.filter(t => {
    if (show === 'shapes' && !t.geometry?.length) return false;
    if (show === 'plain' && t.geometry?.length) return false;
    if (show === 'unused' && ((t.layers?.length || 0) + (t.used_by?.length || 0)) > 0) return false;
    if (!words.length) return true;
    const hay = `${t.schema}.${t.table} ${t.columns.map(c => c.name).join(' ')}`.toLowerCase();
    return words.every(w => hay.includes(w));
  });
}

/** The answer of /api/dbtables/rows?full=1 as a table of the project's library. */
export function toLibraryTable(entry, page) {
  const types = page.types || {};
  const columns = page.columns.map(n => ({ name: n, type: /_(x|y)$/.test(n) && !(n in types) ? 'number' : libType(types[n]) }));
  return { name: entry.table, source: `database: ${entry.schema}.${entry.table}`, columns, rows: page.rows.map(r => r.map(v => v ?? '')),
           db: { schema: entry.schema, table: entry.table } };
}

/** Can this many rows go into the project file? → { ok, warn, why } */
export function sizeCheck(rows, columns) {
  const cells = rows * columns;
  if (cells > MAX_CELLS) return { ok: false, why: `${rows.toLocaleString('en-GB')} rows × ${columns} columns is too large for the project file` };
  return { ok: true, warn: cells > WARN_CELLS };
}

/** The geometry columns of a table that are not a layer yet. */
export function addable(entry) {
  const have = new Set((entry.layers || []).map(l => l.geom));
  return (entry.geometry || []).filter(g => !have.has(g.column));
}

// ---------------------------------------------------------------------------------------------------------------------
/** Draws the fold into `host`. ctx: { api, project(), addTables(project, tables), markDirty(), toast(text, kind),
 *  layersChanged({ show, removed }), rerender(), connected() } */
export function renderDbTablesSection(host, ctx, state) {
  const st = state;                                   // kept by the caller between redraws: { open, q, show, cat, sel, page, error }
  const det = document.createElement('details');
  det.className = 'dbt'; det.dataset.id = 'dbt'; det.open = !!st.open;
  det.innerHTML = `<summary><b>In the database</b> <span class="muted" id="dbt-sum">· tables and views of the connected database</span></summary>
    <div class="small">Every table and view your login can see. Open one to look at it. A table with shapes can be added to <b>Layers</b>; any table can be copied into the project's tables above and then linked to ${T.contexts}, ${T.finds} or samples. Nothing is written to the database.</div>
    <div class="row wrap"><input type="search" id="dbt-q" placeholder="Search tables and columns…" style="flex:1;min-width:10em">
      <label class="small">Show <select id="dbt-show"><option value="all">all</option><option value="shapes">with shapes</option><option value="plain">without shapes</option><option value="unused">not used yet</option></select></label>
      <button class="small-btn" id="dbt-refresh" type="button" title="Read the list from the database again (new tables appear)">Refresh</button></div>
    <div id="dbt-msg" class="small" style="white-space:pre-wrap"></div>
    <div id="dbt-list" class="dbt-list small"></div>`;
  host.appendChild(det);
  const $ = (s) => det.querySelector(s), msg = (t, bad) => { const m = $('#dbt-msg'); m.textContent = t || ''; m.classList.toggle('bad-text', !!bad); };
  $('#dbt-q').value = st.q || ''; $('#dbt-show').value = st.show || 'all';

  const load = async (force) => {
    if (st.cat && !force) return draw();
    if (!ctx.connected()) { st.cat = null; $('#dbt-list').innerHTML = ''; return msg('No database is connected (Project → Database).'); }
    msg('Reading the list of tables…');
    try { st.cat = await ctx.api.dbTables(); st.error = ''; msg(''); }
    catch (e) { st.cat = null; st.error = e.message; msg(`Could not read the tables: ${e.message}`, true); }
    draw();
  };

  const draw = () => {
    const list = $('#dbt-list'); list.innerHTML = '';
    if (!st.cat) return;
    const all = st.cat.tables, shown = filterEntries(all, st.q, st.show);
    $('#dbt-sum').textContent = `· ${st.cat.db || 'database'}: ${all.length} table${all.length === 1 ? '' : 's'} and views${st.cat.truncated ? ' (the first 2000)' : ''}`;
    if (!shown.length) { list.innerHTML = `<div class="muted">${all.length ? 'No table matches.' : 'This login sees no tables.'}</div>`; return; }
    let schema = null;
    for (const t of shown) {
      if (t.schema !== schema) { schema = t.schema; list.insertAdjacentHTML('beforeend', `<div class="dbt-schema muted">${esc(schema)}</div>`); }
      const key = `${t.schema}.${t.table}`, row = document.createElement('details');
      row.className = 'dbt-item'; row.dataset.key = key; row.open = st.sel === key;
      const marks = [
        ...(t.layers || []).map(l => `<span class="dbt-mark ok" title="This table is already in the Layers list">layer: ${esc(l.label)}</span>`),
        ...(t.used_by?.length ? [`<span class="dbt-mark" title="Read by: ${esc(t.used_by.join('; '))}">used by ${t.used_by.length}</span>`] : []),
        ...(t.readable ? [] : ['<span class="dbt-mark bad" title="Your login has no permission to read this table">no access</span>'])];
      row.innerHTML = `<summary><span class="dbt-name">${esc(t.table)}</span> <span class="muted">${esc(describeEntry(t))}</span> ${marks.join(' ')}</summary><div class="dbt-body"></div>`;
      row.addEventListener('toggle', () => {
        if (row.open) { if (st.sel !== key) { st.sel = key; st.page = 0; list.querySelectorAll('details.dbt-item[open]').forEach(o => { if (o !== row) o.open = false; }); } openEntry(t, row.querySelector('.dbt-body')); }
        else if (st.sel === key) st.sel = null;
      });
      list.appendChild(row);
      if (row.open) openEntry(t, row.querySelector('.dbt-body'));
    }
  };

  const openEntry = async (t, body) => {
    const can = addable(t), added = (t.layers || []).filter(l => l.added);
    body.innerHTML = `<div class="dbt-cols">${t.columns.map(c => `<span class="dbt-col${t.pk === c.name ? ' key' : ''}" title="${esc(c.shown || c.type)}${t.pk === c.name ? ' · the key of the table' : ''}">${esc(c.name)} <span class="muted">${esc(c.type)}</span></span>`).join('')}</div>
      ${t.used_by?.length ? `<div class="muted">Already read by: ${esc(t.used_by.join('; '))}.</div>` : ''}
      <div class="row wrap">
        ${can.map(g => `<button class="small-btn primary dbt-add" type="button" data-geom="${esc(g.column)}" title="Add to the Layers list, with a tick box, symbology and attribute table. Kept on this computer and in this project; config.toml is not changed.">Add as a layer${t.geometry.length > 1 ? ` (${esc(g.column)})` : ''}</button>`).join('')}
        ${added.map(l => `<button class="small-btn dbt-rm" type="button" data-name="${esc(l.name)}" title="Take this layer out of the Layers list again. The table in the database is not touched.">Remove the layer “${esc(l.label)}”</button>`).join('')}
        ${t.readable ? '<button class="small-btn dbt-copy" type="button" title="Copy the rows into the project\'s tables (kept in the project file). Use Update from the database later to read them again.">Copy into the project\'s tables</button>' : ''}
      </div>
      <div class="dbt-act" style="white-space:pre-wrap"></div>
      <div class="dbt-rows"></div>`;
    const act = (text, bad) => { const a = body.querySelector('.dbt-act'); a.textContent = text || ''; a.classList.toggle('bad-text', !!bad); };
    body.querySelectorAll('.dbt-add').forEach(b => b.onclick = async () => {
      b.disabled = true; act('Adding the layer…');
      try {
        const r = await ctx.api.dbTableLayer({ schema: t.schema, table: t.table, geom: b.dataset.geom });
        await ctx.layersChanged({ show: r.name, def: { name: r.name, schema: t.schema, table: t.table, geom: b.dataset.geom, label: r.label } });
        ctx.toast(`“${r.label}” added to Layers and switched on.`, 'ok');
        st.cat = null; await load(true);
      } catch (e) { b.disabled = false; act(`Could not add the layer: ${e.message}`, true); }
    });
    body.querySelectorAll('.dbt-rm').forEach(b => b.onclick = async () => {
      if (!window.confirm(`Remove the layer “${b.textContent.replace(/^Remove the layer “|”$/g, '')}” from Layers?\n\nIts symbology and labels in this project go with it. The table in the database is not touched.`)) return;
      try { await ctx.api.dbTableLayer({ remove: b.dataset.name }); await ctx.layersChanged({ removed: b.dataset.name }); st.cat = null; await load(true); }
      catch (e) { act(`Could not remove the layer: ${e.message}`, true); }
    });
    const copy = body.querySelector('.dbt-copy');
    if (copy) copy.onclick = async () => {
      copy.disabled = true; act('Reading the rows…');
      try {
        const res = await copyTable(ctx, t);
        act(res.text, !res.ok);
        if (res.ok) { ctx.markDirty(); ctx.rerender(); }
      } catch (e) { act(`Could not copy the table: ${e.message}`, true); }
      copy.disabled = false;
    };
    if (!t.readable) { body.querySelector('.dbt-rows').innerHTML = '<div class="muted">Your login has no permission to read this table, so its rows cannot be shown. Ask the person who looks after the database.</div>'; return; }
    await drawRows(t, body.querySelector('.dbt-rows'));
  };

  const drawRows = async (t, el) => {
    el.innerHTML = '<div class="muted">Reading the first rows…</div>';
    let page;
    try { page = await ctx.api.dbTableRows(t.schema, t.table, { limit: PAGE, offset: (st.page || 0) * PAGE, count: 1 }); }
    catch (e) { el.innerHTML = `<div class="bad-text">${esc(e.message)}</div>`; return; }
    const total = page.total ?? page.estimate, from = page.offset + 1, to = page.offset + page.rows.length;
    el.innerHTML = `<div class="row wrap dbt-pager"><span>${page.rows.length ? `Rows ${from.toLocaleString('en-GB')}–${to.toLocaleString('en-GB')}` : 'No rows'}${total != null ? ` of ${page.total == null ? 'about ' : ''}${Number(total).toLocaleString('en-GB')}` : ''}</span>
        <button class="small-btn dbt-prev" type="button" ${page.offset ? '' : 'disabled'}>◂ Previous</button>
        <button class="small-btn dbt-next" type="button" ${page.rows.length === PAGE && (total == null || to < total) ? '' : 'disabled'}>Next ▸</button></div>
      <div class="dbt-scroll"><table class="tb-prev small"><thead><tr>${page.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead>
        <tbody>${page.rows.map(r => `<tr>${r.map(v => { const s = String(v ?? ''); return `<td title="${esc(s.slice(0, 400))}">${esc(s.length > 60 ? s.slice(0, 60) + '…' : s)}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
    el.querySelector('.dbt-prev').onclick = () => { st.page = Math.max(0, (st.page || 0) - 1); drawRows(t, el); };
    el.querySelector('.dbt-next').onclick = () => { st.page = (st.page || 0) + 1; drawRows(t, el); };
  };

  $('#dbt-q').oninput = (e) => { st.q = e.target.value; draw(); };
  $('#dbt-show').onchange = (e) => { st.show = e.target.value; draw(); };
  $('#dbt-refresh').onclick = () => load(true);
  det.addEventListener('toggle', () => { st.open = det.open; if (det.open) load(false); });
  if (det.open) load(false);
  return det;
}

/** Read every row of a database table and put it in the project's tables (or refresh the copy that is there).
 *  → { ok, text }. `existing` is the library table to refresh. */
export async function copyTable(ctx, entry, existing = null) {
  const project = ctx.project();
  const head = await ctx.api.dbTableRows(entry.schema, entry.table, { limit: 1, count: 1, full: 1 });
  const n = head.total ?? head.estimate ?? 0, limit = COPY_ROWS;
  const size = sizeCheck(n, head.columns.length);
  if (!size.ok) return { ok: false, text: `Not copied: ${size.why}. Add it as a layer if it has shapes, or ask for a smaller view of it in the database.` };
  if (n > limit) return { ok: false, text: `Not copied: the table has ${n.toLocaleString('en-GB')} rows and at most ${limit.toLocaleString('en-GB')} are copied in one go.` };
  const page = await ctx.api.dbTableRows(entry.schema, entry.table, { limit, full: 1 });
  const t = toLibraryTable(entry, page);
  const left = page.left_out?.length ? ` Left out: ${page.left_out.join(', ')} (shapes and files cannot be table cells${entry.geometry?.length ? '; add the table as a layer for the shapes' : ''}).` : '';
  if (existing) {
    const key = (existing.key || []).filter(k => t.columns.some(c => c.name === k));
    const lost = (existing.key || []).length !== key.length;
    Object.assign(existing, { columns: t.columns, rows: t.rows, source: t.source, key, updated: new Date().toISOString() });
    return { ok: true, text: `${existing.name} read again from the database: ${t.rows.length.toLocaleString('en-GB')} rows.${lost ? ' A key column is no longer in the table.' : ''}${left}` };
  }
  const { added, refused } = ctx.addTables(project, [t]);
  if (!added.length) return { ok: false, text: `Not copied: ${refused.join('; ')}` };
  added[0].db = t.db;
  return { ok: true, text: `Copied ${t.rows.length.toLocaleString('en-GB')} rows into the project's tables as “${added[0].name}” (see the list above).${size.warn ? ' It is large and is kept in the project file.' : ''}${left}\nTick its key column(s) there, or use Linked data to tie it to ${T.contexts}, ${T.finds} or samples.` };
}
