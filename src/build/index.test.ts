import * as T from 'three'
import { Career, freshState } from '../career/model'
import { places, flat } from '../career/test/fixtures'
import { parcels, validParcel, type Outfit } from './outfit'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { baseline, type Season, seasonModifiers } from '../wilderness/seasons'
import { nearest } from '../../tests/spots'
import { approach, bank, strips } from '../land'
import { inland } from '../worldsim'
import { createField, type FieldDeps } from './index'
import { type Solid } from './render'
import { lcd } from './meter'
import { addNode, battery, cabinPowerHeatingBlueprint, squareTube, cargoRackBlueprint, cargoWinchBlueprint, compileAssembly, emptyAssembly, partNode, rotate, shaft, toDocument, type Vec3 } from '../engineering'
import { button, Xbox } from '../gamepad'
import { presets } from '../workshop/design'
import { sampleFront } from '../weather/fronts'
import { attach, partKit, raycastBuild, raycastField, snapOn } from './attach'
import { doorsOf, openDoorPose } from './door'
import { blueprint, bounds, compiledOf, emptyField, fieldFromJSON, fieldToJSON, FIREBOX_KG, halfExtents, place, toWorld } from './state'
import { orderInfo } from './outfit'
import { orders, type Show } from './orders'
import { type WorkshopFile } from './workshop'
import { shopMachineFootprint } from '../places/machines'
import type { CustomStrip, PlacedBuild } from './state'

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
})

function rig(
  weatherAt: FieldDeps['weatherAt'] = (at) => ({ temp: -12 - 0.0065 * at.y, wx: 6, wz: 0, cover: 0.5 }),
  workshop?: { text: string | null },
  outfit?: Outfit,
  season: Season = baseline,
) {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(62, 1, 0.05, 1000)
  const store: { builds: readonly PlacedBuild[]; strips: readonly CustomStrip[] } = { builds: [], strips: [] }
  const feet = new T.Vector3(0, 0, 0)
  let yaw = 0
  let walking = true
  let solids: Solid[] = []
  let saves = 0
  // A dry gravel bench at 30 m, well away from every surveyed strip.
  const at = { x: 3000, z: 3000 }
  const field = createField({
    outfit,
    scene,
    camera,
    canvas: fakeCanvas() as unknown as HTMLCanvasElement,
    altitude: () => 30,
    season: () => season,
    conditions: () => ({ temp: -12, wx: 6, wz: 0, rain: 0, snow: 0, cover: 0.5, sun: new T.Vector3(0, -1, 0) }),
    weatherAt,
    load: () => store,
    save: (builds, s) => ((store.builds = builds), (store.strips = s), saves++),
    walking: () => walking,
    feet: () => feet,
    yaw: () => yaw,
    solids: (list) => (solids = list),
    workshop: workshop && { read: () => workshop.text, write: (text) => (workshop.text = text) },
  })
  feet.set(at.x, 30, at.z)
  camera.position.set(at.x, 31.7, at.z)
  return {
    scene, camera, store, feet, field, at, solids: () => solids, saves: () => saves, setYaw: (y: number) => (yaw = y),
    setWalking: (on: boolean) => (walking = on),
  }
}

/** The pilot carries the crate just ordered from the hangar floor to the Cub and secures it. */
function carry(ordered: true | string, career: Career) {
  expect(ordered).toBe(true)
  expect(career.load('shop-' + career.state.outfitSerial)).toBe(true)
}

