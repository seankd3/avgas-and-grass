import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { compileAssembly, woodStoveShelterBlueprint, cargoRackBlueprint, cabinPowerHeatingBlueprint } from '../engineering'
import { createMachines } from './machines'
import { merged, type Marks, partGeometry, savedMarks } from './partMesh'
import { createFieldRenderer } from './render'
import { emptyField, place, type PlacedBuild } from './state'

const marks = (structural: Record<string, 'yielded' | 'failed' | 'braced'>, scorched: string[] = []): Marks =>
  ({ structural: new Map(Object.entries(structural)), scorched: new Set(scorched), fired: new Set() })
const size = (g: T.BufferGeometry) => { g.computeBoundingBox(); return g.boundingBox! }
const calm = { ambientTempC: 5, windSpeedMs: 0, sunIrradiance: 0 }

describe('a member shows what happened to it', () => {
  const c = compileAssembly(woodStoveShelterBlueprint()), beam = c.byPath.get('beam-south')!
  const sound = partGeometry(beam), whole = size(sound).clone()

  it('sags in the middle when it yields, with its ends where they were bolted', () => {
    const g = partGeometry(beam, undefined, marks({ 'beam-south': 'yielded' })), at = g.getAttribute('position')
    const box = size(g)
    expect(whole.min.y - box.min.y).toBeCloseTo(0.09, 3)
    for (const x of [whole.min.x, whole.max.x]) {
      const end = [...Array(at.count).keys()].filter((i) => Math.abs(at.getX(i) - x) < 1e-6)
      expect(end.length).toBeGreaterThan(0)
      expect(Math.max(...end.map((i) => at.getY(i)))).toBeCloseTo(whole.max.y, 6)
    }
  })

  it('comes apart when it fails, and is splinted straighter when it is braced', () => {
    const broken = partGeometry(beam, undefined, marks({ 'beam-south': 'failed' }))
    const braced = partGeometry(beam, undefined, marks({ 'beam-south': 'braced' }))
    expect(broken.getAttribute('position').count).toBeGreaterThan(sound.getAttribute('position').count)
    // Splint planks stand proud of the beam's own thickness.
    expect(size(braced).max.z - size(braced).min.z).toBeGreaterThan(whole.max.z - whole.min.z + 0.04)
    expect(whole.min.y - size(braced).min.y).toBeLessThan(whole.min.y - size(broken).min.y)
    const worn = (g: T.BufferGeometry) => g.getAttribute('wearBy').getX(0)
    expect(worn(broken)).toBeGreaterThan(worn(braced))
    expect(worn(braced)).toBeGreaterThan(0)
    // Nothing records a build's age: a sound part under cover is clean.
    expect(worn(sound)).toBe(0)
  })

  it('backs the bolts out of a bad joint, and binds a braced one', () => {
    const joint = c.connections.find((k) => k.behavior === 'fastened' && k.a.part === 'post-sw')!
    const whole = merged(c.parts.filter((p) => p.path !== 'air'), c)!
    const count = (m: Marks) => merged(c.parts.filter((p) => p.path !== 'air'), c, false, m, true)!.getAttribute('position').count
    const plain = whole.getAttribute('position').count
    expect(count(marks({ [joint.id]: 'failed' }))).toBeGreaterThan(plain)
    expect(count(marks({ [joint.id]: 'braced' }))).toBeGreaterThan(count(marks({ [joint.id]: 'failed' })))
    // A joint a later edit took away leaves nothing behind.
    expect(count(marks({ gone: 'failed' }))).toBe(plain)
  })

  it('blackens a part an electrical fault burnt', () => {
    const c = compileAssembly(cabinPowerHeatingBlueprint()), fuse = c.parts.find((p) => p.path.endsWith('lamp-fuse'))!
    const tone = (g: T.BufferGeometry) => g.getAttribute('color').getX(0)
    expect(tone(partGeometry(fuse, undefined, marks({}, [fuse.path])))).toBeLessThan(0.4 * tone(partGeometry(fuse)))
  })
})

it('dirties the joints of what stands in the open, and a stove that has burned', () => {
  const c = compileAssembly(woodStoveShelterBlueprint()), solids = c.parts.filter((p) => p.path !== 'air')
  const grime = (m?: Marks) => {
    const g = merged(solids, c, false, m)!, by = g.getAttribute('wearBy'), at = g.getAttribute('position')
    const mean = (pick: (y: number, r: number) => boolean) => {
      const some = [...Array(by.count).keys()].filter((i) => pick(at.getY(i), Math.hypot(at.getX(i), at.getZ(i))))
      return some.reduce((sum, i) => sum + by.getY(i), 0) / some.length
    }
    const top = Math.max(...[...Array(at.count).keys()].map((i) => at.getY(i)))
    return { roof: mean((y) => y > top - 0.001), stove: mean((y, r) => y > 0.05 && y < 0.7 && r < 0.5) }
  }
  expect(grime().roof).toBeCloseTo(0.45, 1)
  expect(grime().stove).toBe(0)
  expect(grime({ ...marks({}), fired: new Set(['stove']) }).stove).toBeCloseTo(0.6, 2)
})

it('redraws a build when its machine gives way, and again once it is mended', () => {
  const { field, build } = place(emptyField(), 'rack', 'Rack', cargoRackBlueprint(), { x: 0, y: 0, z: 0, yaw: 0 })
  const hurt: PlacedBuild = { ...build, structural: { 'rail-left': { status: 'failed', cause: 'overload' } } }
  expect([...savedMarks(hurt).structural]).toEqual([['rail-left', 'failed']])
  const scene = new T.Scene(), view = createFieldRenderer(scene), machines = createMachines()
  const state = { ...field, builds: [hurt] }
  machines.sync(state, () => calm)
  view.sync(state)
  const mesh = () => scene.getObjectByName('build:' + build.id)!.children[0] as T.Mesh
  const update = (dt: number) => view.update(dt, machines, { x: 0, z: 0 }, new T.Vector3(0, 2, 5))
  const failed = mesh()
  update(0.1)
  expect(mesh()).toBe(failed)
  machines.renew(build.id, 'rail-left')
  update(0.6)
  expect(mesh()).not.toBe(failed)
  expect(mesh().geometry.getAttribute('position').count).toBeLessThan(failed.geometry.getAttribute('position').count)
  view.dispose()
})
