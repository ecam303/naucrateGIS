// SPDX-License-Identifier: GPL-3.0-or-later
// "Describe my tables" (Database -> Describe my tables...). For a database of your own design: say which table holds the
// contexts and which column is which; the program checks it, shows what it found, and keeps your description next to
// config.toml (tables.local.json). The server does the checking (describe.py); nothing is written to your database.
import { T, say, applyProfile } from './profile.js';                  // the words of this project (context, find, sub-unit); say() for texts fixed at start-up

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const J = async (url, body) => {
  const r = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  return r.json();
};

const CTX_FIELDS = [
  ['id', 'Unique key of each row', 'A column that is different in every row (often called id).', true],
  ['number', '{Context} number', 'The number you write on the {bag} and the section drawing; the models are matched on it.', true],
  ['trench', 'Trench or area', 'Optional. Leave empty if your numbers never repeat from one trench to another.', false],
  ['title', 'Short title', 'Optional. Shown at the top of the pop-up.', false],
  ['description', 'Description', 'Optional.', false],
];
const FIND_FIELDS = [
  ['id', 'Unique key of each {find}', '', true],
  ['identifier', '{Find} number', 'Optional.', false],
  ['category', 'Category / type', 'Optional. {Finds} are coloured by it.', false],
  ['material', 'Material', 'Optional.', false],
  ['description', 'Description', 'Optional.', false],
  ['link', 'Column that says which {context} it came from', 'Required: this is how {aFind} is tied to its {context}.', true],
  ['link_trench', 'Trench of the {find}', 'Optional: only needed when the {context} number alone is not enough.', false],
  ['geom', 'Position (point)', 'Optional. If your {finds} have a position the program can draw them in 3D.', false],
];

