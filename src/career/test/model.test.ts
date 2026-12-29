import { describe, expect, it } from 'vitest'
import { Career, freshState, type Sample } from '../model'
import { at, day } from '../clock'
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
    expect(c.events.some((e) => e.type === 'say')).toBe(false)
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

it('leaves a pilot free to ignore the board for a full year', () => {
  const c = make()
  for (let i = 0; i < 365; i++) {
    c.advance(1440)
    expect(c.state.board.length).toBeGreaterThan(0)
    expect(c.state.board.every(job => job.cargo.every(spec => !spec.passenger))).toBe(true)
    expect(c.state.active).toEqual([])
    expect(c.leg()).toBeUndefined()
  }
  expect(c.state.cargo).toEqual({})
  expect(c.state.memory).toEqual([])
  expect(c.state.history).toEqual([])
  expect(c.state.upgrades).toEqual([])
  expect(c.events.every(e => e.type === 'board' || (e.type === 'money' && /^(Hangar rent|Interest)/.test(e.memo)))).toBe(true)
  expect(c.accept(c.state.board[0].id)).toBe(true)
})
