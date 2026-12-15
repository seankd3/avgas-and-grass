import * as T from 'three'
import { expect, it } from 'vitest'
import { shoulders } from '../env/shoulders'
import { understory } from '../env/understory'
import { treeline } from '../env/treeline'
import { cascades } from '../env/water/cascades'
import { vertexShader as riverVert, fragmentShader as riverFrag } from '../env/water/shader'
import { grass } from '../fx/brush'
import { rotation } from '../fx/engine'
import { propeller } from '../sim/gear'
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

function compile(material: T.Material, source: { vertexShader: string; fragmentShader: string }) {
  const shader = {
    vertexShader: source.vertexShader,
    fragmentShader: source.fragmentShader,
    uniforms: {},
  } as T.WebGLProgramParametersWithUniforms
  material.onBeforeCompile(shader, {} as T.WebGLRenderer)
  return shader
}

it('keeps the wind and spinning disc inside the fog when effects restart on retained meshes', () => {
  const scene = new T.Scene()
  const { system } = weather(scene, new T.Texture())
  shoulders(scene)
  const plot = scene.children.find(o => o.renderOrder === 2) as T.Mesh
  const root = new T.Group(), hub = new T.Group()
  const disc: T.Mesh = new T.Mesh(new T.CircleGeometry(propeller.radius), new T.MeshBasicMaterial())
  hub.add(new T.Group())
  root.add(hub, disc)
  scene.add(root)
  const original = plot.material
  const camera = new T.PerspectiveCamera()
  system.set('freezingFog', 0)
  for (let pass = 0; pass < 2; pass++) {
    const blades = grass(scene)!, prop = rotation(root)!
    system.update(camera)
    const brush = compile(plot.material as T.Material, T.ShaderLib.basic)
    const spinning = compile(disc.material as T.Material, disc.material as T.ShaderMaterial)
    expect(brush.vertexShader).toContain('uniform vec4 wash')
    expect(spinning.vertexShader).toContain('vec4 mvPosition')
    expect(brush.uniforms.wxDeck).toBeDefined()
    expect(spinning.uniforms.wxDeck).toBe(brush.uniforms.wxDeck)
    for (const shader of [brush, spinning]) {
      expect(shader.fragmentShader.match(/wxIntegrate\(gl_FragColor.rgb/g)).toHaveLength(1)
    }
    prop.dispose()
    blades.dispose()
    expect(plot.material).toBe(original)
  }
})

it('attenuates additive light without adding a second copy of the air over the background', () => {
  const scene = new T.Scene(), holder = new T.Mesh()
  const { system } = weather(scene, new T.Texture())
  scene.add(holder)
  system.update(new T.PerspectiveCamera())
  const lamp = new T.SpriteMaterial({ blending: T.AdditiveBlending })
  const smoke = new T.SpriteMaterial()
  holder.add(new T.Sprite(lamp), new T.Sprite(smoke))
  const glow = compile(lamp, T.ShaderLib.sprite), plume = compile(smoke, T.ShaderLib.sprite)
  expect(glow.uniforms.wxHaze).toBeDefined()
  expect(glow.uniforms.wxHaze).toBe(plume.uniforms.wxHaze)
  expect(lamp.customProgramCacheKey()).not.toBe(smoke.customProgramCacheKey())
  expect(glow.fragmentShader).toContain('gl_FragColor.rgb*fogged.a')
  expect(plume.fragmentShader).toContain('result=fogged.rgb')
})

it('dusts brush and distant crowns with the same snow as the sky without replacing coverage', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const atlas = new T.Texture()
  const brush = new T.Mesh(new T.PlaneGeometry(), understory(atlas, new T.Texture()))
  const trees = treeline()(0, 0, { roots: new Float32Array([0, 0, -950]), trees: new Float32Array([1, 16]) })!
  scene.add(brush, trees)
  system.set('snow', 0)
  system.update(camera)
  const cover = compile(brush.material, T.ShaderLib.basic)
  const crowns = compile(trees.material, T.ShaderLib.points)
  expect(cover.uniforms.wxSnow.value).toBe(1)
  expect(crowns.uniforms.wxSnow).toBe(cover.uniforms.wxSnow)
  expect(cover.fragmentShader).toContain('diffuseColor.a *= coverFade')
  expect(crowns.fragmentShader).toContain('foliage(sampleColor,visibility)')
  for (const shader of [cover, crowns]) {
    expect(shader.fragmentShader).toMatch(/foliageSnow\(diffuseColor\.rgb,wxSnow\)[^]*wxIntegrate\(gl_FragColor\.rgb/)
  }
  system.set('clear', 0)
  system.update(camera)
  expect(crowns.uniforms.wxSnow.value).toBe(0)
})

it('skips wxIntegrate on non-fog interior materials while preserving daylight envMap scaling', () => {
  const scene = new T.Scene()
  const { system } = weather(scene, new T.Texture())
  const cabin = new T.MeshStandardMaterial({ fog: false, envMap: new T.Texture(), envMapIntensity: 0.8 })
  const origCompile = cabin.onBeforeCompile
  scene.add(new T.Mesh(new T.PlaneGeometry(), cabin))
  system.clock.setTime(2)
  system.update(new T.PerspectiveCamera())
  expect(cabin.onBeforeCompile).toBe(origCompile)
  expect(cabin.envMapIntensity).toBeLessThan(0.8)
  const sky = scene.children.find(
    (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
  ) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  sky.material.dispose()
  expect(cabin.envMapIntensity).toBe(0.8)
})

it('fogs sceneLit cascade and mist shaders without double-multiplying wxLight and uses billboard mvPosition for mist', () => {
  const scene = new T.Scene(), field = new T.Texture()
  const { system } = weather(scene, field)
  cascades(scene, field, { value: 0 })
  system.update(new T.PerspectiveCamera())
  const meshes = scene.children.filter(
    (o): o is T.Mesh => o instanceof T.Mesh && o.material instanceof T.ShaderMaterial && !!o.material.userData?.sceneLit,
  )
  expect(meshes.length).toBeGreaterThanOrEqual(2)
  const mistMesh = meshes.find((m) => m.geometry instanceof T.PlaneGeometry)!
  const fallMesh = meshes.find((m) => !(m.geometry instanceof T.PlaneGeometry))!
  expect(mistMesh).toBeDefined()
  expect(fallMesh).toBeDefined()
  for (const mesh of [mistMesh, fallMesh]) {
    const mat = mesh.material as T.ShaderMaterial
    const compiled = compile(mat, mat)
    expect(compiled.fragmentShader).toContain('wxIntegrate(gl_FragColor.rgb')
    expect(compiled.fragmentShader).not.toContain('gl_FragColor.rgb *= wxLight;')
  }
  const compiledMist = compile(mistMesh.material as T.ShaderMaterial, mistMesh.material as T.ShaderMaterial)
  expect(compiledMist.vertexShader).toContain('wxRay=(vec4(mvPosition.xyz,0.)*viewMatrix).xyz;')
  const sky = scene.children.find(
    (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
  ) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  sky.material.dispose()
})

it('preserves single-pass fog on planar water reflections and mirrors negative reflector altitudes', () => {
  const scene = new T.Scene(), field = new T.Texture()
  const { system } = weather(scene, field)
  const waterMat = new T.ShaderMaterial({ vertexShader: riverVert, fragmentShader: riverFrag })
  const geom = new T.BufferGeometry().setAttribute('flow', new T.Float32BufferAttribute([], 4))
  scene.add(new T.Mesh(geom, waterMat))
  system.update(new T.PerspectiveCamera())
  const compiled = compile(waterMat, waterMat)
  expect(compiled.fragmentShader).toContain('mix(body,sky/wxLight,fresnel)')
  expect(compiled.fragmentShader).toContain('wxReflW*(wxReflCol*(1.-fogged.a)')
  expect(compiled.fragmentShader).toContain('exp(-abs(cameraPosition.y)/1200.)')
  expect(compiled.fragmentShader).toContain('cameraPosition.y<0. ? -(base+rim) : -80.')
  expect(compiled.fragmentShader).toContain('float h=abs(p.y);')
  const sky = scene.children.find(
    (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
  ) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  sky.material.dispose()
})