describe('building in the field', () => {
  test('on-foot repair reads the targeted electrical fault, checks the toolkit and persists only one spend', () => {
    const career = new Career(places, freshState(42), { altitude: flat })
    const home = { x: 3000, z: 3000 }
    const plane = { ...home }
    let toolbox = false
    const out = { model: () => career, plane: () => plane, home, held: () => undefined, toolbox: () => toolbox }
    const r = rig(undefined, undefined, out)
    carry(r.field.orders().buy('stock'), career)
    plane.x += 300
    r.feet.x = plane.x
    const a = addNode(emptyAssembly('power'), partNode('bat', battery({ nominalV: 12, capacityAh: 20, chemistry: 'lead-acid' })))
    r.store.builds = [
      {
        id: 'test-1',
        blueprint: 'workshop:power',
        name: 'Power',
        document: toDocument(a),
        stoves: {},
        switches: {},
        pose: { x: plane.x, y: 30.3, z: plane.z - 1, yaw: 0 },
        electrical: { bat: { open: true, cause: 'Frozen battery', ah: 1 } },
      },
    ]
    r.camera.position.set(plane.x, 31.5, plane.z)
    r.camera.lookAt(plane.x, 30.3, plane.z - 1)
    r.camera.updateMatrixWorld()
    r.field.frame(1 / 60)
    const desk = r.field.orders()
    expect(desk.inspect?.failure).toMatch(/Frozen/)
    expect(desk.repair()).toMatch(/bench/i)
    expect(career.sheet().payloadKg).toBe(25)
    toolbox = true
    expect(desk.repair()).toMatch(/Replaced/)
    expect(desk.repair()).toMatch(/again/)
    expect(career.sheet().payloadKg).toBe(25 - desk.spare!.kg)
    expect(r.store.builds[0].electrical!.bat.ah).toBe(20)
    expect(r.store.builds[0].electrical!.bat.cause).toBeUndefined()
    expect(r.field.orders().spare).toBeUndefined()
    r.field.dispose()
  })

  test('a second workshop spends local stock only after a successful placement and loses tools when packed', () => {
    const career = new Career(places, freshState(42), { altitude: flat })
    const home = { x: 3000, z: 3000 }
    const plane = { ...home }
    const out = { model: () => career, plane: () => plane, home, held: () => undefined }
    const doc = toDocument(presets['Bolted plates']())
    const r = rig(undefined, { text: JSON.stringify({ slots: [['Bracket', doc]] }) }, out)
    const field = r.field
    carry(field.orders().buy('bench'), career)
    carry(field.orders().buy('stock'), career)
    plane.x += 500
    r.feet.x = plane.x
    const stand = { x: plane.x, z: plane.z - 2 }
    const draw = () => field.api.place('workshop:Bracket', stand)
    expect(draw().reason).toMatch(/workbench/i)
    field.orders().preview('outfit:bench')
    const c = controller()
    c.hold(button.a)
    field.pad(c.x, 1 / 60)
    expect(field.building).toBe(false)
    expect(field.busy()).toBe(true) // the same press must not also pick up freight
    field.frame(1 / 60)
    expect(field.busy()).toBe(false)
    const bench = field.api.list()[0]
    expect(bench.blueprint).toBe('outfit:bench')
    expect(field.api.saveToWorkshop(bench.id)).toEqual({
      ok: false,
      reason: 'store-bought shop machines cannot be edited in the Workshop',
    })
    expect(career.sheet().payloadKg).toBe(25)
    expect(draw().reason).toMatch(/runs into/)
    expect(career.sheet().payloadKg).toBe(25)
    stand.x += 2
    expect(draw().ok).toBe(true)
    expect(career.sheet().payloadKg).toBe(24)
    expect(field.orders().pack(bench.id).ok).toBe(true)
    expect(field.hint(false)).toBe('Packed the folding workbench')
    expect(field.orders().pack(bench.id).ok).toBe(false)
    expect(parcels(out).filter((c) => c.spec.job === 'outfit:bench')).toHaveLength(1)
    stand.x += 2
    expect(draw().reason).toMatch(/workbench/i)
    expect(career.sheet().payloadKg).toBe(24)
    field.dispose()
  })
  test('an unpacked machine stands, collides and keeps others clear as its whole shop model', () => {
    const career = new Career(places, freshState(42), { altitude: flat })
    const home = { x: 3000, z: 3000 }
    const out = { model: () => career, plane: () => home, home, held: () => undefined }
    const r = rig(undefined, undefined, out)
    const field = r.field
    expect(field.orders().buy('mill')).toBe(true)
    const mill = { x: r.at.x + 3, z: r.at.z }
    expect(field.api.place('outfit:mill', { ...mill, yaw: 0 })).toMatchObject({ ok: true, id: 'outfit:mill-1' })
    const { width, height, depth } = shopMachineFootprint('milling-machine')
    const solid = r.solids().filter((s) => s.id.startsWith('outfit:mill-1:'))
    expect(solid.map((s) => s.id)).toEqual(['outfit:mill-1:milling-machine'])
    expect(solid[0].half).toEqual([width / 2, height / 2, depth / 2])
    expect(solid[0].position.y).toBeCloseTo(29.98 + height / 2, 6)
    // A press 1 m off would have cleared the old folding fixture, but not the mill's knee and head.
    expect(field.orders().buy('press')).toBe(true)
    expect(field.api.place('outfit:press', { x: mill.x + 1, z: mill.z, yaw: 0 }).reason).toMatch(/runs into the milling machine/)
    expect(field.api.place('outfit:press', { x: mill.x + 1.4, z: mill.z, yaw: 0 }).ok).toBe(true)

    // Oriented footprint overlap: two 2.12 x 1.02 m benches reject a 12 cm X overlap, accept 78 cm Z clearance, and check yawed overlaps.
    expect(field.orders().buy('bench')).toBe(true)
    expect(field.orders().buy('bench')).toBe(true)
    const b0 = { x: r.at.x - 4, z: r.at.z }
    expect(field.api.place('outfit:bench', { ...b0, yaw: 0 })).toMatchObject({ ok: true })
    expect(field.api.place('outfit:bench', { x: b0.x + 2, z: b0.z, yaw: 0 }).reason).toMatch(/runs into the folding workbench/)
    expect(field.api.place('outfit:bench', { x: b0.x, z: b0.z + 1.4, yaw: Math.PI / 2 }).reason).toMatch(/runs into the folding workbench/)
    expect(field.api.place('outfit:bench', { x: b0.x + 1.2, z: b0.z + 0.9, yaw: 0.7 }).reason).toMatch(/runs into the folding workbench/)
    expect(field.api.place('outfit:bench', { x: b0.x, z: b0.z + 1.8, yaw: 0 }).ok).toBe(true)
    // Two benches both rotated 0.7 rad and spaced 2.0 m along their long axis still overlap by 12 cm.
    expect(field.orders().buy('bench')).toBe(true)
    expect(field.orders().buy('bench')).toBe(true)
    const bRot = { x: r.at.x - 4, z: r.at.z - 5, yaw: 0.7 }
    expect(field.api.place('outfit:bench', bRot)).toMatchObject({ ok: true })
    expect(
      field.api.place('outfit:bench', { x: bRot.x + 2 * Math.cos(0.7), z: bRot.z - 2 * Math.sin(0.7), yaw: 0.7 }).reason,
    ).toMatch(/runs into the folding workbench/)

    // Aiming through an open hydraulic press packs the workbench behind it, and inspecting reports honest machine identity.
    expect(field.orders().buy('press')).toBe(true)
    const pressRes = field.api.place('outfit:press', { x: r.at.x, z: r.at.z - 1.52, yaw: 0 })
    const benchRes = field.api.place('outfit:bench', { x: r.at.x, z: r.at.z - 2.9, yaw: 0 })
    expect(pressRes.ok).toBe(true)
    expect(benchRes.ok).toBe(true)
    r.camera.position.set(r.at.x, 29.98 + 0.22, r.at.z - 0.3)
    r.camera.lookAt(r.at.x, 29.98 + 0.22, r.at.z - 5)
    r.camera.updateMatrixWorld(true)
    expect(field.orders().inspect?.name).toBe('Folding workbench')
    expect(field.orders().inspect?.path).toBe('workbench')
    r.camera.position.set(r.at.x, 29.98 + 0.22, r.at.z)
    r.camera.lookAt(r.at.x, 29.98 + 0.22, r.at.z - 5)
    r.camera.updateMatrixWorld(true)
    expect(field.api.dismantle()).toMatchObject({ ok: true })
    expect(field.api.list().some((x) => x.id === pressRes.id)).toBe(true)
    expect(field.api.list().some((x) => x.id === benchRes.id)).toBe(false)
    field.dispose()
  })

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
    // The multimeter on the same lamp, through the dot: look down onto the lamp itself.
    const b = r.store.builds[0]
    const lampAt = toWorld(b.pose, compiledOf(b).byPath.get('lamp-1')!.pose.position)
    r.camera.position.set(lampAt[0], lampAt[1] + 0.5, lampAt[2])
    r.camera.lookAt(lampAt[0], lampAt[1], lampAt[2])
    r.camera.updateMatrixWorld()
    r.field.api.mode(false)
    r.field.api.meter(true)
    r.field.frame(0.3)
    const probed = r.field.api.reading()!
    expect(probed.path).toBe('lamp-1')
    expect(probed.voltageV!).toBeGreaterThan(11)
    expect(probed.lumens!).toBeGreaterThan(700)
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
    // Disposing the field takes its staked strips off the live list with it.
    r.field.dispose()
    expect(strips).toHaveLength(count)
    expect(strips.some((s) => s.staked)).toBe(false)
  })

  test('a strip cannot be staked through a build', () => {
    const r = rig()
    expect(r.field.api.place('shelter', { x: 3000, z: 2936, yaw: 0 }).ok).toBe(true)
    r.setYaw(0)
    r.field.api.mode(true)
    const s = r.field.api.stake()
    expect(s.ok).toBe(false)
    expect(s.reason).toBe('it runs into the wood-stove shelter')
    expect(r.store.strips).toHaveLength(0)
    // With the shelter taken down, the same line is fit for a strip.
    r.field.api.dismantle('shelter-1')
    expect(r.field.api.stake().ok).toBe(true)
    r.field.dispose()
  })

  test('stoking over and over fills the firebox and no more, and the shelter survives the save', () => {
    const r = rig()
    r.field.api.place('shelter', { x: r.at.x, z: r.at.z - 6, yaw: 0 })
    r.field.frame(1 / 60)
    for (let i = 0; i < 60; i++) r.field.api.stoke('shelter-1', 4)
    expect(r.field.api.machines.stoke('shelter-1', 'stove', 4)).toBe(0)
    r.field.flush()
    expect(r.store.builds[0].stoves.stove.fuelKg).toBe(FIREBOX_KG)
    const back = fieldFromJSON(fieldToJSON({ builds: r.store.builds, strips: r.store.strips }))
    expect(back.builds.map((b) => b.id)).toEqual(['shelter-1'])
    expect(back.builds[0].stoves.stove).toEqual({ fuelKg: FIREBOX_KG, lit: true })
    r.field.dispose()
  })

  test('a restored career brings its builds back as they were saved, not as they last ran', () => {
    const r = rig()
    r.field.api.place('shelter', { x: r.at.x, z: r.at.z - 6, yaw: 0 })
    r.field.frame(1 / 60)
    r.field.api.stoke('shelter-1', 4)
    r.field.frame(1 / 60)
    expect(r.field.api.probe('shelter-1', 'stove')).toMatchObject({ burning: true })
    expect(r.field.api.probe('shelter-1', 'stove')!.fuelKg!).toBeGreaterThan(15)
    const cold = { stove: { fuelKg: 0, lit: false } }
    // A restore from a save: the same build, deserialized afresh, with a cold empty stove. Flushed
    // before any frame sees it (a swap right after the restore).
    const saved = JSON.parse(fieldToJSON({ builds: r.store.builds, strips: [] }))
    saved.builds[0].stoves = cold
    r.store.builds = fieldFromJSON(JSON.stringify(saved)).builds
    r.field.flush()
    expect(r.store.builds[0].stoves).toEqual(cold)
    r.field.frame(1)
    r.field.flush()
    expect(r.store.builds[0].stoves).toEqual(cold)
    expect(r.field.api.probe('shelter-1', 'stove')).toMatchObject({ burning: false, fuelKg: 0 })
    // An in-memory restore that shares the document object is re-hydrated the same way.
    r.field.api.stoke('shelter-1', 4)
    r.field.frame(1)
    r.store.builds = [{ ...r.store.builds[0], stoves: cold }]
    r.field.frame(1)
    r.field.flush()
    expect(r.store.builds[0].stoves).toEqual(cold)
    r.field.dispose()
  })

  test('the open door is where it is drawn: the doorway is open, the leaf is the door, and nothing mounts on it', () => {
    const r = rig()
    const pose = { x: r.at.x, y: 29.98, z: r.at.z - 6, yaw: 0 }
    r.field.api.place('shelter', { x: pose.x, z: pose.z, yaw: 0 })
    r.field.frame(1 / 60)
    const field = { builds: r.store.builds, strips: [] }
    const c = compiledOf(r.store.builds[0])
    const door = c.byPath.get('wall-south')!
    const doorway = door.pose.position
    // Straight through the middle of the doorway, from outside: the ray goes in past where the door would close.
    const from = toWorld(r.store.builds[0].pose, [0, doorway[1], doorway[2] - 2])
    const inside = raycastField(field, from, [0, 0, 1], 8)!
    expect(inside.path).not.toBe('wall-south')
    expect(inside.point[2]).toBeGreaterThan(pose.z + doorway[2] + 0.2)
    // So a lamp aimed through the doorway goes on what is really there, not on the air in the doorway.
    const snapped = snapOn(inside, partKit('lamp')!)
    if (snapped.ok) expect(snapped.world!.position[2]).toBeGreaterThan(pose.z + doorway[2] + 0.2)
    // Square onto the swung-open leaf: that is the door, and it swings, so nothing mounts on it.
    const open = openDoorPose(door)
    const h = halfExtents(door.spec.shape)
    const thin: Vec3 = [0, 0, 0]
    thin[h.indexOf(Math.min(...h))] = 1
    const n = rotate(open.quaternion, thin)
    const leaf = toWorld(r.store.builds[0].pose, open.position)
    const eye: Vec3 = [leaf[0] + 1.5 * n[0], leaf[1] + 1.5 * n[1], leaf[2] + 1.5 * n[2]]
    const onLeaf = raycastField(field, eye, [-n[0], -n[1], -n[2]], 4)!
    expect(onLeaf.path).toBe('wall-south')
    expect(onLeaf.distance).toBeCloseTo(1.5 - Math.max(Math.min(...h), 0.01), 6) // the ray meets panels at least 1 cm thick
    expect(snapOn(onLeaf, partKit('lamp')!)).toMatchObject({ ok: false, reason: 'the door swings; fit it to a wall' })
    r.field.dispose()
  })

  test('each machine runs in the weather where it stands: a front 20 km away blows differently', () => {
    const seed = 1997, minutes = 9 * 60
    const r = rig((at) => {
      const w = sampleFront(seed, minutes, at.x, at.z, at.y)
      return { temp: w.temperatureC, wx: w.windX, wz: w.windZ, cover: w.cover }
    })
    r.field.api.place('windsock', { x: r.at.x, z: r.at.z - 6, yaw: 0 })
    const there = nearest((x, z) => bank(x, z) > 100 && !inland(x, z) && !approach(x, z), 100, { x: r.at.x - 20000, z: r.at.z })
    r.field.api.place('windsock', { ...there, yaw: 0 })
    r.field.frame(1 / 60)
    const [near, far] = r.store.builds
    expect(near.pose.y).toBe(far.pose.y)
    const wind = (b: PlacedBuild) => {
      const w = sampleFront(seed, minutes, b.pose.x, b.pose.z, b.pose.y)
      return Math.hypot(w.windX, w.windZ)
    }
    expect(r.field.api.machines.weather(near.id)!.windSpeedMs).toBeCloseTo(wind(near), 9)
    expect(r.field.api.machines.weather(far.id)!.windSpeedMs).toBeCloseTo(wind(far), 9)
    expect(Math.abs(wind(near) - wind(far))).toBeGreaterThan(0.5)
    r.field.dispose()
  })
})

// The Workshop's file as /workshop.html leaves it: the bench drawing, the named drawings and the course.
const workshopFile = (slots: [string, unknown][]) =>
  JSON.stringify({ draft: toDocument(cargoRackBlueprint()), slots, course: 'bench' })

