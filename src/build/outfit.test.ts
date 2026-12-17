import { describe, it, expect } from 'vitest'
import { Career, freshState } from '../career/model'
import { flat, places } from '../career/test/fixtures'
import { migrate } from '../career/save'
import { aboard } from '../career/aboard'
import {
  blueprint,
  cargoSled,
  compileAssembly,
  deserializeAssembly,
  sheetPlate,
  toDocument,
  type MaterialId,
} from '../engineering'
import { createPlant } from './plant'
import { presets } from '../workshop/design'
import { drill } from '../workshop/tools'
import { equipment, fixture, machineType, requirements, toolId, tools } from './equipment'
import {
  availableTools,
  bayFloor,
  consume,
  inHangar,
  issue,
  nearby,
  packed,
  parcels,
  shopAt,
  shortage,
  unpack,
  validParcel,
  type Outfit,
} from './outfit'
import { emptyField, place, readBuild } from './state'

const home = { x: 0, z: 0 },
  away = { x: 300, z: 300 },
  pose = { ...away, y: 5, yaw: 0 }
function rig() {
  const m = new Career(places, freshState(7), { altitude: flat })
  let aircraft = home
  let held: string | undefined
  const d: Outfit = { model: () => m, home, plane: () => aircraft, held: () => held }
  return { d, m, move: (p: typeof home) => (aircraft = p), hold: (id: string) => (held = id) }
}
/** The pilot carries the crate just ordered to the Cub and secures it. */
const stow = (m: Career) => m.load('shop-' + m.state.outfitSerial)

