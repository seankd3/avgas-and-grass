import * as T from 'three'
import { scatter } from './scatter'
import { altitude, bank, random } from '../land'
import type { Obstacle } from '../world'
import { species } from './boughs'
import { grove } from './canopy'

// The authored flyway keeps its dense old-growth stands and baked shadow
// atlas. Outside it, share the same renderers with a rolling set of plots.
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
    const { density, high, birch: autumn, burn } = grove(x, z, y, bank(x, z), 0)
    if (rng() >= density) return
    const slope = Math.max(Math.abs(altitude(x + 6, z) - y), Math.abs(altitude(x, z + 6) - y)) / 6
    if (slope > 0.72) return
    const birch = rng() < autumn
    const kind =
      rng() < burn
        ? species.snag
        : birch
          ? species.birch
          : high + rng() < 0.72
            ? species.white
            : species.black
    const h = (birch ? 8 + rng() * 10 : 10 + rng() * 13) * (1 - high * 0.54)
    const width = h * kind.width,
      w = Math.min(width * 0.44, h * 0.15)
    const id = kind.start + Math.floor(rng() * kind.count)
    const tint = new T.Color(birch ? 0xffcb75 : 0xc8d7cc).multiplyScalar(0.78 + rng() * 0.68)
    trees.push({ x, y, z, h, w, d: w, width, id, tint, angle: rng() * 6.28 })
  })
  return trees
}
