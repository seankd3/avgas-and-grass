import * as T from 'three'
import { afterEach, expect, test, vi } from 'vitest'
import { strips } from '../land'
import { pickup } from './vehicles'
import { Yard } from './yard'

afterEach(() => vi.restoreAllMocks())

// Mud flakes are single-sided quads on the lower side panels. Every one
// must face away from the truck on both sides, behind the wheel as well
// as in front of it, or back-face culling hides it.
test('thrown mud faces outward on both sides of the pickup', () => {
  const shape = vi.spyOn(Yard.prototype, 'shape')
  for (const abandoned of [false, true])
    pickup(new Yard(strips[0], []), new Yard(strips[0], []), 0, 0, abandoned)
  const flakes = shape.mock.calls.filter(([color]) => color === 0x564736 || color === 0x8d7e68)
  // Two trucks, two sides, two wheels, wet and dry.
  expect(flakes.length).toBe(16)
  const [a, b, c] = [new T.Vector3(), new T.Vector3(), new T.Vector3()]
  let behind = 0
  for (const [, geo] of flakes) {
    const p = geo.attributes.position
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i)
      b.fromBufferAttribute(p, i + 1).sub(a)
      c.fromBufferAttribute(p, i + 2).sub(a)
      expect(Math.sign(b.cross(c).x)).toBe(Math.sign(a.x))
      if (a.z < (a.z > 0 ? 1.68 : -1.68) - 0.25) behind++
    }
  }
  expect(behind).toBeGreaterThan(500)
})
