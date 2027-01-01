import { describe, expect, it } from 'vitest'
import { fakeAudio } from '../../tests/fake-audio'
import { crackle, crackleLevel } from './crackle'

describe('lightning on the radio', () => {
  const strike = { distance: 3000, power: 0.8, second: 0, shape: 0.4 }
  it('is louder the closer it is, and never a bang', () => {
    const at = (distance: number) => crackleLevel({ ...strike, distance })
    expect(at(1500)).toBeGreaterThan(at(6000) * 2)
    expect(at(6000)).toBeGreaterThan(at(20000) * 2)
    expect(crackleLevel({ distance: 0, power: 1 })).toBeLessThan(0.3)
  })
  it('crackles once for each stroke', () => {
    const peaks = (second: number) => {
      const { ctx, calls } = fakeAudio()
      crackle(ctx, ctx.destination, { ...strike, second })
      return calls.filter((c) => c.method === 'linearRampToValueAtTime')
    }
    expect(peaks(0)).toHaveLength(1)
    const [first, again] = peaks(0.55)
    expect(again.args[1]).toBeGreaterThan(first.args[1])
    expect(again.args[0]).toBeCloseTo(first.args[0] * 0.55)
  })
})
