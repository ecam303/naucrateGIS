// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Runs one heavy, pure geoprocessing function in a Web Worker so the page stays responsive and the processing bar can show a real percentage.
// Message in:  { mod: './geotools.js', fn: 'bufferFeatures', args: [...] }
// Messages out: { progress: 0..1, text? } while it works, then { result } or { error }.
// The function reports its own progress with globalThis.__progress(fraction, text?) (a no-op on the main thread, so the same code runs in both).
self.onmessage = async (e) => {
  const { mod, fn, args } = e.data;
  try {
    globalThis.__progress = (f, text) => self.postMessage({ progress: f, text });
    const m = await import(mod);
    if (typeof m[fn] !== 'function') throw new Error(`${fn} is not in ${mod}`);
    const result = await m[fn](...args);
    self.postMessage({ result });
  } catch (err) { self.postMessage({ error: err?.message || String(err) }); }
};
