import * as T from 'three'
import { WebGPURenderer, WGSLNodeBuilder } from 'three/webgpu'
import { expect, it } from 'vitest'
import { createPlanarReflection } from '../render/reflection'
import { createWeatherTSL } from './atmosphere'
import { createWaterMaterial } from './water'

// Generate the actual WGSL without initializing a GPU or allocating targets.
// A TSL expression declared above an If can still be emitted inside it.
function waterShader(weather: boolean, reversedDepthBuffer = false) {
  const renderer = new WebGPURenderer({ reversedDepthBuffer, canvas: { width: 1, height: 1 } as HTMLCanvasElement })
  renderer.hasFeature = () => false
  Object.assign(renderer, { _bindings: undefined })
  const mirror = createPlanarReflection(768, 432)
  const field = new T.Texture(), waves = new T.Texture(), gravel = new T.Texture()
  const wx = weather ? createWeatherTSL(field, new T.Texture()) : undefined
  const { material, occluder, uniforms } = createWaterMaterial({
    reflectionTex: mirror.texture, mirrorDepthTex: mirror.depthTexture,
    textureMatrix: mirror.textureMatrix, inverseRow: mirror.inverseRow, eyeOffset: mirror.eyeOffset,
    fieldTex: field, wavesTex: waves, frothTex: waves, stonesTex: gravel, stoneNormalTex: gravel,
    sun: new T.Vector3(0, 1, 0), wx,
  })
  const geometry = new T.PlaneGeometry()
  for (const [name, size] of [['flow', 4], ['lane', 2], ['response', 1]] as const) {
    geometry.setAttribute(name, new T.BufferAttribute(new Float32Array(4 * size), size))
  }
  function build(pass: typeof material) {
    // The Three typings omit the generated source and uniform list.
    const graph = new WGSLNodeBuilder(new T.Mesh(geometry, pass), renderer) as WGSLNodeBuilder & {
      build(): void
      fragmentShader: string
      uniforms: { fragment: { name: string; node: { value: unknown } }[] }
    }
    Object.assign(graph, { scene: new T.Scene(), camera: new T.PerspectiveCamera() })
    graph.build()
    return graph
  }
  const depthShader = build(occluder).fragmentShader
  const graph = build(material)

  // Exercise the live bindings after starting with shared placeholder maps.
  const fft = new T.Texture(), froth = new T.Texture(), stone = new T.Texture(), normal = new T.Texture()
  uniforms.setWindMap(fft)
  uniforms.setFrothMap(froth)
  uniforms.setStones(stone, normal, true)
  const shader = graph.fragmentShader
  const reads = [...shader.matchAll(/\btexture(?:Load|Sample\w*)\s*\(\s*(\w+)/g)]
  const maps = { field, waves, fft, froth, stone, normal, reflection: mirror.texture, depth: mirror.depthTexture }
  const samples = Object.fromEntries(Object.entries(maps).map(([key, map]) => {
    const binding = graph.uniforms.fragment.find(u => u.node.value === map)
    if (!binding) throw new Error('Missing water texture binding for ' + key)
    return [key, reads.filter(match => match[1] === binding.name).length]
  }))
  material.dispose()
  occluder.dispose()
  geometry.dispose()
  wx?.dispose()
  mirror.dispose()
  return { shader, depthShader, samples }
}

it.each([true, false])('keeps water derivatives uniform and shares samples with weather=%s', weather => {
  const { shader, depthShader, samples } = waterShader(weather)
  const main = shader.slice(shader.indexOf('@fragment'))
  const firstBranch = main.search(/\bif\s*\(/)
  expect(firstBranch).toBeGreaterThan(0)
  const derivative = /\b(?:dpdx|dpdy|fwidth)\w*\s*\(/g
  // A packed bed/depth pair and a mirror pair, all on the intact quad.
  expect(main.slice(0, firstBranch).match(derivative)).toHaveLength(4)
  expect(main.slice(firstBranch)).not.toMatch(derivative)
  expect(shader).not.toMatch(/\btextureSample(?:Bias|Compare)?\s*\(/)
  expect(main.includes('vWatAir')).toBe(weather)
  // Interpolate the bed slope in spare projection Z. Wind is uniform.
  expect(main.match(/@location\([^)]*\)\s+vWat/g)).toHaveLength(weather ? 5 : 4)
  expect(main).toContain('smoothstep( 0.012, 0.16, vWatMirror.z )')
  expect(main).not.toMatch(/vWatWind|vWatFall/)
  // Check the emitted branches. A lazy TSL sample can otherwise move out
  // of its guard even while the total number of texture sites stays fixed.
  const common = main.slice(0, firstBranch)
  expect(common).toContain('vWatChannel.w < 0.0')
  expect(common).toContain('< 64.0')
  expect(common).toContain('vWatChannel.z > 0.0')
  expect(common).not.toMatch(/\btexture(?:Load|Sample)/)
  expect(main).toMatch(/if \([^\n]*!= 0\.0[^\n]*\{\s*\w+ = textureSampleGrad\([^\n]*\.zw\.y/)
  // Stationary, filtered shoal detail drives the exposed gravel. Moving
  // swells may lift the water but must not carry the bed downstream.
  const shoal = main.match(/if \([^\n]*> 0\.0[^\n]*\|\|[^\n]*vWatChannel\.z < 0\.65[^\n]*\{\s*(\w+) = textureSampleGrad\([^\n]*61\.0[^\n]*;\s*(\w+) = \1;/)?.[2]
  expect(shoal).toBeDefined()
  const bank = main.slice(main.indexOf('if ( ( vWatChannel.z < 0.65 ) ) {')).split('}')[0]
  expect(bank).toContain(shoal + '.w')
  expect(bank).toContain(shoal + '.z')
  expect(bank).not.toMatch(/\btexture(?:Load|Sample)/)
  // Only the depth pass discards. Both passes reserve the same 13 m
  // radius for the wreck, including in otherwise opaque deep water.
  expect(main).not.toContain('discard;')
  expect(depthShader).toContain('discard;')
  expect(depthShader).not.toMatch(/\btexture(?:Load|Sample)|vWatAir/)
  for (const pass of [main, depthShader]) expect(pass).toMatch(/<\s*169\.0\b/)
  // Field: reach, swell, two lanes, shoal, puff, four parcels, two sand.
  // Two phases per ripple and froth band, both FFT periods, one stone pair
  // per bed/apron, and a single mirror colour and depth even with fog.
  expect(samples).toEqual({ field: 12, waves: 4, fft: 2, froth: 2, stone: 2, normal: 2, reflection: 1, depth: 1 })
})

it.each([false, true])('detects the cleared oblique mirror depth with reversed=%s', reversed => {
  const { shader, samples } = waterShader(true, reversed)
  expect(shader).toContain(reversed ? '<= 0.000001' : '>= 0.999999')
  expect(samples.depth).toBe(1)
  expect(samples.reflection).toBe(1)
})