test('the hangar fabricates a working generator from raw stock and a saved drawing', () => {
  const career = new Career(places, freshState(42), { altitude: flat })
  const home = { x: 3000, z: 3000 }
  const shop = { text: workshopFile([['Homemade', toDocument(presets['Skid generator']())]]) }
  const { field } = rig(undefined, shop, { model: () => career, plane: () => home, home, held: () => undefined })
  const desk = field.orders()
  for (let i = 0; i < 2; i++) expect(desk.buy('stock')).toBe(true)
  expect(desk.machine('hangar:bench', desk.workshop[0])).toMatch(/Queued/)
  expect(field.orders().site.kg).toBeLessThan(50)
  for (let i = 0; i < 320; i++) field.frame(0.05)
  const kit = field.orders().ready.find((item) => item.name === 'Homemade')!
  expect(kit).toBeDefined()
  const placed = field.api.place(kit.id, { x: home.x, z: home.z - 2 })
  expect(placed.ok, placed.reason).toBe(true)
  expect(desk.operate(placed.id!, 'refuel')).toContain('4.00 L')
  desk.operate(placed.id!, 'operate')
  for (let i = 0; i < 50; i++) field.frame(0.05)
  expect(field.api.probe(placed.id!, 'alternator')!.voltageV).toBe(120)
  field.dispose()
})

test('a built generator runs a custom lathe, retains its fuel in freight and resumes a saved job', () => {
  const career = new Career(places, freshState(42), { altitude: flat })
  const home = { x: 3000, z: 3000 }
  const plane = { ...home }
  const out: Outfit = { model: () => career, plane: () => plane, home, held: () => undefined }
  const axle = addNode(emptyAssembly('Axle'), partNode('axle', shaft({ diameterMm: 20, lengthM: 0.35 })))
  const shop = {
    text: workshopFile([
      ['Field set', toDocument(presets['Skid generator']())],
      ['South Bend', toDocument(presets['Bench turning lathe']())],
      ['Axle', toDocument(axle)],
    ]),
  }
  const { field, feet, camera, store } = rig(undefined, shop, out)
  const { api } = field
  for (const t of ['bench', 'stock'] as const) carry(field.orders().buy(t), career)
  for (const drawing of field.orders().workshop.slice(0, 2)) carry(field.orders().buy(drawing), career)
  plane.x += 300
  feet.x = plane.x
  camera.position.x = plane.x
  const setup = (name: string, dx: number) => {
    const item = field.orders().ready.find((i) => i.name === name)!
    const placed = api.place(item.id, { x: feet.x + dx, z: feet.z - 2 })
    expect(placed.ok, placed.reason).toBe(true)
    return placed.id!
  }
  const bench = setup('Folding workbench', 0)
  const lathe = setup('South Bend', -2)
  const gen = setup('Field set', 2)
  const desk = field.orders()
  const wire = (id: string) => desk.operate(id, { bench, kind: 'heavy' })
  const toggle = (id: string) => desk.operate(id, 'operate')
  expect(toggle(gen)).toMatch(/Tank empty/)
  // Away from the hangar there is no fuel to buy: the pilot pours from a can held over the tank.
  expect(desk.operate(gen, 'refuel')).toMatch(/fuel can/)
  const tank = desk.plant.devices.get(gen)!
  const over = new T.Vector3(tank.pose.x, tank.pose.y + 1.6, tank.pose.z)
  expect(field.pourTarget(over, new T.Vector3(0, -1, 0))!.add(1.5)).toBeCloseTo(1.5, 6)
  expect(tank.drive.fuelL).toBeCloseTo(1.5, 6)
  expect(wire(gen)).toMatch(/Connected/)
  expect(wire(lathe)).toMatch(/Connected/)
  toggle(gen)
  expect(desk.machine(bench, desk.workshop[2])).toMatch(/Queued/)
  const run = (n: number) => {
    for (let i = 0; i < n * 20; i++) field.frame(0.05)
  }
  run(3)
  const progress = () => desk.plant.devices.get(bench)!.drive.batch?.done
  expect(progress()).toBeGreaterThan(0)
  expect(api.probe(lathe, 'spindle')!.rpm).toBeGreaterThan(700)
  expect(api.probe(gen, 'alternator')!.currentA).toBeGreaterThan(3)
  const fuel = api.probe(gen, 'alternator')!.fuelL!
  expect(fuel).toBeLessThan(1.5)
  expect(api.dismantle(gen).ok).toBe(true)
  const packed = parcels(out).find((c) => c.spec.label === 'Field set')!
  expect(validParcel(packed.spec.id, JSON.parse(JSON.stringify(packed)))).toBe(true)
  const cut = progress()
  store.builds = fieldFromJSON(fieldToJSON(store)).builds
  run(3)
  expect(progress()).toBe(cut)
  expect(api.probe(lathe, 'spindle')!.voltageV).toBe(0)
  const restored = setup('Field set', 2)
  expect(api.probe(restored, 'alternator')!.fuelL).toBe(fuel)
  expect(wire(restored)).toMatch(/Connected/)
  toggle(restored)
  run(12)
  expect(field.orders().ready.map((i) => i.name)).toEqual(['Axle'])
  expect(field.orders().site.kg).toBe(24)
  field.dispose()
})

test('an unplugged welder still shows its tripped breaker without drawing an arc at a missing bench', () => {
  const career = new Career(places, freshState(42), { altitude: flat })
  const home = { x: 3000, z: 3000 }
  const r = rig(undefined, undefined, { model: () => career, plane: () => home, home, held: () => undefined })
  const { field } = r
  const { api } = field
  for (const t of ['bench', 'welder'] as const) expect(field.orders().buy(t)).toBe(true)
  const bench = api.place('outfit:bench', { x: home.x - 2, z: home.z - 2 }).id!
  const putWelder = () => api.place('outfit:welder', { x: home.x, z: home.z - 2 }).id!
  const welder = putWelder()
  const desk = field.orders()
  expect(desk.operate(welder, { bench, kind: 'light' })).toMatch(/Connected/)
  desk.plant.devices.get(welder)!.drive.trip = 'Overload'
  field.frame(0.05)
  expect(desk.operate(welder, 'unplug')).toBe('Disconnected')
  field.frame(0.05)
  expect(api.dismantle(welder).ok).toBe(true)
  const placed = putWelder()
  field.frame(0.05)
  expect(api.probe(placed, 'welder')?.failure).toBe('Overload')
  expect(desk.operate(placed, 'operate')).toMatch(/reset/)
  field.dispose()
})

test('a remote cut needs a live lead, survives packing its generator and produces one kit', () => {
  const career = new Career(places, freshState(42), { altitude: flat })
  const home = { x: 3000, z: 3000 }
  const plane = { ...home }
  const axle = addNode(emptyAssembly('Axle'), partNode('axle', shaft({ diameterMm: 20, lengthM: 0.35 })))
  const r = rig(
    undefined,
    { text: workshopFile([['Axle', toDocument(axle)]]) },
    { model: () => career, plane: () => plane, home, held: () => undefined },
  )
  const { field, feet, store } = r
  const { api } = field
  for (const item of ['stock', 'bench', 'lathe', 'generator'] as const) carry(field.orders().buy(item), career)
  plane.x += 300
  feet.x = plane.x
  const setup = (name: string, dx: number) => {
    const result = api.place('outfit:' + name, { x: feet.x + dx, z: feet.z - 2 })
    expect(result.ok, result.reason).toBe(true)
    return result.id!
  }
  const bench = setup('bench', 0)
  const lathe = setup('lathe', -2.5)
  const generator = setup('generator', 2)
  const desk = field.orders()
  const drawing = desk.workshop.find((d) => d.name === 'Axle')!
  expect(api.place(drawing.id, { x: feet.x, z: feet.z + 3 }).reason).toMatch(/Machine a kit/)
  const wire = (id: string) => desk.operate(id, { bench, kind: 'heavy' })
  wire(lathe)
  wire(generator)
  desk.operate(generator, 'operate')
  expect(desk.machine(bench, drawing)).toMatch(/Queued/)
  expect(api.dismantle(bench).reason).toMatch(/workpiece/)
  const advance = (seconds: number) => {
    for (let i = 0; i < seconds * 20; i++) field.frame(0.05)
  }
  advance(3)
  const read = () => api.probe(lathe, 'lathe')!
  expect(read().currentA).toBeGreaterThan(4)
  expect(read().rpm).toBeGreaterThan(600)
  const fuel = api.probe(generator, 'generator')!.fuelL!
  expect(fuel).toBeLessThan(2)
  expect(api.dismantle(generator).ok).toBe(true)
  const progress = () => store.builds.find((b) => b.id === bench)!.drive!.batch!.done
  const part = progress()
  expect(part).toBeGreaterThan(0)
  store.builds = fieldFromJSON(fieldToJSON(store)).builds
  advance(6)
  expect(read().voltageV).toBe(0)
  expect(progress()).toBe(part)
  field.orders()
  const replacement = setup('generator', 2)
  expect(api.probe(replacement, 'generator')!.fuelL).toBe(fuel)
  wire(replacement)
  desk.operate(replacement, 'operate')
  advance(12)
  expect(field.orders().site.kg).toBe(24)
  expect(field.orders().ready.map((p) => p.name)).toEqual(['Axle'])
  field.dispose()
})

