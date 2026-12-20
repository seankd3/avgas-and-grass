import * as T from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { expect, it } from 'vitest'
import { weather } from '../env/weather'
import { getSceneWeather } from '../tsl/atmosphere'

function setup() {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera()
  const { system, clouds } = weather(scene, new T.Texture())
  system.update(camera)
  const wx = getSceneWeather(scene)!
  const sky = scene.children.find(
    (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
  ) as T.Mesh<T.SphereGeometry, T.Material>
  let computeCount = 0
  let target: T.RenderTarget | null = null
  const draws: { target: T.RenderTarget | null }[] = []
  const renderer = {
    autoClear: true,
    getRenderTarget: () => target,
    setRenderTarget: (next: T.RenderTarget | null) => {
      target = next
    },
    compute() {
      computeCount++
    },
    render() {
      draws.push({ target })
    },
  } as unknown as WebGPURenderer
  const volume = clouds.volumetric
  const render = () => volume.renderShadow(renderer, camera)
  render()
  return { scene, sky, system, wx, volume, camera, draws, render, renderer, getComputeCount: () => computeCount }
}

it('dispatches WebGPU compute cloud shadows on snapped texel grid and skips redundant passes', () => {
  const { render, camera, renderer, sky, wx, system, getComputeCount } = setup()
  expect(getComputeCount()).toBe(1)
  camera.position.x = 100
  render()
  expect(getComputeCount()).toBe(1)
  camera.position.x = 630
  render()
  expect(getComputeCount()).toBe(2)
  expect(wx.uniforms.shadowOrigin.value.x).toBe(625)
  system.set('overcast', 0)
  system.update(camera)
  render()
  expect(getComputeCount()).toBe(3)
  system.time += 0.17
  system.update(camera)
  render()
  expect(getComputeCount()).toBe(4)
  expect(renderer.getRenderTarget()).toBeNull()
  expect(renderer.autoClear).toBe(true)
  sky.material.dispose()
})

it('wires rain fall vectors and quarter-res sky/scene volumetric cloud passes cleanly', () => {
  const { system, camera, sky, wx, volume, renderer, draws } = setup()
  expect(wx.uniforms.fall.value.z).toBe(0)
  system.set('rain', 0)
  system.update(camera)
  expect(wx.uniforms.fall.value.z).toBe(1)
  expect([wx.uniforms.fall.value.x * 120, wx.uniforms.fall.value.y * 120]).toEqual([60, 80])
  const depth = new T.DepthTexture(800, 600)
  volume.renderSky(renderer, camera, 800, 600)
  volume.renderScene(renderer, camera, depth, 800, 600)
  expect(volume.slabRel.x).toBeLessThan(0)
  expect(draws.length).toBe(2)
  expect(renderer.getRenderTarget()).toBeNull()
  depth.dispose()
  sky.material.dispose()
})
