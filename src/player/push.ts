import * as T from 'three'
import { axes, type Plane, type Shove } from '../flight'
import { clamp } from '../land'
import { liftStruts } from '../airframe/planform'
import { tailSection } from '../airframe/tail'
import { anchors, type Point } from './anchors'
import type { Hold } from './walker'

// Moving the airplane by hand. The pilot leans on the tail, a strut or a wheel and walks it along,
// forward or back, or lifts the tail by its handle and carries it round to turn the airplane.

/** One person's steady lean, N, which fades to nothing as the airplane comes up to `pace`, m/s. */
export const steady = 400, pace = 1.3
/** The tail's weight taken off its wheel to carry it sideways, N. */
const lift = 350
/** Throwing the weight in the other way gives this much more for a moment, which is how a wheel is rocked out. */
const heave = 1.2, spent = 0.5
/** Below this the engine is only ticking over, rpm. */
const idling = 1000

export type Grip = { at: Point; what: 'tail' | 'strut' | 'wheel'; along?: Point } // in the drawn airplane's frame (anchors.ts), `along` up a strut
const tail = anchors.hull[anchors.hull.length - 1].at
export const grips: readonly Grip[] = [
  { at: [0, 0.12, 4.3], what: 'tail' },
  { at: tail, what: 'tail' },
  ...anchors.wheels.map((at) => ({ at, what: 'wheel' as const })),
  // A lift strut where a hand comes to it, and further out along the wing.
  ...[-1, 1].flatMap((s) => liftStruts(s).flatMap(({ anchor: a, end: b }) =>
    [0.3, 0.5].map((t) => ({
      at: a.map((v, i) => v + (b[i] - v) * t) as unknown as Point, what: 'strut' as const, along: b.map((v, i) => v - a[i]) as unknown as Point,
    })))),
]

const x = new T.Vector3(), y = new T.Vector3(), z = new T.Vector3(), basis = new T.Matrix4()
/** Where each hand goes on a grip, for someone whose eyes are at `eye`, all in the drawn airplane's frame. */
export function handholds({ at, what, along }: Grip, eye: T.Vector3): [left: Hold, right: Hold] {
  const holds = [-1, 1].map((): Hold => ({ pos: new T.Vector3(), quat: new T.Quaternion(), grasp: 'sill' })) as [Hold, Hold]
  if (along) {
    // Wrapped round the tube, one above the other, thumbs up.
    y.set(...along).normalize()
    z.set(...at).sub(eye).negate()
    z.addScaledVector(y, -z.dot(y)).normalize()
    basis.makeBasis(x.crossVectors(y, z), y, z)
    const up = (eye.z - at[2]) * y.x - (eye.x - at[0]) * y.z > 0 ? 1 : -1 // the hand on the side the strut climbs to is the higher
    for (const [k, h] of holds.entries()) {
      h.pos.set(...at).addScaledVector(y, (k ? 1 : -1) * up * 0.15)
      h.quat.setFromRotationMatrix(basis)
      h.grasp = 'post'
    }
    return holds
  }
  // Over an edge or a tread, side by side: `z` comes back toward the pilot and `over` leans the palms.
  let over = 0.75
  const put = (k: number, px: number, py: number, pz: number) => holds[k].pos.set(px, py, pz)
  if (what === 'wheel') {
    const back = eye.z > at[2] ? 1 : -1, r = anchors.tire + 0.012
    z.set(0, 0, back)
    for (const k of [0, 1]) put(k, at[0] + (k ? 1 : -1) * back * 0.085, at[1] + 0.75 * r, at[2] + 0.66 * r * back)
    over = 0.85
  } else if (Math.abs(eye.x) > 1.75) {
    // At the tip of the stabilizer.
    const s = Math.sign(eye.x)
    z.set(s, 0, 0)
    for (const k of [0, 1]) put(k, s * 1.56, at[1], 3.98 - (k ? 1 : -1) * s * 0.12)
  } else {
    // Along the front of the stabilizer, or behind it the elevators, one hand each side of the rudder if it is in the way.
    const behind = eye.z > 4.1, middle = Math.abs(eye.x) < (behind ? 0.32 : 0.5)
    z.set(0, 0, behind ? 1 : -1)
    for (const k of [0, 1]) {
      const outward = (k ? 1 : -1) * z.z
      let px = middle && behind ? outward * 0.3 : (Math.sign(eye.x) || 1) * clamp(Math.abs(eye.x), 0.55, 1.05) + outward * 0.17
      if (middle && !behind) px = (Math.sign(eye.x) || 1) * 0.55 + outward * 0.17
      put(k, px, grips[0].at[1], behind ? tailSection('elevator', Math.abs(px)).end : tailSection('stabilizer', Math.abs(px)).nose)
    }
  }
  for (const [k, h] of holds.entries()) {
    const s = k ? 1 : -1
    // Thumbs toward each other, the backs of the hands up and toward the pilot, the fingers over the top.
    y.set(0, 1, 0).cross(z).multiplyScalar(-s)
    x.set(0, 1, 0).multiplyScalar(Math.cos(over)).addScaledVector(z, Math.sin(over)).multiplyScalar(s)
    basis.makeBasis(x, y, new T.Vector3().crossVectors(x, y))
    h.quat.setFromRotationMatrix(basis)
  }
  return holds
}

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
