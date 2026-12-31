// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Pop-up templates: links and images built from a feature's attributes.
//
// This is the web3dgis equivalent of an ArcGIS Pro Arcade pop-up expression. Each layer
// may define in config.toml:
//
//   [layers.artefacts.popup]
//   title  = "Find {identifier}"
//   links  = [{ label = "View Database Record", url = "https://host/Find/{uuid|nobraces}" }]
//   images = ["https://host/iiif/find/D25_SF-{identifier}_01.jpg/full/500,/0/default.jpg"]
//
// Placeholders: {column} or {column|filter|filter}. Filters:
//   nospaces  remove all spaces (Grave Fill -> GraveFill, for a web address such as /Context/<type>/<uuid>)
//   nobraces  remove { and }   (Arcade: Replace(Replace(x, "{", ""), "}", ""))
//   underscores  spaces -> _   (photo identifier "D25 SF-V085 01" -> IIIF "D25_SF-V085_01")
//   upper / lower / trim
//   raw       insert without URL-encoding (by default values in URLs are encoded, so a
//             value containing spaces, '#', '/' or '?' cannot break or redirect the URL)
//
// Design choices
// * An item whose placeholders refer to an empty or missing column is skipped entirely,
//   rather than producing a broken link or image.
// * Images that fail to load (e.g. a find with only one photo, so "_02" does not exist)
//   are removed from the pop-up instead of showing a broken-image icon.
// * Only http(s) URLs are allowed, so a template or a database value cannot inject
//   "javascript:" links.
// * IIIF: clicking an image opens the full-resolution version, derived by replacing the
//   IIIF size segment (e.g. /full/500,/) with /full/max/, unless `full` is given explicitly
//   via images = [{ src = "...", full = "..." }].

const FILTERS = {
  nobraces: (v) => v.replace(/[{}]/g, ''),
  nospaces: (v) => v.replace(/\s+/g, ''),
  underscores: (v) => v.trim().replace(/\s+/g, '_'),
  upper: (v) => v.toUpperCase(),
  lower: (v) => v.toLowerCase(),
  trim: (v) => v.trim(),
};

/** Fill a template. Returns null when a referenced value is empty (caller skips the item). */
export function renderTemplate(template, props, { url = false } = {}) {
  let missing = false;
  const out = String(template).replace(/\{([^{}|]+)((?:\|[a-z]+)*)\}/gi, (_, field, filters) => {
    let v = props?.[field.trim()];
    if (v === null || v === undefined || String(v).trim() === '') { missing = true; return ''; }
    v = String(v);
    let raw = false;
    for (const f of filters.split('|').filter(Boolean)) {
      if (f === 'raw') raw = true;
      else if (FILTERS[f]) v = FILTERS[f](v);
    }
    return url && !raw ? encodeURIComponent(v) : v;
  });
  return missing ? null : out;
}

const safeUrl = (u) => (u && /^https?:\/\//i.test(u) ? u : null);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const iiifFull = (src) => src.replace(/\/full\/[^/]+\/(\d+)\//, '/full/max/$1/');

/** HTML for a layer's pop-up template (title, links, images) or '' when none is defined. */
export function popupExtrasHTML(popup, props) {
  if (!popup) return '';
  let html = '';
  for (const link of popup.links || []) {
    const href = safeUrl(renderTemplate(link.url, props, { url: true }));
    const label = renderTemplate(link.label ?? 'Open link', props) ?? link.label;
    if (href) html += `<div class="pp-link"><a href="${esc(href)}" target="_blank" rel="noopener">${esc(label)}</a></div>`;
  }
  for (const img of popup.images || []) {
    const spec = typeof img === 'string' ? { src: img } : img;
    const src = safeUrl(renderTemplate(spec.src, props, { url: true }));
    if (!src) continue;
    const full = safeUrl(spec.full ? renderTemplate(spec.full, props, { url: true }) : iiifFull(src)) || src;
    html += `<a class="pp-img" href="${esc(full)}" target="_blank" rel="noopener" title="Open full resolution">` +
            `<img src="${esc(src)}" loading="lazy" alt="" onerror="this.parentElement.remove()"></a>`;
  }
  return html ? `<div class="pp-extras">${html}</div>` : '';
}

/** Pop-up title: `title` may be one template or a list tried in order (the first whose
 *  fields are all filled in wins, e.g. ["ASU {asu} (trench {trench})", "ASU {asu}"]). */
export function popupTitle(popup, props, fallback) {
  const list = Array.isArray(popup?.title) ? popup.title : popup?.title ? [popup.title] : [];
  for (const t of list) { const r = renderTemplate(t, props); if (r) return r; }
  return fallback;
}

/** A readable name for a record without a title template: its code / number, never a uuid. */
export function recordName(props, layerLabel, id) {
  for (const k of ['asu_key', 'context_key', 'model_key', 'asu', 'identifier', 'code', 'name', 'label', 'number', 'title']) {
    const v = props?.[k];
    if (v != null && String(v).trim() !== '' && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(v))) return `${layerLabel} ${v}`;
  }
  return /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(id)) ? layerLabel : `${layerLabel} ${id}`;
}

