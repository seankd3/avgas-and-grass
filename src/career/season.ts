// A pilot with no hands: flies a career through the same model the game runs, using only what a
// player can do, and reports how the money went. For balancing pay against costs
// (tools/season.mjs, test/season.test.ts); the game never loads it.
import { at, dark, day as dayOf, hour, startDay } from './clock'
import { minimumCeilingFt, rates, squawks, workOrder, type Condition } from './economy'
import { cub } from './loadsheet'
import { tripCapacity, type Job, type Kind } from './missions'
import { Career, freshState, type Active, type Sample } from './model'
import { distance, type Place } from './places'
import { mix, rng } from './rng'

export interface Style {
  name: string
  careful: boolean // waits for weather and daylight, keeps the airplane up, takes work that fits the day
  load: number // share of a sensible load taken aboard at once
  sink: [mean: number, spread: number] // m/s at touchdown
  mishap: number // chance a landing ends in a wreck, on a good day
  foul: number // the same below the slip's weather minima or in the dark
  jobsADay: number
}
// The sink rates and accident odds are guesses at how people fly, not measurements. The odds are for a
// sound airplane: `strain` raises them for one that has been let go.
export const styles: Style[] = [
  { name: 'careful', careful: true, load: 1, sink: [1.3, 0.4], mishap: 0, foul: 0, jobsADay: 3 },
  { name: 'learning', careful: true, load: 1, sink: [1.7, 0.7], mishap: 0.002, foul: 0.01, jobsADay: 3 },
  { name: 'careless', careful: false, load: 1.35, sink: [2.0, 0.7], mishap: 0.0015, foul: 0.006, jobsADay: 4 },
]

export interface Season {
  style: string
  seed: number
  days: number
  end: number // dollars at the close
  owed: number // the shop work put off, at Hank's price: money not lost yet, only not paid
  worth: number // end less owed
  lowest: number
  redDays: number
  broke: boolean // deeper in the hole than the bank's $5,000 line
  crashes: number
  flown: number // real hours at the controls
  jobs: Partial<Record<Kind, number>> // delivered
  results: Record<string, number>
  earned: number
  insured: number // repairs the hull policy paid, also counted in `spent`
  spent: Record<string, number>
}
export const creditLine = 5000

// How much likelier a wreck is in a worn airplane: up to twice on parts about to fail, and half again
// for every hundred hours past the inspection that would have found them. Also a guess.
function strain(c: Condition) {
  const overdue = Math.max(0, c.sinceInspection - 100) / 200
  return 1 + (1 - Math.min(c.airframe, c.gear, c.tires, c.prop)) + Math.min(1, overdue)
}

const gameMinutes = 6 // of the clock for each real minute, as in career/index.ts
const cruise = rates.cruiseKmh / 3.6 // m/s
const circuit = 2.5 // real minutes of taxi, climb and pattern on every leg
const legMinutes = (a: Place, b: Place) => (distance(a, b) / cruise / 60 + circuit) * gameMinutes

