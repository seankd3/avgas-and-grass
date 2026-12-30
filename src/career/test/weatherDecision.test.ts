import { expect, it } from 'vitest'
import { strips } from '../../land'
import { presets, type Conditions } from '../../weather/atmosphere'
import { sampleFront } from '../../weather/fronts'
import { chatter, weatherReport } from '../chatter'
import { giveUpAfter } from '../economy'
import { Career, freshState, type Sample } from '../model'
import { placesFrom } from '../places'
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
  expect(text).toContain('Altimeter three zero zero four. In one hour, deteriorating. Visibility five two one one meters.')
  expect(text).not.toEqual(weatherReport(home, 2020, c.weatherAt.bind(c)))
  const ambient = chatter(() => 0, [pass], 2020, c.weatherAt.bind(c), [], false)
  expect(ambient.text).toBe(text)
  const fixed = setup(presets.rain)
  expect(weatherReport(home, 1860, fixed.weatherAt.bind(fixed))).toContain(
    'Wind three two zero at ten. Visibility six two five meters. Ceiling eight two seven feet. Rain. Temperature nine')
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

it('qualifies a low pass on the glacier route, ignoring off-route strips', () => {
  const field = { length: 400, width: 30 }
  const realPlaces = placesFrom([
    { ...field, name: 'Spruce Creek', type: 'base', x: 0, z: 0, y: 6 },
    { ...field, name: 'Blue Tongue', type: 'glacier', x: -16000, z: 0, y: 300 },
    { ...field, name: 'Needle Pass', type: 'mountain', x: -8000, z: 900, y: 857 },
    { ...field, name: 'Copper Jack', type: 'mine', x: 9000, z: -8000, y: 300 },
  ])
  const [base, blueTongue, , copperJack] = realPlaces
  const makeJob = (id: string, from: typeof base) => ({
    id, serial: 21, title: 'Glacier return', customer: 'store' as const, kind: 'freight' as const,
    from: from.id, to: base.id, posted: 1860, deadline: 2160, pay: 400, urgent: false, trips: 1, notes: [],
    weather: { maxWindKt: 22, minVisKm: 3 },
    cargo: [{ id: id + '-a', job: id, kind: 'box' as const, kg: 20, label: 'Kit', m3: 0.05 }],
  })
  const c = new Career(realPlaces, freshState(1997), { altitude: flat, story: false, fixedWeather: () => presets.overcast })
  // Base (Spruce Creek) is well below the 970 m overcast deck, while Needle Pass (857 m) is below minimum ceiling.
  expect(c.weatherAt(base).ceilingM).toBeGreaterThan(900)
  c.state.board.push(makeJob('bt', blueTongue), makeJob('cj', copperJack))
  expect(c.accept('bt')).toBe(true)
  expect(c.accept('cj')).toBe(true)
  expect(c.weatherDecision('cj', 'hold', park(copperJack))).toBe(false)
  expect(c.weatherDecision('bt', 'hold', park(blueTongue))).toBe(true)
  expect(c.state.memory.at(-1)?.text).toContain('Needle Pass')
})

it('includes scheduled story freeze beats in the one-hour forecast even across ten-minute skips', () => {
  const realPlaces = placesFrom(strips)
  const cape = realPlaces.find(p => p.name === 'Cape Seal')!
  const c = new Career(realPlaces, freshState(1997), { altitude: flat, story: true })
  // A settled two hours, so only the scheduled freeze can turn the weather.
  const start = Array.from({ length: 3000 }, (_, i) => 42389 + i * 97)
    .find(m => [0, 60].every(d => c.weatherAt(cape, m + d).trend === 'steady' && c.weatherAt(cape, m + d).visibilityM > 4000))
  if (start === undefined) throw Error('No settled weather at Cape Seal')
  c.state.minutes = start
  c.call('winter-outfit')
  const active = c.state.active.find(a => a.job.scenario === 'winter-outfit')!
  active.engaged = true
  // Schedule remaining:300 freeze beat 31 minutes on (not aligned to 10-minute advance steps).
  active.job.deadline = start + 31 + 300
  const now = c.weatherAt(cape, start)
  const forecast = c.weatherAt(cape, start + 60)
  expect(now.trend).toBe('deteriorating')
  expect(forecast.visibilityM).toBeLessThan(600)
  c.advance(60)
  expect(c.weatherAt(cape).visibilityM).toBeCloseTo(forecast.visibilityM, 6)
})

