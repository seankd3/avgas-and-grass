import { describe, expect, it } from 'vitest'
import { Plane, neutral, step } from '../src/flight'
import { gear, sideGrip, sliding } from '../src/sim/gear'

// Rolling down the home strip at `kts`, tail down, engine stopped, nose swinging right at `swerve`.
function rolling(wheels: 'Tundra' | 'Standard', kts: number, swerve = 0) {
  const p = new Plane()
  p.wheels = wheels
  p.reset()
  p.coordinate = false
  const v = kts / 1.944
  p.vx = v * Math.sin(p.heading)
  p.vz = -v * Math.cos(p.heading)
  p.yawRate = swerve
  return p
}

describe('one grip limit per tyre', { timeout: 60_000 }, () => {
  it('peaks at the slip angle, then lets go to its sliding grip', () => {
    for (const s of gear('Tundra')) {
      expect(sideGrip(s, 0)).toBe(0)
      expect(sideGrip(s, s.slip)).toBe(1)
      expect(sideGrip(s, -s.slip * 2)).toBeLessThan(1)
      expect(sideGrip(s, 1.5)).toBeCloseTo(sliding, 10)
    }
  })

  it('never brakes and corners with more than the ground holds', () => {
    // Skidding sideways and forwards with both brakes on. What the tyres took out of the airplane's
    // motion each step, against gravel's 0.6 of the load on them and the drag of rolling.
    const p = rolling('Standard', 18)
    p.heading += 0.7
    p.brakes = [1, 1]
    let most = 0
    for (let i = 0; i < 0.6 / step; i++) {
      const [vx, vz] = [p.vx, p.vz]
      p.tick({ ...neutral, pitch: 1, brake: true, rpm: 0 })
      const load = p.wheelContacts.reduce((n, w) => n + w.load, 0)
      if (load < 3000) continue
      const force = (Math.hypot(p.vx - vx, p.vz - vz) * p.mass) / step
      most = Math.max(most, force / load)
    }
    // The tailwheel holds 0.7 and the air adds a little drag at 18 kt.
    expect(most).toBeGreaterThan(0.4)
    expect(most).toBeLessThan(0.67)
  })
})

describe('a ground loop', { timeout: 60_000 }, () => {
  const swing = (feet: boolean) => {
    const p = rolling('Tundra', 35, 0.7),
      h = p.heading
    let most = 0
    for (let i = 0; i < 4 / step; i++) {
      const rudder = feet ? Math.max(-1, Math.min(1, -3 * (p.heading - h) - 2 * p.yawRate)) : 0
      p.tick({ ...neutral, pitch: 1, rudder, rpm: 0 })
      most = Math.max(most, Math.abs(p.heading - h))
    }
    return (most * 180) / Math.PI
  }
  it('carries a hard swerve right round when the pilot sits and watches', () => expect(swing(false)).toBeGreaterThan(120))
  it('is caught by quick feet', () => expect(swing(true)).toBeLessThan(60))
})
