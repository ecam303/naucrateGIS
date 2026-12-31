// SPDX-License-Identifier: GPL-3.0-or-later
// Microsoft Access databases as tables of the library (app/js/accessdb.js): values, relationships, and saved queries
// that are run only when every part of them is understood. The small database is tests/fixtures/access/types.accdb
// (from the test data of the Jackcess project, by way of mdb-reader). The queries and relationships are written out
// here in the form Access stores them (rows of MSysQueries and MSysRelationships), with made-up tables.
import { readFileSync } from 'node:fs';
import { cellText, accessTable, relationships, describeRelationships, columnRef, parseTest, parseTests, readQueries, runQuery, runQueries, openAccess, readAccess } from '../app/js/accessdb.js';
import { tableFromRows } from '../app/js/tablelib.js';
let pass = 0, fail = 0;
const check = (n, c, i = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };

// ---- values ---------------------------------------------------------------------------------------------------
check('nothing is an empty cell', cellText(null) === '' && cellText(undefined) === '');
check('a date with no time is YYYY-MM-DD', cellText(new Date(Date.UTC(1981, 11, 12))) === '1981-12-12');
check('a date with a time keeps it', cellText(new Date(Date.UTC(2008, 5, 3, 14, 5, 9))) === '2008-06-03 14:05:09');
check('a time with no date (Access\'s day zero) is a clock time', cellText(new Date(Date.UTC(1899, 11, 30, 9, 30, 0))) === '09:30:00');
check('yes / no as in Excel', cellText(true) === 'TRUE' && cellText(false) === 'FALSE');
check('a Single shows the digits that were typed, not the ones its 4 bytes add', cellText(Math.fround(10645.2), 'float') === '10645.2' && cellText(Math.fround(0.1), 'float') === '0.1' && cellText(0.1, 'double') === '0.1');
check('whole numbers, big numbers, text, bytes', cellText(42) === '42' && cellText(12345678901234567890n) === '12345678901234567890' && cellText(' a ') === ' a ' && cellText(new Uint8Array(3)) === '');
const at = accessTable('finds', [{ name: 'id', type: 'long' }, { name: 'photo', type: 'ole' }, { name: 'found', type: 'datetime' }, { name: 'files', type: 'complex' }],
  [{ id: 1, photo: new Uint8Array(4), found: new Date(Date.UTC(2007, 6, 1)), files: 3 }, { id: 2, photo: null, found: null, files: 0 }], 'db.accdb › finds');
check('a table becomes a library table; columns of pictures and files are left out and named', at.table.columns.map((c) => `${c.name}:${c.type}`).join() === 'id:integer,found:date' && at.table.rows.length === 2 && at.skipped.join() === 'photo,files' && at.table.source === 'db.accdb › finds');

// ---- relationships --------------------------------------------------------------------------------------------
const REL = [
  { szRelationship: 'contextfinds', szObject: 'finds', szColumn: 'layer', szReferencedObject: 'context', szReferencedColumn: 'layer', icolumn: 1, grbit: 0 },
  { szRelationship: 'contextfinds', szObject: 'finds', szColumn: 'trench', szReferencedObject: 'context', szReferencedColumn: 'trench', icolumn: 0, grbit: 0 },
  { szRelationship: 'findsbeads', szObject: 'beads', szColumn: 'SF', szReferencedObject: 'finds', szReferencedColumn: 'id', icolumn: 0, grbit: 2 },
  { szRelationship: 'sys', szObject: 'MSysNavPaneGroups', szColumn: 'a', szReferencedObject: 'MSysNavPaneGroupCategories', szReferencedColumn: 'b', icolumn: 0, grbit: 0 },
];
const rels = relationships(REL);
check('a link on two columns is one link, its columns in Access\'s order; Access\'s own tables are left out', rels.length === 2 && rels[0].from === 'finds' && rels[0].fromCols.join() === 'trench,layer' && rels[0].toCols.join() === 'trench,layer');
check('a link that Access does not enforce is marked', rels[0].enforced === true && rels[1].enforced === false);
check('the links in words', describeRelationships(rels) === 'Links between the tables, as drawn in Access: finds → context (by trench + layer); beads → finds (by SF = id).', describeRelationships(rels));
check('no links, no words', describeRelationships([]) === '' && relationships(null).length === 0);

