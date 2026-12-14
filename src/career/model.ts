// The career itself: clock, money, jobs, cargo, logbook, the airplane's condition and what the
// world remembers. No three.js here, so it runs in tests and on the server alike. The 3D layer
// feeds it samples and player actions and turns its events into props, paper and radio.
import { callsign, cast, customers, shortCall, type CustomerId, type SpeakerId } from './cast'
import { at, dark, day as dayOf, hour, spokenTime, startMinutes } from './clock'
import {
  balance, compact, crashDamage, delivered as freshPlane, equipment, giveUpAfter, landingWear, openingBalance,
  outcomeDelta, rates, reputation, repaired, salvage, settle, standing, trust, upgrades, workOrder,
  type Condition, type Entry, type Outcome, type Upgrade, type Work,
} from './economy'
import { cub, loadSheet, stationFor, type Station, type Stowed } from './loadsheet'
import { generateBoard, returnLeg, type CargoSpec, type Context, type Job } from './missions'
import { beside, distance, placeAt, stripDistance, type Place } from './places'
import { mix, rng } from './rng'
import { instantiate, routineBeats, scenario, scenarios, scheduled, type Beat, type Effect, type From, type Trigger } from './scenarios'

export type Where = 'waiting' | 'pad' | 'aboard' | 'ground' | 'following' | 'delivered' | 'lost'
export interface Cargo {
  spec: CargoSpec
  at: Where
  x: number
  z: number
  station?: Station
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
}
export interface Result extends Outcome {
  at: number
  job: string
  title: string
  result: 'on time' | 'late' | 'failed' | 'abandoned' | 'saved'
  pay: number
}
export interface CareerState {
  version: 1
  seed: number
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
  upgrades: Upgrade[]
  fuelL: number // the career's own tank gauge, used only when the flight model has no fuel
  serial: number
  flight: Flight | null
  calls: Record<string, number> // scenario id → day it last called
  pending: { id: string; at: number } | null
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
  | { type: 'job'; job: Job; status: 'accepted' | 'delivered' | 'failed' | 'abandoned' | 'called' | 'found' }
  | { type: 'flight'; what: 'takeoff' | 'landed' | 'stopped' | 'crash'; place: string | null; sink?: number }
  | { type: 'board' }
  | { type: 'fuel-out' }

export interface Sample {
  mode: 'home' | 'flight' | 'walk'
  x: number
  z: number
  agl: number
  ground: boolean
  speed: number
  crash: string
  touchdown: number // vertical speed at the last touchdown, m/s
  throttle: number
  eye?: { x: number; z: number }
}

export function freshState(seed: number): CareerState {
  return {
    version: 1,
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
    plane: { ...freshPlane },
    upgrades: [],
    fuelL: 90,
    serial: 412,
    flight: null,
    calls: {},
    pending: null,
  }
}

export interface Options {
  altitude: (x: number, z: number) => number
  crowd?: (x: number, z: number, r: number) => number
  // Where the n-th load waits at a place. The 3D layer may supply its own layout.
  pad?: (place: Place, n: number) => { x: number; z: number }
}
const deliverRadius = 80
const findRadius = 10
const maxActive = 3

export class Career {
  events: CareerEvent[] = []
  readonly base: Place
  private air = 0
  private still = 0
  private crashed = false
  private flying = false

  constructor(
    readonly places: Place[],
    public state: CareerState,
    private opts: Options,
  ) {
    this.base = places.find((p) => p.home) ?? places[0]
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
      .map((c) => ({ id: c.spec.id, kg: c.spec.kg, m3: c.spec.m3, passenger: c.spec.passenger, hazmat: c.spec.hazmat, station: c.station! }))
  }
  sheet(fuelL = this.state.fuelL) {
    return loadSheet(this.stowed(), fuelL, this.kit)
  }
  cargoOf(job: string) {
    return Object.values(this.state.cargo).filter((c) => c.spec.job === job)
  }
  activeJob(id: string) {
    return this.state.active.find((a) => a.job.id === id)
  }