describe('workshop freight', () => {
  it('requires welding only between two metal frame parts', () => {
    const plate = (material: MaterialId) =>
      sheetPlate({ material, widthM: 0.15, heightM: 0.1, thicknessMm: 4 })
    const pair = (material: MaterialId) =>
      blueprint('fixed plates')
        .part('a', plate('al-6061-t6'))
        .part('b', plate(material), [0, 0.004, 0])
        .join('a.top', 'b.bottom', 'fixed').assembly
    expect(requirements(compileAssembly(pair('al-6061-t6'))).watts).toBe(2100)
    expect(requirements(compileAssembly(pair('birch-ply'))).needed).toEqual(['bench'])
  })
  it('removes wrecked workshop freight from the cabin even without a delivery job', () => {
    const { d, m } = rig()
    expect(issue(d, home, home, 'bench')).toBe(true)
    expect(stow(m)).toBe(true)
    expect(issue(d, home, home, 'stock')).toBe(true)
    const id = parcels(d).find((c) => c.at === 'aboard')!.spec.id
    m.observe(
      {
        mode: 'flight',
        ...home,
        agl: 0,
        ground: true,
        speed: 0,
        crash: 'Wing strike',
        touchdown: 0,
        throttle: 0,
      },
      0.1,
    )
    expect(m.events).toContainEqual({ type: 'remove', id })
    expect(m.state.cargo[id]).toBeUndefined()
    expect(shopAt(d, home, []).kg).toBe(25)
  })
  it.each(tools)('erects %s as a real, portable assembly', (t) => {
    const a = fixture(t)
    expect(compileAssembly(deserializeAssembly(toDocument(a))).parts.length).toBeGreaterThan(2)
    const b = place(emptyField(), toolId(t), equipment[t].name, a, pose).build
    expect(machineType(readBuild(b)!.blueprint)).toBe(t)
  })
  it('sets an order down on the hangar floor, never aboard the Cub', () => {
    const { d, m } = rig()
    const drop = { x: 1.5, z: 0 }
    expect(issue(d, home, drop, 'drill')).toBe(true)
    const [crate] = parcels(d)
    expect(crate).toMatchObject({ at: 'ground', x: drop.x, z: drop.z })
    expect(m.sheet().payloadKg).toBe(0)
  })
  it('sells only inside the hangar: 15 m from the bay without a floor plan', () => {
    const { d } = rig()
    expect(inHangar(d, { x: 10, z: 10 })).toBe(true)
    expect(inHangar(d, { x: 40, z: 0 })).toBe(false)
    expect(issue(d, { x: 40, z: 0 }, home, 'stock')).toMatch(/Spruce Creek hangar/)
  })
  it('bounds the hangar by its bay and a short apron at the open door', () => {
    // A bay 19 m across and 23 m along, centred 36 m left of a strip that runs north.
    const strip = { x: 0, z: -190, cos: 1, sin: 0 }
    const floor = bayFloor(strip, { x: -36, z: 186, width: 19, depth: 23 })
    const bay = { x: -36, z: -4 }
    expect(floor(bay)).toBe(true)
    expect(floor({ x: bay.x - 9, z: bay.z + 11 })).toBe(true) // the back corner
    expect(floor({ x: bay.x + 9.5 + 2, z: bay.z })).toBe(true) // just out of the central door opening
    expect(floor({ x: bay.x + 9.5 + 1.5, z: bay.z + 8 })).toBe(false) // outside a closed door panel
    expect(floor({ x: bay.x + 9.5 + 4, z: bay.z })).toBe(false) // out on the apron
    expect(floor({ x: bay.x - 9.5 - 1, z: bay.z })).toBe(false) // behind the back wall
    expect(floor({ x: bay.x, z: bay.z + 13 })).toBe(false) // beside a side wall
    expect(floor({ x: 0, z: bay.z })).toBe(false) // the runway centreline
    // The same bay on a strip turned a quarter turn.
    const turned = bayFloor({ x: 0, z: 0, cos: 0, sin: 1 }, { x: -36, z: 186, width: 19, depth: 23 })
    expect(turned({ x: -186, z: -36 })).toBe(true)
    expect(turned({ x: -36, z: 186 })).toBe(false)
  })
  it('checks money before charging, counts cargo in the Cub and follows it to a new site', () => {
    const { d, m, move, hold } = rig()
    const start = m.money
    expect(issue(d, home, home, 'mill')).toBe(true)
    expect(stow(m)).toBe(true)
    expect(m.money).toBe(start - equipment.mill.price)
    expect(aboard(m.sheet(), [30, 30]).cargo![0].kg).toBe(equipment.mill.kg)
    expect(availableTools(d, home)).toEqual(['mill'])
    expect(availableTools(d, away)).toEqual([])
    move(away)
    expect(availableTools(d, home)).toEqual([])
    expect(availableTools(d, away)).toEqual(['mill'])
    expect(issue(d, away, away, 'stock')).toMatch(/Spruce Creek/)
    expect(unpack(d, home, 'outfit:mill')).toMatch(/closer/)
    const parcel = nearby(d, away)[0]
    hold(parcel.spec.id)
    expect(nearby(d, away)).toHaveLength(0)
    move(home)
    expect(issue(d, home, home, 'mill')).toBe(true)
    expect(stow(m)).toBe(true)
    // A third mill is set down, but the full Cub has no room for it.
    expect(issue(d, home, home, 'mill')).toBe(true)
    const snapshot = JSON.stringify(m.state)
    expect(stow(m)).toMatch(/room/)
    expect(JSON.stringify(m.state)).toBe(snapshot)
    m.pay(-m.money, 'Expenses')
    expect(issue(d, home, home, 'stock')).toMatch(/funds/)
  })
  it('requires a live circuit, reserves stock once and saves the balance', () => {
    const { m, d, move } = rig()
    const a = presets['Bolted plates']()
    const n = a.nodes[0]
    if (n.kind !== 'part') throw Error()
    const cost = requirements(compileAssembly(drill(a, n, 20, 0, 6)))
    expect(cost).toEqual({ needed: ['bench', 'drill'], kg: 1, watts: 450 })
    expect(issue(d, home, home, 'stock')).toBe(true)
    expect(stow(m)).toBe(true)
    move(away)
    let field = emptyField()
    for (const t of ['bench', 'drill', 'generator'] as const) {
      expect(consume(d, away, field.builds, cost)).toMatch(/Need|Machine a kit/)
      expect(m.sheet().payloadKg).toBe(25)
      field = place(field, toolId(t), t, fixture(t), pose).field
    }
    expect(shortage(cost, shopAt(d, home, field.builds))).toMatch(/stock/)
    expect(consume(d, away, field.builds, cost)).toMatch(/Machine a kit/)
    const plant = createPlant(d)
    plant.sync(field.builds)
    const [bench, press, gen] = field.builds
    const drawing = { name: 'Bored plates', id: 'workshop:Bored plates', make: () => drill(a, n, 20, 0, 6) }
    expect(plant.start(away, bench.id, drawing)).toMatch(/Connect Drill press/)
    for (const b of [press, gen]) plant.command(away, b.id, { bench: bench.id, kind: 'heavy' })
    expect(plant.start(away, bench.id, drawing)).toMatch(/start a generator/)
    plant.command(away, gen.id, 'operate')
    expect(plant.start(away, bench.id, drawing)).toMatch(/Queued/)
    expect(plant.start(away, bench.id, drawing)).toMatch(/occupied/)
    expect(m.sheet().payloadKg).toBe(24)
    expect(consume(d, away, field.builds, { ...cost, kg: 25 })).toMatch(/1 kg/)
    expect(consume(d, { ...away, x: 320 }, field.builds, cost)).toMatch(/bench/i)
    m.state.builds = [...field.builds]
    const saved = migrate(JSON.parse(JSON.stringify(m.state)), 7)
    expect(saved.builds).toHaveLength(3)
    expect(Object.values(saved.cargo)[0].spec.kg).toBe(24)
    expect(saved.builds[0].drive?.batch?.name).toBe('Bored plates')
    expect(consume(d, away, field.builds, { needed: ['bench'], watts: 0, kg: 24 })).toBeUndefined()
    expect(parcels(d)).toHaveLength(0)
  })
  it('ships a drawing as its own snapshot, even if the original is deleted or changed', () => {
    const { m, d, move } = rig()
    const bp = { id: 'workshop:Test', name: 'Test', make: presets['Bolted plates'] }
    expect(issue(d, home, home, bp)).toBe(true)
    expect(stow(m)).toBe(true)
    bp.make = presets['Cargo rack']
    const c = parcels(d)[0]
    expect(validParcel(c.spec.id, c)).toBe(true)
    move(away)
    const saved = migrate(JSON.parse(JSON.stringify(m.state)), 7)
    expect(packed(saved.cargo[c.spec.id])!.make().nodes.length).toBe(2)
    expect(unpack(d, away, packed(c)!.id)).toBeUndefined()
    expect(unpack(d, away, packed(c)!.id)).toMatch(/closer/)
    expect(m.sheet().payloadKg).toBe(0)
    delete saved.cargo[c.spec.id].drawing
    expect(migrate(saved, 7).cargo).toEqual({})
  })
  it('scales partial stock crate volume and keeps saved equipment across catalog weight or float drift', () => {
    const { m, d } = rig()
    expect(issue(d, home, home, 'stock')).toBe(true)
    expect(stow(m)).toBe(true)
    expect(issue(d, home, home, 'drill')).toBe(true)
    expect(consume(d, home, [], { needed: ['bench'], watts: 0, kg: 20 })).toBeUndefined()
    const [stockCrate] = parcels(d).filter((c) => c.spec.job === 'outfit:stock')
    expect(stockCrate.spec.kg).toBe(5)
    expect(stockCrate.spec.m3).toBeCloseTo(0.045 * (5 / 25), 4)
    expect(validParcel(stockCrate.spec.id, stockCrate)).toBe(true)
    // Legacy full-volume partial stock crates normalize cleanly instead of being dropped.
    const legacyStock = JSON.parse(JSON.stringify(stockCrate))
    legacyStock.spec.m3 = 0.045
    expect(validParcel(legacyStock.spec.id, legacyStock)).toBe(true)
    expect(legacyStock.spec.m3).toBeCloseTo(0.045 * (5 / 25), 4)
    // Heavy valid Workshop drawing crates (> 2000 kg / > 5 m3) also survive save/reload.
    const heavyBp = {
      id: 'workshop:Heavy sled',
      name: 'Heavy sled',
      make: () => blueprint('Heavy sled').part('sled', cargoSled({ massKg: 2500 })).assembly,
    }
    m.pay(20000, 'Grant')
    expect(issue(d, home, home, heavyBp)).toBe(true)
    const heavyCrate = parcels(d).find((c) => c.spec.label === 'Heavy sled')!
    expect(heavyCrate.spec.kg).toBeGreaterThan(2000)
    expect(heavyCrate.spec.m3).toBeGreaterThan(5)
    expect(validParcel(heavyCrate.spec.id, JSON.parse(JSON.stringify(heavyCrate)))).toBe(true)
    // A saved machine whose kg/m3 drifted slightly from current catalog values is normalized, not deleted.
    const drillCrate = parcels(d).find((c) => c.spec.job === 'outfit:drill')!
    const drifted = JSON.parse(JSON.stringify(drillCrate))
    drifted.spec.kg = equipment.drill.kg + 0.0001
    drifted.spec.m3 = equipment.drill.m3 + 0.01
    expect(validParcel(drifted.spec.id, drifted)).toBe(true)
    expect(drifted.spec.kg).toBe(equipment.drill.kg)
    expect(drifted.spec.m3).toBe(equipment.drill.m3)
    // Corrupt or negative weights are still rejected.
    const bogus = JSON.parse(JSON.stringify(drillCrate))
    bogus.spec.kg = -5
    expect(validParcel(bogus.spec.id, bogus)).toBe(false)
  })
})