// ---- reading an expression ------------------------------------------------------------------------------------
check('column names in every spelling Access writes', ['[special finds].[find number]', '[special finds].description', 'finds.id', '[2006-8 db]![SF #]', 'finds.*'].map((t) => { const r = columnRef(t); return r && `${r.table}|${r.column}`; }).join(';') === 'special finds|find number;special finds|description;finds|id;2006-8 db|SF #;finds|*');
check('what is not a column is not taken for one', [columnRef('Left([a].[b],2)'), columnRef('[a].[b] & "x"'), columnRef('3'), columnRef('[Enter a trench]')].every((x) => x === null));
check('Is Null and Is Not Null, through Access\'s brackets', parseTest('((([stone discs].description) Is Not Null))').op === 'notnull' && parseTest('(([finds].[id]) Is Null)').op === 'null');
check('a column and a number, a column and a text', parseTest('(([finds].[id])>=100)').value === 100 && parseTest('(([finds].[id])>=100)').number === true && parseTest('(([finds].trench)="A1")').value === 'A1' && parseTest('[finds].note=\'it\'\'s\'').value === "it's");
check('two columns being equal', parseTest('((([finds].[id])=[old db]![SF #]))').op === 'eqcol');
check('a list joined by AND', parseTests('(((finds.trench)="A1") AND ((finds.id)>10) AND ((finds.note) Is Not Null))').length === 3 && parseTests('').length === 0);
check('what is not understood is refused, not guessed: OR, Like, a function, a date, a parameter, two columns unequal',
  [parseTests('((finds.trench)="A1") OR ((finds.trench)="A2")'), parseTests('((finds.note) Like "*bowl*")'), parseTests('((Year([finds].[found]))=2007)'), parseTests('((finds.found)>#1/1/2007#)'), parseTests('((finds.trench)=[Which trench?])'), parseTests('(finds.a)<(finds.b)')].every((x) => x === null));
check('a text holding the word "and", or a bracket, is not split', parseTests('((finds.note)="salt and pepper (two)")').length === 1 && parseTests('((finds.note)="salt and pepper (two)")')[0].value === 'salt and pepper (two)');

// ---- queries as Access stores them ------------------------------------------------------------------------------
const OBJ = [{ Id: 1, Name: 'finds', Type: 1 }, { Id: 10, Name: 'described', Type: 5 }, { Id: 11, Name: 'finds with old numbers', Type: 5 }, { Id: 12, Name: 'old without a find', Type: 5 },
  { Id: 13, Name: 'count by trench', Type: 5 }, { Id: 14, Name: 'make a copy', Type: 5 }, { Id: 15, Name: '~sq_fform', Type: 5 }, { Id: 16, Name: 'ask', Type: 5 }, { Id: 17, Name: 'calculated', Type: 5 },
  { Id: 18, Name: 'everything sorted', Type: 5 }, { Id: 19, Name: 'in context', Type: 5 }, { Id: 20, Name: 'stale', Type: 5 }, { Id: 21, Name: 'cross', Type: 5 }, { Id: 22, Name: 'distinct trenches', Type: 5 }];
