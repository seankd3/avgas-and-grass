// The handoff between the career's record of each load and the on-foot items that stand for it:
// the same reconcile() the on-foot layer runs, played against a real Career.
import { describe, expect, it } from 'vitest'
import { Plane } from '../../flight'
import { burden, empty, pickUp } from '../../player/inventory'
import { kitAboard, layout, reconcile, type Place } from '../../player/freight'
import { aboard } from '../aboard'
import { freight } from '../freight'
import { Career, freshState, type Sample } from '../model'
import * as saves from '../save'
import { flat, places } from './fixtures'

const base = places[0]
const sample = (o: Partial<Sample>): Sample => ({
  mode: 'flight', x: base.x, z: base.z, agl: 0, ground: true, speed: 0, crash: '', touchdown: 0, throttle: 0, ...o,
})
function fly(c: Career, from: { x: number; z: number }, to: { x: number; z: number }) {
  for (let i = 0; i < 10; i++) {
    const p = i < 2 ? from : to
    c.observe(sample({ ground: false, speed: 40, throttle: 0.8, agl: 100, x: p.x, z: p.z }), 0.5)
  }
  c.observe(sample({ ground: true, speed: 20, touchdown: 1, x: to.x, z: to.z }), 0.1)
  for (let i = 0; i < 5; i++) c.observe(sample({ ground: true, speed: 0, x: to.x, z: to.z }), 0.1)
}
// A career with a job taken from the home strip: freight only (with at least `loads` of it), or
// a passenger and their gear.
function setup(passenger = false, loads = 1) {
  let model = new Career(places, freshState(7), { altitude: flat })
  model.advance(60)
  const job = model.state.board.find(
    (j) => j.cargo.some((x) => x.passenger) === passenger && j.cargo.length >= loads && places.find((p) => p.id === j.from)!.home,
  )!
  expect(model.accept(job.id)).toBe(true)
  const port = freight(() => model, () => {})
  return { model: () => model, set: (m: Career) => (model = m), job, port }
}
// The on-foot side as a ledger: which loads it has items for, and where they are.
function apply(have: Map<string, Place>, want: Parameters<typeof reconcile>[1]) {
  const steps = reconcile(have, want)
  for (const s of steps) {
    if (s.do === 'collect') have.delete(s.id)
    else have.set(s.load.id, s.do === 'create' ? (s.load.at === 'aboard' ? 'cargo' : 'world') : s.do === 'stow' ? 'cargo' : 'world')
  }
  return steps
}

