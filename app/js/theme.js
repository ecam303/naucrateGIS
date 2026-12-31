// Naucrate v0.9.15 theme helper: the "3D background colour" setting (Settings pane).
// A viewing preference of this computer (localStorage), white by default. main.js listens for 'web3dgis-bg' and repaints.
const KEY = 'web3dgis.bg';
const get = () => { try { return localStorage.getItem(KEY) || '#ffffff'; } catch { return '#ffffff'; } };
const input = document.getElementById('set-bg');
const reset = document.getElementById('set-bg-reset');
const changed = () => window.dispatchEvent(new Event('web3dgis-bg'));
if (input) {
  input.value = get();
  input.addEventListener('input', (e) => { try { localStorage.setItem(KEY, e.target.value); } catch { /* private mode */ } changed(); });
  reset?.addEventListener('click', () => { try { localStorage.removeItem(KEY); } catch { /* private mode */ } input.value = '#ffffff'; changed(); });
}
