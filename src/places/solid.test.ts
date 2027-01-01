import * as T from 'three'
import { expect, it } from 'vitest'
import { collisions } from '../collision'
import { obstacleCollider } from '../sim/rapierCollider'
import { sides, covers, overlap, solid, corners } from './solid'
import { Yard } from './yard'

const yard = (degrees: number) => {
  const a = degrees * Math.PI / 180
  return new Yard({ x: 300, y: 12, z: -80, cos: Math.cos(a), sin: Math.sin(a), type: 'village', width: 30, length: 400 }, [])
}

it('stands a school as one box at any angle, and exactly as before when square', () => {
  for (const degrees of [0, 6, 15, 45, 60, 90, 132, 270]) {
    const y = yard(degrees)
    y.solid(0, 0, 10, 4, 23)
    expect(y.obstacles, `${degrees} degrees`).toHaveLength(1)
  }
  const square = yard(0)
  square.solid(4, 7, 10, 4, 23, 1)
  expect(square.obstacles[0]).toEqual({ x: 304, y: 13, z: -73, w: 10, h: 4, d: 23 })
})

it('blocks a walker and a wing at the wall of a turned school, not at the corner of its bounds', async () => {
  const y = yard(45)
  y.solid(0, 0, 10, 4, 23)
  const [school] = y.obstacles
  const fixed = await collisions(y.obstacles), built = await collisions([])
  built.setBuilt([school])
  const cos = Math.SQRT1_2, at = (u: number, v: number) => new T.Vector3(300 + (u - v) * cos, 13.2, -80 + (u + v) * cos)
  const level = new T.Quaternion()
  try {
    for (const world of [fixed, built]) {
      // Those on foot meet what the pilot built part by part, through `standing`.
      expect(world.blocked(at(4.9, 0))).toBe(world === fixed)
      expect(world.blocked(at(-4.9, 11.4))).toBe(world === fixed)
      expect(world.blocked(at(5.4, 0))).toBe(false)
      expect(world.blocked(at(0, 11.9))).toBe(false)
      // Inside the upright bounds, 3 m clear of the wall.
      const corner = at(8, 0)
      expect(Math.abs(corner.x - school.x)).toBeLessThan(school.w / 2)
      expect(Math.abs(corner.z - school.z)).toBeLessThan(school.d / 2)
      expect(world.blocked(corner)).toBe(false)
      expect(world.hits(at(9, 0), level)).toBe(true) // the wing reaches it
      expect(world.hits(at(18, 0), level)).toBe(false)
    }
  } finally {
    fixed.dispose()
    built.dispose()
  }
})

it('keeps a square turned building a box on foot, and a tree a trunk', () => {
  expect(obstacleCollider(solid(0, 0, 0, 3, 6, 3, 0.7), true).shape.type)
    .toBe(obstacleCollider(solid(0, 0, 0, 9, 6, 5), true).shape.type)
  expect(obstacleCollider({ x: 0, y: 0, z: 0, w: 3, h: 6, d: 3 }, true).shape.type)
    .not.toBe(obstacleCollider(solid(0, 0, 0, 3, 6, 3, 0.7), true).shape.type)
})

it('tells turned outlines apart where their bounds cross', () => {
  const a = solid(0, 0, 0, 2, 1, 20, Math.PI / 4), b = solid(4, 0, 4, 2, 1, 20, Math.PI / 4)
  expect(overlap(corners(a), corners(b))).toBe(false)
  expect(overlap(corners(a, 2), corners(b, 2))).toBe(true)
  expect(overlap(corners(a), corners(solid(0, 0, 0, 2, 1, 20, -Math.PI / 4)))).toBe(true)
  expect(covers(a, -6, 6)).toBe(true)
  expect(covers(a, 6, 6)).toBe(false)
  expect(covers(a, 1.1, 1.1, 1)).toBe(true)
})

it('turns the same way for readers that spin about the vertical axis', () => {
  const house = solid(10, 0, 20, 20, 3, 4, 0.6)
  const { w, d, yaw = 0 } = sides(house) as typeof house & { yaw?: number }
  for (const c of corners(house)) {
    // The way src/env/shade.ts finds its way into a box's own axes.
    const dx = c.x - house.x, dz = c.z - house.z
    const u = Math.cos(yaw) * dx - Math.sin(yaw) * dz, v = Math.sin(yaw) * dx + Math.cos(yaw) * dz
    expect(Math.abs(u)).toBeCloseTo(w / 2, 9)
    expect(Math.abs(v)).toBeCloseTo(d / 2, 9)
  }
  const square = solid(0, 0, 0, 4, 3, 6)
  expect(sides(square)).toBe(square)
})
