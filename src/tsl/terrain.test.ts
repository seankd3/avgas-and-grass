import * as T from 'three'
import { LightsNode, WebGPURenderer, WGSLNodeBuilder } from 'three/webgpu'
import { expect, it } from 'vitest'
import { createTerrainMaterial } from './terrain'

// Exercise Three's graph lowering on the CPU. No browser or GPU device is
// needed to see where the compiler actually schedules derivative nodes.
function terrainShader() {
  // The default nearest filter emits textureLoad and ignores gradients.
  const filtered = <Texture extends T.Texture>(map: Texture) => {
    map.minFilter = T.LinearMipmapLinearFilter
    map.magFilter = T.LinearFilter
    map.generateMipmaps = true
    return map
  }
  const texture = () => filtered(new T.DataTexture(new Uint8Array(16), 2, 2))
  const array = () => filtered(new T.DataArrayTexture(new Uint8Array(80), 2, 2, 5))
  const { material } = createTerrainMaterial({
    field: texture(), shadows: texture(), crowns: texture(), bed: array(),
    joints: texture(), ridges: texture(), pbrAlbedo: array(), pbrNormal: array(),
    sunDir: new T.Vector3(0, 1, 0),
    fields: { hydro: texture(), surface: texture(), relief: texture(), dispose() {} },
  })
  const geometry = new T.PlaneGeometry()
  for (const name of ['biome', 'grove', 'airfield']) {
    geometry.setAttribute(name, new T.BufferAttribute(new Float32Array(16), 4))
  }
  const renderer = new WebGPURenderer({ canvas: { width: 1, height: 1 } as HTMLCanvasElement })
  // No optional device features or shared bind group cache in this test.
  Object.assign(renderer, { hasFeature: () => false, _bindings: undefined })
  // @types/three currently omits NodeBuilder's shader build results.
  const graph = new WGSLNodeBuilder(new T.Mesh(geometry, material), renderer) as WGSLNodeBuilder & {
    build(): void
    fragmentShader: string
  }
  Object.assign(graph, {
    scene: new T.Scene(),
    camera: new T.PerspectiveCamera(),
    lightsNode: new LightsNode().setLights([new T.HemisphereLight()]),
  })
  graph.build()
  material.dispose()
  geometry.dispose()
  return graph.fragmentShader
}

it('takes terrain derivatives before branching into individual materials', () => {
  const shader = terrainShader()
  const main = shader.slice(shader.indexOf('@fragment'))
  const firstBranch = main.search(/\bif\s*\(/)
  expect(firstBranch).toBeGreaterThan(0)
  expect(main.includes('textureSampleGrad(')).toBe(true)
  expect(main.includes('textureSampleLevel(')).toBe(true)
  const derivatives = /\b(?:dpdx|dpdy|fwidth)\(/g
  expect(main.slice(0, firstBranch).match(derivatives)).toHaveLength(4)
  expect(main.slice(firstBranch).match(derivatives)).toBeNull()
})
