import { describe, expect, it } from 'vitest'
import {
  Quaternion,
  Vector3,
  Scene,
  Texture,
  Mesh,
  MeshLambertMaterial,
  PerspectiveCamera,
  type BufferGeometry,
  type ShaderMaterial,
} from 'three'
import { weather } from '../src/env/weather'
import { glacialRiver } from '../src/env/river'
import {
  altitude,
  approach,
  bank,
  localPoint,
  runway,
  strips,
  worldBounds,
} from '../src/land'
import { inland, runoff } from '../src/worldsim'
import { lake, nearest, stream } from './spots'
import { patch } from '../src/env/tiles'
import { collisions } from '../src/collision'
import type { Obstacles } from '../src/world'

describe.each(strips)('$name', (s) => {
  it('has a level, dry landing roll, with rough ground beyond both edges', () => {
    let error = 0
    for (let along = -s.length / 2; along <= s.length / 2; along += 2) {
      for (const across of [-s.width / 2, -5.6, 0, 5.6, s.width / 2]) {
        const { x, z } = localPoint(s, across, along)
        error = Math.max(error, Math.abs(altitude(x, z) - s.y))
      }
    }
    expect(error).toBeLessThan(1e-6)
    expect(s.y).toBeGreaterThan(0)
    expect(s.length).toBeGreaterThanOrEqual(280)
    for (const side of [-1, 1]) {
      const on = localPoint(s, side * (s.width / 2 - 0.1), s.length * 0.42)
      const off = localPoint(s, side * (s.width / 2 + 0.1), s.length * 0.42)
      expect(runway(on.x, on.z)).toBe(s)
      expect(runway(off.x, off.z)).toBeUndefined()
    }
  })
  it('keeps a clear final inside the flight area on the published heading', () => {
    let obstruction = -Infinity
    for (let d = 0; d <= 750; d += 5) {
      for (const across of [-6, 0, 6]) {
        const { x, z } = localPoint(s, across, d + s.length / 2)
        if (d < 430 && !approach(x, z)) throw new Error('unprotected approach')
        if (
          x < worldBounds.minX ||
          x > worldBounds.maxX ||
          z < worldBounds.minZ ||
          z > worldBounds.maxZ
        )
          throw new Error('unreachable')
        obstruction = Math.max(obstruction, altitude(x, z) - s.y - 0.075 * d)
      }
    }
    expect(obstruction).toBeLessThan(1)
  })
  it('renders the same ground height and surface on short final', () => {
    const tile = patch(Math.floor(s.x / 32) * 32, Math.floor(s.z / 32) * 32, 32)
    const pos = tile.getAttribute('position'),
      pad = tile.getAttribute('airfield')
    for (let i = 0; i < 17 * 17; i++) {
      expect(pos.getY(i)).toBeCloseTo(altitude(pos.getX(i), pos.getZ(i)), 3)
      expect(pad.getZ(i)).toBe(s.width / 2)
    }
    tile.dispose()
  })
})
it('runs its rivers downhill to the sea and leaves room to alight on Loon Lake', () => {
  let { x, z } = stream(6000), wet = 0
  const level = () => altitude(x, z) + inland(x, z)
  const top = level()
  for (let k = 0; k < 4000 && bank(x, z) > 0; k++) {
    const way = runoff(x, z, true)!
    if (inland(x, z) > 0) wet++
    x += 5 * Math.cos(way.angle)
    z += 5 * Math.sin(way.angle)
  }
  expect(level()).toBeLessThan(top)
  expect(wet).toBeGreaterThan(100)
  const lodge = strips.find(s => s.type === 'lodge')!
  const water = lake(1, lodge)
  expect(Math.hypot(water.x - lodge.x, water.z - lodge.z)).toBeLessThan(1500)
})
it('tests streamed trunks against the wing independently of the walking player', async () => {
  const obstacles: Obstacles = []
  obstacles.nearby = (_, test) => test({ x: 5, y: 0, z: 0, w: 1, d: 1, h: 10 })
  const c = await collisions(obstacles)
  const p = new Vector3(0, 2, 0)
  expect(c.blocked(p)).toBe(false)
  expect(c.hits(p, new Quaternion())).toBe(true)
  expect(c.blocked(p.set(5, 2, 0))).toBe(true)
  expect(c.hits(p.set(0, 14, 0), new Quaternion())).toBe(false)
  c.dispose()
})

it('keeps fine and coarse tile edges coincident and hangs a skirt below the boundary', () => {
  const fine = patch(-512, -4096, 256)
  const coarse = patch(-256, -4096, 512)
  const a = fine.getAttribute('position'),
    b = coarse.getAttribute('position')
  for (let i = 0; i <= 8; i++) {
    const k = 2 * i * 17 + 16
    expect(a.getX(k)).toEqual(b.getX(i * 17))
    expect(a.getY(k)).toEqual(b.getY(i * 17))
    expect(a.getZ(k)).toEqual(b.getZ(i * 17))
    expect(a.getY(17 * 17 + 16 + i * 2)).toBeLessThan(a.getY(k))
  }
  fine.dispose()
  coarse.dispose()
})

it('bakes the plot density into distant ground and leaves a clear flight line', () => {
  const tile = patch(-512, -1024, 1024)
  const p = tile.getAttribute('position'),
    b = tile.getAttribute('biome')
  let open = 0,
    dense = 0
  for (let i = 0; i < 17 * 17; i++) {
    if (approach(p.getX(i), p.getZ(i))) {
      expect(b.getZ(i)).toBe(0)
      open++
    } else if (b.getZ(i) > 0.48) dense++
  }
  expect(open).toBeGreaterThan(0)
  expect(dense).toBeGreaterThan(0)
  tile.dispose()
})

it('presents complete wet tiles to weather without a nested scene event', () => {
  const scene = new Scene()
  const field = new Texture()
  const sun = weather(scene, field)
  const water = glacialRiver(scene, field, altitude, false)
  const shore = nearest((x, z) => bank(x, z) < 0, 256)
  const tile = new Mesh(patch(shore.x, shore.z, 256), new MeshLambertMaterial())
  water.attach(tile)
  sun.system.update(new PerspectiveCamera())
  scene.add(tile)
  const surface = tile.children[0] as Mesh<BufferGeometry, ShaderMaterial>
  expect(surface.material.customProgramCacheKey()).toContain('mist-water')
  expect(tile.material.customProgramCacheKey()).toContain('wet-land')
  expect(tile.children).toHaveLength(1)
  tile.geometry.dispose()
  surface.material.dispose()
  tile.material.dispose()
  field.dispose()
})
