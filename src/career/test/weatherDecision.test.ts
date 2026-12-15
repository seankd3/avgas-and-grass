import { expect, it } from 'vitest'
import { presets, type Conditions } from '../../weather/atmosphere'
import { sampleFront } from '../../weather/fronts'
import { chatter, weatherReport } from '../chatter'
import { Career, freshState, type Sample } from '../model'
import { load, migrate, save } from '../save'
import { flat, places } from './fixtures'

const [home, dest, alternate] = places
const park = (p = home): Sample => ({
  x: p.x, z: p.z, mode: 'flight', ground: true, speed: 0, groundSpeed: 0, agl: 0, crash: '', throttle: 0, touchdown: 1,
})
function setup(fixed?: Conditions) {
  const c = new Career(places, freshState(1997), { altitude: flat, story: false, fixedWeather: () => fixed })
  const job = {
    id: 'freight', serial: 17, title: 'Supply run', customer: 'store' as const, kind: 'freight' as const,
    from: home.id, to: dest.id, posted: c.state.minutes, deadline: c.state.minutes + 300,
    pay: 400, urgent: false, trips: 2, notes: [], weather: { maxWindKt: 22, minVisKm: 3 },
    cargo: ['A', 'B'].map(id => ({ id, job: 'freight', kind: 'box' as const, kg: 20, label: 'Kit', m3: 0.05 })),
  }
  c.state.board.push(job)
  expect(c.accept(job.id)).toBe(true)
  return c
}
function fly(c: Career, to = home) {
  c.observe({ ...park(), ground: false, throttle: 0.8, speed: 40, agl: 100 }, 5)
  c.advance(5)
  c.observe(park(to), 0.5)
}
function reload(c: Career) {
  const data = new Map<string, string>()
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) }
  expect(save(store, c.state)).toBe(true)
  return new Career(places, load(store, 999).state, { altitude: flat, story: false })
}

it('uses the named station, all four local time digits and real wind, pressure and hour forecast', () => {
  const c = setup()
  const pass = { ...dest, name: 'Needle Pass', x: 2950, z: -9400, y: 857 }
  c.state.minutes = 2020
  c.flightService(pass, 'report', park())
  const text = weatherReport(pass, 2020, c.weatherAt.bind(c))
  expect(c.events.at(-1)).toMatchObject({ speaker: 'fss', from: 'sky', text })
  expect(text).toContain('Needle Pass weather, zero niner four zero local.')
  expect(text).toContain('Altimeter three zero zero four. In one hour, deteriorating. Visibility four four zero four meters.')
  expect(text).not.toEqual(weatherReport(home, 2020, c.weatherAt.bind(c)))
  const ambient = chatter(() => 0, [pass], 2020, c.weatherAt.bind(c), [], false)
  expect(ambient.text).toBe(text)
  const fixed = setup(presets.rain)
  expect(weatherReport(home, 1860, fixed.weatherAt.bind(fixed))).toContain(
    'Wind three two zero at nineteen. Visibility six two zero meters. Ceiling eight two seven feet. Rain. Temperature nine')
})

it('restores a gradual story override and lets it expire back to the seeded field', () => {
  const c = setup()
  expect(migrate(JSON.parse(JSON.stringify(c.state)), 8).frontCue).toBeUndefined()
  c.weatherCue('freeze', 120)
  c.advance(25)
  const back = reload(c)
  expect(back.weatherAt(home)).toEqual(c.weatherAt(home))
  expect(back.weatherAt(home).snow).toBe(1)
  back.advance(95)
  expect(back.state.frontCue).toBeUndefined()
  expect(back.weatherAt(home)).toEqual(sampleFront(1997, 1980, home.x, home.z, home.y))
})

it('extends once under a real deteriorating front, persists the call and pays on final delivery', () => {
  const c = setup()
  expect(c.weatherDecision('freight', 'hold', park())).toBe(false)
  c.advance(200)
  const due = c.state.active[0].job.deadline
  expect(c.weatherAt(dest).trend).toBe('deteriorating')
  c.flightService(dest, 'hold', park())
  const back = reload(c)
  expect(back.state.active[0].job.deadline).toBe(due + 120)
  expect(back.weatherDecision('freight', 'hold', park())).toBe(false)
  expect(back.state.memory.at(-1)?.text).toContain('Approved hold')
  expect(back.reputation('store')).toBe(50)
  back.advance(105)
  for (const id of ['A', 'B']) {
    expect(back.load(id)).toBe(true)
    back.unload(id, dest.x, dest.z)
  }
  expect(back.state.history.at(-1)).toMatchObject({ result: 'on time', pay: 400 })
})

