import R from '@dimforge/rapier3d-compat'
import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { baseline } from '../wilderness/seasons'
import { catalog } from './catalog'

// A straight river 2 m deep between banks at x = ±20, falling 4 m a kilometre toward −z, with a
// still lake beyond x = 100.
const bed = (x: number, z: number) => 50 + (Math.abs(x) < 20 ? 0.004 * z : 0)
vi.mock('../wilderness/water', () => ({
  contact: (x: number, z: number) => {
    const b = x > 100 ? 40 : bed(x, z)
    const depth = Math.abs(x) < 20 || x > 100 ? 2 : 0
    return { bed: b, top: b + depth, height: b + depth, ice: false }
  },
}))
vi.mock('../worldsim', async (real) => ({ ...(await real<object>()), freshwaterKind: (x: number) => (x > 100 ? 'lake' : 'stream') }))
const { buoy, carry, current } = await import('./afloat')
await R.init()

const dt = 1 / 60
type Box = { half: [number, number, number]; mass: number; displaces?: number }
function drop({ half, mass, displaces = 8 * half[0] * half[1] * half[2] }: Box, x: number, seconds: number, hz = 60) {
  const world = new R.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = 1 / hz
  const floor = world.createRigidBody(R.RigidBodyDesc.fixed())
  const y0 = x > 100 ? 40 : 50
  world.createCollider(R.ColliderDesc.cuboid(400, 1, 400).setTranslation(0, y0 - 1.5, 0), floor)
  const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, y0 + 3, 0).setRotation({ x: 0.3, y: 0.1, z: 0, w: 0.94 }))
  world.createCollider(R.ColliderDesc.cuboid(...half).setDensity(mass / (8 * half[0] * half[1] * half[2])), body)
  let fastest = 0
  for (let i = 0; i < seconds * hz; i++) {
    buoy(body, half, displaces, baseline, 1 / hz)
    world.step()
    const v = body.linvel()
    if (i > hz) fastest = Math.max(fastest, Math.hypot(v.x, v.y, v.z))
  }
  const p = body.translation()
  const top = y0 + 2 + (x > 100 ? 0 : 0.004 * p.z)
  const seen = { x: p.x, z: p.z, above: p.y - top, fastest }
  world.free()
  return seen
}
const sack: Box = { half: [0.25, 0.2, 0.2], mass: 14 }
const steel: Box = { half: [0.15, 0.15, 0.15], mass: 60 }

it('floats a mail sack off down the river and sinks a box of steel', () => {
  const mail = drop(sack, 0, 20)
  expect(Math.abs(mail.above)).toBeLessThan(0.2)
  expect(mail.z).toBeLessThan(-15)
  expect(Math.abs(mail.x)).toBeLessThan(3)
  expect(mail.fastest).toBeLessThan(6)
  const parts = drop(steel, 0, 20)
  expect(parts.above).toBeLessThan(-1.5)
  expect(parts.z).toBeGreaterThan(mail.z / 2)
})
it('leaves it riding still on a lake', () => {
  const mail = drop(sack, 200, 20)
  expect(Math.abs(mail.above)).toBeLessThan(0.2)
  expect(Math.hypot(mail.x - 200, mail.z)).toBeLessThan(1)
})
it('floats what the pilot carries by its real bulk', () => {
  const rides = (kind: keyof typeof catalog) => drop(catalog[kind], 200, 10).above > -0.4
  expect(rides('jerrycan')).toBe(true)
  expect(rides('crate')).toBe(true)
  expect(rides('firewood')).toBe(true)
  expect(rides('toolbox')).toBe(false)
  expect(rides('shotgun')).toBe(false)
  expect(rides('revolver')).toBe(false)
})
it('does not depend on the step', () => {
  const a = drop(sack, 0, 20, 60),
    b = drop(sack, 0, 20, 120)
  expect(b.z / a.z).toBeCloseTo(1, 1)
})
it('is carried on past the ground around the player, as fast as the river runs', () => {
  const v = current(0, 0, baseline, { x: 0, z: 0 })
  expect(v.z).toBeLessThan(-0.5)
  const world = new R.World({ x: 0, y: 0, z: 0 })
  const body = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(0, 52, 0))
  world.createCollider(R.ColliderDesc.cuboid(...sack.half).setDensity(14 / 0.08), body)
  body.recomputeMassPropertiesFromColliders()
  for (let i = 0; i < 600; i++) expect(carry(body, sack.half, 0.08, baseline, dt)).toBe(true)
  expect(body.translation().z).toBeCloseTo(v.z * 10, 0)
  expect(new T.Vector3().copy(body.translation()).y).toBeLessThan(52.3)
  world.free()
})
