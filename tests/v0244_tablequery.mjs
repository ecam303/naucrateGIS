// v0.9.19: queries on library tables (conditions, AND/OR, model keys).
import { testCondition, testConditions, tableRowsMatching, modelKeysFor } from '../app/js/tablequery.js';
let ok = 0, bad = 0; const check = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const T = { id: 't', name: 'Sheet', key: ['Trench', 'Context'], columns: ['Trench', 'Context', 'Phase', 'Depth', 'Note'].map(name => ({ name, type: 'text' })),
  rows: [['P', '11', 'Phase 2', '0.4', 'hearth'], ['P', '012', 'Phase 1', '1.25', ''], ['Q', '5', 'Phase 2', '10', 'wall'], ['P', '13', '', '', 'x']] };
const rows = (conds) => tableRowsMatching(T, conds).join();
check('= is text, case and zeros ignored', rows([{ field: 'Context', op: '=', value: '12' }]) === '1' && rows([{ field: 'Phase', op: '=', value: 'phase 2' }]) === '0,2');
check('numbers compare as numbers (10 > 1.25)', rows([{ field: 'Depth', op: '>', value: '1' }]) === '1,2' && rows([{ field: 'Depth', op: '<=', value: '0.4' }]) === '0');
check('contains, in', rows([{ field: 'Note', op: 'contains', value: 'ear' }]) === '0' && rows([{ field: 'Trench', op: 'in', value: 'Q, Z' }]) === '2');
check('is null / not null treat empty cells as null', rows([{ field: 'Phase', op: 'is null' }]) === '3' && rows([{ field: 'Note', op: 'not null' }]) === '0,2,3');
check('AND before OR, as in SQL', rows([{ field: 'Trench', op: '=', value: 'P' }, { join: 'and', field: 'Phase', op: '=', value: 'Phase 1' }, { join: 'or', field: 'Trench', op: '=', value: 'Q' }]) === '1,2');
check('no conditions = every row', rows([]) === '0,1,2,3');
let e = ''; try { rows([{ field: 'Nope', op: '=', value: '1' }]); } catch (x) { e = x.message; } check('unknown column is explained', /no column "Nope"/.test(e));
const keys = modelKeysFor(T, tableRowsMatching(T, [{ field: 'Phase', op: '=', value: 'Phase 2' }]), ['P/11', 'p/12', 'Q/5', 'Q/6', 'P']);
check('model keys of matching rows (012 = 12, case ignored, wrong shape skipped)', [...keys].sort().join() === 'P/11,Q/5', [...keys].join());
const k2 = modelKeysFor(T, [1], ['P/12', 'P/11']); check('012 row finds model P/12', [...k2].join() === 'P/12');
let e2 = ''; try { modelKeysFor({ ...T, key: [] }, [0], []); } catch (x) { e2 = x.message; } check('a table without a key is explained', /key column/.test(e2));
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
