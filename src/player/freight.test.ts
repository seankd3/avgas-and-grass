import { expect, it } from 'vitest'
import { fits, layout, type Stowed } from './freight'

const box = (id: string, half: Stowed['half'], station: Stowed['station'] = 'rear'): Stowed => ({ id, station, half })
// The top of each load as it is laid, in the aircraft's frame.
const tops = (list: Stowed[]) =>
  list.map((s) => {
    const spot = layout(list).get(s.id)!
    return spot.at[1] + s.half[spot.lay === 'x' ? 0 : spot.lay === 'z' ? 2 : 1]
  })

it('keeps a tall pile under the roof, tipping a load over before turning it away', () => {
  const crates = [0, 1, 2].map((i) => box('c' + i, [0.25, 0.2, 0.2]))
  expect(fits(crates.slice(0, 1), crates[1])).toBe(true)
  expect(Math.max(...tops(crates.slice(0, 2)))).toBeLessThan(0.95)
  expect(fits(crates.slice(0, 2), crates[2])).toBe(false)
  // Upright it would stand through the skylight. On its side it goes in.
  const tall = box('tall', [0.2, 0.35, 0.22])
  expect(layout([crates[0], tall]).get('tall')).toMatchObject({ lay: 'x', over: false })
  expect(tops([crates[0], tall])[1]).toBeLessThan(0.95)
})
it('has less room under the hat shelf than on the seat', () => {
  const a = box('a', [0.2, 0.2, 0.25], 'baggage'),
    b = box('b', [0.2, 0.2, 0.25], 'baggage')
  expect(fits([a], b)).toBe(false)
  expect(fits([box('a', a.half)], box('b', b.half))).toBe(true)
})
it('draws what an old save piled too high wedged under the roof, not through it', () => {
  const crates = [0, 1, 2, 3].map((i) => box('c' + i, [0.25, 0.2, 0.2]))
  expect(Math.max(...tops(crates))).toBeLessThanOrEqual(0.95 + 1e-9)
})
