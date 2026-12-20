import * as T from 'three'
import { WebGPURenderer, WGSLNodeBuilder } from 'three/webgpu'
import { expect, it } from 'vitest'
import { createWeatherTSL } from './atmosphere'
import { createVolumetricCloudsTSL } from './volumetric'

// Compile the two real quads offline with the sky and depth maps bound.
// TSL can emit an expression in every branch or iteration that reads it.
function cloudShaders(samples?: unknown[]) {
  const renderer = new WebGPURenderer({ canvas: { width: 1, height: 1 } as HTMLCanvasElement, reversedDepthBuffer: true })
  renderer.hasFeature = () => false
  Object.assign(renderer, { _bindings: undefined })
  const fragments: string[] = []
  renderer.render = (quad, camera) => {
    const graph = new WGSLNodeBuilder(quad, renderer) as WGSLNodeBuilder & {
      build(): void
      fragmentShader: string
      uniforms: { fragment: { name: string; node: { value: unknown } }[] }
    }
    Object.assign(graph, { scene: new T.Scene(), camera })
    graph.build()
    samples?.push(graph.uniforms.fragment.find(u => u.name === 'skySamples')?.node.value)
    fragments.push(graph.fragmentShader)
  }
  const wx = createWeatherTSL(new T.Texture(), new T.Texture())
  const clouds = createVolumetricCloudsTSL(wx)
  const camera = new T.PerspectiveCamera(80, 1.6, 0.45, 30000)
  const depth = new T.DepthTexture(3456, 2160)
  const world = new T.RenderTarget(3456, 2160, { depthTexture: depth })
  if (samples) clouds.renderSky(renderer, camera, world.width, world.height, true)
  clouds.renderSky(renderer, camera, world.width, world.height)
  clouds.renderScene(renderer, camera, depth, world.width, world.height)
  clouds.dispose()
  world.dispose()
  wx.dispose()
  return fragments
}

it('resolves the frozen sky in one draw and restores flight sampling on the next frame', () => {
  const samples: unknown[] = []
  cloudShaders(samples)
  // The depth-clipped pass never binds the title setting.
  expect(samples).toEqual([5, 1, undefined])
})

it('shares cloud lighting and jitter per ray and integrates the front mist once at a ridge', () => {
  const passes = cloudShaders()
  expect(passes).toHaveLength(2)
  for (const [index, shader] of passes.entries()) {
    // Match a loop up to the closing brace at its own indentation.
    const loops = [...shader.matchAll(/^([ \t]*)for \([^\n]* < (\d+);[^\n]*\{([\s\S]*?)^\1\}/gm)]
    const marches = (steps: number) => loops.filter(m => Number(m[2]) === steps).map(m => m[3])
    // The single title frame can use five intervals per flight sample.
    // Scene depth still clips a 28-interval ray in every mode.
    const maximum = index === 0 ? 140 : 28
    expect(marches(maximum)).toHaveLength(1)
    expect(marches(18)).toHaveLength(1)
    const [cumulus] = marches(maximum)
    const [stratus] = marches(18)
    expect(cumulus.match(/\btextureSampleLevel\(/g)).toHaveLength(8)
    expect(stratus.match(/\btextureSampleLevel\(/g)).toHaveLength(4)
    expect(cumulus).not.toMatch(/\b(?:ggIgn|pow|log2)\(/)
    expect(stratus).not.toMatch(/\b(?:ggIgn|pow)\(/)
    expect(stratus).toContain('log2(') // Stratus spacing still grows on each step.
    expect(marches(6)).toHaveLength(index === 0 ? 1 : 2)
    for (const valley of marches(6)) {
      expect(valley).not.toContain('ggIgn(')
      expect(valley.match(/\btextureSampleLevel\(/g)).toHaveLength(3)
    }
    // Sky uses one mist interval. The clipped pass needs the front and full intervals.
    expect(marches(4)).toHaveLength(index === 0 ? 1 : 2)
  }
})

it('filters sub-step detail only where a ridge cuts through the moving cloud', () => {
  const [sky, ridge] = cloudShaders().map(shader => {
    // Read the actual per-pass constants from the generated curl mip.
    const filter = shader.match(/\bclamp\( \( \w+ \+ vec3<f32>\( ([\d., -]+) \)\.z/)
    expect(filter).not.toBeNull()
    return filter![1].split(',').map(Number)
  })
  expect(sky).toEqual([1, -0.24, 0.84])
  const [jitter, detail, curl] = ridge
  expect(jitter).toBe(0.08)
  // At the reference stride, the filtered curl should integrate at
  // least half the interval without wiping out the larger billows.
  const detailVoxel = 4740 / 64 / 3.17
  const curlVoxel = detailVoxel / 3.64
  expect(detailVoxel * 2 ** detail).toBeLessThan(74 / 2)
  expect(curlVoxel * 2 ** curl).toBeGreaterThanOrEqual(74 / 2)
  expect(curlVoxel * 2 ** curl).toBeLessThan(74)
})
