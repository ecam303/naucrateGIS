// SPDX-License-Identifier: GPL-3.0-or-later
// Photo register (js/photoreg.js): reading a register and finding its files. Run: node tests/photoreg.mjs
import { splitPath, looksLikePaths, splitMany, contextKey, photoRows, indexFiles, tailAgreement, matchPhotos, photosOf, describeMatch, stem } from '../app/js/photoreg.js';
import { KINDS, guessRoles, setLink } from '../app/js/datalinks.js';

let pass = 0, fail = 0;
const check = (name, ok, info = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info !== '' ? `  [${info}]` : ''}`); };
const J = JSON.stringify;

// a path as registers write it
check('a Windows path: the drive is dropped, folders and name are told apart', J(splitPath('D:\\Keros2018\\Photos\\TrenchP\\IMG_0412.jpg')) === J({ dirs: ['Keros2018', 'Photos', 'TrenchP'], name: 'IMG_0412.jpg', url: null }), J(splitPath('D:\\Keros2018\\Photos\\TrenchP\\IMG_0412.jpg')));
check('a Unix path, a relative path, quotes and doubled separators', splitPath('/Volumes/Dig/photos//a.png').name === 'a.png' && J(splitPath('"photos/2018/a.png"').dirs) === J(['photos', '2018']) && splitPath('.\\a.png').dirs.length === 0);
check('only a file name', J(splitPath(' IMG_1.JPG ')) === J({ dirs: [], name: 'IMG_1.JPG', url: null }));
check('a web address is kept whole', splitPath('https://example.org/iiif/a%20b.jpg?x=1').url === 'https://example.org/iiif/a%20b.jpg?x=1' && splitPath('https://example.org/iiif/a%20b.jpg?x=1').name === 'a b.jpg');
check('an empty cell', splitPath('').name === '' && splitPath(null).name === '');
check('the name without its extension, without regard to capitals', stem('IMG_0412.JPG') === 'img_0412' && stem('wall.east.tiff') === 'wall.east' && stem('noext') === 'noext');
check('a column of paths is told from a column of names', looksLikePaths(['D:\\a\\b.jpg', 'c/d.jpg', 'e.jpg']) && !looksLikePaths(['a.jpg', 'b.jpg', 'x/c.jpg']) && !looksLikePaths(['https://x.org/a.jpg', 'b.jpg']) && !looksLikePaths([]));
check('several contexts in one cell; a slash is not a break', J(splitMany('12, 13; 15 and 16 & 17')) === J(['12', '13', '15', '16', '17']) && J(splitMany('P/61')) === J(['P/61']));
check('the key of a context', contextKey('p', '061') === 'P/61' && contextKey('', '61') === '/61');

// a register
const cols = (...n) => n.map(name => ({ name }));
const project = { tables: [{ id: 't1', name: 'Photo register', columns: cols('Path', 'Context', 'Find no', 'Caption', 'Date', 'Photographer', 'Camera'), rows: [
  ['D:\\Keros2018\\Photos\\TrenchP\\IMG_0412.JPG', 'P 61, P62', '', 'North wall', '2018-06-01', 'RC', 'D750'],
  ['IMG_0001.jpg', '', 'SF 12', 'Marble cup', '', '', ''],
  ['https://example.org/p/web.jpg', 'P/61', '', '', '', '', ''],
  ['C:\\x\\gone.jpg', 'P/61', '', '', '', '', ''],
  ['', 'P/61', '', 'no file', '', '', ''],
  ['Photos/plans/plan.tif', '61', '', '', '', '', ''],
  ['Q\\IMG_0412.jpg', 'Q 3', '', '', '', '', ''],
] }], links: [] };
const guess = guessRoles(project.tables[0], 'photo');
check('the columns are guessed from their headings', guess.file === 'Path' && guess.context === 'Context' && guess.find === 'Find no' && guess.caption === 'Caption' && guess.date === 'Date' && guess.by === 'Photographer', J(guess));
check('a photo register needs only its file column', KINDS.photo.roles.filter(r => r.req).map(r => r.id).join() === 'file');
const link = setLink(project, { tableId: 't1', kind: 'photo', map: guess, opts: { fullPath: true } });
check('the link keeps the tick box', link.opts.fullPath === true && (setLink(project, { tableId: 't1', kind: 'photo', map: guess }), !('opts' in project.links[0])));
const rows = photoRows(project);
check('every row is read, none dropped', rows.length === 7);
check('a photo of two contexts belongs to both', J(rows[0].contexts) === J(['P/61', 'P/62']) && rows[0].name === 'IMG_0412.JPG' && J(rows[0].dirs) === J(['Keros2018', 'Photos', 'TrenchP']));
check('a photo of a find; caption, date and photographer are read; other columns are kept', J(rows[1].finds) === J(['sf 12']) && rows[0].caption === 'North wall' && rows[0].by === 'RC' && rows[0].fields.Camera === 'D750' && !('Caption' in rows[0].fields));
check('a context with no trench is kept as such', J(rows[5].contexts) === J(['/61']));

// file name and folder in two columns
const two = { tables: [{ id: 't2', name: 'r2', columns: cols('File', 'Folder', 'Context'), rows: [['IMG_7.jpg', 'D:\\Dig\\2019\\Trench A', 'A 4'], ['sub/IMG_8.jpg', '2019', 'A 5']] }],
  links: [{ tableId: 't2', kind: 'photo', map: { file: 'File', folder: 'Folder', context: 'Context' }, opts: { fullPath: false } }] };
const r2 = photoRows(two);
check('name and folder in two columns: the folder column gives the folders', J(r2[0].dirs) === J(['Dig', '2019', 'Trench A']) && r2[0].name === 'IMG_7.jpg' && J(r2[1].dirs) === J(['2019', 'sub']), J(r2.map(r => r.dirs)));
two.links[0].opts.fullPath = true;
check('with the box ticked the folder column is not used', J(photoRows(two)[0].dirs) === J([]));
delete two.links[0].opts;
check('with the box not set, the column decides (names here)', J(photoRows(two)[0].dirs) === J(['Dig', '2019', 'Trench A']));

// the files that are there
const files = [{ path: 'Site/Photos/2018/TrenchP/img_0412.jpg', h: 1 }, { path: 'Site/Photos/2018/Q/IMG_0412.jpg', h: 2 }, { path: 'Site/Photos/finds/IMG_0001.jpg' },
  { path: 'Site/Photos/plans/plan.tif' }, { path: 'Site/models/texture.jpg' }, { path: 'Site/notes.txt' }, { path: 'Other/IMG_0001.jpeg' }];
const index = indexFiles(files);
check('only pictures are indexed, by name without extension; what else is on an entry is kept', index.size === 4 && index.get('img_0412').length === 2 && index.get('img_0412')[1].h === 1 && !index.has('notes'), [...index.keys()].join());
check('folders agree from the end', tailAgreement(['Keros2018', 'Photos', 'TrenchP'], ['Site', 'Photos', '2018', 'trenchp']) === 1 && tailAgreement(['a', 'b'], ['x', 'a', 'b']) === 2 && tailAgreement([], ['x']) === 0);
const m = matchPhotos(rows, index);
check('found by name, whatever the capitals and whatever drive the register names', m.photos[0].how === 'found' && m.photos[0].file.path === 'Site/Photos/2018/TrenchP/img_0412.jpg', m.photos[0].file?.path);
check('two files of one name: the registered folder decides', m.photos[6].file.path === 'Site/Photos/2018/Q/IMG_0412.jpg' && !m.photos[6].several && !m.photos[0].several);
check('the same extension is preferred to another', m.photos[1].file.path === 'Site/Photos/finds/IMG_0001.jpg');
check('a web address needs no file; a lost file and an empty cell are kept and counted', m.photos[2].how === 'web' && m.photos[3].how === 'missing' && m.photos[4].how === 'no file' && m.missing === 2 && m.web === 1 && m.found === 4 && m.total === 7, J([m.found, m.web, m.missing]));
check('a TIFF is found, and counted as not showable', m.photos[5].how === 'found' && m.notShown === 1);
const tie = matchPhotos([{ name: 'IMG_0412.jpg', dirs: [], url: null, contexts: [], finds: [] }], index);
check('when nothing decides, the first in order is taken and the row says so', tie.photos[0].several === 2 && tie.photos[0].file.path === 'Site/Photos/2018/Q/IMG_0412.jpg' && tie.several === 1);
const noext = matchPhotos([{ name: 'IMG_0001', dirs: [], url: null, contexts: [], finds: [] }, { name: 'plan.tiff', dirs: [], url: null, contexts: [], finds: [] }], index);
check('a name registered without its extension, or with another, is still found', noext.photos[0].how === 'found' && noext.photos[1].file.path === 'Site/Photos/plans/plan.tif');

// what belongs to a record
check('the photos of a context: its own, and those registered with no trench', photosOf(m.photos, { trench: 'p', context: '061' }).length === 5, photosOf(m.photos, { trench: 'p', context: '061' }).map(p => p.row).join());
check('another trench with the same number gets only those with no trench', photosOf(m.photos, { trench: 'Z', context: 61 }).map(p => p.row).join() === '5');
check('the photos of a find, however its number is typed', photosOf(m.photos, { find: 'sf 12' }).length === 1 && photosOf(m.photos, { find: 'SF 13' }).length === 0);
check('nothing asked, nothing given', photosOf(m.photos, {}).length === 0 && photosOf(m.photos, { context: '' }).length === 0);
const said = describeMatch(m, 'Photo register');
check('the report says what was found and what was not', /4 of 6 photos found/.test(said) && /1 are web addresses/.test(said) && /2 not found/.test(said) && /1 are in a format a browser cannot show/.test(said) && /every row names a context or a find/.test(said), said);
check('a register with no link to anything says so', /2 rows name no context and no find/.test(describeMatch(matchPhotos([{ name: 'a.jpg', dirs: [], url: null, contexts: [], finds: [] }, { name: 'b.jpg', dirs: [], url: null, contexts: [], finds: [] }], index), 'r')));

console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
