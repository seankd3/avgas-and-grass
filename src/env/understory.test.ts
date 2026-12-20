import * as T from 'three'
import { WebGPURenderer, WGSLNodeBuilder } from 'three/webgpu'
import { expect, it } from 'vitest'
import { createWeatherTSL, setSceneWeather } from '../tsl/atmosphere'
import { understory } from './understory'

it('shares driftwood grain samples and computes footprints before masking the brush', () => {
  const renderer = new WebGPURenderer({ canvas: { width: 1, height: 1 } as HTMLCanvasElement })
  Object.assign(renderer, { hasFeature: () => false, _bindings: undefined })
  const scene = new T.Scene(), field = new T.Texture()
  const wx = createWeatherTSL(field, new T.Texture())
  setSceneWeather(scene, wx)
  const material = understory(new T.Texture(), new T.Texture(), scene)
  const geometry = new T.PlaneGeometry()
  geometry.setAttribute('color', new T.BufferAttribute(new Float32Array(12), 3))
  // Type declarations omit Three's generated shader and uniform bindings.
  const graph = new WGSLNodeBuilder(new T.Mesh(geometry, material), renderer) as WGSLNodeBuilder & {
    build(): void
    fragmentShader: string
    uniforms: { fragment: { name: string; node: { value?: unknown } }[] }
  }
  Object.assign(graph, { scene, camera: new T.PerspectiveCamera() })
  graph.build()
  const main = graph.fragmentShader.slice(graph.fragmentShader.indexOf('@fragment'))
  const branch = main.search(/\bif\s*\(/)
  const derivatives = /\b(?:dpdx|dpdy|fwidth)\w*\s*\(/g
  expect(branch).toBeGreaterThan(0)
  expect(main.slice(0, branch).match(derivatives)).toHaveLength(4)
  expect(main.slice(branch)).not.toMatch(derivatives)
  const binding = graph.uniforms.fragment.find(u => u.node.value === field)
  expect(binding).toBeDefined()
  const reads = [...main.matchAll(/\b(textureSample\w*|textureLoad)\s*\(\s*(\w+)/g)]
  // Patina, coarse fibres, fine checks. Close relief reuses their other channels.
  expect(reads.filter(m => m[2] === binding!.name).map(m => m[1])).toEqual(Array(3).fill('textureSampleGrad'))
  // Close unfaded brush uses a steady cutout; only fading cards widen the screen-space IGN hash.
  expect(main).toMatch(/ggIgn\(.*\).*smoothstep\(\s*1\.0,\s*0\.75,\s*.*vUndFade/)
  material.dispose()
  geometry.dispose()
  wx.dispose()
})
