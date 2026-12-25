import { Atlas, type PageAddress, PageError, Sheet, coarseLevel, decodePage, sheetBytes, stepOf, type WorldSheet } from './format'
import { PageLoader, type PageSource } from './loader'
import { Sampler } from './sampler'
import { PageStore, canShare } from './store'

async function get(url: string, signal?: AbortSignal, again = false) {
  const response = await fetch(url, { signal, cache: again ? 'reload' : 'default' })
  if (!response.ok) throw new PageError(`No page at ${url}`)
  return new Uint8Array(await response.arrayBuffer())
}

/** Pages over HTTP, unpacked on this thread. */
export function httpPages(base: string, world: string): PageSource {
  return {
    async load(page, signal, again) {
      const bytes = await get(`${base}/${world}/${page.level}/${page.col}_${page.row}.page`, signal, again)
      return (await decodePage(bytes, world, page)).bytes
    },
  }
}

export interface Port {
  postMessage(message: unknown, transfer: Transferable[]): void
  addEventListener(type: 'message', listen: (event: MessageEvent) => void): void
}
type Ask = { job: number; page?: PageAddress; again?: boolean }
type Answer = { job: number; bytes?: ArrayBuffer }

/** The worker's half: load what is asked. Every job gets an answer, good or bad. */
export function servePages(port: Port, source: PageSource) {
  const jobs = new Map<number, AbortController>()
  port.addEventListener('message', async ({ data }: MessageEvent<Ask>) => {
    if (!data.page) return jobs.get(data.job)?.abort()
    const stop = new AbortController()
    jobs.set(data.job, stop)
    const answer: Answer = { job: data.job }
    try {
      answer.bytes = await source.load(data.page, stop.signal, !!data.again) as ArrayBuffer
    } catch { /* An answer without bytes says it failed. */ }
    jobs.delete(data.job)
    port.postMessage(answer, answer.bytes ? [answer.bytes] : [])
  })
}

/** The other half: a source whose work is done by a worker. */
export function remotePages(port: Port): PageSource {
  const jobs = new Map<number, (bytes?: ArrayBuffer) => void>()
  let last = 0
  port.addEventListener('message', ({ data }: MessageEvent<Answer>) => jobs.get(data.job)?.(data.bytes))
  return {
    load(page, signal, again) {
      const job = ++last
      return new Promise((resolve, reject) => {
        const quit = () => {
          port.postMessage({ job } satisfies Ask, [])
          end()
        }
        const end = (bytes?: ArrayBuffer) => {
          jobs.delete(job)
          signal.removeEventListener('abort', quit)
          if (bytes) resolve(bytes)
          else reject(new PageError('Page not loaded'))
        }
        if (signal.aborted) return end()
        jobs.set(job, end)
        signal.addEventListener('abort', quit)
        port.postMessage({ job, page, again } satisfies Ask, [])
      })
    },
  }
}

/** Open a packed world: its list of pages, the whole map at 256 m, and an empty store. */
export async function openWorld(base: string, source?: PageSource) {
  const atlas = new Atlas(JSON.parse(new TextDecoder().decode(await get(`${base}/world.json`, undefined, true))) as WorldSheet)
  const { col, row, cols, rows } = atlas.sheet.coarse
  const room = canShare() ? new SharedArrayBuffer(sheetBytes(cols, rows)) : undefined
  const { bytes } = await decodePage(await get(`${base}/${atlas.id}/coarse.page`), atlas.id, { level: coarseLevel, col, row }, cols, rows, room)
  const coarse = coarseSheet(atlas.sheet, bytes)
  const store = new PageStore()
  const loader = new PageLoader(store, source ?? httpPages(base, atlas.id), (level, c, r) => atlas.has(level, c, r))
  return { atlas, coarse, coarseBytes: bytes, store, loader, sampler: new Sampler(store, coarse) }
}

/** The whole map over bytes unpacked elsewhere, as a worker is given them. */
export function coarseSheet(world: WorldSheet, bytes: ArrayBufferLike) {
  const { col, row, cols, rows } = world.coarse
  const sheet = new Sheet(bytes, 0, cols, rows, stepOf(coarseLevel))
  sheet.left = col
  sheet.top = row
  return sheet
}
