// One second between airborne checkpoints. Retain the initial approach separately
// so even a long circuit can be flown again. No career or rendered world in the ring.
import { kt, rad, step, type Plane } from '../flight'
import { harbor } from '../sim/harbor'
import type { Strip } from '../land'
import type { Systems } from '../systems'
import type { Atmosphere } from '../weather/atmosphere'
import type { CockpitState } from '../cockpit/interaction'
import type { Store } from '../ui/store'

const hz = Math.round(1 / step)
const interval = hz / 10
const sampleLimit = 120 * hz / interval
const historyKey = 'gg-approaches-1'
type Touch = { tick: number; along: number; across: number; speed: number; sink: number; bank: number }
type Landing = { touch?: Touch; left: number; right: number; tail: number; roll: number; bounces: number; flying: number }
const fresh = (): Landing => ({ left: 0, right: 0, tail: 0, roll: 0, bounces: 0, flying: 0 })

export function runwayPosition(s: Strip, x: number, z: number, sign: number) {
  const dx = x - s.x, dz = z - s.z
  return {
    along: s.length / 2 + sign * (dx * s.sin - dz * s.cos),
    across: sign * (dx * s.cos + dz * s.sin),
  }
}

export function airState(w: Atmosphere) {
  return { air: w.carry(), driftX: w.driftX, driftZ: w.driftZ, mode: w.snapshotMode() }
}
export function restoreAir(w: Atmosphere, saved: ReturnType<typeof airState>) {
  w.resume(saved.air)
  w.driftX = saved.driftX
  w.driftZ = saved.driftZ
  w.restoreMode(saved.mode, true)
}

function capture(p: Plane, systems: Systems, weather: Atmosphere, controls: CockpitState, rudder: number,
  tick: number, landing: Landing, shifted: string[]) {
  const plane = p.snapshot()
  // The callback for wave heights is supplied again by the next game tick.
  const { waves, wind, ...air } = plane.weather
  plane.weather = { ...air, wind: typeof wind === 'function' ? undefined : wind }
  return structuredClone({ plane, systems: systems.snapshot(), read: systems.read, weather: airState(weather),
    controls, rudder, tick, landing, shifted })
}
type Mark = ReturnType<typeof capture>

function reading(p: Plane, fuel: number, tick: number) {
  const wind = p.weather.wind
  return {
    tick, x: p.x, y: p.y, z: p.z, heading: p.heading, pitch: p.pitch, bank: p.bank,
    vx: p.vx, vy: p.vy, vz: p.vz, ias: p.indicated * kt, fuel, rpm: p.rpm, ground: p.ground,
    flap: p.flap, trim: p.trim, stick: p.elevator, roll: p.aileron, pedal: p.pedal, power: p.throttle,
    left: p.buffetLeft, right: p.buffetRight, loads: p.wheelContacts.map(w => w.load),
    wind: typeof wind === 'object' ? structuredClone(wind) : undefined,
  }
}

export class Practice {
  private readonly start: Mark
  private marks: Mark[] = []
  private samples: ReturnType<typeof reading>[] = []
  private prior: typeof this.samples = []
  private tick = 0
  private landing = fresh()
  private readonly sign: number
  private readonly field: Strip
  private result?: string
  readonly destination: number

  constructor(private p: Plane, private systems: Systems, private weather: Atmosphere,
    private controls: CockpitState, private shifted: () => string[], private store?: Store) {
    this.destination = p.floats ? 0 : p.destination
    this.field = p.target
    this.sign = Math.cos(p.heading - this.field.heading) >= 0 ? 1 : -1
    this.start = capture(p, systems, weather, controls, 0, 0, this.landing, shifted())
  }
  private get fuel() { return this.systems.fuel.left + this.systems.fuel.right }
  get seconds() { return this.tick * step }
  get touched() { return !!this.landing.touch }
  get stopped() {
    return this.touched && this.p.ground && this.p.groundSpeed < (this.p.floats ? 1.5 : 0.1)
  }

