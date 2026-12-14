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
  expect(channel.blendSrc).toBe(T.SrcAlphaFactor)
  expect(channel.blendDstAlpha).toBe(T.OneFactor)
  scene.add(tile())
  expect(ground.onBeforeCompile).toBe(patched)
  const aircraft = new T.Mesh(new T.PlaneGeometry(), new T.MeshStandardMaterial())
  const root = new T.Group()
  scene.add(root)
  root.add(aircraft)
  expect(aircraft.material.onBeforeCompile).not.toBe(before)
  const sky = scene.children.find(
    (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
  ) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  sky.material.dispose()
  expect(aircraft.material.onBeforeCompile).toBe(before)
  expect(ground.onBeforeCompile).toBe(before)
  const late = tile()
  late.material = new T.MeshLambertMaterial()
  scene.add(late)
  expect(late.material.onBeforeCompile).toBe(before)
})

it('keeps the same world fog on both sides of the deck and preserves foliage coverage', () => {
  const scene = new T.Scene()
  const { system } = weather(scene, new T.Texture())
  system.set('freezingFog', 0)
  const camera = new T.PerspectiveCamera()
  const leaves = new T.MeshBasicMaterial({ alphaToCoverage: true })
  const crowns = new T.PointsMaterial({ alphaToCoverage: true })
  scene.add(new T.InstancedMesh(new T.PlaneGeometry(), leaves, 1))
  system.update(camera)
  scene.add(new T.Points(new T.BufferGeometry(), crowns))
  const sky = scene.children.find(
    (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
  ) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  const { wxAir, wxHaze, wxDeck } = sky.material.uniforms
  const state = () => [wxAir, wxHaze, wxDeck].map((u) => u.value.toArray())
  const below = state()
  for (const height of [70, 134, 310]) {
    camera.position.y = height
    system.update(camera)
    expect(state()).toEqual(below)
  }
  for (const [material, source] of [[leaves, T.ShaderLib.basic], [crowns, T.ShaderLib.points]] as const) {
    const shader = { ...source, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    material.onBeforeCompile(shader, {} as T.WebGLRenderer)
    expect(shader.uniforms.wxDeck).toBe(wxDeck)
    expect(shader.vertexShader).toContain('mvPosition.xyz')
    expect(shader.fragmentShader).not.toContain('#include <fog_fragment>')
    expect(shader.fragmentShader).toMatch(/wxIntegrate\(gl_FragColor.rgb[^]*#include <tonemapping_fragment>/)
    expect(material.alphaToCoverage).toBe(true)
    expect(material.blending).toBe(T.CustomBlending)
    expect(material.blendSrcAlpha).toBe(T.ZeroFactor)
    expect(material.blendDstAlpha).toBe(T.OneFactor)
  }
  sky.material.dispose()
  expect(crowns.blending).toBe(T.NormalBlending)
})