it.each([true, false])('returns intact freight after flight, aboard = %s, retaining costs', aboard => {
  const c = setup(presets.rain)
  expect(c.load('A')).toBe(true)
  expect(c.weatherDecision('freight', 'return', park())).toBe(false)
  const { fuelL, minutes, plane: { smoh } } = c.state
  fly(c)
  if (!aboard) c.unload('A', home.x, home.z)
  expect(c.weatherDecision('freight', 'return', park())).toBe(true)
  const back = reload(c)
  expect(back.state.history.at(-1)).toMatchObject({ result: 'weather return', delta: 0, pay: 0 })
  expect(back.state.memory.at(-1)?.text).toContain('Good call')
  expect(back.state.cargo).toEqual({})
  expect(back.state.fuelL).toBeLessThan(fuelL)
  expect(back.state.plane.smoh).toBeGreaterThan(smoh)
  expect(back.state.minutes).toBe(minutes + 5)
  expect(back.hours).toBeGreaterThan(0)
  const careless = setup(presets.rain)
  careless.abandon('freight')
  expect(careless.reputation('store')).toBe(back.reputation('store') - 6)
  expect(careless.state.memory.at(-1)?.text).toContain('abandoned')
})

it('records partial delivery and diversion without paying twice or erasing stranded freight', () => {
  const c = setup(presets.snow)
  c.load('A')
  fly(c, dest)
  c.unload('A', dest.x, dest.z)
  expect(c.state.ledger.at(-1)?.memo).toContain('1/2 delivered')
  c.load('B')
  fly(c, alternate)
  c.unload('B', alternate.x, alternate.z)
  expect(c.weatherDecision('freight', 'hold', park(alternate))).toBe(true)
  expect(reload(c).state.memory.at(-1)?.text).toContain('diversion at ' + alternate.name)
  expect(c.weatherDecision('freight', 'return', park())).toBe(false)
  expect(c.state.cargo.B.at).toBe('ground')
  c.load('B')
  fly(c)
  expect(c.weatherDecision('freight', 'return', park())).toBe(true)
  expect(c.state.history.at(-1)).toMatchObject({ pay: 200, extension: 'diversion', partial: { delivered: 1, total: 2 } })
  expect(c.state.ledger.at(-1)?.amount).toBe(200)
  expect(c.weatherDecision('freight', 'return', park())).toBe(false)
})

it('rejects moving, damaged and authored turn-backs', () => {
  const c = setup(presets.rain)
  c.load('A')
  fly(c)
  expect(c.weatherDecision('freight', 'hold', { ...park(), groundSpeed: 5 })).toBe(false)
  expect(c.weatherDecision('freight', 'return', { ...park(), ground: false })).toBe(false)
  c.state.active[0].damage = 0.2
  expect(c.weatherDecision('freight', 'return', park())).toBe(false)
  c.state.active[0].job.scenario = 'first-mail'
  expect(c.weatherDecision('freight', 'hold', park())).toBe(false)
})

it('qualifies a low pass on track, but ignores unrelated bad weather off route', () => {
  const pass = { ...alternate, name: 'Needle Pass', id: 'needle-pass', x: 50, z: -1200, y: 900 }
  const stationList = [...places, pass]
  const c = new Career(stationList, setup().state, { altitude: flat, story: false, fixedWeather: () => presets.overcast })
  expect(c.weatherAt(dest).ceilingM).toBeGreaterThan(900)
  pass.x = 5000
  expect(c.weatherDecision('freight', 'hold', park())).toBe(false)
  pass.x = 50
  expect(c.weatherDecision('freight', 'hold', park())).toBe(true)
  expect(c.state.memory.at(-1)?.text).toContain('Needle Pass')
})

it('keeps the dispatch choice tied to the requested destination and the cargo that flew', () => {
  const c = setup(presets.rain)
  fly(c)
  c.flightService(alternate, 'hold', park())
  expect(c.state.active[0].extension).toBeUndefined()
  c.load('A')
  c.flightService(dest, 'return', park())
  expect(c.state.active).toHaveLength(1)
  fly(c)
  c.flightService(dest, 'return', park())
  expect(c.state.active).toHaveLength(0)
  expect(c.events.at(-1)).toMatchObject({ speaker: 'marge', text: 'Freight returned. Good call.' })
})
