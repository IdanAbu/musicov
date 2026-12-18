// Musicov — local storage on this device (IndexedDB, with an in-memory fallback)
const mem = { tracks: new Map(), playlists: new Map(), blobs: new Map(), art: new Map(), kv: new Map() };
let db = null;
export let persistent = false;

export async function init() {
  try {
    db = await new Promise((res, rej) => {
      const rq = indexedDB.open('musicov', 1);
      rq.onupgradeneeded = () => {
        const d = rq.result;
        if (!d.objectStoreNames.contains('tracks')) d.createObjectStore('tracks', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('playlists')) d.createObjectStore('playlists', { keyPath: 'id' });
        for (const n of ['blobs', 'art', 'kv']) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n);
      };
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
      rq.onblocked = () => rej(new Error('blocked'));
      setTimeout(() => rej(new Error('timeout')), 5000);
    });
    persistent = true;
  } catch (e) {
    console.warn('IndexedDB unavailable, using memory', e);
    db = null;
    persistent = false;
  }
}

function run(store, mode, fn) {
  return new Promise((res, rej) => {
    let out;
    const t = db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('abort'));
  });
}

export function get(s, k) {
  if (!db) return Promise.resolve(mem[s].get(k));
  return run(s, 'readonly', st => st.get(k));
}
export function all(s) {
  if (!db) return Promise.resolve([...mem[s].values()]);
  return run(s, 'readonly', st => st.getAll());
}
export function put(s, v, k) {
  if (!db) { mem[s].set(k === undefined ? v.id : k, v); return Promise.resolve(); }
  return run(s, 'readwrite', st => (k === undefined ? st.put(v) : st.put(v, k)));
}
export function del(s, k) {
  if (!db) { mem[s].delete(k); return Promise.resolve(); }
  return run(s, 'readwrite', st => st.delete(k));
}
export function clear(s) {
  if (!db) { mem[s].clear(); return Promise.resolve(); }
  return run(s, 'readwrite', st => st.clear());
}
