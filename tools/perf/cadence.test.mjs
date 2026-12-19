import { expect, it } from 'vitest'
import { cadence } from './cadence.mjs'

it('uses elapsed time and counts all missed refreshes in long frames', () => {
  const report = cadence([16.6, 16.7, 33.3, 83.4], 60.001)
  expect(report).toMatchObject({ intervals: 4, missed: 5, late: 2, longest: 4 })
  expect(report.fps).toBeCloseTo(4000 / 150)
})

it('compares against the selected panel and leaves an empty sample unmeasured', () => {
  expect(cadence([8.3, 16.7], 120).missed).toBe(1)
  expect(cadence([], 60).fps).toBeNull()
  expect(() => cadence([16], 0)).toThrow()
})
