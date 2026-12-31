// v0.9.19: joining a library table to a shapes layer keeps every shape and every row.
import { readFileSync } from 'node:fs';
import { readTableFile } from '../app/js/tablelib.js';
import { planJoin, applyJoin } from '../app/js/tablejoin.js';
let ok = 0, bad = 0; const check = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const b = readFileSync(new URL('./data/tablelib/sample.xlsx', import.meta.url));
const [ctx] = await readTableFile({ name: 'sample.xlsx', arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) });
// layer: A/12, A/13, B/12 (matches "012"), A/99 (no row), blank key
const mk = (t, c) => ({ properties: { Trench: t, Ctx: c }, geometry: { type: 'Point', coordinates: [0, 0] } });
const feats = [mk('A', 12), mk('A', '13'), mk('b', 12), mk('A', 99), mk('', '')];
const plan = planJoin(feats, ['Trench', 'Ctx'], ctx, ['Trench', 'Context']);
check('matches by trench + context, "012" = 12 and case ignored', plan.match.join() === '0,1,2,-1,-1', plan.match.join());
check('unmatched shape and blank-key shape are reported, not dropped', plan.unmatchedFeatures.join() === '3,4' && plan.noKey.join() === '4' && feats.length === 5);
check('table rows with no shape listed', plan.unmatchedRows.length === 0 && plan.matched === 3, JSON.stringify(plan.unmatchedRows));
const r = applyJoin(feats, ctx, plan, ['Trench', 'Ctx']);
check('new fields added (key columns not repeated)', r.added.join() === 'Description,Opened,Depth', r.added.join());
check('values copied, numbers as numbers, unmatched empty', feats[0].properties.Depth === 0.25 && feats[0].properties.Opened === '2018-07-03' && feats[3].properties.Description === null && feats[2].properties.Depth === null);
const plan2 = planJoin([mk('A', 12)], ['Trench', 'Ctx'], { ...ctx, rows: [...ctx.rows, ['A', '12', 'dup', '', '']] }, ['Trench', 'Context']);
check('repeated key: first row used, repeat counted', plan2.dupRows.length === 1 && plan2.match[0] === 0);
const r2 = applyJoin(feats, ctx, planJoin(feats, ['Trench', 'Ctx'], ctx, ['Trench', 'Context']), ['Trench', 'Ctx', 'Description']);
check('name clash gets a new name, nothing overwritten', r2.added[0] !== 'Description' && r2.added[0].startsWith('Description'), r2.added.join());
let e = ''; try { planJoin(feats, ['Trench'], ctx, ['Trench', 'Context']); } catch (x) { e = x.message; }
check('key lists of different length refused', /same number/.test(e));
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
