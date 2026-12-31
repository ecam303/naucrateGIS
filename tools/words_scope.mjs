// SPDX-License-Identifier: GPL-3.0-or-later
// Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
//
// Checks that every text of the page reads the project's words from the right object.
//
// The page writes its words as T.context, T.finds, T.Unit ... (js/profile.js). A function that has a variable of its
// own called T (a transform, a trench code in capitals) hides that object: there `T.context` reads the local variable
// and the text says "undefined". Nothing warns about it: the file still parses and the tests still pass unless one of
// them happens to read that text. This tool reads every file of app/js and lists such places. Write TW.context there
// (the same object under a second name).
//
// It needs a JavaScript parser, which the program itself does not use, so it is run by hand and not by the test suite:
//     npm install --no-save acorn acorn-walk
//     node tools/words_scope.mjs            (exit code 1 when a place is found)
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
let acorn, walk;
try { acorn = await import('acorn'); walk = await import('acorn-walk'); }
catch { console.log('This check needs the parser:  npm install --no-save acorn acorn-walk'); process.exit(2); }

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app', 'js');
const files = [];
(function list(dir) { for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (fs.statSync(p).isDirectory()) { if (!/vendor|lib$/.test(p)) list(p); } else if (p.endsWith('.js')) files.push(p); } })(root);
const WORD = /^(a|A)?(unit|Unit|context|Context|find|Find|bag|Bag|bulk|Bulk)s?$|^(database|Database)$/;      // the properties of T
/** The names a parameter or a declaration introduces (also inside { a, b } and [a, b]). */
const names = (p, out = []) => {
  if (!p) return out;
  if (p.type === 'Identifier') out.push(p.name);
  else if (p.type === 'ObjectPattern') p.properties.forEach(q => names(q.value || q.argument, out));
  else if (p.type === 'ArrayPattern') p.elements.forEach(q => names(q, out));
  else if (p.type === 'AssignmentPattern') names(p.left, out);
  else if (p.type === 'RestElement') names(p.argument, out);
  return out;
};
let found = 0, unread = 0;
for (const file of files) {
  const src = fs.readFileSync(file, 'utf8'); let ast;
  try { ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module', allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true }); }
  catch (e) { unread++; console.log(`could not read ${path.relative(root, file)}: ${e.message}`); continue; }
  const line = (at) => src.slice(0, at).split('\n').length;
  const declares = new Map();                       // a function or block -> the names it declares
  const add = (scope, list) => { if (!declares.has(scope)) declares.set(scope, new Set()); list.forEach(n => declares.get(scope).add(n)); };
  walk.ancestor(ast, {
    Function(n) { add(n, n.params.flatMap(p => names(p))); },
    VariableDeclaration(n, _s, anc) {
      for (let i = anc.length - 2; i >= 0; i--) {
        const a = anc[i];
        if (/Function/.test(a.type) || a.type === 'Program' || (n.kind !== 'var' && /^(BlockStatement|ForStatement|ForInStatement|ForOfStatement|SwitchStatement|StaticBlock)$/.test(a.type))) { add(a, n.declarations.flatMap(d => names(d.id))); break; }
      }
    },
    CatchClause(n) { add(n, names(n.param)); },
  });
  walk.ancestor(ast, { MemberExpression(n, _s, anc) {
    if (n.object.type !== 'Identifier' || n.object.name !== 'T' || n.computed || !WORD.test(n.property.name)) return;
    for (let i = anc.length - 2; i >= 0; i--) {
      const a = anc[i]; if (a.type === 'Program') break;          // the top of a file: T is the imported object
      if (declares.get(a)?.has('T')) { found++; console.log(`${path.relative(root, file)}:${line(n.start)}  T.${n.property.name} reads a local variable T (declared at line ${line(a.start)}): write TW.${n.property.name}`); break; }
    }
  } });
}
console.log(found ? `${found} place${found === 1 ? '' : 's'} to correct` : `${files.length - unread} files read: every T.<word> reads the words of the project`);
process.exit(found || unread ? 1 : 0);
