// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Field calculator: a new (or changed) column worked out from an expression over each feature's other columns and its shape.
//
// Method: the expression is read by a small parser (tokens -> precedence climbing -> a tree) and evaluated for every feature. It is NEVER passed
// to eval() or Function(), so nothing can run except the functions listed here. Column names are written in [square brackets] (so a name with
// spaces works): [Weight_g] / [Count]. Text goes in 'single' or "double" quotes. A missing or empty column is null; arithmetic on null gives null.
//
// Operators (high to low): ^  | unary - not | * / % | + - | & (join text) | = != <> < <= > >= | and | or
// Functions: if(test, then, else), coalesce(a, b, ...), isnull(x), round(x, digits), floor, ceil, abs, sqrt, min(...), max(...), sum is not here (one feature at a time),
//   number(x), text(x), len(x), upper(x), lower(x), trim(x), left(x, n), right(x, n), substr(x, start, length), replace(x, from, to),
//   contains(x, part), startswith(x, part), endswith(x, part), concat(a, b, ...), year(date), month(date), pad(x, width, char)
// Shape: $area (m², polygons), $perimeter / $length (m), $x, $y, $z (first vertex of a point; centroid for others), $type (point / line / polygon).
const prog = (f, text) => globalThis.__progress?.(f, text);

