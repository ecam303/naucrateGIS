// SPDX-License-Identifier: GPL-3.0-or-later
// Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
//
// Your own words: what a project calls a context ("layer", "stratum", "locus"), the excavated part of one ("sub-unit",
// "spit", "pass"), a find ("artefact", "small find", "object"), a bag of finds ("lot", "basket") and a find collected
// in one ("bulk find", "mass find"). One small form, shown in three places (Settings,
// the New project box, Describe my tables), so the words can be chosen where a person first meets them.
//
// Where the words are kept: in the project file (project.words), so each project has its own and a colleague who
// opens the project reads the same words. Only the words that differ from the installation's are kept
// ({ context: 'locus', contexts: 'loci' }); a project without words uses [profile.terms] of config.toml.
// Nothing is sent to the server: the main page puts project.words in use when a project opens (profile.js setTerms).
//
// What the words change: the texts of the page (tabs, buttons, pop-ups, help, messages) and the labels of the starter
// tables. What they do not change: the names of columns and tables in your database, and the names of layers already in a
// project.
//
// The pure parts (wordsFromForm, pluralOf, checkWord, ownWords) have no page in them and are tested in Node
// (tests/words.mjs).

import { T, baseTerms, say } from './profile.js';

/** What can be given its own word: [key of the word, key of its plural, the question (with tokens), examples]. */
export const WORDS = [
  ['context', 'contexts', 'one deposit, cut or structure with its own number', 'context, layer, stratum, locus, feature'],
  ['unit', 'units', 'the part of {aContext} dug in one go', 'sub-unit, spit, pass, lot'],     // examples only: no project's own word here (the plain page names none)
  ['find', 'finds', 'one recorded find', 'find, artefact, small find, object'],
  ['bag', 'bags', 'a bag of finds collected together', 'bag, lot, basket, bucket'],
  ['bulk', 'bulks', '{aFind} collected in {aBag} with others, not recorded singly', 'bulk find, mass find, general find'],
];

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const tidy = s => String(s ?? '').trim().replace(/\s+/g, ' ');

/** A plural for a word typed without one: "spit" -> "spits". Only a guess to fill the second box; the user can type over it. */
export function pluralOf(word) {
  const w = tidy(word);
  if (!w) return '';
  if (/[^aeiou]y$/i.test(w)) return `${w.slice(0, -1)}ies`;        // "entity" -> "entities"
  if (/(s|x|z|ch|sh)$/i.test(w)) return `${w}es`;                  // "locus" is beyond a rule: type "loci"
  return `${w}s`;                                                    // also for an abbreviation: "ASU" -> "ASUs"
}

/** Why a word cannot be used, or '' when it can. A word is letters (of any language), with spaces, apostrophes and
 *  hyphens inside, 30 at most: it is written into texts, tool tips and layer names, so no digits first and no signs. */
export function checkWord(word) {
  const w = tidy(word);
  if (!w) return '';
  if (w.length > 30) return `"${w.slice(0, 30)}…" is too long: 30 letters at most.`;
  if (!/^\p{L}[\p{L}\p{M}\p{N} '’-]*$/u.test(w)) return `"${w}" cannot be used: a word starts with a letter and has only letters, spaces, apostrophes and hyphens.`;
  return '';
}

/** The words of a form, tidied: { context, contexts, unit, units, find, finds }. An empty word stays empty ("the usual
 *  word"); a word with no plural gets one. Throws an Error that says which word is wrong. */
export function wordsFromForm(values) {
  const out = {};
  for (const [one, many] of WORDS) {
    const w = tidy(values?.[one]), p = tidy(values?.[many]);
    const bad = checkWord(w) || checkWord(p);
    if (bad) throw new Error(bad);
    out[one] = w;
    out[many] = w ? (p || pluralOf(w)) : '';
  }
  return out;
}

/** What a project keeps: only the words that differ from the installation's (base). {} when all are the usual ones. */
export function ownWords(words, base = baseTerms) {
  const own = {};
  for (const [one, many] of WORDS) {
    const w = tidy(words?.[one]);
    if (!w) continue;
    const p = tidy(words?.[many]) || pluralOf(w);
    if (w === base[one] && p === (base[many] || pluralOf(base[one]))) continue;
    own[one] = w; own[many] = p;
  }
  return own;
}

/** The form: a question and two boxes for each word. id: a prefix for its element ids (three forms can be on the page). */
export function wordsFormHTML(id) {
  return `<div class="words-form" id="${id}">${WORDS.map(([one, many]) => `
    <div class="small" id="${id}-q-${one}"></div>
    <div class="row words-row">
      <label class="small">One <input id="${id}-${one}" maxlength="30" autocomplete="off" spellcheck="false" size="14"></label>
      <label class="small">Several <input id="${id}-${many}" maxlength="30" autocomplete="off" spellcheck="false" size="14"></label>
    </div>`).join('')}
    <div class="muted small" id="${id}-note"></div></div>`;
}

/** Put the words in use into the form's boxes (and write the questions in them: "the part of a locus dug in one go"). */
export function fillWordsForm(id) {
  const box = document.getElementById(id);
  if (!box) return;
  for (const [one, many, what, examples] of WORDS) {
    const a = document.getElementById(`${id}-${one}`), b = document.getElementById(`${id}-${many}`);
    document.getElementById(`${id}-q-${one}`).innerHTML = `What do you call ${esc(say(what))}? <span class="muted">(${esc(examples)})</span>`;
    a.value = T[one]; b.value = T[many];
    a.oninput = () => { if (!b.dataset.typed) b.value = pluralOf(a.value); };      // the plural follows until it is typed over
    b.oninput = () => { b.dataset.typed = '1'; };
    delete b.dataset.typed;
  }
  const note = document.getElementById(`${id}-note`);
  if (note) note.textContent = 'Kept in the project file, so everyone who opens this project reads the same words. Leave a box empty for the usual word. Your database is not changed.';
}

/** The words typed into the form, as a project keeps them (see ownWords). Throws an Error naming a word that cannot be used. */
export function readWordsForm(id) {
  const values = {};
  for (const [one, many] of WORDS) { values[one] = document.getElementById(`${id}-${one}`)?.value; values[many] = document.getElementById(`${id}-${many}`)?.value; }
  return ownWords(wordsFromForm(values));
}
