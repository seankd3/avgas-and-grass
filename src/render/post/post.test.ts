import * as T from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { expect, it } from 'vitest'
import { createPipeline, defaultQuality } from '../index'
import { weather } from '../../env/weather'

function setup() {
  const scene = new T.Scene()
  const aircraft = new T.Group()
  const sun = new T.DirectionalLight(0xffffff, 4)
  scene.add(aircraft, sun, sun.target)
  sun.position.set(0, 0, -115)
  const camera = new T.PerspectiveCamera(72, 1.6, 0.045, 17000)
  let bound: T.RenderTarget | null = null
  const draws: { target: T.RenderTarget | null }[] = []
  const renderer = {
    autoClear: true,
    autoClearColor: true,
    autoClearDepth: true,
    toneMapping: T.ACESFilmicToneMapping,
    toneMappingExposure: 0.93,
    outputColorSpace: T.SRGBColorSpace,
    shadowMap: { enabled: true },
    info: { autoReset: true, reset() {}, render: { calls: 0, drawCalls: 0, triangles: 0 } },
    getDrawingBufferSize: (size: T.Vector2) => size.set(3456, 2160),
    getPixelRatio: () => 1.6,
    setRenderTarget: (target: T.RenderTarget | null) => {
      bound = target
    },
    getRenderTarget: () => bound,
    clearDepth() {},
    render() {
      camera.updateMatrixWorld()
      draws.push({ target: bound })
    },
  }
  const pipeline = createPipeline(renderer as unknown as WebGPURenderer, scene, aircraft, sun, defaultQuality)
  pipeline.resize(1)
  return { pipeline, draws, camera, renderer }
}

it('composites cockpit and landscape at native 3.5K before post-processing', () => {
  const { pipeline, draws, camera } = setup()
  // Even if called with a sub-1 scale argument, native 1:1 resolution must hold.
  pipeline.resize(0.5)
  pipeline.render(camera, true)
  const world = draws[0].target!
  expect([world.width, world.height, world.samples]).toEqual([3456, 2160, 1])
  expect(pipeline.worldInfo()).toEqual({ width: 3456, height: 2160, samples: 1 })

  expect(draws[1].target).toBe(world)
  expect(draws[2].target).toBe(world)
  const contact = draws[3].target!
  expect([contact.width, contact.height]).toEqual([1152, 720])
  expect(draws.at(-1)!.target).toBeNull()

  let freed = 0
  const seen = new Set<T.RenderTarget>()
  for (const d of draws) {
    if (d.target && !seen.has(d.target)) {
      seen.add(d.target)
      d.target.addEventListener('dispose', () => freed++)
    }
  }
  pipeline.setPostQuality('low')
  expect(freed).toBe(4)

  draws.length = 0
  pipeline.render(camera, false)
  expect(draws).toEqual([{ target: null }])
  pipeline.dispose()
})

it('keeps high quality multisampling at native resolution on the fallback HDR format', () => {
  const { pipeline, draws, camera } = setup()
  pipeline.setPostQuality('high')
  pipeline.render(camera, false)
  expect(pipeline.worldInfo()).toEqual({ width: 3456, height: 2160, samples: 4 })
  expect(draws[0].target!.texture.type).toBe(T.HalfFloatType)
  expect(draws[0].target!.texture.internalFormat).toBeNull()
  pipeline.dispose()
})

it('restores canvas target and camera near plane if a world render throws', () => {
  const { pipeline, camera, renderer } = setup()
  renderer.render = () => {
    throw new Error('draw failed')
  }
  expect(() => pipeline.render(camera, true)).toThrow('draw failed')
  expect(renderer.getRenderTarget()).toBeNull()
  expect(camera.near).toBe(0.045)
  pipeline.dispose()
})

it('updates visibility-clamped contact AO range through snow and clear weather', () => {
  const { pipeline, camera } = setup()
  const { system } = weather(new T.Scene(), new T.Texture())
  pipeline.render(camera, false)
  camera.position.y = 55
  system.set('snow', 0)
  system.update(camera)
  expect(system.visibility).toBeLessThan(650)
  pipeline.render(camera, false)
  system.set('clear', 0)
  system.update(camera)
  pipeline.render(camera, false)
  pipeline.dispose()
})
