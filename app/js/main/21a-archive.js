// ---------------------------------------------------------------------------
// Archive package (Project → Data → Archive package…): one zip with the project file, every layer (one GeoPackage and a CSV
// each), every table, the list of 3D models, the change log, a data dictionary, a README and checksums. The files and their
// wording are made by archivepack.js (pure, tested in Node); this part gathers what the project holds and saves the zip.
// The model files are listed, not copied: see the note in archivepack.js.
// ---------------------------------------------------------------------------
function archiveModels() {
  return [...manager.models.values()].map(r => {
    const key = String(r.key || ''), g = manager.groups.get(r.group), byHand = project.modelKeys?.[r.path] !== undefined, eos = isEoS(r);
    return { path: r.path, name: r.name || r.stem || '', trench: modelTrenchOf(r.path) || (key.includes('/') ? key.split('/')[0] : ''), context: key.includes('/') ? key.split('/').slice(1).join('/') : '',
      linked: eos ? 'end-of-season model (trench only)' : byHand ? 'by hand' : key ? 'from its name' : `not linked to ${T.aContext}`, triangles: r.triangles || '', bytes: r.bytes || r.size || '',
      aligned: !!project.transforms?.[r.path], cuts: (project.crops?.[r.path] || []).length, offset: g?.offset?.some(v => v) ? g.offset : [], shown: !!r.object3d?.visible };
  });
}
/** Every layer that has shapes now: the project's own (drawn, imported, made by a tool, the notes) and the database layers that are loaded. */
function archiveLayers() {
  return (project.queries || []).map(q => ({ name: q.name || q.layer || 'layer', source: q.local ? (q.annot ? 'notes written in the viewer' : q.drawn ? 'drawn in the viewer' : q.sourceName ? `from ${q.sourceName}` : 'kept in the project') : `read from the database (${q.layer}) when the package was made`,
    features: (geoFeatures(q) || []).filter(f => f?.geometry) })).filter(L => L.features.length);
}
async function buildArchivePackage(opts, T = { set() {}, tick: async () => {} }) {
  const layers = opts.layers ? archiveLayers() : [], extra = [], notes = [];
  if (layers.length && opts.gpkg) {
    T.set(0.2, 'Writing the GeoPackage of all layers'); await T.tick(true);
    try { const r = await toGeoPackage(layers.map(L => ({ name: L.name, features: L.features })), 'layers', { epsg: project.crs }); extra.push({ name: 'layers/layers.gpkg', data: r.bytes, about: `Every layer in one GeoPackage (OGC): ${r.tables.map(t => `${t.table} (${t.count})`).join(', ')}. The same shapes as the CSV files beside it, for a GIS.` }); notes.push(...(r.notes || [])); }
    catch (e) { notes.push(`The GeoPackage of the layers could not be written (${e.message}); the layers are in the CSV files.`); }
  }
  const off = (project.queries || []).filter(q => !q.local && !(geoFeatures(q) || []).length).map(q => q.name || q.layer);
  if (opts.layers && off.length) notes.push(`Database layers that were not loaded when the package was made, and so are not in it: ${off.join(', ')}. Switch a layer on in Contents to include it.`);
  T.set(0.6, 'Writing tables, lists and checksums'); await T.tick(true);
  const def = crsFromEpsg(+project.crs || 0);
  return AP.buildArchive({
    name: project.name || folder?.name || 'Project', version: appVersion(), date: new Date().toISOString(), author: opts.author, licence: opts.licence, description: opts.description,
    crs: { epsg: project.crs || null, name: CRS_CHOICES.find(([c]) => c === +project.crs)?.[1] || def?.name || '' }, heights: opts.heights,
    naming: project.naming?.pattern ? `a model is linked to its ${TW.context} by the rule "${project.naming.pattern}" → "${project.naming.template || ''}" applied to its folder or file name (models.csv gives the result for each).` : '',
    projectJson: opts.project ? snapshot() : null, layers, tables: opts.tables ? (project.tables || []) : [], models: opts.models ? archiveModels() : [],
    changelog: opts.changelog ? (project.changelog || []) : [],
    links: (project.links || []).map(l => ({ table: (project.tables || []).find(t => t.id === l.tableId)?.name || l.tableId, kind: l.kind, roles: l.map })), extraFiles: extra, notes });
}
const appVersion = () => (document.querySelector('.brand .ver')?.textContent.match(/v?(\d+\.\d+\.\d+)/)?.[1]) || '';
function openArchiveDialog() {
  if (!project) return;
  const dlg = $('arc-dlg'), keep = (() => { try { return JSON.parse(localStorage.getItem('naucrate.archive') || '{}'); } catch { return {}; } })();
  $('arc-author').value = keep.author ?? changeAuthor(); $('arc-licence').value = keep.licence ?? 'CC BY 4.0'; $('arc-heights').value = project.archiveHeights ?? keep.heights ?? ''; $('arc-desc').value = project.archiveDescription ?? '';
  const nL = archiveLayers().length, nT = (project.tables || []).length, nM = manager.models.size, nC = (project.changelog || []).length;
  $('arc-counts').textContent = `${nL} layer${nL === 1 ? '' : 's'} with shapes · ${nT} table${nT === 1 ? '' : 's'} · ${fmtNum(nM)} model${nM === 1 ? '' : 's'} (listed, not copied) · ${fmtNum(nC)} change log entr${nC === 1 ? 'y' : 'ies'}`;
  $('arc-msg').textContent = ''; dlg.showModal();
}
$('btn-archive').onclick = openArchiveDialog;
$('arc-cancel').onclick = (e) => { e.preventDefault(); $('arc-dlg').close(); };
$('arc-go').onclick = async (e) => {
  e.preventDefault();
  const tick = (id) => $(id).checked, opts = { author: $('arc-author').value.trim(), licence: $('arc-licence').value.trim(), heights: $('arc-heights').value.trim(), description: $('arc-desc').value.trim(),
    project: tick('arc-i-project'), layers: tick('arc-i-layers'), gpkg: tick('arc-i-layers'), tables: tick('arc-i-tables'), models: tick('arc-i-models'), changelog: tick('arc-i-log') };
  try { localStorage.setItem('naucrate.archive', JSON.stringify({ author: opts.author, licence: opts.licence, heights: opts.heights })); } catch { /* private mode */ }
  if (project.archiveHeights !== opts.heights || project.archiveDescription !== opts.description) { project.archiveHeights = opts.heights; project.archiveDescription = opts.description; markDirty(); }
  $('arc-go').disabled = true; $('arc-msg').textContent = 'Building the package…';
  try {
    const pack = await tasks.run('Archive package', (T) => buildArchivePackage(opts, T));
    const name = `${AP.safeFile(project.name || 'project')}_archive_${new Date().toISOString().slice(0, 10)}.zip`;
    downloadBytes(name, VX.zipStore(pack.files), 'application/zip');
    logChange('archive package made', `${name}: ${pack.files.length} files (${pack.summary.layers} layers, ${pack.summary.tables} tables, ${pack.summary.models} models listed)`);
    $('arc-msg').textContent = `Saved ${name}: ${pack.files.length} files. Open README.txt in it first.`;
  } catch (err) { $('arc-msg').textContent = `Could not build the package: ${err.message}`; }
  finally { $('arc-go').disabled = false; }
};
