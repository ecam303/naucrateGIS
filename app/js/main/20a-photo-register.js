// ---------------------------------------------------------------------------
// Photo register in the pop-ups (js/photoreg.js, js/photostore.js)
// ---------------------------------------------------------------------------
// A project without an image server keeps its photos as files, with a register (a spreadsheet) that says what each
// shows. The register is a table of the project linked as the kind "photo" (Project → Tables → Linked data). Here
// its photos are put into the pop-up of the context or find they belong to, under the photos of the database.
//
// Which photos a pop-up gets:
//   a context (the join layer's record, or a clicked model when there is no database): the photos registered to that
//     trench and context number;
//   a find or any other record: the photos registered to its number (its identifier);
//   a sub-unit: none of its own, its context follows in the same pop-up.
// Nothing is shown, not even a heading, when the project has no register or the record has no photo: a pop-up of a
// project that keeps its photos in the database looks as it did.
setPhotoHost(() => folder);
// Pictures kept INSIDE an Access database (Attachment and OLE Object columns) are written into the project folder as
// ordinary picture files, in "pictures from <database>", when its tables are brought in (accessdb.js). The database is
// only read. A project with no folder has nowhere to put them, and the box that lists the tables says so.
setAccessPictureHost(async (dbName) => {
  const root = folder?.root;
  if (!root?.getDirectoryHandle) return null;
  const name = `pictures from ${safeName(dbName, 60)}`;
  let dir = null; const made = [];
  return {
    folder: name,
    async save(fileName, bytes) {
      if (!dir) { if (!(await ensurePermission(root, 'readwrite'))) throw new Error('the browser did not allow writing into the project folder'); dir = await root.getDirectoryHandle(name, { create: true }); }
      const h = await dir.getFileHandle(fileName, { create: true }), w = await h.createWritable();
      await w.write(bytes); await w.close();
      made.push({ path: `${folder.name}/${name}/${fileName}`, handle: h });
    },
    async done() { if (made.length) { addPhotoFiles(made); logChange('pictures brought out of a database', `${made.length} into ${name}`); } },
  };
});
const REG_FIRST = 12;             // photos shown before "Show all": previews are made one after another, so a context with 200 opens at once

/** What a record is, for the register: { trench, context } or { find }, or null for a record with no photos of its own. */
function regKeysOf(def, rec) {
  if (!rec) return null;
  if (def && def.name === project.asuLink?.layer) return null;
  if (!def || def.name === project.joinLayer) {
    let trench = rec.trench ?? rec.trench_code ?? '', context = rec.identifier ?? rec.context ?? rec.number ?? '';
    const key = def ? rec[project.joinField] : rec.key;                        // a key written as one text: "P/61"
    if (key && (!String(trench).trim() || !String(context).trim())) { const sp = splitContext(String(key)); trench = String(trench).trim() || sp.trench; context = String(context).trim() || sp.number; }
    return String(context).trim() ? { trench, context } : null;
  }
  const find = rec.identifier ?? rec.find_number ?? rec.number ?? rec.name ?? '';
  return String(find).trim() ? { find } : null;
}

/** The empty place in a pop-up that fillRegPhotos() fills. '' when the project has no photo register. */
function regPhotosBox(def, rec) {
  if (!(project?.links || []).some(l => l.kind === 'photo')) return '';
  const k = regKeysOf(def, rec);
  return k ? `<div class="pp-regphotos" data-want="${esc(JSON.stringify(k))}"></div>` : '';
}

/** Put the register's photos into every empty place inside `container`. */
async function fillRegPhotos(container, opts = {}) {
  for (const el of container.querySelectorAll('.pp-regphotos')) {
    if (el.dataset.done && !opts.again) continue;
    el.dataset.done = '1';
    let reg;
    try { reg = await registerPhotos(project, folder, opts); } catch (e) { el.innerHTML = `<h3>Photos from the register</h3><div class="error small">${esc(e.message)}</div>`; continue; }
    const mine = photosOf(reg.photos, JSON.parse(el.dataset.want));
    if (!mine.length) {
      // nothing registered for this record. Say so only when a folder could not be read: the photos may be in it.
      el.innerHTML = '';
      continue;
    }
    const there = mine.filter(p => p.how === 'found' || p.how === 'web'), lost = mine.filter(p => p.how !== 'found' && p.how !== 'web');
    const caption = (p) => [p.caption, p.date, p.by && `by ${p.by}`, p.facing && `facing ${p.facing}`].filter(Boolean).join(' · ') || p.name;
    const tip = (p) => [p.file?.path || p.url || p.name, ...Object.entries(p.fields || {}).map(([k, v]) => `${k}: ${v}`), `Register: ${p.table}, row ${p.row + 2}`].join('\n');
    const shown = el.dataset.all ? there : there.slice(0, REG_FIRST);
    el.innerHTML = `<h3>Photos from the register <span class="muted">(${there.length})</span></h3>
      ${reg.waiting?.length ? `<div class="pp-note">The photo folder ${esc(reg.waiting.join(', '))} has to be allowed again in this browser. <button class="small-btn pp-regallow">Allow</button></div>` : ''}
      <div class="pp-gallery">${shown.map((p, i) => `<figure class="pp-fig" title="${esc(tip(p))}">${canShow(p)
        ? `<a href="#" class="pp-regfull" data-i="${i}" title="Open the photo at full size"><img alt="" data-i="${i}"></a>`
        : `<div class="pp-regnone">${esc(p.name)}<br><span class="muted">This format cannot be shown in a browser</span></div>`}<figcaption>${esc(caption(p))}</figcaption></figure>`).join('')}</div>
      ${there.length > shown.length ? `<button class="small-btn pp-regall">Show all ${there.length}</button>` : ''}
      ${lost.length ? `<div class="muted small" title="${esc(lost.map(p => p.name || '(no file written)').join('\n'))}">${lost.length} more ${lost.length === 1 ? 'is' : 'are'} in the register but the file was not found${reg.waiting?.length ? ' (a photo folder is not allowed yet)' : ''}.</div>` : ''}`;
    el.querySelector('.pp-regall')?.addEventListener('click', () => { el.dataset.all = '1'; fillRegPhotos(container, { again: true }); });
    el.querySelector('.pp-regallow')?.addEventListener('click', () => { forgetPhotoFiles(); fillRegPhotos(container, { again: true, ask: true }); });
    el.querySelectorAll('.pp-regfull').forEach(a => { a.onclick = async (ev) => { ev.preventDefault(); window.open(await fullURL(shown[+a.dataset.i]), '_blank', 'noopener'); }; });
    // previews one after another, in the order shown: the first photos appear at once and a slow disk is not asked for twenty files together
    (async () => { for (const img of el.querySelectorAll('img[data-i]')) { try { img.src = await previewURL(shown[+img.dataset.i]); } catch { img.alt = 'could not be read'; } } })();
  }
}