/**
 * A "related" section (e.g. the photos or finds of a context), from rows returned by the
 * server for one [layers.X.related.Y] lookup.
 *  - with `image`: a gallery; each photo links to its full-resolution IIIF version and
 *    keeps its caption even if the image cannot be loaded (so the list stays informative)
 *  - without `image`: a compact list of captions
 */
export function relatedHTML(def, rows) {
  const head = `<h3>${esc(def.label)} <span class="muted">(${rows.length}${rows.length >= 100 ? '+' : ''})</span></h3>`;
  if (!rows.length && (def.collapsed || def.hide_empty)) return '';   // hide_empty: no heading at all when nothing is recorded
  if (!rows.length) return `${head}<div class="muted small">None recorded</div>`;
  const caption = (row) => (def.caption ? renderTemplate(def.caption, row) : '') ?? '';
  if (def.image) {
    const items = rows.map(row => {
      const src = safeUrl(renderTemplate(def.image, row, { url: true }));
      const full = src && (safeUrl(def.full ? renderTemplate(def.full, row, { url: true }) : iiifFull(src)) || src);
      // fallback addresses (e.g. older photos stored under their uuid) tried in turn
      const alts = (def.fallback_images || []).map(t => safeUrl(renderTemplate(t, row, { url: true }))).filter(Boolean);
      const img = src ? `<a href="${esc(full)}" target="_blank" rel="noopener" title="Open full resolution">` +
        `<img src="${esc(src)}" loading="lazy" alt="" data-alts="${esc(JSON.stringify(alts))}" onerror="window.__imgFallback(this)"></a>` : '';
      return `<figure class="pp-fig">${img}<figcaption>${esc(caption(row))}</figcaption></figure>`;
    });
    return `${head}<div class="pp-gallery">${items.join('')}</div>`;
  }
  if (def.table) {             // small table (e.g. finds collected: what / bags / objects)
    const cols = Object.keys(rows[0]);
    const tbl = `<table class="pp-table">${def.kv ? '' : `<tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr>`}` +
      rows.map(r => `<tr>${cols.map(c => `<td>${esc(r[c] ?? '')}</td>`).join('')}</tr>`).join('') + '</table>';
    // collapsed: a toggle that starts closed (e.g. the long list of context details)
    return def.collapsed
      ? `<details class="pp-details"><summary>${esc(def.label)} <span class="muted">(${rows.length})</span></summary>${tbl}</details>`
      : `<h3>${esc(def.label)}</h3>${tbl}`;
  }
  return `${head}<ul class="pp-list">${rows.map(r => `<li>${esc(caption(r) || Object.values(r).join(' · '))}</li>`).join('')}</ul>`;
}

// <img onerror>: try the next fallback address, else show "image not available"
window.__imgFallback = (img) => {
  let alts = [];
  try { alts = JSON.parse(img.dataset.alts || '[]'); } catch { /* none */ }
  if (alts.length) {
    const next = alts.shift();
    img.dataset.alts = JSON.stringify(alts);
    img.parentElement.href = next.replace(/\/full\/[^/]+\/(\d+)\//, '/full/max/$1/');
    img.src = next;
  } else {
    img.parentElement.outerHTML = '<div class="pp-noimg">image not available</div>';
  }
};
