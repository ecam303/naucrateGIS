// SPDX-License-Identifier: GPL-3.0-or-later
// Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
//
// Photo register, the browser part: where the picture files are, and small previews of them.
// (What a register says, and which file belongs to which row, is photoreg.js: plain functions, tested alone.)
//
// Where the files are looked for
//   1. In the project folder. It is walked when the project opens anyway, so this costs nothing and needs no
//      permission: photos kept beside the models are found without doing anything.
//   2. In photo folders chosen by hand ("Choose photo folder…" in the linking dialog), for photos kept elsewhere.
//      A folder is LINKED, not copied: the program reads it where it is and never writes into it. Its permission is
//      kept by the browser (as for linked model folders: fsaccess.js rememberHandle) and its name in the project file
//      (project.photos.dirs), so a colleague who opens the project is told which folder to point to.
//   Folders whose name starts with a dot are skipped. A folder is walked once and kept until "Look again".
//
// Previews. A camera file is 5 to 15 MB; twenty of them in a pop-up would take seconds and a lot of memory. So a
// photo is decoded once at 480 px wide (createImageBitmap, which also turns it by its EXIF
// orientation) and kept as a small JPEG for as long as the page is open. The original file is read again only
// when the photo is opened at full size. Nothing is written to disk and the original is never changed.
// A browser cannot draw TIFF, HEIC or raw files: those are listed with their name and a note.

import { rememberHandle, recallHandle, ensurePermission } from './fsaccess.js';
import { IMAGE, SHOWN, indexFiles, photoRows, matchPhotos } from './photoreg.js';

const PREVIEW = 480;                 // px wide: two to a row in a 380 px pop-up, sharp up to 2.5x screen density
const MAX_FILES = 200000;            // a guard against choosing a whole disk
const walked = new Map();            // dir key -> [{ path, handle, root }]   (kept until forgetPhotoFiles)
const previews = new Map();          // file path -> Promise<object URL>
let matched = null, matchedFor = ''; // the last match and what it was worked out from

// The open project folder (fsaccess.js ProjectFolder), told once by the main page, so that the linking dialog and
// the pop-ups look in the same place without being handed it each time.
let folderOf = () => null;
export const setPhotoHost = (fn) => { folderOf = fn; };
export const projectFolder = () => folderOf() || null;

const dirsOf = (project) => ((project.photos ||= { dirs: [] }).dirs ||= []);
const keyOf = (project, name) => `photos:${project.id || project.name || 'project'}:${name}`;

/** The photo folders of the project: [{ key, name, ready }] ; ready = the browser still holds the folder. */
export async function photoDirs(project) {
  const out = [];
  for (const d of dirsOf(project)) out.push({ ...d, ready: !!(await recallHandle(d.key)) });
  return out;
}

/** Ask for a folder (call inside a click) and link it as a photo folder. Returns its entry, or null when cancelled. */
export async function choosePhotoDir(project) {
  let h;
  try { h = await window.showDirectoryPicker({ id: 'naucrate-photos', mode: 'read' }); } catch { return null; }
  const key = keyOf(project, h.name), dirs = dirsOf(project);
  await rememberHandle(h, key);
  if (!dirs.some(d => d.key === key)) dirs.push({ key, name: h.name });
  walked.delete(key); matched = null;
  return { key, name: h.name, ready: true };
}

export function removePhotoDir(project, key) {
  project.photos.dirs = dirsOf(project).filter(d => d.key !== key);
  walked.delete(key); matched = null;
}

/** Forget what was found in the folders, so that the next look walks them again (files were added or moved). */
export function forgetPhotoFiles() { walked.clear(); matched = null; }
/** Picture files written into the project folder in this session (pictures brought out of an Access database): the
 *  folder was scanned before they were there, so they are added by hand. The next opening finds them by scanning. */
const written = [];
export function addPhotoFiles(list) { written.push(...list); matched = null; matchedFor = null; }