describe('a damaged rack takes one new rail', () => {
  const broke = { status: 'failed', cause: '6061-T6 aluminium broke in bending: 428 MPa past its 319 MPa ultimate strength' } as const
  const bent = { status: 'yielded', cause: '6061-T6 aluminium yielded in bending (permanent bend): 290 MPa past its 276 MPa yield' } as const
  /** A cargo rack with a battery and a switched-off lamp (and two solar panels to catch snow), both rails damaged by snow. */
  function damagedRack(at: { x: number; z: number }, solar = false): PlacedBuild {
    let f = place(emptyField(), 'rack', 'Cargo rack', blueprint('rack')!.make(), { x: at.x, y: 30.06, z: at.z, yaw: 0 }).field
    const kits: [string, number, number][] = [['battery', 0.58, 0], ['lamp', -0.58, 0.15]]
    if (solar) kits.push(['solar', 0.1, 0.3], ['solar', -0.1, -0.3])
    for (const [kit, x, z] of kits) {
      const b = f.builds[0]
      const a = attach(f, raycastBuild(b, toWorld(b.pose, [x, 0.8, z]), [0, -1, 0], 2)!, partKit(kit)!)
      expect(a.attachment.ok).toBe(true)
      f = a.field
    }
    return { ...f.builds[0], switches: { 'lamp-1-switch-1': false }, structural: { 'rail-right': broke, 'rail-left': bent } }
  }
  /** A single 4130 rail, 2.1 mm wall, saved in the Workshop as a named drawing. */
  const steelRail = () => {
    const spec = squareTube({ sideMm: 25.4, wallMm: 2.1, lengthM: 1.2, material: 'steel-4130', holeMm: 6.35, holes: 4 })
    return { text: JSON.stringify({ slots: [['4130 rail', toDocument(addNode(emptyAssembly('4130 rail'), partNode('rail', spec)))]] }) }
  }
  function setup() {
    const career = new Career(places, freshState(42), { altitude: flat })
    const home = { x: 3000, z: 3000 }
    const plane = { ...home }
    const out: Outfit = { model: () => career, plane: () => plane, home, held: () => undefined }
    const shop = steelRail()
    // The weather over the field: −12 °C at sea level and 6 m/s, and the snow falling now.
    const sky = { temp: -12, snow: 0 }
    const r = rig((at) => ({ temp: sky.temp - 0.0065 * at.y, wx: 6, wz: 0, cover: 0.5, snow: sky.snow }), shop, out)
    const away = { x: home.x + 500, z: home.z }
    const go = (p: { x: number; z: number }) => ((plane.x = p.x), (plane.z = p.z), (r.feet.x = p.x), (r.feet.z = p.z))
    const rack = () => r.store.builds.find((b) => b.blueprint === 'rack')!
    /** Look at a part of the rack from 1.5 m off its right side (or its left, side −1). */
    const look = (path: string, side = 1) => {
      const b = rack()
      const p = toWorld(b.pose, compiledOf(b).byPath.get(path)!.pose.position)
      r.camera.position.set(p[0], p[1], p[2] + 1.5 * side)
      r.camera.lookAt(p[0], p[1], p[2])
      r.camera.updateMatrixWorld()
      r.field.frame(1 / 60)
      return r.field.orders()
    }
    return { career, r, shop, go, home, away, rack, look, out, sky }
  }

  test('made from a Workshop drawing: refused at a bare strip, fitted at an equipped outpost, and nothing else changes', () => {
    const { career, r, go, home, away, rack, look } = setup()
    go(away)
    r.store.builds = [damagedRack({ x: away.x, z: away.z - 3 })]
    r.field.frame(1 / 60)
    const charge = r.field.api.machines.remembered(rack().id)!.electrical!['battery-1'].ah!
    let desk = look('rail-right')
    expect(desk.inspect?.path).toBe('rail-right')
    expect(desk.inspect?.failure).toBe(broke.cause)
    expect(desk.swaps.map((s) => [s.name, s.kind])).toEqual([['4130 rail', 'drawing']])
    // A bare strip: no bench, no stock. Refused, and nothing moves.
    expect(desk.swaps[0].job).toEqual({ needed: ['bench'], watts: 0, kg: 2 })
    expect(desk.swaps[0].why).toBe('Need Folding workbench · 2 kg more stock')
    const before = rack()
    expect(desk.swap('workshop:4130 rail')).toBe('Need Folding workbench · 2 kg more stock')
    expect(rack().document).toBe(before.document)
    expect(rack().structural).toEqual({ 'rail-right': broke, 'rail-left': bent })
    expect(career.sheet().payloadKg).toBe(0)

    // Fly in a bench and a crate of stock, and set the bench up beside the rack.
    go(home)
    carry(r.field.orders().buy('bench'), career)
    carry(r.field.orders().buy('stock'), career)
    go(away)
    expect(r.field.api.place('outfit:bench', { x: away.x + 3, z: away.z, yaw: 0 }).ok).toBe(true)
    expect(career.sheet().payloadKg).toBe(25)
    desk = look('rail-right')
    expect(desk.swaps[0].why).toBeUndefined()
    expect(desk.swap('workshop:4130 rail')).toMatch(/^Fitted a .*4130.* as rail-right$/)
    expect(career.sheet().payloadKg).toBe(23)
    const now = rack()
    expect(compiledOf(now).issues.filter((i) => i.severity === 'error')).toEqual([])
    expect(compiledOf(now).byPath.get('rail-right')!.spec.material).toBe('steel-4130')
    expect(compiledOf(now).byPath.get('rail-left')!.spec.material).toBe('al-6061-t6')
    expect(now.pose).toEqual(before.pose)
    expect(now.structural).toEqual({ 'rail-left': bent })
    expect(now.switches).toEqual({ 'lamp-1-switch-1': false })
    expect(now.electrical!['battery-1'].ah).toBeCloseTo(charge, 6)
    // The new rail is sound, so the desk offers no more swaps for it; the bent one still reads bent.
    expect(look('rail-right').inspect?.failure).toBeUndefined()
    expect(look('rail-right').swaps).toEqual([])
    expect(fieldFromJSON(fieldToJSON({ builds: r.store.builds, strips: [] })).builds.find((b) => b.blueprint === 'rack')!.structural).toEqual({ 'rail-left': bent })
    r.field.dispose()
  })

  test('ordered made at Spruce Creek: a 2 kg rail flies in lighter than a whole rack or the shop to make it', () => {
    const { career, r, go, home, away, rack, look, out } = setup()
    go(home)
    const drawing = r.field.orders().workshop[0]
    const one = orderInfo(drawing), whole = orderInfo(blueprint('rack')!)
    expect(one.kg).toBe(2)
    expect(whole.kg).toBe(3)
    expect(one.price).toBeLessThan(whole.price)
    // Making it on site means carrying the shop: a 14 kg bench and a 25 kg crate of stock.
    expect(orderInfo('bench').kg + orderInfo('stock').kg).toBe(39)
    carry(r.field.orders().buy(drawing), career)
    expect(career.sheet().payloadKg).toBe(2)

    go(away)
    r.store.builds = [damagedRack({ x: away.x, z: away.z - 3 })]
    const desk = look('rail-right')
    const crate = desk.swaps.find((s) => s.kind === 'crate')!
    expect(crate.name).toBe('4130 rail')
    expect(desk.swaps.find((s) => s.kind === 'drawing')!.why).toMatch(/workbench/)
    expect(desk.swap(crate.id)).toMatch(/^Fitted a .* as rail-right$/)
    expect(career.sheet().payloadKg).toBe(0)
    expect(parcels(out)).toEqual([])
    expect(rack().structural).toEqual({ 'rail-left': bent })
    expect(compiledOf(rack()).byPath.get('rail-right')!.spec.material).toBe('steel-4130')
    r.field.dispose()
  })

  test('guards stale Workshop quotes, replay double-spends, undamaged diagnostics and exercises partOrder()', () => {
    const { career, r, shop, go, home, away, rack, look } = setup()
    // 1. At Spruce Creek, order via desk.swaps[0].order! (the partOrder() menu route).
    go(home)
    r.store.builds = [damagedRack({ x: home.x, z: home.z - 3 })]
    let desk = look('rail-right')
    const orderBp = desk.swaps.find((s) => s.kind === 'drawing')!.order!
    expect(orderBp.id).toMatch(/^part:/)
    carry(desk.buy(orderBp), career)
    expect(career.sheet().payloadKg).toBe(2)

    // 2. Stale Workshop quote: changing the drawing under the same name after opening the desk refuses the old swap.
    carry(r.field.orders().buy('bench'), career)
    carry(r.field.orders().buy('stock'), career)
    go(away)
    r.store.builds = [damagedRack({ x: away.x, z: away.z - 3 })]
    expect(r.field.api.place('outfit:bench', { x: away.x + 3, z: away.z, yaw: 0 }).ok).toBe(true)
    const stockBefore = career.sheet().payloadKg
    desk = look('rail-right')
    const heavier = addNode(emptyAssembly('4130 rail'), partNode('r', squareTube({ sideMm: 25.4, wallMm: 5.0, lengthM: 1.2, material: 'steel-4130', holeMm: 6.35, holes: 4 }), { position: [0, 0, 0], quaternion: [0, 0, 0, 1] }))
    shop.text = workshopFile([['4130 rail', toDocument(heavier)]])
    r.field.restock()
    const beforeDoc = rack().document
    expect(desk.swap('workshop:4130 rail')).toMatch(/drawing changed/i)
    expect(career.sheet().payloadKg).toBe(stockBefore)
    expect(rack().document).toBe(beforeDoc)

    // 3. Replaying a completed swap callback refuses the second call and never spends stock twice.
    desk = look('rail-right')
    expect(desk.swap('workshop:4130 rail')).toMatch(/^Fitted a .* as rail-right$/)
    const stockAfterOne = career.sheet().payloadKg
    expect(stockAfterOne).toBeLessThan(stockBefore)
    expect(desk.swap('workshop:4130 rail')).toBe('Inspect the part again')
    expect(career.sheet().payloadKg).toBe(stockAfterOne)

    // 4. Undamaged standalone battery offers zero swaps and refuses replacement.
    const loneDoc = toDocument(addNode(emptyAssembly('Lone batt'), partNode('batt', battery({ capacityAh: 50, nominalV: 12 }), { position: [0, 0.15, 0], quaternion: [0, 0, 0, 1] })))
    shop.text = workshopFile([['Lone batt', loneDoc]])
    r.field.restock()
    expect(r.field.api.place('workshop:Lone batt', { x: away.x - 4, z: away.z, yaw: 0 }).ok).toBe(true)
    const stockAfterBatt = career.sheet().payloadKg
    const batt = r.store.builds.find((b) => b.name === 'Lone batt')!
    const bp = toWorld(batt.pose, compiledOf(batt).byPath.get('batt')!.pose.position)
    r.camera.position.set(bp[0], bp[1] + 0.5, bp[2] + 1.5)
    r.camera.lookAt(bp[0], bp[1], bp[2])
    r.camera.updateMatrixWorld()
    r.field.frame(1 / 60)
    const battDesk = r.field.orders()
    expect(battDesk.inspect?.path).toBe('batt')
    expect(battDesk.inspect?.damaged).toBe(false)
    expect(battDesk.swaps).toEqual([])
    expect(battDesk.swap('workshop:Lone batt')).toBe('Inspect the part again')
    expect(career.sheet().payloadKg).toBe(stockAfterBatt)

    // 5. Restoring a field (either dropping the rack or replacing it with an undamaged rack of the same ID)
    //    before the next frame must refuse the old swap callback without spending stock or throwing.
    shop.text = workshopFile([['4130 rail', toDocument(addNode(emptyAssembly('4130 rail'), partNode('r', squareTube({ sideMm: 25.4, wallMm: 2.1, lengthM: 1.2, material: 'steel-4130', holeMm: 6.35, holes: 4 }), { position: [0, 0, 0], quaternion: [0, 0, 0, 1] })))]])
    r.field.restock()
    r.store.builds = [damagedRack({ x: away.x, z: away.z - 3 })]
    r.field.frame(1 / 60)
    const staleMissing = look('rail-right')
    const staleUndamaged = look('rail-right')
    expect(staleMissing.swaps.some((s) => s.id === 'workshop:4130 rail')).toBe(true)
    const stockBeforeRestore = career.sheet().payloadKg
    r.store.builds = []
    expect(() => staleMissing.swap('workshop:4130 rail')).not.toThrow()
    expect(staleMissing.swap('workshop:4130 rail')).toBe('Inspect the part again')
    expect(career.sheet().payloadKg).toBe(stockBeforeRestore)
    const freshRack = place(emptyField(), 'rack', 'Cargo rack', blueprint('rack')!.make(), { x: away.x, y: 0, z: away.z - 3, yaw: 0 }).field.builds[0]
    const freshDoc = freshRack.document
    r.store.builds = [freshRack]
    expect(staleUndamaged.swap('workshop:4130 rail')).toBe('Inspect the part again')
    expect(career.sheet().payloadKg).toBe(stockBeforeRestore)
    expect(r.store.builds[0].document).toBe(freshDoc)
    r.field.dispose()
  })
  test('a temporary brace of raw stock: no drawing or bench, holds in calm and through a reload, gives way in a storm, and a Workshop rail clears it', () => {
    const { career, r, go, home, away, rack, look, sky } = setup()
    go(away)
    // The damaged rack with its panels, a sound one beside it, and a shelter with its stove burning.
    const shelter = { ...place(emptyField(), 'shelter', 'Wood-stove shelter', blueprint('shelter')!.make(), { x: away.x - 9, y: 30, z: away.z - 3, yaw: 0 }).build, stoves: { stove: { fuelKg: 20, lit: true } } }
    const sound: PlacedBuild = { ...damagedRack({ x: away.x + 6, z: away.z - 3 }, true), id: 'rack-9', structural: undefined }
    r.store.builds = [damagedRack({ x: away.x, z: away.z - 3 }, true), sound, shelter]
    r.field.frame(1 / 60)
    const charge = r.field.api.machines.remembered('rack-1')!.electrical!['battery-1'].ah!

    // A bare strip with no stock: the brace is offered, and refused for want of stock.
    let desk = look('rail-right')
    expect(desk.inspect?.path).toBe('rail-right')
    expect(desk.brace).toMatchObject({ kg: 1, why: 'Need 1 kg more stock' })
    expect(desk.brace!.safetyFactor).toBeGreaterThan(1)
    const before = rack()
    expect(desk.fitBrace()).toBe('Need 1 kg more stock')
    expect(rack().structural).toEqual(before.structural)

    // One crate of stock flown in: no bench and no drawing, where the Workshop rail still needs a bench.
    go(home)
    carry(r.field.orders().buy('stock'), career)
    go(away)
    const firstDesk = look('rail-right')
    desk = firstDesk
    expect(desk.brace?.why).toBeUndefined()
    expect(desk.swaps.find((s) => s.kind === 'drawing')!.why).toMatch(/workbench/)
    expect(desk.fitBrace()).toMatch(/^Braced rail-right with 1 kg of stock · temporary, braced SF \d+\.\d\d$/)
    expect(career.sheet().payloadKg).toBe(24)
    // A replayed callback spends nothing more.
    expect(desk.fitBrace()).toBe('Inspect the part again')
    expect(career.sheet().payloadKg).toBe(24)
    const braced = rack()
    expect(braced.document).toBe(before.document)
    expect(braced.pose).toEqual(before.pose)
    expect(braced.structural).toEqual({ 'rail-right': { status: 'braced', cause: broke.cause }, 'rail-left': bent })
    expect(braced.switches).toEqual({ 'lamp-1-switch-1': false })
    expect(braced.electrical!['battery-1'].ah).toBeCloseTo(charge, 3)
    expect(r.store.builds.find((b) => b.id === shelter.id)!.stoves.stove.lit).toBe(true)

    // The meter and the desk mark it braced: it still takes a Workshop rail, but not a second brace.
    desk = look('rail-right')
    expect(desk.inspect).toMatchObject({ braced: true, damaged: false })
    expect(lcd(desk.inspect!)).toContain('! Temporary brace over: ' + broke.cause)
    expect(desk.brace).toBeUndefined()
    expect(desk.swaps.map((s) => s.id)).toContain('workshop:4130 rail')

    // Saved, restored, and a minute in calm weather: the brace holds, and everything else is as it was.
    r.store.builds = fieldFromJSON(fieldToJSON({ builds: r.store.builds, strips: [] })).builds
    for (let i = 0; i < 60; i++) r.field.frame(1.1)
    expect(r.field.api.machines.weather('rack-1')!.snowLoadPa).toBe(0)
    expect(rack().structural).toEqual(braced.structural)
    expect(rack().switches).toEqual(braced.switches)
    expect(rack().electrical!['battery-1'].ah).toBeCloseTo(charge, 3)
    const stove = r.store.builds.find((b) => b.id === shelter.id)!.stoves.stove
    expect(stove.lit).toBe(true)
    expect(stove.fuelKg).toBeGreaterThan(19)
    expect(look('rail-right').inspect).toMatchObject({ braced: true, damaged: false })

    // Wet snow, 1.75 kPa on the panels: the sound rack carries it, the brace gives way.
    sky.snow = 0.7
    sky.temp = -1
    for (let i = 0; i < 6; i++) r.field.frame(1.1)
    expect(r.field.api.machines.weather('rack-1')!.snowLoadPa).toBe(1750)
    expect(r.field.api.machines.read('rack-9', 'rail-right')!.safetyFactor).toBeGreaterThan(1)
    expect(r.store.builds.find((b) => b.id === 'rack-9')!.structural).toEqual({})
    const gave = rack().structural!['rail-right']
    expect(gave).toMatchObject({ status: 'failed', cause: expect.stringMatching(/^the temporary brace gave way/) })
    expect(rack().structural!['rail-left']).toEqual(bent)

    // The snow stops. Replaying the original pre-storm desk callback spends nothing even after the brace failed.
    sky.snow = 0
    for (let i = 0; i < 4; i++) r.field.frame(1.1)
    expect(firstDesk.fitBrace()).toBe('Inspect the part again')
    expect(career.sheet().payloadKg).toBe(24)
    // Brace the bent rail too, then fit a Workshop rail there: the brace is gone, and its full strength back.
    desk = look('rail-left', -1)
    expect(desk.inspect?.path).toBe('rail-left')
    expect(desk.fitBrace()).toMatch(/^Braced rail-left/)
    expect(career.sheet().payloadKg).toBe(23)
    const weak = look('rail-left', -1).inspect!
    expect(weak.braced).toBe(true)
    go(home)
    carry(r.field.orders().buy('bench'), career)
    go(away)
    expect(r.field.api.place('outfit:bench', { x: away.x + 3, z: away.z, yaw: 0 }).ok).toBe(true)
    desk = look('rail-left', -1)
    expect(desk.swap('workshop:4130 rail')).toMatch(/^Fitted a .*4130.* as rail-left$/)
    expect(career.sheet().payloadKg).toBe(21)
    expect(rack().structural).toEqual({ 'rail-right': gave })
    const whole = look('rail-left', -1).inspect!
    expect(whole.braced).toBeUndefined()
    expect(whole.damaged).toBe(false)
    expect(whole.safetyFactor).toBeGreaterThan(2 * weak.safetyFactor)
    r.field.dispose()
  })

  test('a stale, replayed or restored brace callback spends no stock, and a malformed saved record offers none', () => {
    const { career, r, sky, go, home, away, rack, look } = setup()
    go(home)
    carry(r.field.orders().buy('stock'), career)
    go(away)
    const original = damagedRack({ x: away.x, z: away.z - 3 })
    r.store.builds = [original]
    const stale = look('rail-right')
    expect(stale.brace?.why).toBeUndefined()
    // The build taken away before the callback runs.
    r.store.builds = []
    expect(() => stale.fitBrace()).not.toThrow()
    expect(stale.fitBrace()).toBe('Inspect the part again')
    // A sound rack of the same id restored in its place.
    const fresh = place(emptyField(), 'rack', 'Cargo rack', blueprint('rack')!.make(), { x: away.x, y: 30.06, z: away.z - 3, yaw: 0 }).build
    r.store.builds = [fresh]
    expect(stale.fitBrace()).toBe('Inspect the part again')
    expect(r.store.builds[0]).toBe(fresh)
    // The same rack restored from a later save, already braced there.
    r.store.builds = [original]
    const again = look('rail-right')
    r.store.builds = [{ ...original, structural: { ...original.structural, 'rail-right': { status: 'braced', cause: broke.cause } } }]
    expect(again.fitBrace()).toBe('Inspect the part again')
    expect(career.sheet().payloadKg).toBe(25)
    // A saved record that is not a real status or cause, or targets a non-structural part (e.g. battery-1),
    // is dropped on load and in live machines: it reads sound and takes no brace.
    const saved = JSON.parse(fieldToJSON({ builds: [original], strips: [] }))
    saved.builds[0].structural = {
      'rail-right': { status: 'braced' },
      'rail-left': bent,
      'battery-1': { status: 'failed', cause: 'bogus' },
    }
    r.store.builds = fieldFromJSON(JSON.stringify(saved)).builds
    const desk = look('rail-right')
    expect(rack().structural).toEqual({ 'rail-left': bent })
    expect(desk.inspect?.damaged).toBe(false)
    expect(desk.brace).toBeUndefined()
    expect(desk.fitBrace()).toBe('Inspect the part again')
    // Even if injected directly without JSON round-trip, battery-1 cannot be braced.
    r.store.builds = [{ ...original, structural: { 'battery-1': { status: 'failed', cause: 'bogus' } } }]
    r.field.frame(0.1)
    expect(r.field.api.machines.brace('rack-1', 'battery-1')).toBeUndefined()
    expect(r.field.api.machines.read('rack-1', 'battery-1')?.damaged).toBe(false)
    expect(career.sheet().payloadKg).toBe(25)
    // Without any document reload: brace rail-right on a solar-loaded rack, break the brace in a wet storm,
    // clear the storm, and replay the retained pre-storm desk callback — same document object, must refuse at 24 kg.
    r.store.builds = [damagedRack({ x: away.x, z: away.z - 3 }, true)]
    const preStorm = look('rail-right')
    const docRef = rack().document
    expect(preStorm.fitBrace()).toMatch(/^Braced rail-right with 1 kg of stock/)
    expect(career.sheet().payloadKg).toBe(24)
    sky.snow = 0.7
    sky.temp = -1
    for (let i = 0; i < 6; i++) r.field.frame(1.1)
    expect(rack().structural!['rail-right'].status).toBe('failed')
    sky.snow = 0
    for (let i = 0; i < 4; i++) r.field.frame(1.1)
    expect(rack().document).toBe(docRef)
    expect(preStorm.fitBrace()).toBe('Inspect the part again')
    expect(career.sheet().payloadKg).toBe(24)
    // A fresh desk opened after the brace gave way can re-brace cleanly.
    expect(look('rail-right').fitBrace()).toMatch(/^Braced rail-right with 1 kg of stock/)
    expect(career.sheet().payloadKg).toBe(23)
    r.field.dispose()
  })
})

