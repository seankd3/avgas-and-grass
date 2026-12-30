import * as T from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import { darkness, rooms } from '../render/rooms'
import { compile, hasCompiler, scalars } from '../render/shaderTest'
import { CORE, type Fire, fires, flameGrain, flameHeight, flameMaths, type FirePlace, type FireState, intoBox, leanOf, MOST, outOfBox, powerOf, spriteBeyond, STEPS } from './flame'
import { ACROSS, encode, fuelAt, rowAge, UP } from './fuel'

const glsl = scalars(flameMaths)
const lit = (s: Partial<FireState> = {}): FireState => ({ fuel: 1, heat: 1, wetness: 0, wind: { x: 0, z: 0 }, age: 0, ...s })
const scene = new T.Scene(), eye = new T.Vector3(20000, 60, -15000), calm = { wx: 0, wz: 0, rain: 0 }
const burning: Fire[] = []
const light = (at: T.Vector3, place: FirePlace = {}, kind: Fire['kind'] = 'camp') => {
  const f = fires.add(kind, at, { state: lit(), ...place })
  burning.push(f)
  return f
}
const run = (seconds: number, dt = 1 / 60, wx = calm) => {
  for (let i = 0; i < Math.round(seconds / dt); i++) fires.update(scene, dt, eye, 0, wx)
}
const sprites = () => scene.getObjectByName('Distant flames') as T.Mesh<T.InstancedBufferGeometry, T.ShaderMaterial> | undefined
afterEach(() => {
  for (const f of burning.splice(0)) f.remove()
  run(0.1)
  fires.marching = false
  fires.dispose()
})

describe('the worked cases', () => {
  it('ages a row by its height', () => {
    expect(rowAge(0.5)).toBeCloseTo(0.404609, 5)
    expect(0.73 * rowAge(0.5) + 1.25 * rowAge(0.5) ** 2).toBeCloseTo(0.5, 9)
  })
  it('packs fuel and heat into two bytes', () => {
    expect(encode(0.6, 0.42)).toEqual([130, 171])
    expect(encode(0, 0)).toEqual([0, 0])
  })
  it('finds a sheet that lies between two samples', () => {
    expect(glsl.edgeOf(0.04, 0.02)).toBeCloseTo(0.894427, 5)
    expect(glsl.sheetOf(-0.04, 0.04, 0.02)).toBeCloseTo(0.447214, 5)
    // Where nothing changes, the mean is the value there and not a division by nothing.
    expect(glsl.sheetOf(0.04, 0.04, 0.02)).toBeCloseTo(0.089443, 5)
  })
  it('covers what is behind it by its density', () => {
    const density = glsl.densityOf(1, 0.447214, 0)
    expect(density).toBeCloseTo(0.576906, 5)
    expect(glsl.coverOf(6.37 / 118, density, 1)).toBeCloseTo(0.030663, 5)
    expect(glsl.coverOf(1, 5, 0)).toBe(0)
  })
  it('stops at what the eye sees through the box, and draws nothing behind a wall', () => {
    expect(glsl.travelOf(1, 10, 5, 0.1, 4.8)).toBeCloseTo(0.6, 5)
    expect(glsl.travelOf(1, 10, 5, 0.1, 4.4)).toBeLessThanOrEqual(0)
    expect(glsl.travelOf(1, 10, 5, 0.1, 900)).toBe(1)
  })
})

it('makes the same gas at the same time, however it gets there', () => {
  const at = (t: number) => fuelAt(t, new Uint8Array(2 * ACROSS * UP * ACROSS))
  const first = at(3), later = at(7), again = at(3)
  expect(first.every((x, i) => x === again[i])).toBe(true)
  expect(first.every((x, i) => x === later[i])).toBe(false)
  // A body of gas over the bed, thinning to nothing at the top.
  const row = (y: number) => {
    let sum = 0
    for (let k = 0; k < ACROSS; k++) for (let i = 0; i < ACROSS; i++) sum += first[2 * (i + ACROSS * (y + UP * k))]
    return sum
  }
  expect(row(4)).toBeGreaterThan(0)
  expect(row(UP - 1)).toBeLessThan(0.1 * row(4))
})

it('goes into the box and back out under wind and on a slope', () => {
  const p = new T.Vector3(), back = new T.Vector3()
  for (const [leanX, leanZ, riseX, riseZ] of [[0, 0, 0, 0], [1, -1, 0.1, 0.2], [-1, 0.6, 0.25, -0.2], [1.7, 0, -0.3, 0.1]])
    for (const [x, y, z] of [[-0.5, 0, 0.5], [0.3, 1, -0.2], [0, 0.5, 0], [4, -2, 7]]) {
      const s = { width: 0.7, height: 1.2, leanX, leanZ, riseX, riseZ }
      intoBox(outOfBox(p.set(x, y, z), s, back), s, back)
      expect(back.distanceTo(p)).toBeLessThan(1e-9)
    }
})

