// SPDX-License-Identifier: GPL-3.0-or-later
// Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
//
// Which backend answers the database calls (ikaros-mima#100):
//   local   server.py on this computer, with its own database connection (any PostGIS database). The default.
//   ikaros  the IKAROS API (PostgREST) with an IKAROS (Keycloak) sign-in: the hosted copy at /naucrate/.
// The hosted copy's container writes backend.json next to index.html (deploy/40-backend-json.sh). The desktop
// version has none, so nothing changes there. A desktop copy can use IKAROS too by putting a backend.json in app/
// (Git ignores it); its address must then be allowed on the Keycloak client.
//
// Loaded once, before the other modules (top-level await), like profile.js.

async function read() {
  try {
    const r = await fetch('backend.json', { cache: 'no-store' });
    if (r.ok) {
      const j = await r.json();
      if (j?.backend === 'ikaros' && j.api && j.keycloak?.url && j.keycloak?.realm && j.keycloak?.client) return j;
      if (j?.backend === 'ikaros') console.warn('backend.json: the ikaros backend needs api, keycloak.url, keycloak.realm and keycloak.client; using the local server');
    }
  } catch { /* no backend.json: the local server */ }
  return { backend: 'local' };
}

export const backend = await read();
export const hosted = backend.backend === 'ikaros';
