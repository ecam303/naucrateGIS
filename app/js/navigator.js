// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Orientation navigator (as in ArcGIS Pro): a small control in the corner of the 3D view.
//
//   outer ring   compass: N always points to grid north. Drag it to turn the view around
//                the point you look at; click N to face north again (the tilt is kept).
//   centre disc  drag it to orbit: left / right turns, up / down tilts (plan view at the top).
//                Double-click: plan view, north up.
//   arrows       pan the view (hold to keep moving).
//   + / −        zoom in / out.
//
// The scene is Z-up (UTM east = x, north = y, height = z) and the camera orbits
// controls.target (OrbitControls), so every action is written as a change of the camera's
// spherical position around that target: radius r, azimuth az (counter-clockwise from east)
// and polar angle pol (0 = looking straight down). Nothing is drawn by WebGL: the control is
// a small SVG, updated when the camera changes, so it costs nothing while the view is still.


export function createNavigator(container, camera, controls, requestRender) {
  const el = document.createElement('div');
  el.className = 'nav3d';
  el.innerHTML = `
    <svg viewBox="-68 -68 136 136" width="112" height="112" aria-label="Orientation navigator">
      <g class="nav-ring" data-part="ring">
        <circle r="54" class="nav-ring-bg"/>
        <circle r="40" class="nav-ring-in"/>
        ${[45, 135, 225, 315].map(a => `<line x1="0" y1="-42" x2="0" y2="-52" transform="rotate(${a})" class="nav-tick"/>`).join('')}
        <g class="nav-n" data-part="north"><circle cy="-54" r="13" class="nav-n-hit"/><path d="M0,-66 L6,-56 L-6,-56 Z" class="nav-n-arrow"/><text y="-47" class="nav-lbl nav-lbl-n">N</text></g>
        <text y="47" class="nav-lbl">S</text>
        <text x="47" class="nav-lbl">E</text>
        <text x="-47" class="nav-lbl">W</text>
      </g>
      <g class="nav-pan">
        ${[['up', 0], ['right', 90], ['down', 180], ['left', 270]].map(([d, a]) =>
          `<path data-pan="${d}" transform="rotate(${a})" d="M0,-37 L7,-28 L-7,-28 Z" class="nav-arrow"/>`).join('')}
      </g>
      <circle r="20" class="nav-disc" data-part="disc"/>
      <circle r="4" class="nav-tilt" data-part="disc"/>
    </svg>
    <div class="nav-zoom"><button data-z="in" title="Zoom in">+</button><button data-z="out" title="Zoom out">−</button></div>`;
  container.appendChild(el);
  const ring = el.querySelector('.nav-ring'), tiltDot = el.querySelector('.nav-tilt');
  el.querySelectorAll('.nav-lbl').forEach(t => { t.setAttribute('text-anchor', 'middle'); t.setAttribute('dominant-baseline', 'middle'); });

  const sph = () => {
    const o = camera.position.clone().sub(controls.target);
    const r = o.length() || 1;
    return { o, r, az: Math.atan2(o.y, o.x), pol: Math.acos(Math.max(-1, Math.min(1, o.z / r))) };
  };
  const setSph = (r, az, pol) => {
    const maxPol = Math.min(controls.maxPolarAngle ?? Math.PI, Math.PI - 0.01);
    pol = Math.max(0.0005, Math.min(maxPol, pol));
    r = Math.max(controls.minDistance || 0.01, Math.min(controls.maxDistance || Infinity, r));
    camera.position.set(controls.target.x + r * Math.sin(pol) * Math.cos(az),
                        controls.target.y + r * Math.sin(pol) * Math.sin(az),
                        controls.target.z + r * Math.cos(pol));
    camera.lookAt(controls.target);
    controls.update(); requestRender(); update();
  };
  /** The view's heading: the compass bearing the camera looks towards (clockwise from north). */
  function update() {
    const { o, pol } = sph();
    const bearing = Math.atan2(-o.x, -o.y) * 180 / Math.PI;
    ring.setAttribute('transform', `rotate(${(-bearing).toFixed(2)})`);
    // the dot in the disc moves down as the view tilts away from plan view
    tiltDot.setAttribute('cy', String((pol / (Math.PI / 2)) * 14));
    el.title = `Facing ${Math.round((bearing + 360) % 360)}°, tilt ${Math.round(pol * 180 / Math.PI)}° from plan view`;
  }
  controls.addEventListener('change', update);

  const centre = () => { const b = el.querySelector('svg').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; };
  const angleAt = (e) => { const [cx, cy] = centre(); return Math.atan2(e.clientY - cy, e.clientX - cx); };
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    const part = e.target.closest('[data-part]')?.dataset.part, pan = e.target.closest('[data-pan]')?.dataset.pan;
    if (pan) { startPan(pan); e.preventDefault(); return; }
    if (!part) return;
    el.setPointerCapture(e.pointerId);
    drag = { part, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, a: angleAt(e), moved: false };
    e.preventDefault(); e.stopPropagation();
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { r, az, pol } = sph();
    if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 5) drag.moved = true;
    // clicking N: a small wobble of the hand must not turn the view (or cancel the click)
    if (drag.part === 'north' && !drag.moved) return;
    if (drag.part === 'disc') {
      setSph(r, az - (e.clientX - drag.x) * 0.012, pol - (e.clientY - drag.y) * 0.012);
      drag.x = e.clientX; drag.y = e.clientY;
    } else {
      // the ring follows the pointer around the centre: the view turns with it
      const a = angleAt(e); let d = a - drag.a;
      if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI;
      setSph(r, az + d, pol); drag.a = a;
    }
  });
  // a double-click is detected here: with the pointer captured, the browser's own dblclick
  // event no longer names the disc as its target
  let lastDiscClick = 0;
  el.addEventListener('pointerup', () => {
    if (drag && !drag.moved && drag.part === 'north') faceNorth();
    if (drag && !drag.moved && drag.part === 'disc') {
      const now = performance.now();
      if (now - lastDiscClick < 400) { planView(); lastDiscClick = 0; } else lastDiscClick = now;
    }
    drag = null; stopPan();
  });
  el.addEventListener('pointerleave', stopPan);
  el.querySelectorAll('[data-z]').forEach(b => b.onclick = () => { const { r, az, pol } = sph(); setSph(r * (b.dataset.z === 'in' ? 0.75 : 1.33), az, pol); });

  /** Click N: turn the view to face north (keeping the tilt and distance), smoothly. */
  function faceNorth() {
    const { r, az, pol } = sph(), goal = -Math.PI / 2;
    let d = goal - az; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    const t0 = performance.now(), T = 350;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / T), e = k * k * (3 - 2 * k);
      setSph(r, az + d * e, pol);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    // a slow or hidden page may skip frames: make sure the view ends facing north
    setTimeout(() => { const s = sph(); if (Math.abs(((s.az - goal) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI) > 1e-6) setSph(s.r, goal, s.pol); }, T + 400);
  }
  function planView() { const { r } = sph(); setSph(r, -Math.PI / 2, 0.0005); }
  let panTimer = null;
  function panStep(dir) {
    const { o, r } = sph();
    // screen directions on the ground: "up" = the way the camera faces, flattened
    const fwd = { x: -o.x, y: -o.y }; let L = Math.hypot(fwd.x, fwd.y);
    if (L < 1e-9) { const az = Math.atan2(o.y, o.x); fwd.x = -Math.cos(az); fwd.y = -Math.sin(az); L = 1; }   // plan view: camera's up
    fwd.x /= L; fwd.y /= L;
    const right = { x: fwd.y, y: -fwd.x }, s = r * 0.04;
    const v = { up: [fwd.x, fwd.y], down: [-fwd.x, -fwd.y], right: [right.x, right.y], left: [-right.x, -right.y] }[dir];
    controls.target.x += v[0] * s; controls.target.y += v[1] * s;
    camera.position.x += v[0] * s; camera.position.y += v[1] * s;
    controls.update(); requestRender(); update();
  }
  function startPan(dir) { stopPan(); panStep(dir); panTimer = setInterval(() => panStep(dir), 60); }
  function stopPan() { if (panTimer) { clearInterval(panTimer); panTimer = null; } }

  update();
  return { el, update, faceNorth, planView, setHidden: (h) => { el.hidden = h; } };
}
