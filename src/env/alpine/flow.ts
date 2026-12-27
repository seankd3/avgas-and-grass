import { clamp, smooth } from '../../land'
import { coverWidth, surveyWidth, type Region } from '../../worldsim'

// Which way each glacier moves, and what it carries. Ice creeps down the slope
// of its own surface, so what falls on it is drawn out into stripes along its
// path. They bend with the valley, crowd together where glaciers meet, and
// trail from every spur the ice has scraped past, as moraines do.

/** Where these bytes lie in the cover texture (src/env/cover.ts). */
export const flowLayer = 3
const pitch = 40 // metres between the points of this grid
const side = (coverWidth - 1) / 2 + 1
const doublings = 6 // each doubles the trace, up to 2.5 km

/** Blur over ice only, so that valley walls do not steer the ice beside them. */
function settle(values: Float32Array, frozen: Uint8Array, list: Int32Array, passes: number) {
  let from = values, to: Float32Array = values.slice()
  for (let pass = 0; pass < passes; pass++) {
    for (const i of list) {
      let sum = 2 * from[i], weight = 2
      for (const k of [i - 1, i + 1, i - side, i + side]) if (frozen[k]) {
        sum += from[k]
        weight++
      }
      to[i] = sum / weight
    }
    const spare = from
    from = to
    to = spare
  }
  return from
}

/**
 * One 20 m texel per cover node: R the stripe of rock the ice carries, GB the
 * way it flows (east, south), A how it is pulled: above half it stretches and
 * splits, below it is squeezed shut.
 */
export function flowBytes(land: Pick<Region, 'head' | 'glacier' | 'left' | 'top'>) {
  const { head, glacier, left, top } = land
  const bytes = new Uint8Array(4 * coverWidth * coverWidth).fill(128)
  const frozen = new Uint8Array(side * side)
  let count = 0
  // The outermost ring stays still, so every neighbour exists.
  for (let j = 1; j < side - 1; j++) for (let i = 1; i < side - 1; i++)
    if (glacier[2 * (j * coverWidth + i)] > 40) {
      frozen[j * side + i] = 1
      count++
    }
  for (let i = 0; i < bytes.length; i += 4) bytes[i] = 0
  if (!count) return bytes
  const list = new Int32Array(count)
  for (let i = 0, n = 0; i < frozen.length; i++) if (frozen[i]) list[n++] = i

  let height: Float32Array = new Float32Array(side * side)
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) height[j * side + i] = 0.1 * head[4 * (j * surveyWidth + i)]
  height = settle(height, frozen, list, 6)

  const east: Float32Array = new Float32Array(side * side), south: Float32Array = new Float32Array(side * side)
  const steep = new Float32Array(side * side)
  // Off the edge of the ice take the middle's own height, which leaves the far side to decide.
  for (const i of list) {
    const at = (k: number) => frozen[k] ? height[k] : height[i]
    east[i] = (at(i - 1) - at(i + 1)) / (2 * pitch)
    south[i] = (at(i - side) - at(i + side)) / (2 * pitch)
    steep[i] = Math.hypot(east[i], south[i])
  }
  const u = settle(east, frozen, list, 4), v = settle(south, frozen, list, 4)
  for (const i of list) {
    const length = Math.hypot(u[i], v[i]) || 1
    u[i] /= length
    v[i] /= length
  }

  // Where the ice at each point stood one step ago, in cells. Following that
  // map through itself doubles the time it goes back.
  let fromX: Float32Array = new Float32Array(side * side), fromZ: Float32Array = new Float32Array(side * side)
  for (let j = 0, k = 0; j < side; j++) for (let i = 0; i < side; i++, k++) {
    fromX[k] = frozen[k] ? i - u[k] : i
    fromZ[k] = frozen[k] ? j - v[k] : j
  }
  // Rock falls here and there on all of it, and steadily beside a wall.
  let load: Float32Array = new Float32Array(side * side).fill(0.5), trail: Float32Array = new Float32Array(side * side)
  const cellX = Math.round(left / pitch), cellZ = Math.round(top / pitch)
  for (const i of list) {
    const x = i % side, z = (i / side) | 0
    let k = Math.imul(cellX + x, 374761393) + Math.imul(cellZ + z, 668265263)
    k = Math.imul(k ^ (k >>> 13), 1274126177)
    load[i] = ((k ^ (k >>> 16)) >>> 0) / 4294967295
    trail[i] = frozen[i - 1] && frozen[i + 1] && frozen[i - side] && frozen[i + side] ? 0 : 1
  }
  const read = (map: Float32Array, x: number, z: number) => {
    const a = Math.min(side - 2, x | 0), b = Math.min(side - 2, z | 0), f = x - a, g = z - b, k = b * side + a
    return (map[k] * (1 - f) + map[k + 1] * f) * (1 - g) + (map[k + side] * (1 - f) + map[k + side + 1] * f) * g
  }
  const spare = [0, 1, 2, 3].map((): Float32Array => new Float32Array(side * side))
  for (let pass = 0; pass < doublings; pass++) {
    const [nextX, nextZ, nextLoad, nextTrail] = spare
    // Off the ice a place stays where it is.
    nextX.set(fromX)
    nextZ.set(fromZ)
    nextLoad.set(load)
    nextTrail.set(trail)
    for (const i of list) {
      const x = fromX[i], z = fromZ[i]
      nextX[i] = read(fromX, x, z)
      nextZ[i] = read(fromZ, x, z)
      nextLoad[i] = 0.5 * (load[i] + read(load, x, z))
      nextTrail[i] = Math.max(trail[i], 0.94 * read(trail, x, z))
    }
    spare.splice(0, 4, fromX, fromZ, load, trail)
    fromX = nextX
    fromZ = nextZ
    load = nextLoad
    trail = nextTrail
  }

  // Ice speeds up where the ground below it steepens, and tears.
  const pull = new Float32Array(side * side)
  for (const i of list) {
    const x = i % side, z = (i / side) | 0, reach = 2.5
    const ahead = [clamp(x + reach * u[i], 0, side - 1), clamp(z + reach * v[i], 0, side - 1)] as const
    const behind = [clamp(x - reach * u[i], 0, side - 1), clamp(z - reach * v[i], 0, side - 1)] as const
    pull[i] = 0.9 * (read(steep, ...ahead) - read(steep, ...behind)) + 0.16 * smooth(0.25, 0.6, steep[i]) - 0.06
  }
  const tension = settle(pull, frozen, list, 2)

  for (const i of list) {
    const x = i % side, z = (i / side) | 0
    for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
      const px = x + a / 2, pz = z + b / 2, o = 4 * ((2 * z + b) * coverWidth + 2 * x + a)
      bytes[o] = 255 * clamp(0.44 + 3.1 * (read(load, px, pz) - 0.5) + 0.2 * read(trail, px, pz))
      bytes[o + 1] = 127.5 + 127 * u[i]
      bytes[o + 2] = 127.5 + 127 * v[i]
      bytes[o + 3] = 255 * clamp(0.5 + tension[i])
    }
  }
  return bytes
}
