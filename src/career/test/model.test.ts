import { describe, expect, it } from 'vitest'
import { Career, freshState, type Sample } from '../model'
import { at, day } from '../clock'
import { stripDistance } from '../places'
import { flat, places } from './fixtures'

const make = (seed = 7) => new Career(places, freshState(seed), { altitude: flat })
const base = places[0]
const sample = (o: Partial<Sample>): Sample => ({
  mode: 'flight', x: base.x, z: base.z, agl: 0, ground: true, speed: 0, crash: '', touchdown: 0, throttle: 0, ...o,
})
// Fly from where the plane is to a place: take off, cruise, land softly and stop.
const where = new WeakMap<Career, { x: number; z: number }>()
function fly(c: Career, to: { x: number; z: number }, sink = 1) {
  const from = where.get(c) ?? base
  for (let i = 0; i < 10; i++) {
    const p = i < 2 ? from : to
    c.observe(sample({ ground: false, speed: 40, throttle: 0.8, agl: 100, x: p.x, z: p.z }), 0.5)
  }
  where.set(c, to)
  c.observe(sample({ ground: true, speed: 20, touchdown: sink, x: to.x, z: to.z }), 0.1)
  for (let i = 0; i < 5; i++) c.observe(sample({ ground: true, speed: 0, x: to.x, z: to.z }), 0.1)
}

