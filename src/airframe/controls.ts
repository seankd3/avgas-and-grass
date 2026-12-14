import type { Controls, Plane } from '../flight'
import { clamp } from '../land'

// During the flight-model transition some aircraft supply only pilot commands.
// Use the actual linkage positions when physics already limits their travel.
type Pilot = Pick<Plane, 'trim' | 'throttle'> & {
  input?: Controls & { brakeLeft?: number; brakeRight?: number }
  elevator?: number
  aileron?: number
  pedal?: number
  flaps?: number
  flap?: number
}

function follow(position: number, target: number, rate: number, dt: number) {
  if (dt <= 0) return position
  if (Math.abs(target - position) <= 1e-4) return target
  const step = (target - position) * (1 - Math.exp(-24 * dt))
  const next = position + clamp(step, -rate * dt, rate * dt)
  return Math.abs(target - next) <= 1e-4 ? target : next
}

export class ControlMotion {
  pitch = 0
  roll = 0
  rudder = 0
  trim = 0
  throttle = 0
  flapLever = 0
  flap = 0
  leftBrake = 0
  rightBrake = 0

  update(p: Pilot, dt: number, flying: boolean, flapCommand = 0) {
    const input = flying ? p.input : undefined
    this.pitch = follow(
      this.pitch,
      flying ? clamp(p.elevator ?? input?.pitch ?? 0, -1, 1) : 0,
      6,
      dt,
    )
    this.roll = follow(this.roll, flying ? clamp(p.aileron ?? input?.roll ?? 0, -1, 1) : 0, 6, dt)
    this.rudder = follow(
      this.rudder,
      flying ? clamp(p.pedal ?? input?.rudder ?? 0, -1, 1) : 0,
      2.5,
      dt,
    )
    const both = input?.brake ? 1 : 0
    this.leftBrake = follow(this.leftBrake, clamp(input?.brakeLeft ?? both), 7, dt)
    this.rightBrake = follow(this.rightBrake, clamp(input?.brakeRight ?? both), 7, dt)
    this.trim = follow(this.trim, clamp(p.trim, -1, 1), 0.3, dt)
    this.throttle = follow(this.throttle, clamp(p.throttle), 3, dt)

    // Four lever notches. The last notch adds 20 degrees instead of 15.
    const notch = Math.round(clamp(p.flaps ?? flapCommand) * 3)
    this.flapLever = follow(this.flapLever, notch / 3, 1.7, dt)
    const travel = p.flap === undefined ? notch : clamp(p.flap) * 3
    this.flap = follow(this.flap, 15 * travel + 5 * Math.max(0, travel - 2), 45, dt)
  }
}
