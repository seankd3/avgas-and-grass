import { Sheet, pageBorder, pageBytes, pageCells, pageLevels, pageNodes, sizeOf, stepOf } from './format'

const facts = 3 // generation, column, row
const wrap = (n: number, side: number) => ((n % side) + side) % side

/** What a worker needs to read the same pages. Only when the page is isolated. */
export interface SharedPages { side: number; data: ArrayBufferLike; state: ArrayBufferLike }

/** True when workers can read the pages where they lie instead of being sent copies. */
export const canShare = () => typeof SharedArrayBuffer !== 'undefined' && (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true

/**
 * A fixed block of memory for `side` x `side` pages of each level. A page can
 * only lie in the slot its address wraps to, so any run of `side` pages fits
 * and finding one takes no search.
 *
 * Each slot counts the pages it has held. A handle carries that count, so it
 * dies with its page and can never read the next one. The count is odd while
 * a page is being written.
 */
export class PageStore {
  readonly slots: number
  readonly bytes: number
  private state: Int32Array
  private data: Uint8Array
  private sheets: Sheet[]
  private held = new Int32Array(3 * pageLevels)

  constructor(readonly side = 6, share = canShare(), attach?: SharedPages) {
    this.slots = side * side * pageLevels
    this.bytes = this.slots * pageBytes
    const room = (n: number) => (share ? new SharedArrayBuffer(n) : new ArrayBuffer(n))
    this.data = new Uint8Array(attach?.data ?? room(this.bytes))
    this.state = new Int32Array(attach?.state ?? room(this.slots * facts * 4))
    this.sheets = Array.from({ length: this.slots }, (_, slot) =>
      new Sheet(this.data.buffer, slot * pageBytes, pageNodes, pageNodes, stepOf(Math.floor(slot / (side * side)))))
  }

  /** Post this to a worker and open it there with `PageStore.attach`. Undefined when copies are needed. */
  get shared(): SharedPages | undefined {
    if (typeof SharedArrayBuffer === 'undefined' || !(this.data.buffer instanceof SharedArrayBuffer)) return
    return { side: this.side, data: this.data.buffer, state: this.state.buffer }
  }
  static attach(shared: SharedPages) {
    return new PageStore(shared.side, true, shared)
  }

  private slot(level: number, col: number, row: number) {
    return (level * this.side + wrap(row, this.side)) * this.side + wrap(col, this.side)
  }

  /** Handle of a page that is here now, or 0. */
  find(level: number, col: number, row: number) {
    const slot = this.slot(level, col, row), at = slot * facts
    const generation = Atomics.load(this.state, at)
    if (!generation || generation & 1 || this.state[at + 1] !== col || this.state[at + 2] !== row) return 0
    return generation * this.slots + slot
  }
  /** False once the page behind this handle has been replaced. In a worker, ask again after reading. */
  alive(handle: number) {
    return handle > 0 && Atomics.load(this.state, (handle % this.slots) * facts) === Math.floor(handle / this.slots)
  }
  /** The page behind a handle, or undefined if it has gone. */
  sheet(handle: number) {
    if (!this.alive(handle)) return
    const slot = handle % this.slots, sheet = this.sheets[slot], at = slot * facts
    sheet.left = this.state[at + 1] * pageCells - pageBorder
    sheet.top = this.state[at + 2] * pageCells - pageBorder
    return sheet
  }

  /** Keep the page of each level under this point until told otherwise. */
  hold(x: number, z: number) {
    for (let level = 0; level < pageLevels; level++) {
      const col = Math.floor(x / sizeOf(level)), row = Math.floor(z / sizeOf(level))
      this.held[3 * level] = 1
      this.held[3 * level + 1] = col
      this.held[3 * level + 2] = row
    }
  }

  /** Copy a page in, over whatever its slot held. Returns 0 if that would take the ground from under the player. */
  put(level: number, col: number, row: number, bytes: ArrayBufferLike) {
    if (bytes.byteLength !== pageBytes) throw Error('Page of the wrong size')
    const slot = this.slot(level, col, row), at = slot * facts, h = 3 * level
    const old = Atomics.load(this.state, at)
    if (this.held[h] && old && this.state[at + 1] === this.held[h + 1] && this.state[at + 2] === this.held[h + 2]
      && (this.state[at + 1] !== col || this.state[at + 2] !== row)) return 0
    Atomics.store(this.state, at, old + 1)
    Atomics.store(this.state, at + 1, col)
    Atomics.store(this.state, at + 2, row)
    this.data.set(new Uint8Array(bytes), slot * pageBytes)
    const generation = old + 2 > 0x7ffffff0 ? 2 : old + 2
    Atomics.store(this.state, at, generation)
    return generation * this.slots + slot
  }

  /** A copy to post to a worker that cannot share. It calls `put` on a store of its own. */
  copy(handle: number) {
    if (!this.alive(handle)) return
    const start = (handle % this.slots) * pageBytes
    const bytes = this.data.slice(start, start + pageBytes)
    return bytes.buffer as ArrayBuffer
  }

  /**
   * A number that changes when any page the sampler could read over this
   * rectangle does. Take it before and after building a mesh. If it moved,
   * build again.
   */
  stamp(minX: number, minZ: number, maxX: number, maxZ: number) {
    let sum = 17
    for (let level = 0; level < pageLevels; level++) {
      // One page further, as the sampler also asks which neighbours are here.
      const size = sizeOf(level)
      for (let row = Math.floor(minZ / size) - 1; row <= Math.floor(maxZ / size) + 1; row++)
        for (let col = Math.floor(minX / size) - 1; col <= Math.floor(maxX / size) + 1; col++) {
          const handle = this.find(level, col, row)
          sum = (Math.imul(sum, 31) + (handle ? Math.floor(handle / this.slots) : 0)) | 0
        }
    }
    return sum
  }
}
