import * as T from 'three'
import { afterEach, expect, it } from 'vitest'
import { glsl } from '../../tests/glsl'
import { canCompile, shaderFunction, validate } from '../../tests/shaderProbe'
import { trackUniforms } from '../fx/tracks/shader'
import { laying, lieAt } from '../sim/lie'
import { canopyAt } from '../worldsim'
import { rockMaterial } from './alpine/rocks'
import { sward } from './flora/sward'
import { PlantWind } from './flora/wind'
import { branchMaterial } from './forest'
import { shoulders } from './shoulders'
import { capLib, laySnow, Load, loaded, snowUniforms, trodLib } from './snowCover'
import { understory } from './understory'
import { weather } from './weather'

const frame = snowUniforms.snowFrame.value, map = snowUniforms.snowShare.value
afterEach(() => laySnow({ x: 0, z: 0 }, { fresh: 0, blowX: 0, blowZ: 0 }))

it('keeps the same share of the snow round the eye as the wheels feel, and does nothing without snow', () => {
  const eye = { x: 330, z: -410 }, before = map.version
  laySnow(eye, { fresh: 0, blowX: 0.7, blowZ: -0.3 })
  expect(map.version).toBe(before)
  expect(frame.w).toBe(0)
  laySnow(eye, { fresh: 0.3, blowX: 0.7, blowZ: -0.3 })
  expect(map.version).toBe(before + 1)
  const { data, width } = map.image, seen = new Set<number>()
  for (const [x, z] of [[328, -408], [360, -440], [280, -352]]) {
    const u = (x - frame.x) * frame.z * width - 0.5, v = (z - frame.y) * frame.z * width - 0.5
    expect(Math.abs(u - Math.round(u)) + Math.abs(v - Math.round(v))).toBeLessThan(1e-9)
    const { share } = laying(lieAt(x, z), 0.7, -0.3, canopyAt(x, z), 0)
    expect((data as Uint8Array)[Math.round(v) * width + Math.round(u)] / 255 * 2.4).toBeCloseTo(share, 1)
    seen.add(Math.round(share * 50))
  }
  expect(seen.size).toBeGreaterThan(1)
  // Deeper snow and a step to the side need no new survey.
  laySnow({ x: eye.x + 3, z: eye.z }, { fresh: 0.4, blowX: 0.7, blowZ: -0.3 })
  expect(map.version).toBe(before + 1)
  expect(frame.w).toBe(0.4)
  laySnow({ x: eye.x + 60, z: eye.z }, { fresh: 0.4, blowX: 0.7, blowZ: -0.3 })
  expect(map.version).toBe(before + 2)
})

it('lays snow on what faces the sky, more as it deepens, and never on a wall', () => {
  const cap = shaderFunction(capLib, 'snowCap')
  expect(cap(1, 0, 0.5)).toBe(0)
  expect(cap(1, 0.1, 0.5)).toBe(1)
  for (const depth of [0.02, 0.1, 0.6]) for (const rough of [0, 0.5, 1]) expect(cap(0.2, depth, rough)).toBe(0)
  // A pitched roof is bare under a dusting and white under a hand's depth.
  expect(cap(0.8, 0.01, 0.5)).toBeLessThan(0.2)
  expect(cap(0.8, 0.1, 0.5)).toBe(1)
})

it('lays plants along a track, whichever way it runs, and lets a lone print lie as it will', () => {
  const run = (heading: number, long: number) => {
    const s = Math.sin(heading), c = Math.cos(heading)
    const { trodWay } = glsl(trodLib, {
      trackMask: 0, trackRing: [[-16, -16, 1 / 32, 1], [-64, -64, 1 / 128, 1]],
      textureLod: (_: unknown, [u, v]: number[]) => {
        const x = u * 32 - 16, z = v * 32 - 16
        return Math.abs(x * s - z * c) < 0.1 && Math.abs(x * c + z * s) < long ? [0.2, 0, 0, 0.26] : [0, 0, 0, 0]
      },
    })
    const out = trodWay([0, 0], [0.6, 0.8]) as number[]
    return { out, along: Math.abs(out[0] * c + out[1] * s) }
  }
  for (let heading = 0; heading < Math.PI; heading += Math.PI / 12) expect(run(heading, 9).along).toBeGreaterThan(0.9)
  expect(run(0.4, 0.15).out).toEqual([0.6, 0.8])
})

