// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// "Save as" for every export (charts, layouts, views, CSV, models …).
//
// Every export in the app builds a file in memory and clicks a hidden link with a file name; the browser then drops it into its
// Downloads folder without asking. Chrome and Edge can instead show the normal "Save as" window (choose the folder and the name)
// through showSaveFilePicker. Rather than change the many places that export, this intercepts the hidden link: when the browser has
// the picker and the choice is on (Settings → "Ask where to save exports", on by default) the window is shown; the folder chosen last
// time is remembered by the browser (id "web3dgis-export"). If the window cannot be shown (it needs a click made a moment ago; an
// export that took longer than a few seconds has lost it) or the browser has no picker, the file is downloaded as before.
const KEY = 'web3dgis.askSave';
export const askSave = () => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } };
export const setAskSave = (on) => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private mode */ } };

const TYPES = {
  jpg: ['image/jpeg', 'JPEG image'], jpeg: ['image/jpeg', 'JPEG image'], png: ['image/png', 'PNG image'], pdf: ['application/pdf', 'PDF document'],
  svg: ['image/svg+xml', 'SVG drawing'], csv: ['text/csv', 'CSV table'], json: ['application/json', 'JSON file'], txt: ['text/plain', 'Text file'],
  obj: ['model/obj', 'OBJ model'], glb: ['model/gltf-binary', 'GLB model'], gltf: ['model/gltf+json', 'glTF model'], gpkg: ['application/geopackage+sqlite3', 'GeoPackage'],
  geojson: ['application/geo+json', 'GeoJSON'], sql: ['text/plain', 'SQL script'], zip: ['application/zip', 'ZIP archive'], tif: ['image/tiff', 'GeoTIFF'], tiff: ['image/tiff', 'GeoTIFF'], xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Excel workbook'],
};
let toastFn = null;
export function installSaveDialog(toast) {
  toastFn = toast;
  if (HTMLAnchorElement.prototype.__saveDialog) return;
  // A blob URL revoked a few seconds after the click (the usual pattern) leaves an EMPTY file when the browser's own Save window stays open longer:
  // every revoke is delayed, so a slow choice of folder still gets the whole file.
  if (!URL.__slowRevoke) { const rev = URL.revokeObjectURL.bind(URL); URL.__slowRevoke = true; URL.revokeObjectURL = (u) => { setTimeout(() => rev(u), 300000); }; }
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.__saveDialog = true;
  HTMLAnchorElement.prototype.click = function () {
    const name = this.download, href = this.href;
    if (!name || !/^blob:/.test(href) || !window.showSaveFilePicker || !askSave() || this.dataset.noPicker || (navigator.webdriver && !window.__forceSavePicker)) return orig.call(this);   // (automated test browsers cannot answer the window)
    const a = this;
    (async () => {
      let blob;
      try { blob = await (await fetch(href)).blob(); } catch { return orig.call(a); }
      const ext = (name.match(/\.([A-Za-z0-9]+)$/) || [])[1]?.toLowerCase(), t = TYPES[ext];
      let h;
      try {
        h = await window.showSaveFilePicker({ id: 'web3dgis-export', suggestedName: name,
          ...(t ? { types: [{ description: t[1], accept: { [t[0]]: ['.' + ext] } }] } : {}) });
      } catch (e) {
        if (e?.name === 'AbortError') { toastFn?.('Save cancelled', 'bad'); return; }
        return orig.call(a);                                // no window possible (the click was too long ago): normal download
      }
      try {
        const w = await h.createWritable(); await w.write(blob); await w.close();
        toastFn?.(`Saved ${h.name}`, 'ok');
      } catch (e) { toastFn?.(`Could not save ${name}: ${e.message || e}`, 'bad'); }
    })();
  };
}
