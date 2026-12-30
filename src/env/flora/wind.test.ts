// @ts-ignore Browser project excludes Node typings. Only the offline compiler uses this import.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { afterAll, expect, it } from 'vitest'
import { glsl, matrix } from '../../../tests/glsl'
import { noise } from '../../land'
import { species } from '../boughs'
import { branchShadow } from '../forest'
import { sward } from './sward'
import { PlantWind, plantMotion } from './wind'

type V = number[]
const breeze = { wx: 6, wz: 0, gust: 1.5, snow: 0, temp: 12 }
const gale = { wx: 15, wz: 9, gust: 7, snow: 0, temp: 8 }
const calm = { wx: 0, wz: 0, gust: 0, snow: 0, temp: 15 }
function setup(conditions: typeof calm) {
  const air = { time: 0, slush: 0, conditions: { ...conditions } }
  const wind = new PlantWind(air)
  wind.update()
  const now = () => matrix(wind.uniforms.plantAir.value)
  return {
    air, wind, now,
    run(seconds: number, fps = 60) {
      for (let i = Math.round(seconds * fps); i > 0; i--) {
        air.time += 1 / fps
        wind.update()
      }
      return now()
    },
  }
}
const view = { projectionMatrix: matrix(new T.PerspectiveCamera(60, 16 / 9).projectionMatrix), plantLines: 1080 }
const field = glsl(plantMotion, view)
const { trunkSway, swaySeen, plantWind, treeMotion, plantNoise } = field
const root = [120, 14, -340]
const away = (a: V, b: V) => Math.hypot(...a.map((x, i) => x - b[i]))
const top = (air: unknown, id: number, h: number, at = root) => trunkSway(air, plantWind(air, at, 0), id, at, h, 1) as V

// The grass shader itself, fed one vertex at a time.
const scene = new T.Scene(), shade = new T.Texture()
sward(scene, shade, new PlantWind())
const fine = scene.children[0] as T.Mesh<T.InstancedBufferGeometry, T.MeshLambertMaterial>
const layers = [fine, ...fine.children as typeof fine[]]
const source = { vertexShader: '', fragmentShader: '', uniforms: {} } as unknown as T.WebGLProgramParametersWithUniforms
fine.material.onBeforeCompile(source, {} as T.WebGLRenderer)
const tuft: Record<string, unknown> = {
  ...view, cameraPosition: [3, 1.7, 0], root: [0, 0, 0, .34], turnTint: [1.1, .5], grade: [0, 0], lean: [0, 0], horizon: [39, 0],
  // Unmarked ground, until a test drives over it.
  trackMask: 0, trackCut: 1, trackRing: [[-16, -16, 1 / 32, 0], [-64, -64, 1 / 128, 0]], textureLod: () => [.2, 0, 0, .26],
}
const grass = glsl(source.vertexShader, tuft)
function load(g: T.BufferGeometry, i: number) {
  for (const key of ['position', 'normal', 'section', 'blade', 'habit']) {
    const a = g.getAttribute(key)
    tuft[key] = Array.from({ length: a.itemSize }, (_, k) => a.array[i * a.itemSize + k])
  }
}
// Every shoot of a tuft as a line of points from its foot to its tip.
function shoots(g: T.BufferGeometry, air: unknown) {
  const out: V[][] = []
  const section = g.getAttribute('section')
  for (let i = 0, last = -1; i < section.count; i++) {
    const t = section.getW(i)
    if (t === last) continue
    if (t === 0) out.push([])
    last = t
    load(g, i)
    out.at(-1)!.push(grass.shoot(air, grass.shootLaid()).c[0].slice(0, 3))
  }
  return out
}
const reach = (line: V[]) => line.slice(1).reduce((s, p, i) => s + away(p, line[i]), 0)

afterAll(() => {
  for (const { geometry } of layers) geometry.dispose()
  fine.material.dispose()
  shade.dispose()
})

it('cuts its gusts from the noise the airplane flies through', () => {
  for (const [x, z] of [[.3, .7], [-41.2, 17.9], [812.4, -1203.6]]) expect(plantNoise([x, z])).toBeCloseTo(noise(x, z), 9)
})

it('stirs every plant a little in calm air', () => {
  const { run } = setup(calm)
  const poses = [1, 7.3, 13].map(t => run(t)).map(air =>
    Array.from({ length: 14 }, (_, id) => treeMotion(air, [id, 2, .4, 1], root, 12, 5, [.2, .8, .1], 1) as V))
  for (let id = 0; id < 14; id++) {
    // A tremble at the tip of a shoot, far from the swing of a breeze.
    for (const pose of poses) expect(Math.hypot(...pose[id])).toBeLessThan(.35)
    expect(Math.hypot(...poses[0][id].map((x, i) => x - poses[1][id][i]))).toBeGreaterThan(.0005)
  }
})

