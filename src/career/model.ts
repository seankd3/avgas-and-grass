// The career itself: clock, money, jobs, cargo, logbook, the airplane's condition and what the
// world remembers. No three.js here, so it runs in tests and on the server alike. The 3D layer
// feeds it samples and player actions and turns its events into props, paper and radio.
import type { Kill } from '../wildlife/kills'
import { callsign, cast, customers, shortCall, type CustomerId, type SpeakerId } from './cast'
import { at, dark, day as dayOf, hour, spokenTime, startMinutes } from './clock'
import {
  balance, compact, crashDamage, delivered as freshPlane, drumDose, equipment, isService, service, giveUpAfter, landingWear, openingBalance,
  holdMinutes, hullClaim, minimumCeilingFt, returnPay, outcomeDelta, rates, reputation, repaired, salvage, settle, standing, trust, upgrades, workOrder,
  type Condition, type Entry, type Outcome, type Upgrade, type Work,
} from './economy'
import { cub, loadSheet, moveStowed, stationFor, type Station, type Stowed } from './loadsheet'
import { generateBoard, returnLeg, valleyRun, type CargoSpec, type Context, type Job } from './missions'
import { beside, distance, placeAt, stripDistance, type Place } from './places'
import { freshStory, Plot, type StoryState } from './plot'
import { mix, rng } from './rng'
import { instantiate, routineBeats, scenario as rescue, scenarios, scheduled, type Beat, type Effect, type From, type Trigger } from './scenarios'
import { chapter } from './story'
import { fieldMinutes, fieldRepair, fieldWork, intact, type FieldWork } from '../sim/damage'
import { contaminate, healthy, readWear } from '../systems/maintenance'
import type { Conditions } from '../weather/atmosphere'
import { frontConditions, sampleFront, type FrontCue, type Station as WeatherStation } from '../weather/fronts'
import { weatherReport, type Weather } from './chatter'
import type { CustomStrip, PlacedBuild } from '../build/state'

// A scenario or a story chapter: both are built and played the same way.
export const scenario = (id: string | undefined) => rescue(id) ?? chapter(id)

export type Where = 'waiting' | 'pad' | 'aboard' | 'ground' | 'following' | 'delivered' | 'lost'
export interface Cargo {
  /** A prefabricated workshop kit travels with the freight, independent of the drawing library. */
  drive?: import('../build/power').Drive
  condition?: import('../build/state').PackedCondition
  drawing?: import('../engineering').AssemblyDocument
  spec: CargoSpec
  at: Where
  x: number
  z: number
  station?: Station
  secured?: boolean
  shifted?: boolean
}
export interface Active {
  job: Job
  accepted: number
  engaged: boolean
  found: boolean
  fired: string[]
  damage: number
  tookOff: number | null
  paid: number
  extension?: 'hold' | 'diversion'
  extended?: number
  flewFreight?: boolean
  unloaded?: number // game minute of the last 'unloaded' line, so a trip's load gets one
}
export interface Flight {
  from: string | null
  out: number
  air: number
  landings: number
  last: string | null
}
export interface LogEntry {
  out: number
  from: string
  to: string
  air: number // minutes
  landings: number
  remarks: string
}
export interface Memory {
  at: number
  scenario: string
  saved: boolean
  text: string
  place: string
  kind?: 'story' | 'freight' // rescues leave it out
}
export interface Result extends Outcome {
  at: number
  job: string
  title: string
  extension?: Active['extension']
  partial?: { delivered: number; total: number }
  result: 'on time' | 'late' | 'failed' | 'abandoned' | 'saved' | 'weather return'
  pay: number
}
export interface CareerState {
  version: 3
  stamp?: string // names the stored save this career came from (./save)
  world?: string // the survey its positions were taken on (src/build/extent)
  parked?: unknown // the airplane, pilot and air as they were left (src/main, snapshot)
  strandedStrips?: CustomStrip[] // staked where the land no longer allows a strip (./resurvey)
  seed: number
  discoveries?: string[]
  /** Animals the pilot has killed (src/wildlife/kills). Older saves have none. */
  kills?: Kill[]
  frontCue?: FrontCue
  minutes: number
  ledger: Entry[]
  history: Result[]
  board: Job[]
  boardDay: number
  active: Active[]
  cargo: Record<string, Cargo>
  log: LogEntry[]
  memory: Memory[]
  plane: Condition
  claim?: Work[] // accident repairs the hull policy still covers
  upgrades: Upgrade[]
  fuelL: number // the career's own tank gauge, used only when the flight model has no fuel
  serial: number
  flight: Flight | null
  calls: Record<string, number> // scenario id → day it last called
  pending: { id: string; at: number } | null
  story: StoryState
  // What the pilot has built in the field and the strips they have staked (src/build).
  shopFloor?: import('../build/power').Floor
  outfitSerial?: number
  builds: PlacedBuild[]
  customStrips: CustomStrip[]
  /** Marks left on the ground (src/fx/tracks). */
  tracks?: import('../fx/tracks/store').Saved
  /** Trees the airplane has broken (src/trees/broken). */
  brokenTrees?: number[][]
}

export type Transmitter = { x: number; z: number } | 'sky' | 'person'
export type CareerEvent =
  | { type: 'say'; speaker: SpeakerId; text: string; from: Transmitter; urgent: boolean }
  | { type: 'spawn'; cargo: Cargo }
  | { type: 'remove'; id: string }
  | { type: 'moved'; cargo: Cargo }
  | { type: 'site'; job: Job; on: boolean }
  | { type: 'effect'; effect: Effect; job: Job }
  | { type: 'weather'; cue: 'storm' | 'freeze'; inMinutes: number }
  | { type: 'money'; amount: number; memo: string }
  | { type: 'job'; job: Job; status: 'accepted' | 'delivered' | 'failed' | 'abandoned' | 'called' | 'found' | 'hold' | 'diversion' | 'weather return' }
  | { type: 'flight'; what: 'takeoff' | 'landed' | 'stopped' | 'crash'; place: string | null; sink?: number }
  | { type: 'board' }
  | { type: 'fuel-out' }
  | { type: 'story'; id: string } // a story scene played or a chapter ended

export interface Sample {
  mode: 'home' | 'flight' | 'walk'
  running?: boolean // the engine is turning
  x: number
  z: number
  agl: number
  ground: boolean
  speed: number
  groundSpeed?: number
  crash: string
  touchdown: number // vertical speed at the last touchdown, m/s
  throttle: number
  eye?: { x: number; z: number }
}

