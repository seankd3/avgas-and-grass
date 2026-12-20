import * as T from 'three'
import { WebGPURenderer, WGSLNodeBuilder } from 'three/webgpu'
import { expect, it, vi } from 'vitest'
import * as gpu from '../gpu'
import { configureCamera, enableDepthRanges, worldDepthMax } from '../depth'
import { createPipeline, defaultQuality } from '../index'
import { weather } from '../../env/weather'
import { createPost, postQuality } from './index'

function setup(reversedDepthBuffer = false) {
  const scene = new T.Scene()
  const aircraft = new T.Group()
  const sun = new T.DirectionalLight(0xffffff, 4)
  scene.add(aircraft, sun, sun.target)
  sun.position.set(0, 0, -115)
  const camera = new T.PerspectiveCamera(72, 1.6, 0.045, 17000)
  let bound: T.RenderTarget | null = null
  const draws: { target: T.RenderTarget | null }[] = []
  const renderer = {
    coordinateSystem: T.WebGPUCoordinateSystem as T.CoordinateSystem,
    reversedDepthBuffer,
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
  configureCamera(camera, renderer)
  const pipeline = createPipeline(renderer as unknown as WebGPURenderer, scene, aircraft, sun, defaultQuality)
  pipeline.resize(1)
  return { pipeline, draws, camera, renderer }
}

it('requests custom WebGPU depth ranges even on a full-size pass', () => {
  type Context = { viewport: boolean; viewportValue: { minDepth: number; maxDepth: number } }
  const applied: boolean[] = []
  const backend = {
    isWebGPUBackend: true,
    beginRender(context: Context) { applied.push(context.viewport) },
  }
  enableDepthRanges(backend as unknown as WebGPURenderer['backend'])
  for (const [minDepth, maxDepth] of [[0, 1], [0, worldDepthMax], [worldDepthMax, 1]]) {
    backend.beginRender({ viewport: false, viewportValue: { minDepth, maxDepth } })
  }
  backend.beginRender({ viewport: true, viewportValue: { minDepth: 0, maxDepth: 1 } })
  expect(applied).toEqual([false, true, true, true])
})

it('keeps the mask and cockpit together, in front of the world, and restores depth after a failure', () => {
  const { renderer, camera, pipeline } = setup(true)
  const ranges: number[][] = []
  const targets: T.RenderTarget[] = []
  renderer.render = () => {
    const target = renderer.getRenderTarget()!
    targets.push(target)
    const viewport = target.viewport as T.Vector4 & { minDepth: number; maxDepth: number }
    ranges.push([viewport.minDepth, viewport.maxDepth, camera.near])
    if (ranges.length === 3) throw Error('cockpit draw failed')
  }
  expect(() => pipeline.render(camera, true)).toThrow('cockpit draw failed')
  expect(new Set(targets).size).toBe(1)
  expect(ranges).toEqual([[worldDepthMax, 1, 0.012], [0, worldDepthMax, 0.45], [worldDepthMax, 1, 0.45]])
  expect(targets[0].viewport).toMatchObject({ minDepth: 0, maxDepth: 1 })
  expect(targets[0].depthTexture?.type).toBe(T.FloatType)
  expect(renderer.getRenderTarget()).toBeNull()
  expect(camera.near).toBe(0.045)
  expect(camera.reversedDepth).toBe(true)
  expect(camera.coordinateSystem).toBe(T.WebGPUCoordinateSystem)
  // Emulate one float32 depth write and the post shader's inverse.
  // Keep two nearby points on the cloud-covered ridge distinguishable.
  const far = camera.far
  for (const metres of [0.046, 4, 9377, 9377.008, 16800]) {
    const ndc = new T.Vector3(0, 0, -metres).applyMatrix4(camera.projectionMatrix).z
    const stored = Math.fround(ndc * worldDepthMax)
    expect(stored).toBeGreaterThan(0)
    expect(stored).toBeLessThan(worldDepthMax)
    const z = camera.near * far / (camera.near + (far - camera.near) * stored / worldDepthMax)
    expect(Math.abs(z - metres)).toBeLessThan(0.001)
  }
  pipeline.dispose()
})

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

it('keeps an alpha channel for multisampled leaves even on RGB11-capable devices', () => {
  const format = vi.spyOn(gpu, 'sceneColorFormat').mockReturnValue('rg11b10ufloat' as T.PixelFormatGPU)
  const { pipeline, draws, camera } = setup()
  try {
    for (const tier of ['medium', 'high', 'ultra', 'medium'] as const) {
      pipeline.setPostQuality(tier)
      draws.length = 0
      pipeline.render(camera, false)
      const world = draws[0].target!
      expect(world.texture.type).toBe(T.HalfFloatType)
      expect(world.texture.internalFormat).toBe(tier === 'medium' ? 'rg11b10ufloat' : null)
      expect(world.samples).toBe(tier === 'medium' ? 1 : 4)
    }
  } finally {
    pipeline.dispose()
    format.mockRestore()
  }
})

it('draws local weather with the final image and uses the actual world and cabin depth', () => {
  const { camera, renderer, pipeline } = setup()
  pipeline.dispose()
  const weather = new T.Mesh(new T.PlaneGeometry(), new T.MeshBasicMaterial())
  let bound: T.DepthTexture | undefined
  let updated = 0, released = 0
  const draws: T.Object3D[] = []
  const gpu = renderer as unknown as WebGPURenderer
  gpu.render = (object) => { draws.push(object) }
  const attach = (depth: T.DepthTexture) => {
    bound = depth
    return {
      mesh: weather,
      update(view: T.PerspectiveCamera, exposure: number) {
        expect(view).toBe(camera)
        expect(exposure).toBe(renderer.toneMappingExposure)
        updated++
      },
      dispose() {
        released++
        weather.removeFromParent()
      },
    }
  }
  expect(createPost(gpu, 'low', attach)).toBeUndefined()
  expect(bound).toBeUndefined()
  for (const tier of ['medium', 'high'] as const) {
    const post = createPost(gpu, tier, attach)!
    for (const cabin of [false, true]) {
      draws.length = 0
      post.resize(cabin ? 1440 : 3456, cabin ? 900 : 2160)
      post.render(camera, cabin, new T.Vector3(0, 1, -1), 1)
      expect(bound).toBe(post.world.depthTexture)
      expect(draws).toHaveLength(4)
      expect(weather.parent).toBe(draws.at(-1))
    }
    post.dispose()
    expect(weather.parent).toBeNull()
  }
  expect(updated).toBe(4)
  expect(released).toBe(2)
  weather.geometry.dispose()
  weather.material.dispose()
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

it.each(['medium', 'high', 'ultra'] as const)('shares depth, cloud and glare reads in the %s post shaders', async tier => {
  // Build the actual precompile shaders with the placeholder cloud maps.
  // TSL can duplicate a lazy expression across branches or inside a loop.
  const renderer = new WebGPURenderer({ canvas: { width: 1, height: 1 } as HTMLCanvasElement, reversedDepthBuffer: true })
  Object.assign(renderer, { hasFeature: () => false, _bindings: undefined })
  const post = createPost(renderer, tier)!
  const fragments: string[] = []
  const vertices: string[] = []
  renderer.compileAsync = async (mesh, camera) => {
    const graph = new WGSLNodeBuilder(mesh, renderer) as WGSLNodeBuilder & {
      build(): void
      fragmentShader: string
      vertexShader: string
    }
    Object.assign(graph, { scene: new T.Scene(), camera })
    graph.build()
    fragments.push(graph.fragmentShader)
    vertices.push(graph.vertexShader)
  }
  await post.precompile()
  post.dispose()
  expect(fragments).toHaveLength(4)
  const [ao, , , finish] = fragments
  expect(ao.indexOf('cross(')).toBeGreaterThan(0)
  expect(ao.indexOf('cross(')).toBeLessThan(ao.indexOf('for ('))
  const [frame, spiral] = ao.split('for (')
  expect(frame.match(/\btextureLoad\(/g)).toHaveLength(5)
  expect(spiral.match(/\btextureLoad\(/g)).toHaveLength(1)
  expect(spiral).toContain(`i < ${postQuality[tier].taps};`)
  expect(ao).not.toContain('textureDimensions(')
  // Unfiltered loads are reserved for the center pixel and the four
  // depth rays that clipped the cloud columns. Colour stays filtered.
  const depth = finish.match(/var (\w+) : texture_depth_(?:multisampled_)?2d/)![1]
  const loads = [...finish.matchAll(/\btextureLoad\(\s*(\w+)/g)].map(match => match[1])
  expect(loads).toEqual(Array(5).fill(depth))
  expect(finish).toMatch(/textureLoad\(\s*\w+,\s*vec2<i32>\(\s*fragCoord\.xy\s*\)/)
  const gathers = [...finish.matchAll(/\btextureGather\(\s*(\d),\s*(\w+)/g)]
  expect(gathers.map(match => match[1]).sort()).toEqual(['0', '1'])
  expect(gathers[0][2]).toBe(gathers[1][2])
  // The view-wide sun sample is constant over the triangle. It must use
  // explicit LOD in the vertex stage and never repeat per fragment.
  const sunSample = /textureSampleLevel\(\s*\w+,\s*\w+,\s*\w+\.\w+\.xy,\s*0\.0/
  expect(vertices[3]).toMatch(sunSample)
  expect(finish).not.toMatch(sunSample)
  for (const shader of [vertices[3], finish]) expect(shader).toMatch(/@interpolate\(\s*flat\s*\)/)
})
