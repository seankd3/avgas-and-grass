import * as T from 'three'
import { expect, it } from 'vitest'
import { glsl } from '../../tests/glsl'
import { canCompile, validate } from '../../tests/shaderProbe'
import { Atmosphere, presets } from './atmosphere'
import { boltGeometry, charge, cornerLib, flashAt, Lightning, lightningSky, soundSpeed, type Strike } from './lightning'
import { thunder, thunderAt } from './thunder'

function run(preset: keyof typeof presets, seconds: number, dt: number) {
  const air = new Atmosphere(), storm = new Lightning(), strikes: { at: number; s: Strike }[] = [], heard: { at: number; s: Strike }[] = []
  let now = 0
  air.set(preset, 0)
  storm.onStrike = s => strikes.push({ at: now, s: { ...s } })
  storm.onThunder = s => heard.push({ at: now, s: { ...s } })
  const light: number[] = []
  for (let i = 1; i <= Math.round(seconds / dt); i++) {
    now = i * dt
    storm.advance(dt, air)
    light.push(storm.flash)
  }
  return { strikes, heard, light }
}

it('strikes only from storm cells', () => {
  for (const calm of ['clear', 'overcast', 'drizzle', 'freezingFog'] as const) {
    expect(charge(presets[calm])).toBe(0)
    expect(run(calm, 600, 0.1).strikes).toHaveLength(0)
  }
  const { strikes } = run('rain', 900, 0.1)
  expect(strikes.length).toBeGreaterThan(20)
  expect(strikes.length).toBeLessThan(160)
  for (const { s } of strikes) {
    expect(s.distance).toBeGreaterThan(1400)
    expect(s.distance).toBeLessThan(20001)
    expect(s.base).toBe(presets.rain.base)
  }
  expect(strikes.filter(({ s }) => s.distance > 3000).length / strikes.length).toBeGreaterThan(0.85)
})

it('strikes at the same moments at any frame rate', () => {
  const slow = run('rain', 300, 1 / 20).strikes, fast = run('rain', 300, 1 / 100).strikes
  expect(fast.map(({ s }) => [s.x, s.z])).toEqual(slow.map(({ s }) => [s.x, s.z]))
  fast.forEach(({ at }, i) => expect(Math.abs(at - slow[i].at)).toBeLessThan(0.06))
})

it('stands in the regional storm, not over the viewer', () => {
  const air = new Atmosphere(), storm = new Lightning(), at: number[] = []
  // A storm to the east. The sky here is clear.
  air.regional = () => (x, _z, _y, out) => Object.assign(out, x > 6000 ? presets.rain : presets.clear)
  storm.onStrike = s => at.push(s.x)
  for (let i = 0; i < 9000; i++) storm.advance(0.1, air)
  expect(at.length).toBeGreaterThan(5)
  expect(Math.min(...at)).toBeGreaterThan(6000)
})

it('brings the thunder at the speed of sound', () => {
  const { strikes, heard } = run('rain', 900, 1 / 60)
  expect(heard.length).toBeGreaterThan(10)
  for (const { at, s } of heard) {
    const flash = strikes.find(o => o.s.x === s.x && o.s.z === s.z)!
    // The light leaves with the return stroke, 0.116 s after the leader starts.
    expect(at - flash.at - 0.116).toBeCloseTo(s.distance / soundSpeed, 1)
  }
})

it('never flashes more than three times in a second', () => {
  const dt = 1 / 120, { light } = run('rain', 1800, dt), rises: number[] = []
  for (let i = 1, low = 0; i < light.length; i++) {
    low = Math.min(low, light[i])
    if (light[i] - low > 0.1) { rises.push(i * dt); low = light[i] }
    if (light[i] < light[i - 1]) low = light[i]
  }
  expect(rises.length).toBeGreaterThan(20)
  rises.forEach((at, i) => expect(rises.filter(o => o >= at && o < at + 1).length, `at ${rises[i]}`).toBeLessThanOrEqual(3))
  expect(flashAt({ age: 0.05, second: 0 })).toBeLessThan(0.05)
  expect(flashAt({ age: 0.12, second: 0 })).toBeGreaterThan(0.9)
  expect(flashAt({ age: 1, second: 0 })).toBeLessThan(0.05)
  expect(flashAt({ age: 3, second: 0.5 })).toBe(0)
})

it('sounds duller, softer and longer from far away', () => {
  const near = thunderAt(1500, 1), far = thunderAt(12000, 1)
  expect(far.cutoffHz).toBeLessThan(near.cutoffHz / 10)
  expect(far.gain).toBeLessThan(near.gain / 5)
  expect(far.seconds).toBeGreaterThan(near.seconds + 3)
  expect(thunderAt(21000, 1).gain).toBe(0)
  // With no sound running the thunder is dropped, not saved up for later.
  const storm = new Lightning(), play = thunder(storm)
  storm.onThunder!({ distance: 2000, power: 1 } as Strike)
  expect(() => play(undefined, 'open')).not.toThrow()
})

it('lights the ground and draws one forked channel without touching the light the clouds are marched in', () => {
  const scene = new T.Scene(), storm = new Lightning(), hemi = new T.HemisphereLight(0x101010, 0x080808, 1.3)
  const sky = lightningSky(scene, storm, () => 40, () => 0.8)
  const bolt = scene.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  sky.update(new T.PerspectiveCamera(), hemi)
  expect(bolt.visible).toBe(false)
  expect(hemi.intensity).toBe(1.3)
  storm.current = { x: 2000, z: 0, base: 900, power: 1, second: 0, age: 0.13, distance: 2000, shape: 0.5 }
  const dark = hemi.color.g * hemi.intensity
  sky.update(new T.PerspectiveCamera(), hemi)
  expect(bolt.visible).toBe(true)
  expect(hemi.color.g * hemi.intensity).toBeGreaterThan(dark + 0.5)
  const { geometry, starts } = boltGeometry()
  expect(bolt.geometry.drawRange.count).toBe(starts[3] - starts[2])
  expect(bolt.geometry.drawRange.count).toBeGreaterThan(20 * 6)
  geometry.computeBoundingBox()
  expect(geometry.boundingBox!.min.y).toBeCloseTo(0)
  expect(geometry.boundingBox!.max.y).toBe(1)
  if (canCompile) {
    validate(bolt.material.vertexShader, '', 'vert')
    validate(bolt.material.fragmentShader.replace(/#include <\w+>/g, ''))
  }
  sky.dispose()
})

it('draws both legs of the channel at full width into every sharp corner', () => {
  const { corner } = glsl(cornerLib)
  for (let turn = -3.1; turn < 3.14; turn += 0.1) {
    const c = Math.cos(turn), s = Math.sin(turn), [x, y] = corner([1, 0], [c, s])
    expect(Math.hypot(x, y)).toBeLessThan(3.001)
    if (Math.abs(turn) > 2.4) continue
    expect(y).toBeCloseTo(1)
    expect(-s * x + c * y).toBeCloseTo(1)
  }
})
