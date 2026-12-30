// How a person gets about: where they go, around what, and where each foot comes down. Metres and
// seconds, +Z forward at zero yaw. Stepped at a fixed rate and drawn between steps, so the same
// walk happens at any frame rate. No graphics here.
export type Spot = { x: number; z: number }
// The ground underfoot. `clear` is false inside walls, trees, wrecks and the airplane.
export interface Footing {
  height(x: number, z: number): number
  depth(x: number, z: number, y: number): number
  clear(x: number, z: number, y: number): boolean
}
// A route finder may name the next spot to walk to. Without one, or when it has nothing to say, the
// walker feels its own way along walls. This is where a shared walking map plugs in.
export type Guide = (from: Spot, to: Spot) => Spot | undefined

export const tick = 1 / 60
const wade = 0.35 // deeper water than this is a barrier
const reach = 0.75 // how far ahead a walker feels for walls
const turnStep = Math.PI / 12
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))
const smooth = (t: number) => t * t * (3 - 2 * t)

export interface Foot {
  side: 1 | -1
  x: number // the ball of the foot, which is what stays put
  y: number
  z: number
  yaw: number
  swing: number // 0 to 1 through the air, 1 when down
  lift: number // metres of clearance now
  roll: number // heel raised about the ball, radians
}
const foot = (side: 1 | -1): Foot => ({ side, x: 0, y: 0, z: 0, yaw: 0, swing: 1, lift: 0, roll: 0 })

export class Walk {
  x = 0
  y = 0
  z = 0
  yaw = 0
  speed = 0
  readonly feet: [Foot, Foot] = [foot(-1), foot(1)]
  target: Spot | undefined
  face: Spot | undefined // turn this way when standing
  stop = 1.8 // how close is close enough
  limp = 0 // 0 sound, 1 barely putting weight on the right leg
  pace = 1.4
  hurry = 2.3
  private from = [0, 0].map(() => ({ x: 0, z: 0, yaw: 0 }))
  private heading = 0
  private wall: { side: 1 | -1; near: number; since: number; x: number; z: number } | undefined
  private think = 0
  private inside = false // set down within a wall or against the airplane: get out before anything else
  private left = 0
  private before = { x: 0, y: 0, z: 0, yaw: 0, feet: [foot(-1), foot(1)] as [Foot, Foot] }
  // What is drawn: the state between the last two steps.
  readonly drawn = { x: 0, y: 0, z: 0, yaw: 0, feet: [foot(-1), foot(1)] as [Foot, Foot] }

  constructor(private ground: Footing, private readonly size = 1, private guide?: Guide) {}

  place(x: number, z: number, yaw: number) {
    this.x = x
    this.z = z
    this.y = this.ground.height(x, z)
    this.yaw = this.heading = wrap(yaw)
    this.speed = 0
    this.wall = undefined
    this.inside = false
    this.left = this.think = 0
    for (const f of this.feet) {
      this.neutral(f, f)
      f.y = this.ground.height(f.x, f.z)
      f.yaw = this.yaw
      f.swing = 1
      f.lift = f.roll = 0
    }
    this.keep(this.before)
    this.keep(this.drawn)
  }
  private keep(to: Walk['drawn']) {
    to.x = this.x
    to.y = this.y
    to.z = this.z
    to.yaw = this.yaw
    for (let i = 0; i < 2; i++) Object.assign(to.feet[i], this.feet[i])
  }

  update(dt: number) {
    this.left = Math.min(this.left + dt, 0.25)
    while (this.left >= tick - 1e-9) {
      this.left = Math.max(0, this.left - tick)
      this.keep(this.before)
      this.step()
    }
    const k = this.left / tick, a = this.before, d = this.drawn
    d.x = a.x + (this.x - a.x) * k
    d.y = a.y + (this.y - a.y) * k
    d.z = a.z + (this.z - a.z) * k
    d.yaw = a.yaw + wrap(this.yaw - a.yaw) * k
    for (let i = 0; i < 2; i++) {
      const f = a.feet[i], g = this.feet[i], o = d.feet[i]
      o.x = f.x + (g.x - f.x) * k
      o.y = f.y + (g.y - f.y) * k
      o.z = f.z + (g.z - f.z) * k
      o.yaw = f.yaw + wrap(g.yaw - f.yaw) * k
      o.lift = f.lift + (g.lift - f.lift) * k
      o.roll = f.roll + (g.roll - f.roll) * k
      o.swing = g.swing
    }
  }

