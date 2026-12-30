import * as T from 'three'
import { chord, leadingZ, span } from '../airframe/planform'
import { anchors } from '../player/anchors'
import { stature, type Mammal } from './behavior'
import type { Animal } from './habitat'

// The airplane against an animal: which part meets it, and the blow each takes.

/** Typical grown weights, kg. */
export const weight: Record<Mammal, number> = { bear: 230, moose: 450, caribou: 110, sheep: 75, fox: 5 }
// Flesh and a folding airframe give back little.
const bounce = 0.18

export type Struck = { what: 'cabin' | 'left' | 'right'; wheel?: 0 | 1 }
const parts: (Struck & { at: readonly number[]; half: readonly number[] })[] = [
  // The propeller's disk, then the cowl and cabin.
  { what: 'cabin', at: [0, 0.03, -2.12], half: [0.95, 0.95, 0.06] },
  { what: 'cabin', at: [0, 0, 0], half: [0.55, 0.65, 2.14] },
  { what: 'left', at: [-span / 2, 1.1, leadingZ + chord / 2], half: [span / 2, 0.12, chord / 2] },
  { what: 'right', at: [span / 2, 1.1, leadingZ + chord / 2], half: [span / 2, 0.12, chord / 2] },
  ...anchors.wheels.map(
    (at, i) => ({ what: 'cabin', wheel: i as 0 | 1, at, half: [0.15, 0.4, 0.4] }) as const,
  ),
]

const body = new T.Vector3()
/** The part of the airplane an animal is touching. */
export function touching(plane: { position: T.Vector3; quaternion: T.Quaternion }, turned: T.Quaternion, a: Animal) {
  const h = stature[a.brain.species] * a.scale,
    r = 0.39 * h
  body.copy(a.p)
  body.y += 0.62 * h
  body.sub(plane.position)
  if (body.lengthSq() > (span + r) ** 2) return
  body.applyQuaternion(turned)
  for (const part of parts) {
    const x = Math.max(0, Math.abs(body.x - part.at[0]) - part.half[0]),
      y = Math.max(0, Math.abs(body.y - part.at[1]) - part.half[1]),
      z = Math.max(0, Math.abs(body.z - part.at[2]) - part.half[2])
    if (x * x + y * y + z * z < r * r) return part
  }
}

type Velocity = { vx: number; vy: number; vz: number }
/**
 * One blow between two bodies, along the way they close. Changes both velocities, keeping the
 * momentum they share, and returns the closing speed, the impulse in N s and the mass that felt it.
 */
export function blow(a: Velocity, massA: number, b: Velocity, massB: number) {
  const x = a.vx - b.vx,
    y = a.vy - b.vy,
    z = a.vz - b.vz
  const speed = Math.hypot(x, y, z),
    mass = (massA * massB) / (massA + massB)
  const share = mass * (1 + bounce)
  a.vx -= (x * share) / massA
  a.vy -= (y * share) / massA
  a.vz -= (z * share) / massA
  b.vx += (x * share) / massB
  b.vy += (y * share) / massB
  b.vz += (z * share) / massB
  return { speed, impulse: share * speed, mass }
}

/** An animal the airplane has thrown: loose until it comes to rest, and never walking again. */
export type Loose = Velocity & { spin: number; still: boolean; rest: number }
const h = 1 / 120
/** Tumble a thrown body on by dt. Returns true on the step it comes to rest. */
export function tumble(a: Animal, dt: number, height: (x: number, z: number) => number) {
  const v = a.loose!
  if (v.still) return false
  v.rest += dt
  while (v.rest >= h) {
    v.rest -= h
    v.vy -= 9.81 * h
    a.p.x += v.vx * h
    a.p.y += v.vy * h
    a.p.z += v.vz * h
    a.yaw += v.spin * h
    const ground = height(a.p.x, a.p.z)
    if (a.p.y > ground) continue
    // Dragged to a stop over brush and gravel, harder the harder it comes down.
    const speed = Math.hypot(v.vx, v.vz)
    const drag = 0.65 * (9.81 * h + Math.max(0, -v.vy) * 0.25)
    const keep = speed > drag ? 1 - drag / speed : 0
    a.p.y = ground
    v.vx *= keep
    v.vz *= keep
    v.spin *= 0.96
    v.vy = v.vy < -2 ? -0.2 * v.vy : 0
    if (!keep) {
      v.vx = v.vz = v.vy = v.spin = 0
      return (v.still = true)
    }
  }
  return false
}
