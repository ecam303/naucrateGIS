// SPDX-License-Identifier: GPL-3.0-or-later
// The source register must keep up with the code. Fails when
//   * a program module (app/js/*.js, the *.py in the main folder) is not named in docs/SOURCES.md or THIRD_PARTY_NOTICES.md;
//   * a bundled file in app/vendor/ is not named in THIRD_PARTY_NOTICES.md;
//   * a well-known snippet (listed below) is used but its origin is not in docs/SOURCES.md.
// To fix a failure: add the module to a row of docs/SOURCES.md ("Original to this project" is a valid row), see docs/SOURCES.md §4.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rd = (p) => readFileSync(join(root, p), 'utf8');
const reg = rd('docs/SOURCES.md') + '\n' + rd('THIRD_PARTY_NOTICES.md');
let bad = 0; const fail = (m) => { bad++; console.log('FAIL ' + m); };

const mods = ['main.js', ...readdirSync(join(root, 'app/js')).filter(f => f.endsWith('.js')).map(f => f),
              ...readdirSync(root).filter(f => f.endsWith('.py'))];
// a module counts as registered when its file name appears (with or without the extension in a list such as `a.js`, `b.js`)
for (const f of mods) { const stem = f.replace(/\.(js|py)$/, ''); if (!new RegExp('[`/]' + stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\.js|\\.py)?[`( ]').test(reg) && !reg.includes('`' + f + '`')) fail(`module not in the source register: ${f}`); }

const vendor = readdirSync(join(root, 'app/vendor'), { recursive: true }).filter(f => /\.(js|mjs|wasm)$/.test(f));
for (const f of vendor) { const base = f.split(/[\\/]/).pop(); const dir = f.split(/[\\/]/).slice(0, -1).join('/'); if (!reg.includes(base) && !(dir && reg.includes('app/vendor/' + dir.split('/')[0] + '/'))) fail(`bundled file not in THIRD_PARTY_NOTICES.md: app/vendor/${f}`); }

const snippets = [
  [/0x6D2B79F5/i, /mulberry32/i, 'mulberry32 random generator'],
  [/0\.2316419/, /26\.2\.17/, 'normal curve polynomial (Abramowitz & Stegun)'],
  [/\(yi > y\) !== \(yj > y\)/, /PNPOLY/, 'point-in-polygon (PNPOLY)'],
  [/0xEDB88320/i, /CRC-32/, 'CRC-32 table'],
  [/0xC2B2AE35/i, /MurmurHash3/i, 'MurmurHash3 finalizer'],
];
// main.js is kept as parts in app/js/main/ (the server joins them): the parts are searched for snippets like any other file
const files = [...readdirSync(join(root, 'app/js')).filter(f => f.endsWith('.js')).map(f => 'app/js/' + f), ...readdirSync(join(root, 'app/js/main')).filter(f => f.endsWith('.js')).map(f => 'app/js/main/' + f), ...readdirSync(root).filter(f => f.endsWith('.py'))];
for (const [pat, cited, name] of snippets) { if (files.some(f => pat.test(rd(f))) && !cited.test(reg)) fail(`${name} is in the code but its origin is not in the register`); }

console.log(bad ? `${bad} problem(s)` : `ok: ${mods.length} modules, ${vendor.length} bundled files, ${snippets.length} known snippets checked`);
process.exit(bad ? 1 : 0);
