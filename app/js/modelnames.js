// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// How models are grouped and how each model is linked to a database record.
//
// Two archive layouts are supported:
//
//   flat             models/TrenchA/A100.obj         group = TrenchA, name = A100 (file name)
//   context folders  TrenchP/34b35a/P_34b35a-model.obj
//                                                     group = TrenchP, name = 34b35a (folder name)
//
// In the Keros archive each photogrammetry model is named after the surface it records:
// the CLOSING (b) surface of one context is the OPENING (a) surface of the next, so the
// model belongs to the context being OPENED. Real names seen (Nov 2026):
//
//   D26-P_43B_61A-model        close 43,        open 61        -> P/61
//   P_67asu2b_68asu2a-model    close 67 ASU 2,  open 68 ASU 2  -> P/68
//   66b67a                     close 66,        open 67        -> P/67
//
//   pattern  (?:(\d+)(?:asu(\d+))?b[_-]?)?(\d+)(?:asu(\d+))?a(?![a-z0-9])   (case-insensitive)
//            {1} closing context  {2} its ASU (optional)  {3} OPENING context  {4} its ASU
//            The look-ahead requires the "a" not to be followed by a letter, so "68asu2a"
//            is read as context 68 ASU 2 (not context 2), "D26" is ignored, and a model
//            opening several contexts (X2B3A4A, Q_91B_86A_87A) belongs to the first (3, 86).
//   template {trench}/{3}   ("P/61"; the trench is part of the key because context numbers
//            repeat between trenches; it matches the contexts layer's model_key)
//
export const DEFAULT_NAMING = {
  layout: 'auto',                       // 'auto' | 'flat' | 'context'
  pattern: '(?:(\\d+)(?:asu(\\d+))?b[_-]?)?(\\d+)(?:asu(\\d+))?a(?![a-z])',
  // (until v0.6.4 the 'a' could not be followed by a digit, so X2B3A4A gave 4 instead of 3)
  template: '{trench}/{3}',
};

// Plain numbers as names. Many folders are simply the context number ("9", "10") or the two contexts either side of a
// surface ("21 22", "21_22", "21-22"): the first is the CLOSING context, the last the OPENING one, as in 21b22a, so the model
// belongs to the opening context (22). Used only when the naming pattern itself finds nothing, and switched off by
// naming.plain === false. A single trench letter in front (N6, N_6) is allowed. The groups are numbered like the default pattern: {1} closing, {2} its ASU, {3} opening, {4} its ASU.
// A single trench letter may come first ("N6", "N_6", "N21 N22"): it is only read past, the trench still comes from the folder.
export const PLAIN_NUMBERS = /^\s*(?:[a-z][\s_-]*)?(?:(\d+)(?:asu(\d+))?[\s_-]+(?:[a-z][\s_-]*)?)?(\d+)(?:asu(\d+))?\s*$/i;
function matchName(name, naming) {
  let m = null;
  try { m = new RegExp((naming?.pattern || '').trim() || '(?!)', 'i').exec(name); } catch { m = null; }
  if (m) return m;
  return naming?.plain === false ? null : PLAIN_NUMBERS.exec(name);
}

const parentOf = (dir) => dir.split('/').slice(0, -1).join('/');
const baseOf = (dir) => dir.split('/').pop();

/**
 * 'context' when OBJs sit one or two per folder across several folders that share a
 * parent (the per-context layout); otherwise 'flat'. Typical flat trench folders hold
 * many OBJs each, so the median number of OBJs per folder separates the two cleanly.
 */
export function detectLayout(models) {
  const perDir = new Map();
  for (const m of models) perDir.set(m.dir, (perDir.get(m.dir) || 0) + 1);
  const counts = [...perDir.values()].sort((a, b) => a - b);
  if (counts.length < 2) return 'flat';
  const median = counts[Math.floor(counts.length / 2)];
  const parents = new Set([...perDir.keys()].map(parentOf));
  return median <= 2 && parents.size < perDir.size ? 'context' : 'flat';
}

/** Group, display name and join key for one model. */
/** Trench code from a folder path: the nearest folder whose name starts with "Trench"
 *  (TrenchP/66b67a -> "P", models/Trench D3 -> "D3"); otherwise the last folder name. */
export function trenchCode(groupName) {
  const parts = String(groupName || '').split('/').filter(Boolean);
  const named = [...parts].reverse().find(p => /^\s*trench/i.test(p)) ?? parts.at(-1) ?? '';
  return named.replace(/^\s*trench[\s_-]*/i, '').trim().toUpperCase();
}

export function keyContext(group, rootName, dir) {
  const g = group || rootName;
  return { group: g, folder: baseOf(dir), trench: trenchCode(g) };
}

/** Decided per model, so both layouts can be mixed in one project:
 *  - a model directly in a folder named "Trench…" (TrenchP/P_30B_35A_model.obj) belongs to
 *    that trench and is named by its file, whatever the project's layout;
 *  - in the per-context layout the folder names the model; if the folder name does not
 *    follow the naming rule but the file name does (TrenchV/V_SoS/V_20B_27A_model.obj),
 *    the file name is used. */
export function describeModel(m, layout, naming, rootName, auto = false) {
  const inTrench = /^\s*trench/i.test(baseOf(m.dir));
  // auto: a model in a subfolder of a Trench folder (TrenchV/20b27a/x.obj) is a context folder
  const underTrench = /^\s*trench/i.test(baseOf(parentOf(m.dir)));
  const context = !inTrench && !!m.dir && (layout === 'context' || (auto && underTrench));
  const group = context ? parentOf(m.dir) : m.dir;
  let name = context ? baseOf(m.dir) || m.stem : m.stem;
  const extra = keyContext(group, rootName, m.dir);
  let key = applyKeyRule(name, naming, extra);
  if (key === name && name !== m.stem) {
    const k2 = applyKeyRule(m.stem, naming, extra);
    if (k2 !== m.stem) { name = m.stem; key = k2; }
  }
  return { group, name, key };
}

/** Apply pattern + template; invalid or non-matching patterns fall back to the name. */
export function applyKeyRule(name, naming, extra = {}) {
  const pattern = (naming?.pattern || '').trim();
  const template = (naming?.template || '').trim();
  if (!pattern || !template) return name;
  const match = matchName(name, naming);
  if (!match) return name;
  const out = template.replace(/\{(\d+|name|group|folder|trench)\}/g, (_, k) =>
    /^\d+$/.test(k) ? (match[+k] ?? '') : k === 'name' ? name : (extra[k] ?? ''));
  return out.trim() || name;
}

export function groupLabel(group, rootName) {
  return group.replace(/^models\/?/, '') || rootName || '(root)';
}

/**
 * Fill a template from a model name WITHOUT falling back to the name: used for extra
 * lookup parameters such as the closing context ({1}). Returns '' when the pattern does
 * not match or a referenced group is empty (e.g. "35a" has no closing context).
 */
export function nameParam(template, name, naming, extra = {}) {
  const match = matchName(name, naming);
  if (!match) return '';
  let missing = false;
  const out = String(template).replace(/\{(\d+|name|group|folder|trench)\}/g, (_, k) => {
    const v = /^\d+$/.test(k) ? match[+k] : k === 'name' ? name : extra[k];
    if (v === undefined || v === null || v === '') missing = true;
    return v ?? '';
  });
  return missing ? '' : out;
}

/** The previous default pattern, migrated to the new one when a project is opened. */
export const OLD_PATTERNS = ['(?:(\\d+)(?:asu(\\d+))?b[_-]?)?(\\d+)(?:asu(\\d+))?a(?![a-z0-9])'];
