// The PA-18's flaps as the player met them on a beach approach: full flap at about 54 kt. They must
// add lift and drag, never take lift away: the stall comes slower, the nose rises (the Cub's
// balloon), the speed bleeds off, and the approach steepens. The stall warning follows the wing.
import { describe, expect, it } from 'vitest'
import { Plane, kt, neutral, step } from '../src/flight'
import { stallWarning } from '../src/audio/engine'
import { MPH } from '../src/sim/parts/units'
import { TestPilot, aloft, gross, pin } from './handbook'

const deg = 180 / Math.PI

// A level deceleration at idle, a knot a second, to the stall: the slowest indicated airspeed, and the
// airspeed where the stall warning first sounds.
function decelerate(flaps: number) {
  const p = aloft(gross(), 70, 0)
  p.flaps = p.flap = flaps
  const a = new TestPilot()
  for (let t = 0; t < 8; t += step)
    p.tick({ ...neutral, pitch: a.airspeed(p, 65 * MPH), roll: a.bank(p, 0), rudder: a.ball(p), power: -1 })
  p.trim = 1
  let target = p.indicated,
    least = Infinity,
    warned = 0,
    stalled = 0,
    alpha = 0
  for (let i = 0; i < 60 / step && stalled < 0.5; i++) {
    target -= 0.5144 * step
    p.tick({ ...neutral, pitch: Math.min(1, a.airspeed(p, target)), roll: a.bank(p, 0), rudder: a.ball(p), power: -1 })
    pin(p)
    least = Math.min(least, p.indicated)
    // Where the warning comes on to stay (the trim change's pitch-up chirps it briefly earlier).
    if (stallWarning(p.speed, false, p.pitch, p.vy, p.stallMargin) <= 0.5) warned = 0
    else warned ||= p.indicated
    if (p.stalled > stalled) alpha = p.alpha
    stalled = Math.max(stalled, p.stalled)
  }
  return { stall: least * kt, warned: warned * kt, alpha: alpha * deg }
}

describe('flaps', { timeout: 60_000 }, () => {
  it('lower the stall speed at about the same wing angle, and the stall warning with it', () => {
    const clean = decelerate(0),
      full = decelerate(1)
    console.log('flap stalls (kt indicated, °)', JSON.stringify({ clean, full }))
    expect(full.stall).toBeLessThan(clean.stall - 2.5)
    expect(full.alpha).toBeLessThan(clean.alpha + 1)
    // The vane trips a few knots above each stall, so with flaps it stays quiet where it would
    // sound clean.
    for (const r of [clean, full]) {
      expect(r.warned - r.stall).toBeGreaterThan(2)
      expect(r.warned - r.stall).toBeLessThan(9)
    }
    expect(full.warned).toBeLessThan(clean.warned - 2)
  })

  it('add lift and drag when lowered at 54 kt, never take lift away', () => {
    // Level at 54 kt, then full flap with the stick and throttle left where they were.
    const fly = (flaps: number) => {
      const p = aloft(new Plane(), 54 / kt / MPH, 0)
      p.throttle = p.trimFor(54 / kt, 0).throttle
      p.flaps = flaps
      const trace: { vy: number; pitch: number; speed: number; margin: number; stalled: number }[] = []
      for (let i = 0; i <= 8 / step; i++) {
        p.tick({ ...neutral })
        trace.push({ vy: p.vy, pitch: p.pitch, speed: p.indicated * kt, margin: p.stallMargin, stalled: p.stalled })
      }
      return trace
    }
    const clean = fly(0),
      full = fly(1)
    const at = (trace: typeof clean, s: number) => trace[Math.round(s / step)]
    // The wing stays well clear of its stall throughout.
    expect(Math.max(...full.map((s) => s.stalled))).toBe(0)
    expect(Math.max(...full.map((s) => s.margin)) * deg).toBeLessThan(-4)
    // As the flaps come down (a second of lever travel) the airplane rises, not sinks, and the
    // nose comes up: the balloon a Cub pilot checks with forward stick.
    for (const s of [0.5, 1, 2]) expect(at(full, s).vy).toBeGreaterThan(at(clean, s).vy + 0.3)
    expect(at(full, 3).pitch - at(full, 0).pitch).toBeGreaterThan(1.5 / deg)
    // Then their drag takes the speed away.
    expect(at(full, 6).speed).toBeLessThan(at(clean, 6).speed - 6)
  })

  it('steepen the approach at the same airspeed', () => {
    // An idle glide at 55 kt indicated: the angle of descent, clean and with full flap.
    const glide = (flaps: number) => {
      const p = aloft(gross(), 63, 0)
      p.flaps = p.flap = flaps
      const a = new TestPilot()
      let sum = 0,
        n = 0
      for (let t = 0; t < 40; t += step) {
        p.tick({ ...neutral, pitch: a.airspeed(p, 55 / kt), roll: a.bank(p, 0), rudder: a.ball(p), power: -1 })
        pin(p)
        if (t > 25) (sum += Math.atan2(-p.vy, Math.hypot(p.vx, p.vz))), n++
      }
      return (sum / n) * deg
    }
    const clean = glide(0),
      full = glide(1)
    console.log('idle glide at 55 kt (° down)', JSON.stringify({ clean, full }))
    expect(full).toBeGreaterThan(clean + 1.5)
  })
})
