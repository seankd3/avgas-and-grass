import { expect, it } from 'vitest'
import { legEstimate } from './leg'
const plane = { x: 0, z: 0, speed: 25 }
const strip = { x: 0, z: -7200, y: 10, name: 'Lodge', length: 300 }
const terrain = (_: number, z: number) => Math.abs(z + 3600) < 60 ? 630 : 0
it('accounts for drift, fuel shortfall and intervening high ground', () => {
  const leg = legEstimate(plane, strip, { x: 15, z: 10 }, 5, 30, terrain)
  expect(leg).toMatchObject({ high: 630, minutes: 12, remaining: -1 })
  expect(legEstimate(plane, strip, { x: 0, z: -5 }, 5, 30, terrain)).toMatchObject({ minutes: 4, remaining: 3 })
  expect(legEstimate(plane, strip, { x: 0, z: 26 }, 5, 30, terrain)).toMatchObject({ blocked: true })
  expect(legEstimate(plane, strip, { x: 26, z: 0 }, 5, 30, terrain)).toMatchObject({ blocked: true })
  expect(legEstimate({ ...plane, speed: 0 }, strip, plane, 5, 30, terrain)).not.toHaveProperty('minutes')
})
