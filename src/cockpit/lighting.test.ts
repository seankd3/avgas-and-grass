import * as T from 'three'
import { expect, it } from 'vitest'
import { Atmosphere } from '../weather/atmosphere'
import { cabinLighting, transmission } from './lighting'

it('keeps the sky reflection on the clearcoat when cabin lighting replaces the tube enamel', () => {
  const glass = new T.MeshStandardMaterial({ envMap: new T.Texture() })
  const enamel = new T.MeshPhysicalMaterial({
    envMap: glass.envMap, map: new T.Texture(), normalMap: new T.Texture(),
    clearcoat: 0.32, clearcoatRoughness: 0.22,
  })
  const tube = new T.Mesh(undefined, enamel)
  cabinLighting(new T.Group().add(tube), glass)
  expect(tube.material).not.toBe(enamel)
  expect(tube.material.clearcoat).toBe(enamel.clearcoat)
  expect(tube.material.clearcoatRoughness).toBe(enamel.clearcoatRoughness)
  expect(tube.material.envMap).toBe(glass.envMap)
  expect(tube.material.normalMap).toBe(enamel.normalMap)
})

it('through frosted glazing the direct beam falls faster than diffuse skylight', () => {
  const weather = new Atmosphere()
  const clear = transmission(weather)
  expect(clear.cold).toBe(0)
  for (const layer of ['icing', 'film', 'slush', 'condensation'] as const) {
    weather[layer] = 1
    const wet = transmission(weather)
    expect(wet.direct / clear.direct).toBeLessThan(wet.diffuse)
    expect(wet.diffuse).toBeLessThan(clear.diffuse)
    if (layer === 'icing') {
      expect(wet.direct).toBeLessThan(.05)
      expect(wet.diffuse).toBeGreaterThan(.2)
      expect(wet.cold).toBe(1)
    }
    weather[layer] = 0
  }
})

it('adapts to the panel in aircraft coordinates and leaves exterior paint untouched', () => {
  const root = new T.Group(), camera = new T.PerspectiveCamera()
  const glass = new T.MeshStandardMaterial({ envMap: new T.Texture() })
  const panel = new T.MeshStandardMaterial({ envMap: glass.envMap })
  const wing = new T.MeshStandardMaterial({ envMap: new T.Texture() })
  const panelMesh = new T.Mesh(undefined, panel)
  const wingMesh = new T.Mesh(undefined, wing)
  root.add(panelMesh, wingMesh)
  const update = cabinLighting(root, glass)
  expect(wingMesh.material).toBe(wing)
  expect(panelMesh.material).not.toBe(panel)
  const uniforms = (panelMesh.material as T.Material).userData.uniforms
  const wx = Object.assign(new Atmosphere(), { sun: new T.DirectionalLight(0xffffff, 4), incident: new T.Color() })
  wx.icing = .9
  root.rotateZ(.8)
  camera.quaternion.copy(root.quaternion)
  update(camera, wx, true, true)
  const sky = uniforms.cabinSky.value
  const ahead = sky.y
  expect(sky.z).toBeGreaterThan(sky.x)
  camera.rotateX(-.9)
  wx.time = .1
  update(camera, wx, true, true)
  const first = sky.y
  expect(first).toBeGreaterThan(ahead)
  wx.time = .3
  update(camera, wx, true, true)
  expect(sky.y).toBeGreaterThan(first)
  expect(sky.y).toBeLessThan(1)
  expect(uniforms.panelLamps.value.x).toBeGreaterThan(0)
  update(camera, wx, false, false)
  expect(uniforms.panelLamps.value.length()).toBe(0)
  expect(uniforms.cabinBeam.value.w).toBe(0)
  expect(sky.toArray()).toEqual([1, 1, 1])
})
