import { describe, expect, it } from 'vitest'
import { fresh, full, recover, recoverDelay, wound } from './health'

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