describe('career', () => {
  it('posts a board each morning and charges overhead each night', () => {
    const c = make()
    c.advance(60)
    expect(c.state.board.length).toBeGreaterThan(0)
    const money = c.money
    c.advance(24 * 60)
    expect(c.money).toBeLessThan(money)
    expect(c.state.boardDay).toBe(day(c.state.minutes))
  })
  it('runs a freight job from slip to payment, with a logbook entry', () => {
    const c = make()
    c.advance(60)
    const job = c.state.board.find((j) => !j.cargo.some((x) => x.passenger) && places.find((p) => p.id === j.from)!.home)!
    expect(c.accept(job.id)).toBe(true)
    expect(c.state.active).toHaveLength(1)
    const to = places.find((p) => p.id === job.to)!
    const before = c.money
    for (const item of job.cargo) {
      const r = c.load(item.id)
      if (r !== true) {
        // Too much for one trip: fly what fits, then come back.
        break
      }
    }
    const first = job.cargo.filter((i) => c.state.cargo[i.id]?.at === 'aboard')
    expect(first.length).toBeGreaterThan(0)
    expect(c.sheet().payloadKg).toBeGreaterThan(0)
    fly(c, to)
    for (const item of first) expect(c.unload(item.id, to.x, to.z)).toBe(true)
    let rest = job.cargo.filter((i) => c.state.cargo[i.id] && c.state.cargo[i.id].at === 'pad')
    while (rest.length) {
      fly(c, base)
      for (const item of rest) c.load(item.id)
      const now = rest.filter((i) => c.state.cargo[i.id].at === 'aboard')
      fly(c, to)
      for (const item of now) c.unload(item.id, to.x, to.z)
      rest = rest.filter((i) => c.state.cargo[i.id] && c.state.cargo[i.id].at === 'pad')
    }
    expect(c.state.active.find((a) => a.job.id === job.id)).toBeUndefined()
    expect(c.money).toBeGreaterThan(before)
    expect(c.state.history.at(-1)!.result).toBe('on time')
    expect(c.state.log.length).toBeGreaterThan(0)
    expect(c.state.log[0].to).toBe(to.name)
    expect(c.hours).toBeGreaterThan(0)
    expect(c.events.some((e) => e.type === 'say' && /signed for it/.test(e.text))).toBe(true)
  })
  it('routes the GPS to the next leg of the work in hand', () => {
    const c = make()
    c.advance(60)
    expect(c.leg(base.x, base.z)).toBeUndefined()
    const job = c.state.board.find((j) => places.find((p) => p.id === j.from)!.home && !j.cargo[0].passenger)!
    c.accept(job.id)
    // The load waits here at the base: nothing to fly to until it is aboard.
    expect(c.leg(base.x, base.z)).toBeUndefined()
    // Away from the base, the pickup is the next leg.
    const away = places.find((p) => p.id === job.to)!
    expect(c.leg(away.x, away.z)?.id).toBe(job.from)
    c.load(job.cargo[0].id)
    expect(c.leg(base.x, base.z)?.id).toBe(job.to)
    expect(c.leg()?.id).toBe(job.to)
  })
  it('does not count freight dropped short of the destination', () => {
    const c = make()
    c.advance(60)
    const job = c.state.board.find((j) => places.find((p) => p.id === j.from)!.home && !j.cargo[0].passenger)!
    c.accept(job.id)
    c.load(job.cargo[0].id)
    c.unload(job.cargo[0].id, base.x, base.z)
    expect(c.state.cargo[job.cargo[0].id].at).toBe('ground')
  })
  it('fails a job after its deadline and remembers it against the customer', () => {
    const c = make()
    c.advance(60)
    const job = c.state.board[0]
    c.accept(job.id)
    c.advance(job.deadline - c.state.minutes + 3 * 1440)
    expect(c.state.active.find((a) => a.job.id === job.id)).toBeUndefined()
    expect(c.state.history.find((h) => h.job === job.id)!.result).toBe('failed')
    expect(c.reputation(job.customer)).toBeLessThan(50)
  })
  it('breaks fragile freight on a hard landing and wrecks everything in a crash', () => {
    const c = make()
    c.advance(60)
    const job = c.state.board[0]
    c.accept(job.id)
    c.load(job.cargo[0].id)
    fly(c, places[2], 4.5)
    expect(c.state.active[0].damage).toBeGreaterThan(0.3)
    expect(c.state.plane.gear).toBeLessThan(0.9)
    const money = c.money
    c.observe(sample({ ground: false, speed: 40, agl: 50 }), 1)
    c.observe(sample({ crash: 'Wing strike' }), 0.1)
    expect(c.money).toBeLessThan(money - 3000)
    expect(c.state.plane.prop).toBe(0)
    expect(c.state.active).toHaveLength(0)
    expect(c.state.log.at(-1)!.remarks).toMatch(/ACCIDENT/)
  })
  it('logs takeoffs, landings and an off-airport landing', () => {
    const c = make()
    fly(c, { x: 600, z: 600 })
    fly(c, places[1])
    expect(c.state.log.map((e) => [e.from, e.to])).toEqual([['Spruce Creek', 'Off airport'], ['Off airport', 'Otter Bar']])
    expect(c.landings).toBe(2)
  })
  it('charges for fuel at local prices and sells none where there is none', () => {
    const c = make()
    const m = c.money
    expect(c.refuel(40, 'spruce-creek')).toBeCloseTo(42)
    expect(c.money).toBeCloseTo(m - 42)
    expect(c.refuel(40, 'caribou-bench-mine')).toBe(0)
    expect(c.fuelPrice('nikolai-village')!).toBeGreaterThan(c.fuelPrice('spruce-creek')!)
  })
  it('repairs and upgrades cost money and time', () => {
    const c = make()
    c.state.plane.gear = 0.5
    const t = c.state.minutes,
      m = c.money
    expect(c.repair('gear')).toBe(true)
    expect(c.state.plane.gear).toBe(1)
    expect(c.money).toBeLessThan(m)
    expect(c.state.minutes).toBeGreaterThan(t)
    expect(c.buy('pod')).toBe(true)
    expect(c.kit.pod).toBe(true)
    expect(c.buy('pod')).toBe(false)
  })
  it('sleeps until morning at the base', () => {
    const c = make()
    c.state.minutes = at(2, 22)
    c.rest()
    expect(c.state.minutes).toBe(at(3, 6))
  })
})

