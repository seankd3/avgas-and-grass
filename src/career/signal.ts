// VHF radio reach: line of sight over the terrain, out to a radio horizon that grows with height.
// The world is drawn at reduced scale, so the horizon is scaled down with it.
export const worldScale = 10

export interface Point {
  x: number
  y: number // metres above sea level
  z: number
}
// 0 = nothing but static, 1 = loud and clear.
export function signal(from: Point, to: Point, altitude: (x: number, z: number) => number) {
  const d = Math.hypot(to.x - from.x, to.z - from.z)
  const h1 = Math.max(2, from.y - Math.max(0, altitude(from.x, from.z)))
  const h2 = Math.max(2, to.y - Math.max(0, altitude(to.x, to.z)))
  const horizon = (4120 * (Math.sqrt(h1) + Math.sqrt(h2))) / worldScale
  let q = 1 - Math.max(0, d / horizon - 0.35) / 0.9
  // Terrain between the two antennas. Diffraction lets a little past a ridge, more when it's low.
  let blocked = 0
  for (let i = 1; i < 24; i++) {
    const t = i / 24
    const x = from.x + (to.x - from.x) * t,
      z = from.z + (to.z - from.z) * t
    const ray = from.y + (to.y - from.y) * t
    blocked = Math.max(blocked, altitude(x, z) - ray)
  }
  if (blocked > 0) q *= Math.max(0.12, 0.6 - blocked / 120)
  return Math.max(0, Math.min(1, q))
}
