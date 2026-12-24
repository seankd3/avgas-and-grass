// VHF radio reach: line of sight over the terrain, out to a radio horizon that grows with height.
// The world is drawn at reduced scale, so the horizon is scaled down with it.
import { worldScale } from './scale'

export interface Point {
  x: number
  y: number // metres above sea level
  z: number
}
const steepest = 3 // a mountain rises no faster than this over a step, so a high path can take long ones
const finest = 60 // metres; narrower than any ridge worth the name
const deaf = 0.12 // what diffraction leaves behind the worst ridge

// 0 = nothing but static, 1 = loud and clear.
export function signal(from: Point, to: Point, altitude: (x: number, z: number) => number) {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z
  const d = Math.hypot(dx, dz)
  const h1 = Math.max(2, from.y - Math.max(0, altitude(from.x, from.z)))
  const h2 = Math.max(2, to.y - Math.max(0, altitude(to.x, to.z)))
  const horizon = (4120 * (Math.sqrt(h1) + Math.sqrt(h2))) / worldScale
  const q = Math.min(1, 1 - Math.max(0, d / horizon - 0.35) / 0.9)
  if (q <= 0) return 0
  // Terrain between the two antennas. Diffraction lets a little past a ridge, more when it's low.
  // Walk the path in steps no longer than the clearance allows, so no ridge fits between two.
  const slope = steepest + Math.abs(dy) / Math.max(1, d)
  let blocked = 0
  for (let s = Math.min(finest, d / 24); s < d; ) {
    const t = s / d
    const over = altitude(from.x + dx * t, from.z + dz * t) - (from.y + dy * t)
    if (over > blocked) blocked = over
    if (0.6 - blocked / 120 <= deaf) return q * deaf
    s += Math.max(Math.min(finest, d / 24), -over / slope)
  }
  return blocked > 0 ? q * (0.6 - blocked / 120) : q
}
