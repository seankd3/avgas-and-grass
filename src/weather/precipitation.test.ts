import * as T from 'three'
import { WebGPURenderer, WGSLNodeBuilder } from 'three/webgpu'
import { expect, it } from 'vitest'
import { Atmosphere } from './atmosphere'
import { worldDepthMax } from '../render/depth'
import { precipitation } from './precipitation'

function flight() {
  const scene = new T.Scene()
  const weather = new Atmosphere()
  weather.set('snow', 0)
  const camera = new T.PerspectiveCamera(70, 1.6, 0.45, 50000)
  camera.coordinateSystem = T.WebGPUCoordinateSystem
  camera.position.set(12, 320, -264)
  camera.rotation.set(0.3, 1.1, 0.35)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  const drops = precipitation(scene, weather)
  drops(camera)
  const source = scene.children[0] as T.Mesh<T.InstancedBufferGeometry, T.Material>
  const depth = new T.DepthTexture(1, 1, T.FloatType)
  return { scene, weather, camera, drops, source, depth }
}

it('moves the existing draw after whiteout without changing the weather or drawing twice', () => {
  const { weather, camera, drops, source, depth } = flight()
  const { snow, visibility } = weather.sample(camera.position)
  expect(visibility).toBeLessThan(60)
  expect(snow).toBeGreaterThan(0.7)
  expect(source.visible).toBe(true)
  const overlay = drops.overlay(depth)
  overlay.update(camera, 0.94)
  expect(overlay.mesh.geometry).toBe(source.geometry)
  expect(overlay.mesh.geometry.instanceCount).toBe(Math.ceil(28000 * snow))
  expect(overlay.mesh.material.userData.uniforms.fallen).toBe(source.material.userData.uniforms.fallen)
  expect(overlay.mesh.renderOrder).toBeGreaterThan(0)
  expect(overlay.mesh.material.depthWrite).toBe(false)
  expect(overlay.mesh.material.depthTest).toBe(false)
  expect(source.visible).toBe(false)
  expect(overlay.mesh.visible).toBe(true)
  source.material.visible = false
  overlay.update(camera, 0.94)
  expect(overlay.mesh.visible).toBe(false)
  source.material.visible = true

  for (const preset of ['clear', 'rain', 'snow'] as const) {
    weather.set(preset, 0)
    drops(camera)
    overlay.update(camera, 1)
    expect(source.visible).toBe(false)
    expect(overlay.mesh.visible).toBe(preset !== 'clear')
    const air = weather.sample(camera.position)
    expect(overlay.mesh.geometry.instanceCount).toBe(Math.ceil(28000 * (air.rain + air.snow)))
  }
  camera.position.y = 4600
  drops(camera)
  overlay.update(camera, 1)
  expect(overlay.mesh.visible).toBe(false)
  overlay.dispose()
  expect(source.visible).toBe(false)
})

it('releases only the post material when quality changes and restores the original depth test', () => {
  const { drops, depth, source } = flight()
  const quad = new T.Group()
  const first = drops.overlay(depth)
  quad.add(first.mesh)
  let released = 0
  first.mesh.material.addEventListener('dispose', () => released++)
  first.mesh.geometry.addEventListener('dispose', () => { throw new Error('released shared geometry') })
  depth.addEventListener('dispose', () => { throw new Error('released post depth') })

  const next = drops.overlay(depth)
  quad.add(next.mesh)
  first.dispose()
  expect(quad.children).toEqual([next.mesh])
  expect(released).toBe(1)
  expect(source.visible).toBe(false)
  next.dispose()
  expect(quad.children).toHaveLength(0)
  expect(source.visible).toBe(true)
  expect(source.material.depthTest).toBe(true)
  expect(source.material.depthWrite).toBe(false)
})

it.each([false, true])('compiles the world lens and one depth comparison with reversed=%s', reversedDepthBuffer => {
  const { scene, camera, drops, depth, source } = flight()
  const renderer = new WebGPURenderer({ reversedDepthBuffer, canvas: { width: 1, height: 1 } as HTMLCanvasElement })
  Object.assign(renderer, { hasFeature: () => false, _bindings: undefined })
  Object.assign(renderer.backend, { renderer })
  function build(mesh: T.Mesh, lens: T.Camera) {
    const graph = new WGSLNodeBuilder(mesh, renderer) as WGSLNodeBuilder & {
      build(): void; vertexShader: string; fragmentShader: string
      uniforms: Record<'vertex' | 'fragment', { node: { value: unknown } }[]>
    }
    Object.assign(graph, { scene, camera: lens })
    graph.build()
    return graph
  }

  const overlay = drops.overlay(depth)
  const graph = build(overlay.mesh, new T.OrthographicCamera())
  overlay.update(camera, 0.91)
  const matrices = graph.uniforms.vertex.map(u => u.node.value).filter(v => v instanceof T.Matrix4)
  expect(matrices).toContainEqual(camera.matrixWorldInverse)
  expect(matrices).toContainEqual(camera.projectionMatrix)
  expect(graph.uniforms.fragment.map(u => u.node.value)).toContain(0.91)
  camera.rotation.y += 0.4
  camera.near = 0.045
  camera.updateMatrixWorld()
  camera.updateProjectionMatrix()
  overlay.update(camera, 0.82)
  expect(matrices).toContainEqual(camera.matrixWorldInverse)
  expect(matrices).toContainEqual(camera.projectionMatrix)
  expect(graph.uniforms.fragment.map(u => u.node.value)).toContain(0.82)
  if (reversedDepthBuffer) {
    const assignment = graph.vertexShader.match(/vPrecipDepth = \( \( \w+\.z \/ \w+\.w \) \* ([\d.]+) \)/)
    expect(Number(assignment?.[1])).toBe(worldDepthMax)
  } else {
    expect(graph.vertexShader).toMatch(/vPrecipDepth = \( \w+\.z \/ \w+\.w \)/)
  }
  expect(graph.fragmentShader.match(/\btexture(?:Load|Sample\w*)\(/g)).toHaveLength(1)
  expect(graph.fragmentShader).toMatch(reversedDepthBuffer ? /vPrecipDepth < [^{}]+\{\s*discard;/ : /vPrecipDepth > [^{}]+\{\s*discard;/)
  expect(graph.fragmentShader).not.toContain('frag_depth')
  overlay.dispose()
  const fallback = build(source, camera)
  expect(fallback.vertexShader).toContain('cameraProjectionMatrix')
  expect(fallback.fragmentShader).not.toContain('texture_depth')
})
