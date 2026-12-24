import { clamp } from '../land'
import { stature } from './behavior'
import type { Animal } from './habitat'

/** Ground each member keeps to itself, m. */
export const elbow = (a: Animal) => 0.4 * stature[a.brain.species] * a.scale
const alive = (m: Animal) => m.brain.hp > 0

/** Where the living band is and how far it should spread. Undefined for a loner. */
const middle = { x: 0, z: 0, spread: 0 }
export function gathering(a: Animal) {
  let n = 0
  middle.x = middle.z = 0
  for (const m of a.band)
    if (alive(m)) {
      n++
      middle.x += m.p.x
      middle.z += m.p.z
    }
  if (n < 2) return
  middle.x /= n
  middle.z /= n
  // A little wider than the spacing the band grazes at.
  middle.spread = 4 + 2.6 * Math.sqrt(n)
  return middle
}

/**
 * The heading for one running member that wants to go along `course`: with the band's own heading,
 * in toward its middle once it strays, and away from whoever it would bump into next. Sets how
 * hard it runs, so leaders ease off and stragglers catch up.
 */
export function run(a: Animal, course: number) {
  const band = gathering(a)
  if (!band) {
    a.brain.effort = 1
    return course
  }
  const { p } = a
  let x = Math.sin(course),
    z = Math.cos(course)
  const ahead = (p.x - band.x) * x + (p.z - band.z) * z
  // Room to string out before anyone hurries or waits.
  const late = Math.sign(ahead) * Math.max(0, Math.abs(ahead) - 0.8 * band.spread)
  a.brain.effort = clamp(1 - (0.5 * late) / band.spread, 0.72, 1.12)
  const vx = Math.sin(a.yaw) * a.brain.speed,
    vz = Math.cos(a.yaw) * a.brain.speed
  let hx = 0,
    hz = 0
  for (const m of a.band) {
    if (m === a || !alive(m)) continue
    hx += Math.sin(m.yaw)
    hz += Math.cos(m.yaw)
    const dx = m.p.x - p.x,
      dz = m.p.z - p.z
    if (dx * dx + dz * dz > 64) continue
    // Closest approach over the next second and a half, and what is left between them then.
    const ux = Math.sin(m.yaw) * m.brain.speed - vx,
      uz = Math.cos(m.yaw) * m.brain.speed - vz
    const t = clamp(-(dx * ux + dz * uz) / Math.max(0.01, ux * ux + uz * uz), 0, 1.5)
    const ex = dx + ux * t,
      ez = dz + uz * t,
      miss = Math.hypot(ex, ez),
      want = 2 * (elbow(a) + elbow(m))
    if (miss >= want) continue
    const push = (1.6 * (1 - miss / want) * (1 - t / 2)) / Math.max(0.05, miss)
    x -= ex * push
    z -= ez * push
  }
  const flock = Math.max(1, Math.hypot(hx, hz)),
    dx = band.x - p.x,
    dz = band.z - p.z,
    stray = Math.hypot(dx, dz)
  const pull = clamp((stray - band.spread) / band.spread, 0, 1.4) / Math.max(1, stray)
  return Math.atan2(x + (0.6 * hx) / flock + dx * pull, z + (0.6 * hz) / flock + dz * pull)
}

/** Shoulder apart from the member this one overlaps most. False when it stands clear. */
export function shoulder(a: Animal, at: { x: number; z: number }) {
  let deepest = 0,
    x = 0,
    z = 0
  for (const m of a.band) {
    if (m === a || !alive(m)) continue
    const dx = at.x - m.p.x,
      dz = at.z - m.p.z,
      d = Math.hypot(dx, dz),
      over = elbow(a) + elbow(m) - d
    if (over <= deepest) continue
    deepest = over
    x = d > 0.01 ? dx / d : Math.cos(a.yaw)
    z = d > 0.01 ? dz / d : -Math.sin(a.yaw)
  }
  if (!deepest) return false
  at.x += x * deepest
  at.z += z * deepest
  return true
}
