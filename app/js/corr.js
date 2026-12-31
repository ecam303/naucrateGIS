// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Correlation statistics for the Correlations tab. Plain functions (no browser needed), so they can be tested alone.
//
// Method notes (why these tests):
//   · Archaeological counts and chemical readings are skewed and have outliers, so everything is rank-based:
//     Spearman's rho (association between two measures) and the Mann-Whitney test (is one group higher than another).
//     A rank test asks "does one tend to be higher?" and is not thrown off by one extreme sample.
//   · p-values for Spearman come from PERMUTATION (shuffle one column many times and see how often chance alone gives a
//     rho as strong), so no bell-curve assumption is needed. Small groups also use permutation for Mann-Whitney.
//   · Presence/absence 2x2 tables use Fisher's exact test (valid for the small counts typical of contexts).
//   · Many tests in one table (10 elements x 15 find kinds = 150 tests) will give some "significant" results by luck.
//     Benjamini-Hochberg adjusts the p-values to control the share of false discoveries (the "q" value).

/** A small seeded random generator, so a result does not change each time it is drawn. */
export function rng(seed = 12345) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const shuffle = (a, rand) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

export const mean = (a) => a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN;
export const sd = (a) => { if (a.length < 2) return NaN; const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); };
export function quantile(sorted, q) {
  if (!sorted.length) return NaN;
  const p = (sorted.length - 1) * q, i = Math.floor(p), f = p - i;
  return sorted[i] + (i + 1 < sorted.length ? (sorted[i + 1] - sorted[i]) * f : 0);
}
export const sortedCopy = (a) => [...a].sort((x, y) => x - y);
export const median = (a) => quantile(sortedCopy(a), 0.5);

/** Average ranks (ties share the mean of their ranks), 1-based. */
export function ranks(a) {
  const idx = a.map((v, i) => i).sort((i, j) => a[i] - a[j]), r = new Array(a.length);
  for (let i = 0; i < idx.length;) {
    let j = i; while (j + 1 < idx.length && a[idx[j + 1]] === a[idx[i]]) j++;
    const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k]] = avg;
    i = j + 1;
  }
  return r;
}
const pearson = (x, y) => {
  const n = x.length, mx = mean(x), my = mean(y); let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; sxy += a * b; sxx += a * a; syy += b * b; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN;
};

/** Spearman's rank correlation (-1 to +1) with a two-sided permutation p-value. Pairs with a missing value must be removed before. */
export function spearman(x, y, { perms = 4999, seed = 7 } = {}) {
  const n = x.length; if (n < 4) return { n, rho: NaN, p: NaN };
  const rx = ranks(x), ry = ranks(y), rho = pearson(rx, ry);
  if (!Number.isFinite(rho)) return { n, rho: NaN, p: NaN };
  const rand = rng(seed), yy = ry.slice(); let ge = 1;
  const B = n <= 8 ? Math.min(perms, 40320) : perms;
  for (let b = 0; b < B; b++) { shuffle(yy, rand); if (Math.abs(pearson(rx, yy)) >= Math.abs(rho) - 1e-12) ge++; }
  return { n, rho, p: ge / (B + 1) };
}

