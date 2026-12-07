/**
 * Stockage local persistant : OPFS (fichiers) si disponible, sinon IndexedDB (blobs).
 * Métadonnées (étalonnages, sessions, scans, réglages) : IndexedDB.
 * Rien ne quitte l'appareil.
 */
const DB_NAME = 'scanner3d';
const STORES = ['kv', 'blobs'] as const;
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
function tx<T>(store: typeof STORES[number], mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then((d) => new Promise<T>((res, rej) => {
    const r = fn(d.transaction(store, mode).objectStore(store));
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}

export const kv = {
  get: <T>(key: string) => tx<T | undefined>('kv', 'readonly', (s) => s.get(key)),
  set: (key: string, v: unknown) => tx('kv', 'readwrite', (s) => s.put(v, key)).then(() => undefined),
  del: (key: string) => tx('kv', 'readwrite', (s) => s.delete(key)).then(() => undefined),
  keys: (prefix = '') => tx<IDBValidKey[]>('kv', 'readonly', (s) => s.getAllKeys()).then((k) => (k as string[]).filter((x) => x.startsWith(prefix))),
};

let opfsRoot: Promise<FileSystemDirectoryHandle | null> | null = null;
function opfs(): Promise<FileSystemDirectoryHandle | null> {
  if (!opfsRoot) opfsRoot = (async () => {
    try {
      if (!navigator.storage || !navigator.storage.getDirectory) return null;
      const root = await navigator.storage.getDirectory();
      return await root.getDirectoryHandle('scanner3d', { create: true });
    } catch { return null; }
  })();
  return opfsRoot;
}
export const storageBackend = async () => ((await opfs()) ? 'OPFS' : 'IndexedDB');

async function dirFor(path: string, create: boolean): Promise<{ dir: FileSystemDirectoryHandle; name: string } | null> {
  const root = await opfs(); if (!root) return null;
  const parts = path.split('/').filter(Boolean); const name = parts.pop()!;
  let dir = root;
  for (const p of parts) dir = await dir.getDirectoryHandle(p, { create });
  return { dir, name };
}

export const blobs = {
  async put(path: string, data: Blob): Promise<void> {
    const d = await dirFor(path, true).catch(() => null);
    if (d) {
      try {
        const fh = await d.dir.getFileHandle(d.name, { create: true });
        const w = await fh.createWritable(); await w.write(data); await w.close(); return;
      } catch { /* repli IndexedDB (ex. Safari sans createWritable) */ }
    }
    await tx('blobs', 'readwrite', (s) => s.put(data, path));
  },
  async get(path: string): Promise<Blob | null> {
    const d = await dirFor(path, false).catch(() => null);
    if (d) { try { return await (await d.dir.getFileHandle(d.name)).getFile(); } catch { /* pas dans OPFS */ } }
    return (await tx<Blob | undefined>('blobs', 'readonly', (s) => s.get(path))) ?? null;
  },
  async del(path: string): Promise<void> {
    const d = await dirFor(path, false).catch(() => null);
    if (d) { try { await d.dir.removeEntry(d.name); } catch { /* absent */ } }
    await tx('blobs', 'readwrite', (s) => s.delete(path));
  },
  async delPrefix(prefix: string): Promise<void> {
    const root = await opfs();
    if (root) {
      const parts = prefix.split('/').filter(Boolean);
      try { let dir = root; for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p); await dir.removeEntry(parts[parts.length - 1], { recursive: true }); } catch { /* absent */ }
    }
    const keys = await tx<IDBValidKey[]>('blobs', 'readonly', (s) => s.getAllKeys());
    for (const k of keys) if (String(k).startsWith(prefix)) await tx('blobs', 'readwrite', (s) => s.delete(k));
  },
};

/** Demande le stockage persistant (évite l'éviction par le navigateur). */
export async function requestPersistence(): Promise<boolean> {
  try { return (await navigator.storage?.persist?.()) ?? false; } catch { return false; }
}
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try { const e = await navigator.storage?.estimate?.(); return e ? { usage: e.usage ?? 0, quota: e.quota ?? 0 } : null; } catch { return null; }
}

// ───────────────────────── modèles de données ─────────────────────────
export interface CalibRecord {
  key: string; width: number; height: number; mode: 'photo' | 'video';
  K: import('@core/camera/model').Intrinsics; rms: number; views: number; date: number; device: string;
}
export interface SessionFrame { id: number; w: number; h: number; t?: number; az?: number; el?: number; ok?: boolean }
export interface SessionRecord {
  id: string; name: string; created: number;
  source: 'camera-podium' | 'camera-main' | 'video' | 'photos';
  mode: 'photo' | 'video'; width: number; height: number;
  boardKind: 'ring' | 'a4'; frames: SessionFrame[]; tint: boolean;
  /** vidéo de secours enregistrée pendant la capture */
  hasBackupVideo?: boolean;
}
export interface ScanRecord {
  id: string; name: string; created: number; sessionId?: string;
  dims: [number, number, number]; triangles: number; watertight: boolean; volume: number;
  thumb?: string; notes?: string;
}
export interface Settings {
  printScale: number;      // taille mesurée du carré 50 mm / 50
  voice: boolean;
  tint: boolean;
  boardKind: 'ring' | 'a4';
  theme: 'auto' | 'dark' | 'light';
  maxHeight: number;
  preset: 'rapide' | 'standard' | 'fin';
  photometric: boolean;
}
export const DEFAULT_SETTINGS: Settings = { printScale: 1, voice: false, tint: false, boardKind: 'ring', theme: 'auto', maxHeight: 120, preset: 'standard', photometric: false };

export const settings = {
  async get(): Promise<Settings> { return { ...DEFAULT_SETTINGS, ...((await kv.get<Partial<Settings>>('settings')) ?? {}) }; },
  async set(patch: Partial<Settings>): Promise<Settings> { const s = { ...(await settings.get()), ...patch }; await kv.set('settings', s); return s; },
};
export const calibrations = {
  async list(): Promise<CalibRecord[]> { const ks = await kv.keys('calib/'); const out: CalibRecord[] = []; for (const k of ks) { const r = await kv.get<CalibRecord>(k); if (r) out.push(r); } return out.sort((a, b) => b.date - a.date); },
  get: (key: string) => kv.get<CalibRecord>('calib/' + key),
  put: (r: CalibRecord) => kv.set('calib/' + r.key, r),
  del: (key: string) => kv.del('calib/' + key),
};
export const sessions = {
  async list(): Promise<SessionRecord[]> { const ks = await kv.keys('session/'); const out: SessionRecord[] = []; for (const k of ks) { const r = await kv.get<SessionRecord>(k); if (r) out.push(r); } return out.sort((a, b) => b.created - a.created); },
  get: (id: string) => kv.get<SessionRecord>('session/' + id),
  put: (r: SessionRecord) => kv.set('session/' + r.id, r),
  async del(id: string) { await kv.del('session/' + id); await blobs.delPrefix(`sessions/${id}`); },
  frameBlob: (id: string, n: number) => blobs.get(`sessions/${id}/f${String(n).padStart(4, '0')}.jpg`),
  putFrame: (id: string, n: number, b: Blob) => blobs.put(`sessions/${id}/f${String(n).padStart(4, '0')}.jpg`, b),
  backupVideo: (id: string) => blobs.get(`sessions/${id}/backup.webm`),
  putBackupVideo: (id: string, b: Blob) => blobs.put(`sessions/${id}/backup.webm`, b),
};
export const scans = {
  async list(): Promise<ScanRecord[]> { const ks = await kv.keys('scan/'); const out: ScanRecord[] = []; for (const k of ks) { const r = await kv.get<ScanRecord>(k); if (r) out.push(r); } return out.sort((a, b) => b.created - a.created); },
  get: (id: string) => kv.get<ScanRecord>('scan/' + id),
  put: (r: ScanRecord) => kv.set('scan/' + r.id, r),
  async del(id: string) { await kv.del('scan/' + id); await blobs.del(`scans/${id}.stl`); },
  mesh: (id: string) => blobs.get(`scans/${id}.stl`),
  putMesh: (id: string, b: Blob) => blobs.put(`scans/${id}.stl`, b),
};
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
