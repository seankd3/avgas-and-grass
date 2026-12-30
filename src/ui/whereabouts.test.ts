import { expect, it } from 'vitest'
import { clockTime, whereabouts } from './whereabouts'

const strips = [{ name: 'Spruce Creek', x: 0, z: 0 }, { name: 'Otter Bar', x: 200, z: -2480 }]
it('says where the player is by the nearest strip', () => {
  const at = (x: number, z: number, doing: 'walking' | 'parked' | 'rolling' | 'flying', feet = 0) => whereabouts({ x, z, feet, doing }, strips)
  expect(at(40, 60, 'parked')).toBe('Parked at Spruce Creek.')
  expect(at(200, -2400, 'walking')).toBe('On foot at Otter Bar.')
  // +x is east, -z is north.
  expect(at(200 + 1852 * 3, -2480, 'flying', 1236)).toBe('Flying 3 miles east of Otter Bar, 1,250 feet above the ground.')
  expect(at(200, -2480 - 1852, 'flying', 90)).toBe('Flying 1 mile north of Otter Bar, 100 feet above the ground.')
  expect(at(-1000, 0, 'rolling')).toBe('Rolling just west of Spruce Creek.')
  expect(at(-9000, 9000, 'walking')).toBe('On foot 7 miles southwest of Spruce Creek.')
})
it('tells the time of any career day', () => {
  expect([clockTime(1440 * 3 + 65.9), clockTime(0)]).toEqual(['01:05', '00:00'])
})