export function freshState(seed: number): CareerState {
  return {
    version: 3,
    seed: seed >>> 0,
    minutes: startMinutes,
    ledger: [{ at: startMinutes, amount: openingBalance, memo: 'Opening balance, First National line of credit' }],
    history: [],
    board: [],
    boardDay: -1,
    active: [],
    cargo: {},
    log: [],
    memory: [],
    plane: { ...freshPlane, damage: intact(), wear: healthy() },
    upgrades: [],
    fuelL: 90,
    serial: 412,
    flight: null,
    calls: {},
    pending: null,
    story: freshStory(startMinutes),
    builds: [],
    customStrips: [],
  }
}

export interface Options {
  altitude: (x: number, z: number) => number
  crowd?: (x: number, z: number, r: number) => number
  // Where the n-th load waits at a place. The 3D layer may supply its own layout.
  pad?: (place: Place, n: number) => { x: number; z: number }
  fixedWeather?: () => Conditions | undefined
  temperatureBias?: () => number
  /** How far the wind has carried the clouds the pilot is flying among. */
  cloudDrift?: () => { x: number; z: number }
  weather?: () => Weather // for story scenes that wait on the weather
  story?: boolean // run the story (default true)
}
type ParkedPlane = Pick<Sample, 'ground' | 'groundSpeed' | 'speed' | 'x' | 'z' | 'crash'>
const ordinaryFreight = (job: Job) => !job.scenario && !job.circuit && !job.search && !job.cargo.some(c => c.passenger)
export const dispatch = {
  denied: 'Unable. Check the work order and weather.',
  return: 'Freight returned. Good call.',
  hold: 'Weather hold approved. Two extra hours.',
  diversion: 'Diversion approved. Two extra hours.',
}
const deliverRadius = 80
const findRadius = 10
const maxActive = 3

export function cargoForSpec(cargo: Record<string, Cargo>, jobId: string, specId: string): Cargo | undefined {
  const c = cargo[specId]
  return c && c.spec?.id === specId && c.spec?.job === jobId ? c : undefined
}
export function deliveredCount(cargo: Record<string, Cargo>, job: Job): number {
  let done = 0
  for (const spec of job.cargo) if (cargoForSpec(cargo, job.id, spec.id)?.at === 'delivered') done++
  return done
}

export class Career {
  events: CareerEvent[] = []
  readonly base: Place
  readonly plot: Plot
  private air = 0
  private still = 0
  private crashed = false
  private flying = false
  private airborneFreight = new Set<string>()
  private atShop = true

  constructor(
    readonly places: Place[],
    public state: CareerState,
    private opts: Options,
  ) {
    this.base = places.find((p) => p.home) ?? places[0]
    this.plot = new Plot(this, opts.story ?? true, opts.weather)
  }

  // Derived figures.
  get money() {
    return balance(this.state.ledger)
  }
  get kit() {
    return equipment(this.state.upgrades)
  }
  get standing() {
    return standing(this.state.history)
  }
  reputation(c: CustomerId) {
    return reputation(this.state.history, c)
  }
  trust(place: string) {
    return trust(this.state.history, place)
  }
  get hours() {
    return this.state.log.reduce((t, e) => t + e.air, 0) / 60
  }
  get landings() {
    return this.state.log.reduce((t, e) => t + e.landings, 0)
  }
  place(id: string) {
    return this.places.find((p) => p.id === id)
  }
  stowed(): Stowed[] {
    return Object.values(this.state.cargo)
      .filter((c) => c.at === 'aboard')
      .map((c) => ({
        id: c.spec.id, kg: c.spec.kg, m3: c.spec.m3, passenger: c.spec.passenger, hazmat: c.spec.hazmat,
        station: c.station!, secured: c.secured ?? true, shifted: c.shifted,
      }))
  }
  sheet(fuelL = this.state.fuelL) {
    return loadSheet(this.stowed(), fuelL, this.kit)
  }
  cargoOf(job: string) {
    const a = this.activeJob(job)
    if (!a) return Object.values(this.state.cargo).filter((c) => c.spec?.job === job)
    const list: Cargo[] = []
    for (const spec of a.job.cargo) {
      const c = cargoForSpec(this.state.cargo, a.job.id, spec.id)
      if (c) list.push(c)
    }
    return list
  }
  activeJob(id: string) {
    return this.state.active.find((a) => a.job.id === id)
  }
  // The strip the work in hand sends the pilot to next, for the GPS and the chart: where a load
  // aboard is going, then the strip a search is described from, then where a load waits. The
  // strip the airplane is on (x, z) is skipped, so a load waiting here points nowhere until it is aboard.
  leg(x?: number, z?: number): Place | undefined {
    const here = x === undefined || z === undefined ? undefined : placeAt(this.places, x, z)
    const ways = (a: Active) => {
      const items = this.cargoOf(a.job.id)
      // Ordered circuit deliveries must deliver the current leg's shipment before the next stop.
      if (a.job.circuit) {
        const next = items.find((c) => c.at !== 'delivered' && (!c.spec.drop || c.spec.drop === a.job.to))
        if (next) {
          if (next.at === 'aboard') return { rank: 0, to: a.job.to }
          if (['pad', 'ground', 'following'].includes(next.at))
            return { rank: 2, to: placeAt(this.places, next.x, next.z)?.id ?? a.job.from }
        }
      }
      if (items.some((c) => c.at === 'aboard')) return { rank: 0, to: a.job.to }
      if (a.job.search) return a.found ? undefined : { rank: 1, to: a.job.search.near }
      const waiting = items.find((c) => ['pad', 'ground', 'following'].includes(c.at))
      if (waiting) return { rank: 2, to: placeAt(this.places, waiting.x, waiting.z)?.id ?? a.job.from }
      return undefined
    }
    return this.state.active
      .map(ways)
      .filter((w) => !!w && w.to !== here?.id)
      .sort((a, b) => a!.rank - b!.rank)
      .map((w) => this.place(w!.to))
      .find((p) => !!p)
  }

