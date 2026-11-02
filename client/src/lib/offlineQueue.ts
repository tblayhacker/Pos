export type OfflineKind = "sale" | "purchase";
export type OfflineStatus = "queued" | "conflicted";
export type OfflineOperation<T = unknown> = { id: string; ownerId: number; kind: OfflineKind; status: OfflineStatus; payload: T; createdAt: string };
type EncryptedRecord = { id: string; ownerId?: number; kind: OfflineKind; status?: OfflineStatus; createdAt: string; iv: ArrayBuffer; ciphertext: ArrayBuffer };
type SnapshotRecord = { id: string; iv: ArrayBuffer; ciphertext: ArrayBuffer; updatedAt: string };
const DB_NAME = "branchpos-device-v1";
const pendingKeys = new Map<string, Promise<CryptoKey>>();
function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("التخزين الآمن غير متاح في هذا المتصفح"));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => { const db = request.result; for (const name of ["keys", "queue", "snapshots"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: "id" }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("تعذر فتح التخزين المحلي"));
  });
}
function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error ?? new Error("تعذر إكمال التخزين المحلي")); });
}
function validOwner(ownerId: number) { if (!Number.isSafeInteger(ownerId) || ownerId <= 0) throw new Error("يلزم حساب موثق للتخزين المحلي"); }
async function getKey(db: IDBDatabase, ownerId: number, scope = "device-key"): Promise<CryptoKey> {
  const id = `${scope}:${ownerId}`;
  let pending = pendingKeys.get(id);
  if (!pending) {
    pending = (async () => {
      const saved = await requestValue(db.transaction("keys", "readonly").objectStore("keys").get(id)) as { id: string; key: CryptoKey } | undefined;
      if (saved?.key) return saved.key;
      const candidate = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      // Recheck inside one serialized read/write transaction, so other tabs cannot replace the winning key.
      const transaction = db.transaction("keys", "readwrite");
      const store = transaction.objectStore("keys");
      const existing = await requestValue(store.get(id)) as { id: string; key: CryptoKey } | undefined;
      if (existing?.key) return existing.key;
      await requestValue(store.put({ id, key: candidate }));
      return candidate;
    })();
    pendingKeys.set(id, pending);
    pending.catch(() => pendingKeys.delete(id));
  }
  return pending;
}
async function encryptJson(db: IDBDatabase, value: unknown, ownerId: number, scope = "device-key") {
  const key = await getKey(db, ownerId, scope);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value)));
  return { iv: iv.buffer, ciphertext };
}
async function decryptJson<T>(db: IDBDatabase, record: { iv: ArrayBuffer; ciphertext: ArrayBuffer }, ownerId: number, scope = "device-key"): Promise<T> {
  const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv: record.iv }, await getKey(db, ownerId, scope), record.ciphertext);
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}
export async function enqueue<T>(kind: OfflineKind, payload: T, ownerId: number): Promise<OfflineOperation<T>> {
  validOwner(ownerId); const db = await openDb();
  try {
    const operation: OfflineOperation<T> = { id: crypto.randomUUID(), ownerId, kind, status: "queued", payload, createdAt: new Date().toISOString() };
    const sealed = await encryptJson(db, payload, ownerId);
    await requestValue(db.transaction("queue", "readwrite").objectStore("queue").put({ id: operation.id, ownerId, kind, status: "queued", createdAt: operation.createdAt, ...sealed } satisfies EncryptedRecord));
    return operation;
  } finally { db.close(); }
}
export async function readQueue(ownerId: number, includeConflicted = false): Promise<OfflineOperation[]> {
  validOwner(ownerId); const db = await openDb();
  try {
    const records = await requestValue(db.transaction("queue", "readonly").objectStore("queue").getAll()) as EncryptedRecord[];
    const owned = records.filter(record => record.ownerId === ownerId && (includeConflicted || (record.status ?? "queued") === "queued"));
    const operations = await Promise.all(owned.map(async record => ({ id: record.id, ownerId, kind: record.kind, status: record.status ?? "queued", createdAt: record.createdAt, payload: await decryptJson(db, record, ownerId) })));
    return operations.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } finally { db.close(); }
}
export async function removeQueued(id: string, ownerId: number): Promise<void> {
  validOwner(ownerId); const db = await openDb();
  try { const store = db.transaction("queue", "readwrite").objectStore("queue"); const record = await requestValue(store.get(id)) as EncryptedRecord | undefined; if (record?.ownerId === ownerId && record.status !== "conflicted") await requestValue(store.delete(id)); }
  finally { db.close(); }
}
export async function markConflicted(id: string, ownerId: number): Promise<void> {
  validOwner(ownerId); const db = await openDb();
  try { const store = db.transaction("queue", "readwrite").objectStore("queue"); const record = await requestValue(store.get(id)) as EncryptedRecord | undefined; if (record?.ownerId === ownerId) await requestValue(store.put({ ...record, status: "conflicted" })); }
  finally { db.close(); }
}
async function countByStatus(ownerId: number, status: OfflineStatus): Promise<number> {
  validOwner(ownerId); const db = await openDb();
  try { const records = await requestValue(db.transaction("queue", "readonly").objectStore("queue").getAll()) as EncryptedRecord[]; return records.filter(record => record.ownerId === ownerId && (record.status ?? "queued") === status).length; }
  finally { db.close(); }
}
export const getQueueCount = (ownerId: number) => countByStatus(ownerId, "queued");
export const getConflictCount = (ownerId: number) => countByStatus(ownerId, "conflicted");
export async function writeSnapshot(ownerId: number, branchId: number, snapshot: unknown): Promise<void> {
  validOwner(ownerId); validOwner(branchId); const db = await openDb();
  try { const sealed = await encryptJson(db, snapshot, ownerId, `snapshot-key:${branchId}`); await requestValue(db.transaction("snapshots", "readwrite").objectStore("snapshots").put({ id: `${ownerId}:${branchId}`, updatedAt: new Date().toISOString(), ...sealed } satisfies SnapshotRecord)); }
  finally { db.close(); }
}
export async function readSnapshot<T>(ownerId: number, branchId: number): Promise<T | null> {
  validOwner(ownerId); validOwner(branchId); const db = await openDb();
  try { const record = await requestValue(db.transaction("snapshots", "readonly").objectStore("snapshots").get(`${ownerId}:${branchId}`)) as SnapshotRecord | undefined; return record ? await decryptJson<T>(db, record, ownerId, `snapshot-key:${branchId}`) : null; }
  finally { db.close(); }
}
