// SPDX-License-Identifier: GPL-3.0-or-later
// Linked data: several tables, column guessing, context matching with near misses, merging, table-to-table links.
import { tableFromRows } from '../app/js/tablelib.js';
import { guessRoles, splitContext, checkLink, describeCheck, recordsOfKind, tableLinks, setLink, overview, missingRoles } from '../app/js/datalinks.js';
let bad = 0; const ok = (n, c, i = '') => { if (!c) bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const T = (id, name, rows) => ({ id, ...tableFromRows(rows, name, name + '.csv') });
const contexts = [{ uuid: 'u61', trench: 'P', identifier: '61', model_key: 'P/61' }, { uuid: 'u62', trench: 'P', identifier: '62' }, { uuid: 'u7', trench: 'C', identifier: '7' }, { uuid: 'u61c', trench: 'C', identifier: '61' }];

ok('splits "P 61", "P/61", "P_61", "P-061", "P61"', ['P 61', 'P/61', 'P_61', 'P-061', 'P61'].every(s => { const r = splitContext(s); return r.trench === 'P' && r.number === '61'; }));
ok('a bare number has no trench', splitContext('61').trench === '' && splitContext('61').number === '61');
ok('a long word is not read as a trench', splitContext('Fill 12').trench === '');

const samples = T('t1', 'samples', [['Sample No.', 'Context', 'Easting', 'Northing', 'Height', 'Analyst'], ['MM1', 'P 61', '100.5', '200,25', '10', 'AB'], ['MM2', 'P/62', '', '', '', 'AB'], ['MM3', 'P 99', '', '', '', 'CD'], ['MM4', '7', '', '', '', 'CD'], ['MM5', '61', '', '', '', 'CD'], ['MM6', '', '', '', '', '']]);
const g = guessRoles(samples, 'sample');
ok('guesses name, context, E, N, Z from usual headings', g.name === 'Sample No.' && g.context === 'Context' && g.e === 'Easting' && g.n === 'Northing' && g.z === 'Height', JSON.stringify(g));
ok('a column is used for one role only', new Set(Object.values(g)).size === Object.values(g).length);
ok('a required role missing is reported', missingRoles('sample', {}).length === 1 && missingRoles('sample', g).length === 0);

const chk = checkLink(samples, 'sample', g, contexts);
ok('matches by trench + number, with "/" or a space', chk.matched === 3, JSON.stringify({ m: chk.matched, u: chk.unmatched.length }));
ok('a number found in ONE trench is used without a trench (7 -> C)', chk.unmatched.every(u => u.text !== 'C/7'));
ok('a number in several trenches is ambiguous, not guessed (61)', chk.ambiguous === 1 && chk.unmatched.some(u => u.row === 4 && u.how === 'no trench'));
ok('a context that does not exist is kept and listed', chk.unmatched.some(u => u.row === 2 && u.how === 'none'));
ok('near misses are offered (P 99: nothing close; 61: both trenches)', (chk.unmatched.find(u => u.row === 4).near || []).length >= 1);
ok('a row with no context is counted, not an error', chk.noContext === 1);
ok('the sentence says what happened', /3 matched/.test(describeCheck(chk, 'samples')) && /did not/.test(describeCheck(chk, 'samples')));
ok('with no contexts at all it still works and says so', /no contexts to match/.test(describeCheck(checkLink(samples, 'sample', g, []), 'samples')));

// a second table of the same kind: merged
const more = T('t2', 'thin sections 2025', [['ID', 'Trench', 'Context'], ['TS1', 'P', '62'], ['TS2', 'C', '7']]);
const project = { tables: [samples, more], links: [] };
setLink(project, { tableId: 't1', kind: 'sample', map: g });
setLink(project, { tableId: 't2', kind: 'sample', map: guessRoles(more, 'sample') });
const recs = recordsOfKind(project, 'sample', contexts);
ok('all tables of one kind are merged and no row is dropped', recs.length === 6 + 2, String(recs.length));
ok('each record says which table it came from', recs[0].from === 'samples' && recs[6].from === 'thin sections 2025');
ok('the context is attached to a matched row, in the shape the tabs use', recs[0].context?.model_key === 'P/61' && recs[0].matched && recs[6].context.identifier === '62');
ok('position and unused columns come through (comma decimals read)', recs[0].at[0] === 100.5 && recs[0].at[1] === 200.25 && recs[0].fields.Analyst === 'AB');
ok('the same table can be linked again as another kind without duplicating the first link', (setLink(project, { tableId: 't1', kind: 'object', map: { name: 'Sample No.' } }), project.links.length === 3) && (setLink(project, { tableId: 't1', kind: 'sample', map: g }), project.links.length === 3));
ok('an unlinked kind gives nothing', recordsOfKind(project, 'find', contexts).length === 0);

// table to table
const results = T('t3', 'results', [['Sample No.', 'Clay %'], ['MM1', '40'], ['MM2', '35']]);
project.tables.push(results);
setLink(project, { tableId: 't3', kind: 'other', map: {}, parent: { tableId: 't1', cols: ['Sample No.'], key: ['Sample No.'] } });
const tl = tableLinks(project, [{ child: 't2', parent: 't1', cols: ['x'] }]);
ok('a confirmed table link comes first and is marked confirmed', tl[0].confirmed && tl[0].child === 't3' && tl[0].parent === 't1');
ok('suggested links are added after, not duplicated', tl.length === 2 && !tl[1].confirmed);
ok('the overview lists every link with its parent', overview(project).length === 4 && overview(project).some(o => /samples/.test(o.parent)));

// finds counted by context: a linked table as a source for Bulk finds, Charts and the Lasso
{
  const { findSources, findRows } = await import('../app/js/datalinks.js');
  const pots = T('t9', 'pottery counts', [['Trench', 'Context', 'Fabric', 'Shape', 'Sherds', 'Weight g', 'Note'],
    ['P', '61', 'Marble ware', 'bowl', '12', '340,5', 'a'], ['P', '61', 'Talc ware', 'jar', '3', '80', ''], ['P', '061', 'Marble ware', 'jar', '5', '100', 'b'],
    ['C', '7', 'Marble ware', 'bowl', '2', '', ''], ['P', '999', 'Talc ware', 'bowl', '4', '10', '']]);
  const pr = { tables: [pots], links: [] };
  setLink(pr, { tableId: 't9', kind: 'find', map: guessRoles(pots, 'find') });
  const fs = findSources(pr, contexts);
  ok('one source per linked finds table, with its name and how many rows found a context', fs.length === 1 && fs[0].name === 'pottery counts' && fs[0].total === 5 && fs[0].matched === 4, JSON.stringify([fs[0]?.total, fs[0]?.matched]));
  ok('the roles give the category, count and weight columns', fs[0].category === 'Fabric' && fs[0].count === 'Sherds' && fs[0].weight === 'Weight g', JSON.stringify([fs[0].category, fs[0].count, fs[0].weight]));
  ok('number columns and columns worth splitting by are told apart (trench and context are neither)', fs[0].numeric.includes('Sherds') && fs[0].numeric.includes('Weight g') && fs[0].textCols.includes('Shape') && !fs[0].textCols.includes('Context') && !fs[0].numeric.includes('Context'), JSON.stringify([fs[0].numeric, fs[0].textCols]));
  const u61 = contexts.find(c => c.trench === 'P' && String(c.identifier) === '61').uuid.toLowerCase();
  ok('a row carries the uuid of its context ("061" = 61); a context that does not exist is kept without one', fs[0].rows[2].link === u61 && fs[0].rows[4].link === null);
  const byFab = findRows(fs[0], 'sum:Sherds', 'Fabric');
  ok('sum of a column per context and kind (P/61: 17 Marble ware, 3 Talc ware)', byFab.find(r => r.link === u61 && r.category === 'Marble ware').value === 17 && byFab.find(r => r.link === u61 && r.category === 'Talc ware').value === 3, JSON.stringify(byFab));
  ok('comma decimals are read; an empty cell is left out of a sum', Math.abs(findRows(fs[0], 'sum:Weight g', '').find(r => r.link === u61).value - 520.5) < 1e-9 && findRows(fs[0], 'sum:Weight g', '').filter(r => r.link !== u61 && r.link).every(r => r.value !== undefined));
  ok('count = one per row', findRows(fs[0], 'count', '').find(r => r.link === u61).value === 3);
  const two = findRows(fs[0], 'count', 'Fabric|Shape', '~');
  ok('two columns give a joined category, as the database does for a cross-table', two.some(r => r.category === 'Marble ware~bowl' && r.link === u61 && r.value === 1) && two.some(r => r.category === 'Marble ware~jar'));
  ok('rows with no context are still counted (under no link), so nothing disappears', findRows(fs[0], 'sum:Sherds', '').find(r => r.link === null).value === 4);
  ok('a table that is not linked as finds gives no source', findSources({ tables: [pots], links: [] }, contexts).length === 0);
}
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
