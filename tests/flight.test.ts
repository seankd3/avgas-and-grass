import { describe, expect, it } from 'vitest'
import { Plane, kt, neutral, rad, step, type Controls } from '../src/flight'
import { altitude, clamp, runway, strips } from '../src/land'
import { collisions } from '../src/collision'
import { Quaternion, Vector3 } from 'three'
import { Pilot, angle, land, run } from './pilot'

describe('airstrip', () => {
  it('supports an idle plane at rest and a change of wheels without sinking', () => {
    const p = new Plane()
    run(p, 30, {})
    expect(p.speed).toBe(0)
    expect(p.ground).toBe(true)
    const y = p.y
    p.swap()
    expect(p.y).toBeCloseTo(y - 0.075) // 7 in less diameter, pivoting about the tailwheel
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
  it('starts the same approach after a refit, loading change and a previous flight', () => {
    const fresh = new Plane(), used = new Plane()
    // Give both the same air. Only the second has had flaps, trim,
    // side-slip and a different set of wheels before the restart.
    for (const p of [fresh, used]) {
      p.weather = { temperature: -3, pressure: 99800, ice: 0.12 }
      p.wheels = p === fresh ? 'Standard' : 'Tundra'
      p.flaps = p === fresh ? 0 : 1
      p.vgs = p === used
      p.reset(0, true)
      for (let i = 0; i < 40; i++) {
        p.tick(p === fresh ? neutral : { ...neutral, roll: 0.8, pitch: -0.6, rudder: 0.4, rpm: 2140 })
      }
      p.wheels = 'Standard'
      p.setLoad({ pilot: 80, passenger: 65, fuel: [24, 39] })
      p.flaps = 1 / 3
      p.vgs = true
      p.reset(1, true)
    }
    const state = (p: Plane) => [p.x, p.y, p.z, p.speed, p.indicated, p.trim, p.throttle, p.rpm, p.pitch, p.alpha, p.bank]
    expect(state(used)).toEqual(state(fresh))
    for (let i = 0; i < 120; i++) {
      fresh.tick(neutral)
      used.tick(neutral)
    }
    expect(state(used)).toEqual(state(fresh))
  })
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

// N72AK as the game flies it: one pilot, full tanks, tundra tyres (the handbook's figures at gross
// weight are in handbook.test.ts).
describe('N72AK at its default loading', () => {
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
    expect(trimmed).toBeGreaterThan(62)
    expect(trimmed).toBeLessThan(76)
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
      expect(Math.abs(careful.heading)).toBeLessThan(3.5 / 57.3)
      expect(careful.pedal).toBeGreaterThan(0)
      console.log('take-off roll at the default loading', wheels, careful)
      // A Super Cub's short ground roll at 1,440 lb, lifting off in the 40s (knots).
      expect(careful.distance).toBeGreaterThan(60)
      expect(careful.distance).toBeLessThan(130)
      expect(careful.speed).toBeGreaterThan(40)
      expect(careful.speed).toBeLessThan(52)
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
    expect(p.pitch).toBeCloseTo(11.5 * rad, 2)
  })
  it('follows the slope of a hillside, holds there on the brakes and rolls downhill without them', () => {
    const hill = hillside()
    const p = new Plane()
    park(p, hill.x, hill.z, hill.downhill)
    // Nose down the hill by the slope, give or take the three-point attitude.
    expect(p.pitch).toBeLessThan(11.5 * rad - hill.slope * 0.6)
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
        // Taxiing with the stick held back, as a tailwheel pilot does, to keep the tail down.
        p.tick({ ...neutral, power: a.power(p, 15, 0.4), rudder: a.steer(p, 0), pitch: 1 })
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
    expect(standard.rumble).toBeGreaterThan(tundra.rumble * 1.3)
    expect(standard.slowed).toBeGreaterThan(tundra.slowed * 1.5)
  })
  it('pivots around a locked wheel with the opposite brake free', () => {
    for (const side of [-1, 1]) {
      const p = new Plane()
      run(p, 1, {})
      const x = p.x,
        z = p.z
      // Power and full rudder against one locked wheel swing the plane around it. (Full power drags
      // a PA-18's heel brake: they hold a run-up, not a static run.)
      const brake = side < 0 ? { brakeLeft: 1 } : { brakeRight: 1 }
      let turned = 0
      for (let i = 0; i < 4 / step; i++) {
        const before = p.heading
        p.tick({ ...neutral, ...brake, power: clamp((0.6 - p.throttle) * 8, -1, 1), rudder: side })
        turned += p.heading - before
      }
      // The tundra tyre's big radius leaves the heel brake short of locking it, so the braked wheel
      // creeps round a tight circle rather than standing still.
      expect(turned * side).toBeGreaterThan(55 / 57.3)
      expect(Math.hypot(p.x - x, p.z - z)).toBeLessThan(15)
      expect(p.crash).toBe('')
    }
  })
  it('noses over under hard braking at speed with the stick forward, not with it held back', () => {
    for (const stick of [-1, 1]) {
      const p = new Plane()
      while (p.speed * kt < 30) p.tick({ ...neutral, power: 1, pitch: -0.3, rudder: new Pilot().steer(p, 0) })
      run(p, 8, { brake: true, pitch: stick, power: -1 })
      // Over on its nose the propeller strikes; it's damage now, not the end of the flight.
      expect(p.damage.parts.prop > 0).toBe(stick < 0)
      expect(p.crash).toBe('')
    }
  })
  it('bounces on a firm touchdown and settles back onto its wheels', () => {
    const p = new Plane()
    p.y += 0.3
    p.vy = -2.5
    p.ground = false
    let deepest = 0,
      bounced = false,
      touched = false,
      first = 0
    for (let i = 0; i < 8 / step; i++) {
      p.tick(neutral)
      first ||= p.touchdown
      deepest = Math.max(deepest, p.gearCompression[0])
      touched ||= p.ground
      // The main wheels leave the ground again; the tailwheel may stay down.
      bounced ||= touched && !p.gearCompression[0] && !p.gearCompression[1]
    }
    expect(p.crash).toBe('')
    expect(first).toBeGreaterThan(2)
    expect(bounced).toBe(true)
    expect(deepest).toBeGreaterThan(0.15)
    expect(p.agl).toBeCloseTo(0, 2)
    expect(p.speed).toBe(0)
  })
  // The old strike probe was 0.45 m high, over half a metre below the
  // actual wingtip. The low main can now take the first load at 0.5 rad.
  it.each([[0.5, false], [35 * rad, true]] as const)('checks wing clearance on touchdown at %f rad', (bank, strikes) => {
    const p = new Plane()
    p.reset(0, true)
    p.y = altitude(p.x, p.z) + p.clearance + 1.5
    p.bank = bank
    p.vy = -1
    const a = new Pilot()
    for (let i = 0; i < 3 / step && !p.crash; i++) p.tick({ ...neutral, roll: a.bank(p, bank) })
    // A wing that reaches the ground crumples its tip; the flight goes on.
    expect(p.damage.parts.tipRight > 0).toBe(strikes)
    expect(p.crash).toBe('')
  })
  it('resets onto rotated strips with index >= 2 and approaches Spruce Creek without crashing', () => {
    const p = new Plane()
    for (let i = 2; i < strips.length; i++) {
      const s = strips[i]
      p.reset(i, false)
      expect(p.destination).toBe(0)
      expect(p.target).toBe(strips[0])
      // Spawned squarely on the rotated runway centerline.
      const across = (p.x - s.x) * s.cos + (p.z - s.z) * s.sin
      expect(Math.abs(across)).toBeLessThan(1e-6)
      p.reset(i, true)
      expect(p.destination).toBe(0)
      expect(p.target).toBe(strips[0])
      // Approach velocity points toward the destination strip along its centerline.
      const toDestX = strips[0].x - p.x,
        toDestZ = strips[0].z - p.z
      expect(p.vx * toDestX + p.vz * toDestZ).toBeGreaterThan(0)
    }
    // Out-of-bounds strip index (e.g. a dismantled staked strip) falls back cleanly to Spruce Creek -> Otter Bar.
    p.reset(999, false)
    expect(p.destination).toBe(1)
    expect(p.target).toBe(strips[1])
    expect(p.heading).toBeCloseTo(strips[0].heading, 6)
    expect(p.z).toBeGreaterThan(strips[0].z)
  })
  it('lowers stall speed when leading-edge vortex generators are installed', async () => {
    const H = await import('./handbook')
    const stock = H.stall(H.gross(), 0)
    const p = H.gross()
    p.vgs = true
    const vg = H.stall(p, 0)
    expect(stock.stalled).toBeGreaterThan(0.5)
    expect(vg.stalled).toBeGreaterThan(0.5)
    expect(vg.calibrated).toBeLessThan(stock.calibrated * 0.96)
    expect(vg.calibrated).toBeGreaterThan(stock.calibrated * 0.88)
  })
  it('weighs long-range tip-tank fuel above 18 gal per wing in massProperties', async () => {
    const { compile, defaultLoad, massProperties } = await import('../src/sim/parts/compile')
    const craft = compile('Tundra')
    const stock = massProperties(craft, { ...defaultLoad(), fuel: [68.1, 68.1] })
    const longRange = massProperties(craft, { ...defaultLoad(), fuel: [94.5, 94.5] })
    // Extra 52.8 L of avgas (~0.72 kg/L) adds ~38 kg to aircraft gross mass.
    expect(longRange.mass - stock.mass).toBeGreaterThan(35)
    expect(longRange.mass - stock.mass).toBeLessThan(41)
  })
})
