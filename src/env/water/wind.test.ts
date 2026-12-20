import * as T from 'three'
import { uniform } from 'three/tsl'
import { expect, it } from 'vitest'
import { bank, river } from '../../land'
import { Atmosphere } from '../../weather/atmosphere'
import { waterWind } from './wind'
import { crestSpray, type SprayParams } from './spray'

function sprayParams(overrides: Partial<{ freeze: number; stageM: number; discharge: number }> = {}): SprayParams {
  return {
    field: new T.Texture(),
    waves: new T.Texture(),
    windDrift: new T.Vector2(),
    windMean: new T.Vector2(14, 0),
    time: uniform(0),
    direct: uniform(1),
    stageM: uniform(overrides.stageM ?? 0),
    discharge: uniform(overrides.discharge ?? 1),
    freeze: uniform(overrides.freeze ?? 0),
  }
}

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
  const update = crestSpray(scene, sprayParams())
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

it('shares the wind instance budget with active, unfrozen hydraulic crests and follows stage', () => {
  const scene = new T.Scene()
  const params = sprayParams({ freeze: 0, stageM: 0, discharge: 1 })
  const update = crestSpray(scene, params)
  const spray = scene.children[0] as T.Mesh<T.InstancedBufferGeometry>
  const { source, rapid } = spray.geometry.attributes
  const eye = new T.Vector3(0, 102, 0)
  const n = 200
  const arrays = {
    position: new Float32Array(n * 3),
    flow: new Float32Array(n * 4),
    lane: new Float32Array(n * 2),
    response: new Float32Array(n).fill(1),
  }
  for (let i = 0; i < n; i++) {
    arrays.position.set([i % 16, 100, Math.floor(i / 16)], i * 3)
    arrays.flow.set([-2, 1, .6, .35], i * 4)
    arrays.lane.set([1001, 1.12], i * 2)
  }
  const handle = {
    sphere: new T.Sphere(eye, 24),
    chunk: { arrays, vertCount: n, vOffset: 0, visible: true },
  }
  update.track(handle, true)
  update(eye, false)
  expect(spray.visible).toBe(true)
  expect(source.count).toBe(1600)
  expect(spray.geometry.instanceCount).toBe(96)
  expect(rapid.getX(0)).toBe(-2)
  expect(rapid.getW(0)).toBeCloseTo(.12)
  params.stageM.value = .85
  update(eye, false)
  expect(source.getZ(0)).toBeCloseTo(100.85)
  expect(rapid.getZ(0)).toBeCloseTo(1.45)
  // Low autumn stage that dries out rapid vertices must reject them instead of emitting negative-depth spray.
  params.stageM.value = -0.65
  update(eye, false)
  expect(spray.visible).toBe(false)
  expect(spray.geometry.instanceCount).toBe(0)
  params.stageM.value = 0
  params.discharge.value = .4
  update(eye, false)
  expect(spray.visible).toBe(false)
  params.discharge.value = 1
  params.freeze.value = 1
  arrays.response.fill(-1)
  update(eye, false)
  expect(spray.visible).toBe(false)
  arrays.response.fill(1)
  params.freeze.value = 0
  update.track(handle, false)
  update.track(handle, true)
  update(eye, false)
  expect(spray.visible).toBe(true)
  update.track(handle, false)
  update(eye, false)
  expect(spray.visible).toBe(false)
  update.dispose()
})