function tokenize(src) {
  const t = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '[') { const j = src.indexOf(']', i); if (j < 0) throw new Error('A [column name] is missing its closing ].'); t.push({ k: 'col', v: src.slice(i + 1, j) }); i = j + 1; continue; }
    if (c === "'" || c === '"') { let j = i + 1, s = ''; while (j < src.length && src[j] !== c) { if (src[j] === '\\' && j + 1 < src.length) j++; s += src[j++]; } if (j >= src.length) throw new Error('A text is missing its closing quote.'); t.push({ k: 'str', v: s }); i = j + 1; continue; }
    if (/[0-9.]/.test(c)) { const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i)); if (!m) throw new Error(`Cannot read the number at "${src.slice(i, i + 6)}".`); t.push({ k: 'num', v: +m[0] }); i += m[0].length; continue; }
    if (c === '$') { const m = /^\$[a-z]+/i.exec(src.slice(i)); if (!m) throw new Error('Write $area, $length, $x, $y, $z or $type.'); t.push({ k: 'geo', v: m[0].toLowerCase() }); i += m[0].length; continue; }
    if (/[A-Za-z_]/.test(c)) { const m = /^[A-Za-z_][A-Za-z_0-9]*/.exec(src.slice(i)); t.push({ k: 'id', v: m[0].toLowerCase() }); i += m[0].length; continue; }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '!=', '<>', '=='].includes(two)) { t.push({ k: 'op', v: two === '==' ? '=' : two === '<>' ? '!=' : two }); i += 2; continue; }
    if ('+-*/%^&=<>(),'.includes(c)) { t.push({ k: 'op', v: c }); i++; continue; }
    throw new Error(`Unexpected "${c}" in the expression.`);
  }
  return t;
}
const BIN = { 'or': [1, 'L'], 'and': [2, 'L'], '=': [3, 'L'], '!=': [3, 'L'], '<': [3, 'L'], '<=': [3, 'L'], '>': [3, 'L'], '>=': [3, 'L'], '&': [4, 'L'], '+': [5, 'L'], '-': [5, 'L'], '*': [6, 'L'], '/': [6, 'L'], '%': [6, 'L'], '^': [8, 'R'] };
export function parseExpression(src) {
  const toks = tokenize(String(src)); let p = 0;
  const peek = () => toks[p], next = () => toks[p++];
  const opOf = (t) => t && (t.k === 'op' || (t.k === 'id' && (t.v === 'and' || t.v === 'or')) ? t.v : null);
  function primary() {
    const t = next(); if (!t) throw new Error('The expression ends too early.');
    if (t.k === 'num') return { n: 'num', v: t.v };
    if (t.k === 'str') return { n: 'str', v: t.v };
    if (t.k === 'col') return { n: 'col', v: t.v };
    if (t.k === 'geo') return { n: 'geo', v: t.v };
    if (t.k === 'id') {
      if (t.v === 'null') return { n: 'null' }; if (t.v === 'true') return { n: 'bool', v: true }; if (t.v === 'false') return { n: 'bool', v: false };
      if (t.v === 'not') return { n: 'not', a: expr(7) };
      if (peek()?.v === '(' && peek().k === 'op') { next(); const args = []; if (peek()?.v === ')') next(); else { for (;;) { args.push(expr(0)); const q = next(); if (q?.v === ')') break; if (q?.v !== ',') throw new Error(`Expected , or ) in ${t.v}(…).`); } }
        if (!FUNCS[t.v]) throw new Error(`Unknown function "${t.v}".`); return { n: 'call', f: t.v, args }; }
      throw new Error(`"${t.v}" is not a function: write column names in [square brackets].`);
    }
    if (t.v === '(') { const e = expr(0); if (next()?.v !== ')') throw new Error('A ( is missing its ).'); return e; }
    if (t.v === '-') return { n: 'neg', a: expr(7) };
    if (t.v === '+') return expr(7);
    throw new Error(`Unexpected "${t.v}".`);
  }
  function expr(min) {
    let left = primary();
    for (;;) {
      const o = opOf(peek()); const info = o && BIN[o]; if (!info || info[0] < min) break;
      next(); const right = expr(info[1] === 'L' ? info[0] + 1 : info[0]); left = { n: 'bin', o, a: left, b: right };
    }
    return left;
  }
  const tree = expr(0); if (p < toks.length) throw new Error(`Unexpected "${toks[p].v}" after the end of the expression.`);
  return tree;
}
const isNull = (x) => x === null || x === undefined || x === '' || (typeof x === 'number' && Number.isNaN(x));
const num = (x) => { if (isNull(x)) return null; const v = typeof x === 'number' ? x : Number(String(x).replace(',', '.')); return Number.isFinite(v) ? v : null; };
const txt = (x) => isNull(x) ? '' : String(x);
const FUNCS = {
  if: (a) => (a[0] ? a[1] : a[2] ?? null), coalesce: (a) => a.find(x => !isNull(x)) ?? null, isnull: (a) => isNull(a[0]),
  round: (a) => { const v = num(a[0]); if (v === null) return null; const f = 10 ** (num(a[1]) ?? 0); return Math.round(v * f) / f; },
  floor: (a) => { const v = num(a[0]); return v === null ? null : Math.floor(v); }, ceil: (a) => { const v = num(a[0]); return v === null ? null : Math.ceil(v); },
  abs: (a) => { const v = num(a[0]); return v === null ? null : Math.abs(v); }, sqrt: (a) => { const v = num(a[0]); return v === null || v < 0 ? null : Math.sqrt(v); },
  min: (a) => { const v = a.map(num).filter(x => x !== null); return v.length ? Math.min(...v) : null; }, max: (a) => { const v = a.map(num).filter(x => x !== null); return v.length ? Math.max(...v) : null; },
  number: (a) => num(a[0]), text: (a) => txt(a[0]), len: (a) => txt(a[0]).length, upper: (a) => txt(a[0]).toUpperCase(), lower: (a) => txt(a[0]).toLowerCase(), trim: (a) => txt(a[0]).trim(),
  left: (a) => txt(a[0]).slice(0, num(a[1]) ?? 0), right: (a) => { const n = num(a[1]) ?? 0; return n ? txt(a[0]).slice(-n) : ''; },
  substr: (a) => { const s = txt(a[0]), st = (num(a[1]) ?? 1) - 1; return a[2] === undefined ? s.slice(Math.max(0, st)) : s.substr(Math.max(0, st), num(a[2]) ?? 0); },
  replace: (a) => txt(a[0]).split(txt(a[1])).join(txt(a[2])), contains: (a) => txt(a[0]).includes(txt(a[1])), startswith: (a) => txt(a[0]).startsWith(txt(a[1])), endswith: (a) => txt(a[0]).endsWith(txt(a[1])),
  concat: (a) => a.map(txt).join(''),
  year: (a) => { const d = new Date(txt(a[0])); return Number.isNaN(+d) ? null : d.getUTCFullYear(); }, month: (a) => { const d = new Date(txt(a[0])); return Number.isNaN(+d) ? null : d.getUTCMonth() + 1; },
  pad: (a) => txt(a[0]).padStart(num(a[1]) ?? 0, txt(a[2]) || '0'),
};
function geo(g, what) {
  if (!g) return null;
  const rings = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  const ringA = (r) => { let s = 0; for (let i = 0; i + 1 < r.length; i++) s += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return s / 2; };
  const len = (l) => { let s = 0; for (let i = 0; i + 1 < l.length; i++) s += Math.hypot(l[i + 1][0] - l[i][0], l[i + 1][1] - l[i][1]); return s; };
  const pts = []; const walk = (c) => { if (typeof c[0] === 'number') pts.push(c); else c.forEach(walk); }; walk(g.coordinates);
  switch (what) {
    case '$area': return rings.length ? rings.reduce((s, p) => s + Math.abs(ringA(p[0])) - p.slice(1).reduce((q, h) => q + Math.abs(ringA(h)), 0), 0) : null;
    case '$perimeter': case '$length': return g.type === 'LineString' ? len(g.coordinates) : g.type === 'MultiLineString' ? g.coordinates.reduce((s, l) => s + len(l), 0) : rings.length ? rings.reduce((s, p) => s + p.reduce((q, r) => q + len(r), 0), 0) : null;
    case '$x': return pts.length ? (g.type === 'Point' ? pts[0][0] : pts.reduce((s, q) => s + q[0], 0) / pts.length) : null;
    case '$y': return pts.length ? (g.type === 'Point' ? pts[0][1] : pts.reduce((s, q) => s + q[1], 0) / pts.length) : null;
    case '$z': { const z = pts.filter(q => q.length > 2 && Number.isFinite(q[2])); return z.length ? (g.type === 'Point' ? z[0][2] : z.reduce((s, q) => s + q[2], 0) / z.length) : null; }
    case '$type': return /Point/.test(g.type) ? 'point' : /Line/.test(g.type) ? 'line' : 'polygon';
    default: throw new Error(`Unknown shape value ${what}: use $area, $perimeter, $length, $x, $y, $z or $type.`);
  }
}
function evalNode(n, props, g) {
  switch (n.n) {
    case 'num': case 'str': case 'bool': return n.v; case 'null': return null;
    case 'col': { if (!(n.v in props)) throw new Error(`There is no column "${n.v}".`); const v = props[n.v]; return v === undefined ? null : v; }
    case 'geo': return geo(g, n.v);
    case 'neg': { const v = num(evalNode(n.a, props, g)); return v === null ? null : -v; }
    case 'not': return !evalNode(n.a, props, g);
    case 'call': {
      if (n.f === 'if') { const c = evalNode(n.args[0], props, g); return evalNode(c ? n.args[1] : (n.args[2] || { n: 'null' }), props, g); }     // only the chosen branch is evaluated
      return FUNCS[n.f](n.args.map(a => evalNode(a, props, g)));
    }
    case 'bin': {
      if (n.o === 'and') return !!(evalNode(n.a, props, g) && evalNode(n.b, props, g));
      if (n.o === 'or') return !!(evalNode(n.a, props, g) || evalNode(n.b, props, g));
      const a = evalNode(n.a, props, g), b = evalNode(n.b, props, g);
      if (n.o === '&') return txt(a) + txt(b);
      if (['=', '!=', '<', '<=', '>', '>='].includes(n.o)) {
        const na = num(a), nb = num(b), both = na !== null && nb !== null, x = both ? na : txt(a), y = both ? nb : txt(b);
        return n.o === '=' ? x === y : n.o === '!=' ? x !== y : n.o === '<' ? x < y : n.o === '<=' ? x <= y : n.o === '>' ? x > y : x >= y;
      }
      const x = num(a), y = num(b); if (x === null || y === null) return null;
      switch (n.o) { case '+': return x + y; case '-': return x - y; case '*': return x * y; case '/': return y === 0 ? null : x / y; case '%': return y === 0 ? null : x % y; case '^': return x ** y; }
    }
  }
  throw new Error('Cannot work this expression out.');
}
/** The value of the expression for one feature (used for the "Check" button and by fieldCalculate). */
export function evaluateFor(tree, feature) { return evalNode(tree, feature.properties || {}, feature.geometry); }
/** Copies of the features with `column` set to the expression's value. errors counts features where it could not be worked out. */
export function fieldCalculate(features, column, expression) {
  const name = String(column || '').trim(); if (!name) throw new Error('Give the name of the column to make.');
  if (name.startsWith('_')) throw new Error('A column name cannot start with an underscore.');
  const tree = parseExpression(expression); let errors = 0, nulls = 0, firstError = '';
  const blank = {}; for (const f of features) for (const k of Object.keys(f.properties || {})) blank[k] = null;       // a column that some features lack is empty there, not an error
  const out = features.map((f, i) => {
    if (i % 500 === 0) prog(i / features.length, `Feature ${i + 1} of ${features.length}`);
    let v = null; try { v = evaluateFor(tree, { properties: { ...blank, ...(f.properties || {}) }, geometry: f.geometry }); } catch (e) { if (/There is no column/.test(e.message)) throw e; errors++; firstError ||= e.message; }
    if (isNull(v)) { nulls++; v = null; } else if (typeof v === 'number') v = Math.round(v * 1e9) / 1e9;
    return { ...f, properties: { ...(f.properties || {}), [name]: v } };
  });
  return { out, errors, nulls, firstError, kind: typeof out.find(f => f.properties[name] !== null)?.properties[name] };
}