  private sample() {
    this.samples.push(reading(this.p, this.fuel, this.tick))
    if (this.samples.length > sampleLimit) this.samples.shift()
  }

  advance(rudder: number) {
    const { p, landing: l } = this
    this.tick++
    if (!p.ground) {
      l.flying++
      if (!p.crash && this.tick % hz === 0 && p.agl > 2) {
        this.marks.push(capture(p, this.systems, this.weather, this.controls, rudder, this.tick, l, this.shifted()))
        if (this.marks.length > 61) this.marks.shift()
      }
    } else {
      if (!l.touch) {
        l.touch = { tick: this.tick, ...runwayPosition(this.field, p.x, p.z, this.sign), speed: p.indicated * kt,
          sink: p.touchdown, bank: p.bank / rad }
      } else if (l.flying >= hz * 0.2) l.bounces++
      l.flying = 0
      l.roll += Math.hypot(p.vx, p.vz) * step
      const [a, b, c] = p.wheelContacts
      l.left = Math.max(l.left, a.load)
      l.right = Math.max(l.right, b.load)
      l.tail = Math.max(l.tail, c.load)
    }
    if (this.tick % interval === 0) this.sample()
  }

  // Offer the actual age, since a rollout or a crash may have no recent safe point.
  choices() {
    const choices = new Map<number, Mark>()
    const newestFirst = [...this.marks].reverse()
    for (const seconds of [5, 15, 30, 60]) {
      const mark = newestFirst.find(m => m.tick <= this.tick - seconds * hz)
      if (mark) choices.set(Math.round((this.tick - mark.tick) * step), mark)
    }
    return choices
  }

  rewind(mark = this.start) {
    const s = structuredClone(mark)
    this.marks = this.marks.filter(m => m.tick <= s.tick)
    if (this.samples.length) this.prior = this.samples
    this.samples = this.samples.filter(m => m.tick <= s.tick)
    this.tick = s.tick
    this.landing = s.landing
    this.result = undefined
    this.p.impacts.reset()
    this.p.restore(s.plane)
    this.systems.restore(s.systems)
    Object.assign(this.systems.read, s.read)
    Object.assign(this.controls, s.controls)
    restoreAir(this.weather, s.weather)
    return { rudder: s.rudder, shifted: s.shifted }
  }

  // Review is read-only. Compare runs at the same simulation tick, even when
  // the previous attempt's first samples have fallen out of the ring.
  review(index?: number) {
    const list = this.samples
    if (!list.length) return
    const contact = this.landing.touch?.tick
    const touch = contact === undefined || contact < list[0].tick ? -1 : list.findIndex(s => s.tick >= contact)
    const at = Math.min(list.length - 1, Math.max(0, index ?? (touch < 0 ? list.length - 1 : touch)))
    const s = list[at]
    const here = runwayPosition(this.field, s.x, s.z, this.sign)
    const position = this.p.floats ? 'Home water' : this.field.name + ' · ' +
      Math.round(Math.abs(here.along)) + (here.along < 0 ? ' m before' : ' m beyond') + ' threshold · ' +
      Math.abs(here.across).toFixed(1) + ' m ' + (here.across < 0 ? 'left' : 'right')
    const lines = [
      position,
      (s.tick * step).toFixed(1) + ' s · ' + (s.ground ? 'Contact' : 'Airborne') + ' · ' + Math.round(s.ias) + ' kt · ' +
        s.vy.toFixed(1) + ' m/s vertical · ' + (s.bank / rad).toFixed(1) + '° bank',
      'Throttle ' + Math.round(s.power * 100) + '% · ' + Math.round(s.rpm) + ' rpm · Flaps ' + Math.round(s.flap * 100) + '%',
      'Stick ' + s.stick.toFixed(2) + ' · Roll ' + s.roll.toFixed(2) + ' · Rudder ' + s.pedal.toFixed(2),
    ]
    if (s.wind) lines.push('Air moving ' + s.wind.y.toFixed(1) + ' m/s vertically · Buffet L/R ' +
      Math.round(s.left * 100) + '/' + Math.round(s.right * 100) + '%')
    const before = this.prior.find(r => r.tick === s.tick)
    if (before) {
      const signed = (v: number) => (v >= 0.05 ? '+' : '') + v.toFixed(1)
      lines.push('Change from previous run · ' + signed(s.ias - before.ias) + ' kt · ' +
        signed(s.y - before.y) + ' m height · ' + signed((s.bank - before.bank) / rad) + '° bank')
    }
    return { at, touch, last: list.length - 1, text: lines.join('\n') }
  }

