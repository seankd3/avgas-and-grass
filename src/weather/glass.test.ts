// @ts-ignore Browser project excludes Node typings. Only the offline compiler uses this import.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { expect, it } from 'vitest'
import { sheet } from '../airframe/skin'
import { weather } from '../env/weather'
import { particles } from '../fx/particles'
import { trails } from '../fx/trails'
import { wakes } from '../fx/wake'
import { bake, rod } from '../shapes'
import { Atmosphere } from './atmosphere'
import { windshield } from './glass'
import { precipitation } from './precipitation'

function cub() {
  const root = new T.Group(),
    body = new T.Group()
  root.add(body)
  const glass = new T.MeshStandardMaterial({
    transparent: true,
    forceSinglePass: true,
    envMap: new T.Texture(),
    map: new T.Texture(),
  })
  sheet(body, glass, [-0.4, 0.32, -0.92], [0.4, 0.32, -0.92], [0.4, 1, -0.56], [-0.4, 1, -0.56])
  rod(body, glass, [0.32, 0.82, -0.22], [0.32, 0.97, -0.22], 0.01)
  bake(body, true)
  const wing = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial())
  wing.renderOrder = 1
  body.add(wing)
  const panes = body.children[0]
  return { root, panes, wing }
}

it('draws wet panes and precipitation before the wing and restores the aircraft on exit or replacement', () => {
  const w = new Atmosphere()
  const glass = windshield(new T.Texture(), w)
  const scene = new T.Scene()
  precipitation(scene, w)
  const particles = scene.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  const a = cub(),
    b = cub()
  glass(a.root)
  expect(a.wing.renderOrder).toBe(1)
  w.film = 0.7
  glass(a.root)
  const layer = a.panes.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  expect(layer.geometry.index?.count).toBe(6)
  expect(layer.visible).toBe(true)
  expect(layer.material.transparent).toBe(false)
  expect(layer.material.blending).toBe(T.CustomBlending)
  expect(layer.material.depthWrite).toBe(false)
  expect(particles.material.transparent).toBe(false)
  expect(particles.renderOrder).toBeLessThan(layer.renderOrder)
  expect(layer.renderOrder).toBeLessThan(a.wing.renderOrder)
  glass(b.root)
  expect(a.panes.children).toHaveLength(0)
  expect(a.wing.renderOrder).toBe(1)
  expect(b.wing.renderOrder).toBeGreaterThan(layer.renderOrder)
  glass()
  expect(b.wing.renderOrder).toBe(1)
  expect(b.panes.children[0].visible).toBe(false)
})

it('ices both the fixed screen and a separately hinged window, excluding sight tubes', () => {
  const w = new Atmosphere()
  w.icing = 0.94
  const glass = windshield(new T.Texture(), w)
  const { root, panes } = cub()
  const sash = cub()
  root.add(sash.root)
  glass(root)
  for (const surface of [panes, sash.panes]) {
    const frost = surface.children[0] as T.Mesh
    expect(frost.visible).toBe(true)
    expect(frost.geometry.index?.count).toBe(6)
  }
  sash.root.rotation.z = 1.2
  glass(root)
  expect(sash.panes.children).toHaveLength(1)
  expect(sash.panes.children[0].parent).toBe(sash.panes)
  glass()
  expect(panes.children[0].visible).toBe(false)
  expect(sash.panes.children[0].visible).toBe(false)
})

it('lights precipitation with the same sky light as the panes', () => {
  const w = Object.assign(new Atmosphere(), { incident: new T.Color(0.2, 0.25, 0.3) })
  const scene = new T.Scene()
  precipitation(scene, w)
  const particles = scene.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  expect(particles.material.uniforms.light.value).toBe(w.incident)
  const bare = new T.Scene()
  precipitation(bare, new Atmosphere())
  const unlit = bare.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  expect(unlit.material.uniforms.light.value.getHex()).toBe(0xffffff)
})

