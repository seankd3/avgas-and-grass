import { townGap } from '../clearings'
import { flowBytes, flowLayer } from './alpine/flow'
import { coverWidth as side, surveyWidth, towns, type Region } from '../worldsim'
import { wetByte } from './water/farWater'

// 20 m texels centred on nodes. Four layers of four bytes: water, ground
// cover, roads, and the flow of glaciers.
const count = side * side, broad = 20
const linear = Uint8Array.from({ length: 16 }, (_, k) => Math.round(k * k * 255 / 225))

/**
 * Write all four 20 m cover layers directly into one allocation (saving ~77 MB of
 * temporary copies compared to building four separate intermediate arrays).
 */
export function coverBytes(land: Region) {
  const { habitat, flow, glacier, left, top, water } = land
  const extra = land.surface!, ways = land.ways!
  const all = new Uint8Array(16 * count)
  const surfaceOffset = 4 * count
  const waysOffset = 8 * count
  const flowOffset = 4 * flowLayer * count

  // Layer 0 (hydro) + Layer 1 (surface) + Layer 2 (ways, permafrost) in one cache-friendly pass.
  for (let i = 0, o = 0; i < count; i++, o += 4) {
    all[o] = Math.round(((flow[i] >>> 3) * 255) / 31)
    all[o + 1] = linear[habitat[6 * count + i] & 15] // moisture
    all[o + 2] = linear[habitat[7 * count + i] & 15] // soil
    all[o + 3] = extra[i] // river gravel and outwash

    const s = surfaceOffset + o
    all[s] = extra[count + i] // snow
    all[s + 1] = glacier[i]
    all[s + 2] = linear[habitat[5 * count + i] & 15] // rock and scree
    all[s + 3] = Math.round(255 * Math.max(0, 1 - habitat[8 * count + i] / 42)) // burn

    const w = waysOffset + o
    all[w] = ways[i]
    all[w + 1] = ways[count + i]
    all[w + 2] = linear[habitat[7 * count + i] >> 4]
    all[w + 3] = 0
  }

  // Layer 2 alpha: the four 10 m nodes from this texel on. See water/farWater.ts.
  const wet = (k: number) => +(water[k] > 0 && water[k] < 255)
  for (let j = 0; j < side; j++) {
    const rowBase = j * side
    const wRow = 2 * j * surveyWidth
    const south = j < side - 1 ? surveyWidth : 0
    for (let i = 0; i < side; i++) {
      const k = wRow + 2 * i, east = +(i < side - 1)
      if (!(water[k] | water[k + east] | water[k + south] | water[k + south + east])) continue
      all[waysOffset + 4 * (rowBase + i) + 3] = wetByte[wet(k) | (wet(k + east) << 1) | (wet(k + south) << 2) | (wet(k + south + east) << 3)]
    }
  }

  // People drain the ground they live on: no bog pools under a porch.
  for (const { streets } of towns)
    for (const { center, radius } of streets) {
      const reach = radius + 24, at = (n: number) => Math.round(n / broad)
      for (let j = at(center.z - reach - top); j <= at(center.z + reach - top); j++)
        for (let i = at(center.x - reach - left); i <= at(center.x + reach - left); i++) {
          if (i < 0 || j < 0 || i >= side || j >= side) continue
          const dry = 105 + 8 * Math.max(0, townGap(i * broad + left, j * broad + top) - 4), o = 4 * (j * side + i) + 1
          all[o] = Math.min(all[o], dry)
        }
    }

  all.set(flowBytes(land), flowOffset)
  return all
}