// The shader's own march, in JavaScript: its maths from the GLSL, its two textures from the same bytes.
const gas = fuelAt(3, new Uint8Array(2 * ACROSS * UP * ACROSS)), grain = flameGrain()
function sample(data: Uint8Array, nx: number, ny: number, channels: number, u: number, v: number, w: number, repeat: boolean, c: number) {
  const x = u * nx - 0.5, y = v * ny - 0.5, z = w * nx - 0.5, i = Math.floor(x), j = Math.floor(y), k = Math.floor(z)
  const wrap = (a: number, n: number) => (repeat ? ((a % n) + n) % n : Math.min(n - 1, Math.max(0, a)))
  let sum = 0
  for (let q = 0; q < 8; q++) {
    const a = q & 1, b = (q >> 1) & 1, d = q >> 2
    const weight = (a ? x - i : 1 - x + i) * (b ? y - j : 1 - y + j) * (d ? z - k : 1 - z + k)
    sum += weight * data[channels * (wrap(i + a, nx) + nx * (wrap(j + b, ny) + ny * wrap(k + d, nx))) + c]
  }
  return sum / 255
}
function march(steps: number, x: number, y: number, P: number) {
  const travel = 2 * Math.sqrt(Math.max(0, CORE ** 2 - x ** 2)), optical = (6.37 * travel) / steps
  let clear = 1, glow = 0, last = 0, lastFuel = 0
  for (let i = 0; i <= steps; i++) {
    const rx = 2 * x, rz = travel * (2 * i / steps - 1), v = glsl.liftOf(y, P), age = rowAge(v)
    const n = [0, 1, 2, 3].map((c) => sample(grain, 32, 32, 4, 0.391 * rx, 0.582 * (age - 3), 0.391 * rz, true, c))
    const warp = 0.34 * glsl.shearOf(v) * Math.min(1, 4 * v)
    const at = [0.5 + 0.5 * rx + warp * (n[0] - 0.5) * 0.62, v + warp * (n[1] - 0.5) * 0.34, 0.5 + 0.5 * rz + warp * (n[2] - 0.5) * 0.62]
    const [fuel, warmth] = [0, 1].map((c) => sample(gas, ACROSS, UP, 2, at[0], at[1], at[2], false, c))
    const f = glsl.frontOf(fuel, n[3], v)
    if (i > 0) {
      const lit = Math.min(1, Math.max(0, (Math.max(fuel, lastFuel) - 0.002) / 0.057))
      const sheet = glsl.sheetOf(last, f, glsl.widthOf(v)) * lit * lit * (3 - 2 * lit), flash = glsl.flashOf(warmth)
      const cover = glsl.coverOf(optical, glsl.densityOf(glsl.gateOf(v, Math.hypot(rx, rz)), sheet, flash), P)
      glow += clear * cover * (0.58 + 0.77 * glsl.heatOf(sheet, flash, v, fuel, 0))
      clear *= 1 - cover
    }
    last = f
    lastFuel = fuel
  }
  return { cover: 1 - clear, glow }
}

it('marches in few steps close to what 512 would give, and shows nothing without power', () => {
  let cover = 0, glow = 0, worst = 0, shown = 0, rays = 0
  for (let j = 0; j < 20; j++)
    for (let i = 0; i < 14; i++) {
      const x = (i + 0.5) / 14 - 0.5, y = (j + 0.5) / 20
      const few = march(STEPS, x, y, 1), many = march(512, x, y, 1)
      cover += Math.abs(few.cover - many.cover)
      glow += Math.abs(few.glow - many.glow)
      worst = Math.max(worst, Math.abs(few.cover - many.cover))
      shown += many.cover
      rays++
      expect(march(STEPS, x, y, 0).cover).toBe(0)
    }
  const report = { cover: cover / rays, glow: glow / rays, worst, shown: shown / rays }
  console.info('flame march,', STEPS, 'steps against 512:', JSON.stringify(report))
  expect(report.shown).toBeGreaterThan(0.05)
  expect(report.cover).toBeLessThan(0.012)
  expect(report.glow).toBeLessThan(0.012)
  expect(STEPS).toBeLessThanOrEqual(32)
})

