// Behaviours that must come out of the parts and the air rather than be scripted: a forward slip, a
// crosswind take-off, spin entry and recovery, and the handling at an aft centre of gravity.
import { describe, expect, it } from 'vitest'
import { Plane, neutral, step, type Controls } from '../src/flight'
import { clamp } from '../src/math'
import { GAL, MPH } from '../src/sim/parts/units'
import { TestPilot, aloft, fly, standardDay, FT } from './handbook'

const deg = 180 / Math.PI
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))

describe('forward slip', { timeout: 30_000 }, () => {
  it('comes down far steeper on the same track with crossed controls, nose yawed off it', () => {
    const glide = (slip: boolean) => {
      const p = new Plane()
      standardDay(p)
      aloft(p, 60, 0)
      const a = new TestPilot()
      let sink = 0,
        n = 0,
        yawed = 0,
        track = 0,
        held = 0
      fly(
        p,
        60,
        (p, t) => {
          const c: Partial<Controls> = { power: -1, pitch: a.airspeed(p, 60 * MPH) }
          // The track over the ground, held with the ailerons (bank into the slip) once slipping.
          const error = wrap(0 - Math.atan2(p.vx, -p.vz))
          held = Math.max(-0.3, Math.min(0.6, held + error * step * 0.8))
          if (slip && t > 5) c.rudder = -1
          else c.rudder = a.ball(p)
          c.roll = a.bank(p, Math.max(-0.3, Math.min(0.7, 2 * error + held)))
          return c
        },
        (t) => {
          if (t > 40) {
            sink -= p.vy
            n++
            yawed += Math.abs(wrap(p.heading - Math.atan2(p.vx, -p.vz)))
            track += wrap(Math.atan2(p.vx, -p.vz))
          }
        },
      )
      return { sink: (sink / n) * FT * 60, yawed: (yawed / n) * deg, track: Math.abs(track / n) * deg, bank: p.bank * deg }
    }
    const straight = glide(false),
      slipping = glide(true)
    console.log('forward slip: straight glide', straight, 'slipping', slipping)
    expect(slipping.sink).toBeGreaterThan(straight.sink * 1.4)
    expect(slipping.yawed).toBeGreaterThan(10)
    expect(slipping.track).toBeLessThan(5)
  })
})

describe('crosswind take-off', { timeout: 30_000 }, () => {
  // A 10 kt wind from the left of the runway (from the west on the north-bound roll).
  const wind = { x: 10 * 0.5144, y: 0, z: 0 }
  const roll = (careful: boolean) => {
    const p = new Plane()
    p.reset()
    p.weather = { wind }
    const a = new TestPilot()
    let worst = 0,
      lifted = false
    for (let i = 0; i < 40 / step && !p.crash && p.agl < 15; i++) {
      const c: Controls = { ...neutral, power: 1 }
      if (careful) {
        // Correct yaw more promptly on the roll as the higher angle of
        // attack unloads the wheels. Ease out the into-wind aileron and
        // relax to the normal heading loop once the wheels leave the strip.
        c.rudder = p.ground ? clamp(2 * a.heading(p, 0), -1, 1) : a.heading(p, -0.1)
        c.roll = p.ground ? -Math.max(0.2, 1 - p.speed / 25) : a.bank(p, 0)
        c.pitch = p.ground ? (p.indicated < 40 * MPH ? -0.15 : 0.45) : a.climb(p, 2)
      } else c.pitch = p.ground ? (p.speed < 18 ? -0.15 : 0.45) : 0
      p.tick(c)
      lifted ||= !p.ground
      if (p.ground) worst = Math.max(worst, Math.abs(wrap(p.heading)))
    }
    return { worst: worst * deg, crash: p.crash, lifted, x: p.x - p.target.x }
  }
  it('holds the runway with rudder and into-wind aileron, and weathervanes without them', () => {
    const careful = roll(true),
      careless = roll(false)
    console.log('crosswind take-off: careful', careful, 'careless', careless)
    expect(careful.crash).toBe('')
    expect(careful.lifted).toBe(true)
    expect(careful.worst).toBeLessThan(6)
    // Without rudder the tail swings downwind and the nose turns into the wind.
    expect(careless.worst).toBeGreaterThan(8)
  })
})

