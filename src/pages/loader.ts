import { type PageAddress, pageBytes, pageLevels, sizeOf } from './format'
import type { PageStore } from './store'

/** Fetches and unpacks one page. `again` asks to get past a bad copy in a cache. */
export interface PageSource {
  load(page: PageAddress, signal: AbortSignal, again: boolean): Promise<ArrayBufferLike>
}

const around = 2 // pages wanted on each side of the middle one
const side = 2 * around + 1
const most = side * side * pageLevels
/** Seconds ahead on the flight path. */
const horizons = [15, 30, 60, 120]
/** How far each level has to reach from the airplane, metres. */
const reaches = [3000, 9000, 24000]
const never = 240

const tries = 3
/** Seconds before a request counts as lost, and between one try and the next. */
const patience = 20, pause = 0.5, rest = 30

interface Lane { urgent: boolean; page?: PageAddress; ticket: number; since: number; stop?: AbortController; bytes?: ArrayBufferLike; failed?: boolean }
interface Trouble extends PageAddress { count: number; until: number }

const nameOf = (level: number, col: number, row: number) => ((row + 32768) * 65536 + col + 32768) * 4 + level

/**
 * Keeps the pages around and ahead of the player in the store. One lane only
 * takes the nine 16 m pages nearest the player. Two more take whatever is due
 * next. What is wanted is worked out afresh from where the airplane is going,
 * so the queue can never be longer than the window.
 *
 * A page that will not come is tried three times, then left for half a minute.
 * The sampler shows the coarser ground in its place meanwhile.
 */
export class PageLoader {
  readonly stats = { loaded: 0, cancelled: 0, failed: 0, peakWaiting: 0 }
  private lanes: Lane[] = [true, false, false].map(urgent => ({ urgent, ticket: 0, since: 0 }))
  private troubles = new Map<number, Trouble>()
  // The plan, best first.
  private count = 0
  private score = new Float64Array(most)
  private level = new Uint8Array(most)
  private col = new Int32Array(most)
  private row = new Int32Array(most)
  private urgent = new Uint8Array(most)
  private low = new Int32Array(2 * pageLevels)

  /** `has` says whether the world holds a page at all. `arrived` hears of each one stored. */
  constructor(
    readonly store: PageStore, private source: PageSource,
    private has: (level: number, col: number, row: number) => boolean,
    private arrived?: (level: number, col: number, row: number, handle: number) => void,
  ) {
    if (store.side < side) throw Error('The store is smaller than the window')
  }

  /** Call every frame with the clock in seconds. Stores one page at most. */
  update(now: number, x: number, z: number, vx: number, vz: number) {
    this.store.hold(x, z)
    this.plan(x, z, vx, vz)
    for (const lane of this.lanes) {
      const page = lane.page
      if (!page) continue
      if (!this.wanted(page.level, page.col, page.row)) {
        this.stats.cancelled++
        this.free(lane)
      } else if (lane.failed || (!lane.bytes && now - lane.since > patience)) {
        this.stats.failed++
        const name = nameOf(page.level, page.col, page.row), trouble = this.troubles.get(name)
        const count = (trouble?.count ?? 0) + 1
        this.troubles.set(name, { ...page, count, until: now + (count < tries ? pause * 2 ** (count - 1) : rest) })
        this.free(lane)
      }
    }
    for (const [name, t] of this.troubles) if (!this.wanted(t.level, t.col, t.row)) this.troubles.delete(name)
    this.commit()
    this.dispatch(now)
  }