describe('snow on what is built, where it stands', () => {
  /** A cargo rack with two solar panels on it, and a stove shelter beside it, at height y. */
  function builds(at: { x: number; z: number }, y: number): readonly PlacedBuild[] {
    let f = place(emptyField(), 'rack', 'Cargo rack', blueprint('rack')!.make(), { x: at.x, y, z: at.z, yaw: 0 }).field
    for (const [x, z] of [[0.1, 0.3], [-0.1, -0.3]]) {
      const b = f.builds[0]
      const a = attach(f, raycastBuild(b, toWorld(b.pose, [x, 0.8, z]), [0, -1, 0], 2)!, partKit('solar')!)
      expect(a.attachment.ok).toBe(true)
      f = a.field
    }
    return place(f, 'shelter', 'Wood-stove shelter', blueprint('shelter')!.make(), { x: at.x + 10, y, z: at.z, yaw: 0 }).field.builds
  }
  function run(season: Season, y: number, sky: { temp: number; snow: number }) {
    const r = rig((at) => ({ temp: sky.temp - 0.0065 * at.y, wx: 3, wz: 0, cover: 0.8, snow: sky.snow }), undefined, undefined, season)
    r.store.builds = builds({ x: r.at.x, z: r.at.z - 5 }, y)
    for (let i = 0; i < 6; i++) r.field.frame(1.1)
    const out = {
      snow: r.field.api.machines.weather('rack-1')!.snowLoadPa,
      rack: r.store.builds[0].structural ?? {},
      shelter: r.store.builds[1].structural ?? {},
      roofSF: r.field.api.machines.read(r.store.builds[1].id, 'roof')!.safetyFactor,
    }
    r.field.dispose()
    return out
  }

  test('a summer lowland with no snow carries none, and nothing gives way', () => {
    expect(run(seasonModifiers('summer'), 30, { temp: 16, snow: 0 })).toEqual({ snow: 0, rack: {}, shelter: {}, roofSF: expect.any(Number) })
  })

  test('the shelter roof carries a storm as cold powder or ordinary wet snow; a severe wet storm bends it', () => {
    const powder = run(baseline, 30, { temp: -15, snow: 0.6 })
    expect(powder.snow).toBe(500)
    expect(powder.shelter).toEqual({})
    // The same storm falling wet near freezing weighs over three times as much.
    const wet = run(baseline, 30, { temp: -0.5, snow: 0.6 })
    expect(wet.snow).toBe(1700)
    expect(wet.shelter).toEqual({})
    expect(wet.roofSF).toBeGreaterThan(1.2)
    expect(wet.roofSF).toBeLessThan(powder.roofSF / 2.5)
    // The rack's rails carry 1.7 kPa on its panels.
    expect(wet.rack).toEqual({})
    // A heavier wet storm takes the sheet past yield between the beams and the purlin.
    const severe = run(baseline, 30, { temp: -0.5, snow: 0.9 })
    expect(severe.snow).toBe(2600)
    expect(severe.roofSF).toBeLessThan(1)
    expect(severe.shelter.roof).toMatchObject({ status: 'yielded', cause: expect.stringMatching(/yielded in bending/) })
  })

  test('high in winter the snowpack alone, 4.7 kPa, breaks the rack rails and the shelter roof', () => {
    const alpine = run(seasonModifiers('winter'), 900, { temp: -12, snow: 0 })
    expect(alpine.snow).toBe(4700)
    expect(alpine.rack['rail-right']).toMatchObject({ status: 'failed', cause: expect.stringMatching(/broke in bending/) })
    expect(alpine.rack['rail-left']).toMatchObject({ status: 'failed' })
    expect(alpine.shelter.roof).toMatchObject({ status: 'failed', cause: expect.stringMatching(/broke in bending/) })
    // The same bench in autumn stands below the snowline.
    expect(run(baseline, 900, { temp: -12, snow: 0 })).toEqual({ snow: 0, rack: {}, shelter: {}, roofSF: expect.any(Number) })
  })
})

