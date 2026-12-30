import * as T from 'three'
import { expect, it } from 'vitest'
import { Atmosphere } from '../weather/atmosphere'
import { cabinLighting, transmission } from './lighting'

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
  const panel = new T.MeshStandardMaterial({ envMap: glass.envMap, fog: false })
  const strut = panel.clone()
  strut.fog = true
  const wing = new T.MeshStandardMaterial({ envMap: new T.Texture() })
  root.add(new T.Mesh(undefined, panel), new T.Mesh(undefined, wing), new T.Mesh(undefined, strut))
  const original = wing.onBeforeCompile
  const update = cabinLighting(root, glass)
  expect(wing.onBeforeCompile).toBe(original)
  const shader = { ...T.ShaderLib.standard, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  panel.onBeforeCompile(shader, {} as T.WebGLRenderer)
  const wx = Object.assign(new Atmosphere(), { sun: new T.DirectionalLight(0xffffff, 4), incident: new T.Color() })
  wx.icing = .9
  root.rotateZ(.8)
  camera.quaternion.copy(root.quaternion)
  update(camera, wx, true, true)
  const sky = shader.uniforms.cabinSky.value
  expect(panel.envMapRotation.equals(root.rotation)).toBe(true)
  expect(strut.envMapRotation.equals(new T.Euler())).toBe(true)
  expect(strut.customProgramCacheKey()).not.toBe(panel.customProgramCacheKey())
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
  expect(shader.uniforms.panelLamps.value.x).toBeGreaterThan(0)
  const daylight = shader.uniforms.panelLamps.value.x
  wx.incident.setScalar(.08)
  update(camera, wx, true, true)
  expect(shader.uniforms.panelLamps.value.x).toBeGreaterThan(daylight)
  update(camera, wx, true, false)
  expect(shader.uniforms.panelLamps.value.length()).toBe(0)
  update(camera, wx, false, false)
  expect(shader.uniforms.panelLamps.value.length()).toBe(0)
  expect(shader.uniforms.cabinBeam.value.w).toBe(0)
  expect(sky.toArray()).toEqual([1, 1, 1])
})

it('takes up what is brought aboard, once, and leaves its own lamps alight', () => {
  const root = new T.Group(), camera = new T.PerspectiveCamera()
  const glass = new T.MeshStandardMaterial({ envMap: new T.Texture() })
  const update = cabinLighting(root, glass)
  const radio = new T.MeshStandardMaterial({ emissive: 0x9dbf62 })
  root.add(new T.Mesh(undefined, radio))
  const wx = Object.assign(new Atmosphere(), { sun: new T.DirectionalLight(0xffffff, 4), incident: new T.Color() })
  update(camera, wx, false, false)
  const plain = radio.onBeforeCompile
  update(camera, wx, true, false)
  const lit = radio.onBeforeCompile
  expect(lit).not.toBe(plain)
  update(camera, wx, false, false)
  update(camera, wx, true, false)
  expect(radio.onBeforeCompile).toBe(lit)
  const shader = { ...T.ShaderLib.standard, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  radio.onBeforeCompile(shader, {} as T.WebGLRenderer)
  expect(shader.fragmentShader).toContain('cabinTone(irradiance)')
  expect(shader.fragmentShader).not.toContain('totalEmissiveRadiance *=')
})