it('carries a gust downwind at the speed of the wind, and back when the wind turns', () => {
  for (const way of [1, -1]) {
    const { run } = setup({ ...breeze, wx: 6 * way, gust: 2 })
    const line = (air: unknown, by: number) => Array.from({ length: 300 }, (_, i) => plantWind(air, [i - 150 + by, 0, 40], 0)[0] as number)
    const before = line(run(3), 0), later = run(10)
    // Slide the later gusts back until they fit the earlier ones.
    let best = Infinity, shift = 0
    for (let by = -90; by <= 90; by++) {
      const miss = line(later, by).reduce((s, x, i) => s + (x - before[i]) ** 2, 0)
      if (miss < best) best = miss, shift = by
    }
    expect(shift).toBe(60 * way)
    expect(best).toBeLessThan(1e-9)
    expect(Math.max(...before.map(Math.abs)) - Math.min(...before.map(Math.abs))).toBeGreaterThan(2)
  }
})

it('bends grass over from a fixed root without stretching it', () => {
  for (const { geometry } of layers) {
    const rest = shoots(geometry, setup(calm).now())
    const section = geometry.getAttribute('section')
    expect(rest).toHaveLength(Array.from({ length: section.count }, (_, i) => section.getW(i)).filter(t => t === 1).length)
    let last = 0, dip = 0
    for (const force of [breeze, gale]) {
      const { run } = setup(force)
      let carried = 0
      dip = 0
      for (let s = 0; s < 6; s++) {
        shoots(geometry, run(.7)).forEach((line, i) => {
          expect(away(line[0], rest[i][0])).toBeLessThan(1e-6)
          expect(Math.abs(reach(line) / reach(rest[i]) - 1)).toBeLessThan(.02)
          carried += line.at(-1)![0] - rest[i].at(-1)![0]
          dip += rest[i].at(-1)![1] - line.at(-1)![1]
        })
      }
      expect(carried).toBeGreaterThan(1.5 * last)
      last = carried
    }
    // A breeze first stands up the blades that lean into it. A gale lays all of them down.
    expect(dip).toBeGreaterThan(0)
  }
})

it('lays grass that a wheel has passed over flat on the ground at its full length', () => {
  const air = setup(breeze).run(2), up = shoots(fine.geometry, air)
  const ring = (tuft.trackRing as V[])[0]
  ring[3] = 1
  // A track half a metre wide, running north and south.
  tuft.textureLod = (_: unknown, [x]: V) => Math.abs(x * 32 - 16) < .8 ? [.2, 0, 0, .26] : [0, 0, 0, 0]
  const down = shoots(fine.geometry, air)
  const height = (lines: V[][]) => lines.reduce((s, line) => s + line.at(-1)![1], 0) / lines.length
  expect(height(down)).toBeLessThan(.3 * height(up))
  down.forEach((line, i) => {
    expect(line.at(-1)![1]).toBeGreaterThan(-.02)
    expect(reach(line) / reach(up[i])).toBeGreaterThan(.85)
    expect(reach(line) / reach(up[i])).toBeLessThan(1.15)
  })
  ring[3] = 0
  expect(shoots(fine.geometry, air)).toEqual(up)
})

it('lays tall grass flatter, shows its pale side and lets each blade answer in its own time', () => {
  const air = setup(gale).run(2)
  const tip = fine.geometry.getAttribute('section').array.findIndex((t, i) => i % 4 === 3 && t === 1) >> 2
  load(fine.geometry, tip)
  const pale = (height: number, at = air) => {
    tuft.root = [0, 0, 0, height]
    return grass.shoot(at, grass.shootLaid()).c[0][3]
  }
  expect(pale(.45)).toBeGreaterThan(pale(.2))
  expect(pale(.34)).toBeGreaterThan(3 * pale(.34, setup({ ...breeze, wx: 2, gust: .3 }).run(2)))
  tuft.root = [0, 0, 0, .34]
  // Neighbours in one tuft reach their furthest lean at different moments.
  const { run } = setup(breeze)
  const furthest = new Map<number, [number, number]>()
  for (let f = 0; f < 90; f++) shoots(fine.geometry, run(1 / 60)).forEach((line, i) => {
    const x = line.at(-1)![0]
    if (x > (furthest.get(i)?.[0] ?? -Infinity)) furthest.set(i, [x, f])
  })
  expect(new Set([...furthest.values()].map(([, f]) => f)).size).toBeGreaterThan(4)
})