describe('Workshop drawings in the field', () => {
  test('a Workshop drawing goes up like a blueprint: grounded, live in the weather, switched, probed and kept', () => {
    const shop = { text: workshopFile([['My cabin', toDocument(cabinPowerHeatingBlueprint())]]) }
    const r = rig(undefined, shop)
    expect(r.field.api.workshopList()).toEqual([{ id: 'workshop:My cabin', name: 'My cabin' }])
    expect(r.field.api.place('workshop:My cabin', { x: r.at.x + 6, z: r.at.z, yaw: 0 })).toMatchObject({ ok: true, id: 'workshop:My cabin-1' })
    const b = r.store.builds[0]
    expect(b).toMatchObject({ name: 'My cabin', blueprint: 'workshop:My cabin' })
    // Its lowest part on the ground, like the starter blueprints.
    expect(b.pose.y + bounds(compiledOf(b)).min[1]).toBeCloseTo(29.98, 6)
    for (let k = 0; k < 20; k++) r.field.frame(1 / 10)
    expect(r.scene.getObjectByName('build:workshop:My cabin-1')).toBeDefined()
    expect(r.solids().some((s) => s.id.startsWith('workshop:My cabin-1:'))).toBe(true)
    expect(r.field.api.machines.weather(b.id)!.windSpeedMs).toBeCloseTo(6, 9)
    expect(r.field.api.probe(b.id, 'cabin/battery')!.voltageV!).toBeGreaterThan(11)
    expect(r.field.api.probe(b.id, 'cabin/lamp')!.lumens!).toBeGreaterThan(700)
    // Its lamp switch, thrown as on foot.
    expect(r.field.api.toggle(b.id, 'cabin/lamp-switch')).toEqual([{ path: 'cabin/lamp-switch', on: false }])
    for (let k = 0; k < 5; k++) r.field.frame(1 / 10)
    expect(r.field.api.probe(b.id, 'cabin/lamp')!.lumens!).toBeLessThan(1)
    // Through the career's save and back, switches and all.
    r.field.flush()
    const back = fieldFromJSON(fieldToJSON({ builds: r.store.builds, strips: [] })).builds
    expect(back.map((x) => [x.id, x.name, x.blueprint])).toEqual([[b.id, 'My cabin', 'workshop:My cabin']])
    expect(back[0].switches['cabin/lamp-switch']).toBe(false)
    expect(compiledOf(back[0]).parts.length).toBe(compiledOf(b).parts.length)
    r.field.dispose()
  })

  test('a lamp snaps onto a Workshop winch, and the changed build saves back to the Workshop as a new drawing', () => {
    const shop = { text: workshopFile([['Shop winch', toDocument(cargoWinchBlueprint())]]) }
    const r = rig(undefined, shop)
    expect(r.field.api.place('workshop:Shop winch', { x: r.at.x + 3, z: r.at.z, yaw: 0 }).ok).toBe(true)
    r.field.frame(1 / 60)
    r.field.api.mode(true)
    r.field.api.select('lamp')
    let ok = false
    for (let x = -0.22; x <= 0.22 && !ok; x += 0.04)
      for (let z = -0.18; z <= 0.18 && !ok; z += 0.04) {
        r.camera.position.set(r.at.x + 3 + x, 31.2, r.at.z + z)
        r.camera.lookAt(r.at.x + 3 + x, 0, r.at.z + z)
        r.camera.updateMatrixWorld()
        r.field.frame(1 / 60)
        ok = r.field.api.place().ok
      }
    expect(ok).toBe(true)
    for (let k = 0; k < 30; k++) r.field.frame(1 / 30)
    const id = r.store.builds[0].id
    expect(r.field.api.probe(id, 'lamp-1')!.lumens!).toBeGreaterThan(700)
    // Saved back: a new name beside the original, the rest of the Workshop's file untouched.
    const before = JSON.parse(shop.text) as WorkshopFile
    expect(r.field.api.saveToWorkshop(id)).toEqual({ ok: true, name: 'Shop winch 2' })
    const after = JSON.parse(shop.text!) as WorkshopFile
    expect(after.draft).toEqual(before.draft)
    expect(after.course).toBe('bench')
    expect(after.slots[0]).toEqual(before.slots[0])
    expect(JSON.stringify(after.slots[1][1])).toContain('"halogen-lamp"')
    expect(r.field.api.workshopList().map((w) => w.name)).toEqual(['Shop winch', 'Shop winch 2'])
    // Without a Workshop file to write, or with nothing there, it says why.
    expect(r.field.api.saveToWorkshop('nothing-1')).toEqual({ ok: false, reason: 'nothing built there' })
    r.field.dispose()
    const bare = rig()
    bare.field.api.place('rack', { x: bare.at.x + 3, z: bare.at.z, yaw: 0 })
    expect(bare.field.api.saveToWorkshop('rack-1')).toEqual({ ok: false, reason: 'no Workshop here' })
    bare.field.dispose()
  })

  test('the build list follows the Workshop file, and the selection stays on what it was', () => {
    const shop: { text: string | null } = {
      text: workshopFile([['Rack A', toDocument(cargoRackBlueprint())], ['Winch B', toDocument(cargoWinchBlueprint())]]),
    }
    const r = rig(undefined, shop)
    expect(r.field.api.select('workshop:Winch B')).toBe(true)
    // Saved in the Workshop in another tab: Rack A gone, a new drawing in, a broken one ignored.
    shop.text = workshopFile([['Winch B', toDocument(cargoWinchBlueprint())], ['C', toDocument(cargoRackBlueprint())], ['Bad', { nope: 1 }]])
    r.field.restock()
    expect(r.field.api.workshopList().map((w) => w.id)).toEqual(['workshop:Winch B', 'workshop:C'])
    expect(r.field.api.selected()).toBe('workshop:Winch B')
    // The selected drawing goes away: the selection moves to what is now in its place.
    r.field.api.select('workshop:C')
    shop.text = workshopFile([])
    r.field.restock()
    expect(r.field.api.workshopList()).toEqual([])
    expect([...r.field.api.blueprints(), ...r.field.api.parts()]).toContain(r.field.api.selected())
    // A corrupt file, or storage that throws, is only the starter blueprints and the parts.
    shop.text = '{"slots":'
    r.field.api.mode(true)
    r.field.frame(1 / 60)
    expect(r.field.api.workshopList()).toEqual([])
    r.field.dispose()
  })

  test('every Workshop starter drawing goes up and is drawn from finite geometry', () => {
    const names = Object.keys(presets).filter((k) => k !== 'Empty bench')
    const shop = { text: workshopFile(names.map((k) => [k, toDocument(presets[k as keyof typeof presets]())])) }
    const r = rig(undefined, shop)
    expect(r.field.api.workshopList().map((w) => w.name)).toEqual(names)
    names.forEach((k, i) => expect(r.field.api.place('workshop:' + k, { x: r.at.x + 30 * (i + 1), z: r.at.z, yaw: 0.3 * i }).ok).toBe(true))
    for (let k = 0; k < 10; k++) r.field.frame(1 / 10)
    let vertices = 0
    r.scene.getObjectByName('field-builds')!.traverse((o) => {
      const pos = (o as T.Mesh).geometry?.getAttribute('position')
      if (!pos) return
      vertices += pos.count
      expect((pos.array as Float32Array).every(Number.isFinite)).toBe(true)
    })
    expect(vertices).toBeGreaterThan(1000)
    for (const b of r.store.builds) expect(r.scene.getObjectByName('build:' + b.id)).toBeDefined()
    r.field.dispose()
  })

  test('storage that throws is no Workshop drawings, not a crash', () => {
    const shop = {
      get text(): string | null {
        throw new Error('SecurityError')
      },
      set text(_: string | null) {
        throw new Error('SecurityError')
      },
    }
    const r = rig(undefined, shop)
    expect(r.field.api.workshopList()).toEqual([])
    r.field.api.place('rack', { x: r.at.x + 3, z: r.at.z, yaw: 0 })
    expect(r.field.api.saveToWorkshop('rack-1')).toEqual({ ok: false, reason: 'the Workshop file could not be saved' })
    r.field.dispose()
  })
})

