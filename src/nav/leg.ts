import { course, nm, type Field, type Point } from './course'

// Straight leg at the current airspeed, fuel flow and wind. The terrain
// samples include the destination but exclude the point under the airplane.
export function legEstimate(from: Point & { speed: number }, to: Field, wind: Point,
  usable: number, flow: number, terrain: (x: number, z: number) => number) {
  const d = course(from, to).distance * nm
  const x = to.x - from.x, z = to.z - from.z
  const n = Math.min(512, Math.max(1, Math.ceil(d / 60)))
  let high = to.y
  for (let i = 1; i <= n; i++) high = Math.max(high, terrain(from.x + x * i / n, from.z + z * i / n))
  const result = { high, spacing: d / n }
  if (from.speed < 5 || d < 1) return result
  const cross = (x * wind.z - z * wind.x) / d
  const along = (wind.x * x + wind.z * z) / d
  if (Math.abs(cross) >= from.speed) return { ...result, blocked: true }
  const speed = Math.sqrt(from.speed ** 2 - cross ** 2) + along
  if (speed <= 0) return { ...result, blocked: true }
  const hours = d / speed / 3600
  return { ...result, minutes: hours * 60, remaining: flow > 0 ? usable - flow * hours : undefined }
}