  // Ledger.
  // Money the story pays out: a contract renewed, a retainer.
  pay(amount: number, memo: string) {
    this.charge(amount, memo)
  }
  private charge(amount: number, memo: string, recordZero = false) {
    if (!amount && !recordZero) return
    const entry = { at: this.state.minutes, amount: Math.round(amount * 100) / 100, memo }
    this.state.ledger = compact([...this.state.ledger, entry])
    this.events.push({ type: 'money', amount: entry.amount, memo })
  }

  // The clock runs in game minutes. Large jumps (sleep, repairs) step through in order.
  advance(minutes: number, weather = 1) {
    let left = Math.max(0, minutes)
    while (left > 0) {
      const step = Math.min(left, 10)
      left -= step
      const before = this.state.minutes
      this.state.minutes += step
      if (this.state.frontCue && this.state.minutes >= this.state.frontCue.until) delete this.state.frontCue
      if (dayOf(before) !== dayOf(this.state.minutes)) this.overnight()
      if (this.state.boardDay < dayOf(this.state.minutes) && hour(this.state.minutes) >= 6) this.morning(weather)
      this.timers()
    }
  }
  // Wrecks in the last ninety days, which is as long as an underwriter remembers.
  private get accidents() {
    const today = dayOf(this.state.minutes)
    return this.state.log.filter((e) => e.remarks.startsWith('ACCIDENT') && today - dayOf(e.out) < 90).length
  }
  private overnight() {
    const today = dayOf(this.state.minutes)
    this.charge(-(rates.hangarPerDay + rates.insurancePerDay * (1 + rates.accidentSurcharge * this.accidents)), 'Hangar rent & hull insurance')
    if (today % 7 === 1) {
      this.charge(-rates.notePerWeek, 'First National: hangar note')
      this.charge(-rates.wagesPerWeek, 'Wages: Marge')
    }
    if (this.money < 0) this.charge(this.money * rates.overdraftPerDay, 'Interest on the line of credit')
  }
  private morning(weather: number) {
    const today = dayOf(this.state.minutes)
    this.state.boardDay = today
    const kept = this.state.board.filter((j) => j.scenario && j.deadline > this.state.minutes)
    this.state.board = [...generateBoard(this.places, today, this.context(weather)), ...kept]
    const circuit = valleyRun(this.places, today, this.state.serial + this.state.board.length)
    if (circuit && !this.state.active.some(a => a.job.circuit)) this.state.board.push(circuit)
    this.state.serial += this.state.board.length
    this.events.push({ type: 'board' })
    this.state.pending = this.nextCall(today)
  }
  context(weather = 1): Context {
    return { seed: this.state.seed, serial: this.state.serial, standing: this.standing, reputation: (c) => this.reputation(c), kit: this.kit, weather }
  }
  // Which scenario calls today, if any: the earliest that rolls in, is eligible and is off cooldown.
  nextCall(today: number) {
    let best: { id: string; at: number } | null = null
    for (const s of scenarios) {
      if (this.standing < s.minStanding || !this.plot.allows(s.id)) continue
      const last = this.state.calls[s.id]
      if (last !== undefined && today - last < s.cooldownDays) continue
      const t = scheduled(s, rng(mix(this.state.seed, 'call', today, s.id)), today)
      if (t !== undefined && t > this.state.minutes && (!best || t < best.at)) best = { id: s.id, at: t }
    }
    return best
  }
  private timers() {
    const now = this.state.minutes
    const p = this.state.pending
    if (p && now >= p.at) {
      this.state.pending = null
      if (!this.state.active.some((a) => a.job.scenario) && this.plot.allows(p.id)) this.call(p.id)
    }
    for (const c of Object.values(this.state.cargo)) {
      const job = this.activeJob(c.spec.job)?.job
      if (c.at === 'waiting' && job?.available !== undefined && now >= job.available) {
        c.at = 'pad'
        this.events.push({ type: 'spawn', cargo: c })
      }
    }
    for (const a of [...this.state.active]) {
      const left = a.job.deadline - now
      for (const b of this.beats(a)) {
        const n = b.on.startsWith('remaining:') ? Number(b.on.slice(10)) : NaN
        if (left <= n && left > 0 && (a.engaged || a.job.optional))
          this.fire(a, b.on, Math.min(now, a.job.deadline - n))
      }
      if (now >= giveUpAfter(a.job.posted, a.job.deadline, a.job.urgent, a.extended ?? 0)) this.fail(a, 'Deadline passed')
    }
    this.plot.tick()
  }

  // A scenario's radio call comes in: the job is live at once and the world sets up for it.
  call(id: string) {
    const s = scenario(id)
    if (!s) return
    const now = this.state.minutes
    const built = s.build(rng(mix(this.state.seed, 'build', id, now)), {
      places: this.places,
      base: this.base,
      now,
      altitude: this.opts.altitude,
      crowd: this.opts.crowd,
    })
    if (!built) {
      // A story chapter the world can't stage (no open ground for a search) is passed over, so
      // the story moves on instead of retrying every step.
      if (chapter(id)) {
        this.state.calls[id] = dayOf(now)
        this.plot.resolve(id, 'stood')
      }
      return
    }
    this.state.calls[id] = dayOf(now)
    const job = instantiate(s, built, { places: this.places, base: this.base, now, altitude: this.opts.altitude }, this.state.serial++)
    const story = chapter(id)
    if (story?.post === 'board') {
      // A story work order pinned on the corkboard: taken like any slip, and not a radio call.
      job.optional = false
      job.urgent = false
      this.state.board.push(job)
      this.events.push({ type: 'board' })
      this.fire(this.loose(job), 'call')
      return
    }
    const a = this.take(job)
    this.events.push({ type: 'job', job, status: 'called' })
    this.fire(a, 'call')
  }
  // A job that isn't on the kneeboard, for lines and memories about it.
  private loose(job: Job): Active {
    return { job, accepted: this.state.minutes, engaged: false, found: false, fired: [], damage: 0, tookOff: null, paid: 0 }
  }
  // A story slip ran out on the board without anyone taking it.
  missed(job: Job) {
    this.state.board = this.state.board.filter((j) => j !== job)
    this.events.push({ type: 'board' })
    const a = this.loose(job)
    this.remember(a, false)
    this.plot.resolve(job.scenario, 'lost')
    this.fire(a, 'failed')
  }

