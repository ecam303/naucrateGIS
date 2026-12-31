// v0.9.18: profiles at intervals (app/js/profileseries.js): the section lines of a series, the polylines, the SVG sheet and the DXF.
import * as P from '../app/js/profileseries.js';
let ok = 0, bad = 0;
const check = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;
// ---- the lines of a series
let L = P.seriesLines([0, 0], [10, 0], { mode: 'parallel', interval: 0.5, count: 4 });
check('parallel: 4 copies, the first is the section itself', L.length === 4 && L[0].a.join() === '0,0' && L[0].b.join() === '10,0', JSON.stringify(L[0]));
check('parallel: each moved 0.5 m to the left of A-B (north of an eastward line)', near(L[3].a[1], 1.5) && near(L[3].b[1], 1.5) && L[3].a[0] === 0, JSON.stringify(L[3]));
L = P.seriesLines([0, 0], [10, 0], { mode: 'parallel', interval: 1, count: 2, side: -1 });
check('parallel: side -1 goes to the right', near(L[1].a[1], -1), JSON.stringify(L[1]));
L = P.seriesLines([0, 0], [0, 6], { mode: 'parallel', interval: 2, count: 2 });
check('parallel on a northward line: left is west', near(L[1].a[0], -2) && near(L[1].a[1], 0), JSON.stringify(L[1]));
L = P.seriesLines([0, 0], [10, 0], { mode: 'across', interval: 2, acrossLen: 4 });
check('across: one every 2 m along 10 m = 6 sections (0,2,...,10)', L.length === 6, String(L.length));
check('across: perpendicular and centred on the line (x = 4, from y = -2 to 2)', near(L[2].a[0], 4) && near(L[2].b[0], 4) && near(Math.abs(L[2].a[1]), 2) && near(Math.abs(L[2].b[1]), 2) && near(L[2].a[1], -L[2].b[1]), JSON.stringify(L[2]));
check('across: labelled X1.. with the distance along', L[2].label === 'X3' && /4\.00 m along/.test(L[2].note), L[2].note);
let threw = 0; for (const f of [() => P.seriesLines([1, 1], [1, 1], {}), () => P.seriesLines([0, 0], [1, 0], { interval: 0 }), () => P.seriesLines([0, 0], [1, 0], { mode: 'across', acrossLen: 0 })]) { try { f(); } catch { threw++; } }
check('a zero-length line, a zero interval and a zero cross length are refused', threw === 3, String(threw));
check('a very long series is capped', P.seriesLines([0, 0], [1000, 0], { mode: 'across', interval: 1 }).length === 80);
// ---- simplify and polylines
const flat = Array.from({ length: 101 }, (_, i) => [i * 0.01, 2.0]);
check('a straight flat profile of 101 points simplifies to its two ends', P.simplify(flat, 0.004).length === 2);
const bump = Array.from({ length: 101 }, (_, i) => [i * 0.01, i === 50 ? 2.2 : 2.0]);
const sb = P.simplify(bump, 0.004);
check('a 20 cm bump is kept (its peak and its foot points), the flat parts are dropped', sb.some(p => p[1] === 2.2) && sb.length <= 5 && sb[0][0] === 0 && sb.at(-1)[0] === 1, JSON.stringify(sb));
const z = new Float32Array(10).fill(1); z[4] = NaN; z[5] = NaN; z[8] = NaN;
const prof = { u0: 1, step: 0.5, n: 10, z: new Map([['m', z]]) };
const pl = P.polylinesOf(prof, 'm', 0.001);
check('a missing stretch (NaN) breaks the line in two; a single point is dropped', pl.length === 2 && pl[0][0][0] === 1 && pl[0].at(-1)[0] === 2.5 && pl[1][0][0] === 4 && pl[1].at(-1)[0] === 4.5, JSON.stringify(pl));
check('an unknown model gives nothing', P.polylinesOf(prof, 'nope').length === 0);
// ---- one series to export
const mk = (label, len, base) => ({ label, note: 'test', length: len, lines: [{ name: '12', polys: [[[0, base], [len / 2, base + 0.3], [len, base]]] }, { name: '13', polys: [[[0, base - 0.5], [len, base - 0.5]]] }] });
const series = [mk('A–B', 6, 10), mk('P1', 6, 10.1), mk('P2', 5, 9.9)];
const R = P.zRange(series);
check('the common height range covers every profile (9.4 .. 10.4)', near(R[0], 9.4) && near(R[1], 10.4), String(R));
const svg = P.toSVG(series, { title: 'Test <&> profiles', vexag: 2, credit: 'made with web3dgis' });
check('SVG: one panel per profile', (svg.match(/data-profile=/g) || []).length === 3);
check('SVG: one polyline per context line per profile (3 x 2)', (svg.match(/<polyline/g) || []).length === 6);
check('SVG: the title is escaped and the scale statement says 2 x', svg.includes('Test &lt;&amp;&gt; profiles') && /2 × exaggerated/.test(svg));
check('SVG: heights are written (axis labels) and a scale bar and the credit are present', /<text[^>]*>9\.60<\/text>/.test(svg) && /\d+(\.\d+)? m<\/text>/.test(svg) && svg.includes('made with web3dgis'));
check('SVG: both contexts are in the legend', svg.includes('>12</text>') && svg.includes('>13</text>'));
check('SVG: well-formed enough (balanced svg/g tags)', (svg.match(/<g /g) || []).length === (svg.match(/<\/g>/g) || []).length && svg.trim().endsWith('</svg>'));
const dxf = P.toDXF(series, { vexag: 1, title: 'Test' });
const lines = dxf.split('\r\n');
check('DXF: starts with a SECTION and ends with EOF', lines[0] === '0' && lines[1] === 'SECTION' && lines.at(-2) === 'EOF');
check('DXF: 6 polylines, each closed by SEQEND, 3 + 2 vertices per profile pair', (dxf.match(/\r\nPOLYLINE\r\n/g) || []).length === 6 && (dxf.match(/\r\nSEQEND\r\n/g) || []).length === 6 && (dxf.match(/\r\nVERTEX\r\n/g) || []).length === 15);
check('DXF: layers named after the contexts, plus FRAME, LABELS, AXIS', ['12', '13', 'FRAME', 'LABELS', 'AXIS'].every(n => new RegExp(`\\r\\nLAYER\\r\\n2\\r\\n${n}\\r\\n`).test(dxf)));
// vertex of the first profile: u = 3, z = 10.3 -> y = (10.3 - zLo) * 1 + yBase, with yBase = -hP
const hP = (R[1] - R[0]) + 2 * Math.max(0.05, (R[1] - R[0]) * 0.06);
const zLo = R[0] - Math.max(0.05, (R[1] - R[0]) * 0.06);
const wantY = (-hP + (10.3 - zLo)).toFixed(4);
check('DXF: a known vertex is where the arithmetic puts it', dxf.includes(`10\r\n3.0000\r\n20\r\n${wantY}\r\n`), wantY);
check('DXF: the second profile is stacked below the first (lower y)', (() => { const ys = [...dxf.matchAll(/POLYLINE[\s\S]*?VERTEX\r\n8\r\n12\r\n10\r\n0\.0000\r\n20\r\n(-?[\d.]+)/g)].map(m => +m[1]); return ys.length === 3 && ys[0] > ys[1] && ys[1] > ys[2]; })());
let e = ''; try { P.toSVG([{ label: 'x', length: 1, lines: [] }]); } catch (x) { e = x.message; }
check('nothing cut: a plain message, not an empty drawing', /No visible model is cut/.test(e), e);
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
