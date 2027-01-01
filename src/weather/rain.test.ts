import * as T from 'three'
import { expect, it } from 'vitest'
import { canCompile, shaderFunction, validate } from '../../tests/shaderProbe'
import { Atmosphere } from './atmosphere'
import { precipitation } from './precipitation'
import { RainMap, rainMapLib, rainSpan, struck } from './rainMap'
import { impactWeather } from './impacts'
import { splashLib } from './splashes'

const lib = (name: string, globals = {}) => shaderFunction(splashLib, name, globals)
const landed = lib('wxLanded')

it('ends a drop strictly below the surface it met', () => {
  // The guide's worked case: a pad at 10 m, the drop stepped to 9.8 m.
  expect(landed(9.8, 10)).toBe(1)
  expect(landed(10 + 0.05, 10)).toBe(0)
  expect(landed(10 + 0.05 - 2e-9, 10)).toBe(1)
  expect(landed(10.5, 10)).toBe(0)
})

it('opens a crown as its ring spreads and loses the crown first', () => {
  const crown = lib('wxCrownLife'), radius = lib('wxRadius')
  expect(crown(0)).toBe(0)
  expect(crown(.2)).toBeCloseTo(.7)
  expect(crown(.4)).toBe(1)
  expect(radius(0)).toBeLessThan(.01)
  expect(radius(.8)).toBeGreaterThan(radius(.4))
  expect(radius(1)).toBeLessThan(.16)
  expect(lib('wxFrameOf')(.5)).toBe(2)
  expect(lib('wxFrameBlend')(.5)).toBe(.5)
  const drops = new T.Vector2()
  impactWeather(drops, 1024 * 500 + .125, .75)
  expect(drops.toArray()).toEqual([.125, .75])
})

it('lets hard runways throw a larger crown than their soft shoulders', () => {
  const s = stage(), map = new RainMap(s.scene)
  map.capture(s.renderer, new T.Vector3())
  const ground = (s.drawn[0][0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>).material
  expect(ground.defines.GROUND).toBeDefined()
  const bed = shaderFunction(ground.fragmentShader, 'wxBed')
  expect([1, 2, 3, 4, 5].map(k => bed(k, -1))).toEqual([.5, 0, 0, .5, .5])
  expect(bed(1, .1)).toBe(0)
  map.dispose()
})

/** The map as the capture shader fills it, read back through the shader's own lookup. */
function tops(pads: { x: number; z: number; w: number; d: number; y: number }[], centre: T.Vector3) {
  const frame = { x: centre.x, y: centre.y, z: centre.z, w: 1 / rainSpan }
  const size = 256, texels = new Map<number, number>()
  for (const p of pads)
    for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) {
      // Texel to clip space to world, inverting gl_Position in the capture.
      const x = centre.x + (((i + 0.5) / size) * 2 - 1) / (2 * frame.w), z = centre.z + (((j + 0.5) / size) * 2 - 1) / (2 * frame.w)
      if (Math.abs(x - p.x) < p.w / 2 && Math.abs(z - p.z) < p.d / 2)
        texels.set(j * size + i, Math.max(texels.get(j * size + i) ?? -Infinity, p.y - frame.y))
    }
  const globals = { wxRainFrame: frame }
  const u = lib('wxRainU', globals), v = lib('wxRainV', globals)
  return Object.assign((x: number, z: number) => {
    const h = texels.get(Math.floor(v(z) * size) * size + Math.floor(u(x) * size))
    return h === undefined ? undefined : h + frame.y
  }, { u, v })
}

it('reads each pad at its own place, so a mirrored map cannot pass', () => {
  const at = tops([{ x: 10, z: -6, w: 2, d: 2, y: 4 }, { x: -10, z: 9, w: 2, d: 2, y: 7 }], new T.Vector3(0, 2, 0))
  expect(at(10, -6)).toBe(4)
  expect(at(-10, 9)).toBe(7)
  expect(at(10, 6)).toBeUndefined()
  expect(at(-10, -9)).toBeUndefined()
  const guide = shaderFunction(splashLib, 'wxRainU', { wxRainFrame: { x: 0, z: 0, w: 1 / 100 } })
  const other = shaderFunction(splashLib, 'wxRainV', { wxRainFrame: { x: 0, z: 0, w: 1 / 100 } })
  expect([guide(4), other(0)]).toEqual([0.54, 0.5])
})

