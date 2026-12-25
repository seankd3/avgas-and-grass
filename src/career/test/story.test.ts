import { describe, expect, it } from 'vitest'
import { at, day, startMinutes } from '../clock'
import { rates } from '../economy'
import { Career, freshState, type Sample } from '../model'
import { load, migrate, save, saveKey } from '../save'
import { scenarios } from '../scenarios'
import { cast, chapter, chapters, scenes } from '../story'
import { flat, places } from './fixtures'

const roles = cast(places)
const base = places[0]
const make = (seed = 7) => new Career(places, freshState(seed), { altitude: flat })
const sample = (o: Partial<Sample>): Sample => ({
  mode: 'flight', x: base.x, z: base.z, agl: 0, ground: true, speed: 0, crash: '', touchdown: 0, throttle: 0, ...o,
})
const said = (c: Career) => c.events.filter((e) => e.type === 'say').map((e) => (e as { text: string }).text).join(' | ')
// What it costs to keep the doors open for a week without flying: a bonus should cover that.
const week = 7 * (rates.hangarPerDay + rates.insurancePerDay) + rates.notePerWeek + rates.wagesPerWeek
const paid = (c: Career, memo: RegExp) => c.state.ledger.find((e) => memo.test(e.memo))?.amount ?? 0
const flags = (c: Career) => c.state.story.flags
const until = (c: Career, minutes: number) => c.advance(Math.max(0, minutes - c.state.minutes))
const set = (c: Career, ...names: string[]) => names.forEach((n) => c.plot.set(n))

// Fly the way main.ts drives the career: the clock runs while the airplane is in the air.
const where = new WeakMap<Career, { x: number; z: number }>()
function fly(c: Career, to: { x: number; z: number }, o: { minutes?: number; sink?: number } = {}) {
  const from = where.get(c) ?? base
  const steps = Math.round((o.minutes ?? 5) / 0.5)
  for (let i = 0; i < steps; i++) {
    const p = i < 2 ? from : to
    c.advance(0.5)
    c.observe(sample({ ground: false, speed: 40, throttle: 0.8, agl: 100, x: p.x, z: p.z }), 0.5)
  }
  where.set(c, to)
  c.observe(sample({ ground: true, speed: 20, touchdown: o.sink ?? 1, x: to.x, z: to.z }), 0.1)
  for (let i = 0; i < 5; i++) c.observe(sample({ ground: true, speed: 0, x: to.x, z: to.z }), 0.1)
}
// Take a story job off the board or the kneeboard, carry everything, and deliver it.
function haul(c: Career, id: string, o: { sink?: number } = {}) {
  const slip = c.state.board.find((j) => j.scenario === id)
  if (slip) expect(c.accept(slip.id)).toBe(true)
  const a = c.state.active.find((x) => x.job.scenario === id)!
  expect(a).toBeDefined()
  const from = places.find((p) => p.id === a.job.from)!,
    to = places.find((p) => p.id === a.job.to)!
  for (let trip = 0; trip < 6 && c.state.active.includes(a); trip++) {
    if (where.get(c) !== from) fly(c, from)
    const now = a.job.cargo.filter((i) => ['pad', 'ground'].includes(c.state.cargo[i.id]?.at) && c.load(i.id) === true)
    fly(c, to, o)
    for (const i of now) c.unload(i.id, to.x, to.z)
  }
  return a
}