export function season(places: Place[], altitude: (x: number, z: number) => number, seed: number, style: Style, days = 90): Season {
  const c = new Career(places, freshState(seed), { altitude, story: false })
  const r = rng(mix(seed, 'season', style.name))
  const last = startDay + days
  let here = c.base, crashes = 0, flown = 0, lowest = Infinity, redDays = 0
  const spent: Record<string, number> = {}, jobs: Season['jobs'] = {}
  let earned = 0, insured = 0
  const tried = new Set<string>()
  const now = () => c.state.minutes
  // The ledger is folded as it grows, so read each entry as it is written.
  const books = () => {
    for (const e of c.events) {
      if (e.type === 'job' && e.status === 'delivered') jobs[e.job.kind] = (jobs[e.job.kind] ?? 0) + 1
      if (e.type !== 'money' || !e.amount) continue
      if (/^Hull insurance claim/.test(e.memo)) insured += e.amount
      else if (e.amount > 0) earned += e.amount
      else {
        const what = /^Avgas/.test(e.memo) ? 'fuel' : /^Hank/.test(e.memo) ? 'shop' : /^Salvage/.test(e.memo) ? 'salvage'
          : /^Hangar/.test(e.memo) ? 'hangar and insurance' : /^Wages/.test(e.memo) ? 'wages' : /note/.test(e.memo) ? 'bank note' : 'other'
        spent[what] = (spent[what] ?? 0) - e.amount
      }
    }
    c.events = []
    lowest = Math.min(lowest, c.money)
  }
  const sample = (p: Place, o: Partial<Sample>): Sample => ({
    mode: 'flight', x: p.x, z: p.z, agl: 0, ground: true, speed: 0, crash: '', touchdown: 0, throttle: 0, ...o,
  })
  const foul = (p: Place, j: Pick<Job, 'weather'>) => {
    const w = c.weatherAt(p)
    return w.visibilityM < j.weather.minVisKm * 1000 || w.ceilingM * 3.281 < minimumCeilingFt || Math.hypot(w.windX, w.windZ) * 1.944 > j.weather.maxWindKt
  }

  function fuel(need: number) {
    if (c.state.fuelL > Math.max(need, 45) || here.fuelPrice === null) return
    c.refuel(c.fuelCapacity * 0.75 - c.state.fuelL, here.id)
  }
  // One leg, with the clock, tanks and hours the game would run up. False when it ends in a wreck.
  function fly(to: Place, j: Pick<Job, 'weather'>) {
    const minutes = legMinutes(here, to), hours = minutes / gameMinutes / 60
    const burn = cub.burnLph * 0.85 * hours
    fuel(burn * 2 + 15)
    const tanks = c.state.fuelL
    c.observe(sample(here, { ground: false, speed: 30, throttle: 0.9, agl: 60 }), 0.5)
    c.advance(minutes)
    c.observe(sample(to, { ground: false, speed: 40, throttle: 0.75, agl: 200 }), minutes)
    c.state.fuelL = Math.max(0, tanks - burn) // the wing tanks empty in real time
    flown += hours
    const risk = foul(to, j) || dark(now()) ? style.foul : style.mishap
    here = to
    if (r() < risk * strain(c.state.plane) || tanks < burn) {
      c.observe(sample(to, { crash: 'wrecked', speed: 20, touchdown: 6 }), 0.1)
      crashes++
      here = c.base
      c.resetFlight()
      c.observe(sample(here, {}), 0)
      return false
    }
    const sink = Math.max(0.4, style.sink[0] + style.sink[1] * (r() + r() + r() - 1.5) * 1.6)
    c.observe(sample(to, { speed: 20, touchdown: sink }), 0.1)
    for (let i = 0; i < 4; i++) c.observe(sample(to, {}), 0.2)
    return true
  }
  // Wait out weather or night, if the style does. False when the day is done.
  function wait(to: Place, j: Pick<Job, 'weather'>, until: number) {
    while (style.careful && (foul(here, j) || foul(to, j) || dark(now()) || dark(now() + legMinutes(here, to)))) {
      if (now() + 30 > until || hour(now()) > 20) return false
      c.advance(30)
    }
    return true
  }
  function work(a: Active) {
    const open = () => c.state.active.includes(a)
    for (let leg = 0; leg < 16 && open(); leg++) {
      const items = c.cargoOf(a.job.id)
      let kg = items.reduce((t, i) => t + (i.at === 'aboard' ? i.spec.kg : 0), 0)
      const limit = tripCapacity(here, c.kit) * style.load
      for (const i of items) {
        if (!['pad', 'ground'].includes(i.at) || distance(i, here) > here.length + 100) continue
        if (kg && kg + i.spec.kg > limit) continue
        if (c.load(i.spec.id) !== true) continue
        kg += i.spec.kg
        c.advance(3)
      }
      const aboard = items.some((i) => i.at === 'aboard')
      const waiting = items.find((i) => ['pad', 'ground'].includes(i.at))
      const to = aboard ? c.place(a.job.to)! : waiting && places.reduce((x, y) => (distance(y, waiting) < distance(x, waiting) ? y : x))
      if (!to || to === here && !aboard) return
      if (to !== here) {
        if (!wait(to, a.job, a.job.deadline)) return
        if (!open() || !fly(to, a.job)) return
      }
      for (const i of items) {
        if (i.at !== 'aboard' || (i.spec.drop && i.spec.drop !== here.id)) continue
        c.unload(i.spec.id, here.x, here.z)
        c.advance(3)
      }
    }
  }
  const estimate = (j: Job) =>
    legMinutes(here, c.place(j.from)!) + 2 * j.trips * legMinutes(c.place(j.from)!, c.place(j.to)!) + 6 * j.cargo.length + 30
  function choose() {
    const board = c.state.board.filter((j) => !j.scenario)
    const fit = style.careful
      ? board.filter((j) => now() + estimate(j) < Math.min(j.deadline, at(dayOf(now()), 20)) && !foul(c.place(j.to)!, j) && !foul(c.place(j.from)!, j))
      : board
    return fit.sort((a, b) => (style.careful ? b.pay / estimate(b) - a.pay / estimate(a) : b.pay - a.pay))[0]
  }
  function home() {
    const any = { weather: { maxWindKt: 25, minVisKm: 3 } }
    if (here !== c.base && wait(c.base, any, at(dayOf(now()), 21))) fly(c.base, any)
    if (here !== c.base) return
    c.observe(sample(here, {}), 0)
    for (const w of squawks(c.state.plane)) {
      // Nobody flies one this broken, whoever is paying.
      const grounded = c.state.claim?.includes(w) || w === 'damage' || Math.min(c.state.plane.prop, c.state.plane.airframe, c.state.plane.gear) < 0.4
      if (grounded || (style.careful && (w !== 'overhaul' || c.money > 0))) c.repair(w)
    }
  }

  while (dayOf(now()) < last) {
    const today = dayOf(now())
    if (hour(now()) < 7) c.advance((7 - hour(now())) * 60)
    for (let n = 0; n < style.jobsADay && dayOf(now()) === today && hour(now()) < 18; n++) {
      // People left in the bush come first.
      const due = c.state.active.find((a) => !a.job.scenario && now() >= (a.job.available ?? 0) && !tried.has(a.job.id + today))
      if (due) {
        tried.add(due.job.id + today)
        work(due)
        continue
      }
      const j = choose()
      if (!j || c.accept(j.id) !== true) {
        if (style.careful && hour(now()) < 15) {
          c.advance(60)
          n--
          continue
        }
        break
      }
      work(c.activeJob(j.id)!)
      books()
    }
    home()
    books()
    if (c.money < 0) redDays++
    while (dayOf(now()) === today) c.advance(at(today + 1, 6) - now())
    books()
  }
  const results: Season['results'] = {}
  for (const h of c.state.history) results[h.result] = (results[h.result] ?? 0) + 1
  const owed = squawks(c.state.plane).reduce((t, w) => t + (c.state.claim?.includes(w) ? 0 : workOrder(c.state.plane, w).cost), 0)
  for (const k in spent) spent[k] = Math.round(spent[k])
  return {
    style: style.name, seed, days, end: Math.round(c.money), owed, worth: Math.round(c.money) - owed, lowest: Math.round(lowest), redDays, broke: lowest < -creditLine,
    crashes, flown: Math.round(flown * 10) / 10, jobs, results, earned: Math.round(earned), insured: Math.round(insured), spent,
  }
}
