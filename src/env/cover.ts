import { townGap } from '../clearings'
import { flowBytes, flowLayer } from './alpine/flow'
import { coverWidth as side, surveyWidth, towns, type Region } from '../worldsim'
import { wetByte } from './water/farWater'

// 20 m texels centred on nodes. Four layers of four bytes: water, ground
// cover, roads, and the flow of glaciers.
const count = side * side, broad = 20
const linear = Uint8Array.from({ length: 16 }, (_, k) => Math.round(k * k * 255 / 225))

/** Side of the nearest road, half its width, how much of the ground is frozen for good, and which nodes lie under a lake or river. */
function wayBytes(ways: Uint8Array, habitat: Uint8Array, water: Uint8Array) {
  const bytes = new Uint8Array(4 * count).fill(255)
  for (let i = 0; i < count; i++) {
    bytes[4 * i] = ways[i]
    bytes[4 * i + 1] = ways[count + i]
    bytes[4 * i + 2] = linear[habitat[7 * count + i] >> 4]
    bytes[4 * i + 3] = 0
  }
  const wet = (k: number) => +(water[k] > 0 && water[k] < 255)
  // The four nodes from this texel on, 10 m apart. See water/farWater.ts.
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const k = 2 * (j * surveyWidth + i), east = +(i < side - 1), south = j < side - 1 ? surveyWidth : 0
      if (!(water[k] | water[k + east] | water[k + south] | water[k + south + east])) continue
      bytes[4 * (j * side + i) + 3] = wetByte[wet(k) | (wet(k + east) << 1) | (wet(k + south) << 2) | (wet(k + south + east) << 3)]
    }
  return bytes
}

export function coverBytes(land: Region) {
  const { habitat, flow, glacier, left, top } = land, extra = land.surface!
  const hydroBytes = new Uint8Array(4 * count)
  const surfaceBytes = new Uint8Array(4 * count)
  // The three low bits of flow hold direction and must never influence
  // interpolated discharge.
  for (let i = 0, o = 0; i < count; i++, o += 4) {
    hydroBytes[o] = Math.round(((flow[i] >>> 3) * 255) / 31)
    hydroBytes[o + 1] = linear[habitat[6 * count + i] & 15] // moisture
    hydroBytes[o + 2] = linear[habitat[7 * count + i] & 15] // soil
    hydroBytes[o + 3] = extra[i] // river gravel and outwash
    surfaceBytes[o] = extra[count + i] // snow
    surfaceBytes[o + 1] = glacier[i]
    surfaceBytes[o + 2] = linear[habitat[5 * count + i] & 15] // rock and scree
    surfaceBytes[o + 3] = Math.round(255 * Math.max(0, 1 - habitat[8 * count + i] / 42)) // burn
  }
  // People drain the ground they live on: no bog pools under a porch.
  for (const { streets } of towns)
    for (const { center, radius } of streets) {
      const reach = radius + 24, at = (n: number) => Math.round(n / broad)
      for (let j = at(center.z - reach - top); j <= at(center.z + reach - top); j++)
        for (let i = at(center.x - reach - left); i <= at(center.x + reach - left); i++) {
          if (i < 0 || j < 0 || i >= side || j >= side) continue
          const dry = 105 + 8 * Math.max(0, townGap(i * broad + left, j * broad + top) - 4), o = 4 * (j * side + i) + 1
          hydroBytes[o] = Math.min(hydroBytes[o], dry)
        }
    }
  const all = new Uint8Array(16 * count)
  all.set(hydroBytes)
  all.set(surfaceBytes, 4 * count)
  all.set(wayBytes(land.ways!, habitat, land.water), 8 * count)
  all.set(flowBytes(land), 4 * flowLayer * count)
  return all
}
