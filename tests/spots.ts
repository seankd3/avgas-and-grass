import { altitude, approach, bank, contactHeight, ice, strips } from '../src/land'
import { freshwaterKind, inland, region, runoff } from '../src/worldsim'

export type Spot = { x: number; z: number }

/** The nearest place to home, searched outward on a square spiral. */
export function nearest(fits: (x: number, z: number) => boolean, step = 40, from: Spot = { x: 0, z: 0 }, within = 21000): Spot {
  for (let r = 0; r < within; r += step)
    for (let a = -r; a <= r; a += step)
      for (const [u, v] of [[a, -r], [r, a], [-a, r], [-r, -a]]) {
        const x = from.x + u, z = from.z + v
        if (Math.max(Math.abs(x), Math.abs(z)) < 21000 && fits(x, z)) return { x, z }
      }
  throw Error('The land has no such place')
}

/** Level ground east of a steep drop, on a plant wind grid node. */
export const leeBench = () => nearest((x, z) => {
  const floor = contactHeight(x, z)
  return floor > 0 && floor < 650 && contactHeight(x - 220, z) > floor + 170 &&
    Math.abs(contactHeight(x + 220, z) - floor) < 25 &&
    [-40, 40].every(d => Math.abs(contactHeight(x + d, z) - floor) < 6)
})

/** Open salt water, well away from the shore. */
export const sea = (off = 60) => nearest((x, z) => bank(x, z) < -off, 100)
/** The middle of a running stream that drains at least `area` cells. */
export const stream = (area = 2000, from?: Spot) =>
  nearest((x, z) => freshwaterKind(x, z) === 'stream' && inland(x, z) > 0.4 && runoff(x, z)!.stream && runoff(x, z)!.area >= area &&
    !strips.some(s => Math.hypot(s.x - x, s.z - z) < 900), 10, from)
/** Still water with at least this much under it. */
export const lake = (depth = 1.5, from?: Spot) =>
  nearest((x, z) => freshwaterKind(x, z) === 'lake' && inland(x, z) > depth &&
    [-60, 60].every(d => inland(x + d, z) > depth && inland(x, z + d) > depth), 20, from)
/** Dry, open ground between two slopes, given in rise over run. */
export const slope = (least: number, most: number, low = 5, high = 3000, from?: Spot) =>
  nearest((x, z) => {
    const y = altitude(x, z)
    if (y < low || y > high || inland(x, z) || bank(x, z) < 60 || ice(x, z) > 0 || approach(x, z)) return false
    const rise = Math.hypot(altitude(x + 20, z) - altitude(x - 20, z), altitude(x, z + 20) - altitude(x, z - 20)) / 40
    return rise >= least && rise <= most
  }, 60, from)
export const surveyed = () => region!
/** The corner of the nearest 128 m plot that fits. */
export const plot = (fits: (left: number, top: number) => boolean, from?: Spot, within = 21000): [number, number] => {
  const near = from && { x: Math.floor(from.x / 128) * 128, z: Math.floor(from.z / 128) * 128 }
  const { x, z } = nearest(fits, 128, near, within)
  return [x, z]
}
/** A plot most of which stands on ground of one kind. */
export const ground = (kind: (x: number, z: number, y: number, rise: number) => boolean, share = 0.8, from?: Spot) =>
  plot((left, top) => {
    let n = 0
    for (let j = 16; j < 128; j += 32) for (let i = 16; i < 128; i += 32) {
      const x = left + i, z = top + j
      if (inland(x, z) || bank(x, z) < 4 || approach(x, z)) continue
      const rise = Math.hypot(altitude(x + 8, z) - altitude(x - 8, z), altitude(x, z + 8) - altitude(x, z - 8)) / 16
      if (kind(x, z, altitude(x, z), rise)) n++
    }
    return n >= share * 16
  }, from)
