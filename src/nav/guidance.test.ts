import { expect, it } from 'vitest'
import { crossTrack, eteMinutes, formatEte, nearestStrips, nm, projection, type Field } from './course'

const start = { x: 300, z: -400 }
const offset = (east: number, north: number) => ({ x: start.x + east * nm, z: start.z - north * nm })

it.each([
  [0, 1, 0], [1, 0, 90], [0, -1, 180], [-1, 0, 270],
  [1, 1, 45], [-1, -1, 225], [-1, 1, 315],
])('measures signed perpendicular distance on the (%i, %i) course', (east, north, dtk) => {
  const to = offset(east * 2, north * 2)
  const side = 0.25 / Math.hypot(east, north)
  const at = (s: number) => offset(east + north * s, north - east * s)
  expect(crossTrack(start, to, at(0))).toEqual({ dtk, xtk: 0 })
  expect(crossTrack(start, to, at(side)).xtk).toBeCloseTo(0.25)
  expect(crossTrack(start, to, at(-side)).xtk).toBeCloseTo(-0.25)
})

it('returns unavailable DTK for coincident endpoints and finite projection for an empty chart', () => {
  expect(crossTrack(start, { ...start }, offset(1, 1))).toEqual({ dtk: undefined, xtk: 0 })
  const { x, y } = projection([]).project(start)
  expect([x, y].every(Number.isFinite)).toBe(true)
})

it('uses closing speed across north and rounds to whole seconds with carry', () => {
  expect(eteMinutes(3, 120, 90, 90)).toBe(1.5)
  expect(eteMinutes(3, 120, 330, 30)).toBeCloseTo(3)
  expect(formatEte(eteMinutes(3, 120, 90, 90))).toBe('01:30')
  expect(formatEte(1.999)).toBe('02:00')
  expect(formatEte(eteMinutes(1, 3, 0, 0))).toBe('20:00')
  expect(formatEte(eteMinutes(5999 / 60, 60, 0, 0))).toBe('99:59')
  expect(formatEte(100)).toBe('--:--')
})

it.each<[number, number, number | undefined]>([
  [1, 0, 0], [1, 2.99, 0], [1, 60, undefined], [1, 60, 88],
  [1, 60, 90], [1, 60, 180], [100, 60, 0], [1, Infinity, 0],
])('blanks ETE for %s NM at %s kt tracking %s to a north fix', (distance, speed, track) => {
  const minutes = eteMinutes(distance, speed, 0, track)
  expect(minutes).toBeNull()
  expect(formatEte(minutes)).toBe('--:--')
})

it('ranks live strips by distance without changing waypoint indices', () => {
  const field = (name: string, east: number, north: number): Field =>
    ({ name, ...offset(east, north), y: 0, length: 120 })
  const list = [field('West', -2, 0), field('North', 0, 1)]
  expect(nearestStrips(start, [])).toEqual([])
  expect(nearestStrips(start, list)).toEqual([
    { field: list[1], distance: 1, bearing: 0 },
    { field: list[0], distance: 2, bearing: 270 },
  ])
  list.push(field('Bush Strip 1', 0.25, 0))
  expect(nearestStrips(start, list, 1)).toEqual([{ field: list[2], distance: 0.25, bearing: 90 }])
  expect(list.map(f => f.name)).toEqual(['West', 'North', 'Bush Strip 1'])
  expect(nearestStrips(start, list, 0)).toEqual([])
})
