// 0.9.58: Landscape studies, the sums (app/js/landscape.js) on a made-up site whose answers are known by hand.
import { buildAttestations, groupPlaces, kindsOf, distribution, similarity, comparePlaces, neighbours, middleOf, meanOf, placePositions, distributionFeatures, phasesOf, placeKey, refLink, guessSiteColumns, markSites, SITE_WITH, SITE_WITHOUT, SITE_COLOURS } from '../app/js/landscape.js';
let ok = 0, bad = 0;
const check = (n, c, i = '') => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? `  [${i}]` : '')); };
// Three trenches in two areas. Contexts: A/1 A/2 (trench A), B/1 (trench B), C/1 (trench C, other area). Links are ASU ids.
const where = { a1: { cid: 'cA1', ctx: '1', trench: 'A', phase: 'EB II' }, a1b: { cid: 'cA1', ctx: '1', trench: 'A', phase: 'EB II' }, a2: { cid: 'cA2', ctx: '2', trench: 'A', phase: 'EB III' },
                b1: { cid: 'cB1', ctx: '1', trench: 'B', phase: 'EB II' }, c1: { cid: 'cC1', ctx: '1', trench: 'C', phase: '' }, t: { cid: null, ctx: null, trench: 'B', phase: '' } };
const areaOf = t => ({ A: 'North', B: 'North', C: 'South' })[t] || null;
const rows = [
  { link: 'a1', category: 'sauceboat', value: 3 }, { link: 'a1b', category: 'sauceboat', value: 2 }, { link: 'a1', category: 'pyxis', value: 1 },
  { link: 'a2', category: 'pyxis', value: 4 }, { link: 'a2', category: 'jug', value: 1 },
  { link: 'b1', category: 'sauceboat', value: 1 }, { link: 'b1', category: 'jug', value: 6 },
  { link: 'c1', category: 'cup', value: 2 }, { link: 't', category: 'cup', value: 5 },
  { link: 'zz', category: 'sauceboat', value: 7 }, { link: 'a1', category: null, value: 9 }, { link: 'a1', category: 'pyxis', value: 0 } ];
