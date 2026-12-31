// SPDX-License-Identifier: GPL-3.0-or-later
// Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
//
// The installation's profile: what differs between one installation and another without touching the program.
// It is the [profile] block of config.toml, served at /api/profile:
//   name, subtitle, logos    the name line under "Naucrate GIS" and the partner logos (none in the plain version)
//   terms                    the words for what is recorded: a context, the excavated part of one ("sub-unit" here, "ASU"
//                            at Keros), a find, a bag of finds and a find collected in one ("bulk find"). A project can choose its own (js/words.js); these are what it starts from
//   database_name            how texts call the place where corrections are applied ("the database", or the name of your own system)
//   default_crs, crs_choices the grid a new project starts in and the grids offered first
//   examples                 example names in the empty boxes
// The plain ("Vanilla") values are the defaults below, so the page also works when the server has no [profile].
//
// Loaded once, before any other module runs (top-level await), so every text can simply use T.unit, T.Units, T.context...
// Static texts in index.html carry {unit} {units} {Unit} {Units} {context} {Contexts} {find} {database} tokens, filled in here.
//
// The words can change while the page is open (a project with its own words is opened), so a text must read T when it
// is written, never keep a copy from start-up. A text that is fixed at start-up (a list of help topics, a table of
// labels) carries tokens instead and goes through say() where it is shown.

import { hosted } from './backend.js';
const KEROS_PROFILE = {};   // the plain copy has no hosted backend (tools/make_vanilla.py)

const DEFAULTS = {
  name: '', subtitle: 'open 3D GIS for excavation archives', logos: [], database_name: 'the database',
  default_crs: 0, crs_choices: [],
  terms: { unit: 'sub-unit', units: 'sub-units', context: 'context', contexts: 'contexts', find: 'find', finds: 'finds',
    bag: 'bag', bags: 'bags', bulk: 'bulk find', bulks: 'bulk finds' },
  examples: { project: 'e.g. Tell Example 2026, Trench A', scope: 'e.g. North area, Trench A',
              areas: 'North area: A, B, C\nSouth area: D, E', site_grid: 'a local site grid', no_value: '6.666 in some instruments' },
};

let got = {};
if (hosted) {
  // the hosted copy (IKAROS) has no server.py: the Keros profile, and the version the image was built from
  let version = '';
  try { const r = await fetch('VERSION', { cache: 'no-store' }); if (r.ok) version = (await r.text()).trim(); } catch { /* not in the image */ }
  got = { ...KEROS_PROFILE, version };
} else {
  try { const r = await fetch('api/profile'); if (r.ok) got = await r.json(); } catch { /* opened without the server: plain values */ }
}

export const profile = { ...DEFAULTS, ...got, terms: { ...DEFAULTS.terms, ...(got.terms || {}) }, examples: { ...DEFAULTS.examples, ...(got.examples || {}) } };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** The words in use: T.unit "sub-unit" / "ASU", T.context, T.find; each also as T.units (several), T.Unit / T.Units
 *  (capitalised) and T.aUnit / T.AUnit ("a sub-unit", "an ASU"); and T.database. */
export const T = { database: profile.database_name, Database: cap(profile.database_name) };
/** The same object under a second name, for the few functions that have a variable of their own called T (a transform,
 *  a trench code): there T.context would read that variable. tools/words_scope.mjs finds such places. */
export const TW = T;
/** What can be given its own word: [key, key of the plural, the name of the capitalised forms]. */
export const WORD_KEYS = [['unit', 'units', 'Unit'], ['context', 'contexts', 'Context'], ['find', 'finds', 'Find'],
  ['bag', 'bags', 'Bag'], ['bulk', 'bulks', 'Bulk']];      // bulk: a find collected in a bag with others ("bulk find"); T.Bulks also names the tool
/** The words of the installation as config.toml gives them: what a project without words of its own uses. */
export const baseTerms = Object.freeze({ ...profile.terms });
// "a sub-unit" / "an ASU": an before a vowel sound (a written vowel, or a spelled-out acronym starting A E F H I L M N O R S X)
const article = (w) => (/^[aeiou]/i.test(w) || /^[AEFHILMNORSX][A-Z]+$/.test(w) ? 'an' : 'a');
/** Work the words of T out from profile.terms. They are read from T every time a text is written (T.unit, not a copy
 *  taken at start-up), so that a change of word shows without loading the page again. */
