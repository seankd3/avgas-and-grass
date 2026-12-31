import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, apron, bank, barren, stripDistance, strips } from '../../land'
import { groundModels, species } from '../boughs'
import { nearest } from '../../../tests/spots'
import { ecology } from '../../worldsim'
import { capacity, groundPlots } from './cover'
import { plant, wetSite } from './groundGroups'
import { stemHeight, stemMatrix } from './standForm'

it('keeps the same rooted lean and height when tree cards give way to branches', () => {
  const angle = 1.3
  for (const id of [species.white.start, species.black.start, species.poplar.start]) {
    const low = stemHeight(30, 29, id, angle, 12)
    const high = stemHeight(980, 29, id, angle, 12)
    const spruce = id !== species.poplar.start
    if (spruce) expect(high).toBeLessThan(low * 0.75)
    else expect(high).toBe(low)
    const y = spruce ? 980 : 30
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

it('fills the ramp verge and lake margin within their triangle budgets', () => {
  const { cover, log } = groundModels()
  const mat = new T.MeshBasicMaterial()
  const batch = (g: T.BufferGeometry) => new T.InstancedMesh(g, mat, capacity)
  const plants = cover.map(batch), logs = batch(log)
  const alder = batch(cover[0]), willow = batch(cover[0])
  const meshes = [...plants, logs, alder, willow]
  const scatter = groundPlots(altitude, plants, logs, alder, willow)
  // Cushions are rounded and logs are whole, which takes most of this. Reserve the full 340 triangle cap for
  // each river shrub without creating the canvas-based tree atlas in Node.
  // Open bog with soil enough to hold it.
  const pond = nearest((x, z) => {
    const site = ecology(x, z), y = altitude(x, z)
    return !!site && y > 0.7 && y < 300 && site.canopy < 0.3 && site.scree < 0.7 && wetSite(x, z, bank(x, z), site) && !barren(x, z) && bank(x, z) > 12
  }, 50)
  for (const [x, z, budget] of [[20, 8, 20000], [pond.x, pond.z, 60000]]) {
    for (const mesh of meshes) mesh.count = 0
    scatter(new T.Vector3(x, altitude(x, z) + 1.7, z))
    const triangles = meshes.reduce((sum, m) =>
      sum + m.count * (m === alder || m === willow ? 340 : m.geometry.index!.count / 3), 0)
    expect(triangles).toBeLessThanOrEqual(budget)
    if (x === 20) expect(plants[plant.fireweed].count).toBeGreaterThan(10)
    else expect(plants[plant.sedge].count).toBeGreaterThan(15)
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
