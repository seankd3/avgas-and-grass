import * as T from 'three'
import { LightsNode, MeshLambertNodeMaterial, MeshStandardNodeMaterial, WebGPURenderer, WGSLNodeBuilder } from 'three/webgpu'
import { expect, it } from 'vitest'
import { Sun } from '../tsl/localLights'
import { configureShadow } from './shadows'

function compileShadow(aircraft: boolean, linear = true) {
  const size = aircraft ? 1536 : 1024
  const sun = new Sun()
  configureShadow(sun, size, aircraft)
  const renderer = new WebGPURenderer({ canvas: { width: 1, height: 1 } as HTMLCanvasElement })
  Object.assign(renderer, { hasFeature: () => false, hasCompatibility: () => linear, _bindings: undefined })
  Object.assign(renderer.backend, { renderer })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const material = aircraft ? new MeshStandardNodeMaterial() : new MeshLambertNodeMaterial()
  const mesh = new T.Mesh(new T.PlaneGeometry(), material)
  mesh.receiveShadow = true
  const graph = new WGSLNodeBuilder(mesh, renderer) as WGSLNodeBuilder & {
    build(): void
    fragmentShader: string
    uniforms: { fragment: { node: { value: unknown } }[] }
  }
  Object.assign(graph, {
    scene: new T.Scene(), camera: new T.PerspectiveCamera(), lightsNode: new LightsNode().setLights([sun]),
  })
  graph.build()
  const filter = sun.shadow.map!.depthTexture!.minFilter
  sun.shadow.dispose()
  mesh.geometry.dispose()
  material.dispose()
  return { graph, filter, size }
}

it('preserves manual depth comparisons on devices without linear shadow sampling', () => {
  const { graph, filter } = compileShadow(false, false)
  expect(filter).toBe(T.NearestFilter)
  expect(graph.fragmentShader).not.toContain('textureSampleCompare(')
  expect(graph.fragmentShader.match(/\btextureLoad\(/g)).toHaveLength(5)
})

it.each([false, true])('keeps sun shadows in the light grid, aircraft=%s', aircraft => {
  const { graph, filter, size } = compileShadow(aircraft)
  expect(filter).toBe(T.LinearFilter)
  expect(graph.fragmentShader.match(/\btextureSampleCompare\(/g)).toHaveLength(4)
  expect(graph.fragmentShader).not.toContain('fragCoord')

  // Recover the two comparison coordinates along one axis. Their bilinear
  // pairs must always straddle the correct texels and preserve the centroid.
  const k = graph.uniforms.fragment.map(u => u.node.value)
    .find((v): v is T.Vector3 => v instanceof T.Vector3 && v.x === size)!
  for (let i = 0; i <= 64; i++) {
    const f = i / 64, phase = f - 0.5
    const w = 0.5 + phase * k.y
    const span = (1.25 - phase * phase) * k.z * size / (w * (1 - w))
    const lo = f - w * span, hi = lo + span
    expect(lo).toBeGreaterThanOrEqual(-1)
    expect(lo).toBeLessThanOrEqual(1e-12)
    expect(hi).toBeGreaterThanOrEqual(1 - 1e-12)
    expect(hi).toBeLessThanOrEqual(2)
    expect(lo * (1 - w) + hi * w).toBeCloseTo(f, 12)
    const side = aircraft ? 0.305 : 0.285
    expect((1 + lo) * (1 - w)).toBeCloseTo(1 - 2 * side - (1 - 3 * side) * f * f, 12)
  }
})
