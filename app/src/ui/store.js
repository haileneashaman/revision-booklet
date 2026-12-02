// Browser storage. Only non-personal things are stored:
//   IndexedDB: bank packs (SQA papers, no pupil data) and the school crest
//   localStorage: settings (no pupil data)
// Pupil data is never stored anywhere; it lives in memory until the page is reloaded.

const DB = 'revision-booklets';
let dbp = null;

function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('packs');
        req.result.createObjectStore('assets');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r && 'result' in r ? r.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Storage was refused.'));
  });
}

export async function listPacks() {
  try {
    const d = await db();
    return await new Promise((resolve, reject) => {
      const out = [];
      const req = d.transaction('packs').objectStore('packs').openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return resolve(out);
        out.push({ key: c.key, meta: c.value.meta, saved: c.value.saved });
        c.continue();
      };
      req.onerror = () => reject(req.error);
    });
  } catch { return []; }
}
export const savePack = (key, meta, bytes) => tx('packs', 'readwrite', (s) => s.put({ meta, bytes, saved: Date.now() }, key));
export const getPack = (key) => tx('packs', 'readonly', (s) => s.get(key));
export const deletePack = (key) => tx('packs', 'readwrite', (s) => s.delete(key));

export const saveCrest = (crest) => tx('assets', 'readwrite', (s) => s.put(crest, 'crest'));
export const getCrest = async () => { try { return await tx('assets', 'readonly', (s) => s.get('crest')); } catch { return null; } };
export const deleteCrest = () => tx('assets', 'readwrite', (s) => s.delete('crest'));

const SETTINGS_KEY = 'revision-booklets-settings';
export function loadSettings(defaults) {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return { ...defaults, ...s };
  } catch { return { ...defaults }; }
}
export function saveSettings(s) {
  const { include, ...kept } = s;                        // "Include in booklet" switches are not remembered (brief 11)
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(kept)); } catch { /* storage blocked: settings just won't persist */ }
}
