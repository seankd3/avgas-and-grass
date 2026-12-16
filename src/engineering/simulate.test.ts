import { describe, expect, test } from 'vitest'
import { createMachineRuntime, MAX_SUBSTEPS_PER_STEP, windsockMastBlueprint } from './index'

describe('runtime time steps', () => {
  test('a sub-step that is not a finite positive time is refused up front', () => {
    for (const maxSubstepS of [0, -0.01, Number.NaN, Infinity, -Infinity])
      expect(() => createMachineRuntime(windsockMastBlueprint(), { maxSubstepS }), String(maxSubstepS)).toThrow(RangeError)
  })

  test('step refuses non-finite or negative intervals, takes zero cleanly, and never spins forever', () => {
    const rt = createMachineRuntime(windsockMastBlueprint(), { maxSubstepS: 0.01 })
    for (const dt of [Infinity, -Infinity, Number.NaN, -1, -1e-12]) expect(() => rt.step(dt), String(dt)).toThrow(RangeError)
    expect(rt.time).toBe(0)
    rt.step(0, { windSpeedMs: 12 })
    expect(rt.time).toBe(0)
    rt.step(0.05)
    expect(rt.time).toBeCloseTo(0.05, 12)
    // An interval needing more sub-steps than the limit is refused at once, not run for hours.
    const fine = createMachineRuntime(windsockMastBlueprint(), { maxSubstepS: 1e-9 })
    const started = performance.now()
    expect(() => fine.step(10)).toThrow(RangeError)
    expect(() => fine.step(Number.MAX_VALUE)).toThrow(RangeError)
    expect(performance.now() - started).toBeLessThan(100)
    expect(fine.time).toBe(0)
    expect(MAX_SUBSTEPS_PER_STEP).toBeGreaterThanOrEqual(1e5)
  })
})