  accept(id: string): true | string {
    const job = this.state.board.find((j) => j.id === id)
    if (!job) return 'That slip is gone'
    if (this.state.active.length >= maxActive) return 'Kneeboard is full'
    this.state.board = this.state.board.filter((j) => j !== job)
    this.events.push({ type: 'board' })
    const a = this.take(job)
    a.engaged = true
    this.events.push({ type: 'job', job, status: 'accepted' })
    this.fire(a, 'accepted')
    return true
  }
  private take(job: Job) {
    const a: Active = { job, accepted: this.state.minutes, engaged: false, found: false, fired: [], damage: 0, tookOff: null, paid: 0 }
    this.state.active.push(a)
    const origin = this.place(job.from) ?? this.base
    const waits = !!job.search || (job.available !== undefined && job.available > this.state.minutes)
    job.cargo.forEach((spec, i) => {
      const spot = this.pad(origin, Object.values(this.state.cargo).filter((c) => c.at === 'pad').length + i)
      const c: Cargo = { spec, at: waits ? 'waiting' : 'pad', x: spot.x, z: spot.z }
      this.state.cargo[spec.id] = c
      if (!waits) this.events.push({ type: 'spawn', cargo: c })
    })
    if (job.search) this.events.push({ type: 'site', job, on: true })
    return a
  }
  pad(p: Place, n: number) {
    if (this.opts.pad) return this.opts.pad(p, n)
    return beside(p, 6 + (n % 3) * 1.2, (p.home ? 0.33 : 0.3) * p.length * -1 + Math.floor(n / 3) * 1.4)
  }

  weatherCue(cue: FrontCue['cue'], inMinutes: number, start = this.state.minutes) {
    this.state.frontCue = { cue, start, until: start + Math.max(30, inMinutes) }
    this.events.push({ type: 'weather', cue, inMinutes })
  }
  private cueAt(minutes: number): FrontCue | undefined {
    let cue = this.state.frontCue && minutes < this.state.frontCue.until ? this.state.frontCue : undefined
    if (minutes <= this.state.minutes) return cue
    for (const a of this.state.active) {
      if (!a.engaged && !a.job.optional) continue
      this.beats(a).forEach((b, i) => {
        if (!b.on.startsWith('remaining:')) return
        const effect = b.effects?.find((e): e is FrontCue['cue'] => e === 'storm' || e === 'freeze')
        if (!effect || a.fired.includes(b.on + '#' + i)) return
        const n = Number(b.on.slice(10))
        if (!Number.isFinite(n) || n <= 0) return
        const fireAt = a.job.deadline - n
        if (fireAt < this.state.minutes || fireAt > minutes) return
        if (b.when === 'dark' && !dark(fireAt)) return
        if (b.when === 'light' && dark(fireAt)) return
        if (!this.plot.ready(b.need, fireAt)) return
        const until = fireAt + Math.max(30, Math.max(0, a.job.deadline - fireAt))
        if (minutes < until) cue = { cue: effect, start: fireAt, until }
      })
    }
    return cue
  }
  weatherAt(p: WeatherStation, minutes = this.state.minutes) {
    return sampleFront(
      this.state.seed,
      minutes,
      p.x,
      p.z,
      p.y,
      this.cueAt(minutes),
      this.opts.fixedWeather?.(),
      this.cueAt(minutes + 60),
      this.opts.temperatureBias?.(),
      this.opts.cloudDrift?.(),
    )
  }
  /** The same front over any ground, written into `out`, for drawing the weather still to come. */
  frontOver(x: number, z: number, elevationM: number, out: Conditions) {
    const { seed, minutes, frontCue } = this.state
    return frontConditions(seed, minutes, x, z, elevationM,
      frontCue && minutes < frontCue.until ? frontCue : undefined, this.opts.temperatureBias?.() ?? 0, out)
  }
  resetFlight() {
    this.flying = false
    this.air = 0
    this.airborneFreight.clear()
    for (const a of this.state.active) {
      if (ordinaryFreight(a.job) && this.cargoOf(a.job.id).some((c) => c.at === 'aboard'))
        a.flewFreight = false
    }
  }

  flightService(place: Place, action: 'report' | 'hold' | 'return', plane: ParkedPlane) {
    if (action === 'report') {
      const text = weatherReport(place, this.state.minutes, this.weatherAt.bind(this))
      this.events.push({ type: 'say', speaker: 'fss', text, from: 'sky', urgent: true })
      return
    }
    // In kneeboard order, one eligible consignment per call.
    let text = dispatch.denied
    for (const a of this.state.active) {
      if (a.job.to !== place.id || !this.weatherDecision(a.job.id, action, plane)) continue
      text = action === 'return' ? dispatch.return : dispatch[a.extension!]
      break
    }
    this.events.push({ type: 'say', speaker: 'marge', text, from: 'sky', urgent: true })
  }

  // A pass only affects jobs whose direct track crosses its vicinity.
  private weatherReason(job: Job) {
    const from = this.place(job.from)!, to = this.place(job.to)!
    const dx = to.x - from.x, dz = to.z - from.z
    return this.places.find((p) => {
      if (p !== to) {
        if (p.type !== 'mountain') return false
        const u = ((p.x - from.x) * dx + (p.z - from.z) * dz) / (dx * dx + dz * dz)
        if (u <= 0 || u >= 1 || Math.hypot(p.x - from.x - u * dx, p.z - from.z - u * dz) > 3500) return false
      }
      const w = this.weatherAt(p)
      return w.visibilityM < job.weather.minVisKm * 1000 || w.ceilingM * 3.281 < minimumCeilingFt ||
        Math.hypot(w.windX, w.windZ) * 1.944 > job.weather.maxWindKt || w.trend === 'deteriorating' ||
        w.rain + w.snow > 0.75
    })
  }

  private freightNote(a: Active, place: Place, label: string, remark: string, amount = 0) {
    const { job } = a
    const done = deliveredCount(this.state.cargo, job)
    const text = `${customers[job.customer].name} #${job.serial}: ${remark}. ${done}/${job.cargo.length} delivered.`
    this.state.memory.push({ at: this.state.minutes, scenario: job.id, kind: 'freight', saved: false, place: place.id, text })
    this.charge(amount, `#${job.serial} ${label} · ${done}/${job.cargo.length} delivered`, true)
  }

  private manifestCargo(job: Job): Cargo[] | null {
    const list = this.cargoOf(job.id)
    return list.length === job.cargo.length ? list : null
  }

