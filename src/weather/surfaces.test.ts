import * as T from 'three'
import { expect, it } from 'vitest'
import { weather } from '../env/weather'

it('binds each streamed surface material once and stops listening when the world is released', () => {
  const scene = new T.Scene()
  const field = new T.Texture()
  const light = weather(scene, field)
  light.system.update(new T.PerspectiveCamera())
  const ground = new T.MeshLambertMaterial()
  const channel = new T.ShaderMaterial()
  const tile = () => {
    const mesh = new T.Mesh(new T.BufferGeometry(), ground)
    mesh.geometry.setAttribute('biome', new T.Float32BufferAttribute([], 4))
    const river = new T.Mesh(new T.BufferGeometry(), channel)
    river.geometry.setAttribute('flow', new T.Float32BufferAttribute([], 4))
    mesh.add(river)
    return mesh
  }
  const before = ground.onBeforeCompile
  scene.add(tile())
  const patched = ground.onBeforeCompile
  expect(patched).not.toBe(before)
  expect(channel.customProgramCacheKey()).toContain('mist-water')
  scene.add(tile())
  expect(ground.onBeforeCompile).toBe(patched)
  const aircraft = new T.Mesh(new T.PlaneGeometry(), new T.MeshStandardMaterial())
  scene.add(aircraft)
  expect(aircraft.material.onBeforeCompile).toBe(before)
  const sky = scene.children.find(
    (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
  ) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  sky.material.dispose()
  const late = tile()
  late.material = new T.MeshLambertMaterial()
  scene.add(late)
  expect(late.material.onBeforeCompile).toBe(before)
})