// words: the form for your own words (js/words.js), handed in by the main page, which keeps them in the open project:
// { html(id), fill(id), save(id), shown() }. Without an open project (shown() false) the form is left out.
export function installDescribe({ button, onSaved, toast, words = null }) {
  const dlg = document.createElement('dialog');
  dlg.id = 'desc-dlg'; dlg.className = 'login-dlg desc-dlg';
  dlg.innerHTML = `<form method="dialog" id="desc-form"><h2>Describe my tables</h2>
    <p class="small muted" id="desc-intro">Your database has its own design, so the program cannot guess which table holds the {contexts}. Point to your tables and columns once; this is kept on this computer and the database is never changed.</p>
    <svg class="desc-diagram" viewBox="0 0 520 70" role="img" aria-label="A model file name gives a model key, which is matched to the trench and number columns of your table">
      <rect x="4" y="14" width="150" height="42" rx="6" class="dd-box"/><text x="79" y="31" text-anchor="middle" class="dd-t">model file</text><text x="79" y="47" text-anchor="middle" class="dd-s">TrenchA/context_012.obj</text>
      <path d="M156 35h46" class="dd-arrow"/><path d="M196 29l8 6-8 6" class="dd-arrow" fill="none"/>
      <rect x="206" y="14" width="100" height="42" rx="6" class="dd-box dd-key"/><text x="256" y="31" text-anchor="middle" class="dd-t">model key</text><text x="256" y="47" text-anchor="middle" class="dd-s">A/12</text>
      <path d="M308 35h46" class="dd-arrow"/><path d="M348 29l8 6-8 6" class="dd-arrow" fill="none"/>
      <rect x="358" y="14" width="158" height="42" rx="6" class="dd-box"/><text x="437" y="31" text-anchor="middle" class="dd-t">your table</text><text x="437" y="47" text-anchor="middle" class="dd-s">trench = A, number = 12</text>
    </svg>
    <div id="desc-body" class="small">Looking at your database…</div>
    <p class="small bad-text" id="desc-msg" role="alert"></p>
    <div id="desc-preview" class="small"></div>
    <div class="row login-btns"><button type="button" id="desc-close" class="small-btn">Close</button>
      <button type="button" id="desc-check" class="small-btn">Check</button>
      <button type="button" id="desc-save" class="primary">Save</button></div>
    <p class="small"><a href="#" id="desc-reset" hidden>Forget my description</a></p></form>`;
  applyProfile(dlg);              // built once: {contexts} above is filled here, and again when the words change
  document.body.appendChild(dlg);
  const $ = id => dlg.querySelector('#' + id);
  let data = null;

  const tableKey = t => `${t.schema}.${t.table}`;
  const optsTables = (sel, withNone) => (withNone ? '<option value="">(none)</option>' : '<option value="">Choose a table…</option>') +
    data.tables.map(t => `<option value="${esc(tableKey(t))}"${tableKey(t) === sel ? ' selected' : ''}>${esc(tableKey(t))}${t.view ? ' (view)' : ''}</option>`).join('');
  const tableOf = k => data.tables.find(t => tableKey(t) === k);
  const optsCols = (tk, sel, geomOnly) => {
    const t = tableOf(tk); if (!t) return '<option value="">—</option>';
    const cols = geomOnly ? t.columns.filter(c => t.geometry.includes(c.name)) : t.columns;
    return '<option value="">(none)</option>' + cols.map(c => `<option value="${esc(c.name)}"${c.name === sel ? ' selected' : ''}>${esc(c.name)} · ${esc(c.type)}</option>`).join('');
  };
  const fieldRow = (kind, [key, label, hint, req], tk, sel) =>
    `<label class="desc-row"><span>${esc(say(label))}${req ? ' <b title="required">*</b>' : ''}</span><select data-kind="${kind}" data-key="${key}">${optsCols(tk, sel, key === 'geom')}</select>${hint ? `<span class="muted">${esc(say(hint))}</span>` : ''}</label>`;

  function draw(map) {
    const c = map?.contexts || {}, f = map?.finds || {};
    const ctk = c.table ? `${c.schema}.${c.table}` : (data.tableGuess.contexts || '');
    const ftk = f.table ? `${f.schema}.${f.table}` : '';
    const g = k => data.guesses[k] || {};
    const pick = (obj, guess, key) => obj[key] ?? (map ? '' : (guess[key] || ''));
    $('desc-body').innerHTML = `
      <h3>1. Your table of ${T.contexts}</h3>
      <label class="desc-row"><span>Table</span> <select id="desc-ctx-table">${optsTables(ctk)}</select></label>
      <div id="desc-ctx-cols">${ctk ? CTX_FIELDS.map(fd => fieldRow('contexts', fd, ctk, pick(c, g(ctk), fd[0]))).join('') : ''}</div>
      <h3>2. Your table of ${T.finds} <span class="muted">(optional)</span></h3>
      <label class="desc-row"><span>Table</span> <select id="desc-fin-table">${optsTables(ftk, true)}</select></label>
      <div id="desc-fin-cols">${ftk ? findCols(ftk, f) : ''}</div>
${words?.shown() ? `
      <h3>3. Your words <span class="muted">(optional)</span></h3>
      ${words.html('desc-words')}` : ''}`;
    if (words?.shown()) words.fill('desc-words');
    $('desc-ctx-table').onchange = e => {
      const k = e.target.value; $('desc-ctx-cols').innerHTML = k ? CTX_FIELDS.map(fd => fieldRow('contexts', fd, k, (data.guesses[k] || {})[fd[0]] || '')).join('') : '';
    };
    $('desc-fin-table').onchange = e => { const k = e.target.value; $('desc-fin-cols').innerHTML = k ? findCols(k, {}) : ''; };
  }
  function findCols(tk, f) {
    const gs = data.guesses[tk] || {};
    const guess = { ...gs, geom: (tableOf(tk)?.geometry || [])[0] || '', link: gs.link || '' };
    const linkTo = f.link_to || 'number';
    return FIND_FIELDS.map(fd => fieldRow('finds', fd, tk, f[fd[0]] ?? guess[fd[0]] ?? '')).join('') +
      `<label class="desc-row"><span>That column holds the ${T.context}'s</span> <select data-kind="finds" data-key="link_to">
        <option value="number"${linkTo === 'number' ? ' selected' : ''}>number</option><option value="id"${linkTo === 'id' ? ' selected' : ''}>unique key</option></select></label>`;
  }

  function read() {
    const m = { contexts: {}, finds: {} };
    const ck = $('desc-ctx-table').value, fk = $('desc-fin-table').value;
    if (ck) { const [s, ...t] = ck.split('.'); m.contexts = { schema: s, table: t.join('.') }; }
    if (fk) { const [s, ...t] = fk.split('.'); m.finds = { schema: s, table: t.join('.') }; }
    dlg.querySelectorAll('select[data-kind]').forEach(sel => {
      const o = m[sel.dataset.kind]; if (o && o.table) o[sel.dataset.key] = sel.value || null;
    });
    if (!fk) delete m.finds;
    return m;
  }
  function show(r) {
    $('desc-msg').textContent = r.ok === false ? r.error : '';
    const pv = r.preview; if (!pv) { $('desc-preview').innerHTML = ''; return; }
    const head = ['model_key', 'trench', 'identifier', 'title'].filter(k => pv.rows.some(x => x[k] != null));
    $('desc-preview').innerHTML = `<div class="desc-ok">✔ ${pv.count} ${pv.count === 1 ? T.context : T.contexts} found${pv.finds != null ? `, ${pv.finds} ${pv.finds === 1 ? T.find : T.finds} with a position` : ''}.
      A model is matched to ${T.aContext} through its <b>model key</b>:</div>
      <table class="desc-table"><tr>${head.map(h => `<th>${esc(h.replace('_', ' '))}</th>`).join('')}</tr>
      ${pv.rows.map(x => `<tr>${head.map(h => `<td>${esc(x[h])}</td>`).join('')}</tr>`).join('')}</table>`;
  }

  async function open() {
    $('desc-msg').textContent = ''; $('desc-preview').innerHTML = '';
    dlg.showModal();
    data = await J('api/describe');
    if (!data.enabled) { $('desc-body').innerHTML = `<p>${esc(data.reason || 'Not available for this database.')}</p>`; $('desc-check').hidden = $('desc-save').hidden = true; return; }
    $('desc-check').hidden = $('desc-save').hidden = false;
    $('desc-reset').hidden = !data.saved;
    draw(data.saved);
  }
  $('desc-close').onclick = () => dlg.close();
  $('desc-check').onclick = async () => show(await J('api/describe', { mapping: read(), check: true }));
  $('desc-save').onclick = async () => {
    try { if (document.getElementById('desc-words')) await words.save('desc-words'); } catch (e) { $('desc-msg').textContent = e.message; return; }   // a refused word is said before anything is saved
    const r = await J('api/describe', { mapping: read(), save: true }); show(r);
    if (r.ok) { dlg.close(); toast?.(`Your tables are described: the ${T.contexts} layer is ready.`); await onSaved?.(); }
  };
  $('desc-reset').onclick = async e => {
    e.preventDefault(); await J('api/describe', { reset: true }); dlg.close(); toast?.('Description forgotten'); await onSaved?.();
  };
  button.onclick = open;
  return { open };
}
