import { altitude, clamp, runway, smooth, strips, worldBounds } from './land'

export const step = 1 / 120
export const rad = Math.PI / 180
export const kt = 1.94384
export const ft = 3.28084
export const tires = {
  Tundra: { radius: 0.48, sink: 5.5, drag: 0.00194, brake: 4.1 },
  Standard: { radius: 0.33, sink: 3.6, drag: 0.00158, brake: 3.3 },
}
export type Wheels = keyof typeof tires
export type Controls = {
  power: number
  pitch: number
  roll: number
  rudder: number
  brake: boolean
  // Heel brakes per main wheel, 0..1; default to `brake` on both.
  brakeLeft?: number
  brakeRight?: number
}
export const neutral: Controls = { power: 0, pitch: 0, roll: 0, rudder: 0, brake: false }
export class Plane {
  x = 0
  z = 0
  y = 0
  speed = 0
  vy = 0
  throttle = 0
  heading = 0
  pitch = 0
  bank = 0
  ground = true
  crash = ''
  touchdown = 0
  airborne = 0
  time = 0
  destination = 1
  wheels: Wheels = 'Tundra'
  trim = 0 // pitch trim, -1 nose down to 1 nose up
  get gear() {
    return tires[this.wheels]
  }
  get clearance() {
    return 0.92 + this.gear.radius
  }
  get agl() {
    return this.y - this.clearance - Math.max(0, altitude(this.x, this.z))
  }
  get target() {
    return strips[this.destination]
  }
  get distance() {
    return Math.hypot(this.x - this.target.x, this.z - this.target.z)
  }
  constructor() {
    this.reset()
  }
  reset(from = 0, approach = false) {
    const s = strips[from]
    this.destination = 1 - from
    this.x = s.x
    this.z = s.z + (from ? -1 : 1) * (s.length / 2 - 46)
    this.y = s.y + this.clearance
    this.pitch = 0.13
    this.bank = 0
    this.heading = from ? Math.PI : 0
    this.vy = this.throttle = this.speed = this.airborne = this.time = this.touchdown = this.trim = 0
    this.crash = ''
    this.ground = true
    if (approach) {
      this.x = this.target.x
      this.z = this.target.z + (from ? -1 : 1) * 660
      this.y = this.target.y + this.clearance + 48
      this.ground = false
      this.speed = 28
      this.vy = -2.3
      this.pitch = 0
      this.throttle = 0.28
    }
  }
  swap() {
    if (!this.ground || this.speed > 0.1) return
    const r = this.gear.radius
    this.wheels = this.wheels === 'Tundra' ? 'Standard' : 'Tundra'
    this.y += this.gear.radius - r
  }
  tick(c: Controls) {
    if (this.crash) return
    const dt = step
    this.throttle = clamp(this.throttle + c.power * dt * 0.67)
    if (this.speed > 0.1 || !this.ground) this.time += dt
    const v = this.speed
    const stall = 1 - smooth(12, 22, v)
    const trim = 0.036
    if (this.ground) {
      const desiredPitch = 0.13 * (1 - smooth(5, 19, v)) + c.pitch * 0.23 * smooth(8, 20, v)
      this.pitch += (desiredPitch - this.pitch) * dt * 2.6
      this.bank -= this.bank * dt * 2.35
    } else {
      // The stick commands pitch and roll rates, which fade with airspeed. Released, the nose
      // weathervanes toward the flight path plus a trim angle of attack for about 50 kt, so speed
      // stays stable, and a bank holds with slight dihedral.
      const authority = 0.35 + 0.65 * smooth(14, 32, v)
      const path = Math.atan2(this.vy, Math.max(1, v))
      this.pitch += dt * (c.pitch * 0.45 * authority + (path + 0.11 + this.trim * 0.07 - this.pitch) * 1.1 - stall * 0.5)
      this.pitch = clamp(this.pitch, -0.9, 0.9)
      this.bank += dt * (c.roll * 1.25 * authority - this.bank * (c.roll ? 0 : 0.18))
      this.bank = clamp(this.bank, -1.15, 1.15)
    }
    // Braking one wheel pivots the plane around it, harder with power and prop wash.
    const left = c.brakeLeft ?? Number(c.brake),
      right = c.brakeRight ?? Number(c.brake),
      held = (left + right) / 2,
      pivot = this.ground ? (right - left) * 0.9 * Math.min(1, 0.25 + this.throttle + v / 12) : 0
    this.heading +=
      dt *
      (this.ground
        ? (c.roll + c.rudder) * Math.min(0.74, v * 0.18, 5 / (v + 1)) + pivot
        : (9.81 * Math.tan(this.bank)) / Math.max(16, v) + c.rudder * 0.24)
    const rough = !runway(this.x, this.z)
    const friction = this.ground ? (held * this.gear.brake + (1 - held) * (rough ? 0.98 : 0.35)) : 0
    const drive = (5.8 * this.throttle) / (1 + 0.022 * v)
    this.speed = clamp(
      v +
        (drive -
          this.gear.drag * v * v -
          // Sideslip: rudder held against the bank presents the fuselage side to the wind.
          (this.ground ? 0 : 7 * Math.abs(c.rudder) * Math.min(1.6, (v / 30) ** 2)) -
          friction -
          (this.ground ? 0 : (9.81 * this.vy) / Math.max(12, v))) *
          dt,
      0,
      78,
    )
    // Approximate lift from airspeed and angle of attack. Cap lift beyond stall.
    const angle = this.pitch - Math.atan2(this.vy, Math.max(1, v))
    const lift = 0.017 * v * v * clamp(0.31 + angle * 4.7, -0.9, 1.42) * Math.cos(this.bank)
    this.vy += dt * (lift - 9.81)
    this.x += this.speed * Math.sin(this.heading) * dt
    this.z -= this.speed * Math.cos(this.heading) * dt
    this.y += this.vy * dt
    const land = altitude(this.x, this.z)
    const floor = Math.max(0, land) + this.clearance
    if (this.y <= floor) {
      if (land <= 0) this.crash = 'In the river'
      else if (!this.ground && Math.abs(this.bank) > 0.26) this.crash = 'Wing strike'
      else if (!this.ground && this.pitch < -0.16) this.crash = 'Nose strike'
      else if (-this.vy > this.gear.sink) this.crash = 'Hard landing'
      if (!this.ground) this.touchdown = -this.vy
      this.y = floor
      this.vy = 0
      this.ground = true
    } else {
      this.ground = false
      this.airborne += dt
    }
    const edge = worldBounds
    if (this.x < edge.minX || this.x > edge.maxX || this.z < edge.minZ || this.z > edge.maxZ)
      this.crash = 'Beyond the map'
  }
  get completed() {
    return (
      !this.crash &&
      this.ground &&
      this.speed < 0.1 &&
      this.airborne > 2 &&
      runway(this.x, this.z) === this.target
    )
  }
}
