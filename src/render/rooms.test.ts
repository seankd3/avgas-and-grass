import * as T from 'three'
import { expect, it } from 'vitest'
import { compiledOf, emptyField, place, type PlacedBuild } from '../build/state'
import { createMachines } from '../build/machines'
import { roomsOf } from '../build/render'
import { woodStoveShelterBlueprint, cabinPowerHeatingBlueprint } from '../engineering'
import { bounced, darkness, flux, type Glow, type Outside, type Room, rooms, scenePerLux, share } from './rooms'
import { compile, hasCompiler, programOf, scalars } from './shaderTest'

const v = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
const door: Glow = { kind: 'opening', at: v(0, 1, 1.5), facing: v(1, 0, 0), half: new T.Vector2(1, 0.5) }
// The guide's fixture: 4 × 3 m, 3 m to the ceiling, so S = 66 m², with one 2 × 1 m opening.
const hut: Room = { min: v(0, 0, 0), max: v(4, 3, 3), glows: [door] }

function fill(room: Room, out: Outside, yaw = 0) {
  const total = new T.Color(0, 0, 0), diffuse = new T.Color(0, 0, 0)
  for (const g of room.glows) flux(g, yaw, out, diffuse, total)
  return { total, light: bounced(room, total, new T.Color()) }
}
const noon = (): Outside => ({
  // A unit sky, radiance 1 overhead, is an irradiance of π. The sun stands off the opening.
  sky: new T.Color(Math.PI, Math.PI, Math.PI), ground: new T.Color(0.4 * Math.PI, 0.4 * Math.PI, 0.4 * Math.PI),
  sun: new T.Color(Math.PI, Math.PI, Math.PI), direction: v(-0.6, 0.8, 0), exposedFor: 1,
})

it('fills the fixture room from its opening, area for area', () => {
  const { total, light } = fill(hut, noon())
  const expected = 2 * 0.5 * 1.4 * Math.PI + 2 * Math.PI * 0.6
  expect(total.g).toBeCloseTo(expected, 5)
  // Half of what lands on 66 m² of lining comes back, over and over: F/S for a reflectance of a half.
  expect(light.r).toBeCloseTo(expected / 66, 5)
  expect(light.b).toBeLessThan(light.r)
  // Turned away from the sun, only the sky and ground come in.
  expect(fill(hut, noon(), Math.PI).total.g).toBeCloseTo(1.4 * Math.PI, 5)
})

it('is bright at the opening, dim at the back, and black on a wall facing away', () => {
  const { glowShare } = scalars(share)
  const area = 2
  const at = (d: number) => glowShare(area, d * d, 1, 1)
  // Touching the opening, a surface sees nothing else: irradiance is the opening's own exitance.
  expect(at(0) * area).toBeCloseTo(1, 6)
  expect(at(0.5)).toBeGreaterThan(5 * at(3.5) / 2)
  expect(at(0.5) / at(3.5)).toBeGreaterThan(8)
  // Far off it is the exact form factor cos·cos/πd².
  expect(at(40)).toBeCloseTo(1 / (Math.PI * 1600), 6)
  expect(glowShare(area, 4, 1, -1)).toBe(0)
  expect(glowShare(area, 4, -0.2, 1)).toBe(0)
})

const shelter = (asm = woodStoveShelterBlueprint(), stoves: PlacedBuild['stoves'] = {}) => {
  const { field, build } = place(emptyField(), 'shelter', 'Shelter', asm, { x: 500, y: 20, z: -300, yaw: 0.7 })
  const b = { ...build, stoves }
  const machines = createMachines()
  machines.sync({ ...field, builds: [b] }, () => ({ ambientTempC: 5, windSpeedMs: 0, sunIrradiance: 0 }))
  return { b, machines }
}

it('is black under a black sky with the lamp off, and lit by its lamp’s lumens alone at night', () => {
  const { b, machines } = shelter(cabinPowerHeatingBlueprint())
  const lamp: Glow = { kind: 'lamp', lumens: 0, at: v(0, 0.3, 0.6), facing: v(0, 0, 1), half: new T.Vector2(0.06, 0.05) }
  const [room, ...rest] = roomsOf(compiledOf(b), machines.rooms(b.id), [lamp])
  expect(rest).toHaveLength(0)
  expect(room.glows.map((g) => g.kind)).toEqual(['opening', 'lamp'])
  Object.assign(rooms.outside, darkness())
  const light = () => {
    rooms.begin()
    rooms.offer(room, b.pose, 5)
    rooms.commit()
    return rooms.uniforms.roomFill.value[0].g
  }
  expect(light()).toBe(0)
  expect(rooms.uniforms.roomCount.value).toBe(1)
  expect(rooms.uniforms.roomAt.value[0].w).toBe(0)
  lamp.lumens = 500
  const half = light()
  expect(rooms.uniforms.roomAt.value[0].w).toBe(1)
  lamp.lumens = 1000
  expect(light()).toBeCloseTo(2 * half, 9)
  expect(half).toBeGreaterThan(0)
  // By day the picture is exposed for the sky, and the same lamp hardly shows.
  expect(scenePerLux(1.5)).toBeLessThan(scenePerLux(0) / 100)
})

it('takes the shelter’s front wall as its doorway, shining in', () => {
  const { b, machines } = shelter()
  const [room] = roomsOf(compiledOf(b), machines.rooms(b.id), [])
  expect(room.glows).toHaveLength(1)
  const [d] = room.glows
  expect(d.facing.z).toBeCloseTo(1, 6)
  expect(d.at.z).toBeCloseTo(-1.5, 6)
  expect(d.half.x).toBeCloseTo(1.4555, 3)
  expect(d.half.y).toBeCloseTo(1.1, 3)
})

it('keeps the nearest rooms, whatever order they come in', () => {
  const room = (w: number): Room => ({ min: v(0, 0, 0), max: v(w, 2, 2), glows: [] })
  rooms.begin()
  for (const d of [90, 10, 50, 70, 30, 20]) rooms.offer(room(d), { x: d, y: 0, z: 0, yaw: 0 }, d)
  rooms.commit()
  expect(rooms.uniforms.roomCount.value).toBe(4)
  expect(rooms.uniforms.roomHalf.value.map((h) => 2 * h.x)).toEqual([10, 20, 30, 50])
  rooms.begin()
  rooms.commit()
})

it.skipIf(!hasCompiler)('compiles, and leaves two materials with different hooks different programs', () => {
  const a = new T.MeshStandardMaterial(), b = new T.MeshStandardMaterial()
  b.onBeforeCompile = (shader) => void (shader.fragmentShader += '\n// other')
  rooms.light(a)
  rooms.light(b)
  expect(a.customProgramCacheKey()).not.toBe(b.customProgramCacheKey())
  const shader = programOf(a)
  expect(shader.uniforms.roomFill).toBe(rooms.uniforms.roomFill)
  expect(shader.fragmentShader).toContain('roomLight(roomP')
  expect(compile(shader.fragmentShader, 'frag', '#define STANDARD')).toBe('')
})