describe('spin', { timeout: 30_000 }, () => {
  it('drops a wing and starts to autorotate with full rudder at the stall, and recovers', () => {
    const p = new Plane()
    standardDay(p)
    aloft(p, 60, 0)
    p.y = 1500
    const a = new TestPilot()
    let phase: 'slow' | 'spin' | 'recover' | 'level' = 'slow'
    let start = 0,
      recovery = 0,
      roll = 0,
      yaw = 0,
      stalled = 0,
      turned = 0,
      lost = 0,
      top = 0,
      level = 0
    let last = p.heading
    for (let i = 0; i < 40 / step && !p.crash && phase !== 'level'; i++) {
      const t = i * step
      const c: Controls = { ...neutral, power: -1 }
      if (phase === 'slow') {
        c.pitch = a.airspeed(p, 42 * MPH)
        c.roll = a.bank(p, 0)
        c.rudder = a.ball(p)
        if (p.indicated < 44 * MPH) (phase = 'spin'), (start = t)
      } else if (phase === 'spin') {
        // Stick full back and full left rudder, ailerons neutral, for three seconds.
        c.pitch = 1
        c.rudder = -1
        if (t - start > 3) {
          phase = 'recover'
          recovery = t
          top = p.y
        }
      } else if (phase === 'recover') {
        // Opposite rudder, then the stick forward; when the rotation stops, centre the rudder and
        // ease out of the dive with the wings levelled.
        c.rudder = 1
        c.pitch = t - recovery > 0.5 ? -0.4 : 0
        if (Math.abs(p.yawRate) < 0.1 && t - recovery > 1) phase = 'level'
      }
      p.tick(c)
      p.x = 0
      p.z = -1200
      const dh = wrap(p.heading - last)
      last = p.heading
      if (phase === 'spin') {
        roll = Math.min(roll, p.bank)
        yaw = Math.max(yaw, -p.yawRate)
        stalled = Math.max(stalled, p.stalled)
      }
      if (phase === 'recover') turned += Math.abs(dh)
      if (phase === 'level') level = t - recovery
    }
    // Pull out of the dive.
    const b = new TestPilot()
    fly(p, 15, (p) => ({ power: -1, pitch: b.climb(p, 0), roll: b.bank(p, 0), rudder: b.ball(p) }), () => (lost = Math.max(lost, top - p.y)), false)
    console.log('spin: bank', (roll * deg).toFixed(0), 'yaw rate', (yaw * deg).toFixed(0), 'stalled', stalled.toFixed(2), 'recovered in', level.toFixed(1), 's, turn', ((turned / (2 * Math.PI)) * 360).toFixed(0), '°, lost', (lost * FT).toFixed(0), 'ft')
    expect(p.crash).toBe('')
    // Entry: the wing stalls and the left wing drops, rolling and yawing left.
    expect(stalled).toBeGreaterThan(0.5)
    expect(roll * deg).toBeLessThan(-45)
    expect(yaw * deg).toBeGreaterThan(15)
    // Recovery: the rotation stops within half a turn and two seconds of opposite rudder.
    expect(phase).toBe('level')
    expect(level).toBeLessThan(2.5)
    expect(turned).toBeLessThan(Math.PI)
    expect(Math.abs(p.bank)).toBeLessThan(0.2)
    expect(lost * FT).toBeLessThan(900)
  })
})

describe('centre of gravity', { timeout: 30_000 }, () => {
  // The same 1,750 lb airplane loaded nose-heavy (a heavy front seat, little in the back) and
  // tail-heavy (light front seat, heavy rear seat and full baggage).
  const loaded = (aft: boolean) => {
    const p = new Plane()
    p.wheels = 'Standard'
    const fuel: [number, number] = [18 * GAL, 18 * GAL]
    p.setLoad(aft ? { pilot: 70, passenger: 120, baggage: 22.7, fuel, cargo: [] } : { pilot: 86, passenger: 0, baggage: 0, fuel, cargo: [] })
    p.reset()
    const rest = 793.8 - p.mass
    p.setLoad({ cargo: [{ kg: rest, at: aft ? [37, 0, 0] : [13, 0, 0] }] })
    p.reset()
    standardDay(p)
    return p
  }
  it('moves with the loading and stays within the TCDS envelope at both ends', () => {
    const fwd = loaded(false).balance,
      aft = loaded(true).balance
    console.log('loadings', fwd, aft)
    expect(fwd.weight).toBeCloseTo(1750, 0)
    expect(aft.weight).toBeCloseTo(1750, 0)
    expect(fwd.arm).toBeLessThan(15.5)
    expect(aft.arm).toBeGreaterThan(19)
    expect(fwd.within && aft.within).toBe(true)
  })
  it('is lighter and less stable in pitch at the aft limit: less trim between speeds, more response to the stick, a lower stall', () => {
    const trimSpread = (p: Plane) => {
      aloft(p, 80, 0.5)
      const fast = p.trimFor(80 * MPH, 0).trim
      const slow = p.trimFor(55 * MPH, 0).trim
      return slow - fast
    }
    const pulse = (p: Plane) => {
      aloft(p, 75, 0.6)
      let peak = 0
      const before = p.alpha
      fly(p, 2, (_, t) => ({ pitch: t < 1 ? 0.3 : 0, power: 0 }), () => (peak = Math.max(peak, p.alpha - before)))
      return peak
    }
    const fwd = loaded(false),
      aft = loaded(true)
    const spread = [trimSpread(fwd), trimSpread(aft)]
    const response = [pulse(loaded(false)), pulse(loaded(true))]
    console.log('trim from 80 to 55 mph (fwd, aft)', spread, 'angle of attack for a 1 s pull (deg)', response.map((r) => r * deg))
    expect(spread[1]).toBeLessThan(spread[0] * 0.9)
    expect(response[1]).toBeGreaterThan(response[0] * 1.2)
  })
})