const { atts, lost } = buildAttestations(rows, l => where[l] || null, areaOf);
check('records with no place are counted as lost, records with no kind or no count are left out', lost === 7 && atts.length === 9, `${lost} ${atts.length}`);
check('an attestation carries its place at every level', JSON.stringify(atts[0]) === JSON.stringify({ cid: 'cA1', ctx: '1', trench: 'A', area: 'North', phase: 'EB II', what: 'sauceboat', count: 3 }), JSON.stringify(atts[0]));
check('periods found, none-recorded last', JSON.stringify(phasesOf(atts)) === JSON.stringify(['EB II', 'EB III', '']), JSON.stringify(phasesOf(atts)));
const ctx = groupPlaces(atts, 'context'), tr = groupPlaces(atts, 'trench'), ar = groupPlaces(atts, 'area');
check('contexts: four places (a record known only to its trench has no context)', ctx.size === 4 && ctx.get('ctx:cA1').label === 'A/1' && ctx.get('ctx:cA1').kinds.get('sauceboat') === 5 && ctx.get('ctx:cA1').total === 6, [...ctx.keys()].join(','));
check('trenches: three places, the trench-only record counted', tr.size === 3 && tr.get('trench:B').kinds.get('cup') === 5 && tr.get('trench:A').kinds.get('pyxis') === 5, [...tr.keys()].join(','));
check('areas: two places', ar.size === 2 && ar.get('area:North').kinds.get('sauceboat') === 6 && ar.get('area:South').total === 2);
check('one period only', groupPlaces(atts, 'context', 'EB II').size === 2 && groupPlaces(atts, 'trench', 'EB III').get('trench:A').total === 5 && groupPlaces(atts, 'context', '').size === 1);
check('a place with no key at a level is skipped', placeKey({ cid: null, trench: 'B', area: '' }, 'context') === null && placeKey({ trench: 'B', area: '' }, 'area') === null);
const ks = kindsOf(tr);
// cup is in B (the trench-only record) and C; jug in A and B; sauceboat in A and B; pyxis only in A
check('kinds, most widespread first (then most numerous, then by name)', ks[0].places === 2 && ks.map(k => k.what).join() === 'cup,jug,sauceboat,pyxis' && ks.find(k => k.what === 'cup').count === 7, ks.map(k => `${k.what}:${k.places}:${k.count}`).join(' '));
const d = distribution(tr, 'sauceboat');
check('distribution: where it is, how many, its share there, and how many places lack it', d.here.length === 2 && d.here[0].label === 'Trench A' && d.here[0].count === 5 && Math.abs(d.here[0].share - 5 / 11) < 1e-9 && d.absent === 1 && d.of === 3, JSON.stringify(d.here));
check('a kind found nowhere gives an empty list', distribution(tr, 'amphora').here.length === 0 && distribution(tr, 'amphora').absent === 3);
// trench A {sauceboat, pyxis, jug}, B {sauceboat, jug, cup}: 2 shared of 4
check('similarity is shared kinds over all kinds', Math.abs(similarity(tr.get('trench:A'), tr.get('trench:B')) - 0.5) < 1e-9 && similarity(tr.get('trench:A'), tr.get('trench:C')) === 0);
const c = comparePlaces(tr, ['trench:A', 'trench:B', 'trench:C']);
check('compare three: nothing common to all, three kinds in two places each, pyxis only in A', c.common.length === 0 && c.partial.join() === 'cup,jug,sauceboat' && c.unique[0][1].join() === 'pyxis' && c.unique[2][1].length === 0, JSON.stringify([c.common, c.partial, c.unique]));
const c2 = comparePlaces(tr, ['trench:A', 'trench:B']);
check('compare two: common and unique', c2.common.join() === 'jug,sauceboat' && c2.unique[0][1].join() === 'pyxis' && c2.unique[1][1].join() === 'cup' && c2.rows.find(r => r.what === 'jug').counts.join() === '1,6', JSON.stringify(c2));
check('compare ignores unknown keys', comparePlaces(tr, ['trench:A', 'nope']).places.length === 1);
// positions
const sq = (x, y, z) => ({ type: 'Polygon', coordinates: [[[x, y, z], [x + 2, y, z], [x + 2, y + 2, z], [x, y + 2, z], [x, y, z]]] });
check('middle of a square, closing vertex counted once, Z kept', JSON.stringify(middleOf(sq(10, 20, 5))) === '[11,21,5]', JSON.stringify(middleOf(sq(10, 20, 5))));
check('middle of a multipolygon, 2D', JSON.stringify(middleOf({ type: 'MultiPolygon', coordinates: [[[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]], [[[10, 0], [12, 0], [12, 2], [10, 2], [10, 0]]]] })) === '[6,1]');
check('no geometry gives null', middleOf(null) === null && middleOf({ type: 'Polygon', coordinates: [] }) === null && meanOf([null]) === null);
const ctxXY = new Map([['cA1', [0, 0, 10]], ['cA2', [10, 0, 12]], ['cB1', [100, 0, 20]]]);      // C/1 has no polygon
const xyT = placePositions(tr, ctxXY), xyC = placePositions(ctx, ctxXY);
check('a trench sits at the mean of its contexts; a place without polygons has no position', JSON.stringify(xyT.get('trench:A')) === '[5,0,11]' && !xyT.has('trench:C') && xyC.size === 3, JSON.stringify([...xyT]));
const nb = neighbours(tr, 'trench:A', 200, xyT);
check('neighbours: B at 95 m sharing jug and sauceboat, C not on the map', nb.list.length === 1 && nb.list[0].label === 'Trench B' && Math.abs(nb.list[0].dist - 95) < 1e-9 && nb.list[0].shared.join() === 'jug,sauceboat' && nb.list[0].onlyHere === 1 && nb.list[0].onlyThere === 1 && nb.unplaced === 1, JSON.stringify(nb));
check('neighbours: a radius too small finds none; an origin with no position says so', neighbours(tr, 'trench:A', 50, xyT).list.length === 0 && neighbours(tr, 'trench:C', 500, xyT).noOrigin === true);
const f = distributionFeatures(distribution(ctx, 'sauceboat'), xyC, { period: 'all', source: 'Pottery' });
check('features for the map: one point per place that has it and has a position', f.features.length === 2 && f.hasZ && f.features[0].properties.place === 'A/1' && f.features[0].properties.count === 5 && f.features[0].properties.share_pct === 83.3 && f.features[0].properties.kind_of_place === 'excavation' && f.unplaced === 0, JSON.stringify(f.features[0]));
const f2 = distributionFeatures(distribution(tr, 'cup'), xyT);
check('places with no position are counted, not drawn', f2.features.length === 1 && f2.unplaced === 1);
// known sites (a gazetteer)
check('a web address is a link; a DOI becomes one; a plain citation is not', refLink('https://example.org/a?b=1') === 'https://example.org/a?b=1' && refLink('10.1017/S0003598X00012345') === 'https://doi.org/10.1017/S0003598X00012345' && refLink('doi: 10.5281/zenodo.123') === 'https://doi.org/10.5281/zenodo.123' && refLink('Renfrew 1972, 512') === null && refLink('') === null && refLink('javascript:alert(1)') === null && refLink('https://a.b/"onclick') === null);
const gc = guessSiteColumns(['fid', 'Site_Name', 'island', 'Reference', 'more'], [{ more: 'https://x.org/1' }]);
check('columns are guessed: name, reference, and the link from its values', gc.name === 'Site_Name' && gc.ref === 'Reference' && gc.link === 'more', JSON.stringify(gc));
const pt = (x, y, props = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [x, y] }, properties: props });
const sites = [pt(10, 0, { n: 'near' }), pt(600, 0, { n: 'far' }), pt(0, 499, { n: 'edge' })];
const mk = markSites(sites, { by: 'near', radius: 500, positions: [[0, 0]] });
check('sites near a place with data are marked, the others not', mk.with === 2 && mk.without === 1 && sites[0].properties.in_project === SITE_WITH && sites[1].properties.in_project === SITE_WITHOUT && sites[0].properties.n === 'near', JSON.stringify(sites.map(f => f.properties.in_project)));
const s2 = [pt(0, 0, { dug: 'yes' }), pt(0, 0, { dug: 'No' }), pt(0, 0, { dug: '' }), pt(0, 0, {}), pt(0, 0, { dug: 'Keros Project' })];
const mk2 = markSites(s2, { by: 'column', column: 'dug' });
check('or by a column: any real value counts, empty / no / 0 do not', mk2.with === 2 && mk2.without === 3, JSON.stringify(mk2));
check('green for sites with data, orange for the others', SITE_COLOURS[SITE_WITH] === '#2e9e5b' && SITE_COLOURS[SITE_WITHOUT] === '#e8862e');
console.log(`${ok}/${ok + bad} passed`); process.exit(bad ? 1 : 0);