it('moves drops at the same speed through a rain-to-snow front early or late in a session', () => {
  // The slowest-falling rain drop with the largest sideways gust: rain and snow drift, as in the shader.
  const rain = new T.Vector3(-0.45, -1.7, 0.45),
    snow = new T.Vector3(-0.75, -0.35, 0.75)
  const travel = (start: number) => {
    const w = new Atmosphere()
    w.set('rain', 0)
    const scene = new T.Scene()
    const update = precipitation(scene, w)
    const fallen = (scene.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>).material.uniforms.fallen
      .value as T.Vector2
    const camera = new T.PerspectiveCamera()
    w.time = start
    update(camera)
    const steps: number[] = []
    let at = rain.clone().multiplyScalar(fallen.x).addScaledVector(snow, fallen.y)
    for (let k = 1; k <= 120; k++) {
      w.time += 1 / 60
      w.conditions.rain = 1 - k / 120
      w.conditions.snow = k / 120
      update(camera)
      const next = rain.clone().multiplyScalar(fallen.x).addScaledVector(snow, fallen.y)
      steps.push(next.distanceTo(at))
      at = next
    }
    expect(fallen.x + fallen.y).toBeCloseTo(2, 6)
    return steps
  }
  const early = travel(10),
    late = travel(3600)
  for (let k = 0; k < late.length; k++) {
    expect(late[k]).toBeLessThan(rain.length() / 60 + 1e-6)
    expect(late[k]).toBeCloseTo(early[k], 6)
  }
})

it('shows local rain and snow impacts before accumulation, with dry glass above the deck', () => {
  const w = new Atmosphere(), glass = windshield(new T.Texture(), w)
  const { root, panes } = cub()
  root.position.set(12, 320, -264)
  for (const preset of ['rain', 'snow'] as const) {
    w.set(preset, 0)
    glass(root)
    const layer = panes.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
    const { wet, impact } = layer.material.uniforms
    const air = w.sample(root.position)
    expect(layer.visible).toBe(true)
    expect(impact.value.toArray()).toEqual([air.rain, air.snow])
    expect(wet.value.lengthSq()).toBe(0)
    expect(w.film + w.slush + w.icing + w.condensation).toBe(0)
    root.position.y = 2500
    glass(root)
    expect(layer.visible).toBe(false)
    expect(impact.value.lengthSq()).toBe(0)
    root.position.y = 320
  }
  w.set('clear', 0)
  glass(root)
  expect(panes.children[0].visible).toBe(false)
  glass.dispose()
})

