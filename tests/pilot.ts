import { Plane, kt, neutral, step, type Controls } from '../src/flight'
import { clamp } from '../src/land'
export const angle = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))
export function run(p: Plane, seconds: number, c: Partial<Controls>) {
  for (let i = 0; i < Math.round(seconds / step); i++) p.tick({ ...neutral, ...c })
}

// A scripted pilot that flies the way a person does: elevator for pitch attitude, throttle for
// speed, ailerons for bank and heading, rudder to keep the ball centred and to steer on the ground.
export class Pilot {
  pitchSum = 0
  holdSum = 0
  throttleSum = 0
  // Elevator to reach a pitch attitude. The plane is statically stable, so holding an attitude
  // other than the trimmed one needs steady stick pressure, which the integrator finds.
  attitude(p: Plane, pitch: number) {
    const error = pitch - p.pitch
    this.pitchSum = clamp(this.pitchSum + error * step * 2, -1, 1)
    return clamp(4 * error - p.pitchRate + this.pitchSum, -1, 1)
  }
  climb(p: Plane, vy: number) {
    const path = Math.asin(clamp(vy / Math.max(p.speed, 8), -0.6, 0.6))
    return this.attitude(p, p.alpha + path + 0.04 * (vy - p.vy))
  }
  // Elevator for airspeed: too fast, climb; too slow, descend.
  airspeed(p: Plane, knots: number) {
    const error = p.speed - knots / kt
    this.holdSum = clamp(this.holdSum + error * step * 0.15, -8, 8)
    return this.climb(p, clamp(0.8 * error + this.holdSum, -8, 8))
  }
  // Throttle for airspeed. Controls.power moves the throttle lever at a fixed rate.
  power(p: Plane, knots: number, base = 0.35) {
    const error = knots / kt - p.speed
    this.throttleSum = clamp(this.throttleSum + error * step * 0.02, -0.4, 0.6)
    return clamp((base + 0.08 * error + this.throttleSum - p.throttle) * 8, -1, 1)
  }
  lever(p: Plane, throttle: number) {
    return clamp((throttle - p.throttle) * 8, -1, 1)
  }
  bank(p: Plane, bank: number) {
    return clamp(2.5 * (bank - p.bank) - 0.6 * p.rollRate, -1, 1)
  }
  heading(p: Plane, heading: number) {
    return this.bank(p, clamp(1.6 * angle(heading - p.heading), -0.45, 0.45))
  }
  coordinate(p: Plane) {
    return clamp(5 * p.slip, -1, 1)
  }
  steer(p: Plane, heading: number) {
    return clamp(5 * angle(heading - p.heading) - 1.5 * p.yawRate, -1, 1)
  }
  // Toward a point along a runway's centreline, ahead of the plane.
  track(p: Plane, x: number, z: number, direction: number) {
    const cross = (p.x - x) * Math.cos(direction) + (p.z - z) * Math.sin(direction)
    return direction - clamp(cross * 0.012, -0.5, 0.5)
  }
}

// A 4° approach to a point 60 m past the threshold, flare and brake to a stop.
export function land(p: Plane, a: Pilot): Controls {
  const t = p.target
  const direction = p.destination ? 0 : Math.PI
  const toAim = (p.destination ? p.z - t.z : t.z - p.z) - t.length / 2 + 60
  const path = Math.max(0, toAim) * Math.tan(4 * (Math.PI / 180))
  const c: Controls = { ...neutral }
  if (p.ground) {
    // Hold the tail down with full back stick so the brakes can't put it on its nose, and brake
    // once the tailwheel is down (or slow): braking a Cub with its tail up puts it on its nose.
    c.brake = p.gearCompression[2] > 0 || p.speed * kt < 25
    c.pitch = 1
    c.rudder = a.steer(p, direction)
    return c
  }
  c.roll = a.heading(p, a.track(p, t.x, t.z, direction))
  c.rudder = a.coordinate(p)
  if (p.agl > 5) {
    c.pitch = a.climb(p, -p.speed * Math.tan(4 * (Math.PI / 180)) + 0.25 * (path - p.agl))
    c.power = a.power(p, 50)
  } else {
    // Round out, hold it off just above the ground while the speed bleeds away, and let it settle.
    c.pitch = a.climb(p, p.agl > 1 ? -0.3 - 0.25 * p.agl : p.speed * kt > 43 ? 0.5 * (0.3 - p.agl) : -0.3)
    c.power = -1
  }
  return c
}