  // A diversion keeps the real load at the alternate. Only a return to
  // origin can release it, and nothing stranded elsewhere is written off.
  weatherDecision(id: string, action: 'hold' | 'return', plane: ParkedPlane) {
    const a = this.activeJob(id)
    const here = placeAt(this.places, plane.x, plane.z)
    if (!a || !here || !plane.ground || plane.crash || (plane.groundSpeed ?? plane.speed) >= 1) return false
    const { job } = a
    if (!ordinaryFreight(job) || here.id === job.to) return false
    const origin = here.id === job.from
    const items = this.cargoOf(id)
    const hereNow = (c: Cargo) => c.at === 'aboard' ||
      ((c.at === 'ground' || c.at === 'pad') && stripDistance(here, c.x, c.z) < deliverRadius)
    const reason = this.weatherReason(job)
    if (!reason || !items.some(hereNow)) return false
    if (action === 'return') {
      const manifest = this.manifestCargo(job)
      if (
        !origin ||
        !a.flewFreight ||
        a.damage ||
        !manifest ||
        !manifest.every((c) => c.at === 'delivered' || hereNow(c))
      )
        return false
      const done = deliveredCount(this.state.cargo, job)
      const pay = returnPay(job.pay, done, job.cargo.length, job.posted, job.deadline, this.state.minutes)
      this.freightNote(a, here, 'WX return', `Good call returning intact freight. Weather at ${reason.name}`, pay)
      this.record(a, 'weather return', pay, 0, { delivered: done, total: job.cargo.length })
      this.close(a)
      this.events.push({ type: 'job', job, status: 'weather return' })
    } else {
      if (a.extension || (!origin && !a.flewFreight)) return false
      a.extension = origin ? 'hold' : 'diversion'
      job.deadline += holdMinutes
      a.extended = (a.extended ?? 0) + holdMinutes
      this.freightNote(a, here, 'WX ' + a.extension + ' ' + here.name, `Approved ${a.extension} at ${here.name}, +2 hr. Weather at ${reason.name}`)
      this.events.push({ type: 'job', job, status: a.extension })
    }
    return true
  }

  abandon(id: string) {
    const a = this.activeJob(id)
    if (!a) return
    if (ordinaryFreight(a.job) && !a.job.optional)
      this.freightNote(a, this.place(a.job.to)!, 'Abandoned', 'Freight abandoned. We counted on this load')
    this.close(a)
    if (!a.job.optional) this.record(a, 'abandoned', 0, outcomeDelta({ late: false, damage: 0, failed: false, urgent: false, abandoned: true }))
    this.plot.resolve(a.job.scenario, 'lost')
    if (chapter(a.job.scenario)) this.fire(a, 'failed')
    this.events.push({ type: 'job', job: a.job, status: 'abandoned' })
  }

  // A spent crate, a closed job and unassigned freight lost in a crash all leave the physical world.
  removeCargo(id: string) {
    delete this.state.cargo[id]
    this.events.push({ type: 'remove', id })
  }
  // Cargo moves. The physical layer reports these; each returns a reason when it can't happen.
  load(id: string, target?: Station, secured = true): true | string {
    const c = this.state.cargo[id]
    if (!c || !['pad', 'ground', 'following'].includes(c.at)) return 'Not here'
    const station = stationFor(this.stowed(), c.spec, this.kit, target)
    if (!(station in cub.stations)) return station
    c.at = 'aboard'
    c.station = station as Station
    c.secured = !!c.spec.passenger || secured
    c.shifted = false
    this.events.push({ type: 'moved', cargo: c })
    const a = this.activeJob(c.spec.job)
    if (a) {
      a.engaged = true
      this.fire(a, 'loaded')
    }
    return true
  }
  restow(id: string, target: Station): true | string {
    const moved = moveStowed(this.stowed(), id, target, this.kit)
    if (typeof moved === 'string') return moved
    const c = this.state.cargo[id]
    c.station = moved.station
    c.secured = moved.secured
    c.shifted = moved.shifted
    this.events.push({ type: 'moved', cargo: c })
    return true
  }
  // A loose load slides to the aft stop once. Tightening the straps centres it again.
  straps(action: 'secure' | 'shift') {
    let changed = false
    for (const cargo of Object.values(this.state.cargo)) {
      if (cargo.at !== 'aboard' || cargo.spec.passenger || cargo.secured !== false) continue
      if (action === 'shift' && cargo.shifted) continue
      cargo.secured = action === 'secure'
      cargo.shifted = !cargo.secured
      this.events.push({ type: 'moved', cargo })
      changed = true
    }
    return changed
  }
  unload(id: string, x: number, z: number): true | string {
    const c = this.state.cargo[id]
    if (!c || c.at !== 'aboard') return 'Not aboard'
    c.at = 'ground'
    c.station = undefined
    c.secured = c.shifted = undefined
    c.x = x
    c.z = z
    const a = this.activeJob(c.spec.job)
    const to = a && this.place(a.job.to)
    if (a && to && (!c.spec.drop || c.spec.drop === to.id) && stripDistance(to, x, z) < deliverRadius) {
      c.at = 'delivered'
      this.events.push({ type: 'moved', cargo: c })
      this.delivered(a)
    } else this.events.push({ type: 'moved', cargo: c })
    return true
  }
  follow(id: string, on = true) {
    const c = this.state.cargo[id]
    if (!c?.spec.passenger || !['pad', 'ground', 'following'].includes(c.at)) return false
    c.at = on ? 'following' : 'ground'
    this.events.push({ type: 'moved', cargo: c })
    return true
  }
  // Where a walking passenger or a carried item is now.
  moved(id: string, x: number, z: number) {
    const c = this.state.cargo[id]
    if (!c || c.at === 'aboard') return
    c.x = x
    c.z = z
  }

  found(jobId: string) {
    const a = this.activeJob(jobId)
    if (!a?.job.search || a.found) return
    a.found = a.engaged = true
    const s = a.job.search
    this.cargoOf(a.job.id).forEach((c, i) => {
      if (c.at !== 'waiting') return
      c.at = 'ground'
      c.x = s.x + 1.5 * Math.cos(i * 2.1)
      c.z = s.z + 1.5 * Math.sin(i * 2.1)
      this.events.push({ type: 'spawn', cargo: c })
    })
    const fee = Math.round(a.job.pay * 0.4)
    a.paid += fee
    this.charge(fee, customers[a.job.customer].name + ': located ' + (s.what === 'plane' ? 'the downed aircraft' : 'the missing party'))
    this.events.push({ type: 'job', job: a.job, status: 'found' })
    this.fire(a, 'found')
  }

