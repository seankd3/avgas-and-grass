import { expect, it } from 'vitest'
import { Search, lineClear } from './search'
const target = { name: 'Woods', kind: 'woods', x: 300, y: 0, z: 0 }
const aircraft = { x: 0, y: 90, z: 0, ground: false }
const flat = () => 0
const ridge = (x: number) => x > 120 && x < 180 ? 150 : 0

it('masks the beacon and report behind a ridge, then recovers at altitude', () => {
  const search = new Search(target, ridge)
  expect(search.sector).toEqual({ x: 0, z: 0 })
  expect(search.advance(1, aircraft, true, true, 800)).toBe(0)
  expect(search.acquired).toBe(false)
  expect(lineClear({ ...aircraft, y: 500 }, target, ridge)).toBe(true)
  expect(search.advance(1, { ...aircraft, y: 500 }, true, true, 800)).toBeGreaterThan(0)
  search.advance(1, { ...aircraft, x: 240 }, true, true, 800)
  expect(search.acquired).toBe(true)
  expect(search.report(aircraft, target, true)).toBe(false)
  expect(search.report(aircraft, { ...target, x: 25000 }, true)).toBe(false)
  expect(search.report(aircraft, aircraft, false)).toBe(false)
  expect(search.report(aircraft, aircraft, true)).toBe(true)
  expect(search.report(aircraft, aircraft, true)).toBe(false)
  expect(search.status(aircraft, true)).toContain('Exercise complete')
})

it('requires power, daylight, an airborne pass and sight of the site, including shore targets', () => {
  const search = new Search({ ...target, x: 24000, vantage: target }, flat)
  expect(search.advance(1, aircraft, false, true, 500)).toBe(0)
  expect(search.advance(1, aircraft, true, false, 500)).toBeGreaterThan(0)
  search.advance(1, aircraft, true, true, 50)
  search.advance(1, { ...aircraft, ground: true }, true, true, 500)
  expect(search.acquired).toBe(false)
  search.advance(1, aircraft, true, true, 500)
  expect(search.acquired).toBe(true)
})
