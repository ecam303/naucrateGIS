// v0.9.19: library table rows in pop-ups (model key "A/12", shape attributes, child rows of linked tables).
import { readFileSync } from 'node:fs';
import { readTableFile } from '../app/js/tablelib.js';
import { suggestLinks } from '../app/js/localdb.js';
import { rowsForModelKey, rowsForProps, childRows, tableBlocksHTML } from '../app/js/tablerecord.js';
let ok = 0, bad = 0; const check = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const b = readFileSync(new URL('./data/tablelib/sample.xlsx', import.meta.url));
const [c, f] = await readTableFile({ name: 'sample.xlsx', arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) });
const tables = [{ ...c, id: 'tc', key: ['Trench', 'Context'] }, { ...f, id: 'tf', key: ['Find'] }], links = suggestLinks(tables);
check('model key A/12 finds the context row', rowsForModelKey(tables[0], 'A/12').join() === '0');
check('B/12 matches the row written 012, case ignored', rowsForModelKey(tables[0], 'b/12').join() === '2');
check('no match, wrong shape of key, or empty key give nothing', !rowsForModelKey(tables[0], 'A/99').length && !rowsForModelKey(tables[0], '12').length && !rowsForModelKey(tables[0], '').length);
check('shape attributes (names case-insensitive)', rowsForProps(tables[0], { trench: 'A', CONTEXT: 13 }).join() === '1' && !rowsForProps(tables[0], { Trench: 'A' }).length);
const kids = childRows(tables, links, tables[0], 0);
check('finds of context A/12 are listed as children', kids.length === 1 && kids[0].table.name === 'Finds' && kids[0].rows.join() === '0', JSON.stringify(kids.map(k => [k.table.name, k.rows])));
const html = tableBlocksHTML(tables, links, { modelKey: 'A/12' });
check('block shows the row, escapes text, lists children', html.includes('Levelling layer, &quot;compact&quot; &amp; small stones') && html.includes('Finds') && html.includes('F1'));
check('nothing for a key with no row', tableBlocksHTML(tables, links, { modelKey: 'Z/1' }) === '');
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
