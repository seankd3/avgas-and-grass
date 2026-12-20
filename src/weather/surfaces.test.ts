import * as T from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { expect, it } from 'vitest'
import { weather } from '../env/weather'
import { getSceneWeather } from '../tsl/atmosphere'
import { setSurfaceMaterial } from './sky'

it('installs native WebGPU scene.fogNode and sun.colorNode and cleans them up on dispose', () => {
  const scene = new T.Scene()
  const field = new T.Texture()
  const { system } = weather(scene, field)
  const sun = system.sun
  system.update(new T.PerspectiveCamera())
  const s = scene as T.Scene & { fogNode?: unknown }
  const l = sun as T.DirectionalLight & { colorNode?: unknown }
  expect(s.fogNode).toBeTruthy()
  expect(l.colorNode).toBeTruthy()
  expect(getSceneWeather(scene)).toBeTruthy()

  // setSurfaceMaterial swaps materials cleanly without any onBeforeCompile monkeypatching.
  const mesh = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial())
  const next = new T.MeshBasicMaterial()
  setSurfaceMaterial(mesh, next)
  expect(mesh.material).toBe(next)

  const sky = scene.children.find(
    (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
  ) as T.Mesh<T.SphereGeometry, T.Material>
  sky.material.dispose()
  expect(s.fogNode).toBeNull()
  expect(l.colorNode).toBeNull()
  mesh.geometry.dispose()
  next.dispose()
  field.dispose()
})

it('tracks whiteout opacity through snow deck and clears above or in clear air', () => {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera()
  const { system, clouds } = weather(scene, new T.Texture())
  const volume = clouds.volumetric
  const renderer = {
    autoClear: true,
    getRenderTarget: () => null,
    setRenderTarget() {},
    render() {},
  } as unknown as WebGPURenderer

  system.set('snow', 0)
  camera.position.set(12, 320, -264)
  camera.updateMatrixWorld()
  system.update(camera)
  volume.renderSky(renderer, camera, 800, 600)
  expect(volume.whiteout).toBeGreaterThan(0.7)

  camera.position.set(12, 1300, -264)
  camera.updateMatrixWorld()
  system.update(camera)
  volume.renderSky(renderer, camera, 800, 600)
  expect(volume.whiteout).toBeLessThan(0.1)

  system.set('clear', 0)
  camera.position.set(12, 320, -264)
  camera.updateMatrixWorld()
  system.update(camera)
  volume.renderSky(renderer, camera, 800, 600)
  expect(volume.whiteout).toBe(0)

  const sky = scene.children.find(
    (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
  ) as T.Mesh<T.SphereGeometry, T.Material>
  sky.material.dispose()
})
