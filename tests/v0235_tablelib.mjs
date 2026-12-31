// v0.9.19: Table library readers (app/js/tablelib.js): CSV (quotes, line breaks, Greek encoding), Excel (sheets, dates), DBF, FileMaker XML, keys.
import { readFileSync } from 'node:fs';
import { readTableFile, normKey, guessType } from '../app/js/tablelib.js';
let ok = 0, bad = 0;
const check = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const file = (n) => { const b = readFileSync(new URL('./data/tablelib/' + n, import.meta.url)); return { name: n, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; };
let [t] = await readTableFile(file('plain.csv'));
check('CSV: header and columns', t.columns.map(c => c.name).join() === 'Trench,Context,Note', t.columns.map(c => c.name).join());
check('CSV: quoted line break and doubled quotes kept, empty row dropped', t.rows.length === 2 && t.rows[0][2] === 'line one\nline two' && t.rows[1][2] === 'say "hi", ok', JSON.stringify(t.rows));
[t] = await readTableFile(file('greek.csv'));
check('CSV: Greek Windows-1253 text and semicolon delimiter', t.columns[0].name === 'Θέση' && t.rows[0][1] === 'Στρώμα εξομάλυνσης' && t.rows[1][1] === 'Γέμισμα; με όστρακα', JSON.stringify(t.rows));
check('CSV: leading zero kept as text ("013"), type text', t.rows[1][2] === '013' && t.columns[2].type === 'text', t.columns[2].type);
const sheets = await readTableFile(file('sample.xlsx'));
check('Excel: one table per sheet, named', sheets.map(s => s.name).join() === 'Contexts,Finds', sheets.map(s => s.name).join());
const c = sheets[0];
check('Excel: header, blank row dropped, 3 data rows', c.columns.map(x => x.name).join() === 'Trench,Context,Description,Opened,Depth' && c.rows.length === 3, JSON.stringify(c.rows.length));
check('Excel: dates come out as ISO dates', c.rows[0][3] === '2018-07-03' && c.columns[3].type === 'date', c.rows[0][3]);
check('Excel: numbers, text with quotes and ampersand, Greek', c.rows[0][1] === '12' && c.rows[0][4] === '0.25' && c.rows[0][2].includes('"compact" & small') && c.rows[2][2].includes('ΚΕΡΟΣ'), JSON.stringify(c.rows[0]));
check('Excel: text "012" kept as 012', c.rows[2][1] === '012', c.rows[2][1]);
[t] = await readTableFile(file('sample.dbf'));
check('DBF: fields, deleted record skipped, date and number', t.columns.map(x => x.name).join() === 'ID,W,D' && t.rows.length === 2 && t.rows[0][0] === 'A12' && t.rows[0][1] === '1.50' && t.rows[0][2] === '2018-07-03' && t.rows[1][2] === '', JSON.stringify(t.rows));
[t] = await readTableFile(file('fm.xml'));
check('FileMaker XML: fields and rows, entities decoded', t.columns.map(x => x.name).join() === 'FindNo,Notes' && t.rows.length === 2 && t.rows[0][1] === 'Rim & handle', JSON.stringify(t.rows));
check('keys: 012 = 12 = 12.0 = " 12 "', ['012', '12', '12.0', ' 12 ', 12].every(v => normKey(v) === '12') && normKey('A/12') === 'a/12' && normKey('B') === 'b');
check('types', guessType(['1', '2']) === 'integer' && guessType(['1.5', '2']) === 'number' && guessType(['2018-01-02']) === 'date' && guessType(['a']) === 'text' && guessType(['007']) === 'text');
let msgs = [];
for (const n of ['x.accdb', 'x.fmp12', 'x.xls']) { try { await readTableFile({ name: n, arrayBuffer: async () => new ArrayBuffer(4) }); } catch (e) { msgs.push(e.message); } }
check('a file named .accdb that is not a database, FileMaker and old Excel each give a clear way forward', msgs.length === 3 && /Export/.test(msgs[0]) && /Save\/Send Records/.test(msgs[1]) && /\.xlsx/.test(msgs[2]), msgs.join(' | ').slice(0, 120));
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