  private delivered(a: Active) {
    const items = this.cargoOf(a.job.id)
    const total = a.job.cargo.length
    const done = deliveredCount(this.state.cargo, a.job)
    const route = a.job.circuit
    if (route && a.job.to !== route.home) {
      if (a.job.to === route.second) {
        const origin = this.place(route.second)!
        const spec: CargoSpec = { id: a.job.id + '-3', job: a.job.id, label: 'Returns', kind: 'crate', kg: 38, m3: 0.16, drop: route.home }
        a.job.cargo.push(spec)
        const cargo: Cargo = { spec, at: 'pad', ...this.pad(origin, items.length) }
        this.state.cargo[spec.id] = cargo
        this.events.push({ type: 'spawn', cargo })
        a.job.from = route.second
        a.job.to = route.home
      } else {
        // Point pickup navigation at where the remaining shipment actually sits.
        const nextItem = items.find((i) => i.at !== 'delivered')
        if (nextItem) {
          a.job.from = nextItem.at === 'aboard'
            ? a.job.to
            : (placeAt(this.places, nextItem.x, nextItem.z)?.id ?? a.job.from)
        }
        a.job.to = route.second
      }
      return
    }
    if (done < total) {
      if (a.job.scenario) {
        const share = Math.round((a.job.pay - a.paid) / (total - done + 1))
        a.paid += share
        this.charge(share, a.job.title + ': ' + done + ' of ' + total + ' delivered')
      }
      if (ordinaryFreight(a.job)) {
        const dest = this.place(a.job.to)!
        this.freightNote(a, dest, dest.name, 'Partial delivery at ' + dest.name)
      }
      this.fire(a, 'unloaded')
      return
    }
    const now = this.state.minutes
    const late = now > a.job.deadline
    if (a.job.scenario) {
      const rest = Math.round((a.job.pay - a.paid) * (1 - a.damage))
      this.charge(rest, a.job.title)
      const story = chapter(a.job.scenario)
      if (story && !story.rescue) this.record(a, late ? 'late' : 'on time', a.paid + rest, outcomeDelta({ late, damage: a.damage, failed: false, urgent: a.job.urgent }))
      else this.record(a, 'saved', a.paid + rest, 10)
      this.remember(a, true)
      this.plot.resolve(a.job.scenario, 'saved', a.damage)
    } else {
      const pay = settle(a.job.pay, a.job.posted, a.job.deadline, now, a.damage, a.job.urgent)
      this.charge(pay, `${customers[a.job.customer].name}: ${a.job.title} WO ${a.job.serial}`)
      this.record(a, late ? 'late' : 'on time', pay, outcomeDelta({ late, damage: a.damage, failed: false, urgent: a.job.urgent }))
      if (a.job.returnDays) {
        const back = returnLeg(a.job, now, this.state.serial++, this.context(), this.places)
        this.take(back).engaged = true
      }
      this.plot.cue('delivered', { place: a.job.to, customer: a.job.customer })
    }
    this.fire(a, 'delivered')
    this.events.push({ type: 'job', job: a.job, status: 'delivered' })
    this.close(a)
  }
  private fail(a: Active, why: string) {
    this.plot.resolve(a.job.scenario, 'lost')
    this.fire(a, 'failed')
    this.close(a)
    if (a.job.scenario) {
      this.remember(a, false)
      if (a.engaged) this.record(a, 'failed', a.paid, -6)
    } else this.record(a, 'failed', 0, outcomeDelta({ late: true, damage: a.damage, failed: true, urgent: a.job.urgent }))
    this.events.push({ type: 'job', job: { ...a.job, notes: [...a.job.notes, why] }, status: 'failed' })
  }
  // A job leaves the kneeboard: its loads go home with the customer.
  private close(a: Active) {
    this.state.active = this.state.active.filter((x) => x !== a)
    for (const [k, c] of Object.entries(this.state.cargo)) {
      if (c.spec?.job !== a.job.id) continue
      this.removeCargo(k)
    }
    if (a.job.search) this.events.push({ type: 'site', job: a.job, on: false })
  }
  private record(a: Active, result: Result['result'], pay: number, delta: number, partial?: Result['partial']) {
    const place = a.job.search?.near ?? (this.place(a.job.from)?.home ? a.job.to : a.job.from)
    const entry: Result = { at: this.state.minutes, job: a.job.id, title: a.job.title, customer: a.job.customer, place, delta, result, pay }
    if (a.extension) entry.extension = a.extension
    if (partial) entry.partial = partial
    this.state.history.push(entry)
    if (this.state.history.length > 400) this.state.history.splice(0, this.state.history.length - 400)
  }
  private remember(a: Active, saved: boolean, stood = false) {
    const s = scenario(a.job.scenario)
    if (!s) return
    const story = chapter(s.id)
    this.state.memory.push({
      at: this.state.minutes,
      scenario: s.id,
      saved,
      text: this.fill(stood ? (s.remember.stood ?? s.remember.lost) : saved ? s.remember.saved : s.remember.lost, a),
      place: a.job.search?.near ?? (this.place(a.job.from)?.home ? a.job.to : a.job.from),
      ...(story && !story.rescue ? { kind: 'story' as const } : {}),
    })
  }
  // Called off without fault: the pilot turned back, and the customer will wait.
  private standDown(a: Active) {
    if (!this.state.active.includes(a)) return
    this.close(a)
    this.remember(a, false, true)
    this.plot.resolve(a.job.scenario, 'stood')
    this.events.push({ type: 'job', job: a.job, status: 'abandoned' })
  }

