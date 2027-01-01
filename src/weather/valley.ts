import { blend, smooth } from '../land'
import { heldSize, region, surveyWidth } from '../worldsim'
import { cloudGrain } from './cloudField'

// Moist air settles in sheltered basins in light winds. Daytime heating
// disperses it. The existing low cloud takes over in thick weather.
export function valleyMist(sunY: number, mist: number, wet: number, speed: number, cover: number) {
  const moisture = Math.max(smooth(.02, .24, mist), .8 * wet)
  return moisture * (1 - smooth(.07, .34, sunY)) * (1 - smooth(2, 7, speed)) * (1 - smooth(.58, .92, cover))
}

// Extinction per metre at full density. Visibility is the 2% contrast range.
export const mistExtinction = .00118

// The same 20 m survey samples as landShadeHeights, without half-float rounding.
function height(head: Uint16Array, x: number, z: number) {
  const i = Math.floor(x), j = Math.floor(z), a = 2 * (j * surveyWidth + i), b = a + 2 * surveyWidth
  return .1 * blend(blend(head[a], head[a + 2], x - i), blend(head[b], head[b + 2], x - i), z - j)
}

/** Point sample for local visibility and suspended moisture. The renderer
 * averages along the view ray and uses the survey mip for the surrounding
 * hills. Approximate that 1.28 km footprint with 16 evenly spaced taps. */
export function basinDensity(x: number, y: number, z: number, driftX: number, driftZ: number) {
  if (!region) return 0
  const { left, top, head } = region
  const u = (x - left) / 20, v = (z - top) / 20
  const edge = Math.max(Math.abs(x - left - heldSize / 2), Math.abs(z - top - heldSize / 2)) / (heldSize + 20)
  if (edge >= .485) return 0
  const floor = height(head, u, v), above = Math.max(0, y - Math.max(0, floor))
  if (above >= 109) return 0
  let hills = 0
  for (let i = -24; i <= 24; i += 16) for (let j = -24; j <= 24; j += 16)
    hills += height(head, u + i, v + j)
  const catchment = smooth(6, 85, hills / 16 - floor)
  if (!catchment) return 0
  const billow = cloudGrain((x - .24 * driftX) / 1360, (z - .24 * driftZ) / 1360)
  const thick = 16 + 55 * catchment + 38 * billow
  return (1 - smooth(.445, .485, edge)) * catchment * smooth(.18, .72, billow) * (1 - smooth(.15 * thick, thick, above))
}