// An Xbox controller with these buttons held.
function controller() {
  const x = new Xbox()
  return {
    x,
    hold(...ids: number[]) {
      x.read([{ index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: ids.includes(i), value: Number(ids.includes(i)), touched: false })) }])
    },
  }
}

describe('the controller on foot', () => {
  test('D-pad → tapped builds: LT / Y change, LB / RB turn, A puts down, X stakes, D-pad ↓ takes down, B puts it away', () => {
    const r = rig()
    const c = controller()
    const tap = (id: number) => {
      c.hold(id)
      r.field.pad(c.x, 1 / 60)
      c.hold()
      r.field.pad(c.x, 1 / 60)
      r.field.frame(1 / 60)
    }
    tap(button.right)
    expect(r.field.building).toBe(true)
    expect(r.field.metering).toBe(false)
    expect(r.field.busy()).toBe(true)
    const first = r.field.api.selected()
    tap(button.y)
    expect(r.field.api.selected()).not.toBe(first)
    tap(button.lt)
    expect(r.field.api.selected()).toBe(first)
    // Two right, one left: 15° to the right of square on.
    r.field.api.select('shelter')
    tap(button.rb)
    tap(button.rb)
    tap(button.lb)
    r.field.frame(1 / 60)
    tap(button.a)
    expect(r.store.builds).toHaveLength(1)
    expect(r.store.builds[0].pose.yaw).toBeCloseTo(Math.PI / 12, 9)
    // RT puts down too: a windsock to one side of the shelter.
    r.setYaw(Math.PI / 2)
    r.field.api.select('windsock')
    r.field.frame(1 / 60)
    tap(button.rt)
    expect(r.store.builds.map((b) => b.blueprint)).toEqual(['shelter', 'windsock'])
    // X stakes a strip the other way, away from both.
    r.setYaw(Math.PI)
    tap(button.x)
    expect(r.store.strips).toHaveLength(1)
    // D-pad ↓ takes down the shelter under the dot.
    r.camera.position.set(r.at.x, 31.7, r.at.z)
    r.camera.lookAt(r.at.x, 31.2, r.at.z - 10)
    r.camera.updateMatrixWorld()
    tap(button.down)
    expect(r.store.builds.map((b) => b.blueprint)).toEqual(['windsock'])
    // B puts the tool away, and that B is the field's, not a crouch.
    c.hold(button.b)
    r.field.pad(c.x, 1 / 60)
    expect(r.field.building).toBe(false)
    expect(r.field.busy()).toBe(true)
    r.field.frame(1 / 60)
    expect(r.field.busy()).toBe(false)
    // D-pad → tapped again opens it, and tapped once more puts it away.
    c.hold()
    r.field.pad(c.x, 1 / 60)
    tap(button.right)
    tap(button.right)
    expect(r.field.building).toBe(false)
    // Out of build mode the build buttons are the walk's.
    tap(button.a)
    tap(button.down)
    expect(r.store.builds).toHaveLength(1)
    r.field.dispose()
  })

  test('D-pad → held takes out the multimeter; B or a tap puts it away without a crouch', () => {
    const r = rig()
    const c = controller()
    c.hold(button.right)
    r.field.pad(c.x, 0.2)
    expect(r.field.metering).toBe(false)
    r.field.pad(c.x, 0.2)
    expect(r.field.metering).toBe(true)
    // Letting go after the hold is not a tap.
    r.field.pad(c.x, 0.2)
    c.hold()
    r.field.pad(c.x, 1 / 60)
    r.field.frame(1 / 60)
    expect(r.field).toMatchObject({ metering: true, building: false })
    expect(r.field.busy()).toBe(false)
    expect(r.field.hint(true)).toBe('B Put the meter away')
    expect(r.field.hint(false)).toBe('')
    c.hold(button.b)
    r.field.pad(c.x, 1 / 60)
    expect(r.field.metering).toBe(false)
    expect(r.field.busy()).toBe(true)
    r.field.frame(1 / 60)
    // With nothing in hand, B is the walk's crouch.
    c.hold()
    r.field.pad(c.x, 1 / 60)
    c.hold(button.b)
    r.field.pad(c.x, 1 / 60)
    expect(r.field.busy()).toBe(false)
    // Held out again, a tap puts it away.
    c.hold(button.right)
    r.field.pad(c.x, 0.4)
    c.hold()
    r.field.pad(c.x, 1 / 60)
    expect(r.field.metering).toBe(true)
    c.hold(button.right)
    r.field.pad(c.x, 0.1)
    c.hold()
    r.field.pad(c.x, 1 / 60)
    expect(r.field).toMatchObject({ metering: false, building: false })
    r.field.dispose()
  })

  test('the hint names the Xbox buttons on a controller and stays the same on the keyboard', () => {
    const r = rig()
    r.field.api.mode(true)
    r.field.api.select('shelter')
    r.field.frame(4) // past the "Building:" note
    expect(r.field.hint(false)).toBe('Wood-stove shelter')
    expect(r.field.hint(true)).toBe('Wood-stove shelter · A Put down · LB RB Turn · LT Y Change · B Done')
    // A part on the bare ground is put down; aimed at a build, it is fitted.
    r.field.api.select('lamp')
    r.field.frame(1 / 60)
    expect(r.field.hint(true)).toBe('Halogen work lamp · A Put down · LB RB Turn · LT Y Change · B Done')
    r.field.api.place('winch', { x: r.at.x + 3, z: r.at.z, yaw: 0 })
    r.field.api.select('lamp')
    const fits = []
    for (let x = -0.22; x <= 0.22; x += 0.04) {
      r.camera.position.set(r.at.x + 3 + x, 30.9, r.at.z)
      r.camera.lookAt(r.at.x + 3 + x, 0, r.at.z)
      r.camera.updateMatrixWorld()
      r.field.frame(4)
      fits.push(r.field.hint(true))
    }
    expect(fits).toContain('Halogen work lamp · A Fit · LB RB Turn · LT Y Change · B Done')
    r.field.dispose()
  })

  test('leaving the walk puts the build tool and the meter away and forgets a half-held D-pad →', () => {
    const r = rig()
    const c = controller()
    r.field.api.mode(true)
    r.field.api.meter(true)
    r.field.frame(1 / 60)
    r.setWalking(false)
    r.field.frame(1 / 60)
    expect(r.field).toMatchObject({ building: false, metering: false })
    expect(r.field.busy()).toBe(false)
    expect(r.field.hint(true)).toBe('')
    // Climbed back out with D-pad → already down: its release is not a tap.
    r.setWalking(true)
    c.hold(button.right)
    r.field.pad(c.x, 0.1)
    r.setWalking(false)
    r.field.frame(1 / 60)
    r.setWalking(true)
    c.hold()
    r.field.pad(c.x, 1 / 60)
    expect(r.field.building).toBe(false)
    // Nor do controller presses do anything off foot.
    r.setWalking(false)
    c.hold(button.right)
    r.field.pad(c.x, 0.5)
    expect(r.field.metering).toBe(false)
    // Resuming while D-pad → is STILL held, then releasing it, must not trigger a stray tap.
    r.setWalking(true)
    c.hold(button.right)
    r.field.pad(c.x, 0.1)
    c.hold()
    r.field.pad(c.x, 1 / 60)
    expect(r.field.building).toBe(false)
    r.field.dispose()
  })

  test('handles 72 V snap preview without throwing, grounds thin plates above ground, raycasts offset parts and open doors, and plans freshly on same-frame Y+A', () => {
    // Flip the 72 V battery so its flat `base` mount port faces +Y, exercising kit.make(72) in snapOn.
    const highV = addNode(
      emptyAssembly('HighV'),
      partNode('bat', battery({ nominalV: 72, capacityAh: 20, chemistry: 'lead-acid' }), { position: [0, 0.3, 0], quaternion: [1, 0, 0, 0] }),
    )
    const offset = addNode(
      emptyAssembly('Offset'),
      partNode('bat', battery({ nominalV: 12, capacityAh: 20, chemistry: 'lead-acid' }), { position: [20, 0.15, 0], quaternion: [0, 0, 0, 1] }),
    )
    const thin = presets['Bolted plates']()
    const raw = JSON.stringify({
      slots: [
        ['HighV', toDocument(highV)],
        ['Offset', toDocument(offset)],
        ['Plates', toDocument(thin)],
      ],
    })
    const r = rig(undefined, { text: raw })
    r.field.api.mode(true)
    // Thin Bolted plates must rest ON flat 30 m ground, never buried underground.
    r.field.api.select('workshop:Plates')
    r.field.frame(1 / 60)
    expect(r.field.api.place('workshop:Plates', { x: r.at.x + 2, z: r.at.z, yaw: 0 }).ok).toBe(true)
    r.field.api.select('workshop:Plates')
    r.field.frame(1 / 60)
    const c = controller()
    c.hold(button.a)
    r.field.pad(c.x, 1 / 60)
    const placedThin = r.store.builds[r.store.builds.length - 1]
    expect(placedThin.pose.y).toBeGreaterThanOrEqual(30)

    // Aiming a solar kit at the 72 V battery's base mount port invokes kit.make(72) and reports rejection cleanly.
    r.field.api.place('workshop:HighV', { x: r.at.x, z: r.at.z - 2, yaw: 0 })
    r.field.api.select('solar')
    r.camera.position.set(r.at.x, 31.2, r.at.z - 2)
    r.camera.lookAt(r.at.x, 30.15, r.at.z - 2)
    r.camera.updateMatrixWorld()
    expect(() => r.field.frame(4)).not.toThrow()
    expect(r.field.hint(true)).toMatch(/outside \[6, 48\]/)

    // A swung-open shelter door outside its closed-door bounds must remain raycastable via standingDisk.
    const shRes = r.field.api.place('shelter', { x: r.at.x + 15, z: r.at.z, yaw: 0 })
    expect(shRes.ok).toBe(true)
    const shBuild = r.store.builds.find((b) => b.id === shRes.id)!
    const doorPath = [...doorsOf(compiledOf(shBuild))][0]
    const doorPart = compiledOf(shBuild).parts.find((p) => p.path === doorPath)!
    const openAt = toWorld(shBuild.pose, openDoorPose(doorPart).position)
    const doorHit = raycastField(r.store, [openAt[0], openAt[1] + 2, openAt[2]], [0, -1, 0], 4.5)
    expect(doorHit?.path).toBe(doorPath)

    // An assembly whose part sits 20 m from its origin must still be raycastable & dismantlable.
    const offRes = r.field.api.place('workshop:Offset', { x: r.at.x, z: r.at.z - 40, yaw: 0 })
    expect(offRes.ok).toBe(true)
    r.camera.position.set(r.at.x + 20, 31.5, r.at.z - 40)
    r.camera.lookAt(r.at.x + 20, 30.15, r.at.z - 40)
    r.camera.updateMatrixWorld()
    r.field.frame(1 / 60)
    expect(r.field.api.dismantle().ok).toBe(true)

    // Pressing Y + A in the same frame must place the newly selected item, not the stale previous plan.
    r.camera.position.set(r.at.x - 10, 31.6, r.at.z + 10)
    r.feet.set(r.at.x - 10, 30, r.at.z + 10)
    r.camera.lookAt(r.at.x, 30, r.at.z - 5)
    r.camera.updateMatrixWorld()
    r.field.api.select('shelter')
    r.field.frame(1 / 60)
    c.hold()
    r.field.pad(c.x, 1 / 60)
    c.hold(button.y, button.a)
    r.field.pad(c.x, 1 / 60)
    const last = r.store.builds[r.store.builds.length - 1]
    expect(last.blueprint).toBe('cabin')
    r.field.dispose()
  })

  test('pourTarget yields undefined when full, blocks while running, and pours fuel when stopped', () => {
    const career = new Career(places, freshState(19), { altitude: () => 30 })
    const home = { x: 3000, z: 3000 }
    const out: Outfit = { model: () => career, plane: () => home, held: () => undefined, home }
    const r = rig(undefined, undefined, out)
    r.feet.set(home.x, 30, home.z)
    expect(r.field.orders().buy('generator')).toBe(true)
    const genPos = { x: home.x, z: home.z - 1.5 }
    const placed = r.field.api.place('outfit:generator', { ...genPos, yaw: 0 })
    expect(placed.ok).toBe(true)
    const station = r.field.api.plant!.devices.get(placed.id!)!
    const eye = new T.Vector3(genPos.x, 31.6, genPos.z)
    const down = new T.Vector3(0, -1, 0)

    // Unpacked generator starts half-full (2 L): ready to pour fuel into.
    const startFuel = station.drive.fuelL
    const dry = r.field.pourTarget(eye, down)
    expect(dry?.blocked).toBeUndefined()
    expect(dry?.distance).toBeGreaterThan(0)
    expect(dry!.add(1)).toBeCloseTo(1, 4)
    expect(station.drive.fuelL).toBeCloseTo(startFuel + 1, 4)

    // Partially empty & running returns blocked (so E falls through to stop it).
    station.drive.on = true
    const running = r.field.pourTarget(eye, down)
    expect(running?.blocked).toMatch(/Stop the generator/i)

    // Stopped & partially empty pours cleanly up to tank capacity (4 L), then yields undefined.
    station.drive.on = false
    const ready = r.field.pourTarget(eye, down)
    expect(ready?.blocked).toBeUndefined()
    expect(ready!.add(10)).toBeCloseTo(4 - (startFuel + 1), 4)
    expect(station.drive.fuelL).toBeCloseTo(4, 4)
    expect(r.field.pourTarget(eye, down)).toBeUndefined()
    r.field.dispose()
  })
})