it('blocks flight restarts, enforces manifest cargo identity, preserves legacy saves and adds exact 120 min hold grace', () => {
  // 1. Mid-air restart (resetFlight) without landing cannot qualify as a weather return.
  const c = setup(presets.rain)
  c.load('A')
  c.observe({ ...park(), ground: false, throttle: 0.8, speed: 40, agl: 100 }, 5)
  c.resetFlight()
  expect(c.weatherDecision('freight', 'return', park())).toBe(false)

  // 2. Malformed cargo identity:
  //    a) Replacing missing B with unrelated C rejects return.
  //    b) Record under key B with mismatched spec.id rejects return.
  //    c) Delivered record belonging to another job under key B does not complete delivery.
  //    d) Stray delivered record sharing job id does not grant flewFreight on migrate.
  const c2 = setup(presets.rain)
  c2.load('A')
  fly(c2, dest)
  c2.unload('A', dest.x, dest.z)
  delete c2.state.cargo.B
  c2.state.cargo.C = { spec: { id: 'C', job: 'freight', kind: 'box', kg: 20, label: 'Stray', m3: 0.05 }, at: 'pad', x: home.x, z: home.z }
  expect(c2.weatherDecision('freight', 'return', park())).toBe(false)

  const c2id = setup(presets.rain)
  c2id.load('A')
  fly(c2id, home)
  c2id.state.cargo.B = { ...c2id.state.cargo.B, spec: { ...c2id.state.cargo.B.spec, id: 'wrong-id' } }
  expect(c2id.weatherDecision('freight', 'return', park())).toBe(false)

  const c2b = setup(presets.rain)
  c2b.state.cargo.B = { ...c2b.state.cargo.B, at: 'delivered', spec: { ...c2b.state.cargo.B.spec, job: 'other-job' } }
  c2b.load('A')
  fly(c2b, dest)
  c2b.unload('A', dest.x, dest.z)
  expect(c2b.state.active).toHaveLength(1)
  expect(c2b.state.history).toHaveLength(0)

  const stray = setup(presets.rain)
  stray.state.cargo.STRAY = { spec: { id: 'STRAY', job: 'freight', kind: 'box', kg: 20, label: 'Stray', m3: 0.05 }, at: 'delivered', x: dest.x, z: dest.z }
  const migratedStray = migrate(JSON.parse(JSON.stringify(stray.state)), 1997)
  expect(migratedStray.active[0].flewFreight).toBeUndefined()

  // Flying with only a stray cargo record aboard must NOT grant flewFreight on untouched manifest items.
  const strayFlight = setup(presets.rain)
  strayFlight.state.cargo.STRAY = { spec: { id: 'STRAY', job: 'freight', kind: 'box', kg: 20, label: 'Stray', m3: 0.05 }, at: 'aboard', station: 'rear', secured: true, x: home.x, z: home.z }
  fly(strayFlight, home)
  expect(strayFlight.state.active[0].flewFreight).toBeUndefined()
  expect(strayFlight.weatherDecision('freight', 'return', park())).toBe(false)

  // 3. Hold on a 600-minute window (grace > 240 min) extends giveUpAfter by exactly 120 minutes, not 180.
  const c3 = setup(presets.rain)
  const job = c3.state.active[0].job
  job.deadline = job.posted + 600
  const before = giveUpAfter(job.posted, job.deadline, job.urgent)
  c3.state.minutes = before - 1
  expect(c3.weatherDecision('freight', 'hold', park())).toBe(true)
  expect(giveUpAfter(job.posted, job.deadline, job.urgent, c3.state.active[0].extended)).toBe(before + 120)
  c3.advance(119)
  expect(c3.state.active).toHaveLength(1)
  c3.advance(2)
  expect(c3.state.active).toHaveLength(0)

  // 4. Empty landing + reload must NOT grant flewFreight on untouched freight.
  const empty = setup(presets.rain)
  fly(empty, home)
  const reloadedEmpty = reload(empty)
  expect(reloadedEmpty.weatherDecision('freight', 'return', park())).toBe(false)

  // 5. Legacy save migration restores scenario/story cues with original start time and backfills hold extended.
  const realPlaces = placesFrom(strips)
  const legacy = new Career(realPlaces, freshState(1997), { altitude: flat, story: false })
  legacy.call('pass-antibiotics')
  const pa = legacy.state.active[0]
  const startedAt = pa.accepted
  legacy.state.minutes += 45
  delete legacy.state.frontCue
  pa.extension = 'hold'
  delete pa.extended
  const migrated = migrate(JSON.parse(JSON.stringify(legacy.state)), 1997)
  expect(migrated.frontCue).toMatchObject({ cue: 'storm', start: startedAt })
  expect(migrated.active[0].extended).toBe(120)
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
