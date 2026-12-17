import { describe, expect, it } from 'vitest'
import { fresh, full, recover, recoverDelay, recoverRate, wound } from './health'

describe('health on foot', () => {
  it('three blows from a charging bear put the pilot down', () => {
    // A bear in contact lands a 35-point blow every 1.15 s (src/wildlife/behavior.ts).
    let h = fresh()
    for (let i = 0; i < 2; i++) h = recover(wound(h, 35), 1.15)
    expect(h.points).toBeGreaterThan(0)
    h = wound(h, 35)
    expect(h.points).toBe(0)
    expect(recover(h, 60).points).toBe(0)
  })
  it('heals only after a quiet spell', () => {
    let h = wound(fresh(), 50)
    h = recover(h, recoverDelay - 1)
    expect(h.points).toBe(50)
    h = recover(h, 2)
    expect(h.points).toBeGreaterThan(50)
    h = recover(h, 120)
    expect(h.points).toBe(full)
  })
  it('ignores no damage', () => {
    const h = fresh()
    expect(wound(h, 0)).toBe(h)
  })
})

describe('healing by the body’s condition', () => {
  const hurt = () => wound(fresh(), 60)

  it('without a factor, heals exactly as before', () => {
    expect(recover(hurt(), recoverDelay + 5)).toEqual(recover(hurt(), recoverDelay + 5, 1))
    expect(recover(hurt(), recoverDelay + 5).points).toBe(40 + 5 * recoverRate)
  })
  it('heals slower cold and wet, faster warm and dry, and not at all at 0', () => {
    const at = (f: number) => recover(hurt(), recoverDelay + 10, f).points
    expect(at(0.3)).toBeCloseTo(40 + 10 * recoverRate * 0.3, 5)
    expect(at(1.6)).toBeCloseTo(40 + 10 * recoverRate * 1.6, 5)
    expect(at(0)).toBe(40)
    // The quiet spell before healing is the same whatever the factor.
    expect(recover(hurt(), recoverDelay - 1, 1.6).points).toBe(40)
  })
  it('guards nonsense', () => {
    const h = hurt()
    for (const dt of [NaN, Infinity, -1]) expect(recover(h, dt)).toBe(h)
    expect(recover(h, recoverDelay + 5, NaN)).toEqual(recover(h, recoverDelay + 5))
    expect(recover(h, recoverDelay + 5, -2).points).toBe(40)
    for (const d of [NaN, Infinity, -5]) expect(wound(h, d)).toBe(h)
  })
})
