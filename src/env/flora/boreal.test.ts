import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, apron, bank, random, stripDistance, strips } from '../../land'
import { SkyClock } from '../../sky/clock'
import { groundModels, species } from '../boughs'
import { tile, tuft } from './atlas'
import { capacity, groundPlots } from './cover'
import { plant } from './groundGroups'
import { stemHeight, stemMatrix } from './standForm'

it('keeps the same rooted lean and height when tree cards give way to branches', () => {
  const angle = 1.3
  for (const id of [species.white.start, species.black.start, species.poplar.start]) {
    const low = stemHeight(30, id, angle, 12)
    const high = stemHeight(365, id, angle, 12)
    const spruce = id !== species.poplar.start
    if (spruce) expect(high).toBeLessThan(low * 0.75)
    else expect(high).toBe(low)
    const y = spruce ? 365 : 30
    const far = stemMatrix(new T.Matrix4(), 17, y, 29, high, 4, id, angle, false)
    const near = stemMatrix(new T.Matrix4(), 17, y, 29, high, 4, id, angle, true)
    const top = new T.Vector3(0, 1, 0).applyMatrix4(far)
    expect(top).toEqual(new T.Vector3(0, 1, 0).applyMatrix4(near))
    expect(top.y).toBeCloseTo(y + high)
    expect(Math.hypot(top.x - 17, top.z - 29)).toBeGreaterThan(spruce ? 1.4 : 0.5)
    for (const matrix of [near, far])
      expect(new T.Vector3().applyMatrix4(matrix)).toEqual(new T.Vector3(17, y, 29))
  }
})

it('keeps both sides of a woodland grass tuft lit under the afternoon sun', () => {
  const { cover } = groundModels()
  const { sun } = new SkyClock(37.85)
  // The widest angular spread occurs on the least stretched coarse sprays.
  const basis = new T.Matrix3().getNormalMatrix(new T.Matrix4().makeScale(1.7, 1, 1.7))
  for (const id of [plant.grass, plant.sedge, plant.blades]) {
    const { normal, uv } = cover[id].attributes
    let cards = 0
    for (let i = 0; i < normal.count; i++) {
      // The individual bent blades use a different atlas row.
      if (uv.getY(i) > 0.5) continue
      const n = new T.Vector3().fromBufferAttribute(normal, i).applyNormalMatrix(basis)
      const overhead = sun.y * n.y
      const lateral = Math.hypot(sun.x, sun.z) * Math.hypot(n.x, n.z)
      // Bound the light for any random rotation of the tuft.
      expect(overhead - lateral).toBeGreaterThan((overhead + lateral) * 0.5)
      cards++
    }
    expect(cards).toBeGreaterThan(0)
  }
})

it('breaks up the close grass contact line without thinning distant tips', () => {
  function footprint(view: 'plot' | 'close') {
    const roots = new Set<number>(), tips: number[] = []
    let start = 0
    const pen = {
      beginPath() {}, fill() {},
      moveTo(x: number, _y: number) { start = x },
      quadraticCurveTo(_cx: number, _cy: number, x: number, y: number) {
        if (y !== 512) tips.push(x, y)
        else for (let i = Math.round(start); i < Math.round(x); i++) roots.add(i)
      },
    }
    tuft(pen as CanvasRenderingContext2D, random(656 + tile.grass), false, view)
    return { width: roots.size, tips }
  }
  const close = footprint('close'), distant = footprint('plot')
  expect(close.width).toBeGreaterThan(distant.width * 0.3)
  expect(close.width).toBeLessThan(distant.width * 0.7)
  expect(close.tips).toEqual(distant.tips)
})

it('fills the ramp verge and lake margin within their original triangle budgets', () => {
  const { cover, log } = groundModels()
  const mat = new T.MeshBasicMaterial()
  const batch = (g: T.BufferGeometry) => new T.InstancedMesh(g, mat, capacity)
  const plants = cover.map(batch), logs = batch(log)
  const alder = batch(cover[0]), willow = batch(cover[0])
  const meshes = [...plants, logs, alder, willow]
  const scatter = groundPlots(altitude, plants, logs, alder, willow)
  // Budgets sampled on b113962. Reserve the full 310 triangle cap for
  // each river shrub without creating the canvas-based tree atlas in Node.
  for (const [x, z, budget] of [[20, 8, 10906], [-11016, -4670, 42310]]) {
    for (const mesh of meshes) mesh.count = 0
    scatter(new T.Vector3(x, altitude(x, z) + 1.7, z))
    const triangles = meshes.reduce((sum, m) =>
      sum + m.count * (m === alder || m === willow ? 310 : m.geometry.index!.count / 3), 0)
    expect(triangles).toBeLessThanOrEqual(budget)
    if (x === 20) expect(plants[plant.fireweed].count).toBeGreaterThan(20)
    else expect(plants[plant.sedge].count).toBeGreaterThan(50)
    const matrix = new T.Matrix4()
    for (const mesh of meshes) for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix)
      for (const along of mesh === logs ? [-0.5, -0.25, 0, 0.25, 0.5] : [0]) {
        const p = new T.Vector3(along, 0, 0).applyMatrix4(matrix)
        if (apron(p.x, p.z) < 3 || bank(p.x, p.z) < 4 ||
          strips.some(s => stripDistance(s, p.x, p.z) < (s.surface === 'sand' ? 55 : 5)))
          throw Error(`Protected site at ${p.x}, ${p.z}`)
      }
    }
  }
})
