// SPDX-License-Identifier: GPL-3.0-or-later
// The guide (docs/guide/) stays whole: every tab of the program has a page, every link and picture resolves, and the
// plain set-up's guide names no project. Run by hand: node docs/guide/tools/check_guide.mjs
// (It lives beside the guide, not in tests/, so that a change to the guide stays a documents-only change on GitHub.)
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

// Button texts carry tokens for the words a project may choose ({Find} density, {Bulks}). The guide is written with
// the words a plain installation starts from (profile.js DEFAULTS.terms), so the tokens are filled with those.
const WORDS = { unit: 'sub-unit', units: 'sub-units', context: 'context', contexts: 'contexts', find: 'find', finds: 'finds', bag: 'bag', bags: 'bags', bulk: 'bulk find', bulks: 'bulk finds' };
const fillWords = (t) => t.replace(/\{([a-zA-Z]+)\}/g, (all, k) => { const w = WORDS[k.toLowerCase()]; return w === undefined ? all : (k[0] === k[0].toUpperCase() ? w[0].toUpperCase() + w.slice(1) : w); });


const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const dir = join(root, 'docs', 'guide');
let pass = 0, fail = 0;
const check = (name, ok, info = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? `  [${info}]` : ''}`); };

const pages = readdirSync(dir).filter(f => f.endsWith('.md'));
const text = Object.fromEntries(pages.map(f => [f, readFileSync(join(dir, f), 'utf8')]));
const home = text['README.md'] || '';
check('the guide has a home page', !!home);

// every tab of the program is named in the home page's table and has a page of its own
const html = readFileSync(join(root, 'app', 'index.html'), 'utf8');
const tabs = [...html.matchAll(/class="tab[^"]*"[^>]*data-tab="([a-z]+)"[^>]*>([^<]+)</g)].map(m => m[2].trim());
check('the tabs are read from index.html', tabs.length >= 10, String(tabs.length));
const missing = tabs.filter(t => !new RegExp(`\\|\\s*\\*\\*${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\*\\*\\s*\\|[^\\n]*\\]\\([a-z-]+\\.md\\)`).test(home));
check('every tab has a row with a page in the guide', missing.length === 0, missing.join(', '));

// every relative link and picture resolves
const broken = [];
for (const [f, s] of Object.entries(text)) {
  for (const m of s.matchAll(/\]\(([^)#\s]+)(#[^)]*)?\)/g)) {
    if (/^https?:/.test(m[1])) continue;
    if (!existsSync(normalize(join(dir, m[1])))) broken.push(`${f} -> ${m[1]}`);
  }
}
check('every link and picture in the guide resolves', broken.length === 0, broken.slice(0, 5).join('; '));

// every button of every tab is named on the page of its tab, so a new tool cannot be added without a line in the guide
const PAGE = { corr: 'correlations', micro: 'sections', annot: 'annotations', old: 'plan-studio', worklist: 'work-list' };
const plain = (t) => t.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').replace(/…$/, '').trim();
const unnamed = []; let nButtons = 0;
const strips = html.split(/<div class="rtab" data-tab="/).slice(1);
for (const strip of strips) {
  const tab = strip.slice(0, strip.indexOf('"')), page = text[`${PAGE[tab] || tab}.md`] || '';
  const end = strip.search(/<\/header>|<main|<div id="viewer|<aside/);
  for (const m of (end > 0 ? strip.slice(0, end) : strip).matchAll(/<button[^>]*>([^]*?)<\/button>/g)) {
    const label = plain(m[1]);
    if (!label || /\{database\}/i.test(label) || /hidden/.test(m[0].slice(0, m[0].indexOf('>'))) && /ik-/.test(m[0])) continue;   // the hosted copy's own buttons are not part of the plain set-up
    nButtons++;
    if (!page.includes(fillWords(label))) unnamed.push(`${tab}: ${label}`);
  }
}
check(`every button of every tab is named on its page (${nButtons} buttons)`, nButtons >= 40 && unnamed.length === 0, unnamed.slice(0, 8).join('; '));

// every tool of "Vector and raster tools" is named on the Analysis page
const toolBox = (html.match(/<select id="gt-tool"[^]*?<\/select>/) || [''])[0];
const tools = [...toolBox.matchAll(/<option[^>]*>([^<]+)</g)].map(m => plain(m[1]).replace(/ \(.*$/, '').replace(/^VAT: archaeological topography$/, 'VAT'));
const noTool = tools.filter(t => !(text['analysis.md'] || '').toLowerCase().includes(fillWords(t).toLowerCase()));
check(`every vector and raster tool is explained (${tools.length} tools)`, tools.length >= 25 && noTool.length === 0, noTool.join('; '));

// citations: every one points at an entry of the reference list, and every entry is cited by some page
const refs = text['references.md'] || '';
const anchors = new Set([...refs.matchAll(/<a id="([^"]+)"><\/a>/g)].map(m => m[1]));
const cited = new Set(), dangling = [];
for (const [f, s] of Object.entries(text)) for (const m of s.matchAll(/\]\(references\.md#([^)]+)\)/g)) { cited.add(m[1]); if (!anchors.has(m[1])) dangling.push(`${f} -> #${m[1]}`); }
check(`every citation points at an entry of the reference list (${cited.size} cited)`, anchors.size >= 40 && dangling.length === 0, dangling.slice(0, 5).join('; '));
const uncited = [...anchors].filter(a => !cited.has(a));
check('every entry of the reference list is cited by a page', uncited.length === 0, uncited.join(', '));
const pagesWithMethods = ['analysis', 'charts', 'correlations', 'landscape', 'symbology', 'edit', 'project', 'plan-studio', 'architecture'];
const noCite = pagesWithMethods.filter(p => !/\]\(references\.md#/.test(text[`${p}.md`] || ''));
check('every page that describes a method cites its sources', noCite.length === 0, noCite.join(', '));

// every picture in img/ is used, so none is left behind when a page changes
const used = new Set(Object.values(text).flatMap(s => [...s.matchAll(/\]\(img\/([^)]+)\)/g)].map(m => m[1])));
const unused = readdirSync(join(dir, 'img')).filter(f => f.endsWith('.png') && !used.has(f));
check('every picture in img/ is used by a page', unused.length === 0, unused.join(', '));

// the guide is for the plain set-up: it names no project
const named = pages.filter(f => /keros|ikaros|dhaskalio/i.test(text[f]));
check('no page of the guide names a project', named.length === 0, named.join(', '));

console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
