import * as T from 'three'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { baseline } from '../wilderness/seasons'
import { strips } from '../land'
import { createField } from './index'
import { doorsOf, type Solid } from './render'
import { compileAssembly } from '../engineering'
import { blueprint } from './state'
import type { CustomStrip, PlacedBuild } from './state'
import { syncStrips } from './strips'

// Node has no DOM: just enough canvas for the meter's LCD and the breath sprites.
const ctx2d = new Proxy({}, { get: (_t, k) => (k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {}), set: () => true })
const fakeCanvas = () => ({ width: 0, height: 0, getContext: () => ctx2d, addEventListener() {}, removeEventListener() {} })
let hadDocument = false
beforeAll(() => {
  hadDocument = 'document' in globalThis
  if (!hadDocument) (globalThis as { document?: unknown }).document = { createElement: fakeCanvas, pointerLockElement: null }
})
afterAll(() => {
  if (!hadDocument) delete (globalThis as { document?: unknown }).document
  syncStrips([])
})

function rig() {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(62, 1, 0.05, 1000)
  const store: { builds: readonly PlacedBuild[]; strips: readonly CustomStrip[] } = { builds: [], strips: [] }
  const feet = new T.Vector3(0, 0, 0)
  let yaw = 0
  let solids: Solid[] = []
  let saves = 0
  // A dry gravel bench at 30 m, well away from every surveyed strip.
  const at = { x: 3000, z: 3000 }
  const field = createField({
    scene, camera, canvas: fakeCanvas() as unknown as HTMLCanvasElement,
    altitude: () => 30,
    season: () => baseline,
    conditions: () => ({ temp: -12, wx: 6, wz: 0, rain: 0, snow: 0, cover: 0.5, sun: new T.Vector3(0, -1, 0) }),
    load: () => store,
    save: (builds, s) => ((store.builds = builds), (store.strips = s), saves++),
    walking: () => true,
    feet: () => feet,
    yaw: () => yaw,
    solids: (list) => (solids = list),
  })
  feet.set(at.x, 30, at.z)
  camera.position.set(at.x, 31.7, at.z)
  return { scene, camera, store, feet, field, at, solids: () => solids, saves: () => saves, setYaw: (y: number) => (yaw = y) }
}