it('reaches the same pose at 30 and 60 frames a second', () => {
  const a = setup(gale).run(9, 60), b = setup(gale).run(9, 30)
  shoots(fine.geometry, a).flat().forEach((p, i) => expect(away(p, shoots(fine.geometry, b).flat()[i])).toBeLessThan(1e-6))
  expect(away(top(a, 8, 14), top(b, 8, 14))).toBeLessThan(1e-6)
})

it('never jumps as the wind veers, or as its clock starts again', () => {
  const { air, run } = setup(gale)
  run(1)
  load(fine.geometry, 6)
  let last: V[] | undefined
  for (let f = 0; f < 240; f++) {
    // Half way round in three seconds, faster than any front.
    const a = Math.min(1, f / 180) * Math.PI
    air.conditions.wx = 15 * Math.cos(a)
    air.conditions.wz = 15 * Math.sin(a)
    const now = run(1 / 60)
    const blade = grass.shoot(now, grass.shootLaid()).c[0].slice(0, 3) as V, tree = top(now, 8, 14)
    if (last) {
      expect(away(blade, last[0])).toBeLessThan(.05)
      expect(away(tree, last[1])).toBeLessThan(.12)
    }
    last = [blade, tree]
  }
  // The clock wraps after 256 s.
  const late = setup(breeze)
  late.air.time = 255.99
  late.wind.update()
  const before = top(late.now(), 8, 14)
  late.air.time = 256.01
  late.wind.update()
  expect(away(top(late.now(), 8, 14), before)).toBeLessThan(.03)
})

it('hands a tree to its photograph in the same pose, and lets go under a pixel', () => {
  const air = setup(gale).run(4)
  for (const id of [0, 4, 8, 10, 11, 12, 13, 14]) {
    const h = id >= 12 && id < 14 ? 4 : 16
    const mesh = treeMotion(air, [id, 1, .4, 1], root, h, 5, [.2, .8, .1], 0) as V
    const card = trunkSway(air, plantWind(air, root, 0), id, root, h, .8) as V
    expect(away([mesh[0], mesh[2]], card)).toBeLessThan(1e-12)
    expect(mesh[1]).toBe(0)
    expect(swaySeen(air, id, h, 42)).toBe(1)
    const pixel = (dist: number) => dist * 2 * Math.tan(Math.PI / 6) / 1080
    let last = 1
    for (let dist = 42; dist < 6000; dist *= 1.05) {
      const seen = swaySeen(air, id, h, dist) as number
      expect(seen).toBeLessThanOrEqual(last)
      // What it gives up on the way out is never more than a pixel.
      expect((1 - seen) * Math.hypot(...top(air, id, h))).toBeLessThan(pixel(dist))
      last = seen
    }
    expect(last).toBe(0)
  }
  // Well past the old limit of 260 m.
  expect(swaySeen(air, 8, 14, 600)).toBe(1)
})

it('gives each species its own movement and slows down with size', () => {
  const id = (kind: keyof typeof species) => species[kind].start
  const swing = (kind: keyof typeof species, limb: V, conditions: typeof calm) => {
    const { run } = setup(conditions)
    let low = [9, 9, 9], high = [-9, -9, -9]
    for (let f = 0; f < 300; f++) {
      const m = treeMotion(run(1 / 30), [id(kind), 1, ...limb], root, 10, 5, [.2, 0, .1], 1) as V
      low = low.map((x, i) => Math.min(x, m[i]))
      high = high.map((x, i) => Math.max(x, m[i]))
    }
    return away(high, low)
  }
  const bough = [.4, 0], leaf = [0, 1]
  expect(swing('birch', bough, gale)).toBeGreaterThan(3 * swing('white', bough, gale))
  expect(swing('willow', bough, gale)).toBeGreaterThan(3 * swing('black', bough, gale))
  const light = { ...calm, wx: 2 }
  expect(swing('aspen', leaf, light)).toBeGreaterThan(2 * swing('birch', leaf, light))
  expect(swing('aspen', leaf, light)).toBeGreaterThan(.02)
  const turns = (h: number) => {
    const { run } = setup({ ...breeze, gust: 0 })
    let n = 0, last = 0, slope = 0
    for (let f = 0; f < 1200; f++) {
      const x = top(run(1 / 20), 0, h)[0]
      if ((x - last) * slope < 0) n++
      slope = x - last
      last = x
    }
    return n
  }
  expect(turns(24)).toBeLessThan(.6 * turns(5))
})

it('stiffens under snow and frost, and holds still for reduced motion', () => {
  const lean = (change: (s: ReturnType<typeof setup>) => void) => {
    const s = setup(gale)
    change(s)
    return Math.hypot(...top(s.run(2), 8, 12))
  }
  const free = lean(() => {})
  expect(lean(s => { s.air.slush = 1 })).toBeLessThan(.5 * free)
  expect(lean(s => { s.air.conditions.temp = -20 })).toBeLessThan(.7 * free)
  expect(lean(s => { s.wind.motion = 0 })).toBe(0)
})

