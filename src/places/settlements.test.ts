import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, approach, strips } from '../land'
import { seasonModifiers, seasons, type SeasonName } from '../wilderness/seasons'
import { contact } from '../wilderness/water'
import type { Obstacle } from '../world'
import { hangar, type Flue } from './buildings'
import { hangarWall } from './cladding'
import { hangarBay } from './hangar'
import { camp, markers } from './destinations'
import { finish } from './materials'
import { supplies } from './settlements'
import { corners, overlap } from './solid'
import { Yard } from './yard'

function overlaps(a: Obstacle, b: Obstacle) {
  return Math.min(a.y + a.h - b.y, b.y + b.h - a.y) > 1e-7 && overlap(corners(a), corners(b))
}

function batches(shell: Yard, near: Yard) {
  const root = new T.Group(), material = new T.MeshStandardMaterial()
  shell.shade(root, { ground: material, pools: material }, near)
  shell.bake(root, material, material, true)
  near.bake(root, material, material, false)
  let windows = 0
  for (const mesh of root.children as T.Mesh[]) {
    const geo = mesh.geometry
    for (const attr of Object.values(geo.attributes)) expect(attr.array.every(Number.isFinite)).toBe(true)
    if (mesh instanceof T.InstancedMesh) expect(mesh.instanceMatrix.array.every(Number.isFinite)).toBe(true)
    if (mesh.castShadow && geo.attributes.finishId)
      for (const id of geo.attributes.finishId.array)
        if (id === finish.curtain || id === finish.bayGlass) windows++
    geo.dispose()
  }
  material.dispose()
  return { draws: root.children.length, windows }
}

it('keeps the hangar including contact shadows at five batches, and one more for its lamplight after dark', () => {
  const shell = new Yard(strips[0], []), near = new Yard(shell.s, shell.obstacles)
  hangar(shell, near)
  expect(batches(shell, near).draws).toBe(6)
})

it('bends two upward-facing tire marks around a turn without changing the axle width', () => {
  const root = new T.Group(), material = new T.MeshBasicMaterial()
  const shell = new Yard(strips[0], []), near = new Yard(shell.s, shell.obstacles)
  const path = new T.QuadraticBezierCurve(new T.Vector2(-19, 208), new T.Vector2(-19, 186), new T.Vector2(-7, 186))
  shell.tracks(path, .862, .66)
  shell.shade(root, { ground: material, pools: material }, near)
  expect(root.children).toHaveLength(1)
  expect(shell.obstacles).toHaveLength(0)
  const mesh = root.children[0] as T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  const { position, color } = mesh.geometry.attributes
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3()
  const indices = mesh.geometry.index!
  for (let i = 0; i < indices.count; i += 3) {
    a.fromBufferAttribute(position, indices.getX(i))
    b.fromBufferAttribute(position, indices.getX(i + 1)).sub(a)
    c.fromBufferAttribute(position, indices.getX(i + 2)).sub(a)
    if (b.cross(c).y <= 0) throw Error('Reversed tire patch')
  }
  const half = position.count / 2
  for (let i = 2; i < half; i += 5) {
    a.fromBufferAttribute(position, i)
    b.fromBufferAttribute(position, i + half)
    expect(a.distanceTo(b)).toBeCloseTo(1.724, 4)
    expect(color.getW(i - 2) + color.getW(i + 2)).toBe(0)
  }
  mesh.geometry.dispose()
  material.dispose()
})

it('forms the tin at sheet scale and registers the crests to the atlas from either end', () => {
  const shell = new Yard(strips[0], []), near = new Yard(shell.s, shell.obstacles)
  hangarWall(shell, near, 0, 0, 0, 19, 6.48)
  const root = new T.Group(), m = new T.MeshBasicMaterial()
  shell.bake(root, m, m, true)
  const ray = new T.Raycaster(new T.Vector3(0, 2, 1), new T.Vector3(0, 0, -1))
  const pitch = 19 / (24 * 7)
  for (const rib of [0, 1, 6, 7, 73, 166, 167]) {
    ray.ray.origin.x = -9.5 + (rib + 0.5) * pitch
    const hit = ray.intersectObject(root)[0]
    expect(hit.point.z).toBeCloseTo(0.014, 5)
    expect((hit.uv!.x * 6 * 32) % 1).toBeCloseTo(0.5, 4)
    ray.ray.origin.x += pitch * 0.49
    expect(ray.intersectObject(root)[0].point.z).toBeLessThan(0.001)
  }
  ray.ray.origin.set(0.129, 2, -1)
  ray.ray.direction.z = 1
  expect(ray.intersectObject(root)[0].point.z).toBeCloseTo(-0.2, 5)
  for (const mesh of root.children as T.Mesh[]) mesh.geometry.dispose()
  m.dispose()
})

it('keeps the full sliding door opening clear of the trim and hardware', () => {
  const shell = new Yard(strips[0], []), near = new Yard(shell.s, shell.obstacles)
  hangar(shell, near)
  const root = new T.Group(), m = new T.MeshBasicMaterial()
  shell.bake(root, m, m, true)
  near.bake(root, m, m, false)
  const { x, z, width, doorWidth } = hangarBay
  const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(-1, 0, 0), 0, 1.25)
  for (const side of [-1, 1]) {
    for (const y of [0.17, 0.45, 1.28, 3.48, 4.5, 6.1]) {
      ray.ray.origin.set(x + width / 2 + 1, y, z + side * (doorWidth / 2 - 0.005))
      expect(ray.intersectObject(root)).toHaveLength(0)
      ray.ray.origin.z += side * 0.01
      expect(ray.intersectObject(root).length).toBeGreaterThan(0)
    }
  }
  for (const mesh of root.children as T.Mesh[]) mesh.geometry.dispose()
  m.dispose()
})