describe('story: the opening week', () => {
  it('skips the engine-start talk when the pilot boards with the engine already running', () => {
    const c = make()
    where.set(c, base)
    c.advance(10)
    c.observe(sample({ mode: 'walk' }), 0.1)
    c.observe(sample({ mode: 'flight', running: true }), 0.1)
    expect(said(c)).not.toMatch(/Mags on both/)
    c.observe(sample({ mode: 'walk' }), 0.1)
    c.observe(sample({ mode: 'flight' }), 0.1)
    expect(said(c)).toMatch(/Mags on both/)
  })

  it('plays the first week end to end from player actions alone', () => {
    const c = make()
    where.set(c, base)
    c.advance(10)
    expect(flags(c).prologue).toBeDefined()
    expect(said(c)).toMatch(/Arne's callsign/)
    // Hank talks the pilot through the walk-around and the start.
    c.observe(sample({ mode: 'walk' }), 0.1)
    c.observe(sample({ mode: 'flight' }), 0.1)
    expect(said(c)).toMatch(/Start at the door/)
    expect(said(c)).toMatch(/Mags on both/)
    expect(flags(c).preflight).toBeDefined()

    // The first work order is pinned on the corkboard, not called on the radio.
    c.advance(30)
    const slip = c.state.board.find((j) => j.scenario === 'first-mail')!
    expect(slip).toBeDefined()
    expect(slip.optional).toBe(false)
    expect(slip.urgent).toBe(false)
    expect(slip.to).toBe(roles.village.id)
    expect(said(c)).toMatch(/pinned the work order/)
    c.events = []
    haul(c, 'first-mail')
    expect(said(c)).toMatch(/Let the tail come up/)
    expect(said(c)).toMatch(/I run the clinic/)
    expect(said(c)).toMatch(/We'll see about you/)
    expect(flags(c)['first-mail:saved']).toBeDefined()
    expect(flags(c)['met-agnes']).toBeDefined()
    expect(c.state.history.at(-1)).toMatchObject({ customer: 'mail', result: 'on time' })
    expect(c.state.memory.at(-1)).toMatchObject({ scenario: 'first-mail', kind: 'story' })

    // Day two: Lloyd's impeller, a storm in the high country, and the turn-back.
    fly(c, base)
    expect(said(c)).toMatch(/Logbook and ledger/)
    until(c, at(2, 7.5))
    c.events = []
    until(c, at(2, 12))
    const job = c.state.active.find((a) => a.job.scenario === 'turn-back')!
    expect(job).toBeDefined()
    expect(said(c)).toMatch(/Impeller cracked/)
    for (const i of job.job.cargo) expect(c.load(i.id)).toBe(true)
    c.events = []
    fly(c, base, { minutes: 8 })
    expect(c.events.some((e) => e.type === 'weather' && e.cue === 'storm')).toBe(true)
    expect(said(c)).toMatch(/turned around short of the mine/)
    expect(said(c)).toMatch(/That was the right call/)
    expect(c.state.active.includes(job)).toBe(false)
    expect(flags(c)['turn-back:stood']).toBeDefined()
    expect(c.state.history.some((h) => h.job === job.job.id)).toBe(false)
    expect(c.state.memory.at(-1)!.text).toMatch(/Turned back short of/)

    // The next morning, in clear weather, Lloyd gets his part and the pilot gets his respect.
    until(c, at(3, 11))
    const again = c.state.active.find((a) => a.job.scenario === 'impeller-again')
    expect(again).toBeDefined()
    c.events = []
    haul(c, 'impeller-again')
    expect(said(c)).toMatch(/We found his airplane in June/)
    expect(flags(c)['lloyd-respects']).toBeDefined()
    expect(flags(c).bank).toBeDefined()
    expect(c.state.memory.some((m) => /First National/.test(m.text))).toBe(true)

    // A week in, Hank and Marge say so, and the random radio calls open up.
    expect(c.plot.allows('overdue-hunters')).toBe(false)
    until(c, at(7, 23))
    expect(flags(c).opening).toBeDefined()
    expect(c.plot.allows('overdue-hunters')).toBe(true)
    expect(c.plot.allows('freeze-up')).toBe(false)
    expect(c.plot.allows('pass-antibiotics')).toBe(false)
  })

  it('remembers a pilot who pushed through the snow', () => {
    const c = make()
    set(c, 'prologue', 'first-mail', 'flown', 'met-royce')
    until(c, at(2, 12))
    const job = c.state.active.find((a) => a.job.scenario === 'turn-back')!
    for (const i of job.job.cargo) c.load(i.id)
    const mine = roles.mine
    fly(c, mine, { minutes: 9 })
    for (const i of job.job.cargo) c.unload(i.id, mine.x, mine.z)
    expect(said(c)).toMatch(/You came through that/)
    expect(flags(c)['pushed-on']).toBeDefined()
    expect(flags(c)['turn-back:saved']).toBeDefined()
    expect(c.state.memory.at(-1)!.text).toMatch(/didn't say a word/)
    c.events = []
    fly(c, base)
    expect(said(c)).toMatch(/headstone/)
    // A later landing at the mine: Lloyd remembers too.
    c.events = []
    fly(c, mine)
    expect(said(c)).toMatch(/flies when the rest won't/)
    // And there's no second try for a part that already arrived.
    until(c, at(4, 12))
    expect(c.state.calls['impeller-again']).toBeUndefined()
  })

  it('lets an untaken story slip lapse and moves the story on', () => {
    const c = make()
    c.advance(40)
    expect(c.state.board.some((j) => j.scenario === 'first-mail')).toBe(true)
    until(c, at(1, 23))
    expect(c.state.board.some((j) => j.scenario === 'first-mail')).toBe(false)
    expect(flags(c)['first-mail:lost']).toBeDefined()
    expect(c.state.memory.at(-1)).toMatchObject({ scenario: 'first-mail', saved: false })
    expect(said(c)).toMatch(/keeping score/)
    until(c, at(2, 12))
    expect(c.state.active.some((a) => a.job.scenario === 'turn-back')).toBe(true)
  })
})

describe('story: prerequisites and scheduling', () => {
  it('calls no chapter before its need is met', () => {
    const c = make()
    c.state.story.flags.prologue = c.state.minutes - 100
    for (const ch of chapters) if (ch.id !== 'first-mail') expect(c.plot.ready(ch.need)).toBe(false)
    expect(c.plot.ready(chapter('first-mail')!.need)).toBe(true)
    // Flags alone aren't enough: the day and the hour have to be right too.
    set(c, 'first-mail')
    expect(c.plot.ready(chapter('turn-back')!.need)).toBe(false)
    expect(c.plot.ready(chapter('turn-back')!.need, at(2, 9))).toBe(true)
    expect(c.plot.ready(chapter('turn-back')!.need, at(2, 13))).toBe(false)
  })
  it('holds a radio chapter while another rescue is on the kneeboard, and sleeps through it', () => {
    const c = make()
    set(c, 'prologue', 'first-mail')
    c.state.minutes = at(2, 7)
    c.call('fish-camp-medevac')
    until(c, at(2, 11.9))
    expect(c.state.active.some((a) => a.job.scenario === 'turn-back')).toBe(false)
    expect(c.plot.next(at(3, 6))).toBeUndefined()
  })
  it("keeps a v1 save's random call scheduled under the old rules quiet through the opening", () => {
    const v1 = JSON.parse(JSON.stringify({ ...freshState(9), version: 1, minutes: at(3, 7), pending: { id: 'overdue-hunters', at: at(3, 9) } }))
    delete v1.story
    const c = new Career(places, migrate(v1, 9), { altitude: flat })
    until(c, at(3, 10))
    expect(c.state.calls['overdue-hunters']).toBeUndefined()
  })
  it('passes over a chapter the world cannot stage, and the story moves on', () => {
    // A world that is all water near the pass: no open ground for a search.
    const c = new Career(places, freshState(7), { altitude: (x, z) => (Math.hypot(x - roles.pass.x, z - roles.pass.z) < 1600 ? 0 : 10) })
    set(c, 'prologue', 'first-mail', 'turn-back', 'clinic-cooler', 'homestead-supply')
    c.state.story.flags.antibiotics = 0
    until(c, at(5, 12))
    expect(flags(c)['royce-hunters:stood']).toBeDefined()
    expect(c.state.calls['royce-hunters']).toBeDefined()
  })
  it('a crash at the base is a crash, not a homecoming', () => {
    const c = make()
    set(c, 'prologue', 'first-mail', 'flown', 'met-royce')
    c.observe(sample({ ground: false, speed: 40, agl: 50 }), 1)
    c.observe(sample({ ground: false, speed: 40, agl: 50 }), 1)
    c.events = []
    c.observe(sample({ crash: 'Wing strike' }), 0.1)
    expect(said(c)).toMatch(/you okay/)
    expect(said(c)).not.toMatch(/Welcome back/)
  })
  it('wakes a sleeping pilot for a night call', () => {
    const c = make()
    set(c, 'prologue', 'first-mail', 'turn-back', 'clinic-cooler', 'royce-hunters', 'homestead-supply', 'opening')
    c.state.minutes = at(6, 18)
    c.rest()
    expect(c.state.minutes).toBeGreaterThanOrEqual(at(6, 19.5))
    expect(c.state.minutes).toBeLessThan(at(6, 20))
    expect(c.state.active.some((a) => a.job.scenario === 'antibiotics')).toBe(true)
  })
  it('is the same story for the same seed', () => {
    const a = make(5),
      b = make(5)
    a.advance(9 * 1440)
    b.advance(9 * 1440)
    expect(a.state.story).toEqual(b.state.story)
    expect(a.state.calls).toEqual(b.state.calls)
  })
  it('can be switched off', () => {
    const c = new Career(places, freshState(3), { altitude: flat, story: false })
    c.advance(3 * 1440)
    expect(c.state.story.flags).toEqual({})
    expect(c.state.board.some((j) => j.scenario)).toBe(false)
  })
  it('gives every chapter, scene and rescue call its own id', () => {
    const ids = [...chapters, ...scenes, ...scenarios].map((x) => x.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('story: Tamarack', () => {
  it('a gentle vaccine run earns trust; a hard one is remembered', () => {
    for (const sink of [1, 4.5]) {
      const c = make()
      set(c, 'prologue', 'first-mail', 'met-agnes', 'flown', 'met-royce')
      until(c, at(3, 8))
      expect(c.state.board.some((j) => j.scenario === 'clinic-cooler')).toBe(true)
      c.events = []
      haul(c, 'clinic-cooler', { sink })
      if (sink < 2) {
        expect(flags(c)['agnes-trusts']).toBeDefined()
        expect(said(c)).toMatch(/Not one vial broke/)
      } else {
        expect(flags(c)['clinic-cooler:damaged']).toBeDefined()
        expect(flags(c)['agnes-trusts']).toBeUndefined()
        expect(said(c)).toMatch(/Land softer/)
      }
    }
  })
  it('medicine at night: Royce hands it over, the village lights the strip, Danny pulls through', () => {
    const c = make()
    set(c, 'prologue', 'first-mail', 'turn-back', 'clinic-cooler', 'flown', 'met-royce', 'royce-hunters', 'homestead-supply', 'opening')
    until(c, at(6, 23))
    const a = c.state.active.find((x) => x.job.scenario === 'antibiotics')!
    expect(a.job.from).toBe(roles.outpost.id)
    expect(said(c)).toMatch(/Nobody sane does/)
    c.events = []
    haul(c, 'antibiotics')
    expect(said(c)).toMatch(/inside your coat/)
    expect(c.events.some((e) => e.type === 'effect' && e.effect === 'flares')).toBe(true)
    expect(flags(c)['antibiotics:saved']).toBeDefined()
    expect(c.state.memory.at(-1)).toMatchObject({ scenario: 'antibiotics', saved: true })
    expect(c.state.memory.at(-1)!.kind).toBeUndefined() // a rescue, counted in the logbook
    expect(c.state.history.at(-1)!.result).toBe('saved')
    c.events = []
    until(c, at(8, 18))
    expect(said(c)).toMatch(/either good or lucky/)
    expect(said(c)).toMatch(/community hall/)
    expect(c.state.memory.some((m) => /community hall/.test(m.text))).toBe(true)
  })
  it('brings Elsie home, and the council keeps the clinic with Spruce Creek', () => {
    const c = make()
    set(c, 'prologue', 'first-mail', 'turn-back', 'clinic-cooler', 'antibiotics', 'antibiotics:saved', 'royce-hunters', 'homestead-supply', 'opening', 'mail-contract', 'royce-down', 'last-light-labor', 'flown', 'met-royce', 'met-agnes')
    c.state.story.flags['seen:danny-better'] = 0
    c.state.story.flags['seen:royce-after-tamarack'] = 0
    until(c, at(21, 14))
    const a = c.state.active.find((x) => x.job.scenario === 'elder-home')
    expect(a).toBeDefined()
    expect(said(c)).toMatch(/asked for you by name/)
    c.events = []
    haul(c, 'elder-home')
    expect(said(c)).toMatch(/I want to look at the country/)
    expect(said(c)).toMatch(/Arne always bounced/)
    const money = c.money
    until(c, at(22, 12))
    expect(flags(c)['clinic-charter']).toBeDefined()
    expect(paid(c, /clinic: winter charter/)).toBeGreaterThan(week)
    expect(c.money).toBeGreaterThan(money) // ahead even though a Monday's bills came with it
  })
})

describe('story: the rival', () => {
  const ready = (c: Career) => set(c, 'prologue', 'first-mail', 'turn-back', 'flown', 'met-royce', 'clinic-cooler', 'homestead-supply')
  it("finds Royce's lost hunters; Royce owes the pilot and says so", () => {
    const c = make()
    ready(c)
    c.state.story.flags['antibiotics'] = 0
    until(c, at(5, 12))
    const a = c.state.active.find((x) => x.job.scenario === 'royce-hunters')!
    expect(a).toBeDefined()
    expect(said(c)).toMatch(/They moved camp/)
    const s = a.job.search!
    expect(s.near).toBe(roles.pass.id)
    fly(c, { x: s.x + 200, z: s.z })
    c.observe(sample({ mode: 'walk', x: s.x + 200, z: s.z, eye: { x: s.x + 2, z: s.z } }), 0.1)
    expect(a.found).toBe(true)
    const [curt, wes] = a.job.cargo
    c.follow(curt.id)
    c.load(curt.id)
    fly(c, base)
    c.unload(curt.id, base.x, base.z)
    fly(c, { x: s.x + 200, z: s.z })
    c.load(wes.id)
    fly(c, base)
    c.unload(wes.id, base.x, base.z)
    expect(said(c)).toMatch(/I put them there/)
    expect(flags(c)['royce-owes']).toBeDefined()
  })
  it('the mail contract follows the record: kept with a bonus, or lost to Royce', () => {
    for (const runs of [5, 1]) {
      const c = make()
      ready(c)
      set(c, 'royce-hunters', 'antibiotics', 'opening')
      c.state.history.push(
        ...Array.from({ length: runs }, () => ({ at: c.state.minutes, job: 'x', title: 'Mail', customer: 'mail' as const, place: 'x', delta: 4, result: 'on time' as const, pay: 1 })),
      )
      until(c, at(15, 12))
      expect(flags(c)['mail-contract']).toBeDefined()
      if (runs > 4) {
        expect(flags(c)['mail-kept']).toBeDefined()
        expect(paid(c, /route contract renewal/)).toBeGreaterThan(week)
      } else {
        expect(flags(c)['mail-lost']).toBeDefined()
        expect(said(c)).toMatch(/Business is business/)
      }
    }
  })
  it("homes in on Royce's ELT; he calls from the hospital; the season ends with his name on the note", () => {
    const c = make()
    ready(c)
    set(c, 'royce-hunters', 'royce-hunters:saved', 'royce-owes', 'antibiotics', 'opening', 'mail-contract', 'mail-lost')
    until(c, at(16, 15))
    const a = c.state.active.find((x) => x.job.scenario === 'royce-down')!
    expect(a).toBeDefined()
    expect(a.job.search!.elt).toBe(true)
    expect(said(c)).toMatch(/whose mail he flies/)
    expect(said(c)).toMatch(/He'd come for you/)
    const s = a.job.search!
    fly(c, { x: s.x + 150, z: s.z })
    c.observe(sample({ mode: 'walk', x: s.x + 150, z: s.z, eye: { x: s.x + 1, z: s.z + 1 } }), 0.1)
    expect(said(c)).toMatch(/glad to see you/)
    c.follow(a.job.cargo[0].id)
    c.load(a.job.cargo[0].id)
    fly(c, base)
    c.unload(a.job.cargo[0].id, base.x, base.z)
    expect(flags(c)['royce-down:saved']).toBeDefined()
    until(c, at(18, 12))
    expect(flags(c)['royce-friend']).toBeDefined()
    // Freeze-up comes and goes with the account short: Royce co-signs.
    set(c, 'winter-outfit')
    c.pay(-c.money, 'Test: empty the account')
    c.events = []
    until(c, at(19, 18))
    expect(flags(c)['season-one']).toBeDefined()
    expect(said(c)).toMatch(/co-signed your note/)
    expect(c.plot.allows('freeze-up')).toBe(true)
  })
  it('ends the season on the account when it is in the black, and on Hank when nobody else can', () => {
    for (const [money, line] of [[9000, /we made it/], [0, /boat and his shop tools/]] as const) {
      const c = make()
      ready(c)
      set(c, 'opening', 'winter-outfit')
      c.pay(money - c.money, 'Test')
      until(c, at(2, 18))
      expect(said(c)).toMatch(line)
      expect(flags(c)['season-one']).toBeDefined()
    }
  })
})

describe('story: Last Light', () => {
  it('a night medevac by lantern light, and a baby named for Marge', () => {
    const c = make()
    set(c, 'prologue', 'first-mail', 'turn-back', 'clinic-cooler', 'antibiotics', 'royce-hunters', 'homestead-supply', 'opening', 'mail-contract', 'flown', 'met-royce')
    until(c, at(18, 20.4))
    expect(c.state.calls['last-light-labor']).toBeUndefined()
    // It calls inside the night window, as soon as no other rescue is on the kneeboard.
    while (!c.state.calls['last-light-labor'] && c.state.minutes < at(19, 1.5)) c.advance(10)
    const a = c.state.active.find((x) => x.job.scenario === 'last-light-labor')!
    expect(a).toBeDefined()
    expect(c.events.some((e) => e.type === 'effect' && e.effect === 'lanterns')).toBe(true)
    expect(said(c)).toMatch(/like Christmas/)
    c.events = []
    haul(c, 'last-light-labor')
    expect(said(c)).toMatch(/stay with the girl/)
    expect(said(c)).toMatch(/Don't hit anything/)
    until(c, at(20, 19))
    expect(said(c)).toMatch(/They named her Margaret/)
  })
})

describe('story: freeze-up', () => {
  it("Elmer's outfit goes in over several trips, one acknowledgement each, before the front", () => {
    const c = make()
    set(c, 'prologue', 'first-mail', 'turn-back', 'opening', 'clinic-cooler', 'antibiotics', 'royce-hunters', 'homestead-supply', 'mail-contract', 'royce-down', 'last-light-labor', 'elder-home', 'flown', 'met-royce')
    until(c, at(27, 10))
    const a = c.state.active.find((x) => x.job.scenario === 'winter-outfit')!
    expect(a).toBeDefined()
    expect(a.job.to).toBe(roles.beach.id)
    expect(said(c)).toMatch(/cannery radio/)
    c.events = []
    const to = places.find((p) => p.id === a.job.to)!
    let trips = 0
    for (; trips < 8 && c.state.active.includes(a); trips++) {
      fly(c, base)
      const now = a.job.cargo.filter((i) => c.state.cargo[i.id]?.at === 'pad' && c.load(i.id) === true)
      fly(c, to)
      for (const i of now) c.unload(i.id, to.x, to.z)
    }
    expect(trips).toBeGreaterThan(1)
    const acks = c.events.filter((e) => e.type === 'say' && /another load/.test(e.text)).length
    expect(acks).toBeGreaterThanOrEqual(trips - 1)
    expect(acks).toBeLessThanOrEqual(trips)
    expect(flags(c)['winter-outfit:saved']).toBeDefined()
    expect(c.plot.allows('freeze-up')).toBe(false) // Elmer's random call waits for the season to end
  })
})

describe('story: saves', () => {
  class Store {
    data = new Map<string, string>()
    get length() {
      return this.data.size
    }
    key(i: number) {
      return [...this.data.keys()][i] ?? null
    }
    getItem(k: string) {
      return this.data.get(k) ?? null
    }
    setItem(k: string, v: string) {
      this.data.set(k, v)
    }
    removeItem(k: string) {
      this.data.delete(k)
    }
  }
  it('migrates a version 1 career under way: the story starts today, nothing else changes', () => {
    const c = make(4)
    c.advance(5 * 1440)
    const v1 = JSON.parse(JSON.stringify({ ...c.state, version: 1 }))
    delete v1.story
    const s = migrate(v1, 4)
    expect(s.version).toBe(3)
    expect(s.story).toEqual({ began: v1.minutes, flags: {} })
    const { story: _s, version: _v, ...rest } = s
    const { version: _v1, ...old } = v1
    expect(rest).toEqual(old)
    // The opening week plays from the day the save is loaded.
    const back = new Career(places, s, { altitude: flat })
    expect(back.plot.day()).toBe(0)
    back.advance(10)
    expect(back.state.story.flags.prologue).toBeDefined()
  })
  it('round-trips story flags and a story slip through storage', () => {
    const store = new Store()
    const c = make(6)
    c.advance(40)
    save(store, c.state)
    const back = load(store, 1)
    expect(back.note).toBe('loaded')
    expect(back.state.story).toEqual(c.state.story)
    expect(back.state.board.find((j) => j.scenario === 'first-mail')).toBeDefined()
    expect(JSON.parse(store.getItem(saveKey)!).version).toBe(3)
  })
  it('loads a version 1 save from storage and still imports pre-career best times', () => {
    const store = new Store()
    const v1 = { ...JSON.parse(JSON.stringify(freshState(2))), version: 1, minutes: at(4, 9) }
    delete v1.story
    store.setItem(saveKey, JSON.stringify(v1))
    expect(load(store, 2).state.story.began).toBe(at(4, 9))
    const old = new Store()
    old.setItem('gg-time-0-false', '75')
    const imported = load(old, 3).state
    expect(imported.story.began).toBe(startMinutes)
    expect(imported.log).toHaveLength(1)
    expect(day(imported.story.began)).toBe(1)
  })
})
