type Reply = { id: number; failed?: boolean }
let sequence = 0

/**
 * Work handed to one worker, a few pieces at a time. A piece keeps its lane
 * until the worker answers, even when nobody wants it any more: the worker
 * still has to get through it. So its backlog never exceeds `limit`.
 */
export function lanes<K>(worker: Pick<Worker, 'postMessage'>, limit: number, tries = 2) {
  const running = new Map<number, K | undefined>()
  const held = new Map<K, number>()
  const failures = new Map<K, number>()
  return {
    get size() { return running.size },
    has: (key: K) => held.has(key),
    /** Failed so often that asking again is pointless. */
    hopeless: (key: K) => (failures.get(key) ?? 0) >= tries,
    /** Hand over a piece of work if a lane is free. */
    send(key: K, message: object) {
      if (running.size >= limit || held.has(key)) return false
      const id = ++sequence
      running.set(id, key)
      held.set(key, id)
      worker.postMessage({ ...message, id })
      return true
    },
    /** Nobody wants this any more. Its lane frees up with the answer. */
    drop(key: K) {
      const id = held.get(key)
      if (id !== undefined) running.set(id, undefined)
      held.delete(key)
      failures.delete(key)
    },
    /** Free the lane. Returns whose answer this is, if anyone still wants it. */
    settle({ id, failed }: Reply) {
      const key = running.get(id)
      if (!running.delete(id) || key === undefined) return
      held.delete(key)
      if (failed) {
        failures.set(key, (failures.get(key) ?? 0) + 1)
        return
      }
      failures.delete(key)
      return key
    },
  }
}

/**
 * Answer every message, even when the work throws. A rejected async handler
 * never reaches the page's `onerror`, and its lane would stay taken for good.
 */
export function serve<Q extends { id: number }>(work: (request: Q) => Promise<{ result: object; transfer: Transferable[] }>) {
  self.onmessage = async ({ data }: MessageEvent<Q>) => {
    // Orders to hold other land carry no id. worldsim.ts sees to those.
    if (!('id' in data)) return
    try {
      const { result, transfer } = await work(data)
      self.postMessage({ ...result, id: data.id }, { transfer })
    } catch (error) {
      console.error(error)
      self.postMessage({ id: data.id, failed: true })
    }
  }
}
