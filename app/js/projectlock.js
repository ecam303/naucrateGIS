// SPDX-License-Identifier: GPL-3.0-or-later
// Who is editing a shared project folder (for example on a NAS)? A small lock file, project.3dgis.lock, names the person and is
// refreshed every 30 s while the project is open. Someone else opening the project sees who has it and opens it read-only
// (nothing can be saved) or takes over. A lock that has not been refreshed for 2.5 minutes (crash, power cut) is ignored.
// Autosave and Ctrl+S both go through folder.writeProject, which refuses while the project is read-only.
const BEAT_MS = 30000, STALE_MS = 150000;
const sid = (() => { try { let v = sessionStorage.getItem('naucrate.session'); if (!v) { v = Math.random().toString(36).slice(2) + Date.now().toString(36); sessionStorage.setItem('naucrate.session', v); } return v; } catch { return Math.random().toString(36).slice(2); } })();   // kept across a page refresh, so a refresh does not meet its own lock
export const SESSION = sid;
const fmtT = (iso) => { try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

export function userName() {
  let n = ''; try { n = localStorage.getItem('naucrate.userName') || ''; } catch { /* private mode */ }
  if (!n) { n = (window.prompt('Your name, shown to others who open this project while you have it open:', '') || '').trim(); if (n) try { localStorage.setItem('naucrate.userName', n); } catch { /* ignore */ } }
  return n || 'Someone';
}

export function createProjectLock({ getFolder, isDirty, saveCopyNow, toast, setMsg, onReadOnly, choose }) {
  let timer = null, owner = null;                           // owner: the folder this page holds the lock of
  const mine = (user) => ({ id: sid, user, since: new Date().toISOString(), beat: new Date().toISOString() });
  const fresh = (l) => l && l.id !== sid && Date.now() - new Date(l.beat || 0).getTime() < STALE_MS;
  let me = null;
  const stop = () => { clearInterval(timer); timer = null; };
  async function beat() {
    const f = owner; if (!f || f !== getFolder()) return;
    try {
      const l = await f.readLock();
      if (l && l.id !== sid) {                              // somebody took over
        stop(); owner = null; f.readOnly = true;
        let copy = ''; try { if (isDirty()) copy = await saveCopyNow(); } catch { /* ignore */ }
        onReadOnly(true, l.user);
        toast(`${l.user || 'Someone'} has taken over editing. This copy is now read-only.${copy ? ` Your unsaved changes were kept as ${copy}.` : ''}`, 'warn'); return;
      }
      await f.writeLock({ ...(l || me), id: sid, user: me.user, since: me.since, beat: new Date().toISOString() });
    } catch (e) { console.warn('lock refresh failed', e); }
  }
  async function take(f) {
    me = mine(userName()); f.readOnly = false; await f.writeLock(me); owner = f; stop(); timer = setInterval(beat, BEAT_MS); onReadOnly(false);
  }
  return {
    /** Called when a project folder has been opened. Returns 'edit' | 'readonly' | 'none' (not a shared-capable folder). */
    async acquire(f) {
      await this.release();
      if (!f || f.kind !== 'fsa' || !f.root) { if (f) f.readOnly = false; onReadOnly(false); return 'none'; }
      let l = null; try { l = await f.readLock(); } catch { /* none */ }
      if (fresh(l)) {
        const c = await (choose || defaultChoose)(l);
        if (c !== 'takeover') { f.readOnly = true; onReadOnly(true, l.user); setMsg(`Read-only: ${l.user || 'someone'} has this project open.`); return 'readonly'; }
      }
      try { await take(f); } catch (e) { f.readOnly = false; console.warn('lock not written', e); return 'none'; }
      return 'edit';
    },
    async takeOver() { const f = getFolder(); if (!f) return; const l = await f.readLock(); if (fresh(l) && !window.confirm(`${l.user || 'Someone'} has this project open. Take over editing? Anything they have not saved will be kept as a copy on their side, and their window becomes read-only.`)) return; await take(f); toast('You are now editing this project.'); },
    async release() { stop(); const f = owner; owner = null; if (f) { try { const l = await f.readLock(); if (!l || l.id === sid) await f.removeLock(); } catch { /* ignore */ } } },
    get owner() { return !!owner; },
    beat,
  };
}
function defaultChoose(l) {
  const msg = `${l.user || 'Someone'} has this project open (since ${fmtT(l.since)}, last active ${fmtT(l.beat)}).\n\nOK = open it read-only (safe: you can look, nothing can be saved)\nCancel = more options`;
  if (window.confirm(msg)) return 'readonly';
  return window.confirm(`Take over editing from ${l.user || 'them'}?\n\nOK = take over (their window becomes read-only)\nCancel = open read-only`) ? 'takeover' : 'readonly';
}