it('compiles every plant, log and rock with the weather, and gives them the one depth of snow', () => {
  const scene = new T.Scene(), shade = new T.Texture(), { system } = weather(scene, shade)
  const array = { value: new T.DataArrayTexture() }
  const ground = branchMaterial({ map: shade }, new PlantWind(), shade)
  const materials: [T.Material, typeof T.ShaderLib.basic, string][] = [
    [ground, T.ShaderLib.lambert, '#define USE_INSTANCING\n#define USE_MAP\n#define MAP_UV uv\n#define USE_COLOR\n#define USE_ALPHATEST\n#define DOUBLE_SIDED\n'],
    [understory(shade, shade, array), T.ShaderLib.basic, '#define USE_MAP\n#define MAP_UV uv\n#define USE_COLOR\n'],
    [rockMaterial({ albedo: array, normal: array }), T.ShaderLib.lambert, '#define USE_INSTANCING\n#define USE_INSTANCING_COLOR\n'],
  ]
  for (const [m] of materials) scene.add(new T.Mesh(new T.BufferGeometry(), m))
  sward(scene, shade, new PlantWind())
  shoulders(scene)
  for (const mesh of scene.children.filter((o): o is T.Mesh<T.BufferGeometry, T.Material> => o instanceof T.Mesh && o.renderOrder === 2).slice(0, 2))
    materials.push([mesh.material, T.ShaderLib.lambert, '#define USE_COLOR\n#define DOUBLE_SIDED\n'])
  const sod = scene.getObjectByName('turf')!.children[0] as T.Mesh<T.BufferGeometry, T.Material>
  materials.push([sod.material, T.ShaderLib.lambert, '#define USE_COLOR\n#define DOUBLE_SIDED\n'])
  expect(materials).toHaveLength(6)
  system.update(new T.PerspectiveCamera())
  const lights = '#define NUM_DIR_LIGHTS 1\n#define NUM_SPOT_LIGHTS 0\n#define NUM_HEMI_LIGHTS 1\n#define NUM_DIR_LIGHT_SHADOWS 0\n'
  for (const [i, [m, lib, defines]] of materials.entries()) {
    const shader = { ...lib, uniforms: {} } as unknown as T.WebGLProgramParametersWithUniforms
    m.onBeforeCompile(shader, {} as T.WebGLRenderer)
    expect(shader.uniforms.snowFrame).toBe(snowUniforms.snowFrame)
    if (i !== 2) expect(shader.uniforms.trackMask).toBe(trackUniforms.trackMask)
    // Only solid things wear a cap. Grass has its own snow on the tips.
    expect(shader.fragmentShader.includes('=wxCap(') || shader.fragmentShader.includes('= wxCap(')).toBe(i < 3)
    if (!canCompile) continue
    const color = defines.includes('USE_COLOR') ? 'attribute vec3 color;\n' : ''
    const instance = defines.includes('USE_INSTANCING\n') ? 'attribute mat4 instanceMatrix;\n' : ''
    const tint = defines.includes('INSTANCING_COLOR') ? 'attribute vec3 instanceColor;\n' : ''
    validate(instance + tint + color + shader.vertexShader, 'precision highp sampler2DArray;\n' + lights + defines, 'vert')
    validate(shader.fragmentShader, 'precision highp sampler2DArray;\n' + lights + defines, 'frag')
  }
})

it('snows on the airplane while it stands, blows it clean on the roll and thaws it with the ground', () => {
  let roofed = false
  const load = new Load(), air = { lying: { x: 0 }, slush: 0, speed: 0 }, run = (seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) load.update(air, roofed, 1 / 60)
  }
  run(1)
  expect(load.uniform.value).toBe(0)
  // A storm slept through lies as deep on the wing as on the ramp.
  air.lying.x = 0.1
  run(1)
  expect(load.uniform.value).toBeCloseTo(0.1)
  air.lying.x = 0.05
  run(1)
  expect(load.uniform.value).toBeCloseTo(0.05)
  air.speed = 1.5
  run(20)
  expect(load.uniform.value).toBeCloseTo(0.05)
  air.speed = 20
  run(20)
  expect(load.uniform.value).toBeLessThan(0.0005)
  // Back on snowy ground under a clear sky it stays clean. A shower dusts it again.
  air.speed = 0
  run(30)
  expect(load.uniform.value).toBeLessThan(0.0005)
  air.slush = 1
  run(30)
  expect(load.uniform.value).toBeGreaterThan(0.01)
})

it('keeps the airplane bare through a storm in the hangar, and as it was when it came in', () => {
  const load = new Load(), air = { lying: { x: 0.05 }, slush: 1, speed: 0 }
  const run = (roofed: boolean) => { for (let i = 0; i < 600; i++) load.update(air, roofed, 1 / 60) }
  run(true)
  air.lying.x = 0.2
  run(true)
  expect(load.uniform.value).toBe(0)
  // Out on the ramp it takes only what falls from then on.
  air.slush = 0
  run(false)
  expect(load.uniform.value).toBe(0)
  air.lying.x = 0.25
  run(false)
  expect(load.uniform.value).toBeCloseTo(0.05)
  air.lying.x = 0.4
  run(true)
  expect(load.uniform.value).toBeCloseTo(0.05)
})

it('keeps the snow on every paint made from an outer paint', () => {
  const paint = loaded(new T.MeshPhysicalMaterial()), copy = paint.clone().clone()
  const shader = { uniforms: {}, fragmentShader: '#include <lights_physical_fragment>', vertexShader: '' }
  copy.onBeforeCompile(shader as T.WebGLProgramParametersWithUniforms, {} as T.WebGLRenderer)
  expect(shader.fragmentShader).toContain('wxPowder')
  expect(copy.customProgramCacheKey()).toBe(paint.customProgramCacheKey())
})