describe('scenarios', () => {
  function story(id: string, seed = 11) {
    const c = make(seed)
    c.state.history = Array.from({ length: 8 }, () => ({ at: 0, job: 'x', title: 'x', customer: 'mail' as const, place: 'x', delta: 6, result: 'on time' as const, pay: 1 }))
    c.advance(60)
    c.events = []
    c.state.minutes = at(2, id === 'pass-antibiotics' ? 22.5 : id === 'fish-camp-medevac' ? 17.5 : 10)
    c.call(id)
    const a = c.state.active.find((x) => x.job.scenario === id)!
    expect(a).toBeDefined()
    return { c, a }
  }
  const said = (c: Career) => c.events.filter((e) => e.type === 'say').map((e) => (e as { text: string }).text)

  it('antibiotics: a night call, a storm cue, flare-lit strip, and a village that remembers', () => {
    const { c, a } = story('pass-antibiotics')
    expect(said(c).join(' ')).toMatch(/ceftriaxone/)
    expect(c.events.some((e) => e.type === 'weather' && e.cue === 'storm')).toBe(true)
    const to = places.find((p) => p.id === a.job.to)!
    for (const item of a.job.cargo) expect(c.load(item.id)).toBe(true)
    fly(c, to, 1)
    expect(c.events.some((e) => e.type === 'effect' && e.effect === 'flares')).toBe(true)
    for (const item of a.job.cargo) c.unload(item.id, to.x + 5, to.z)
    expect(said(c).join(' ')).toMatch(/starting the IV/)
    expect(c.state.memory.at(-1)).toMatchObject({ saved: true, scenario: 'pass-antibiotics', place: to.id })
    expect(c.trust(to.id)).toBeGreaterThan(50)
    expect(c.state.history.at(-1)!.result).toBe('saved')
  })
  it('overdue hunters: find them on foot, fly them out one at a time', () => {
    const { c, a } = story('overdue-hunters')
    const site = a.job.search!
    expect(site.smoke).toBe(true)
    expect(places.every((p) => stripDistance(p, site.x, site.z) >= 250)).toBe(true)
    expect(c.cargoOf(a.job.id).every((x) => x.at === 'waiting')).toBe(true)
    fly(c, { x: site.x + 200, z: site.z })
    c.observe(sample({ mode: 'walk', x: site.x + 200, z: site.z, eye: { x: site.x + 3, z: site.z } }), 0.1)
    expect(a.found).toBe(true)
    expect(said(c).join(' ')).toMatch(/ankle/)
    const [dale, gary] = a.job.cargo
    expect(c.follow(dale.id)).toBe(true)
    expect(c.load(dale.id)).toBe(true)
    expect(c.load(gary.id)).toBe('The rear seat is taken')
    fly(c, base)
    c.unload(dale.id, base.x, base.z)
    expect(said(c).join(' ')).toMatch(/Go get the other one/)
    fly(c, { x: site.x + 200, z: site.z })
    c.load(gary.id)
    fly(c, base)
    c.unload(gary.id, base.x, base.z)
    expect(c.state.memory.at(-1)!.text).toMatch(/Whitcomb and Gary Lunde/)
    expect(c.state.history.at(-1)!.pay).toBe(a.job.pay)
  })
  it('fish camp: missing the dusk deadline is remembered without blaming a pilot who never went', () => {
    const { c, a } = story('fish-camp-medevac')
    const rep = c.reputation('health')
    c.advance(a.job.deadline - c.state.minutes + 5)
    expect(c.state.active.find((x) => x === a)).toBeUndefined()
    expect(c.state.memory.at(-1)).toMatchObject({ saved: false, scenario: 'fish-camp-medevac' })
    expect(c.reputation('health')).toBe(rep)
    expect(said(c).join(' ')).toMatch(/skiff at first light/)
  })
  it('fish camp: the patient waits at camp and is flown to the clinic', () => {
    const { c, a } = story('fish-camp-medevac')
    const camp = places.find((p) => p.id === a.job.from)!
    const ada = a.job.cargo[0]
    expect(stripDistance(camp, c.state.cargo[ada.id].x, c.state.cargo[ada.id].z)).toBeLessThan(40)
    fly(c, camp)
    expect(said(c).join(' ')).toMatch(/soft spot/)
    c.follow(ada.id)
    c.load(ada.id)
    fly(c, base)
    c.unload(ada.id, base.x, base.z)
    expect(said(c).join(' ')).toMatch(/Eleven stitches/)
  })
  it('ELT: a downed pilot found beside the wreck and flown home', () => {
    const { c, a } = story('elt-downed-cub')
    expect(a.job.search!.elt).toBe(true)
    const s = a.job.search!
    fly(c, { x: s.x + 150, z: s.z })
    c.observe(sample({ mode: 'walk', x: s.x + 150, z: s.z, eye: { x: s.x + 2, z: s.z + 2 } }), 0.1)
    expect(said(c).join(' ')).toMatch(/rolled her right over/)
    const mike = a.job.cargo[0]
    c.follow(mike.id)
    c.load(mike.id)
    fly(c, base)
    c.unload(mike.id, base.x, base.z)
    expect(c.state.memory.at(-1)).toMatchObject({ saved: true, scenario: 'elt-downed-cub' })
  })
  it('freeze-up: several loads, each acknowledged, before the arctic front', () => {
    const { c, a } = story('freeze-up')
    const to = places.find((p) => p.id === a.job.to)!
    let trips = 0
    while (c.state.active.includes(a) && trips < 6) {
      trips++
      fly(c, base)
      const now = a.job.cargo.filter((i) => c.state.cargo[i.id]?.at === 'pad' && c.load(i.id) === true)
      fly(c, to)
      for (const i of now) c.unload(i.id, to.x, to.z)
    }
    expect(trips).toBeGreaterThan(1)
    // One acknowledgement per trip, however many items came off the airplane.
    const acks = said(c).filter((t) => /another load/.test(t)).length
    expect(acks).toBeGreaterThan(0)
    expect(acks).toBeLessThan(trips)
    expect(c.state.memory.at(-1)!.text).toMatch(/before freeze-up/)
  })
  it('puts a search site on open ground, not in the trees', () => {
    // Forest everywhere except due east of each place, a band 100 m wide.
    const open = (x: number, z: number) => places.some((p) => x > p.x + 300 && Math.abs(z - p.z) < 50)
    const c = new Career(places, freshState(11), { altitude: flat, crowd: (x, z) => (open(x, z) ? 0 : 40) })
    c.state.history = Array.from({ length: 8 }, () => ({ at: 0, job: 'x', title: 'x', customer: 'mail' as const, place: 'x', delta: 6, result: 'on time' as const, pay: 1 }))
    c.state.minutes = at(2, 10)
    for (let i = 0; i < 5; i++) {
      c.call('overdue-hunters')
      const a = c.state.active.find((x) => x.job.scenario === 'overdue-hunters')!
      expect(open(a.job.search!.x, a.job.search!.z)).toBe(true)
      c.abandon(a.job.id)
      c.state.minutes += 1
    }
  })
  it('schedules calls deterministically and only for pilots with standing', () => {
    const a = make(5),
      b = make(5)
    a.advance(10 * 1440)
    b.advance(10 * 1440)
    expect(a.state.memory).toEqual(b.state.memory)
    expect(a.state.calls).toEqual(b.state.calls)
    const novice = make(5)
    novice.state.history = Array.from({ length: 10 }, () => ({ at: 0, job: 'x', title: 'x', customer: 'mail' as const, place: 'x', delta: -8, result: 'failed' as const, pay: 0 }))
    expect(novice.nextCall(3)).toBeNull()
  })
  it('ticks engine tach hours only while the engine is running when running state is reported', () => {
    const c = make(7)
    const startSmoh = c.state.plane.smoh
    const startInsp = c.state.plane.sinceInspection
    // Gliding engine-off with airspeed > 1 m/s must not add tach hours.
    c.observe({ mode: 'flight', running: false, x: base.x, z: base.z, agl: 200, ground: false, speed: 30, throttle: 0.5, crash: '', touchdown: 0 }, 30)
    expect(c.state.plane.smoh).toBe(startSmoh)
    expect(c.state.plane.sinceInspection).toBe(startInsp)
    // Engine running adds exact hours.
    c.observe({ mode: 'flight', running: true, x: base.x, z: base.z, agl: 200, ground: false, speed: 30, throttle: 0.5, crash: '', touchdown: 0 }, 30)
    expect(c.state.plane.smoh).toBeCloseTo(startSmoh + 0.5, 6)
    expect(c.state.plane.sinceInspection).toBeCloseTo(startInsp + 0.5, 6)
  })
})