function stage() {
  const scene = new T.Scene()
  const solid = () => { const m = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial()); m.castShadow = true; return m }
  const ground = new T.Mesh(new T.PlaneGeometry(), new T.MeshLambertMaterial())
  ground.geometry.setAttribute('airfield', new T.Float32BufferAttribute(new Float32Array(16), 4))
  ground.geometry.setAttribute('biome', new T.Float32BufferAttribute(new Float32Array(16), 4))
  const river = new T.Mesh(new T.BufferGeometry().setAttribute('flow', new T.Float32BufferAttribute(4, 4)), new T.ShaderMaterial())
  const glass = solid(), pilot = solid(), hidden = solid(), wing = solid(), crate = solid(), sky = new T.Mesh(new T.SphereGeometry(), new T.ShaderMaterial())
  glass.material.transparent = true
  pilot.userData.pilot = true
  hidden.visible = false
  const cub = new T.Group()
  cub.userData.aircraft = true
  cub.add(wing, glass)
  scene.add(ground, river, crate, cub, pilot, hidden, sky)
  const state = { target: null as unknown, clear: new T.Color(0.1, 0.2, 0.3), alpha: 0.7 }
  const drawn: T.Object3D[][] = []
  let fail = false
  const renderer = {
    autoClear: true, shadowMap: { autoUpdate: true }, info: { render: { calls: 0 } },
    getRenderTarget: () => state.target, setRenderTarget: (t: unknown) => { state.target = t },
    getClearColor: (c: T.Color) => c.copy(state.clear), getClearAlpha: () => state.alpha,
    setClearColor: (c: T.ColorRepresentation, a: number) => { state.clear.set(c); state.alpha = a },
    clear() { expect(state.alpha).toBe(0) },
    render(s: T.Scene) {
      if (fail) throw new Error('context lost')
      drawn.push([...s.children])
      renderer.info.render.calls += s.children.length
    },
  }
  return { scene, ground, river, crate, wing, cub, renderer: renderer as unknown as T.WebGLRenderer, state, drawn, break: () => { fail = true } }
}

it('draws ground, water and solid things from above and leaves out sky, glass, people and hidden objects', () => {
  const { scene, ground, river, crate, wing, renderer, drawn, state } = stage()
  const map = new RainMap(scene), at = new T.Vector3(3, 2, 4)
  expect(map.frame.w).toBe(0) // nothing to land on until something is drawn
  map.capture(renderer, at)
  const originals = drawn[0].map(d => Object.getPrototypeOf(d))
  expect(originals).toEqual([ground, river, crate, wing])
  // The originals keep their parents, layers and materials.
  expect(ground.parent).toBe(scene)
  expect(ground.material).toBeInstanceOf(T.MeshLambertMaterial)
  expect(drawn[0].every(d => (d as T.Mesh).material instanceof T.ShaderMaterial)).toBe(true)
  expect(map.frame.toArray()).toEqual([3, 2, 4, 1 / rainSpan])
  expect(map.calls).toBe(4)
  expect([state.target, state.alpha, renderer.autoClear, renderer.shadowMap.autoUpdate]).toEqual([null, 0.7, true, true])
  expect(struck(new T.Points() as unknown as T.Object3D)).toBeUndefined()
  map.dispose()
})

it('restores the renderer when a capture fails and keeps the last good map', () => {
  const s = stage(), map = new RainMap(s.scene)
  map.capture(s.renderer, new T.Vector3())
  s.break()
  expect(() => map.capture(s.renderer, new T.Vector3(30, 0, 0))).toThrow('context lost')
  expect([s.state.target, s.state.alpha, s.renderer.autoClear, s.renderer.shadowMap.autoUpdate]).toEqual([null, 0.7, true, true])
  expect(s.state.clear.toArray()).toEqual([0.1, 0.2, 0.3])
  expect(map.frame.x).toBe(0)
})

it('redraws only in rain, near the ground, when the camera has left the middle or the airplane moved', () => {
  const { scene, cub, renderer } = stage(), map = new RainMap(scene), at = new T.Vector3()
  const update = (seconds: number, raining = true, clearance = 2) => map.update(renderer, at, seconds, raining, clearance)
  expect(update(0)).toBe(false) // matrices are not posed yet
  expect(update(0, false)).toBe(false)
  expect(update(0, true, 300)).toBe(false)
  expect(update(0)).toBe(true)
  at.x = 3
  expect(update(0.5)).toBe(false)
  at.x = 5
  expect(update(0.6)).toBe(true)
  cub.position.x = 1
  cub.updateMatrixWorld()
  expect(update(0.7)).toBe(false) // at most five a second
  expect(update(0.9)).toBe(true)
  expect(update(1)).toBe(false)
  expect(map.captures).toBe(3)
})