it('skips dry panes and drives draining, ram flow and crossflow from the local air mass', () => {
  const w = new Atmosphere(), glass = windshield(new T.Texture(), w)
  const { root, panes, wing } = cub()
  const plane = { x: 0, y: 50, z: 0, speed: 0, slip: 0.25 }
  glass(root)
  const layer = panes.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  const { flow, wet, streak, velocity } = layer.material.uniforms
  expect(layer.visible).toBe(false)
  expect(wet.value.lengthSq()).toBe(0)
  const step = () => {
    const across = -streak.value.y, up = flow.value.y, aft = flow.value.w
    w.advance(0.25, plane)
    root.position.copy(plane)
    glass(root)
    // The axes stretching the drops must match the distance they actually move.
    expect(-streak.value.y - across).toBeCloseTo(velocity.value.x * 0.25, 8)
    expect(flow.value.y - up).toBeCloseTo(velocity.value.y * 0.25, 8)
    expect(flow.value.w - aft).toBeCloseTo(velocity.value.z * 0.25, 8)
  }
  w.set('drizzle', 0)
  step()
  expect(layer.visible).toBe(true)
  expect(flow.value.y).toBeLessThan(0)
  expect(streak.value.y).toBe(0)
  const drizzle = streak.value.x, parked = flow.value.y
  // Taxi speed below the gravity/ram balance point still drains down while moving downwind (-X for +slip).
  plane.speed = 3.4
  plane.slip = 0.4
  const beforeTaxiY = flow.value.y, beforeTaxiX = streak.value.y
  step()
  expect(flow.value.y - beforeTaxiY).toBeLessThan(0)
  expect(-(streak.value.y - beforeTaxiX)).toBeLessThan(0)
  // At the exact vertical balance speed (~6.592 m/s), lateral crossflow still pushes downwind (-X).
  plane.speed = (0.095 / 0.49) * 34
  const beforeBalY = flow.value.y, beforeBalX = streak.value.y
  step()
  expect(Math.abs(flow.value.y - beforeBalY)).toBeLessThan(1e-6)
  expect(-(streak.value.y - beforeBalX)).toBeLessThan(0)
  plane.speed = 34
  plane.slip = 0.25
  const beforeCruiseX = streak.value.y
  step()
  expect(flow.value.z).toBe(1)
  expect(-(streak.value.y - beforeCruiseX)).toBeLessThan(0)
  const lightTravel = flow.value.y - beforeBalY, start = flow.value.y
  expect(lightTravel).toBeGreaterThan(0)
  w.set('rain', 0)
  plane.slip *= -1
  const beforeFlipX = streak.value.y
  step()
  expect(streak.value.x).toBeGreaterThan(drizzle)
  expect(-(streak.value.y - beforeFlipX)).toBeGreaterThan(0)
  expect(flow.value.y - start).toBeGreaterThan(lightTravel)
  expect(flow.value.w).toBeGreaterThan(0)
  plane.y = 2500
  step()
  expect(streak.value.x).toBe(0)
  expect(wet.value.x).toBeGreaterThan(0) // runoff persists above the deck
  w.set('clear', 0)
  w.resetAircraft()
  glass(root)
  expect(layer.visible).toBe(false)
  expect(wing.renderOrder).toBe(1)
})

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)(
  'compiles both GLSL ES 3.00 stages of the glass, sky and weather-bound particles and ribbons', () => {
    const scene = new T.Scene(), field = new T.Texture()
    const { system } = weather(scene, field)
    const { root, panes } = cub()
    scene.add(root)
    const spray = particles(scene, 8, field), others = new Set(scene.children)
    const lines = trails(scene, field), ribbon = scene.children.find(o => !others.has(o)) as T.Mesh
    wakes(scene, field)
    const wake = scene.children.find(o => ((o as T.Mesh).material as T.Material | undefined)?.name === 'Wakes') as T.Mesh
    system.film = 1
    system.update(new T.PerspectiveCamera(), root)
    const sky = scene.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
    const meshes = { glass: panes.children[0], sky, particles: spray.mesh, ribbon, wake }
    for (const [name, mesh] of Object.entries(meshes)) {
      const m = (mesh as T.Mesh).material as T.ShaderMaterial
      const shader = { vertexShader: m.vertexShader, fragmentShader: m.fragmentShader, uniforms: {} } as T.WebGLProgramParametersWithUniforms
      m.onBeforeCompile(shader, {} as T.WebGLRenderer)
      const prefix = `#version 300 es
        precision highp float;
        precision highp int;
        #define texture2D texture
        uniform vec3 cameraPosition;
        uniform mat4 viewMatrix;
        ${Object.entries(m.defines).map(([k, v]) => '#define ' + k + ' ' + v).join('\n')}
      `
      const vert = `
        #define varying out
        #define attribute in
        uniform mat4 projectionMatrix, modelViewMatrix, modelMatrix;
        in vec3 position, normal;
        in vec2 uv;
        ${shader.vertexShader}`
      const frag = `
        #define varying in
        #define gl_FragColor fragColor
        out vec4 fragColor;
        vec4 linearToOutputTexel(vec4 value){ return value; }
        ${shader.fragmentShader}`
      for (const [stage, source] of [['vert', vert], ['frag', frag]]) {
        const input = prefix + source.replace(/#include <(\w+)>/g, (_, k: keyof typeof T.ShaderChunk) => T.ShaderChunk[k])
        const result = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input, encoding: 'utf8' })
        expect(result.status, `${name} ${stage} ${result.stdout}${result.stderr}`).toBe(0)
      }
    }
    spray.dispose()
    lines.dispose()
    sky.material.dispose()
  },
)

it('precompiles the windshield shader against the default framebuffer and restores target', async () => {
  const glass = windshield(new T.Texture(), new Atmosphere())
  const prevTarget = { id: 'world' } as unknown as T.WebGLRenderTarget
  let currentTarget: T.WebGLRenderTarget | null = prevTarget
  const compiled: { target: T.WebGLRenderTarget | null; mat: unknown }[] = []
  const renderer = {
    getRenderTarget: () => currentTarget,
    setRenderTarget: (t: T.WebGLRenderTarget | null) => { currentTarget = t },
    compileAsync: async (obj: T.Object3D) => {
      compiled.push({ target: currentTarget, mat: (obj as T.Mesh).material })
    },
  } as unknown as T.WebGLRenderer
  await glass.precompile(renderer, new T.PerspectiveCamera())
  expect(compiled).toHaveLength(1)
  expect(compiled[0].target).toBeNull()
  expect((compiled[0].mat as T.ShaderMaterial).isShaderMaterial).toBe(true)
  expect(currentTarget).toBe(prevTarget)
  glass.dispose()
})