describe('building in the field', () => {
  test('a blueprint goes down in front of the pilot, at the turn they gave it, on no grid', () => {
    const r = rig()
    r.setYaw(0.37)
    r.field.api.mode(true)
    r.field.api.select('shelter')
    r.field.api.turn(Math.PI / 12)
    r.field.frame(1 / 60)
    const put = r.field.api.place()
    expect(put).toMatchObject({ ok: true, id: 'shelter-1' })
    const b = r.store.builds[0]
    // In front of the feet along the facing, as far as its footprint needs.
    const ahead = Math.hypot(b.pose.x - r.at.x, b.pose.z - r.at.z)
    expect(ahead).toBeGreaterThan(3)
    expect((b.pose.x - r.at.x) / ahead).toBeCloseTo(Math.sin(0.37), 6)
    expect((b.pose.z - r.at.z) / ahead).toBeCloseTo(-Math.cos(0.37), 6)
    expect(b.pose.yaw).toBeCloseTo(-0.37 + Math.PI / 12, 9)
    expect(b.pose.y).toBeCloseTo(29.98, 6)
    // It is drawn, solid to walk into (except its door), and running.
    r.field.frame(1 / 60)
    expect(r.scene.getObjectByName('build:shelter-1')).toBeDefined()
    expect(r.solids().length).toBeGreaterThan(10)
    expect(r.solids().some((s) => s.id.endsWith(':wall-south'))).toBe(false)
    expect(r.field.api.probe('shelter-1', 'stove')!.burning).toBe(true)
    // Another shelter in the same spot will not fit.
    const again = r.field.api.place('shelter', { x: b.pose.x + 1, z: b.pose.z, yaw: 0 })
    expect(again.ok).toBe(false)
    expect(again.reason).toMatch(/runs into the wood-stove shelter/)
    r.field.dispose()
  })

  test('a lamp snaps onto the winch under the dot, lights from its battery, and the meter reads it', () => {
    const r = rig()
    expect(r.field.api.place('winch', { x: r.at.x + 3, z: r.at.z, yaw: 0 }).ok).toBe(true)
    r.field.frame(1 / 60)
    // Look straight down onto a bare patch of the winch's base plate.
    const look = (x: number, z: number) => {
      r.camera.position.set(r.at.x + 3 + x, 30.9, r.at.z + z)
      r.camera.lookAt(r.at.x + 3 + x, 0, r.at.z + z)
      r.camera.updateMatrixWorld()
    }
    r.field.api.mode(true)
    r.field.api.select('lamp')
    let ok = false
    for (let x = -0.22; x <= 0.22 && !ok; x += 0.04)
      for (let z = -0.18; z <= 0.18 && !ok; z += 0.04) {
        look(x, z)
        r.field.frame(1 / 60)
        ok = r.field.api.place().ok
      }
    expect(ok).toBe(true)
    expect(r.store.builds).toHaveLength(1)
    const doc = JSON.stringify(r.store.builds[0].document)
    expect(doc).toContain('"halogen-lamp"')
    expect(doc).toContain('"lamp-1-switch-1"')
    for (let k = 0; k < 30; k++) r.field.frame(1 / 30)
    const lamp = r.field.api.probe('winch-1', 'lamp-1')!
    expect(lamp.voltageV!).toBeGreaterThan(11)
    expect(lamp.lumens!).toBeGreaterThan(700)
    expect(lamp.lcd[1]).toMatch(/V .* A/)
    // The multimeter on the same lamp, through the dot.
    r.field.api.mode(false)
    r.field.api.meter(true)
    r.field.frame(0.3)
    expect(r.field.api.reading()?.path).toMatch(/^(lamp-1|plate|lamp-1-switch-1)$/)
    r.field.dispose()
  })

  test('taking a build down removes it, its solids and its machine; dispose leaves nothing behind', () => {
    const r = rig()
    const seen = { geometries: new Set<T.BufferGeometry>(), materials: new Set<T.Material>() }
    r.field.api.place('windsock', { x: r.at.x + 4, z: r.at.z, yaw: 1 })
    r.field.api.place('rack', { x: r.at.x - 4, z: r.at.z, yaw: 2 })
    r.field.api.mode(true)
    r.field.api.select('cabin')
    r.field.frame(1 / 60)
    expect(r.field.api.list().map((b) => b.id)).toEqual(['windsock-1', 'rack-2'])
    expect(r.field.api.dismantle('rack-2').ok).toBe(true)
    r.field.frame(1 / 60)
    expect(r.store.builds.map((b) => b.id)).toEqual(['windsock-1'])
    expect(r.scene.getObjectByName('build:rack-2')).toBeUndefined()
    expect(r.solids().every((s) => s.id.startsWith('windsock-1:'))).toBe(true)
    expect(r.field.api.machines.runtime('rack-2')).toBeUndefined()
    r.scene.traverse((o) => {
      const m = o as T.Mesh
      if (m.geometry) seen.geometries.add(m.geometry)
      for (const mat of [m.material ?? []].flat()) seen.materials.add(mat)
    })
    const disposed = new Set<unknown>()
    for (const x of [...seen.geometries, ...seen.materials]) x.addEventListener('dispose', () => disposed.add(x))
    r.field.dispose()
    // The scene was empty before the field: the builds, the ghost and the meter are all gone.
    expect(r.scene.children).toEqual([])
    expect(r.solids()).toEqual([])
    for (const g of seen.geometries) if (g.getAttribute('position')) expect(disposed.has(g)).toBe(true)
    for (const m of seen.materials) expect(disposed.has(m)).toBe(true)
  })

  test('each shelter has one door: the wall on its front, found from what closes in its air', () => {
    expect([...doorsOf(compileAssembly(blueprint('shelter')!.make()))]).toEqual(['wall-south'])
    expect([...doorsOf(compileAssembly(blueprint('cabin')!.make()))]).toEqual(['cabin/wall-south'])
    expect([...doorsOf(compileAssembly(blueprint('winch')!.make()))]).toEqual([])
  })

  test('X stakes a strip along the way the pilot faces, on the live strip list and in the save', () => {
    const r = rig()
    const count = strips.length
    r.setYaw(Math.PI / 2)
    r.field.api.mode(true)
    const s = r.field.api.stake()
    expect(s.ok).toBe(true)
    expect(s.strip!.heading).toBeCloseTo(Math.PI / 2, 9)
    expect(s.strip!.x).toBeGreaterThan(r.at.x + 60)
    expect(strips).toHaveLength(count + 1)
    expect(r.store.strips).toHaveLength(1)
    expect(r.scene.getObjectByName('field-strips')).toBeDefined()
    // The same line again runs onto the new strip.
    const twice = r.field.api.stake()
    expect(twice.ok).toBe(false)
    expect(twice.reason).toMatch(/Bush Strip 1/)
    r.field.dispose()
    syncStrips([])
  })
})
