// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import * as T from 'three'
import { beforeAll, expect, it } from 'vitest'
import { collisions } from '../../collision'
import { altitude, bank } from '../../land'
import type { Obstacles } from '../../world'
import { inland, loadRegion } from '../../worldsim'
import { groundModels } from '../boughs'
import { groundBatch } from '../groundBatch'
import { streamStands } from '../stands'
import { capacity, groundPlots } from './cover'
import { plant } from './groundGroups'

beforeAll(() => loadRegion(async (r, c) => gunzipSync(await readFile(`public/worldsim/${r}-${c}.bin`))))

it('strikes the leaning spruce with the left wing above a clear approach at its root', async () => {
  const obstacles: Obstacles = []
  const cards = new T.PlaneGeometry(), far = new T.MeshBasicMaterial()
  const stands = streamStands(new T.Scene(), obstacles, cards, far, [])
  const p = new T.Vector3(11924.014, 318.890, -4774.649), q = new T.Quaternion()
  stands.update(p)
  const collision = await collisions(obstacles, [{ x: 0, y: 0, z: 0, w: 2, d: 2, h: 2 }])
  try {
    expect(collision.hits(p, q)).toBe(true)
    expect(collision.struck(p, q)).toBe('left')
    // The wing still clips the upper stem when the root lies beyond
    // the original nine-metre search around the wing centre.
    expect(collision.hits(new T.Vector3(11925.8, 321, p.z), q)).toBe(true)
    expect(collision.hits(p.clone().setY(310), q)).toBe(false)
    expect(collision.blocked(new T.Vector3(0, 1, 0))).toBe(true)
  } finally {
    collision.dispose()
    cards.dispose()
    far.dispose()
  }
})

it('keeps both shrub fans dry around the offset shoot at (13339.256, -13983.971)', () => {
  expect(inland(13339.256, -13983.971)).toBeGreaterThan(0)
  const batch = groundBatch(13312, -14080, 128)!
  const p = batch.getAttribute('position'), uv = batch.getAttribute('uv')
  let vertices = 0, wet = 0
  for (let i = 0; i < p.count; i++) {
    if (uv.getX(i) <= 0) continue
    vertices++
    if (inland(p.getX(i), p.getZ(i)) || bank(p.getX(i), p.getZ(i)) <= 0) wet++
  }
  expect(vertices).toBeGreaterThan(0)
  expect(vertices % 8).toBe(0)
  expect(wet).toBe(0)
  batch.dispose()
})

it('opens the riverbank shrubs into two crowns with visible area from above', () => {
  const batch = groundBatch(128, -256, 128)!
  const { position: p, uv } = batch.attributes
  const at = (i: number) => new T.Vector2(p.getX(i), p.getZ(i))
  let shrubs = 0
  for (let i = 0; i < p.count; i++) {
    if (uv.getX(i) < .5) continue
    const lean = (j: number) => {
      const base = at(j).lerp(at(j + 1), .5)
      const tip = at(j + 2).lerp(at(j + 3), .5)
      const width = at(j + 2).sub(at(j + 3))
      const offset = tip.sub(base)
      // Movement along the width of a vertical plane leaves a line
      // when seen from overhead. Require a transverse displacement.
      expect(Math.abs(offset.cross(width))).toBeGreaterThan(.2 * width.lengthSq())
      return offset
    }
    expect(lean(i).dot(lean(i + 4))).toBeLessThan(0)
    i += 7
    shrubs++
  }
  expect(shrubs).toBeGreaterThan(20)
  batch.dispose()
})

it('keeps the Spruce Creek willow but drops the fan emerging through the erratic', () => {
  const g = groundBatch(128, -256, 128)!
  const { position: p, uv } = g.attributes
  const drawn = new Set(g.index!.array)
  let found = false
  for (let i = 0; i < p.count; i++) {
    if (uv.getX(i) < .5) continue
    const x = (p.getX(i) + p.getX(i + 1)) / 2
    const z = (p.getZ(i) + p.getZ(i + 1)) / 2
    if (Math.hypot(x - 157.918, z + 239.392) < .01) {
      found = true
      expect(drawn.has(i)).toBe(false)
      expect(drawn.has(i + 4)).toBe(true)
    }
    i += 7
  }
  expect(found).toBe(true)
  g.dispose()
})

it('rejects a dry sedge root that packs into the stream in Float32', () => {
  const x = 14445.45254789479, z = -20495.8268796131
  expect(inland(x, z)).toBe(0)
  expect(inland(Math.fround(x), Math.fround(z))).toBeCloseTo(0.00001755, 8)
  const { cover, log } = groundModels()
  const mat = new T.MeshBasicMaterial()
  const batch = (g: T.BufferGeometry) => new T.InstancedMesh(g, mat, capacity)
  const plants = cover.map(batch), logs = batch(log), alder = batch(cover[0]), willow = batch(cover[0])
  const meshes = [...plants, logs, alder, willow]
  for (const m of meshes) m.count = 0
  groundPlots(altitude, plants, logs, alder, willow)(new T.Vector3(x, altitude(x, z) + 1.7, z))
  const sedge = plants[plant.sedge]
  expect(sedge.count).toBeGreaterThan(0)
  for (let i = 0; i < sedge.count; i++) {
    const m = sedge.instanceMatrix.array
    expect(m[16 * i + 12] === Math.fround(x) && m[16 * i + 14] === Math.fround(z)).toBe(false)
  }
  const matrix = new T.Matrix4(), point = new T.Vector3()
  for (const mesh of meshes) for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix)
    const p = mesh.geometry.getAttribute('position')
    for (let j = -1; j < p.count; j++) {
      if (j < 0) point.setFromMatrixPosition(matrix)
      else point.fromBufferAttribute(p, j).applyMatrix4(matrix)
      const u = Math.fround(point.x), v = Math.fround(point.z)
      if (inland(u, v) || bank(u, v) <= 0) throw Error(`Wet plant at ${u}, ${v}`)
    }
  }
})