describe('a fire follows its state', () => {
  it('burns lower as its fuel goes, wet or in the rain, and leans with the wind', () => {
    const height = (s: Partial<FireState>, rain = 0) => flameHeight(powerOf('camp', lit(s), rain), 0.42)
    expect(height({})).toBeGreaterThan(0.7)
    expect(height({})).toBeLessThan(1.1)
    for (const less of [height({ heat: 0.4 }), height({ fuel: 0.05 }), height({ wetness: 0.8 }), height({}, 1)]) expect(less).toBeLessThan(height({}))
    // A stove has a roof over it.
    expect(powerOf('stove', lit(), 1)).toBe(powerOf('stove', lit(), 0))
    expect(powerOf('camp', lit({ fuel: 0 }))).toBe(0)
    expect(leanOf('camp', 45000, 6)).toBeGreaterThan(leanOf('camp', 45000, 2))
    expect(leanOf('stove', 11000, 20)).toBe(0)
  })
  it('catches in half a second, dies in half a second, and then draws nothing', () => {
    const state = lit(), f = light(new T.Vector3(20005, 60, -15000), { state })
    run(0.1)
    expect(f.level).toBeGreaterThan(0)
    expect(f.level).toBeLessThan(0.5)
    run(1)
    expect(f.level).toBe(1)
    expect(f.lumens).toBeGreaterThan(3000)
    expect(fires.brightest.candela).toBeGreaterThan(1)
    expect(sprites()!.visible).toBe(true)
    state.fuel = 0
    const { age } = state
    run(0.2)
    expect(f.level).toBeGreaterThan(0)
    run(0.6)
    expect(f.level).toBe(0)
    expect(state.age).toBe(age)
    expect(sprites()!.visible).toBe(false)
    expect(fires.brightest.candela).toBe(0)
  })
  it('burns the same at 30 and 144 frames a second', () => {
    const ages = [30, 144].map((fps) => {
      const state = lit()
      light(eye, { state })
      run(3, 1 / fps)
      return state.age
    })
    expect(ages[0]).toBeCloseTo(ages[1], 2)
  })
})

it('marches the nearest few and leaves the rest as sprites, or all of them without a finished picture', () => {
  for (let i = 1; i <= 60; i++) light(new T.Vector3(eye.x + 2 * i, eye.y, eye.z))
  run(1)
  expect(sprites()!.geometry.instanceCount).toBe(48)
  expect(sprites()!.geometry.getAttribute('iAt').getX(0)).toBeCloseTo(2, 4)
  expect(spriteBeyond('camp')).toBeCloseTo(21.8, 1)
  const calls: T.InstancedBufferGeometry[] = []
  const renderer = {
    setRenderTarget() {}, getClearColor: (c: T.Color) => c, getClearAlpha: () => 1, setClearColor() {}, clear() {},
    render: (o: T.Mesh<T.InstancedBufferGeometry>) => void calls.push(o.geometry),
  } as unknown as T.WebGLRenderer
  const camera = new T.PerspectiveCamera(72, 1.6, 0.05, 17000)
  camera.position.copy(eye)
  camera.updateMatrixWorld()
  const draw = () => fires.march(renderer, camera, new T.DepthTexture(1, 1), 800, 500)
  expect(draw()).toBeNull()
  fires.marching = true
  run(0.1)
  expect(draw()).toBeInstanceOf(T.Texture)
  expect(calls[0].instanceCount).toBe(MOST)
  // Farthest first, so that nearer flames lie over them, and all of them placed from the eye.
  const at = calls[0].getAttribute('iAt')
  expect([0, 1, 2, 3].map((i) => Math.round(at.getX(i)))).toEqual([8, 6, 4, 2])
})

it('lights the room it burns in', () => {
  Object.assign(rooms.outside, darkness())
  light(new T.Vector3(eye.x, eye.y, eye.z))
  run(1)
  const room = { min: new T.Vector3(-2, 0, -2), max: new T.Vector3(2, 2, 2), glows: [] }
  const fill = (x: number) => {
    rooms.begin()
    rooms.offer(room, { x: eye.x + x, y: eye.y, z: eye.z, yaw: 0.4 }, 1)
    rooms.commit()
    return rooms.uniforms.roomFill.value[0].r
  }
  expect(fill(0)).toBeGreaterThan(0)
  expect(fill(30)).toBe(0)
})

it('costs little enough to remake its gas every frame', () => {
  const out = new Uint8Array(2 * ACROSS * UP * ACROSS)
  for (let i = 0; i < 40; i++) fuelAt(i / 60, out)
  const start = performance.now()
  for (let i = 0; i < 60; i++) fuelAt(3 + i / 60, out)
  console.info('flame gas, ms an update:', ((performance.now() - start) / 60).toFixed(2))
})

it.skipIf(!hasCompiler)('compiles, reading two textures a step', async () => {
  light(new T.Vector3(eye.x + 40, eye.y, eye.z))
  run(0.1)
  const shaders = [sprites()!.material]
  await fires.warm({ setRenderTarget() {}, compileAsync: async (m: T.Mesh) => void shaders.push(m.material as T.ShaderMaterial) } as unknown as T.WebGLRenderer)
  expect(shaders).toHaveLength(2)
  for (const { vertexShader, fragmentShader } of shaders) {
    expect(compile(vertexShader, 'vert')).toBe('')
    expect(compile(fragmentShader, 'frag')).toBe('')
  }
  const loop = shaders[1].fragmentShader.split('for (int i')[1]
  expect(loop.match(/texture\(/g)).toHaveLength(2)
})
