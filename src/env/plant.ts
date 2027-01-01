import { siteClearing } from '../wilderness/sites'
import * as T from 'three'
import { scatter } from './scatter'
import { bank, ecology as soil, noise, random, surveyAltitude, type altitude } from '../land'
import type { Obstacle } from '../world'
import { species } from './boughs'
import { ecology, hardwoods, huddle, lastTree, steepest, stocking, turning } from './ecology'
import { trailGap } from '../wildlife/trails'
import { pool } from './flora/pools'

// The authored flyway keeps its dense old-growth stands. Outside it, a
// rolling set of plots shares the same renderers and ground shadow field.
export const flyway = { left: -198, right: 330, top: -546, bottom: 240 }
export const crownRange = 2200
/** Metres between stems before any are left out. A closed forest shows no ground from the side. */
export const stemStep = 9
export const size = 192
export type Stem = Obstacle & { id: number; tint: T.Color; width: number; angle: number }

export function sampleStem(
  roomX: number,
  roomZ: number,
  surface: typeof altitude,
  rng: () => number,
): Stem | undefined {
  const level = surface(roomX, roomZ), [x, z] = huddle(roomX, roomZ, level)
  const y = x === roomX && z === roomZ ? level : surface(x, z)
  if (y < 2.4 || y > lastTree) return
  const shore = bank(x, z)
  if (shore < 8) return
  const dx = (y - surface(x + 6, z)) / 6
  const south = (y - surface(x, z + 6)) / 6
  const slope = Math.max(Math.abs(dx), Math.abs(south))
  if (slope > steepest) return
  const site = ecology(x, z, y, shore, slope, south)
  // Low brush on the inner bank belongs to the flexible understory.
  if (rng() >= stocking(x, z, y, slope, site.canopy) * (1 - site.willow - site.alder * 0.5)) return
  const young = noise(x / 22, z / 31 - 45)
  const roll = rng()
  const leaf = roll < hardwoods(site)
  const kind =
    rng() < site.burn + 0.012
      ? species.snag
      : roll < site.balsamPoplar
        ? species.poplar
        : roll < site.balsamPoplar + site.aspen
          ? species.aspen
          : leaf
            ? species.birch
            : roll > 1 - site.blackSpruce
              ? species.black
              : species.white
  const mature = (kind === species.white ? 25 : kind === species.black ? 16 : 20) * (1 - 0.4 * site.high)
  const h = mature * (0.52 + 0.56 * rng()) * (1 - site.high * 0.54) * (0.68 + 0.4 * young) * site.grown
  // High up a spruce spreads out under the snow instead of growing taller.
  const width = h * kind.width * (1.01 + rng() * 0.49) * (leaf ? 1.16 : 1 + 0.7 * site.high)
  const w = kind === species.snag ? 0.025 * h : Math.min(width * 0.44, h * 0.15)
  // Animals went round the big trees, and wore away what tried to grow in the way.
  const worn = trailGap(x, z) < w / 2 + 0.9
  const id = kind.start + Math.floor(rng() * kind.count)
  const tint = new T.Color()
  if (leaf && kind !== species.snag) {
    const turned = turning(x, z)
    tint.setRGB(1.02 + turned * 0.58, 0.8 - turned * 0.13, 0.45 - turned * 0.24)
  } else tint.setRGB(0.69 + young * 0.28, 0.91, 0.81)
  tint.multiplyScalar(0.76 + rng() * 0.47)
  const angle = rng() * 6.28
  if (worn) return
  // Nothing alive stands out in a bog pond. A drowned trunk may. Ponds lie level
  // and open, so most trees need not ask.
  const wet = kind !== species.snag && site.canopy < 0.5 && slope < 0.1 && soil(x, z)
  if (wet && pool(x, z, y, slope, { ...wet, canopy: site.canopy }) > 0.02) return
  return { x, y, z, h, w, d: w, width, id, tint, angle }
}

// Flat Float32 layout per stem: [x, y, z, h, width, id, angle, r, g, b, core].
export const STEM_STRIDE = 11

export function packStems(trees: Stem[]) {
  const out = new Float32Array(trees.length * STEM_STRIDE)
  for (let k = 0; k < trees.length; k++) {
    const t = trees[k]
    const b = k * STEM_STRIDE
    out[b] = t.x
    out[b + 1] = t.y
    out[b + 2] = t.z
    out[b + 3] = t.h
    out[b + 4] = t.width
    out[b + 5] = t.id
    out[b + 6] = t.angle
    out[b + 7] = t.tint.r
    out[b + 8] = t.tint.g
    out[b + 9] = t.tint.b
    out[b + 10] = t.w
  }
  return out
}

export function plant(i: number, j: number) {
  const rng = random(Math.imul(i, 174337) ^ Math.imul(j, 751813) ^ 92)
  const trees: Stem[] = []
  scatter(i * size, j * size, (i + 1) * size, (j + 1) * size, stemStep, (x, z) => {
    if (x >= flyway.left && x < flyway.right && z >= flyway.top && z < flyway.bottom) return
    // By the survey, as in a worker: the page also knows the bumps underfoot, and
    // with those it would plant trees on a marsh too low for them.
    const stem = sampleStem(x, z, surveyAltitude, rng)
    if (stem && !siteClearing(stem.x, stem.z)) trees.push(stem)
  })
  return trees
}

export function plantPacked(i: number, j: number) {
  return packStems(plant(i, j))
}