  // Story beats.
  private beats(a: Active): Beat[] {
    return scenario(a.job.scenario)?.beats ?? routineBeats
  }
  fire(a: Active, trigger: Trigger, at = this.state.minutes) {
    const now = this.state.minutes
    // Partial deliveries get one round of lines per trip, not one per sack.
    if (trigger === 'unloaded' && a.unloaded !== undefined && now - a.unloaded < 5) return
    let stand = false,
      spoke = false
    this.beats(a).forEach((b, i) => {
      if (b.on !== trigger) return
      if (b.when === 'dark' && !dark(at)) return
      if (b.when === 'light' && dark(at)) return
      if (!this.plot.ready(b.need, at)) return
      const key = trigger + '#' + i
      if (trigger !== 'unloaded') {
        if (a.fired.includes(key)) return
        a.fired.push(key)
      }
      for (const [speaker, text, from] of b.say ?? [])
        this.events.push({
          type: 'say', speaker, text: this.fill(text, a), urgent: !!a.job.scenario,
          from: from ? this.transmitter(a, from) : (this.plot.from(speaker) ?? this.transmitter(a, this.home(speaker))),
        })
      for (const effect of b.effects ?? []) {
        this.events.push({ type: 'effect', effect, job: a.job })
        if (effect === 'storm' || effect === 'freeze')
          this.weatherCue(effect, Math.max(0, a.job.deadline - at), at)
      }
      for (const f of b.set ?? []) this.plot.set(f)
      stand ||= !!b.stand
      spoke = true
    })
    if (spoke && trigger === 'unloaded') a.unloaded = now
    if (stand) this.standDown(a)
  }
  private home(speaker: SpeakerId): From {
    return speaker === 'fss' || speaker.startsWith('pilot') ? 'sky' : speaker === 'rescued' ? 'person' : 'base'
  }
  private transmitter(a: Active, from: From): Transmitter {
    if (from === 'sky' || from === 'person') return from
    if (from === 'site' && a.job.search) return { x: a.job.search.x, z: a.job.search.z }
    const p = from === 'to' ? this.place(a.job.to) : from === 'from' ? this.place(a.job.from) : this.base
    return p ? { x: p.x, z: p.z } : { x: this.base.x, z: this.base.z }
  }
  fill(text: string, a: Active) {
    const j = a.job
    const items = this.cargoOf(j.id)
    const passenger = j.cargo.find((c) => c.passenger)
    const origin = this.place(j.from)
    const load = passenger
      ? `${passenger.name} is waiting ${origin?.home ? 'by the hangar' : 'at ' + origin?.name}.`
      : origin?.home
        ? "Freight's on the pad by the office."
        : `The load's waiting at ${origin?.name}.`
    const vars: Record<string, string> = {
      call: callsign,
      short: shortCall,
      to: this.place(j.to)?.name ?? '',
      from: origin?.name ?? '',
      near: (j.search && this.place(j.search.near)?.name) ?? '',
      time: spokenTime(j.deadline),
      customer: customers[j.customer].name,
      title: j.title.toLowerCase(),
      pay: j.pay + ' dollars',
      load,
      left: String(items.filter((c) => c.at !== 'delivered').length),
      ...j.vars,
    }
    return text.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '')
  }

  // Flight recording, wear and the triggers that depend on where the airplane is.
  observe(s: Sample, dtMin: number) {
    const st = this.state
    this.atShop = s.ground && (s.groundSpeed ?? s.speed) < 1 && stripDistance(this.base, s.x, s.z) <= 80
    this.plot.observe(s)
    const ticking = s.running !== undefined ? s.running : s.mode === 'flight' && (s.throttle > 0.02 || s.speed > 1)
    if (ticking) {
      st.plane = { ...st.plane, smoh: st.plane.smoh + dtMin / 60, sinceInspection: st.plane.sinceInspection + dtMin / 60 }
      const burn = (cub.burnLph * (0.3 + 0.7 * s.throttle) * dtMin) / 60
      if (st.fuelL > 0 && st.fuelL - burn <= 0) this.events.push({ type: 'fuel-out' })
      st.fuelL = Math.max(0, st.fuelL - burn)
    }
    if (s.crash) {
      if (!this.crashed) this.crash(s)
      this.crashed = true
      return
    }
    this.crashed = false
    const here = placeAt(this.places, s.x, s.z)
    if (!s.ground) {
      this.air += dtMin
      this.still = 0
      if (st.flight) st.flight.air += dtMin
      if (!this.flying && this.air > 0.25) {
        this.flying = true
        const from = st.flight ? st.flight.last : (placeAt(this.places, s.x, s.z, 200)?.id ?? null)
        st.flight ??= { from, out: st.minutes - this.air, air: this.air, landings: 0, last: from }
        this.events.push({ type: 'flight', what: 'takeoff', place: from })
        for (const a of st.active) {
          a.tookOff ??= st.minutes
          const aboard = this.cargoOf(a.job.id).some((c) => c.at === 'aboard')
          if (aboard && ordinaryFreight(a.job)) this.airborneFreight.add(a.job.id)
          if (aboard || a.job.search || a.engaged) this.fire(a, 'takeoff')
        }
        this.plot.cue('takeoff', { place: from })
      }
      for (const a of st.active) {
        if (a.tookOff !== null) for (const b of this.beats(a)) if (b.on.startsWith('airborne:') && st.minutes - a.tookOff >= Number(b.on.slice(9))) this.fire(a, b.on)
        const target = this.target(a)
        if (!target) continue
        const d = distance(target, s)
        for (const b of this.beats(a))
          if (b.on.startsWith('near:') && d <= Number(b.on.slice(5))) {
            if (a.job.search && d < 1500) a.engaged = true
            this.fire(a, b.on)
          }
      }
      return
    }
    this.air = 0
    if (this.flying) {
      this.flying = false
      const sink = Math.max(0, s.touchdown)
      st.plane = landingWear(st.plane, sink, here ? 'strip' : 'rough')
      if (st.flight) {
        st.flight.landings++
        st.flight.last = here?.id ?? null
      }
      const hurt = (fragile?: boolean) => Math.max(0, fragile ? (sink - 2) / 2.5 : (sink - 2.6) / 5)
      for (const c of Object.values(st.cargo)) {
        if (c.at !== 'aboard') continue
        const a = this.activeJob(c.spec.job)
        if (a) a.damage = Math.min(1, Math.max(a.damage, hurt(c.spec.fragile)))
      }
      for (const id of this.airborneFreight) {
        const a = this.activeJob(id)
        if (a && ordinaryFreight(a.job)) a.flewFreight = true
      }
      this.airborneFreight.clear()
      this.events.push({ type: 'flight', what: 'landed', place: here?.id ?? null, sink })
      for (const a of [...st.active]) {
        const target = this.target(a)
        if (target && (here?.id === a.job.to || here?.id === a.job.from || distance(target, s) < 1500)) this.fire(a, 'landed')
        if (a.job.search) continue
        const items = this.cargoOf(a.job.id)
        const aboard = items.some((c) => c.at === 'aboard')
        if (here?.id === a.job.to && aboard) this.fire(a, 'arrived')
        else if (here?.id === a.job.from && aboard && a.tookOff !== null) this.fire(a, 'returned')
        else if (here?.id === a.job.from && items.some((c) => ['pad', 'ground', 'following'].includes(c.at))) this.fire(a, 'pickup')
      }
      this.plot.cue(sink > 2.6 ? 'hard-landing' : 'landed', { place: here?.id ?? null })
    }
    if (s.speed < 0.3) this.still += dtMin
    else this.still = 0
    if (st.flight && st.flight.landings > 0 && this.still > 0.3) {
      const at = st.flight.last
      this.closeLog('')
      this.plot.cue('stopped', { place: at })
    }
    if (s.mode === 'walk' && s.eye)
      for (const a of st.active)
        if (a.job.search && !a.found && Math.hypot(s.eye.x - a.job.search.x, s.eye.z - a.job.search.z) < findRadius) this.found(a.job.id)
  }
  private target(a: Active) {
    if (a.job.search && !a.found) return a.job.search
    const aboard = this.cargoOf(a.job.id).some((c) => c.at === 'aboard')
    return this.place(aboard || a.job.search ? a.job.to : a.job.from)
  }
  private closeLog(remark: string) {
    const f = this.state.flight
    if (!f) return
    const name = (id: string | null) => (id ? (this.place(id)?.name ?? id) : 'Off airport')
    const jobs = this.state.active.filter((a) => a.tookOff !== null).map((a) => a.job.title)
    this.state.log.push({
      out: f.out,
      from: name(f.from),
      to: name(f.last),
      air: Math.round(f.air * 10) / 10,
      landings: f.landings,
      remarks: [remark, ...jobs].filter(Boolean).join('; ').slice(0, 80),
    })
    this.events.push({ type: 'flight', what: 'stopped', place: f.last })
    this.state.flight = null
  }
  private crash(s: Sample) {
    const st = this.state
    st.plane = crashDamage(st.plane)
    this.charge(-salvage, 'Salvage and ferry after accident')
    this.events.push({ type: 'flight', what: 'crash', place: placeAt(this.places, s.x, s.z)?.id ?? null })
    this.plot.cue('crash', { place: placeAt(this.places, s.x, s.z)?.id ?? null })
    if (st.flight) {
      st.flight.landings++
      st.flight.last = placeAt(this.places, s.x, s.z)?.id ?? null
      this.closeLog('ACCIDENT: ' + s.crash)
    }
    st.claim = this.accidents <= rates.claimsCovered ? [...hullClaim] : []
    this.flying = false
    this.air = 0
    for (const c of Object.values(st.cargo)) {
      if (c.at !== 'aboard') continue
      c.at = 'lost'
      const a = this.activeJob(c.spec.job)
      if (a) a.damage = 1
      else this.removeCargo(c.spec.id)
    }
    for (const a of [...st.active]) if (a.damage >= 1) this.fail(a, 'Lost in the accident')
  }

  // Business at the base and at fuel stops.
  fuelPrice(placeId: string) {
    const p = this.place(placeId)
    if (!p?.fuelPrice) return null
    return Math.round(p.fuelPrice * (this.trust(p.id) >= 75 ? 0.85 : 1) * 100) / 100
  }
  refuel(liters: number, placeId: string) {
    const price = this.fuelPrice(placeId)
    if (price === null || liters <= 0) return 0
    const cost = Math.round(liters * price * 100) / 100
    const place = this.place(placeId)!
    this.charge(-cost, `Avgas ${liters.toFixed(0)} L at ${place.name}`)
    // Drum fuel away from the base brings its water and dirt into the sumps.
    const wear = readWear(this.state.plane.wear)
    contaminate(wear, drumDose(place.type, liters))
    this.state.plane = { ...this.state.plane, wear }
    this.state.fuelL = Math.min(this.kit.longRange ? cub.longRangeFuelL : cub.fuelL, this.state.fuelL + liters)
    return cost
  }
  get fuelCapacity() {
    return this.kit.longRange ? cub.longRangeFuelL : cub.fuelL
  }
  repair(work: Work) {
    if (!this.atShop) return false
    const order = workOrder(this.state.plane, work)
    if (!order.cost) return false
    const memo =
      work === 'battery' && this.state.plane.wear.battery < 0.05
        ? 'battery charged on the shop charger'
        : isService(work)
          ? service[work].memo
          : work + (work === 'overhaul' ? ' (O-320 major)' : '')
    this.charge(-order.cost, 'Hank: ' + memo)
    if (this.state.claim?.includes(work)) {
      this.charge(order.cost, 'Hull insurance claim: ' + work)
      this.state.claim = this.state.claim.filter((w) => w !== work)
    }
    this.state.plane = repaired(this.state.plane, work)
    this.advance(order.hours * 60)
    return true
  }
  // A repair in the field with the toolbox: the pilot's own time and the shop's consumables.
  fieldRepair(work: FieldWork) {
    if (!fieldWork(this.state.plane.damage).includes(work)) return false
    const supplies = { tape: 4, tyre: 95, dry: 0, seal: 12 }[work]
    if (supplies) this.charge(-supplies, { tape: 'Duct tape', tyre: 'Spare tube', dry: '', seal: 'Tank sealant' }[work])
    this.state.plane = { ...this.state.plane, damage: fieldRepair(this.state.plane.damage, work) }
    this.advance(fieldMinutes[work])
    return true
  }
  buy(u: Upgrade) {
    if (this.state.upgrades.includes(u)) return false
    this.charge(-upgrades[u].price, upgrades[u].name + ', installed')
    this.state.upgrades = [...this.state.upgrades, u]
    this.advance(4 * 60)
    return true
  }
  // Turn in at the base: sleep until morning or until the radio wakes you.
  rest() {
    const now = this.state.minutes
    const morning = at(dayOf(now) + (hour(now) >= 6 ? 1 : 0), 6)
    const until = Math.min(morning, this.state.pending?.at ?? Infinity, this.plot.next(morning) ?? Infinity)
    const minutes = Math.max(60, until - now)
    this.advance(minutes)
    return minutes
  }
  speakerName(id: SpeakerId) {
    return cast[id].name
  }
}
