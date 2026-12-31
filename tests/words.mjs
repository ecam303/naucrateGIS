// SPDX-License-Identifier: GPL-3.0-or-later
// Your own words (js/words.js, js/profile.js): the pure parts. Run: node tests/words.mjs
// The words for a context, the excavated part of one, and a find are chosen per project and kept in the project file.
import { pluralOf, checkWord, wordsFromForm, ownWords, WORDS } from '../app/js/words.js';
import { T, TW, setTerms, baseTerms, say, sayWordsText, WORD_KEYS } from '../app/js/profile.js';

let pass = 0, fail = 0;
const check = (name, ok, info = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info !== '' ? `  [${info}]` : ''}`); };
const throws = (fn) => { try { fn(); return ''; } catch (e) { return e.message; } };

// the plural guess
check('a plural is guessed: spit -> spits', pluralOf('spit') === 'spits');
check('entity -> entities, pass -> passes, ASU -> ASUs', pluralOf('entity') === 'entities' && pluralOf('pass') === 'passes' && pluralOf('ASU') === 'ASUs', [pluralOf('entity'), pluralOf('pass'), pluralOf('ASU')].join(' '));
check('nothing typed, nothing guessed', pluralOf('  ') === '');

// what counts as a word
check('a word may have spaces, a hyphen, an apostrophe, letters of any language', ['small find', 'sub-unit', "digger's lot", 'στρώμα', 'Fundstück'].every(w => checkWord(w) === ''));
check('signs, a leading digit and 31 letters are refused, with the reason', ['<b>x</b>', '2nd', 'x'.repeat(31), 'a;b'].every(w => checkWord(w) !== ''), checkWord('<b>x</b>'));

// the form
const f = wordsFromForm({ context: ' locus ', contexts: 'loci', unit: 'spit', units: '', find: '', finds: 'ignored' });
check('the form is tidied, a missing plural is guessed', f.context === 'locus' && f.contexts === 'loci' && f.unit === 'spit' && f.units === 'spits', JSON.stringify(f));
check('an empty word stays empty, and so does its plural', f.find === '' && f.finds === '');
check('a bad word in the form is said, not saved', /cannot be used/.test(throws(() => wordsFromForm({ context: 'a<b' }))) && /cannot be used/.test(throws(() => wordsFromForm({ find: 'find', finds: '1x' }))));

// what a project keeps: only what differs from the installation's words
const base = { unit: 'sub-unit', units: 'sub-units', context: 'context', contexts: 'contexts', find: 'find', finds: 'finds' };
check('a project keeps only the words that differ', JSON.stringify(ownWords({ context: 'locus', contexts: 'loci', unit: 'sub-unit', units: 'sub-units', find: '', finds: '' }, base)) === '{"context":"locus","contexts":"loci"}',
  JSON.stringify(ownWords({ context: 'locus', contexts: 'loci', unit: 'sub-unit', units: 'sub-units' }, base)));
check('the usual words give an empty list', JSON.stringify(ownWords(base, base)) === '{}');
check('the same word with another plural is kept', JSON.stringify(ownWords({ context: 'context', contexts: 'contexten' }, base)) === '{"context":"context","contexts":"contexten"}');
check('the form offers the five words the page can change', WORDS.map(w => w[0]).sort().join() === WORD_KEYS.map(w => w[0]).sort().join(), WORDS.map(w => w[0]).join());

// the words in use (no server here: the plain words)
check('the plain words', T.context === 'context' && T.Contexts === 'Contexts' && T.find === 'find' && T.aFind === 'a find' && T.unit === baseTerms.unit, [T.context, T.Contexts, T.aFind].join(' | '));
check('the second name is the same object', TW === T);
check('a start-up text with tokens is said in the words in use', say('Volumes of {contexts}: {aFind} per {unit}') === 'Volumes of contexts: a find per sub-unit', say('Volumes of {contexts}: {aFind} per {unit}'));
check('a text without tokens, and a thing that is no text, pass through', say('Trench') === 'Trench' && say(7) === 7 && say(undefined) === undefined);

let told = 0; globalThis.window = { dispatchEvent() { told++; } }; globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o.detail; } };
const changed = setTerms({ ...baseTerms, context: 'locus', contexts: 'loci', find: 'artefact', finds: 'artefacts' });
check('new words are in use at once, and the page is told', changed === true && told === 1 && T.context === 'locus' && T.contexts === 'loci' && T.Contexts === 'Loci', [T.context, T.contexts, T.Contexts].join(' '));
check('"an artefact", "An artefact", "a locus"', T.aFind === 'an artefact' && T.AFind === 'An artefact' && T.aContext === 'a locus', [T.aFind, T.AFind, T.aContext].join(' | '));
check('the sub-unit word is left as it was', T.unit === baseTerms.unit);
check('the same start-up text now reads differently', say('Volumes of {contexts}: {aFind} per {unit}') === 'Volumes of loci: an artefact per sub-unit', say('Volumes of {contexts}: {aFind} per {unit}'));
const answer = JSON.stringify({ label: '{word:Contexts}', title: ['{word:Find} {identifier}'], other: '{word:nothing}', n: 3 });
check('a label in an answer of the server is filled; a column name in braces and an unknown word are not', sayWordsText(answer) === '{"label":"Loci","title":["Artefact {identifier}"],"other":"{word:nothing}","n":3}', sayWordsText(answer));
check('the same words again change nothing and tell nobody', setTerms({ context: 'locus' }) === false && told === 1);
check('"an ASU" (a spelled-out abbreviation), "an excavation unit"', (setTerms({ unit: 'ASU', units: 'ASUs' }), T.aUnit === 'an ASU') && (setTerms({ unit: 'excavation unit', units: 'excavation units' }), T.aUnit === 'an excavation unit'));
check('back to the installation\'s words', setTerms({ ...baseTerms }) === true && T.context === 'context' && T.find === 'find' && T.unit === baseTerms.unit);
check('a bag and a bulk find: the plain words, and their own', T.bag === 'bag' && T.Bulks === 'Bulk finds' && T.aBulk === 'a bulk find' && say('{Bulks} per {bag}') === 'Bulk finds per bag'
  && (setTerms({ bag: 'lot', bags: 'lots', bulk: 'mass find', bulks: 'mass finds' }), say('{Bulks} per {bag}') === 'Mass finds per lot') && (setTerms({ ...baseTerms }), T.bag === 'bag'), say('{Bulks} per {bag}'));
check('the database word is untouched', T.database === 'the database', T.database);

console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
