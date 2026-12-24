import type { Vector3 } from 'three'

// The walk as drawn. The body moves in fixed 60 Hz steps, so the camera sits between its last two
// states at whatever rate the screen runs. A step up onto a crate or down off a ledge moves the
// feet at once; the eye keeps its height and eases after them, settled in about 0.12 s.
export type Stance = { x: number; y: number; z: number; eye: number; dip: number; bob: number }
const settle = 0.04 // time constant, s: 95 % of a step is gone in three of these
const ledge = 0.02 // the feet rising this much more than the ground under them is a step, m

const blank = (): Stance => ({ x: 0, y: 0, z: 0, eye: 0, dip: 0, bob: 0 })

export class Drawn {
  private last = blank()
  private now = blank()
  private lift = 0 // how far the eye is still behind the feet, m

  /** Straight to a pose: a teleport, or the start of a walk. */
  reset(feet: Vector3, eye: number, dip = 0, bob = 0) {
    this.lift = 0
    this.set(this.now, feet, eye, dip, bob)
    Object.assign(this.last, this.now)
  }

  /** After each body step. `rise` is how far the feet went up while grounded, `slope` how far the
   * ground under them did; both 0 in the air. */
  step(feet: Vector3, eye: number, dip: number, bob: number, rise: number, slope: number, dt: number) {
    const spare = this.last
    this.last = this.now
    this.now = spare
    const jump = rise - slope
    this.lift *= Math.exp(-dt / settle)
    if (Math.abs(this.lift) < 1e-4) this.lift = 0
    if (Math.abs(jump) > ledge) this.lift -= jump
    this.set(this.now, feet, eye, dip, bob)
  }

  private set(s: Stance, feet: Vector3, eye: number, dip: number, bob: number) {
    s.x = feet.x
    s.y = feet.y + this.lift
    s.z = feet.z
    s.eye = eye
    s.dip = dip
    s.bob = bob
  }

  /** The stance `part` (0 to 1) of the way from the last step to this one. */
  at(part: number, out: Stance) {
    const a = this.last,
      b = this.now,
      t = Math.max(0, Math.min(1, part))
    out.x = a.x + (b.x - a.x) * t
    out.y = a.y + (b.y - a.y) * t
    out.z = a.z + (b.z - a.z) * t
    out.eye = a.eye + (b.eye - a.eye) * t
    out.dip = a.dip + (b.dip - a.dip) * t
    out.bob = a.bob + (b.bob - a.bob) * t
    return out
  }
}
export const stance = blank
