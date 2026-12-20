import * as T from 'three'
import { expect, it } from 'vitest'
import { branchMaterial, crownsMaterial } from '../forest'
import { understory } from '../understory'
import { weather } from '../weather'
import { getSceneWeather } from '../../tsl/atmosphere'
import { transmission } from './transmission'
import { smooth } from '../../land'

const light = new Function('incidence', 'towardSun', 'smoothstep', 'max',
  transmission.slice(transmission.indexOf('{') + 1, transmission.lastIndexOf('}')).replaceAll('float ', 'const '))
const beam = (n: number, v: number) => light(n, v, smooth, Math.max)

it('concentrates transmission toward the sun and wraps past grazing incidence', () => {
  expect(beam(1, -1)).toBe(0)
  expect(beam(0, -1)).toBeGreaterThan(0)
  expect(beam(-1, 1)).toBeGreaterThan(3 * beam(-1, 0.6))
  expect(beam(-1, 1)).toBeGreaterThan(beam(0, 1))
})

it('dims brush and hardwood transmission with the direct beam under a full deck', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const wx = getSceneWeather(scene)!
  const map = new T.Texture(), time = { value: 0 }
  const cards = [understory(map, map, scene), crownsMaterial(map, time, time, wx)]
  for (const mat of cards) {
    expect((mat as unknown as { isNodeMaterial?: boolean }).isNodeMaterial).toBe(true)
    scene.add(new T.Mesh(new T.BufferGeometry(), mat))
  }
  system.clock.setTime(14)
  system.conditions.cover = 0
  system.update(camera)
  // Look directly through a fully lit brush tip toward the 14:00 sun.
  const redBoost = (solar: number, cloud: number) => 0.89 * beam(system.clock.sun.y, 1) * solar * cloud
  const clear = redBoost(wx.uniforms.solarScale.value, 1)
  expect(clear).toBeCloseTo(0.2848)
  system.conditions.cover = 1
  system.update(camera)
  const solar = wx.uniforms.solarScale.value
  expect(solar).toBeCloseTo(system.sun.intensity * system.sun.color.r / 3)
  expect(redBoost(solar, 0.26)).toBeLessThan(clear * 0.01)
  system.clock.setTime(19)
  system.conditions.cover = 0
  system.update(camera)
  expect(wx.uniforms.solarScale.value).toBeGreaterThan(0.8)
})

it.each(['branches', 'ground', 'crowns', 'brush'])('builds native TSL NodeMaterial for %s', kind => {
  const scene = new T.Scene()
  weather(scene, new T.Texture()).system.update(new T.PerspectiveCamera())
  const wx = getSceneWeather(scene)
  const time = { value: 0 }, map = new T.CanvasTexture({} as HTMLCanvasElement)
  const material = kind === 'crowns' ? crownsMaterial(map, time, time, wx)
    : kind === 'brush' ? understory(map, map, scene)
    : branchMaterial({ map }, time, kind === 'ground' ? map : undefined, wx)
  const mesh = new T.Mesh(new T.BufferGeometry(), material)
  scene.add(mesh)
  expect((material as unknown as { isNodeMaterial?: boolean }).isNodeMaterial).toBe(true)
  mesh.geometry.dispose()
  material.dispose()
  map.dispose()
})