  private step() {
    const goal = this.target
    let want = 0
    if (goal) {
      const gap = Math.hypot(goal.x - this.x, goal.z - this.z) - this.stop
      // Set off only once there is a real step to take, then walk all the way up.
      if (gap > (this.speed > 0.05 ? 0.03 : 0.45)) {
        if ((this.think -= tick) <= 0) {
          this.think = 0.1
          this.steer(this.guide?.(this, goal) ?? goal)
        }
        const top = (gap > 6 ? this.hurry : this.pace) * this.size * (1 - 0.5 * this.limp)
        want = Math.min(top, 0.35 + gap * 1.4)
        // Slow down through a sharp turn instead of skating sideways.
        want *= Math.max(0.15, Math.cos(Math.min(Math.PI / 2, Math.abs(wrap(this.heading - this.yaw)))))
      } else this.wall = undefined
    }
    if (want) this.turn(this.heading, 5.5)
    else if (this.face) {
      const a = Math.atan2(this.face.x - this.x, this.face.z - this.z)
      if (Math.abs(wrap(a - this.yaw)) > 0.75 || this.stepping()) this.turn(a, 2.2)
    }
    // Nobody speeds up away from their own back foot.
    const behind = this.trailing() / this.size
    if (behind > 0.55) want = Math.min(want, this.speed * 0.5)
    const change = (want <= this.speed ? 3.5 : behind > 0.35 ? 0 : 1.6) * tick
    this.speed += Math.max(-change, Math.min(change, want - this.speed))
    if (this.speed > 0) {
      const dx = Math.sin(this.yaw) * this.speed * tick, dz = Math.cos(this.yaw) * this.speed * tick
      // Rub past a corner rather than stop dead on it.
      const both = this.open(this.x + dx, this.z + dz)
      const wide = both || this.open(this.x + dx, this.z), deep = both || (!wide && this.open(this.x, this.z + dz))
      if (wide) this.x += dx
      if (deep) this.z += dz
      if (wide || deep) this.y += (this.ground.height(this.x, this.z) - this.y) * Math.min(1, tick * 14)
      else {
        this.speed = 0
        this.think = 0
      }
    }
    this.stride()
  }
  private turn(to: number, rate: number) {
    const off = wrap(to - this.yaw), most = rate * tick
    this.yaw = wrap(this.yaw + Math.max(-most, Math.min(most, off * Math.min(1, tick * 9))))
  }
  // How far the foot still on the ground behind is from under the hip.
  private trailing() {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw)
    let most = 0
    for (const f of this.feet) if (f.swing >= 1) most = Math.max(most, (this.x - f.x) * s + (this.z - f.z) * c)
    return most
  }
  private stepping() {
    return this.feet[0].swing < 1 || this.feet[1].swing < 1
  }

  private open(x: number, z: number) {
    const y = this.ground.height(x, z)
    if (Math.abs(y - this.y) > 0.3 + Math.hypot(x - this.x, z - this.z) * 1.1) return false
    return this.ground.depth(x, z, y) <= wade && (this.inside || this.ground.clear(x, z, y))
  }
  private free(a: number) {
    // The next step, half way and far ahead, so neither a corner nor a thin wall is missed.
    const s = Math.sin(a), c = Math.cos(a)
    return this.open(this.x + s * 0.08, this.z + c * 0.08) && this.open(this.x + s * reach * 0.45, this.z + c * reach * 0.45) &&
      this.open(this.x + s * reach, this.z + c * reach)
  }
  // Straight there when nothing is in the way. Otherwise a hand on the wall until the way is clear
  // and nearer than where the wall was met, which gets out of any dead end.
  private steer(to: Spot) {
    this.inside = !this.ground.clear(this.x, this.z, this.y)
    if (this.inside) {
      for (const r of [0.4, 0.8, 1.4, 2.2])
        for (let i = 0; i < 24; i++) {
          const a = i * turnStep, x = this.x + Math.sin(a) * r, z = this.z + Math.cos(a) * r
          if (!this.ground.clear(x, z, this.ground.height(x, z))) continue
          this.heading = a
          return
        }
      return
    }
    const straight = Math.atan2(to.x - this.x, to.z - this.z)
    const d = Math.hypot(to.x - this.x, to.z - this.z)
    const w = this.wall
    if (this.free(straight) && (!w || d < w.near - 0.25)) {
      this.wall = undefined
      this.heading = straight
      return
    }
    if (!w) {
      let side: 1 | -1 = 1
      for (let i = 1; i <= 12; i++) {
        if (this.free(straight + i * turnStep)) break
        if (this.free(straight - i * turnStep)) {
          side = -1
          break
        }
      }
      this.wall = { side, near: d, since: 0, x: this.x, z: this.z }
      this.heading = straight
    } else {
      w.since += 0.1
      // Hold a course round the corner until it has been walked; feeling again on the spot only spins.
      if (Math.hypot(this.x - w.x, this.z - w.z) < 0.3 && this.free(this.heading)) return
      w.x = this.x
      w.z = this.z
      if (w.since > 45) {
        w.side = w.side === 1 ? -1 : 1 // the long way round
        w.since = 0
      }
    }
    const side = this.wall!.side
    const start = w ? this.heading - side * 2 * turnStep : straight // a wide enough arc to meet the wall again
    for (let i = 0; i < 24; i++) {
      const a = start + side * i * turnStep
      if (!this.free(a)) continue
      this.heading = wrap(a)
      return
    }
  }

  // Under the hip, a little forward of the ankle.
  private neutral(f: Foot, out: Spot, x = this.x, z = this.z, ahead = 0) {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), across = f.side * 0.095 * this.size, along = 0.1 * this.size + ahead
    out.x = x + c * across + s * along
    out.z = z - s * across + c * along
  }
  // The foot that has fallen farthest behind swings through and is put down as far ahead. Until
  // then it does not move at all.
  private stride() {
    const v = this.speed, s = Math.sin(this.yaw), c = Math.cos(this.yaw)
    const length = Math.max(0.55, Math.min(1.45, 0.6 + 0.5 * v / this.size)) * this.size // two steps
    const at = { x: 0, z: 0 }
    let next: Foot | undefined, most = 0
    for (const f of this.feet) {
      this.neutral(f, at)
      if (f.swing < 1) continue
      const duty = 0.6 - (f.side > 0 ? 0.1 * this.limp : 0)
      const behind = (at.x - f.x) * s + (at.z - f.z) * c
      const off = Math.hypot(at.x - f.x, at.z - f.z), twist = Math.abs(wrap(this.yaw - f.yaw))
      const due = v > 0.12 ? behind / (length * duty * 0.58) : Math.max(off / 0.07, twist / 0.3)
      if (due >= 1 && due > most) (next = f), (most = due)
      // The heel comes up as the body passes over, and stays up until the foot lifts.
      const roll = v > 0.12 ? Math.max(0, Math.min(0.62, (behind / this.size - 0.08) * 2.3)) : 0
      f.roll += (roll - f.roll) * Math.min(1, tick * 16)
    }
    const airborne = this.feet.filter((f) => f.swing < 1).length
    if (next && airborne === 0) {
      const i = this.feet.indexOf(next)
      next.swing = 0
      this.from[i].x = next.x
      this.from[i].z = next.z
      this.from[i].yaw = next.yaw
    }
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i]
      if (f.swing >= 1) continue
      const duty = 0.6 - (f.side > 0 ? 0.1 * this.limp : 0)
      // Hurried down when the other foot is being left behind, as on the first step from rest.
      const time = (v > 0.12 ? Math.min(0.5, ((1 - duty) * length) / v) : 0.42) / (1 + 4 * Math.max(0, this.trailing() / this.size - 0.25))
      const remaining = (1 - f.swing) * time
      this.neutral(f, at, this.x + s * v * remaining, this.z + c * v * remaining, v > 0.12 ? length * duty * 0.42 : 0)
      f.swing = Math.min(1, f.swing + tick / time)
      const k = smooth(f.swing), from = this.from[i]
      f.x = from.x + (at.x - from.x) * k
      f.z = from.z + (at.z - from.z) * k
      f.yaw = from.yaw + wrap(this.yaw - from.yaw) * k
      f.lift = 0.075 * this.size * Math.sin(Math.PI * f.swing) ** 2 * Math.min(1, 0.45 + v * 0.5) * (f.side > 0 ? 1 - 0.6 * this.limp : 1)
      f.roll *= 1 - tick / Math.max(tick, remaining + tick)
      f.y = this.ground.height(f.x, f.z)
    }
  }
}
