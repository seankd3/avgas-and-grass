import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, approach, strips } from '../land'
import { seasonModifiers, seasons, type SeasonName } from '../wilderness/seasons'
import { contact } from '../wilderness/water'
import type { Obstacle } from '../world'
import { hangar, type Flue } from './buildings'
import { camp, markers } from './destinations'
import { finish } from './materials'
import { supplies } from './settlements'
import { Yard } from './yard'

function overlaps(a: Obstacle, b: Obstacle) {
  return Math.min(
    (a.w + b.w) / 2 - Math.abs(a.x - b.x),
    (a.d + b.d) / 2 - Math.abs(a.z - b.z),
    a.y + a.h - b.y, b.y + b.h - a.y,
  ) > 1e-7
}

function batches(shell: Yard, near: Yard) {
  const root = new T.Group(), material = new T.MeshStandardMaterial(), field = new T.Texture()
  shell.shade(root, field, near)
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
    if (mesh.material instanceof T.MeshBasicMaterial) mesh.material.dispose()
  }
  field.dispose()
  material.dispose()
  return { draws: root.children.length, windows }
}

it('keeps part rotations and packed finishes aligned across instanced trim', () => {
  const yard = new Yard(strips[0], [])
  const panel = new T.PlaneGeometry()
  panel.setAttribute('color', new T.BufferAttribute(new Float32Array(4 * 3), 3))
  yard.shape(0x8732ff, panel, 1, 0, 0, finish.ply)
  const box = yard.box(0x222222, 3, 4, 5, 1, 2, 3)
  const reference = new T.Object3D()
  reference.position.set(3, 4, 5)
  reference.scale.set(1, 2, 3)
  for (const part of [box, reference]) {
    part.quaternion.setFromAxisAngle(new T.Vector3(1, 0, 0), 0.43)
    part.rotation.y = -0.67
  }
  reference.updateMatrix()
  yard.shape(0x37781f, new T.PlaneGeometry(1, 1, 2), 2, 0, 0, finish.roof)

  const root = new T.Group(), material = new T.MeshStandardMaterial()
  yard.bake(root, material, material, false)
  const [trim, panels] = root.children as [T.InstancedMesh, T.Mesh]
  expect(trim.instanceMatrix.array).toEqual(new Float32Array(reference.matrix.elements))
  const { color, finishId } = panels.geometry.attributes
  expect(color.normalized).toBe(true)
  expect(color.count).toBe(10)
  const expected = new T.BufferAttribute(new Uint8Array(30), 3, true)
  for (let i = 0; i < 10; i++) {
    const tint = new T.Color(i < 4 ? 0x8732ff : 0x37781f)
    expected.setXYZ(i, tint.r, tint.g, tint.b)
    expect(finishId.getX(i)).toBe(i < 4 ? finish.ply : finish.roof)
  }
  expect(color.array).toEqual(expected.array)
  trim.geometry.dispose()
  panels.geometry.dispose()
  material.dispose()
})

it('keeps the hangar including contact shadows at five batches', () => {
  const shell = new Yard(strips[0], []), near = new Yard(shell.s, shell.obstacles)
  hangar(shell, near)
  expect(batches(shell, near).draws).toBe(5)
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
    const dx = a.x - s.x, dz = a.z - s.z
    const across = Math.abs(dx * s.cos + dz * s.sin) - (Math.abs(s.cos) * a.w + Math.abs(s.sin) * a.d) / 2
    const along = Math.abs(dz * s.cos - dx * s.sin) - (Math.abs(s.cos) * a.d + Math.abs(s.sin) * a.w) / 2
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
  expect(draws).toBe(s.type === 'glacier' ? 4 : 5)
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
  if (['outpost', 'sandbar', 'beach'].includes(s.type)) {
    const piles = shell.obstacles.filter(o => o.y < 0 && o.h > 1)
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
