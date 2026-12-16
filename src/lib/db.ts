import type { Track } from '../types';

/* Tiny IndexedDB wrapper — stores local audio Blobs + metadata so the
   library survives restarts with zero account / zero server. */

const DB_NAME = 'zelix-db';
const STORE = 'tracks';
const META = 'meta';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // IndexedDB is missing in some WebViews / private modes — fail fast so
    // boot can fall back to the empty-library UI instead of hanging forever.
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
    let req: IDBOpenDBRequest;
    try { req = indexedDB.open(DB_NAME, 1); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    // Another tab holding an old version can block the open indefinitely.
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        t.oncomplete = () => db.close();
      }),
  );
}

export const db = {
  async loadTracks(): Promise<Track[]> {
    try {
      const rows = await tx<Track[]>(STORE, 'readonly', (s) => s.getAll() as IDBRequest<Track[]>);
      return (rows || []).sort((a, b) => a.addedAt - b.addedAt);
    } catch {
      return [];
    }
  },
  async putTrack(track: Track): Promise<void> {
    try { await tx(STORE, 'readwrite', (s) => s.put(track)); } catch { /* quota — keep playing from memory */ }
  },
  async putTracks(tracks: Track[]): Promise<void> {
    for (const t of tracks) await db.putTrack(t);
  },
  async deleteTrack(id: string): Promise<void> {
    try { await tx(STORE, 'readwrite', (s) => s.delete(id)); } catch { /* noop */ }
  },
  async clearLocal(): Promise<void> {
    const all = await db.loadTracks();
    for (const t of all) if (t.source === 'local') await db.deleteTrack(t.id);
  },
  async getMeta<T>(key: string): Promise<T | null> {
    try {
      const row = await tx<{ key: string; value: T } | undefined>(META, 'readonly', (s) => s.get(key) as IDBRequest<{ key: string; value: T } | undefined>);
      return row ? row.value : null;
    } catch { return null; }
  },
  async setMeta(key: string, value: unknown): Promise<void> {
    try { await tx(META, 'readwrite', (s) => s.put({ key, value })); } catch { /* noop */ }
  },
};

/* ---- localStorage for lightweight prefs (fast, synchronous launch) ---- */
export function loadPref<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`zelix:${key}`);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch { return fallback; }
}
export function savePref(key: string, value: unknown): void {
  try { localStorage.setItem(`zelix:${key}`, JSON.stringify(value)); } catch { /* noop */ }
}