/** Standard normal CDF. */
export function normCdf(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

/** Mann-Whitney U test: is group a higher than group b? Returns the two-sided p, and r = rank-biserial correlation
 *  (+1: every value of a is above every value of b; 0: no tendency; -1: the reverse). */
export function mannWhitney(a, b, { perms = 4999, seed = 11 } = {}) {
  const n1 = a.length, n2 = b.length; if (n1 < 2 || n2 < 2) return { n1, n2, r: NaN, p: NaN };
  const all = a.concat(b), rk = ranks(all); let R1 = 0; for (let i = 0; i < n1; i++) R1 += rk[i];
  const U1 = R1 - n1 * (n1 + 1) / 2, r = 2 * U1 / (n1 * n2) - 1;
  let p;
  if (n1 + n2 <= 24) {                                           // small groups: permutation (the normal approximation is poor)
    const rand = rng(seed), idx = all.map((_, i) => i); let ge = 1;
    const target = Math.abs(U1 - n1 * n2 / 2) - 1e-9;
    for (let k = 0; k < perms; k++) { shuffle(idx, rand); let s = 0; for (let i = 0; i < n1; i++) s += rk[idx[i]]; const u = s - n1 * (n1 + 1) / 2; if (Math.abs(u - n1 * n2 / 2) >= target) ge++; }
    p = ge / (perms + 1);
  } else {
    const N = n1 + n2, counts = new Map(); for (const v of all) counts.set(v, (counts.get(v) || 0) + 1);
    let tie = 0; for (const t of counts.values()) tie += t ** 3 - t;
    const varU = n1 * n2 / 12 * ((N + 1) - tie / (N * (N - 1)));
    const z = varU > 0 ? (Math.abs(U1 - n1 * n2 / 2) - 0.5) / Math.sqrt(varU) : 0;
    p = Math.min(1, 2 * (1 - normCdf(Math.max(0, z))));
  }
  return { n1, n2, r, p };
}

const LF = [0]; const lf = (n) => { for (let i = LF.length; i <= n; i++) LF[i] = LF[i - 1] + Math.log(i); return LF[n]; };
/** 2x2 table [[a, b], [c, d]] (a: high and present, b: high and absent, c: rest and present, d: rest and absent).
 *  Fisher's exact two-sided p; odds ratio with 0.5 added to every cell when a cell is empty (so it is never 0 or infinite). */
export function fisher(a, b, c, d) {
  const r1 = a + b, r2 = c + d, c1 = a + c, N = r1 + r2;
  const logP = (x) => lf(r1) + lf(r2) + lf(c1) + lf(N - c1) - lf(N) - lf(x) - lf(r1 - x) - lf(c1 - x) - lf(r2 - c1 + x);
  const lo = Math.max(0, c1 - r2), hi = Math.min(r1, c1), p0 = logP(a); let p = 0;
  for (let x = lo; x <= hi; x++) { const lp = logP(x); if (lp <= p0 + 1e-9) p += Math.exp(lp); }
  const z = (a === 0 || b === 0 || c === 0 || d === 0) ? 0.5 : 0;
  return { p: Math.min(1, p), or: ((a + z) * (d + z)) / ((b + z) * (c + z)) };
}

/** Benjamini-Hochberg adjusted p-values ("q": the share of the results flagged that you expect to be false alarms). NaN stays NaN. */
export function bh(ps) {
  const idx = ps.map((p, i) => [p, i]).filter(([p]) => Number.isFinite(p)).sort((x, y) => x[0] - y[0]), m = idx.length, out = ps.map(() => NaN);
  let prev = 1;
  for (let k = m - 1; k >= 0; k--) { const q = Math.min(prev, idx[k][0] * m / (k + 1)); out[idx[k][1]] = q; prev = q; }
  return out;
}
export const stars = (q) => !Number.isFinite(q) ? '' : q < 0.001 ? '***' : q < 0.01 ? '**' : q < 0.05 ? '*' : '';

/** Which values count as "high". rule: { kind: 'quartile'|'tercile'|'mean1sd'|'number', value }. Returns { cut, high: [bool] }. */
export function highRule(values, rule = { kind: 'quartile' }) {
  const s = sortedCopy(values.filter(Number.isFinite)); let cut;
  if (rule.kind === 'number') cut = Number(rule.value);
  else if (rule.kind === 'tercile') cut = quantile(s, 2 / 3);
  else if (rule.kind === 'mean1sd') cut = mean(s) + sd(s);
  else if (rule.kind === 'median') cut = quantile(s, 0.5);
  else cut = quantile(s, 0.75);
  return { cut, high: values.map(v => Number.isFinite(v) && v >= cut) };
}

/** A running-median line through a scatter: x is cut into `bins` groups of equal size; each gives (median x, median y). */
export function trend(x, y, bins = 6) {
  const n = x.length; if (n < 8) return [];
  const idx = x.map((_, i) => i).sort((i, j) => x[i] - x[j]), k = Math.max(3, Math.min(bins, Math.floor(n / 4))), out = [];
  for (let g = 0; g < k; g++) {
    const part = idx.slice(Math.floor(g * n / k), Math.floor((g + 1) * n / k)); if (!part.length) continue;
    out.push([median(part.map(i => x[i])), median(part.map(i => y[i]))]);
  }
  return out;
}

/** Plain-English strength of a rank correlation. */
export function rhoWords(rho) {
  const a = Math.abs(rho); if (!Number.isFinite(a)) return 'cannot be worked out';
  const s = a < 0.1 ? 'no' : a < 0.3 ? 'a weak' : a < 0.5 ? 'a moderate' : a < 0.7 ? 'a strong' : 'a very strong';
  return s === 'no' ? 'no real link' : `${s} ${rho > 0 ? 'positive' : 'negative'} link`;
}
