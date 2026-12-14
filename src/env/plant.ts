import * as T from 'three'
import { scatter } from './scatter'
import { altitude, bank, noise, random, smooth } from '../land'
import type { Obstacle } from '../world'
import { species } from './boughs'
import { grove } from './canopy'

// The authored flyway keeps its dense old-growth stands. Outside it, a
// rolling set of plots shares the same renderers and ground shadow field.
export const flyway = { left: -198, right: 330, top: -546, bottom: 240 }
export const crownRange = 1430
export const size = 192
export type Stem = Obstacle & { id: number; tint: T.Color; width: number; angle: number }
export function plant(i: number, j: number) {
  const rng = random(Math.imul(i, 174337) ^ Math.imul(j, 751813) ^ 92)
  const trees: Stem[] = []
  scatter(i * size, j * size, (i + 1) * size, (j + 1) * size, 8, (x, z) => {
    if (x >= flyway.left && x < flyway.right && z >= flyway.top && z < flyway.bottom) return
    const y = altitude(x, z)
    if (y < 2.4 || y > 425) return
    const shore = bank(x, z)
    const { density, high, birch: autumn, burn } = grove(x, z, y, shore, 0)
    if (rng() >= density) return
    const slope = Math.max(Math.abs(altitude(x + 6, z) - y), Math.abs(altitude(x, z + 6) - y)) / 6
    if (slope > 0.72) return
    const wet = (1 - smooth(28, 136, shore)) * (1 - smooth(0.17, 0.52, slope))
    const young = noise(x / 22, z / 31 - 45)
    const leaf = rng() < autumn + wet * 0.35 + young * 0.09
    const kind =
      rng() < burn + 0.018
        ? species.snag
        : leaf
          ? wet > 0.47
            ? species.poplar
            : young > 0.57
              ? species.aspen
              : species.birch
          : high + slope * 0.4 + rng() < 0.72 + wet * 0.19
            ? species.white
            : species.black
    const mature = kind === species.white ? 25 : kind === species.black ? 16 : 20
    const h = mature * (0.47 + 0.64 * rng()) * (1 - high * 0.54) * (0.58 + 0.53 * young)
    const width = h * kind.width * (0.91 + rng() * 0.54)
    const w = kind === species.snag ? 0.025 * h : Math.min(width * 0.44, h * 0.15)
    const id = kind.start + Math.floor(rng() * kind.count)
    const tint = new T.Color(leaf ? (young > 0.53 ? 0xffb35d : 0xebe1a1) : 0xc8d7cc).multiplyScalar(
      0.72 + rng() * 0.68,
    )
    trees.push({ x, y, z, h, w, d: w, width, id, tint, angle: rng() * 6.28 })
  })
  return trees
}
