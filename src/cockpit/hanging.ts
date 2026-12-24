import * as T from 'three'
import { axes, step as tick, type Plane } from '../flight'

// Things that hang in the cabin and swing: each a damped pendulum feeling gravity less the
// airplane's own acceleration, in cabin axes. In a coordinated turn that pull runs straight down
// through the floor and they hang centred; in a slip they lean to the low side, like the ball.
// Stepped with the flight model, so they swing alike at any frame rate.
const h = tick / 2
const gravity = 9.81
const most = 6 * gravity // a crash or a teleport is not asked to swing anything further than this

/** How far it may lean before it meets the cabin, as the tangent of the angle each way. */
export type Room = { left: number; right: number; fore: number; aft: number }

export class Pendulum {
  // Which way it hangs in cabin axes (right, up, aft), and how that is changing.
  readonly hang = new T.Vector3(0, -1, 0)
  private readonly speed = new T.Vector3()
  constructor(
    readonly length: number,
    readonly room: Room,
    readonly damping = 2.1,
  ) {}
  step(pull: T.Vector3) {
    const { hang: d, speed: v, room } = this
    v.addScaledVector(pull, h / this.length).multiplyScalar(Math.exp(-this.damping * h))
    v.addScaledVector(d, -v.dot(d))
    d.addScaledVector(v, h)
    const down = Math.max(0.05, -d.y)
    d.y = -down
    const x = Math.max(-room.left * down, Math.min(room.right * down, d.x)),
      z = Math.max(-room.fore * down, Math.min(room.aft * down, d.z))
    // It knocks against the lining and comes back a little.
    if (x !== d.x) v.x *= -0.3
    if (z !== d.z) v.z *= -0.3
    d.set(x, d.y, z).normalize()
  }
}

export class Hanging {
  private things: { pendulum: Pendulum; pose: (turn: T.Quaternion) => void }[] = []
  private last?: [number, number, number]
  private readonly pull = new T.Vector3()
  private readonly turn = new T.Quaternion()
  private static readonly down = new T.Vector3(0, -1, 0)

  add(pendulum: Pendulum, pose: (turn: T.Quaternion) => void) {
    this.things.push({ pendulum, pose })
    return pendulum
  }
  /** After each step of the flight model. */
  step(p: Pick<Plane, 'vx' | 'vy' | 'vz' | 'heading' | 'pitch' | 'bank'>) {
    const last = (this.last ??= [p.vx, p.vy, p.vz])
    const ax = (last[0] - p.vx) / tick,
      ay = (last[1] - p.vy) / tick - gravity,
      az = (last[2] - p.vz) / tick
    last[0] = p.vx
    last[1] = p.vy
    last[2] = p.vz
    const [f, u, r] = axes(p.heading, p.pitch, p.bank)
    this.pull
      .set(ax * r[0] + ay * r[1] + az * r[2], ax * u[0] + ay * u[1] + az * u[2], -(ax * f[0] + ay * f[1] + az * f[2]))
      .clampLength(0, most)
    for (const { pendulum } of this.things) {
      pendulum.step(this.pull)
      pendulum.step(this.pull)
    }
  }
  pose() {
    for (const { pendulum, pose } of this.things) pose(this.turn.setFromUnitVectors(Hanging.down, pendulum.hang))
  }
}