  // Ledger.
  private charge(amount: number, memo: string) {
    if (!amount) return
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
      if (dayOf(before) !== dayOf(this.state.minutes)) this.overnight()
      if (this.state.boardDay < dayOf(this.state.minutes) && hour(this.state.minutes) >= 6) this.morning(weather)
      this.timers()
    }
  }
  private overnight() {
    this.charge(-(rates.hangarPerDay + rates.insurancePerDay), 'Hangar rent & hull insurance')
    if (this.money < 0) this.charge(this.money * rates.overdraftPerDay, 'Interest on the line of credit')
  }
  private morning(weather: number) {
    const today = dayOf(this.state.minutes)
    this.state.boardDay = today
    this.state.board = generateBoard(this.places, today, this.context(weather))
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
      if (this.standing < s.minStanding) continue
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
      if (!this.state.active.some((a) => a.job.scenario)) this.call(p.id)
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
        if (left <= n && left > 0 && (a.engaged || a.job.optional)) this.fire(a, b.on)
      }
      if (now >= giveUpAfter(a.job.posted, a.job.deadline, a.job.urgent)) this.fail(a, 'Deadline passed')
    }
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
    if (!built) return
    this.state.calls[id] = dayOf(now)
    const job = instantiate(s, built, { places: this.places, base: this.base, now, altitude: this.opts.altitude }, this.state.serial++)
    const a = this.take(job)
    this.events.push({ type: 'job', job, status: 'called' })
    this.fire(a, 'call')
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

  abandon(id: string) {
    const a = this.activeJob(id)
    if (!a) return
    this.close(a)
    if (!a.job.optional) this.record(a, 'abandoned', 0, outcomeDelta({ late: false, damage: 0, failed: false, urgent: false, abandoned: true }))
    this.events.push({ type: 'job', job: a.job, status: 'abandoned' })
  }

  // Cargo moves. The physical layer reports these; each returns a reason when it can't happen.
  load(id: string): true | string {
    const c = this.state.cargo[id]
    if (!c || !['pad', 'ground', 'following'].includes(c.at)) return 'Not here'
    const station = stationFor(this.stowed(), { id, kg: c.spec.kg, m3: c.spec.m3, passenger: c.spec.passenger, hazmat: c.spec.hazmat }, this.kit)
    if (!(station in cub.stations)) return station
    c.at = 'aboard'
    c.station = station as Station
    this.events.push({ type: 'moved', cargo: c })
    const a = this.activeJob(c.spec.job)
    if (a) {
      a.engaged = true
      this.fire(a, 'loaded')
    }
    return true
  }
  unload(id: string, x: number, z: number): true | string {
    const c = this.state.cargo[id]
    if (!c || c.at !== 'aboard') return 'Not aboard'
    c.at = 'ground'
    c.station = undefined
    c.x = x
    c.z = z
    const a = this.activeJob(c.spec.job)
    const to = a && this.place(a.job.to)
    if (a && to && stripDistance(to, x, z) < deliverRadius) {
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
    const done = items.filter((c) => c.at === 'delivered').length
    if (done < items.length) {
      if (a.job.scenario) {
        const share = Math.round((a.job.pay - a.paid) / (items.length - done + 1))
        a.paid += share
        this.charge(share, a.job.title + ': ' + done + ' of ' + items.length + ' delivered')
      }
      this.fire(a, 'unloaded')
      return
    }
    const now = this.state.minutes
    const late = now > a.job.deadline
    if (a.job.scenario) {
      const rest = Math.round((a.job.pay - a.paid) * (1 - a.damage))
      this.charge(rest, a.job.title)
      this.record(a, 'saved', a.paid + rest, 10)
      this.remember(a, true)
    } else {
      const pay = settle(a.job.pay, a.job.posted, a.job.deadline, now, a.damage, a.job.urgent)
      this.charge(pay, `${customers[a.job.customer].name}: ${a.job.title} WO ${a.job.serial}`)
      this.record(a, late ? 'late' : 'on time', pay, outcomeDelta({ late, damage: a.damage, failed: false, urgent: a.job.urgent }))
      if (a.job.returnDays) {
        const back = returnLeg(a.job, now, this.state.serial++, this.context(), this.places)
        this.take(back).engaged = true
      }
    }
    this.fire(a, 'delivered')
    this.events.push({ type: 'job', job: a.job, status: 'delivered' })
    this.close(a)
  }
  private fail(a: Active, why: string) {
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
    for (const c of this.cargoOf(a.job.id)) {
      delete this.state.cargo[c.spec.id]
      this.events.push({ type: 'remove', id: c.spec.id })
    }
    if (a.job.search) this.events.push({ type: 'site', job: a.job, on: false })
  }
  private record(a: Active, result: Result['result'], pay: number, delta: number) {
    const place = a.job.search?.near ?? (this.place(a.job.from)?.home ? a.job.to : a.job.from)
    this.state.history.push({ at: this.state.minutes, job: a.job.id, title: a.job.title, customer: a.job.customer, place, delta, result, pay })
    if (this.state.history.length > 400) this.state.history.splice(0, this.state.history.length - 400)
  }
  private remember(a: Active, saved: boolean) {
    const s = scenario(a.job.scenario)
    if (!s) return
    this.state.memory.push({
      at: this.state.minutes,
      scenario: s.id,
      saved,
      text: this.fill(saved ? s.remember.saved : s.remember.lost, a),
      place: a.job.search?.near ?? (this.place(a.job.from)?.home ? a.job.to : a.job.from),
    })
  }

  // Story beats.
  private beats(a: Active): Beat[] {
    return scenario(a.job.scenario)?.beats ?? routineBeats
  }
  fire(a: Active, trigger: Trigger) {
    const now = this.state.minutes
    this.beats(a).forEach((b, i) => {
      if (b.on !== trigger) return
      if (b.when === 'dark' && !dark(now)) return
      if (b.when === 'light' && dark(now)) return
      const key = trigger + '#' + i
      if (trigger !== 'unloaded') {
        if (a.fired.includes(key)) return
        a.fired.push(key)
      }
      for (const [speaker, text, from] of b.say ?? [])
        this.events.push({ type: 'say', speaker, text: this.fill(text, a), from: this.transmitter(a, from ?? this.home(speaker)), urgent: !!a.job.scenario })
      for (const effect of b.effects ?? []) {
        this.events.push({ type: 'effect', effect, job: a.job })
        if (effect === 'storm' || effect === 'freeze')
          this.events.push({ type: 'weather', cue: effect, inMinutes: Math.max(0, a.job.deadline - now) })
      }
    })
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
    if (s.mode === 'flight' && (s.throttle > 0.02 || s.speed > 1)) {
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
          if (this.cargoOf(a.job.id).some((c) => c.at === 'aboard') || a.job.search || a.engaged) this.fire(a, 'takeoff')
        }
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
      this.events.push({ type: 'flight', what: 'landed', place: here?.id ?? null, sink })
      for (const a of st.active) {
        const target = this.target(a)
        if (target && (here?.id === a.job.to || here?.id === a.job.from || distance(target, s) < 1500)) this.fire(a, 'landed')
      }
    }
    if (s.speed < 0.3) this.still += dtMin
    else this.still = 0
    if (st.flight && st.flight.landings > 0 && this.still > 0.3) this.closeLog('')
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
    if (st.flight) {
      st.flight.landings++
      st.flight.last = placeAt(this.places, s.x, s.z)?.id ?? null
      this.closeLog('ACCIDENT: ' + s.crash)
    }
    this.flying = false
    this.air = 0
    for (const c of Object.values(st.cargo)) {
      if (c.at !== 'aboard') continue
      c.at = 'lost'
      const a = this.activeJob(c.spec.job)
      if (a) a.damage = 1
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
    this.charge(-cost, `Avgas ${liters.toFixed(0)} L at ${this.place(placeId)!.name}`)
    this.state.fuelL = Math.min(this.kit.longRange ? cub.longRangeFuelL : cub.fuelL, this.state.fuelL + liters)
    return cost
  }
  get fuelCapacity() {
    return this.kit.longRange ? cub.longRangeFuelL : cub.fuelL
  }
  repair(work: Work) {
    const order = workOrder(this.state.plane, work)
    if (!order.cost) return false
    this.charge(-order.cost, 'Hank: ' + work + (work === 'overhaul' ? ' (O-320 major)' : ''))
    this.state.plane = repaired(this.state.plane, work)
    this.advance(order.hours * 60)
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
    const until = Math.min(morning, this.state.pending?.at ?? Infinity)
    const minutes = Math.max(60, until - now)
    this.advance(minutes)
    return minutes
  }
  speakerName(id: SpeakerId) {
    return cast[id].name
  }
}
