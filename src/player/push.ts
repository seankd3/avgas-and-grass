import { axes, type Plane, type Shove } from '../flight'
import { clamp } from '../land'
import { liftStruts } from '../airframe/planform'
import { anchors, type Point } from './anchors'

// Moving the airplane by hand. The pilot leans on the tail, a strut or a wheel and walks it along,
// forward or back, or lifts the tail by its handle and carries it round to turn the airplane.

/** One person's steady lean, N, which fades to nothing as the airplane comes up to `pace`, m/s. */
export const steady = 370, pace = 1.3
/** The tail's weight taken off its wheel to carry it sideways, N. */
const lift = 350
/** Throwing the weight in the other way gives this much more for a moment, which is how a wheel is rocked out. */
const heave = 0.9, spent = 0.5
/** Below this the engine is only ticking over, rpm. */
const idling = 1000

export type Grip = { at: Point; what: 'tail' | 'strut' | 'wheel' } // in the drawn airplane's frame (anchors.ts)
const tail = anchors.hull[anchors.hull.length - 1].at
export const grips: readonly Grip[] = [
  { at: [0, 0.12, 4.3], what: 'tail' },
  { at: tail, what: 'tail' },
  ...anchors.wheels.map((at) => ({ at, what: 'wheel' as const })),
  // A lift strut where a hand comes to it, and further out along the wing.
  ...[-1, 1].flatMap((s) => liftStruts(s).flatMap(({ anchor: a, end: b }) =>
    [0.3, 0.5].map((t) => ({ at: a.map((v, i) => v + (b[i] - v) * t) as unknown as Point, what: 'strut' as const })))),
]

export const pushable = (p: Plane) => p.ground && !p.floats && !p.crash && p.rpm < idling && p.groundSpeed < 2.5

/** How fast something fixed to the airplane at a point on the ground is moving, m/s. */
export function drift(p: Plane, x: number, z: number) {
  return { x: p.vx - p.yawRate * (z - p.z), z: p.vz + p.yawRate * (x - p.x) }
}

export class Push {
  private way = { x: 0, z: 0 }
  private idle = Infinity
  private surge = 0
  /** Let go: the next lean starts fresh. */
  rest(dt: number) {
    this.idle += dt
    this.surge = 0
  }
  /** The lean on `grip` toward (x, z), a unit vector over the ground, with this share of full strength. */
  lean(p: Plane, grip: Grip, x: number, z: number, strength: number, dt: number): Shove {
    if (this.idle > 0.6 || x * this.way.x + z * this.way.z < -0.3) {
      this.surge = 1
      this.way = { x, z }
    }
    this.idle = 0
    const [f, u, r] = axes(p.heading, p.pitch, p.bank)
    const at: Shove['at'] = [-grip.at[2], grip.at[1], grip.at[0]]
    const v = drift(p, p.x + f[0] * at[0] + u[0] * at[1] + r[0] * at[2], p.z + f[2] * at[0] + u[2] * at[1] + r[2] * at[2])
    const force = strength * steady * (1 + heave * this.surge) * clamp((pace - v.x * x - v.z * z) / 0.4)
    this.surge *= Math.exp(-dt / spent)
    const aside = grip.what === 'tail' ? Math.abs(x * r[0] + z * r[2]) : 0
    return { at, force: [x * force, strength * lift * aside, z * force] }
  }
}