it('blows grass flat behind a running propeller only', () => {
  const { wind, run } = setup(calm)
  const cub = new T.Object3D()
  cub.position.set(50, 3, 20)
  cub.rotation.y = Math.PI / 2
  wind.blast(cub, 2300)
  const air = run(1)
  const aft = new T.Vector3(0, 0, 1).applyQuaternion(cub.quaternion)
  const at = (d: number, y = 3) => plantWind(air, [50 + aft.x * d, y, 20 + aft.z * d], 0) as V
  expect(at(5)[0] * aft.x + at(5)[1] * aft.z).toBeGreaterThan(12)
  expect(Math.hypot(...at(25))).toBeLessThan(Math.hypot(...at(5)))
  expect(Math.hypot(...at(-6))).toBeLessThan(4)
  expect(Math.hypot(...at(5, -30))).toBeLessThan(4)
  wind.blast(cub, 0)
  run(1 / 60)
  expect(Math.hypot(...plantWind(matrix(wind.uniforms.plantAir.value), [45, 3, 20], 0))).toBeLessThan(4)
})

it('keeps thinning grass above three quarters of a pixel and evenly bright', () => {
  const g = layers[1].geometry, position = g.getAttribute('position')
  tuft.plantLines = 400
  tuft.horizon = [1000, 0]
  tuft.root = [0, 0, 0, .3]
  let thinned = 0
  for (const range of [18, 24, 30, 37, 44]) {
    tuft.cameraPosition = [range, 0, 0]
    const pixel = range * 2 * Math.tan(Math.PI / 6) / 400
    let light = 0, whole = 0, drawn = 0, n = 0
    for (let turn = 0; turn < 400; turn++) for (let i = 0; i < position.count; i++) {
      if (g.getAttribute('section').getW(i) !== 0) continue
      load(g, i)
      tuft.turnTint = [turn * 2.39996 % (2 * Math.PI), .5]
      const [wide, tall] = grass.shootShare() as V
      // The camera looks along x, so a blade shows the z part of its breadth.
      const y = (grass.shootTurn().c as V[]).reduce((s, c, j) => s + c[1] * (tuft.section as V)[j], 0)
      const width = 2 * (tuft.blade as V)[2] * .3 * Math.sqrt(.13 + .87 * y * y)
      if (tall > 0) expect(width * wide).toBeGreaterThan(.7499 * pixel)
      light += width * wide * tall
      whole += width
      drawn += tall
      n++
    }
    expect(light / whole).toBeGreaterThan(.95)
    expect(light / whole).toBeLessThan(1.05)
    if (drawn < .8 * n) thinned++
  }
  expect(thinned).toBeGreaterThan(1)
  Object.assign(tuft, { plantLines: 1080, horizon: [39, 0], cameraPosition: [3, 1.7, 0], root: [0, 0, 0, .34], turnTint: [1.1, .5] })
})

const expand = (s: string): string => s.replace(/#include <(\w+)>/g, (_, k: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[k]))
it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  .each(['grass', 'shadow'])('compiles the wind in the %s', kind => {
    const shadow = branchShadow(new PlantWind())
    const material = kind === 'grass' ? fine.material : shadow
    const shader = { ...(kind === 'grass' ? T.ShaderLib.lambert : T.ShaderLib.depth), uniforms: {} } as T.WebGLProgramParametersWithUniforms
    material.onBeforeCompile(shader, {} as T.WebGLRenderer)
    const body = expand(shader.vertexShader).replace(/\bNUM_\w+\b/g, '0')
    // Motion vectors ask for last frame's place at the end of main.
    const main = kind === 'grass'
      ? body.replace(/}\s*$/, 'vec4 old=vec4(transformed+shoot(plantAirBefore,laid)[0].xyz-pose[0].xyz,1.); gl_Position+=old*1e-9; }') : body
    const input = `#version 300 es
      precision highp float; precision highp int;
      #define varying out
      #define attribute in
      #define average threeAverage
      ${kind === 'grass' ? '#define USE_COLOR' : '#define USE_INSTANCING'}
      uniform mat4 viewMatrix, modelViewMatrix, projectionMatrix, modelMatrix;
      uniform mat3 normalMatrix; uniform vec3 cameraPosition; uniform bool isOrthographic;
      in vec3 position, normal, color; in vec2 uv; in mat4 instanceMatrix;
      ${main}`
    const result = spawnSync('glslangValidator', ['--stdin', '-S', 'vert'], { input, encoding: 'utf8' })
    expect(result.status, result.stdout + result.stderr).toBe(0)
    shadow.dispose()
  })