it('splashes in rain and never in snow', () => {
  const scene = new T.Scene(), weather = new Atmosphere(), camera = new T.PerspectiveCamera()
  camera.position.y = 2
  const update = precipitation(scene, weather)
  const splash = scene.children.find(o => o.name === 'rain splashes') as T.Mesh<T.InstancedBufferGeometry>
  weather.set('snow', 0)
  update(camera)
  expect(splash.visible).toBe(false)
  weather.set('rain', 0)
  update(camera)
  expect(splash.visible).toBe(true)
  expect(splash.geometry.instanceCount).toBeGreaterThan(400)
})

it.skipIf(!canCompile)('compiles the capture, the drops and the splashes', () => {
  const scene = new T.Scene(), s = stage()
  precipitation(scene, new Atmosphere())
  for (const o of scene.children) {
    const { material } = o as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
    validate(material.vertexShader, '', 'vert')
    validate(material.fragmentShader)
  }
  const map = new RainMap(s.scene)
  map.capture(s.renderer, new T.Vector3())
  for (const o of s.drawn[0]) {
    const { material } = o as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
    const defines = Object.keys(material.defines ?? {}).map(d => `#define ${d}\n`).join('')
    validate(material.vertexShader, defines + '#define USE_INSTANCING\nin mat4 instanceMatrix;\n', 'vert')
    validate(material.fragmentShader, defines)
  }
  expect(rainMapLib.match(/texture\w*\(/g)).toHaveLength(1)
})

it('precompiles rain-map capture shaders against its target without counting a capture', async () => {
  const { scene, ground, river, crate, wing, renderer, state } = stage()
  const compiled: { target: unknown; originals: unknown[] }[] = []
  ;(renderer as unknown as { compileAsync: (s: T.Scene) => Promise<void> }).compileAsync = async (s: T.Scene) => {
    compiled.push({ target: state.target, originals: s.children.map(d => Object.getPrototypeOf(d)) })
  }
  const map = new RainMap(scene)
  await map.precompile(renderer)
  expect(compiled).toHaveLength(1)
  expect(compiled[0].target).toBe(map.target)
  expect(compiled[0].originals.slice(0, 4)).toEqual([ground, river, crate, wing])
  expect(state.target).toBeNull()
  expect(map.captures).toBe(0)
  expect(map.frame.w).toBe(0)
  map.dispose()
})

it('uses the air at the observer, subtracting walking motion but never a camera cut', () => {
  const scene = new T.Scene(), weather = new Atmosphere(), camera = new T.PerspectiveCamera()
  const update = precipitation(scene, weather)
  weather.set({ wx: 7, wz: -4, rain: .5, snow: .5, gust: 2 }, 0)
  weather.advance(.5, { x: -560, y: 440, z: 900, speed: 0 })
  const atPlane = weather.wind.clone()
  update(camera)
  for (const x of [1, 850]) {
    weather.time += .5
    camera.position.x = x
    update(camera)
    const air = weather.windAt(x, 0, 0)
    expect(air.distanceTo(atPlane)).toBeGreaterThan(1)
    for (const [i, speed] of [9, 1.4].entries()) {
      const { material, visible } = scene.children[i] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
      expect(visible).toBe(true)
      const expected = air.clone().sub(new T.Vector3(x === 1 ? 2 : 0, speed, 0))
      expect(material.uniforms.relative.value.distanceTo(expected)).toBeLessThan(1e-6)
    }
    expect(weather.wind).toEqual(atPlane)
  }
})

it('filters fine streaks at the viewport pixel size both with and without a depth pass', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(), weather = new Atmosphere()
  const update = precipitation(scene, weather)
  weather.set({ rain: .6, snow: .4 }, 0)
  update(camera)
  const pair = scene.children.slice(0, 2) as T.Mesh<T.BufferGeometry, T.ShaderMaterial>[]
  const sizes = () => pair.map(o => o.material.uniforms.invRes.value.toArray())
  const renderer = {
    getCurrentViewport: (v: T.Vector4) => v.set(0, 0, 1280, 720),
    getDrawingBufferSize: (v: T.Vector2) => v.set(1920, 1080),
    render: () => expect(sizes()).toEqual(Array(2).fill([1 / 1920, 1 / 1080])),
  } as unknown as T.WebGLRenderer
  for (const o of pair) o.onBeforeRender(renderer, scene, camera, o.geometry, o.material, new T.Group())
  expect(sizes()).toEqual(Array(2).fill([1 / 1280, 1 / 720]))
  update.layers.renderDeferred(renderer, camera, new T.DepthTexture(1, 1))
})
