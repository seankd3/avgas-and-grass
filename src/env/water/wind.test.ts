import * as T from 'three'
import { expect, it } from 'vitest'
import { bank } from '../../land'
import { sea } from '../../../tests/spots'
import { Atmosphere } from '../../weather/atmosphere'
import { surfaceNoise } from '../weather'
import { hydraulics } from './hydraulics'
import { fragmentShader, vertexShader } from './shader'
import { waterWind } from './wind'
import { crestSpray } from './spray'

it('breaks up phase-locked highlights across the diagonal reaches below the bench and canopy', () => {
  // Evaluate the same offsets used by the river, against its seeded height field.
  function bend(name: string) {
    const [, args, body] = hydraulics.match(new RegExp('float ' + name + '\\(([^)]*)\\)\\{([^}]+)\\}'))!
    return new Function(...args.replaceAll('float ', '').split(','), 'const {sin}=Math;' + body)
  }
  const ribbon = bend('ribbonBend'), crest = bend('crestBend')
  const field = surfaceNoise()
  const { width } = field.image
  const data = field.image.data as Uint8Array
  const height = (x: number, z: number, period: number) => {
    const index = (v: number) => Math.floor(v * width / period) & (width - 1)
    return data[(index(z) * width + index(x)) * 4 + 2] / 255
  }
  // Fraction of power left at an exact tile harmonic. A rigid tile
  // has unit power, even if its origin is displaced by a constant.
  function coherentPower(shifts: number[], frequency: number) {
    let c = 0, s = 0
    for (const shift of shifts) {
      const phase = 2 * Math.PI * frequency * shift
      c += Math.cos(phase)
      s += Math.sin(phase)
    }
    return (c * c + s * s) / shifts.length ** 2
  }
  for (const [cx, cz] of [[294, -84], [242, -192]]) {
    const cross: number[] = [], along: number[] = []
    for (let u = -45; u < 45; u++) for (let v = -45; v < 45; v++) {
      const x = cx + (u + v) * Math.SQRT1_2, z = cz + (u - v) * Math.SQRT1_2
      const reach = height(x, z, 156)
      cross.push(ribbon(x, z, reach, height(x, z, 61)))
      along.push(crest(x, z, reach))
    }
    // The low-flight peaks match these harmonics of the two texture scales.
    expect(coherentPower(cross, 2 * .089)).toBeLessThan(.1)
    expect(coherentPower(cross, 3 * .089)).toBeLessThan(.1)
    expect(coherentPower(along, 4 * .031)).toBeLessThan(.1)
  }
  field.dispose()
  expect(fragmentShader).toContain('along(p,axis)+vec2(bend,0.)')
  for (const shader of [fragmentShader, vertexShader]) expect(shader).toContain('along(p,axis)+bend')
})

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
  const eye = new T.Vector3(sea().x, 1.7, sea().z)
  update(eye, false)
  expect(spray.visible).toBe(false)
  update(eye, true)
  expect(spray.visible).toBe(true)
  const { instanceCount, attributes } = spray.geometry
  expect(instanceCount).toBeGreaterThan(0)
  expect(instanceCount).toBeLessThanOrEqual(attributes.source.count)
  for (let i = 0; i < instanceCount; i++) {
    expect(bank(attributes.source.getX(i), attributes.source.getY(i))).toBeLessThan(0)
  }
  eye.y = 304.8
  update(eye, true)
  expect(spray.visible).toBe(false)
})

it('shares the wind instance budget with active, unfrozen hydraulic crests and follows stage', () => {
  const scene = new T.Scene()
  const water = new T.ShaderMaterial({
    uniforms: { freeze: { value: false }, stageM: { value: 0 }, discharge: { value: 1 } },
  })
  const update = crestSpray(scene, water)
  const spray = scene.children[0] as T.Mesh<T.InstancedBufferGeometry>
  const { source, rapid } = spray.geometry.attributes
  const eye = new T.Vector3(0, 102, 0)
  const n = 200
  const arrays = {
    position: new Float32Array(n * 3),
    flow: new Float32Array(n * 4),
    lane: new Float32Array(n * 2),
    response: new Float32Array(n * 2).fill(1),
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
  water.uniforms.stageM.value = .85
  update(eye, false)
  expect(source.getZ(0)).toBeCloseTo(100.85)
  expect(rapid.getZ(0)).toBeCloseTo(1.45)
  // Low autumn stage that dries out rapid vertices must reject them instead of emitting negative-depth spray.
  water.uniforms.stageM.value = -0.65
  update(eye, false)
  expect(spray.visible).toBe(false)
  expect(spray.geometry.instanceCount).toBe(0)
  water.uniforms.stageM.value = 0
  water.uniforms.discharge.value = .4
  update(eye, false)
  expect(spray.visible).toBe(false)
  water.uniforms.discharge.value = 1
  water.uniforms.freeze.value = true
  arrays.response.fill(-1)
  update(eye, false)
  expect(spray.visible).toBe(false)
  arrays.response.fill(1)
  update.track(handle, false)
  update.track(handle, true)
  update(eye, false)
  expect(spray.visible).toBe(true)
  update.track(handle, false)
  update(eye, false)
  expect(spray.visible).toBe(false)
  update.dispose()
  water.dispose()
})
