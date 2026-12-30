import { type Plane, type Sheet, metres, pageLevels, sizeOf } from './format'
import type { PageStore } from './store'

/** Beside a missing page, the finer level eases in over this share of a page. */
const ease = 1 / 8

const clip = (n: number, lo: number, hi: number) => (n < lo ? lo : n > hi ? hi : n)

// Bilinear between nodes `pitch` steps apart. Fractions come from the lattice
// all sheets share, not from the sheet, so two pages work out their common
// edge with the very same numbers.
function read(sheet: Sheet, plane: ArrayLike<number>, cols: number, rows: number, pitch: number, x: number, z: number) {
  const left = sheet.left / pitch, top = sheet.top / pitch, step = sheet.step * pitch
  const u = clip(x / step, left, left + cols - 1), v = clip(z / step, top, top + rows - 1)
  const a = Math.min(left + cols - 2, Math.floor(u)), b = Math.min(top + rows - 2, Math.floor(v))
  const i = (b - top) * cols + a - left, tx = u - a, tz = v - b
  return (1 - tz) * ((1 - tx) * plane[i] + tx * plane[i + 1]) + tz * ((1 - tx) * plane[i + cols] + tx * plane[i + cols + 1])
}
const heightOn = (sheet: Sheet, x: number, z: number) => metres(read(sheet, sheet.head, sheet.cols, sheet.rows, 1, x, z))
const coverOn = (sheet: Sheet, plane: Plane, x: number, z: number) =>
  read(sheet, sheet[plane], sheet.broadCols, sheet.broadRows, 2, x, z)

/**
 * Reads the finest ground that is here. Where a finer page ends beside one
 * that is missing it eases into the coarser level, so the ground has no step
 * anywhere, whichever pages happen to be loaded.
 */
export class Sampler {
  constructor(readonly store: PageStore, readonly coarse: Sheet) {}

  /** 1 where only this level counts, falling to 0 at the edge of any missing neighbour. */
  private weight(level: number, col: number, row: number, x: number, z: number) {
    const size = sizeOf(level), band = size * ease
    const west = x - col * size, north = z - row * size, east = size - west, south = size - north
    let reach = band
    for (let j = -1; j <= 1; j++) {
      const dz = j < 0 ? north : j > 0 ? south : 0
      if (dz >= reach) continue
      for (let i = -1; i <= 1; i++) {
        const d = Math.max(dz, i < 0 ? west : i > 0 ? east : 0)
        if ((i || j) && d < reach && !this.store.find(level, col + i, row + j)) reach = d
      }
    }
    const t = reach / band
    return t * t * (3 - 2 * t)
  }

  private blend(plane: Plane | undefined, x: number, z: number) {
    let sum = 0, left = 1
    for (let level = 0; level < pageLevels; level++) {
      const size = sizeOf(level), col = Math.floor(x / size), row = Math.floor(z / size)
      const handle = this.store.find(level, col, row), sheet = this.store.sheet(handle)
      if (!sheet) continue
      const w = this.weight(level, col, row, x, z)
      if (!w) continue
      const value = plane ? coverOn(sheet, plane, x, z) : heightOn(sheet, x, z)
      // A worker may have read while the slot was being refilled.
      if (!this.store.alive(handle)) continue
      sum += left * w * value
      left *= 1 - w
      if (!left) return sum
    }
    return sum + left * (plane ? coverOn(this.coarse, plane, x, z) : heightOn(this.coarse, x, z))
  }

  /** Ground, or fresh water over it, in metres above the sea. */
  height(x: number, z: number) {
    return this.blend(undefined, x, z)
  }
  /** A plane of cover in its stored units, eased the same way. Not for `flow`, whose bits do not mix. */
  cover(plane: Exclude<Plane, 'flow'>, x: number, z: number) {
    return this.blend(plane, x, z)
  }

  /**
   * Height for physics: 16 m pages only, NaN until that page is here. It
   * ignores the neighbours, so nothing that loads later moves it.
   */
  ground(x: number, z: number) {
    const size = sizeOf(0), handle = this.store.find(0, Math.floor(x / size), Math.floor(z / size))
    const sheet = this.store.sheet(handle)
    if (!sheet) return NaN
    const y = heightOn(sheet, x, z)
    return this.store.alive(handle) ? y : NaN
  }

  /** The finest sheet that holds this point and its border, for rivers, plants and anything else worked out from raw nodes. */
  sheet(x: number, z: number) {
    for (let level = 0; level < pageLevels; level++) {
      const size = sizeOf(level)
      const sheet = this.store.sheet(this.store.find(level, Math.floor(x / size), Math.floor(z / size)))
      if (sheet) return sheet
    }
    return this.coarse
  }
}