const part = (ObjectId, Attribute, o = {}) => ({ ObjectId, Attribute, Name1: null, Name2: null, Expression: null, Flag: null, ...o });
const sel = (id, ...rows) => [part(id, 0, { Flag: 0 }), part(id, 1, { Flag: 1 }), part(id, 3, { Flag: 0 }), ...rows, part(id, 255)];
const PARTS = [
  ...sel(10, part(10, 5, { Name1: 'finds' }), part(10, 6, { Expression: '[finds].[id]', Flag: 0 }), part(10, 6, { Expression: '[finds].note', Flag: 0 }), part(10, 8, { Expression: '((([finds].note) Is Not Null))' })),
  ...sel(11, part(11, 5, { Name1: 'finds' }), part(11, 5, { Name1: 'old db' }), part(11, 6, { Expression: '[finds].[id]' }), part(11, 6, { Expression: '[old db].East' }), part(11, 6, { Expression: '[old db].[Temp OD]', Name1: 'height' }),
    part(11, 7, { Name1: 'finds', Name2: 'old db', Expression: '[finds].[id] = [old db].[SF #]', Flag: 2 })),
  ...sel(12, part(12, 5, { Name1: 'old db' }), part(12, 5, { Name1: 'finds' }), part(12, 6, { Expression: '[old db].[SF #]' }),
    part(12, 7, { Name1: 'old db', Name2: 'finds', Expression: '[old db].[SF #] = [finds].[id]', Flag: 2 }), part(12, 8, { Expression: '((([finds].[id]) Is Null))' })),
  ...sel(13, part(13, 5, { Name1: 'finds' }), part(13, 6, { Expression: '[finds].trench' }), part(13, 6, { Expression: 'Count([finds].[id])', Name1: 'n' }), part(13, 9, { Expression: '[finds].trench' })),
  part(14, 0), part(14, 1, { Flag: 2, Name1: 'copy' }), part(14, 5, { Name1: 'finds' }), part(14, 6, { Expression: '[finds].[id]' }), part(14, 255),
  ...sel(15, part(15, 5, { Name1: 'finds' }), part(15, 6, { Expression: '[finds].[id]' })),
  ...sel(16, part(16, 2, { Name1: '[Which trench?]', Flag: 10 }), part(16, 5, { Name1: 'finds' }), part(16, 6, { Expression: '[finds].[id]' }), part(16, 8, { Expression: '(([finds].trench)=[Which trench?])' })),
  ...sel(17, part(17, 5, { Name1: 'finds' }), part(17, 6, { Expression: '[finds].[id] & "-" & [finds].trench', Name1: 'label' })),
  part(18, 0), part(18, 1, { Flag: 1 }), part(18, 3, { Flag: 1 }), part(18, 5, { Name1: 'finds' }), part(18, 11, { Expression: '[finds].[id]', Name1: 'D' }), part(18, 255),
  ...sel(19, part(19, 5, { Name1: 'finds', Name2: 'f' }), part(19, 5, { Name1: 'context', Name2: 'c' }), part(19, 6, { Expression: 'f.id' }), part(19, 6, { Expression: 'c.phase' }),
    part(19, 7, { Name1: 'f', Name2: 'c', Expression: '(f.trench = c.trench) AND (f.layer = c.layer)', Flag: 1 }), part(19, 8, { Expression: '((f.id)>=2)' })),
  ...sel(20, part(20, 5, { Name1: 'finds' }), part(20, 6, { Expression: '[finds].description' })),
  ...sel(21, part(21, 5, { Name1: 'finds' }), part(21, 5, { Name1: 'context' }), part(21, 6, { Expression: '[finds].[id]' }), part(21, 6, { Expression: '[context].phase' })),
  part(22, 0), part(22, 1, { Flag: 1 }), part(22, 3, { Flag: 2 }), part(22, 5, { Name1: 'finds' }), part(22, 6, { Expression: '[finds].trench' }), part(22, 255),
];
const Q = readQueries(OBJ, PARTS), q = (n) => Q.find((x) => x.name === n);
check('the queries of the file are listed; the ones Access makes for its forms are not', Q.length === 12 && !q('~sq_fform'));
check('plain selections and joins can be run', ['described', 'finds with old numbers', 'old without a find', 'everything sorted', 'in context', 'distinct trenches'].every((n) => q(n).why === ''), Q.filter((x) => x.why).map((x) => x.name).join());
check('totals, a make-table query, a parameter and a calculated column are each refused, with the reason',
  /groups rows/.test(q('count by trench').why) && /make-table/.test(q('make a copy').why) && /parameter/.test(q('ask').why) && /calculated/.test(q('calculated').why), [q('count by trench').why, q('make a copy').why, q('ask').why, q('calculated').why].join(' | '));

