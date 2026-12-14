import * as T from 'three'
import { expect, it } from 'vitest'
import { awayLayout, homeLayout } from '../career/office'
import { placesFrom } from '../career/places'
import { collisions } from '../collision'
import { altitude, localPoint, strips } from '../land'
import type { Obstacles } from '../world'
import { camp, markers } from './destinations'
import { Yard } from './yard'

function settlement(i: number) {
  const obstacles: Obstacles = []
  const shell = new Yard(strips[i], obstacles),
    near = new Yard(strips[i], obstacles)
  markers(shell)
  camp(shell, near, [])
  return { shell, near, obstacles }
}

it('keeps the hangar bay open and its sliding doors, roof, truck and shed solid', async () => {
  const world = await collisions(settlement(0).obstacles)
  try {
    const blocked = (x: number, z: number, y = 1.68) => world.blocked(new T.Vector3(x, 8 + y, z))
    for (let x = -23; x >= -41; x--) expect(blocked(x, -4)).toBe(false)
    expect(blocked(-26.5, -8)).toBe(true)
    expect(blocked(-26.5, 0)).toBe(true)
    expect(blocked(-45.4, -4)).toBe(true)
    expect(blocked(-36, -4, 9)).toBe(true)
    expect(blocked(-36, -4, 5)).toBe(false)
    expect(blocked(-19, 18)).toBe(true)
    expect(blocked(-30, 15)).toBe(true)
  } finally {
    world.dispose()
  }
})

it('keeps every runway, career pad and fuel point clear after rotation', () => {
  const places = placesFrom(strips)
  for (const [i, s] of strips.entries()) {
    const { obstacles } = settlement(i)
    const layout = i ? awayLayout(places[i]) : homeLayout(places[i])
    const points = [layout.fuel, ...Array.from({ length: 12 }, (_, n) => layout.pad(n))]
    if (!i) points.push(homeLayout(places[i]).office)
    for (const o of obstacles) {
      expect([o.x, o.y, o.z, o.w, o.d, o.h].every(Number.isFinite)).toBe(true)
      expect(Math.min(o.w, o.d, o.h)).toBeGreaterThan(0)
      const across = (o.x - s.x) * s.cos + (o.z - s.z) * s.sin
      const radius = (Math.abs(s.cos) * o.w + Math.abs(s.sin) * o.d) / 2
      expect(Math.abs(across) - radius, s.name).toBeGreaterThan(s.width / 2)
      for (const p of points) {
        const gap = Math.max(Math.abs(o.x - p.x) - o.w / 2, Math.abs(o.z - p.z) - o.d / 2)
        expect(gap, s.name).toBeGreaterThan(0.31)
      }
    }
  }
})

it('puts the moorings on the lake and the clinic on its actual angled footprint', () => {
  const village = strips.findIndex((s) => s.type === 'village')
  const walls = settlement(village).obstacles
  const at = (x: number, z: number) => {
    const p = localPoint(strips[village], x, z)
    return walls.some((o) => Math.abs(o.x - p.x) < o.w / 2 && Math.abs(o.z - p.z) < o.d / 2)
  }
  expect(at(-27.55, -34.8)).toBe(true)
  expect(at(-26.8, -34.8)).toBe(false)
  const dock = settlement(strips.findIndex((s) => s.type === 'lodge')).obstacles.filter((o) => o.y < 1)
  expect(dock.length).toBeGreaterThan(4)
  expect(dock.some((o) => altitude(o.x, o.z) < -2)).toBe(true)
})

it('batches each settlement into two draws per detail level before effects', () => {
  const material = new T.MeshStandardMaterial()
  for (const [i, s] of strips.entries()) {
    const { shell, near } = settlement(i)
    for (const yard of [shell, near]) {
      const root = new T.Group()
      yard.bake(root, material, material, true)
      expect(root.children.length, s.name).toBeLessThanOrEqual(2)
      const bounds = new T.Box3().setFromObject(root)
      expect(bounds.isEmpty()).toBe(false)
      expect(bounds.max.y).toBeLessThan(16)
      for (const mesh of root.children) (mesh as T.Mesh).geometry.dispose()
    }
  }
  material.dispose()
})

it('closes both gable ends when looking up from within the hangar', () => {
  const root = new T.Group()
  const mat = new T.MeshBasicMaterial()
  settlement(0).shell.bake(root, mat, mat, true)
  for (const facing of [-1, 1]) {
    const ray = new T.Raycaster(new T.Vector3(-36, 7.4, 186), new T.Vector3(facing, 0, 0))
    expect(ray.intersectObject(root)[0]?.distance).toBeCloseTo(9.45, 1)
  }
  for (const mesh of root.children) (mesh as T.Mesh).geometry.dispose()
  mat.dispose()
})
