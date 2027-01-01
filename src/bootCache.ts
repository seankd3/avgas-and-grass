// Versioned IndexedDB cache for deterministic boot assets (home terrain square,
// horizon slice, and procedural textures) so repeat loads skip network & decode work.
// Safe no-op in Node/Vitest, private browsing, or quota-exhausted environments.

const DB_NAME = 'avgas-boot-cache'
const STORE_NAME = 'blobs'
const DB_VERSION = 1
export const BOOT_CACHE_SCHEMA = 'v1'

let dbPromise: Promise<IDBDatabase | null> | undefined

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  let idb: IDBFactory | undefined
  try {
    idb = typeof indexedDB !== 'undefined' ? indexedDB : undefined
  } catch {
    return (dbPromise = Promise.resolve(null))
  }
  if (!idb) return (dbPromise = Promise.resolve(null))
  dbPromise = new Promise((resolve) => {
    try {
      const req = idb.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

export async function cacheGet(key: string): Promise<ArrayBuffer | undefined> {
  const db = await openDb()
  if (!db) return undefined
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).get(`${BOOT_CACHE_SCHEMA}:${key}`)
      req.onsuccess = () => {
        const val = req.result
        if (val instanceof ArrayBuffer) resolve(val)
        else if (ArrayBuffer.isView(val)) resolve(val.buffer.slice(val.byteOffset, val.byteOffset + val.byteLength) as ArrayBuffer)
        else resolve(undefined)
      }
      req.onerror = () => resolve(undefined)
    } catch {
      resolve(undefined)
    }
  })
}

export async function cacheSet(key: string, value: ArrayBuffer | Uint8Array): Promise<void> {
  const db = await openDb()
  if (!db) return
  const payload = value instanceof ArrayBuffer
    ? value
    : value.byteOffset === 0 && value.byteLength === value.buffer.byteLength
      ? value.buffer
      : value.slice().buffer
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put(payload, `${BOOT_CACHE_SCHEMA}:${key}`)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch {
      resolve()
    }
  })
}
