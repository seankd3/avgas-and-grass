// Fly N72AK through the PA-18-150 owner's handbook's figures, the way a test pilot would: from what
// the cockpit shows (the airspeed needle, the altimeter, the ball), one scripted technique per figure.
// Each function returns what it measured so the tests and the report print the same numbers.
import { Plane, neutral, step, type Controls } from '../src/flight'
import { clamp } from '../src/land'
import { GAL, MPH } from '../src/sim/parts/units'
import { P0 } from '../src/sim/air'

export const FT = 3.28084

// At the handbook's gross weight, 1,750 lb: two 190 lb people, 50 lb of baggage, full tanks and oil,
// and what is left of the useful load as cargo on the rear seat. On the handbook's 8.00-4 tyres.
export function gross(p = new Plane(), wheels: 'Standard' | 'Tundra' = 'Standard') {
  p.wheels = wheels
  p.setLoad({ pilot: 86.2, passenger: 86.2, baggage: 22.7, fuel: [18 * GAL, 18 * GAL], oil: 8, cargo: [] })
  p.reset()
  const rest = 1750 * 0.45359237 - p.mass
  p.setLoad({ cargo: rest > 0 ? [{ name: 'rear seat cargo', kg: rest, at: [37, 0, 0] }] : [] })
  p.reset()
  standardDay(p)
  return p
}
// Sea-level standard air wherever the airplane is, so figures flown over the valley are sea level's.
export function standardDay(p: Plane) {
  p.weather = { temperature: 15, pressure: P0 }
}

// Put the airplane in level flight high over the valley floor, kept there: the test only reads the
// airplane's own state, so where it is doesn't matter, only the air (standard sea level by default).
export function aloft(p: Plane, mph: number, throttle: number) {
  p.reset(0, true)
  Object.assign(p, { x: 0, z: -1200, y: 600, vx: 0, vy: 0, vz: -mph * MPH, pitch: 0.05, bank: 0, heading: 0 })
  p.rollRate = p.pitchRate = p.yawRate = 0
  const t = p.trimFor(mph * MPH, 0)
  p.trim = t.trim
  p.throttle = throttle
  p.pitch = t.alpha
  return p
}
export function pin(p: Plane) {
  p.x = 0
  p.z = -1200
  p.y = 600
}

// A test pilot: elevator for airspeed or climb through a pitch-attitude loop, ailerons for bank,
// rudder for the ball, throttle for power.
export class TestPilot {
  attitudeSum = 0
  speedSum = 0
  climbSum = 0
  throttleSum = -1
  attitude(p: Plane, pitch: number) {
    const error = pitch - p.pitch
    this.attitudeSum = clamp(this.attitudeSum + error * step * 2, -1, 1)
    return clamp(4 * error - p.pitchRate + this.attitudeSum, -1, 1)
  }
  // Elevator for a climb rate (m/s): the attitude for that flight path at this angle of attack.
  climb(p: Plane, vy: number) {
    const path = Math.asin(clamp(vy / Math.max(p.speed, 8), -0.6, 0.6))
    return this.attitude(p, p.alpha + path + 0.04 * (vy - p.vy))
  }
  // Elevator for an indicated airspeed (m/s): too fast, climb; too slow, descend.
  airspeed(p: Plane, target: number) {
    const error = p.indicated - target
    this.speedSum = clamp(this.speedSum + error * step * 0.15, -8, 8)
    return this.climb(p, clamp(0.8 * error + this.speedSum, -8, 8))
  }
  bank(p: Plane, bank: number) {
    return clamp(2.5 * (bank - p.bank) - 0.6 * p.rollRate, -1, 1)
  }
  ballSum = 0
  // Rudder to centre the ball: against the sideslip, holding what it takes.
  ball(p: Plane) {
    this.ballSum = clamp(this.ballSum + p.slip * step * 3, -1, 1)
    return clamp(4 * p.slip + this.ballSum - 0.5 * p.yawRate, -1, 1)
  }
  heading(p: Plane, heading: number) {
    const e = heading - p.heading
    return clamp(4 * (e - 2 * Math.PI * Math.round(e / (2 * Math.PI))) - 1.5 * p.yawRate, -1, 1)
  }
  // Throttle lever for a shaft power (W). Controls.power moves the lever at a fixed rate.
  power(p: Plane, watts: number) {
    if (this.throttleSum < 0) this.throttleSum = p.throttle
    const error = (watts - p.power) / 112000
    this.throttleSum = clamp(this.throttleSum + error * step * 0.3, 0, 1)
    return clamp((clamp(this.throttleSum + 0.3 * error) - p.throttle) * 8, -1, 1)
  }
}

