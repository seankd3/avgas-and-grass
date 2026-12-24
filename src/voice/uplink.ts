// Carries the microphone to the dev server a chunk at a time, in order. A chunk is kept until the
// server has it, in the browser's own storage too while the server is away, so what is said during
// a restart still arrives after it, and after the page has reloaded.

export type Chunk = { at: number; hidden: boolean; audio: ArrayBuffer; headers: Record<string, string> }
/** Chunks waiting from before a reload. `at`, when the chunk began, names it. */
export interface Store {
  load(): Promise<Chunk[]>
  put(chunk: Chunk): void
  drop(at: number): void
}

const most = 300 // chunks held, about five minutes and 10 MB
const retryEvery = 2000

export class Uplink {
  private queue: (Chunk | 'end')[] = []
  private kept = new Set<number>()
  private busy = false
  private away = false
  private problem = ''
  private readonly ready: Promise<void>

  constructor(
    private readonly channel: string,
    private readonly store: Store,
    private readonly report: (problem: string) => void,
  ) {
    this.ready = store.load().then(
      (left) => {
        for (const c of left) this.kept.add(c.at)
        this.queue.unshift(...left.sort((a, b) => a.at - b.at))
        this.trim()
        if (left.length) void this.drain()
      },
      () => {},
    )
  }

  send(chunk: Chunk) {
    this.queue.push(chunk)
    if (this.away) this.keep(chunk)
    this.trim()
    void this.drain()
  }
  /** The microphone was turned off: the server can finish the note. */
  end() {
    this.queue.push('end')
    void this.drain()
  }

  private keep(chunk: Chunk) {
    if (this.kept.has(chunk.at)) return
    this.kept.add(chunk.at)
    this.store.put(chunk)
  }
  private forget(item: Chunk | 'end') {
    if (item !== 'end' && this.kept.delete(item.at)) this.store.drop(item.at)
  }
  private trim() {
    while (this.queue.length > most) this.forget(this.queue.shift()!)
  }

  private async drain() {
    if (this.busy) return
    this.busy = true
    await this.ready // what was said before a reload goes first
    while (this.queue.length) {
      const item = this.queue[0]
      const problem = await this.post(item)
      if (problem !== this.problem) this.report((this.problem = problem))
      this.away = problem === offline
      if (this.away) {
        for (const c of this.queue) if (c !== 'end') this.keep(c)
        setTimeout(() => void this.drain(), retryEvery)
        break
      }
      // Trimmed or not while it was on its way, this one is done with.
      if (this.queue[0] === item) this.queue.shift()
      this.forget(item)
    }
    this.busy = false
  }

  private async post(item: Chunk | 'end') {
    const query = item === 'end' ? 'end=1' : `at=${item.at}&hidden=${item.hidden ? 1 : 0}`
    try {
      const res = await fetch(`/__live/audio/${this.channel}?${query}`, {
        method: 'POST', ...(item !== 'end' && { body: item.audio, headers: item.headers }),
      })
      if (res.status === 409) return 'Mic in use in another tab'
      if (res.status >= 500) return offline
    } catch {
      return offline
    }
    return ''
  }
}
const offline = 'Could not reach the dev server'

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