const T = {
  finds: tableFromRows([['id', 'trench', 'layer', 'note'], ['1', 'A1', '1', 'bowl'], ['2', 'A1', '2', ''], ['3', 'B2', '1', 'disc'], ['4', 'B2', '9', '']], 'finds'),
  'old db': tableFromRows([['SF #', 'East', 'Temp OD'], ['1', '10.5', '99'], ['3', '12', '98.5'], ['3', '12.1', '98.4'], ['7', '1', '2']], 'old db'),
  context: tableFromRows([['trench', 'layer', 'phase'], ['A1', '1', 'A'], ['A1', '2', 'B'], ['B2', '1', 'C']], 'context'),
};
const tableOf = (n) => T[n] || null, run = (n) => runQuery(q(n), tableOf);
let r = run('described');
check('criteria: only the rows where the note is not empty', r.header.join() === 'id,note' && r.rows.map((x) => x[0]).join() === '1,3');
r = run('finds with old numbers');
check('a left join keeps every find; one with two old rows comes twice, one with none comes with empty cells', r.rows.map((x) => x.join('/')).join(' ') === '1/10.5/99 2// 3/12/98.5 3/12.1/98.4 4//', r.rows.map((x) => x.join('/')).join(' '));
check('a column given a new name carries it', r.header.join() === 'id,East,height');
r = run('old without a find');
check('"without matching": a left join and Is Null gives the rows with no partner', r.rows.map((x) => x[0]).join() === '7');
r = run('everything sorted');
check('all columns of the table, sorted by number downwards (4 3 2 1, not as text)', r.header.join() === 'id,trench,layer,note' && r.rows.map((x) => x[0]).join() === '4,3,2,1');
r = run('in context');
check('an inner join on two columns, with names given to the tables and a criterion', r.rows.map((x) => x.join('/')).join(' ') === '2/B 3/C', r.rows.map((x) => x.join('/')).join(' '));
check('DISTINCT gives each value once', run('distinct trenches').rows.map((x) => x[0]).join() === 'A1,B2');
const stale = (() => { try { run('stale'); return ''; } catch (e) { return e.message; } })();
check('a query on a column that is no longer in its table is refused, naming the column', /finds\.description is not there/.test(stale), stale);
const cross = (() => { try { run('cross'); return ''; } catch (e) { return e.message; } })();
check('two inputs with no join between them are refused (every row with every row)', /not joined/.test(cross), cross);
const refused = (() => { try { run('count by trench'); return ''; } catch (e) { return e.message; } })();
check('a query marked as not runnable is never run', /groups rows/.test(refused));
// a query that reads another query
const OBJ2 = [...OBJ, { Id: 30, Name: 'bowls with old numbers', Type: 5 }], PARTS2 = [...PARTS, ...sel(30, part(30, 5, { Name1: 'described' }), part(30, 5, { Name1: 'finds with old numbers' }), part(30, 6, { Expression: '[described].note' }), part(30, 6, { Expression: '[finds with old numbers].East' }),
  part(30, 7, { Name1: 'described', Name2: 'finds with old numbers', Expression: '[described].[id] = [finds with old numbers].[id]', Flag: 1 }), part(30, 8, { Expression: '(([described].note)="BOWL")' }))];
const all = runQueries(readQueries(OBJ2, PARTS2), tableOf);
const bw = all.tables.find((t) => t.name === 'bowls with old numbers');
check('a query that reads two other queries is run after them (and text is compared without regard to case, as in Access)', bw && bw.rows.length === 1 && bw.rows[0].join('/') === 'bowl/10.5', JSON.stringify(bw?.rows));
check('running them all: the runnable ones give tables, the others are listed with their reasons', all.tables.length === 7 && all.notRun.length === 6 && all.notRun.every((n) => n.why.length > 10), `${all.tables.length} / ${all.notRun.map((n) => n.name).join()}`);
check('a result is a library table with guessed column types', bw.columns.map((c) => `${c.name}:${c.type}`).join() === 'note:text,East:number');

