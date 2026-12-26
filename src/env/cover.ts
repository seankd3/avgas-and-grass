import { townGap } from '../clearings'
import { surveyLimit } from '../land'
import { coverWidth as side, towns, ways, type Region } from '../worldsim'

// 20 m texels centred on nodes. Three layers of four bytes: water, ground
// cover, and roads.
const count = side * side, broad = 20

/** Side of the nearest road, then half its width. Roads are only known about home. */
function wayBytes({ left, top }: Region) {
  const bytes = new Uint8Array(4 * count).fill(255)
  if (!ways) return bytes
  const across = (left + surveyLimit) / broad, down = (top + surveyLimit) / broad
  for (let j = Math.max(0, -down); j < Math.min(side, side - down); j++)
    for (let i = Math.max(0, -across); i < Math.min(side, side - across); i++) {
      const o = 4 * (j * side + i), k = (j + down) * side + i + across
      bytes[o] = ways[k]
      bytes[o + 1] = ways[count + k]
    }
  return bytes
}

export function coverBytes(land: Region) {
  const { habitat, flow, glacier, left, top } = land, extra = land.surface!
  const hydroBytes = new Uint8Array(4 * count)
  const surfaceBytes = new Uint8Array(4 * count)
  const linear = Uint8Array.from({ length: 16 }, (_, k) => Math.round(k * k * 255 / 225))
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
  const all = new Uint8Array(12 * count)
  all.set(hydroBytes)
  all.set(surfaceBytes, 4 * count)
  all.set(wayBytes(land), 8 * count)
  return all
}
