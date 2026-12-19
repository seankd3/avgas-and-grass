import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, apron, bank, runway, stakedStrip, strips } from '../../land'
import { Atmosphere } from '../../weather/atmosphere'
import { baseline, seasonModifiers } from '../../wilderness/seasons'
import { sward } from './sward'

it('keeps a bounded wind-blown meadow planted across plot eviction, altitude and season changes', () => {
  const scene = new T.Scene(), shade = new T.Texture(), air = new Atmosphere()
  const update = sward(scene, shade, air)
  const mesh = scene.children[0] as T.Mesh<T.InstancedBufferGeometry, T.MeshLambertMaterial>
  const g = mesh.geometry
  const root = g.getAttribute('root') as T.InterleavedBufferAttribute
  const start = new T.Vector3(22, altitude(22, -180) + 1.65, -180)
  update(start, baseline)
  expect(mesh.visible).toBe(true)
  expect(g.instanceCount).toBeGreaterThan(100)
  expect(g.instanceCount).toBeLessThanOrEqual(root.count)
  const records = () => root.array.slice(0, g.instanceCount * root.data.stride)
  const original = records()
  for (let k = 0; k < g.instanceCount; ++k) {
    const x = root.getX(k), z = root.getZ(k)
    if (Math.hypot(x - 23, z + 179) > 11.8 + Math.SQRT2) throw Error('Submitted a fully collapsed root')
    if (runway(x,z) || apron(x,z) < 0 || bank(x,z) < 0) throw Error('Grass outside verge')
    const left = Math.floor(x / 2) * 2, top = Math.floor(z / 2) * 2
    const u = (x-left)/2, v = (z-top)/2
    const y = altitude(left,top)*(1-Math.max(u,v)) + altitude(left+2,top+2)*Math.min(u,v)
      + (u > v ? altitude(left+2,top) : altitude(left,top+2))*Math.abs(u-v)
    if (Math.abs(root.getY(k) + .008 - y) > .0001) throw Error('Root missed the terrain triangle')
  }
  const version = root.data.version
  update(start.clone().addScalar(.1), baseline)
  expect(root.data.version).toBe(version)
  update(new T.Vector3(-38, 10, 0), baseline)
  expect(mesh.visible).toBe(false)
  update(start, baseline)
  expect(records()).toEqual(original)
  update(start, seasonModifiers('winter'))
  expect(mesh.visible).toBe(false)
  update(start.clone().setY(900), baseline)
  expect(mesh.visible).toBe(false)
  update(start, seasonModifiers('summer'))
  expect(mesh.visible).toBe(true)
  expect(records()).toEqual(original)
  strips.push(stakedStrip('Test', 'grass', start.x, start.z, 300, 45, start.y - 1.65, 0))
  try {
    update(start, baseline)
    expect(mesh.visible).toBe(false)
    strips[strips.length - 1] = stakedStrip('Test', 'grass', 1700, 900, 300, 45, 12, 0)
    update(start, baseline)
    expect(records()).toEqual(original)
  } finally {
    strips.pop()
  }
  g.dispose()
  mesh.material.dispose()
  shade.dispose()
})
