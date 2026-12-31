// SPDX-License-Identifier: GPL-3.0-or-later
// A project with no folder (NaucrateGIS#4, ikaros-mima#150): the hosted copy opens one straight after sign-in. It must
// look like a folder with nothing in it to the rest of the program: no models, no project file, nothing it may write
// into (every writer checks canWrite), no lock (projectlock.js only locks 'fsa' folders).
import { noFolder, ProjectFolder } from '../app/js/fsaccess.js';
import { createProjectLock } from '../app/js/projectlock.js';
let pass = 0, fail = 0;
const check = (n, c, i = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };

const f = noFolder('Keros');
check('a ProjectFolder', f instanceof ProjectFolder);
check('named as asked', f.name === 'Keros', f.name);
check("kind 'none'", f.kind === 'none', f.kind);
check('cannot be written into', f.canWrite === false);
check('no root handle', f.root === null);
check('no models', Array.isArray(f.models) && f.models.length === 0);
check('no project file to read', (await f.readProject()) === null);
check('no sibling files', f.siblings('').size === 0);
await f.mergeLinked([], async () => null, () => {});
check('linking nothing leaves it empty', f.models.length === 0);

let ro = null;
const lock = createProjectLock({ getFolder: () => f, isDirty: () => false, toast() {}, setMsg() {}, onReadOnly: (v) => { ro = v; }, saveCopyNow: async () => {} });
check('the project lock leaves it alone', (await lock.acquire(f)) === 'none');
check('and it is not read-only', f.readOnly === false && ro === false);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
