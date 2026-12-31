import { noise } from '../../land'
import sheet from './bedrock.json'

// What the ground is made of, as tools/alaska grew it. tools/alaska/bedrock.py
// writes the map at 200 m. Loose rock is broken from whatever lies beneath it.

/** The kinds of tools/alaska/geology.py: beds of sediment, granite, old metamorphic rock, lava. */
export type Rock = 0 | 1 | 2 | 3
export const [layered, granite, metamorphic, lava]: readonly Rock[] = [0, 1, 2, 3]
export const kinds = 4

const { cols, rows, map: { cell } } = sheet
const west = sheet.map.west + sheet.col * cell, north = sheet.map.north + sheet.row * cell
const wander = 80 // metres a contact strays from its square cells

const rock = new Uint8Array(cols * rows)
for (let k = 0, at = 0; k < sheet.runs.length; k += 2) rock.fill(sheet.runs[k], at, (at += sheet.runs[k + 1]))

// Every kind within three cells, as bits.
const near = Uint8Array.from(rock, k => 1 << k)
for (const [step, count] of [[1, cols], [cols, rows]]) {
  const from = near.slice()
  for (let i = 0; i < near.length; i++) {
    const at = Math.floor(i / step) % count
    for (let d = Math.max(-3, -at); d <= Math.min(3, count - 1 - at); d++) near[i] |= from[i + d * step]
  }
}

function cellAt(x: number, z: number) {
  const u = x + 2 * wander * (noise(x / 130 + 31, z / 130) - 0.5)
  const v = z + 2 * wander * (noise(x / 130, z / 130 - 47) - 0.5)
  const a = Math.max(0, Math.min(cols - 1, Math.floor((u - west) / cell)))
  const b = Math.max(0, Math.min(rows - 1, Math.floor((v - north) / cell)))
  return b * cols + a
}

/** The map as it lies on the land, for a copy of it on the graphics card. */
export const rockSheet = { cols, rows, cell, west, north, wander }
export const rockCode = (col: number, row: number) => rock[row * cols + col] as Rock

export const rockKind = (x: number, z: number) => rock[cellAt(x, z)] as Rock

/**
 * How many kinds lie within `neighbourhood` metres each way of here. It only
 * depends on the place, so rocks keep their shape however they are approached.
 */
export const neighbourhood = 3 * cell - 2 * wander
export function rockKindsNear(x: number, z: number) {
  let n = 0
  for (let bits = near[cellAt(x, z)]; bits; bits &= bits - 1) n++
  return n
}