  /** Every page round this point is here, or is known not to be coming. Wait for it before a spawn. */
  settled(x: number, z: number) {
    for (let level = 0; level < pageLevels; level++) {
      const size = sizeOf(level), col = Math.floor(x / size), row = Math.floor(z / size)
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++)
          if (this.missing(level, col + i, row + j) && !this.hopeless(level, col + i, row + j)) return false
    }
    return true
  }
  /** Pages under way, at most one for each lane. */
  get flying() {
    return this.lanes.reduce((n, lane) => n + +!!lane.page, 0)
  }
  /** Drop everything under way. */
  stop() {
    for (const lane of this.lanes) this.free(lane)
  }

  private hopeless(level: number, col: number, row: number) {
    return (this.troubles.get(nameOf(level, col, row))?.count ?? 0) >= tries
  }
  private missing(level: number, col: number, row: number) {
    return this.has(level, col, row) && !this.store.find(level, col, row)
  }
  private wanted(level: number, col: number, row: number) {
    const c = col - this.low[2 * level], r = row - this.low[2 * level + 1]
    return c >= 0 && r >= 0 && c < side && r < side
  }

  private plan(x: number, z: number, vx: number, vz: number) {
    this.count = 0
    for (let level = 0; level < pageLevels; level++) {
      const size = sizeOf(level), col = Math.floor(x / size), row = Math.floor(z / size)
      // Lean the window toward where the airplane will be in half a minute,
      // but never so far that the pages next to it fall out.
      const c0 = Math.max(col - 1, Math.min(col + 1, Math.floor((x + 30 * vx) / size))) - around
      const r0 = Math.max(row - 1, Math.min(row + 1, Math.floor((z + 30 * vz) / size))) - around
      this.low[2 * level] = c0
      this.low[2 * level + 1] = r0
      for (let r = r0; r < r0 + side; r++)
        for (let c = c0; c < c0 + side; c++) {
          if (!this.missing(level, c, r)) continue
          // The nine pages of each level round the player are due now. A spawn waits for them.
          const beside = Math.abs(c - col) < 2 && Math.abs(r - row) < 2
          // A page given up waits behind every other, or its retries would hold the lanes for ever.
          const hopeless = this.hopeless(level, c, r), near = beside && level === 0 && !hopeless
          let due = beside ? 0 : never
          if (!beside) for (const t of horizons) {
            if (away(c, r, size, x + t * vx, z + t * vz) > reaches[level]) continue
            due = t
            break
          }
          // First by when it is due, then the coarser, then the nearer.
          this.add(level, c, r, near, (near ? 0 : hopeless ? 2e10 : 1e10) + due * 1e6 + (pageLevels - level) * 1e5 + away(c, r, size, x, z))
        }
    }
    this.stats.peakWaiting = Math.max(this.stats.peakWaiting, this.count)
  }
  private add(level: number, col: number, row: number, urgent: boolean, score: number) {
    let i = this.count++
    for (; i > 0 && this.score[i - 1] > score; i--) {
      this.score[i] = this.score[i - 1]
      this.level[i] = this.level[i - 1]
      this.col[i] = this.col[i - 1]
      this.row[i] = this.row[i - 1]
      this.urgent[i] = this.urgent[i - 1]
    }
    this.score[i] = score
    this.level[i] = level
    this.col[i] = col
    this.row[i] = row
    this.urgent[i] = +urgent
  }

  private commit() {
    for (let i = 0; i < this.count; i++)
      for (const lane of this.lanes) {
        const page = lane.page
        if (!lane.bytes || !page || page.level !== this.level[i] || page.col !== this.col[i] || page.row !== this.row[i]) continue
        const handle = this.store.put(page.level, page.col, page.row, lane.bytes)
        this.free(lane)
        if (!handle) return
        this.stats.loaded++
        this.troubles.delete(nameOf(page.level, page.col, page.row))
        this.arrived?.(page.level, page.col, page.row, handle)
        return
      }
  }

  private dispatch(now: number) {
    for (const lane of this.lanes) {
      if (lane.page) continue
      for (let i = 0; i < this.count; i++) {
        if (lane.urgent && !this.urgent[i]) break
        const level = this.level[i], col = this.col[i], row = this.row[i]
        if (this.lanes.some(l => l.page?.level === level && l.page.col === col && l.page.row === row) || this.store.find(level, col, row)) continue
        const trouble = this.troubles.get(nameOf(level, col, row))
        if (trouble && now < trouble.until) continue
        this.start(lane, { level, col, row }, now, !!trouble)
        break
      }
    }
  }
  private start(lane: Lane, page: PageAddress, now: number, again: boolean) {
    const ticket = ++lane.ticket, stop = new AbortController()
    lane.page = page
    lane.since = now
    lane.stop = stop
    // A late answer to a request already given up finds another ticket here.
    const done = (bytes?: ArrayBufferLike) => {
      if (lane.ticket !== ticket) return
      if (bytes?.byteLength === pageBytes) lane.bytes = bytes
      else lane.failed = true
    }
    // The wrapper turns a source that throws at once into one that rejects.
    void (async () => this.source.load(page, stop.signal, again))().then(done, () => done())
  }
  private free(lane: Lane) {
    if (!lane.bytes && !lane.failed) lane.stop?.abort()
    lane.ticket++
    lane.page = lane.stop = lane.bytes = undefined
    lane.failed = false
  }
}

/** Metres from a point to the nearest part of a page. */
function away(col: number, row: number, size: number, x: number, z: number) {
  return Math.hypot(Math.max(0, col * size - x, x - (col + 1) * size), Math.max(0, row * size - z, z - (row + 1) * size))
}
