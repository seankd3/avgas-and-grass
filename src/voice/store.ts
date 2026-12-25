import type { Chunk, Store } from './uplink'

/** IndexedDB, since the audio is too big for the other storage. Without it chunks live in memory. */
export function browserStore(name = 'gg-voice'): Store {
  const table = 'chunks'
  let db: Promise<IDBDatabase> | undefined
  const open = () => (db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(table, { keyPath: 'at' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  }))
  const write = (change: (chunks: IDBObjectStore) => void) =>
    void open().then((d) => change(d.transaction(table, 'readwrite').objectStore(table))).catch(() => {})
  return {
    load: async () => {
      const request = (await open()).transaction(table).objectStore(table).getAll() as IDBRequest<Chunk[]>
      return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    },
    put: (chunk) => write((chunks) => chunks.put(chunk)),
    drop: (at) => write((chunks) => chunks.delete(at)),
  }
}