  detail() {
    if (this.result) return this.result
    const { touch: t, left, right, tail, roll, bounces } = this.landing
    if (!t) return 'No touchdown recorded. Choose an earlier point or start again.'
    const offset = Math.abs(t.across)
    const along = t.along < 0 ? `${Math.round(-t.along)} m short` : `${Math.round(t.along)} m past the threshold`
    const side = offset < 0.05 ? 'on center' : `${offset.toFixed(1)} m ${t.across < 0 ? 'left' : 'right'} of center`
    const where = this.p.floats ? 'Water contact' : `${along}, ${side}`
    const loads = this.p.floats ? '' : ` Peak loads in kN (left, right, tail) ${[left, right, tail].map(n => (n / 1000).toFixed(1)).join(' / ')}.`
    const advice = this.p.floats ? '' : t.along < 0 ? ' Aim farther into the strip.'
      : offset > this.field.width / 2 ? ' Touchdown was outside the side markers.'
      : t.along > this.field.length / 2 ? ' More than half the strip was behind you at touchdown.'
      : bounces ? ' Try easing the sink rate before contact.' : ''
    return `${where}. ${Math.round(t.speed)} kt indicated, ${t.sink.toFixed(1)} m/s down, ${Math.abs(t.bank).toFixed(1)}° bank. ` +
      `${Math.round(roll)} m on the surface, ${bounces} repeat contact${bounces === 1 ? '' : 's'}. ${this.fuel.toFixed(1)} L remaining.${loads}${advice}`
  }

  record() {
    if (this.result) return
    if (this.samples.at(-1)?.tick !== this.tick) this.sample()
    this.result = this.detail()
    if (!this.store) return
    try {
      const old = JSON.parse(this.store.getItem(historyKey) ?? '[]')
      const entry = { field: this.p.floats ? 'Home water' : this.field.name, gear: this.p.footing, outcome: this.p.crash || 'Stopped', detail: this.detail() }
      this.store.setItem(historyKey, JSON.stringify([entry, ...(Array.isArray(old) ? old.slice(0, 19) : [])]))
    } catch { /* A full browser must not prevent another approach. */ }
  }

  history(): string[] {
    try {
      const entries = JSON.parse(this.store?.getItem(historyKey) ?? '[]')
      return Array.isArray(entries) ? entries.slice(0, 20).map(e => `${e.field} · ${e.gear} · ${e.outcome}. ${e.detail}`) : []
    } catch { return [] }
  }

  export() {
    const { flying, ...landing } = this.landing
    return JSON.stringify({
      format: 'avgas-approach', version: 1, model: 'N72AK', hz, sampleEveryTicks: interval,
      units: { position: 'm east, up MSL, south', velocity: 'm/s', angles: 'rad', ias: 'kt', fuel: 'L',
        loads: 'N left, right, tail', touchdown: 'distance m, speed kt, sink m/s, bank deg', wind: 'world m/s, offsets forward, up, right', controls: 'normalized' },
      field: this.p.floats ? { name: 'Home water', ...harbor() } : this.field,
      direction: this.start.plane.heading, switches: this.start.controls, initialLoad: this.start.plane.load, gear: this.p.footing,
      conditions: this.start.weather.mode.conditions, samples: this.samples, landing, summary: this.detail(),
    })
  }
}
