'use strict';
/* Local phone storage (IndexedDB). Contacts, recents, chats, greeting, voicemails and
   settings never leave the device. */
const DB = (() => {
  let db;
  const STORES = {
    kv: {},
    contacts: { keyPath: 'number' },
    recents: { keyPath: 'id' },
    messages: { keyPath: 'id', index: ['peer', 'ts'] },
    voicemails: { keyPath: 'id' },
  };

  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('familyphone', 2);
      req.onupgradeneeded = () => {
        const d = req.result;
        for (const [name, cfg] of Object.entries(STORES)) {
          if (d.objectStoreNames.contains(name)) continue;
          const s = d.createObjectStore(name, cfg.keyPath ? { keyPath: cfg.keyPath } : undefined);
          (cfg.index || []).forEach(i => s.createIndex(i, i));
        }
      };
      req.onsuccess = () => { db = req.result; resolve(); };
      req.onerror = () => reject(req.error);
    });
  }

  function run(store, mode, fn) {
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      let out;
      try { out = fn(t.objectStore(store)); } catch (e) { reject(e); return; }
      t.oncomplete = () => resolve(out && 'result' in out ? out.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  return {
    open,
    get: (s, k) => run(s, 'readonly', o => o.get(k)),
    put: (s, v, k) => run(s, 'readwrite', o => o.put(v, k)),
    putMany: (s, arr) => run(s, 'readwrite', o => { arr.forEach(v => o.put(v)); }),
    del: (s, k) => run(s, 'readwrite', o => o.delete(k)),
    all: s => run(s, 'readonly', o => o.getAll()),
    byPeer: peer => run('messages', 'readonly', o => o.index('peer').getAll(peer)),
    clear: s => run(s, 'readwrite', o => o.clear()),
    async wipeAll() { for (const s of Object.keys(STORES)) await this.clear(s); },
    kvGet: async (k, d) => { const v = await run('kv', 'readonly', o => o.get(k)); return v === undefined ? d : v; },
    kvSet: (k, v) => run('kv', 'readwrite', o => o.put(v, k)),
  };
})();

const uid = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
