import { describe, it, expect } from 'vitest'
import { Career, freshState } from '../career/model'
import { flat, places } from '../career/test/fixtures'
import { migrate } from '../career/save'
import { aboard } from '../career/aboard'
import { compileAssembly, deserializeAssembly, toDocument } from '../engineering'
import { presets } from '../workshop/design'
import { drill } from '../workshop/tools'
import { equipment, fixture, machineType, requirements, toolId, tools } from './equipment'
import {
  availableTools,
  consume,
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
describe('workshop freight', () => {
  it.each(tools)('erects %s as a real, portable assembly', (t) => {
    const a = fixture(t)
    expect(compileAssembly(deserializeAssembly(toDocument(a))).parts.length).toBeGreaterThan(2)
    const b = place(emptyField(), toolId(t), equipment[t].name, a, pose).build
    expect(machineType(readBuild(b)!.blueprint)).toBe(t)
  })
  it('checks money and room before charging, counts cargo in the Cub and follows it to a new site', () => {
    const { d, m, move, hold } = rig()
    const start = m.money
    expect(issue(d, home, home, 'mill', true)).toBe(true)
    expect(m.money).toBe(start - equipment.mill.price)
    expect(aboard(m.sheet(), [30, 30]).cargo![0].kg).toBe(equipment.mill.kg)
    expect(availableTools(d, home)).toEqual(['mill'])
    expect(availableTools(d, away)).toEqual([])
    move(away)
    expect(availableTools(d, home)).toEqual([])
    expect(availableTools(d, away)).toEqual(['mill'])
    expect(issue(d, away, away, 'stock', true)).toMatch(/Spruce Creek/)
    expect(unpack(d, home, 'outfit:mill')).toMatch(/closer/)
    const parcel = nearby(d, away)[0]
    hold(parcel.spec.id)
    expect(nearby(d, away)).toHaveLength(0)
    move(home)
    expect(issue(d, home, home, 'mill', true)).toBe(true)
    const snapshot = JSON.stringify(m.state)
    expect(issue(d, home, home, 'mill', true)).toMatch(/room/)
    expect(JSON.stringify(m.state)).toBe(snapshot)
    m.pay(-m.money, 'Expenses')
    expect(issue(d, home, home, 'stock', false)).toMatch(/funds/)
  })
  it('checks tools and peak power at the bench, consumes exact stock once and saves the balance', () => {
    const { m, d, move } = rig()
    const a = presets['Bolted plates']()
    const n = a.nodes[0]
    if (n.kind !== 'part') throw Error()
    const cost = requirements(compileAssembly(drill(a, n, 20, 0, 6)))
    expect(cost).toEqual({ needed: ['bench', 'drill'], kg: 1, watts: 450 })
    expect(issue(d, home, home, 'stock', true)).toBe(true)
    move(away)
    let field = emptyField()
    for (const t of ['bench', 'drill', 'generator'] as const) {
      expect(consume(d, away, field.builds, cost)).toMatch(/Need/)
      expect(m.sheet().payloadKg).toBe(25)
      field = place(field, toolId(t), t, fixture(t), pose).field
    }
    expect(shortage(cost, shopAt(d, home, field.builds))).toMatch(/stock/)
    expect(consume(d, away, field.builds, cost)).toBeUndefined()
    expect(m.sheet().payloadKg).toBe(24)
    expect(consume(d, away, field.builds, { ...cost, kg: 25 })).toMatch(/1 kg/)
    expect(consume(d, { ...away, x: 320 }, field.builds, cost)).toMatch(/bench/i)
    m.state.builds = [...field.builds]
    const saved = migrate(JSON.parse(JSON.stringify(m.state)), 7)
    expect(saved.builds).toHaveLength(3)
    expect(Object.values(saved.cargo)[0].spec.kg).toBe(24)
    expect(consume(d, away, field.builds, { ...cost, kg: 24 })).toBeUndefined()
    expect(parcels(d)).toHaveLength(0)
  })
  it('ships a drawing as its own snapshot, even if the original is deleted or changed', () => {
    const { m, d, move } = rig()
    const bp = { id: 'workshop:Test', name: 'Test', make: presets['Bolted plates'] }
    expect(issue(d, home, home, bp, true)).toBe(true)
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
})
