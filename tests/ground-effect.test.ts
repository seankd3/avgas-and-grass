import { describe, expect, it } from 'vitest'
import { Plane, neutral, rad } from '../src/flight'
import { setCloseRelief, surveyAltitude } from '../src/land'
import { Aero, wingGroundFactor, type AeroInput } from '../src/sim/aero'
import { airAt } from '../src/sim/air'

describe('the ground under each wing', () => {
  it('matches the rectangular wing correlation and approaches free air without a boost at the stall', () => {
    // AR 7, h/b 0.22, C_L 1.6, Phillips & Hunsaker eqs. 13, 16 and 17.
    expect(wingGroundFactor(2.2, 10, 7, 1.6)).toBeCloseTo(0.80604, 5)
    for (const cl of [0, 0.5, 1.6, 2.5]) {
      const ratios = [-1, 0, 1, 2, 4, 8, 12, 20, 30, 300].map(h => wingGroundFactor(h, 10, 7, cl))
      expect(Math.min(...ratios)).toBeGreaterThan(0)
      expect(ratios).toEqual([...ratios].sort((a, b) => a - b))
      expect(ratios.at(-1)).toBe(1)
    }
    expect(wingGroundFactor(2.2, 10, 7, 1.6)).toBeGreaterThan(wingGroundFactor(2.2, 10, 7, 0))
  })

  it('reduces induced drag and lifts the lower wing at a fixed attitude', () => {
    const p = new Plane()
    const forces = (left: number, right: number) => {
      const a = new Aero(p.craft)
      const heights = p.craft.groups.map(g => g.kind === 'wing' ? (g.at[2] < 0 ? left : right) : 50)
      // Keep the load centred so the mirrored runs have the same roll arm.
      const air: AeroInput = {
        velocity: [28, 0, 0], rates: [0, 0, 0], cg: [p.cg[0], p.cg[1], 0], air: airAt(0), heights,
        omega: 0, ice: 0, dt: 0, surfaces: { flap: 0, trim: 0, elevator: 0, aileron: 0, rudder: 0 },
      }
      for (let i = 0; i < 20; i++) a.evaluate(air)
      const o = a.evaluate(air)
      return { lift: o.force[1], drag: -o.force[0], roll: o.moment[0] }
    }
    const low = forces(2, 2), high = forces(50, 50)
    const left = forces(2, 4), right = forces(4, 2)
    console.log('ground effect, N and Nm', { low, high, left, right })
    expect(low.lift).toBeGreaterThan(high.lift)
    expect(low.drag).toBeLessThan(high.drag)
    expect(left.roll).toBeGreaterThan(low.roll)
    expect(right.roll).toBeLessThan(low.roll)
    expect(left.roll - low.roll).toBeCloseTo(low.roll - right.roll, 5)
  })

  it('rolls away from a rising slope, with the effect cancelling in a matching bank', () => {
    // Use a planar patch outside the graded runway. Hold the velocity in
    // the body frame fixed and sample before the turn can develop.
    const roll = (bank: number, slope: number) => {
      const p = new Plane()
      p.x += 240
      const x0 = p.x, y0 = surveyAltitude(x0, p.z)
      setCloseRelief((x, z) => y0 + slope * (x - x0) - surveyAltitude(x, z))
      p.y = y0 + p.clearance + 2
      p.bank = bank
      p.pitch = p.heading = p.rpm = 0
      p.ground = false
      p.vz = -28
      // Settle the circulation while holding the pose. Otherwise gravity
      // introduces a sideslip in a bank, even with the wings parallel.
      const start = p.snapshot()
      for (let i = 0; i < 6; i++) {
        p.restore({ ...start, air: p.snapshot().air })
        p.tick({ ...neutral, rpm: 0 })
      }
      expect(p.ground).toBe(false)
      return p.rollRate / rad
    }
    try {
      const angle = 10 * rad
      const level = roll(0, 0), slope = roll(0, Math.tan(angle)), bank = roll(angle, 0)
      const parallel = roll(angle, -Math.tan(angle))
      console.log('ground effect roll rate, deg/s', { level, slope, bank, parallel })
      expect(slope).toBeLessThan(level - 0.01)
      expect(bank).toBeLessThan(level - 0.01)
      expect(Math.abs(parallel - level)).toBeLessThan(Math.abs(bank - level) * 0.1)
    } finally { setCloseRelief() }
  })
})