async function walk(root, label) {
  const out = [];
  async function go(handle, prefix) {
    for await (const [name, child] of handle.entries()) {
      if (name.startsWith('.') || out.length >= MAX_FILES) continue;
      const path = `${prefix}/${name}`;
      if (child.kind === 'directory') await go(child, path);
      else if (IMAGE.test(name)) out.push({ path, handle: child });
    }
  }
  await go(root, label);
  return out;
}

/** Every picture file the project can reach: those of the project folder (folder: the ProjectFolder already
 *  scanned; its dirs map holds every file) and those of the linked photo folders. { files, waiting: [names of
 *  folders the browser must be allowed to read again] }. ask = true may show the browser's permission question,
 *  so only pass it from a click. */
export async function photoFiles(project, folder, { ask = false } = {}) {
  const files = [], waiting = [];
  for (const [dir, map] of folder?.dirs || []) for (const entry of map.values()) {
    const name = entry.name; if (!name || !IMAGE.test(name)) continue;
    files.push({ path: `${folder.name}/${dir ? `${dir}/` : ''}${name}`, handle: entry });
  }
  for (const d of dirsOf(project)) {
    if (!walked.has(d.key)) {
      const h = await recallHandle(d.key);
      let ok = false;
      try { ok = !!h && (ask ? await ensurePermission(h, 'read') : (!h.queryPermission || (await h.queryPermission({ mode: 'read' })) === 'granted')); } catch { ok = false; }
      if (!ok) { waiting.push(d.name); continue; }
      walked.set(d.key, await walk(h, d.name));
    }
    files.push(...walked.get(d.key));
  }
  const have = new Set(files.map((f) => f.path));
  for (const f of written) if (!have.has(f.path)) files.push(f);
  return { files, waiting };
}

/** The register's photos with their files: matchPhotos() of every linked register against every reachable file.
 *  Kept until the links, the tables' sizes or the folders change. Adds `waiting` (folders that need allowing). */
export async function registerPhotos(project, folder, opts = {}) {
  const links = (project.links || []).filter(l => l.kind === 'photo');
  if (!links.length) return { photos: [], total: 0, found: 0, web: 0, missing: 0, several: 0, notShown: 0, waiting: [] };
  // what the match depends on; worked out again after the folders were walked, because walking changes it
  const sig = () => JSON.stringify([links.map(l => [l.tableId, l.map, l.opts, (project.tables || []).find(t => t.id === l.tableId)?.rows.length]),
    dirsOf(project).map(d => [d.key, walked.has(d.key)]), folder?.name, folder?.dirs?.size]);
  if (matched && matchedFor === sig()) return matched;
  const { files, waiting } = await photoFiles(project, folder, opts);
  matched = { ...matchPhotos(photoRows(project), indexFiles(files)), waiting, files: files.length };
  matchedFor = sig();
  return matched;
}

/** Can the browser draw this photo? (false for TIFF, HEIC, raw) */
export const canShow = (photo) => !!photo.url || (!!photo.file && SHOWN.test(photo.file.name));

const fileOf = async (entry) => (entry.handle instanceof File ? entry.handle : entry.handle.getFile());

/** A small preview of a photo, as an address for <img>. Made once and kept while the page is open. */
export function previewURL(photo) {
  if (photo.url) return Promise.resolve(photo.url);
  const key = photo.file.path;
  if (!previews.has(key)) previews.set(key, (async () => {
    const file = await fileOf(photo.file);
    try {
      // decoded at the small width straight away (the height follows), turned as its EXIF orientation says:
      // the full picture never has to sit in memory as pixels
      const bmp = await createImageBitmap(file, { resizeWidth: PREVIEW, resizeQuality: 'medium', imageOrientation: 'from-image' });
      const canvas = new OffscreenCanvas(bmp.width, bmp.height);
      canvas.getContext('2d').drawImage(bmp, 0, 0); bmp.close();
      return URL.createObjectURL(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 }));
    } catch { return URL.createObjectURL(file); }         // a format the decoder refuses: let <img> try the file itself
  })());
  return previews.get(key);
}

/** The photo itself, for opening at full size in a new tab. */
export async function fullURL(photo) {
  return photo.url || URL.createObjectURL(await fileOf(photo.file));
}
