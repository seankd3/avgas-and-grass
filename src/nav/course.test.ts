import { expect, test } from 'vitest'
import { angle, course, degrees, nm, projection, runwayHeadings, type Field } from './course'

const origin = { x: -500, z: 600 }
test.each([[0, -1, 0], [1, 0, 90], [0, 1, 180], [-1, 0, 270], [-1, -1, 315]])(
  'bearing and range for offset %i east, %i south', (x, z, bearing) => {
    const leg = course(origin, { x: origin.x + x * nm, z: origin.z + z * nm })
    expect(leg.bearing).toBe(bearing)
    expect(leg.distance).toBeCloseTo(Math.hypot(x, z))
  })
test('zero distance and wrap at north', () => {
  expect(course(origin, origin)).toEqual({ bearing: 0, distance: 0 })
  expect(angle(degrees(-4 * Math.PI - 0.001))).toBe('000°')
})
const field: Field = { ...origin, name: 'Gravel', y: 15, length: 400, heading: -Math.PI / 6 }
test('reciprocal and one-way strips', () => {
  expect(runwayHeadings(field)).toBe('330°/150°')
  expect(runwayHeadings({ ...field, oneWay: true })).toBe('330° ONLY')
})
test('chart expands with new strips, north up and equal scale on both axes', () => {
  const distant = { ...field, x: 12500, z: -12400 }
  const { project, scale } = projection([field, distant])
  expect(scale).toBeLessThan(projection([field]).scale)
  expect(project(distant).x - project(field).x).toBeCloseTo(project(field).y - project(distant).y)
  expect(project(distant).y).toBeLessThan(project(field).y)
})
