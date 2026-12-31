// SPDX-License-Identifier: GPL-3.0-or-later
// Local grids in the project file: they round-trip through JSON, and an older project (no localGrids) opens with an empty list.
import { newProject, validate } from '../app/js/project.js';
import { newGrid, solveGrid, toWorld } from '../app/js/localgrid.js';
let ok = 0, bad = 0; const t = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const p = newProject('x'); t('new projects have an empty grid list', Array.isArray(p.localGrids) && p.localGrids.length === 0);
const old = JSON.parse(JSON.stringify(p)); delete old.localGrids;
t('an older project opens with no grids', validate(old).localGrids.length === 0);
const g = { ...newGrid('Trench P 2016'), units: 'cm', setup: 'shift', controls: [{ label: 'A', a: 0, o: 0, E: 500, N: 600 }] };
p.localGrids.push(g);
const back = validate(JSON.parse(JSON.stringify(p)));
t('a grid survives saving and opening', back.localGrids.length === 1 && back.localGrids[0].name === 'Trench P 2016' && back.localGrids[0].units === 'cm');
const w = toWorld(back.localGrids[0], { a: 250, o: 0, z: 100 });
t('a reopened grid still places points', Math.abs(w.E - 502.5) < 1e-9 && Math.abs(w.N - 600) < 1e-9 && solveGrid(back.localGrids[0]).ok);
const notplaced = { ...newGrid('Later'), controls: [] };
t('a grid with nothing linked saves and is "not placed"', !toWorld(validate(JSON.parse(JSON.stringify({ ...p, localGrids: [notplaced] }))).localGrids[0], { a: 1, o: 1 }).placed);
console.log(`${ok}/${ok + bad}`); process.exit(bad ? 1 : 0);
