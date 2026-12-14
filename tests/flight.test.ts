import { describe, expect, it } from 'vitest'
import { Plane, kt, neutral, rad, step, type Controls } from '../src/flight'
import { altitude, clamp, river, runway, strips } from '../src/land'
import { collisions } from '../src/collision'
import { Quaternion, Vector3 } from 'three'
function run(p: Plane, seconds: number, c: Partial<Controls>) {
  for (let i = 0; i < Math.round(seconds / step); i++) p.tick({ ...neutral, ...c })
}
const angle = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))

// A scripted pilot that flies the way a person does: elevator for pitch attitude, throttle for
// speed, ailerons for bank and heading, rudder to keep the ball centred and to steer on the ground.
class Pilot {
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
function land(p: Plane, a: Pilot): Controls {
  const t = p.target
  const direction = p.destination ? 0 : Math.PI
  const toAim = (p.destination ? p.z - t.z : t.z - p.z) - t.length / 2 + 60
  const path = Math.max(0, toAim) * Math.tan(4 * (Math.PI / 180))
  const c: Controls = { ...neutral }
  if (p.ground) {
    // Hold the tail down with full back stick so the brakes can't put it on its nose.
    c.brake = true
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

describe('airstrip', () => {
  it('supports an idle plane at rest and a change of wheels without sinking', () => {
    const p = new Plane()
    run(p, 30, {})
    expect(p.speed).toBe(0)
    expect(p.ground).toBe(true)
    const y = p.y
    p.swap()
    expect(p.y).toBeCloseTo(y - 0.15)
    run(p, 1, {})
    expect(p.agl).toBeCloseTo(0)
    expect(p.crash).toBe('')
  })
  it('takes off on both tire types and resets the flight without changing the tires', () => {
    for (const wheels of ['Standard', 'Tundra'] as const) {
      const p = new Plane()
      p.wheels = wheels
      p.reset()
      run(p, 5, { power: 1 })
      run(p, 7, { power: 1, pitch: 0.4 })
      expect(p.agl).toBeGreaterThan(5)
      expect(p.z).toBeGreaterThan(-440)
      p.swap()
      expect(p.wheels).toBe(wheels)
      p.reset()
      expect(p.wheels).toBe(wheels)
      expect(p.speed).toBe(0)
      expect(p.agl).toBeCloseTo(0)
    }
  })
  it('keeps both runways level from threshold to threshold', () => {
    for (const s of strips)
      for (let dz = -s.length / 2; dz <= s.length / 2; dz++)
        expect(altitude(s.x, s.z + dz)).toBeCloseTo(s.y)
  })
})

describe('approach and recovery', () => {
  for (const origin of [0, 1])
    for (const wheels of ['Tundra', 'Standard'] as const) {
      it('lands at ' + strips[1 - origin].name + ' with ' + wheels + ' tires', () => {
        const p = new Plane()
        p.wheels = wheels
        p.reset(origin, true)
        const a = new Pilot()
        for (let i = 0; i < 60 / step && !p.crash && !p.completed; i++) {
          p.tick(land(p, a))
        }
        expect(p.crash).toBe('')
        expect(p.touchdown).toBeGreaterThan(0)
        expect(p.touchdown).toBeLessThan(1.5)
        expect(p.completed).toBe(true)
      })
    }
  it('starts the landing practice trimmed on a stable approach', () => {
    const p = new Plane()
    p.reset(0, true)
    const speed = p.speed
    const a = new Pilot()
    for (let i = 0; i < 8 / step; i++) p.tick({ ...neutral, roll: a.bank(p, 0) })
    // 55 kt down a 4° path at about 400 ft/min.
    expect(Math.abs(p.speed - speed) * kt).toBeLessThan(2)
    expect(Math.abs(Math.atan2(p.vy, p.speed) / (Math.PI / 180) + 4)).toBeLessThan(0.6)
  })
  it('distinguishes a survivable touchdown on tundra tires from a hard landing', () => {
    const p = new Plane()
    for (const wheels of ['Tundra', 'Standard'] as const) {
      p.wheels = wheels
      p.reset()
      p.ground = false
      p.y += 0.01
      p.vy = -4.3
      p.tick(neutral)
      expect(p.crash).toBe(wheels === 'Standard' ? 'Hard landing' : '')
    }
  })
  it('rejects water landings and allows an immediate retry', () => {
    const p = new Plane()
    p.x = river(-900)
    p.z = -900
    p.y = p.clearance
    p.ground = false
    p.tick(neutral)
    expect(p.crash).toBe('In the river')
    p.reset()
    expect(p.crash).toBe('')
  })
  it('detects a wing clipping a tree that the pilot would miss', async () => {
    const query = await collisions([{ x: 5, z: 0, y: 0, h: 12, w: 1, d: 1 }])
    const pos = new Vector3(0, 2, 0)
    expect(query.blocked(pos)).toBe(false)
    expect(query.hits(pos, new Quaternion())).toBe(true)
    expect(query.hits(pos.setY(15), new Quaternion())).toBe(false)
  })
})

// Level flight high over the valley floor, kept inside the valley.
function aloft(knots: number, throttle: number, trim = 0) {
  const p = new Plane()
  p.reset(0, true)
  Object.assign(p, { x: 0, z: -1200, y: 600, vx: 0, vy: 0, vz: -knots / kt, pitch: 0.05, throttle, trim })
  return p
}
function fly(p: Plane, seconds: number, controls: (p: Plane) => Partial<Controls>, each?: () => void) {
  for (let i = 0; i < Math.round(seconds / step); i++) {
    p.tick({ ...neutral, ...controls(p) })
    p.x = 0
    p.z = -1200
    p.y = 600
    each?.()
  }
  expect(p.crash).toBe('')
}

describe('performance of a 180 hp bush plane', () => {
  it('stalls between 35 and 40 kt clean and slower with flaps', () => {
    const speeds = [0, 1].map((flaps) => {
      const p = aloft(60, 0)
      p.flaps = p.flap = flaps
      const a = new Pilot()
      let stall = 0
      // Hold altitude at idle, so the speed bleeds off about a knot a second until the wing stalls.
      fly(
        p,
        50,
        (p) => ({ pitch: a.climb(p, 0), roll: a.bank(p, 0), rudder: a.coordinate(p), power: -1 }),
        () => (stall ||= p.stalled > 0.5 ? p.speed * kt : 0),
      )
      return stall
    })
    expect(speeds[0]).toBeGreaterThan(35)
    expect(speeds[0]).toBeLessThan(40)
    expect(speeds[1]).toBeLessThan(speeds[0] - 3)
  })
  it('cruises at 90 to 110 kt in level flight at full power on either tire', () => {
    for (const wheels of ['Tundra', 'Standard'] as const) {
      const p = aloft(80, 1)
      p.wheels = wheels
      const a = new Pilot()
      fly(p, 120, (p) => ({ pitch: a.climb(p, 0), roll: a.bank(p, 0), rudder: a.coordinate(p), power: 1 }))
      expect(Math.abs(p.vy)).toBeLessThan(0.2)
      expect(p.speed * kt).toBeGreaterThan(90)
      expect(p.speed * kt).toBeLessThan(110)
    }
  })
  it('climbs best near 55 kt at about 1100 ft/min, limited by power', () => {
    const rate = (knots: number) => {
      const p = aloft(knots, 1)
      const a = new Pilot()
      fly(p, 60, (p) => ({ pitch: a.airspeed(p, knots), roll: a.bank(p, 0), rudder: a.coordinate(p), power: 1 }))
      return p.vy * 196.85
    }
    const best = rate(57)
    expect(best).toBeGreaterThan(900)
    expect(best).toBeLessThan(1300)
    expect(rate(45)).toBeLessThan(best)
    expect(rate(80)).toBeLessThan(best)
    expect(rate(110)).toBeLessThan(0)
  })
  it('returns to its trimmed speed after a disturbance, through a lightly damped phugoid', () => {
    const p = aloft(60, 0.6)
    const a = new Pilot()
    // Hands off the elevator; ailerons only keep the wings level.
    fly(p, 60, (p) => ({ roll: a.bank(p, 0) }))
    const trimmed = p.speed * kt
    let fast = 0,
      slow = 999
    fly(p, 1.5, () => ({ pitch: -1, roll: a.bank(p, 0) }))
    fly(
      p,
      100,
      (p) => ({ roll: a.bank(p, 0) }),
      () => {
        fast = Math.max(fast, p.speed * kt)
        slow = Math.min(slow, p.speed * kt)
      },
    )
    expect(fast).toBeGreaterThan(trimmed + 8)
    expect(slow).toBeLessThan(trimmed - 4)
    expect(Math.abs(p.speed * kt - trimmed)).toBeLessThan(2)
    expect(trimmed).toBeGreaterThan(55)
    expect(trimmed).toBeLessThan(65)
  })
  it('flies faster with nose-down trim and slower with nose-up trim', () => {
    const trimmed = (trim: number) => {
      const p = aloft(60, 0.6, trim)
      const a = new Pilot()
      fly(p, 120, (p) => ({ roll: a.bank(p, 0) }))
      return p.speed * kt
    }
    expect(trimmed(-0.6)).toBeGreaterThan(trimmed(0) + 10)
    expect(trimmed(0.6)).toBeLessThan(trimmed(0) - 6)
  })
  it('swings left under power on the takeoff roll unless the pilot holds right rudder', () => {
    for (const wheels of ['Tundra', 'Standard'] as const) {
      const roll = (rudder: (p: Plane) => number) => {
        const p = new Plane()
        p.wheels = wheels
        p.reset()
        let pedal = 0
        const start = p.z
        while (p.ground && p.time < 20) {
          const c = { ...neutral, power: 1, pitch: p.speed * kt > 38 ? 0.5 : 0, rudder: rudder(p) }
          pedal += c.rudder * step
          p.tick(c)
        }
        return { heading: p.heading, pedal, distance: start - p.z, speed: p.speed * kt }
      }
      const a = new Pilot()
      const careless = roll(() => 0)
      const careful = roll((p) => a.steer(p, 0))
      expect(careless.heading).toBeLessThan(-3 / 57.3)
      expect(Math.abs(careful.heading)).toBeLessThan(2 / 57.3)
      expect(careful.pedal).toBeGreaterThan(0)
      // A short bush-plane ground roll, lifting off in the low 40s.
      expect(careful.distance).toBeGreaterThan(60)
      expect(careful.distance).toBeLessThan(150)
      expect(careful.speed).toBeGreaterThan(38)
      expect(careful.speed).toBeLessThan(50)
    }
  })
})

it('flies from the Spruce Creek ramp to a full stop at Otter Bar without a reset', () => {
  const p = new Plane()
  const a = new Pilot()
  let approach = false
  for (let i = 0; i < 180 / step && !p.crash && !p.completed; i++) {
    const t = p.target
    // Take off on the runway heading, climb at 60 kt to about 150 ft, cruise toward Otter Bar
    // and fly the same approach as the landing practice once it is ahead.
    approach ||= p.distance < 1000 && p.airborne > 0
    if (approach) {
      p.tick(land(p, a))
      continue
    }
    const c: Controls = { ...neutral }
    if (p.ground) {
      c.power = 1
      c.rudder = a.steer(p, 0)
      c.pitch = p.speed * kt > 40 ? 0.5 : 0
    } else {
      const bearing = Math.atan2(t.x - p.x, p.z - (t.z + t.length / 2 + 900))
      c.roll = a.heading(p, p.agl < 30 ? 0 : bearing)
      c.rudder = a.coordinate(p)
      if (p.agl < 12) {
        // Climb gently out of ground effect while the speed builds.
        c.pitch = a.climb(p, 1.5)
        c.power = 1
      } else if (p.agl < 40) {
        c.pitch = a.airspeed(p, 60)
        c.power = 1
      } else {
        c.pitch = a.climb(p, clamp((45 - p.agl) * 0.15, -2, 2))
        c.power = a.power(p, 80, 0.55)
      }
    }
    p.tick(c)
  }
  expect(p.crash).toBe('')
  expect(p.airborne).toBeGreaterThan(50)
  expect(p.completed).toBe(true)
})

// An even hillside off the strips, sloping 7° to 10° across the length of the plane: steeper than
// rough ground holds a free-rolling plane, gentler than its brakes hold.
function hillside() {
  const slope = (x: number, z: number, d: number) => {
    const gx = (altitude(x + d, z) - altitude(x - d, z)) / (2 * d),
      gz = (altitude(x, z + d) - altitude(x, z - d)) / (2 * d)
    return { slope: Math.atan(Math.hypot(gx, gz)), downhill: Math.atan2(-gx, gz) }
  }
  for (let x = -400; x <= 600; x += 23)
    for (let z = -2400; z <= 0; z += 29) {
      if (altitude(x, z) < 2 || runway(x, z)) continue
      const near = slope(x, z, 2),
        far = slope(x, z, 6)
      const even = [near, far].every((s) => s.slope > 7 * rad && s.slope < 10 * rad)
      if (!even || Math.abs(angle(near.downhill - far.downhill)) > 0.15) continue
      // Planar along the plane's length, not a crease.
      const along = (d: number) => altitude(x + Math.sin(far.downhill) * d, z - Math.cos(far.downhill) * d)
      if (Math.abs(along(6) - 2 * along(0) + along(-6)) < 0.08) return { x, z, ...far }
    }
  throw new Error('no hillside')
}
// Set the plane down at rest on its wheels somewhere and let the gear settle on the brakes.
function park(p: Plane, x: number, z: number, heading: number, settle = 4) {
  p.reset()
  p.place(x, z, heading)
  run(p, settle, { brake: true })
  expect(p.crash).toBe('')
  expect(p.ground).toBe(true)
}

describe('ground handling', () => {
  it('rests on sprung gear with the struts compressed and no rumble', () => {
    const p = new Plane()
    run(p, 2, {})
    const [left, right, tail] = p.gearCompression
    expect(left).toBeGreaterThan(0.03)
    expect(right).toBeCloseTo(left, 2)
    expect(tail).toBeGreaterThan(0.01)
    expect(p.rumble).toBe(0)
    expect(p.pitch).toBeCloseTo(0.13, 2)
  })
  it('follows the slope of a hillside, holds there on the brakes and rolls downhill without them', () => {
    const hill = hillside()
    const p = new Plane()
    park(p, hill.x, hill.z, hill.downhill)
    // Nose down the hill by the slope, give or take the three-point attitude.
    expect(p.pitch).toBeLessThan(0.13 - hill.slope * 0.6)
    const x = p.x,
      z = p.z
    run(p, 10, { brake: true })
    expect(Math.hypot(p.x - x, p.z - z)).toBeLessThan(0.2)
    expect(p.speed).toBe(0)
    run(p, 6, {})
    expect(Math.hypot(p.x - x, p.z - z)).toBeGreaterThan(3)
  })
  it('rides rough ground on tundra tires that would rattle and drag standard ones', () => {
    const ride = (wheels: 'Tundra' | 'Standard') => {
      const p = new Plane()
      p.wheels = wheels
      // Beside the Spruce Creek strip, on the tussocks.
      park(p, strips[0].x + 45, strips[0].z, 0)
      const a = new Pilot()
      let rumble = 0
      for (let i = 0; i < 8 / step; i++) {
        p.tick({ ...neutral, power: a.power(p, 15, 0.4), rudder: a.steer(p, 0) })
        if (i > 4 / step) rumble += p.rumble * step
      }
      const speed = p.speed
      run(p, 3, { power: -1 })
      return { rumble: rumble / 4, slowed: speed - p.speed, crash: p.crash }
    }
    const tundra = ride('Tundra'),
      standard = ride('Standard')
    expect(tundra.crash).toBe('')
    expect(standard.crash).toBe('')
    expect(tundra.rumble).toBeGreaterThan(0.02)
    expect(standard.rumble).toBeGreaterThan(tundra.rumble * 1.5)
    expect(standard.slowed).toBeGreaterThan(tundra.slowed * 1.5)
  })
  it('pivots around a locked wheel with the opposite brake free', () => {
    for (const side of [-1, 1]) {
      const p = new Plane()
      run(p, 1, {})
      const x = p.x,
        z = p.z
      // Full power and full rudder against one locked wheel swings the plane around it.
      const brake = side < 0 ? { brakeLeft: 1 } : { brakeRight: 1 }
      let turned = 0
      for (let i = 0; i < 4 / step; i++) {
        const before = p.heading
        p.tick({ ...neutral, ...brake, power: 1, rudder: side })
        turned += p.heading - before
      }
      expect(turned * side).toBeGreaterThan(Math.PI / 2)
      expect(Math.hypot(p.x - x, p.z - z)).toBeLessThan(10)
      expect(p.crash).toBe('')
    }
  })
  it('noses over under hard braking at speed with the stick forward, not with it held back', () => {
    for (const stick of [-1, 1]) {
      const p = new Plane()
      while (p.speed * kt < 30) p.tick({ ...neutral, power: 1, pitch: -0.3, rudder: new Pilot().steer(p, 0) })
      run(p, 8, { brake: true, pitch: stick, power: -1 })
      expect(p.crash).toBe(stick < 0 ? 'Nose strike' : '')
    }
  })
  it('bounces on a firm touchdown and settles back onto its wheels', () => {
    const p = new Plane()
    p.y += 0.3
    p.vy = -2.5
    p.ground = false
    let deepest = 0,
      bounced = false,
      touched = false
    for (let i = 0; i < 5 / step; i++) {
      p.tick(neutral)
      deepest = Math.max(deepest, p.gearCompression[0])
      touched ||= p.ground
      // The main wheels leave the ground again; the tailwheel may stay down.
      bounced ||= touched && !p.gearCompression[0] && !p.gearCompression[1]
    }
    expect(p.crash).toBe('')
    expect(p.touchdown).toBeGreaterThan(2)
    expect(bounced).toBe(true)
    expect(deepest).toBeGreaterThan(0.15)
    expect(p.agl).toBeCloseTo(0, 2)
    expect(p.speed).toBe(0)
  })
  it('strikes a wingtip when it touches down steeply banked', () => {
    const p = new Plane()
    p.reset(0, true)
    p.y = altitude(p.x, p.z) + p.clearance + 1.5
    p.bank = 0.5
    p.vy = -1
    // Held in a 30° bank onto the ground.
    const a = new Pilot()
    for (let i = 0; i < 3 / step && !p.crash; i++) p.tick({ ...neutral, roll: a.bank(p, 0.5) })
    expect(p.crash).toBe('Wing strike')
  })
})