describe('work orders', () => {
  test('go back one page at a time, set orders on the floor, list only local freight and leave the machines to the hands', () => {
    const career = new Career(places, freshState(42), { altitude: flat })
    const home = { x: 3000, z: 3000 }
    const out: Outfit = { model: () => career, plane: () => home, home, held: () => undefined }
    const r = rig(undefined, undefined, out)
    let shown = { title: '', copy: '', choices: [] as [string, () => void][], back: undefined as (() => void) | undefined }
    const show: Show = (title, copy, choices, back) => (shown = { title, copy, choices, back })
    const captions = () => shown.choices.map(([c]) => c)
    const pick = (start: string) => {
      const choice = shown.choices.find(([c]) => c.startsWith(start))
      if (!choice) throw Error(start + ' not in ' + captions().join(', '))
      choice[1]()
    }
    orders(r.field, out, show, () => {})
    expect(shown.title).toBe('Field workshop')
    expect(shown.back).toBeUndefined()
    // B or Escape on a page goes up one page, not out of the clipboard.
    pick('Order equipment')
    pick('Drill press')
    expect(captions()).toEqual(['Order', 'Back'])
    shown.back!()
    expect(shown.title).toBe('Spruce Creek stores')
    shown.back!()
    expect(shown.title).toBe('Field workshop')
    // An order is set down on the floor ahead: the pilot carries it to the Cub.
    for (const item of ['Folding workbench', 'Generator', 'Workshop stock']) {
      pick('Order equipment')
      pick(item)
      pick('Order')
      expect(shown.copy).toContain(item + ' set down ahead')
    }
    expect(parcels(out).map((c) => c.at)).toEqual(['ground', 'ground', 'ground'])
    expect(career.sheet().payloadKg).toBe(0)
    // The freight sheet lists what is here and aboard, never a bearing to something across the map.
    const stock = parcels(out).find((c) => c.spec.job === 'outfit:stock')!
    stock.x += 900
    pick('Freight')
    expect(shown.copy).toContain('Folding workbench')
    expect(shown.copy).toContain('Crate here')
    expect(shown.copy).not.toContain('Workshop stock')
    expect(shown.copy).not.toMatch(/km|°/)
    shown.back!()
    // A machine's page is a plain status and its cords: started, stopped, pumped and fuelled by hand.
    const gen = r.field.api.place('outfit:generator', { x: home.x, z: home.z - 2 })
    expect(gen.ok, gen.reason).toBe(true)
    orders(r.field, out, show, () => {})
    pick('Power & machinery')
    pick('Generator №')
    shown.back!()
    expect(shown.title).toBe('Power & machinery')
    pick('Generator №')
    expect(shown.copy).toMatch(/^Stopped\n/)
    expect(shown.copy).toContain('Tank about half')
    expect(shown.copy).not.toMatch(/\d (V|A|W|°C)\b|rpm|breaker heat|lead loss|inverter/)
    expect(captions().some((c) => /Pump|Start|Stop|Test run|Fill from|Reset/.test(c))).toBe(false)
    // In the hangar, standing at the tank, hangar fuel can still be bought.
    pick('Buy hangar fuel')
    expect(shown.copy).toContain('Tank full')
    expect(captions().some((c) => c.startsWith('Buy hangar fuel'))).toBe(false)
    shown.back!()
    expect(shown.title).toBe('Field workshop')
    r.field.dispose()
  })
})