function setT() {
  const t = profile.terms;
  for (const [one, many, Name] of WORD_KEYS) {
    T[one] = t[one]; T[many] = t[many] || `${t[one]}s`;
    T[Name] = cap(T[one]); T[`${Name}s`] = cap(T[many]);
    T[`a${Name}`] = `${article(T[one])} ${T[one]}`; T[`A${Name}`] = cap(T[`a${Name}`]);
  }
}
setT();
const TOKEN = /\{(units?|Units?|[aA]Unit|contexts?|Contexts?|[aA]Context|finds?|Finds?|[aA]Find|bags?|Bags?|[aA]Bag|bulks?|Bulks?|[aA]Bulk|database|Database|subtitle|version|ex\.(\w+))\}/g;
const fill = (text) => text.replace(TOKEN, (m, key, ex) => ex ? (profile.examples[ex] ?? '') : key === 'subtitle' ? profile.subtitle
  : key === 'version' ? (profile.version || '') : T[key]);
/** A text that was written with tokens ("Volumes of {contexts}"), in the words in use now. For texts fixed at start-up. */
export const say = (text) => (typeof text === 'string' && text.includes('{') ? fill(text) : text);
/** The same for what the server sends: "{word:Units}" in a label, a layer name or a pop-up title of config.toml becomes
 *  the word in use. (Written with "word:" there because those texts also hold column names in braces.) Works on the
 *  text of an answer before it is read as JSON (js/api.js), so every answer is covered at the cost of one search. */
export const sayWordsText = (text) => (text.includes('{word:')
  ? text.replace(/\{word:(\w+)\}/g, (m, k) => (typeof T[k] === 'string' ? JSON.stringify(T[k]).slice(1, -1) : m)) : text);

// The texts and attributes of the static page that hold a token, with the text as it was written ("{Units} in view"),
// so they can be filled again when a word changes. WeakMap / WeakRef: a text that leaves the page is not kept alive here.
const TEMPLATES = { text: new Map(), attr: new Map() };     // WeakRef(node) -> template ; WeakRef(element) -> { attribute: template }

/** Fill the tokens of the static page (texts, tool tips, example texts) and put the logos in their places. Runs once
 *  at start-up; setTerms fills the same texts again. */
export function applyProfile(root = document.body) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const todo = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue.includes('{')) todo.push(n);
  for (const n of todo) { const tpl = n.nodeValue; n.nodeValue = fill(tpl); if (n.nodeValue !== tpl) TEMPLATES.text.set(new WeakRef(n), tpl); }
  for (const el of root.querySelectorAll('[title], [placeholder], [label], [alt]')) {
    const kept = {};
    for (const a of ['title', 'placeholder', 'label', 'alt']) {
      const v = el.getAttribute(a);
      if (v && v.includes('{')) { const f = fill(v); el.setAttribute(a, f); if (f !== v) kept[a] = v; }
    }
    if (Object.keys(kept).length) TEMPLATES.attr.set(new WeakRef(el), kept);
  }
  if (profile.favicon) document.getElementById('favicon')?.setAttribute('href', profile.favicon);
  // logos: every element with class "profile-logos" gets the installation's logos (linked when they have an address);
  // without logos those elements stay hidden, so the plain version shows no empty boxes
  for (const box of root.querySelectorAll('.profile-logos')) {
    box.textContent = '';
    for (const lg of profile.logos) {
      const img = document.createElement('img'); img.src = lg.src; img.alt = lg.title || '';
      if (lg.href && box.dataset.links === '1') {
        const a = document.createElement('a'); a.className = 'org-logo'; a.href = lg.href; a.target = '_blank'; a.rel = 'noopener'; a.title = lg.title || '';
        a.appendChild(img); box.appendChild(a);
      } else box.appendChild(img);
    }
    box.hidden = !profile.logos.length;
  }
}

/** The words to use from now on (a project's own, or baseTerms again): only the words given change. T is worked out
 *  again, every static text that holds a token is filled again, and the page is told ('naucrate:words') so that lists
 *  drawn by code can draw themselves again. A text that code wrote earlier stays as it is until it is next drawn. */
export function setTerms(terms) {
  const was = JSON.stringify(profile.terms);
  profile.terms = { ...profile.terms, ...terms };
  if (JSON.stringify(profile.terms) === was) return false;
  setT();
  for (const [ref, tpl] of TEMPLATES.text) { const n = ref.deref(); if (n?.isConnected) n.nodeValue = fill(tpl); else if (!n) TEMPLATES.text.delete(ref); }
  for (const [ref, kept] of TEMPLATES.attr) {
    const el = ref.deref();
    if (el?.isConnected) for (const [a, tpl] of Object.entries(kept)) el.setAttribute(a, fill(tpl));
    else if (!el) TEMPLATES.attr.delete(ref);
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('naucrate:words', { detail: { ...profile.terms } }));
  return true;
}
