import * as T from 'three'
import { expect, it } from 'vitest'
import { bank, river } from '../../land'
import { Atmosphere } from '../../weather/atmosphere'
import { waterWind } from './wind'
import { crestSpray } from './spray'

it('uses ten-metre wind across the lake and integrates drift through a reversal', () => {
  const wx = new Atmosphere()
  const sea = waterWind()
  const eye = new T.Vector3(-9000, 304.8, -4650)
  wx.set({ wx: 14, wz: -3, gust: 2 }, 0)
  sea.update(0, eye, wx)
  for (const i of [0, 4, 8]) {
    const offset = (i / 4 - 1) * 220
    const wind = wx.windAt(eye.x + offset, 10, eye.z + offset)
    expect(sea.wind[i].toArray()).toEqual([wind.x, wind.z])
  }
  eye.y = 1.7
  sea.update(.1, eye, wx)
  const drift = sea.uniforms.windDrift.value
  expect(drift.x).toBeCloseTo(.1 * sea.wind[4].x)
  const first = drift.clone()
  wx.set({ wx: -14, wz: 3, gust: 0 }, 0)
  sea.update(.1, eye, wx)
  expect(drift).toEqual(first)
  sea.update(.2, eye, wx)
  expect(drift.x).toBeLessThan(first.x)
})

it('keeps wind spray off the banks and culls it in light air or at altitude', () => {
  const scene = new T.Scene()
  const update = crestSpray(scene, new T.ShaderMaterial())
  const spray = scene.children[0] as T.Mesh<T.InstancedBufferGeometry>
  const eye = new T.Vector3(river(-800) + 50, 1.7, -800)
  update(eye, false)
  expect(spray.visible).toBe(false)
  update(eye, true)
  expect(spray.visible).toBe(true)
  const { instanceCount, attributes } = spray.geometry
  expect(instanceCount).toBeGreaterThan(0)
  expect(instanceCount).toBeLessThan(attributes.source.count)
  for (let i = 0; i < instanceCount; i++) {
    expect(bank(attributes.source.getX(i), attributes.source.getY(i))).toBeLessThan(0)
  }
  eye.y = 304.8
  update(eye, true)
  expect(spray.visible).toBe(false)
})
