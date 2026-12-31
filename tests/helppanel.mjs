// SPDX-License-Identifier: GPL-3.0-or-later
// The help panel's topics and search (app/js/helppanel.js).
import { TOPICS, findTopics } from '../app/js/helppanel.js';
import { readFileSync } from 'node:fs';
let pass = 0, fail = 0;
const check = (n, c, i = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i !== '' ? `  [${i}]` : '')); };
const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
const tabs = new Set([...html.matchAll(/class="tab[^"]*"[^>]*data-tab="([a-z]+)"|data-tab="([a-z]+)"[^>]*class="tab/g)].map(m => m[1] || m[2]));
check('every topic has a tab, a title, a place and a text', TOPICS.every(t => t.length === 4 && t.every(x => typeof x === 'string' && x.trim())));
check('every topic belongs to a tab that exists (or to all)', TOPICS.every(t => t[0] === 'any' || tabs.has(t[0])), TOPICS.filter(t => t[0] !== 'any' && !tabs.has(t[0])).map(t => t[0]).join());
check('titles are not repeated', new Set(TOPICS.map(t => t[1])).size === TOPICS.length);
check('no topic names one excavation (the program is for any site)', !TOPICS.some(t => /keros|ikaros|dhaskalio/i.test(t.join(' '))));
check('the texts are short (under 60 words)', TOPICS.every(t => t[3].split(/\s+/).length < 60));
check('without a search every topic is listed, the tab\'s own first', findTopics('', 'layout').length === TOPICS.length && findTopics('', 'layout')[0][0] === 'layout' && findTopics('', 'layout').findIndex(t => t[0] !== 'layout') === TOPICS.filter(t => t[0] === 'layout').length);
check('general topics come before other tabs\' topics', (() => { const l = findTopics('', 'query'), a = l.findIndex(t => t[0] === 'any'), b = l.findIndex(t => t[0] !== 'query' && t[0] !== 'any'); return a < b; })());
check('search: one word', findTopics('viewshed').some(t => t[1] === 'What can be seen from here') && findTopics('print')[0][1] === 'Make a map for print');
check('search: every word must be there, in any order, any case', findTopics('LAYER merge').length >= 1 && findTopics('merge zzz').length === 0);
check('search looks in the place too', findTopics('archive package').length === 1);
console.log(`${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