describe('job freight on foot', () => {
  it('lists only what a person carries, and loads it through the doorway', () => {
    const { model, job, port } = setup(true)
    const person = job.cargo.find((c) => c.passenger)!
    const gear = job.cargo.filter((c) => !c.passenger)
    expect(port.list().map((l) => l.id).sort()).toEqual(gear.map((c) => c.id).sort())
    expect(port.list().every((l) => l.at === 'ground' && l.to === places.find((p) => p.id === job.to)!.name)).toBe(true)
    // Passengers keep their own flow: they follow and board through the career's door.
    expect(port.load(person.id)).toBe('Not here')
    expect(port.load(gear[0].id)).toBe(true)
    expect(model().state.cargo[gear[0].id].at).toBe('aboard')
    expect(port.list().find((l) => l.id === gear[0].id)).toMatchObject({ at: 'aboard', station: 'rear' })
  })

  it('follows a carried load across the ground, and sets it down off the airplane at the origin', () => {
    const { model, job, port } = setup()
    const id = job.cargo[0].id
    port.moved(id, base.x + 3, base.z + 4)
    expect(model().state.cargo[id]).toMatchObject({ at: 'pad', x: base.x + 3, z: base.z + 4 })
    expect(port.load(id)).toBe(true)
    port.moved(id, 0, 0) // carried out of the bay but not yet set down: still aboard
    expect(model().state.cargo[id].at).toBe('aboard')
    expect(port.unload(id, base.x + 5, base.z)).toBe(true)
    expect(model().state.cargo[id]).toMatchObject({ at: 'ground', x: base.x + 5, z: base.z })
    expect(port.unload(id, base.x, base.z)).toBe('Not aboard')
  })

  it('completes the job when every load is set down at the destination', () => {
    const { model, job, port } = setup()
    const to = places.find((p) => p.id === job.to)!
    const have = new Map<string, Place>()
    expect(apply(have, port.list()).map((s) => s.do)).toEqual(job.cargo.map(() => 'create'))
    const first = job.cargo.filter((c) => port.load(c.id) === true).map((c) => c.id)
    expect(first.length).toBeGreaterThan(0)
    // The items were stowed by hand already: nothing for reconcile to move.
    for (const id of first) have.set(id, 'cargo')
    expect(apply(have, port.list())).toEqual([])
    const money = model().money
    fly(model(), base, to)
    for (const [i, id] of first.entries()) {
      have.set(id, 'carried') // taken out of the bay: the career still has it aboard
      expect(apply(have, port.list())).toEqual([])
      expect(port.unload(id, to.x + i, to.z + 3)).toBe(true)
      have.set(id, 'world')
    }
    expect(first).toHaveLength(job.cargo.length) // a light job: one trip
    expect(model().state.active.find((a) => a.job.id === job.id)).toBeUndefined()
    expect(model().money).toBeGreaterThan(money)
    expect(model().state.history.at(-1)).toMatchObject({ job: job.id })
    // The delivered loads go once the job closes.
    expect(apply(have, port.list()).map((s) => s.do)).toEqual(first.map(() => 'collect'))
    expect(have.size).toBe(0)
  })

  it('keeps a delivered load where it was set down until the rest of the job is in', () => {
    const { model, job, port } = setup(false, 3)
    const to = places.find((p) => p.id === job.to)!
    const [a] = job.cargo.map((x) => x.id)
    expect(port.load(a)).toBe(true)
    fly(model(), base, to)
    expect(port.unload(a, to.x, to.z + 3)).toBe(true)
    expect(port.list().find((l) => l.id === a)).toMatchObject({ at: 'delivered', x: to.x, z: to.z + 3 })
    const have = new Map<string, Place>([[a, 'world']])
    expect(apply(have, port.list()).filter((s) => s.do !== 'create')).toEqual([])
  })

  it('never duplicates or loses a load across a save and reload, or a live swap', () => {
    const { model, set, job, port } = setup(false, 3)
    const [a, b, c] = job.cargo.map((x) => x.id)
    const have = new Map<string, Place>()
    apply(have, port.list())
    expect(port.load(a)).toBe(true)
    have.set(a, 'cargo')
    have.set(c, 'carried') // in the pilot's hands, still on the ground by the career's record
    port.moved(c, base.x + 9, base.z + 9)
    // A live swap carries both sides as they were: nothing to create, move or collect.
    const swapped = new Map(have)
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
    saves.save(storage, model().state)
    set(new Career(places, saves.load(storage, 7).state, { altitude: flat }))
    expect(apply(swapped, port.list())).toEqual([])
    expect(swapped).toEqual(have)
    // A fresh session has no on-foot items: each load comes back once, where the career had it.
    const fresh = new Map<string, Place>()
    const steps = apply(fresh, port.list())
    expect(steps.map((s) => (s.do === 'collect' ? s.id : s.load.id)).sort()).toEqual(job.cargo.map((x) => x.id).sort())
    expect(fresh.get(a)).toBe('cargo')
    expect(fresh.get(b)).toBe('world')
    // What was in the pilot's hands lies where they stood.
    expect(fresh.get(c)).toBe('world')
    expect(model().state.cargo[c]).toMatchObject({ at: 'pad', x: base.x + 9, z: base.z + 9 })
    // The on-foot side out of step with the career (an older snapshot) is brought back to it.
    const stale = new Map<string, Place>([[a, 'world'], [b, 'cargo'], ['wo999-0', 'world']])
    const steps2 = apply(stale, port.list())
    expect(steps2.filter((s) => s.do !== 'create').map((s) => s.do).sort()).toEqual(['collect', 'stow', 'unstow'])
    expect(steps2.filter((s) => s.do === 'create')).toHaveLength(job.cargo.length - 2)
    expect(stale.get(a)).toBe('cargo')
    expect(stale.get(b)).toBe('world')
    expect(stale.has('wo999-0')).toBe(false)
  })

  it('weighs freight aboard once: on the career sheet, not again as stowed kit', () => {
    const { model, job, port } = setup()
    const id = job.cargo[0].id
    expect(port.load(id)).toBe(true)
    const items = [
      { kind: 'freight' as const, place: 'cargo' as const, fuel: 0 },
      { kind: 'jerrycan' as const, place: 'cargo' as const, fuel: 20 },
      { kind: 'toolbox' as const, place: 'world' as const, fuel: 0 },
    ]
    const kit = kitAboard(items, 0.72)
    expect(kit.map((k) => k.name)).toEqual(['jerrycan'])
    const load = aboard(model().sheet(), [60, 60], kit)
    expect(load.cargo!.filter((x) => x.name === id)).toHaveLength(1)
    const p = new Plane()
    p.setLoad(aboard({ stowed: [] }, [60, 60]))
    const bare = p.mass
    p.setLoad(load)
    expect(p.mass - bare).toBeCloseTo(job.cargo[0].kg + 4 + 20 * 0.72, 1)
  })
})

describe('freight in the cabin and in the hands', () => {
  it('stacks loads on the rear seat in two piles, a wide one across both, and hides the pod', () => {
    const spots = layout([
      { id: 'a', station: 'rear', half: [0.1, 0.1, 0.15] },
      { id: 'b', station: 'rear', half: [0.1, 0.1, 0.15] },
      { id: 'c', station: 'rear', half: [0.3, 0.2, 0.2] },
      { id: 'd', station: 'pod', half: [0.1, 0.1, 0.1] },
    ])
    expect(spots.get('a')!.at[0]).toBeLessThan(0)
    expect(spots.get('b')!.at[0]).toBeGreaterThan(0)
    expect(spots.get('a')!.at[1]).toBeCloseTo(spots.get('b')!.at[1])
    // c is wider than a pile: it lies on top of both, long side fore and aft.
    expect(spots.get('c')).toMatchObject({ turn: true })
    expect(spots.get('c')!.at[0]).toBe(0)
    expect(spots.get('c')!.at[1]).toBeCloseTo(spots.get('a')!.at[1] + 0.1 + 0.2)
    expect(spots.get('d')!.hidden).toBe(true)
  })

  it('slows the walk by the weight carried; the heaviest loads are a plod with no sprint or jump', () => {
    const holding = (kind: 'freight' | 'crate' | 'jerrycan') => pickUp(empty(), { id: 'x', kind }).inv
    expect(burden(holding('crate'))).toEqual({ speed: 0.72, sprint: false, jump: true })
    expect(burden(holding('jerrycan'))).toEqual({ speed: 0.85, sprint: true, jump: true })
    expect(burden(holding('freight'), 6)).toMatchObject({ sprint: true, jump: true })
    const quarter = burden(holding('freight'), 58)
    expect(quarter).toMatchObject({ sprint: false, jump: false })
    expect(quarter.speed).toBeCloseTo(0.45)
    expect(burden(holding('freight'), 34).speed).toBeGreaterThan(quarter.speed)
  })
})