it('preserves authored solids without silent subtraction so overlaps are caught', () => {
  const yard = new Yard(strips[0], [])
  yard.solid(0, 0, 2, 2, 2, 1)
  yard.solid(0, 0, 2, 2, 2, 1)
  expect(yard.obstacles).toHaveLength(2)
  expect(overlaps(yard.obstacles[0], yard.obstacles[1])).toBe(true)
})

it.each(strips)('$name keeps the runway, extended centreline and both thresholds clear', s => {
  const shell = new Yard(s, []), near = new Yard(s, shell.obstacles), smoke: Flue[] = []
  markers(shell)
  const afterMarkers = shell.obstacles.length
  const supplyProbe = new Yard(s, [])
  supplies(supplyProbe, new Yard(s, supplyProbe.obstacles))
  const supplyCount = supplyProbe.obstacles.length
  camp(shell, near, smoke)
  for (const a of shell.obstacles) {
    const reach = (u: number, v: number) => {
      const t = corners(a).map(p => (p.x - s.x) * u + (p.z - s.z) * v)
      return Math.max(Math.min(...t), -Math.max(...t))
    }
    const across = reach(s.cos, s.sin), along = reach(-s.sin, s.cos)
    expect(across).toBeGreaterThan(s.width / 2)
    expect(along < s.length / 2 || across > 62).toBe(true)
  }
  const supplySolids = shell.obstacles.slice(afterMarkers, afterMarkers + supplyCount)
  const existingSolids = [
    ...shell.obstacles.slice(0, afterMarkers),
    ...shell.obstacles.slice(afterMarkers + supplyCount),
  ]
  for (const a of supplySolids)
    expect(existingSolids.filter(b => overlaps(a, b)), JSON.stringify(a)).toEqual([])
  const { draws, windows } = batches(shell, near)
  // Wherever there is a lamp its light is one more, after dark.
  expect(draws).toBeLessThanOrEqual(s.type === 'glacier' ? 4 : 6)
  // One points draw per smoking settlement, regardless of stove count.
  expect(smoke.length > 0).toBe(['village', 'lodge', 'homestead'].includes(s.type))
  if (['base', 'village', 'lodge', 'homestead'].includes(s.type)) expect(windows).toBeGreaterThan(0)
})

it.each(strips.slice(1))('$name keeps the entire new supply yard and jetty outside the approach reserve', s => {
  const shell = new Yard(s, []), near = new Yard(s, shell.obstacles)
  supplies(shell, near)
  expect(shell.obstacles.length).toBeGreaterThan(0)
  for (const o of shell.obstacles)
    expect(approach(o.x, o.z, Math.hypot(o.w, o.d) / 2)).toBe(false)
  const piles = shell.obstacles.filter(o => o.y < 0 && o.h > 1)
  // Only a field within reach of the sea has a jetty.
  if (['outpost', 'sandbar', 'beach'].includes(s.type) && piles.length) {
    expect(piles.length).toBeGreaterThanOrEqual(2)
    for (const o of piles) expect(o.y).toBeLessThan(altitude(o.x, o.z))
    const deck = shell.obstacles.filter(o => Math.abs(o.h - 0.37) < 0.01)
    expect(deck.length).toBeGreaterThan(0)
    const seasonNames = Object.keys(seasons) as SeasonName[]
    for (const name of seasonNames) {
      const mod = seasonModifiers(name)
      for (const o of deck) {
        const waterTop = contact(o.x, o.z, mod, altitude(o.x, o.z)).top
        expect(o.y + o.h, `${s.name} dock submerged in ${name}`).toBeGreaterThan(waterTop + 0.25)
      }
    }
  }
  const root = new T.Group(), m = new T.MeshStandardMaterial()
  shell.bake(root, m, m, true)
  near.bake(root, m, m, false)
  // Check visible overhangs too. At Otter Bar the dock and shed are
  // on opposite sides, so a single enclosing box spans the runway.
  for (const mesh of root.children as T.Mesh[]) {
    const geo = mesh.geometry
    if (mesh instanceof T.InstancedMesh) {
      const transform = new T.Matrix4()
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, transform)
        const bounds = new T.Box3(new T.Vector3(-.5, -.5, -.5), new T.Vector3(.5, .5, .5)).applyMatrix4(transform)
        expect(bounds.max.x < -62 || bounds.min.x > 62).toBe(true)
      }
    } else {
      const { position, normal } = geo.attributes
      const index = geo.index!
      const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), n = new T.Vector3()
      let across = Infinity, facing = 1, minAreaSq = Infinity
      for (let i = 0; i < position.count; i++) across = Math.min(across, Math.abs(position.getX(i)))
      expect(across).toBeGreaterThan(62)
      for (let i = 0; i < index.count; i += 3) {
        const j = index.getX(i)
        a.fromBufferAttribute(position, j)
        b.fromBufferAttribute(position, index.getX(i + 1)).sub(a)
        c.fromBufferAttribute(position, index.getX(i + 2)).sub(a)
        const cross = b.cross(c)
        minAreaSq = Math.min(minAreaSq, cross.lengthSq())
        facing = Math.min(facing, cross.normalize().dot(n.fromBufferAttribute(normal, j)))
      }
      expect(minAreaSq).toBeGreaterThan(1e-12)
      expect(facing).toBeGreaterThan(0)
    }
    geo.dispose()
  }
  m.dispose()
})