export function fly(p: Plane, seconds: number, controls: (p: Plane, t: number) => Partial<Controls>, each?: (t: number) => void, pinned = true) {
  for (let i = 0; i < Math.round(seconds / step) && !p.crash; i++) {
    p.tick({ ...neutral, ...controls(p, i * step) })
    if (pinned) pin(p)
    each?.(i * step)
  }
}

// The lowest airspeed reached with the power off, slowing about a knot a second with the wings level
// and the ball centred, the stick to its stop (14 CFR 23.49, AC 23-8C), as the needle shows it and
// as calibrated, mph.
export function stall(p: Plane, flaps: number) {
  aloft(p, 70, 0)
  p.flaps = p.flap = flaps
  const a = new TestPilot()
  fly(p, 8, (p) => ({ pitch: a.airspeed(p, 65 * MPH), roll: a.bank(p, 0), rudder: a.ball(p), power: -1 }))
  // Trimmed nose up as it slows, as a pilot slowing to a stall would.
  p.trim = 1
  let target = p.indicated
  // The stall: the slowest it flies until half the wing has stalled and the nose drops.
  let least = Infinity,
    leastTrue = Infinity,
    stalled = 0
  let stop = 0
  for (let i = 0; i < 60 / step && stalled < 0.5 && !p.crash; i++) {
    target -= 0.5144 * step
    const pitch = stop ? 1 : a.airspeed(p, target)
    if (pitch >= 1 && !stop) stop = 1
    p.tick({ ...neutral, pitch, roll: a.bank(p, 0), rudder: a.ball(p), power: -1 })
    pin(p)
    least = Math.min(least, p.indicated)
    leastTrue = Math.min(leastTrue, p.speed)
    stalled = Math.max(stalled, p.stalled)
  }
  return { indicated: least / MPH, calibrated: leastTrue / MPH, stalled }
}

// Climb at full throttle at `mph` indicated, flaps up: the steady rate, ft/min.
export function climb(p: Plane, mph: number) {
  aloft(p, mph, 1)
  const a = new TestPilot()
  let sum = 0,
    n = 0
  fly(
    p,
    50,
    (p) => ({ pitch: a.airspeed(p, mph * MPH), roll: a.bank(p, 0), rudder: a.ball(p), power: 1 }),
    (t) => {
      if (t > 35) (sum += p.vy), n++
    },
  )
  return { rate: (sum / n) * FT * 60, rpm: p.rpm }
}

// Level flight at a shaft power (fraction of 150 hp, or full throttle for 1): true airspeed, mph.
export function level(p: Plane, share: number) {
  aloft(p, 100, share >= 1 ? 1 : 0.6)
  const a = new TestPilot()
  let sum = 0,
    n = 0,
    rpm = 0
  fly(
    p,
    150,
    (p) => ({ pitch: a.climb(p, 0), roll: a.bank(p, 0), rudder: a.ball(p), power: share >= 1 ? 1 : a.power(p, share * 150 * 745.7) }),
    (t) => {
      if (t > 120) (sum += p.speed), (rpm += p.rpm), n++
    },
  )
  return { speed: sum / n / MPH, rpm: rpm / n, power: p.power / 745.7, vy: p.vy }
}

// Gliding with the throttle closed at `mph` indicated: the glide ratio.
export function glide(p: Plane, mph: number) {
  aloft(p, mph, 0)
  const a = new TestPilot()
  let along = 0,
    down = 0
  fly(
    p,
    50,
    (p) => ({ pitch: a.airspeed(p, mph * MPH), roll: a.bank(p, 0), rudder: a.ball(p), power: -1 }),
    (t) => {
      if (t > 30) (along += Math.hypot(p.vx, p.vz)), (down -= p.vy)
    },
  )
  return { ratio: along / down, sink: (down / ((50 - 30) / step)) * FT * 60 }
}

