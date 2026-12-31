// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// A scale bar for the 3D view. The length of the bar is read from the camera: how many metres one screen pixel covers at
// the point the view looks at (the target, the point the view turns about). For a section seen face-on, the target is on
// the section plane, so the bar is true for the section face. In the ordinary view the bar is always shown while
// moving about the site, but a perspective view has no single scale: things nearer than the target look larger and things
// farther look smaller. There the bar is true at the target only, so its label is marked "≈" (setRough).

/** Metres per CSS pixel at the target, for a perspective or an orthographic camera. */
export function metresPerPixel(camera, controls, heightPx) {
  if (!heightPx) return 0;
  if (camera.isOrthographicCamera) return (camera.top - camera.bottom) / camera.zoom / heightPx;
  const d = Math.abs(camera.getWorldDirection(new camera.position.constructor()).dot(controls.target.clone().sub(camera.position)));
  return 2 * d * Math.tan(camera.fov * Math.PI / 360) / heightPx;
}
/** A round length (1, 2 or 5 × a power of ten, in metres) whose bar is about `want` px wide. */
export function niceLength(mpp, want = 110) {
  if (!(mpp > 0)) return 0;
  const raw = mpp * want, p = Math.pow(10, Math.floor(Math.log10(raw)));
  return [1, 2, 5, 10].map(m => m * p).reduce((a, b) => Math.abs(b - raw) < Math.abs(a - raw) ? b : a);
}
export function lengthLabel(m) {
  if (m >= 1000) return `${+(m / 1000).toPrecision(3)} km`;
  if (m >= 1) return `${+m.toPrecision(3)} m`;
  return `${+(m * 100).toPrecision(3)} cm`;
}

export function createScaleBar(container, camera, controls, canvas) {
  const el = document.createElement('div');
  el.className = 'scalebar'; el.hidden = true;
  el.innerHTML = '<span class="sb-lbl"></span><div class="sb-bar"></div>';
  container.appendChild(el);
  const lbl = el.querySelector('.sb-lbl'), bar = el.querySelector('.sb-bar');
  let on = false, last = null, rough = false;
  /** What to draw now: { m, px, label } or null. */
  function measure() {
    const h = canvas.clientHeight, mpp = metresPerPixel(camera, controls, h), m = niceLength(mpp);
    return m ? { m, px: m / mpp, label: (rough && !camera.isOrthographicCamera ? '≈ ' : '') + lengthLabel(m) } : null;
  }
  function update() {
    if (!on) return;
    last = measure(); el.hidden = !last;
    if (last) { bar.style.width = `${Math.round(last.px)}px`; lbl.textContent = last.label; }
  }
  controls.addEventListener('change', update);
  new ResizeObserver(update).observe(container);
  return {
    el, update,
    /** In a perspective view that is not a section face, the length holds at the target only: say so with "≈". */
    setRough(v) { rough = !!v; if (on) update(); },
    setOn(v) { on = !!v; el.hidden = !on; if (on) update(); },
    /** Draw the bar onto an exported image: bottom left, k = export pixels per CSS pixel. */
    drawTo(ctx, k, outH) {
      if (!on) return; const s = measure(); if (!s) return;
      const x = 14 * k, y = outH - 52 * k, w = s.px * k;
      ctx.font = `${Math.round(12 * k)}px system-ui, sans-serif`;
      const tw = Math.max(w, ctx.measureText(s.label).width);
      ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillRect(x - 6 * k, y - 20 * k, tw + 12 * k, 32 * k);
      ctx.fillStyle = '#222'; ctx.textBaseline = 'alphabetic'; ctx.fillText(s.label, x, y - 6 * k);
      ctx.fillRect(x, y, w, 3 * k); ctx.fillRect(x, y - 3 * k, 2 * k, 9 * k); ctx.fillRect(x + w - 2 * k, y - 3 * k, 2 * k, 9 * k);
    },
  };
}