// ---- a real file ------------------------------------------------------------------------------------------------
const bytes = new Uint8Array(readFileSync(new URL('./fixtures/access/types.accdb', import.meta.url)));
const db = await openAccess(bytes);
check('an Access 2007 file opens: its tables with their row counts, without reading the rows', db.tables.map((t) => `${t.name}:${t.rows}`).join() === 'Table1:2,Table2:0,Table3:0,Table4:0', db.tables.map((t) => `${t.name}:${t.rows}`).join());
const got = await readAccess(bytes, 'types.accdb');
check('without a box to ask: every table that has rows, and a note on the empty ones', got.tables.length === 1 && got.tables[0].name === 'Table1' && got.tables[0].source === 'types.accdb › Table1' && /3 empty tables were left out/.test(got.notes.join(' ')), got.notes.join(' | '));
const t1 = got.tables[0];
check('text, numbers, a date, money and yes/no come through as the library keeps them', t1.columns.map((c) => c.name).join() === 'A,B,C,D,E,F,G,H,I' && t1.rows[0].join('|') === 'a|b|0|0|0|0|1981-12-12|0.0000|FALSE', t1.rows[0].join('|'));
const some = await readAccess(bytes, 'types.accdb', { choose: async (d) => ({ tables: ['Table3'], queries: [] }) });
check('the user\'s choice is followed, an empty table included', some.tables.length === 1 && some.tables[0].name === 'Table3' && some.tables[0].rows.length === 0);
const none = await readAccess(bytes, 'types.accdb', { choose: async () => null });
check('Cancel brings nothing in', none.cancelled === true && none.tables.length === 0);
const bad = await openAccess(new Uint8Array(4096)).catch((e) => e);
check('a file that is not an Access database: an error in words', bad instanceof Error && /not an Access database/.test(bad.message), bad.message);
const { readTableFile } = await import('../app/js/tablelib.js');
const viaLib = await readTableFile({ name: 'types.accdb', arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
check('the table library reads .accdb through the same door as CSV and Excel, and passes the notes on', viaLib.length === 1 && viaLib[0].name === 'Table1' && Array.isArray(viaLib.notes) && viaLib.notes.length >= 1);

// ---- pictures kept inside a database ----------------------------------------------------------------------------
const { pictureIn, rowPictures, safeName, PICTURE_COLUMN } = await import('../app/js/accessdb.js');
const { linkTablePictures } = await import('../app/js/datalinks.js');
const { photoRows } = await import('../app/js/photoreg.js');
const jpg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 1, 0, 72, 0, 72, 0, 0, 9, 9, 9, 9, 0xFF, 0xD9]);
const png = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 73, 72, 68, 82, 1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82]);
// an OLE object as Access keeps one: its own header, a "Package" with the old file name and path, the file, a tail
const wrap = (file) => new Uint8Array([0x15, 0x1C, 0x32, 0, 2, 0, 0, 0, 0x16, 0, 8, 0, 0x14, 0, 0x2A, 0, 0xFF, 0xFF, 0xFF, 0xFF, ...new TextEncoder().encode('Package\0C:\\photos\\find 12.jpg\0'), ...file, 1, 5, 0, 0, 0, 0, 0, 0, 77, 78, 79]);
const dug = pictureIn(wrap(jpg));
check('a JPEG is found inside an OLE object by its signature, from its first byte to its last', dug && dug.ext === 'jpg' && dug.bytes.length === jpg.length && dug.bytes[0] === 0xFF && dug.bytes.at(-1) === 0xD9, dug && `${dug.ext} ${dug.bytes.length}`);
const dugP = pictureIn(wrap(png));
check('a PNG too, ending at its IEND', dugP && dugP.ext === 'png' && dugP.bytes.length === png.length);
check('a document in an OLE object is not taken for a picture', pictureIn(wrap(new TextEncoder().encode('%PDF-1.4 a document, not a picture, long enough to look at'))) === null && pictureIn(new Uint8Array(4)) === null);
check('an attachment is looked at from its first byte only (a text that mentions a picture is not one)', pictureIn(jpg, true).bytes.length === jpg.length && pictureIn(new Uint8Array([65, 66, ...jpg]), true) === null);
check('a file name is made safe, and cannot be taken for a list of names', safeName('find 12; a,b & c/d\\e:"f"') === 'find 12_ a_b _ c_d_e__f' || !/[;,&+\/\\:"]/.test(safeName('find 12; a,b & c/d\\e:"f"')), safeName('find 12; a,b & c/d\\e:"f"'));
const COLS = [{ name: 'SF', type: 'long' }, { name: 'trench', type: 'text' }, { name: 'layer', type: 'text' }, { name: 'photo', type: 'ole' }, { name: 'files', type: 'complex' }];
const ROWS = [
  { SF: 12, trench: 'A1', layer: '3', photo: wrap(jpg), files: [{ name: 'side view.png', type: 'png', data: png }, { name: 'notes.docx', type: 'docx', data: new Uint8Array(40).fill(7) }] },
  { SF: 13, trench: 'A1', layer: '3', photo: null, files: [] },
  { SF: 14, trench: 'B2', layer: '1', photo: wrap(new Uint8Array(40).fill(9)), files: [{ name: 'top.jpg', type: 'jpg', data: jpg }] },
];
const rp = rowPictures(COLS, ROWS[0]);
check('one row: the picture of its OLE column and the picture among its attachments; the document is counted, not taken', rp.pictures.map((x) => `${x.column}:${x.name}:${x.ext}`).join() === 'files:side view:png,photo::jpg' || rp.pictures.map((x) => `${x.column}:${x.name}:${x.ext}`).join() === 'photo::jpg,files:side view:png', rp.pictures.map((x) => `${x.column}:${x.name}:${x.ext}`).join());
check('…and what is not a picture is counted', rp.other === 1 && rowPictures(COLS, ROWS[1]).pictures.length === 0);
// the whole road, with a database handed in: pictures written, the table's column, the notes
const fake = { tables: [{ name: 'special finds', rows: 3, columns: COLS }], queries: [], relationships: [], linked: [],
  reader: { getTable: () => ({ getData: (o = {}) => { const part = ROWS.slice(o.rowOffset || 0, (o.rowOffset || 0) + (o.rowLimit || ROWS.length)); return o.columns ? part.map((r) => Object.fromEntries(o.columns.map((c) => [c, r[c]]))) : part; } }) } };
const written = [];
const withPics = await readAccess(null, 'site.accdb', { db: fake, pictures: { folder: 'pictures from site', save: async (n, b) => { written.push([n, b.length]); } } });
check('the pictures are handed over to be written, named after their table and row', written.map((w) => w[0]).sort().join() === 'special finds_12_1.jpg,special finds_12_side view.png,special finds_14_top.jpg' && written.every((w) => w[1] > 20), written.map((w) => w[0]).join());
const pt = withPics.tables[0];
check('the table gains a column with the file names of each row, and says where its pictures are', pt.columns.at(-1).name === PICTURE_COLUMN && pt.rows.map((r) => r.at(-1)).join('|').split('|').map((c) => c.split('; ').sort().join('; ')).join('|') === 'special finds_12_1.jpg; special finds_12_side view.png||special finds_14_top.jpg' && pt.pictures.folder === 'pictures from site', pt.rows.map((r) => r.at(-1)).join('|'));
check('the notes say how many came out, where to, and what was left', /3 pictures were brought out/.test(withPics.notes.join(' ')) && /pictures from site/.test(withPics.notes.join(' ')) && /2 things kept inside the database are not a picture/.test(withPics.notes.join(' ')), withPics.notes.join(' | '));
const noFolder = await readAccess(null, 'site.accdb', { db: fake });
check('a project with no folder: the tables come in without pictures, and the note says why', noFolder.tables[0].columns.every((c) => c.name !== PICTURE_COLUMN) && !noFolder.tables[0].pictures && /no folder to bring them out into/.test(noFolder.notes.join(' ')), noFolder.notes.join(' | '));
const refuse = await readAccess(null, 'site.accdb', { db: fake, pictures: { folder: 'x', save: async () => { throw new Error('disk full'); } } });
check('pictures that cannot be written are counted, and the table still comes in', /3 pictures could not be written/.test(refuse.notes.join(' ')) && refuse.tables.length === 1);
const unticked = await readAccess(null, 'site.accdb', { db: fake, pictures: { folder: 'x', save: async () => { throw new Error('must not be called'); } }, choose: async () => ({ tables: ['special finds'], queries: [], pictures: false }) });
check('the tick box off: no picture is written', unticked.tables.length === 1 && !unticked.tables[0].pictures && !/could not be written/.test(unticked.notes.join(' ')));
// the table is its own photo register
const proj = { tables: [{ id: 't1', ...pt }], links: [] };
const auto = linkTablePictures(proj, proj.tables[0]);
check('such a table is linked as Photos by itself when a column says whose the pictures are', auto && auto.kind === 'photo' && auto.map.file === PICTURE_COLUMN && auto.map.trench === 'trench' && auto.auto === true, JSON.stringify(auto?.map));
const asObj = { kind: 'object', map: { name: 'SF', trench: 'trench', context: 'layer' } };
const follow = linkTablePictures(proj, proj.tables[0], asObj);
check('and follows what the user says the table is: linked as objects by SF, its pictures belong to those finds and their contexts', follow.map.find === 'SF' && follow.map.context === 'layer' && follow.map.trench === 'trench', JSON.stringify(follow.map));
const photos = photoRows(proj);
check('the register then gives one photo for each file, each with its find and its context', photos.length === 3 && photos.filter((x) => x.finds.join() === '12').length === 2 && photos.find((x) => x.name === 'special finds_14_top.jpg').contexts.join() === 'B2/1', photos.map((x) => `${x.name}:${x.finds}:${x.contexts}`).join(' '));
check('each photo has its own id', new Set(photos.map((x) => x.id)).size === 3);
delete proj.links[0].auto; proj.links[0].map = { file: PICTURE_COLUMN, find: 'layer' };
check('a Photos link the user made by hand is left as it is', linkTablePictures(proj, proj.tables[0], asObj) === null && proj.links[0].map.find === 'layer');
check('a table with no pictures is not linked', linkTablePictures({ tables: [], links: [] }, { id: 'x', columns: [{ name: 'SF' }], rows: [] }) === null);

console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