// The full-throttle static run, held on the brakes: rpm.
export function staticRun(p: Plane) {
  p.reset()
  const [x, z] = [p.x, p.z]
  // Chocked: the heel brakes alone don't hold a full-power run.
  for (let i = 0; i < 6 / step; i++) {
    p.tick({ ...neutral, power: 1, brake: true, pitch: 1 })
    Object.assign(p, { x, z, vx: 0, vz: 0 })
  }
  return p.rpm
}

// The minimum-distance take-off the handbook describes (Section II): flaps up for the roll, full
// flaps at 30 to 35 mph, then aim for 45 mph indicated with full flap over a 50 ft
// obstacle. Distances in feet from the start of the throttle advance on gravel.
export function takeoff(p: Plane) {
  p.flaps = p.flap = 0
  p.reset()
  const a = new TestPilot()
  const x0 = p.x,
    z0 = p.z
  let roll = 0, over = 0, liftoff = 0, to43 = 0, at50 = 0
  let grounded = true
  for (let i = 0; i < 60 / step && !p.crash; i++) {
    const distance = Math.hypot(p.x - x0, p.z - z0) * FT
    const ias = p.indicated / MPH
    if (!to43 && p.speed >= 43 * MPH) to43 = distance
    // A wheel can skip and touch again. Count the last release, including the tailwheel.
    if (grounded && !p.ground) {
      roll = distance
      liftoff = ias
    }
    grounded = p.ground
    if (p.agl * FT >= 50) {
      over = distance
      at50 = ias
      break
    }
    const c = { ...neutral, power: 1, rudder: a.heading(p, 0) }
    if (ias >= 33) p.flaps = 1
    if (grounded && ias < 43) {
      c.pitch = p.flaps ? a.attitude(p, p.gear.threePoint - 0.01) : -0.25
    } else {
      // As the wheels unload, stop pressing the nose down. Let the Cub
      // accelerate to the climb target before trading excess speed for height.
      c.pitch = grounded && ias < 45 ? a.climb(p, 0) : a.airspeed(p, 45 * MPH)
      c.roll = a.bank(p, 0)
      c.rudder = a.ball(p) * 0.5 + c.rudder * 0.5
    }
    p.tick(c)
  }
  return { roll, over, liftoff, to43, at50, crash: p.crash }
}

// A full-flap landing (the handbook's "minimum speed landings"): a power-off glide at 55 mph, round
// out, hold it off and let it settle in three points, then the brakes with the stick held back. The
// landing roll in feet from touchdown.
export function landing(p: Plane) {
  p.flaps = 1
  p.reset(0, true)
  p.flap = 1
  const t = p.target
  // Start the glide 150 m before the threshold.
  Object.assign(p, { x: t.x, z: t.z + t.length / 2 + 150 })
  p.y = t.y + p.clearance + 15 + 150 * Math.tan(5 * Math.PI / 180)
  const a = new TestPilot()
  let touch: [number, number] | undefined
  let roll = 0, flare = false, touchdown = 0, speed = 0, pitch = 0
  for (let i = 0; i < 90 / step && !p.crash; i++) {
    const c: Partial<Controls> = { power: -1 }
    if (!touch && p.ground) {
      touch = [p.x, p.z]
      // Later skips can overwrite the first impact.
      touchdown = p.touchdown
      speed = p.indicated / MPH
      pitch = p.pitch
    }
    if (touch) {
      c.brake = true
      c.pitch = 1
      c.rudder = a.heading(p, 0)
      if (p.groundSpeed < 0.05) {
        roll = Math.hypot(p.x - touch[0], p.z - touch[1]) * FT
        break
      }
    } else {
      c.roll = a.bank(p, 0)
      c.rudder = a.ball(p)
      // Allow two seconds to arrest the descent. The old fixed 4 m
      // trigger left about a second and the stick reached its stop.
      flare ||= p.agl <= -2 * p.vy
      if (!flare) c.pitch = a.airspeed(p, 55 * MPH)
      else if (p.agl > 1) c.pitch = a.climb(p, -0.6 - 0.2 * p.agl)
      else c.pitch = a.climb(p, p.indicated > 43 * MPH ? 0.5 * (0.3 - p.agl) : -0.25)
    }
    p.tick({ ...neutral, ...c })
  }
  return { roll, crash: p.crash, touchdown, speed, pitch }
}
