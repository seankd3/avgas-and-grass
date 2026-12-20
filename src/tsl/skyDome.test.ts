import * as T from 'three'
import { WebGPURenderer, WGSLNodeBuilder } from 'three/webgpu'
import { expect, it } from 'vitest'
import { createWeatherTSL } from './atmosphere'
import { createSkyDomeMaterial } from './skyDome'

it('keeps the sky at cleared depth behind the outer mountain tiles', () => {
  const renderer = new WebGPURenderer({ canvas: { width: 1, height: 1 } as HTMLCanvasElement })
  renderer.hasFeature = () => false
  Object.assign(renderer, { _bindings: undefined })
  const camera = new T.PerspectiveCamera(56, 1.6, 0.045, 30000)
  const wx = createWeatherTSL(new T.Texture(), new T.Texture())
  const material = createSkyDomeMaterial(wx)
  const geometry = new T.SphereGeometry(26000, 32, 16)
  const graph = new WGSLNodeBuilder(new T.Mesh(geometry, material), renderer) as WGSLNodeBuilder & {
    build(): void
    vertexShader: string
  }
  Object.assign(graph, { scene: new T.Scene(), camera })
  graph.build()
  // Check the actual position output. Even z/w = 0.999999 can overwrite
  // the 18–24 km ridges in the chase view after the terrain draws.
  const clip = graph.vertexShader.match(/let (\w+) = vec4<f32>\( (\w+)\.x, \2\.y, \2\.w, \2\.w \);/)
  expect(clip).not.toBeNull()
  expect(graph.vertexShader).toContain(`varyings.builtinClipSpace = ${clip![1]};`)
  expect(material.depthTest).toBe(true)
  expect(material.depthFunc).toBe(T.LessEqualDepth)
  expect(material.depthWrite).toBe(false)
  geometry.dispose()
  material.dispose()
  wx.dispose()
})
