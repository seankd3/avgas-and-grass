// The story engine. The story itself is data in story.ts: chapters (story missions, built and played
// like scenarios) and scenes (radio moments keyed to where the pilot is and what just happened).
// This file decides when they happen, and keeps the one record of what happened: story flags.
//
// A flag is a story fact with the game minute it became true: 'prologue', 'first-mail',
// 'first-mail:saved', 'turn-back:stood', 'agnes-trusts'. Resolving a chapter sets its id and
// `id:outcome` (saved, lost or stood) and `id:damaged` when the load arrived hurt. Everything else
// (who trusts you, what a character says next) is derived from flags, history and money.
import { callsign, shortCall, type CustomerId } from './cast'
import type { Weather } from './chatter'
import { dark, day as dayOf, hour } from './clock'
import type { Career, Sample, Transmitter } from './model'
import { placeAt } from './places'
import type { Line, Need } from './scenarios'
import { cast, chapter, chapters, homes, named, retold, scenes, type Cue, type Outcome, type Scene } from './story'

export interface StoryState {
  began: number // game minute the story started; story days count from its day
  flags: Record<string, number>
}
export const freshStory = (began: number): StoryState => ({ began, flags: {} })

export interface CueContext {
  place?: string | null
  customer?: CustomerId
}

const within = (h: number, [a, b]: [number, number]) => (a <= b ? h >= a && h < b : h >= a || h < b)

export class Plot {
  private mode: Sample['mode'] | null = null

  constructor(
    private c: Career,
    readonly on = true,
    private weather?: () => Weather,
  ) {}

  private get s() {
    return this.c.state.story
  }
  private get now() {
    return this.c.state.minutes
  }
  has(flag: string) {
    return this.s.flags[flag] !== undefined
  }
  set(flag: string) {
    this.s.flags[flag] ??= this.now
  }
  day(t = this.now) {
    return dayOf(t) - dayOf(this.s.began)
  }
  // Jobs done right for a customer since the story began.
  served(customer: CustomerId) {
    return this.c.state.history.filter(
      (h) => h.customer === customer && h.at >= this.s.began && (h.result === 'on time' || h.result === 'saved'),
    ).length
  }

  private flagsOk(n: Need) {
    const f = this.s.flags
    if (n.all && !n.all.every((x) => f[x] !== undefined)) return false
    if (n.none && n.none.some((x) => f[x] !== undefined)) return false
    if (n.any && !n.any.some((x) => f[x] !== undefined)) return false
    return true
  }
  private timely(n: Need, t: number) {
    // The small hours of a window that wraps past midnight belong to the evening before.
    const late = n.hours && n.hours[0] > n.hours[1] && hour(t) < n.hours[1]
    const d = this.day(late ? t - 1440 : t)
    if (n.day !== undefined && d < n.day) return false
    if (n.until !== undefined && d > n.until) return false
    if (n.hours && !within(hour(t), n.hours)) return false
    if (n.dark !== undefined && dark(t) !== n.dark) return false
    if (n.after) {
      const at = this.s.flags[n.after[0]]
      if (at === undefined || t - at < n.after[1]) return false
    }
    return true
  }
  ready(n: Need | undefined, t = this.now): boolean {
    if (!n) return true
    if (!this.flagsOk(n) || !this.timely(n, t)) return false
    if (n.money) {
      const m = this.c.money
      if (m < n.money[0] || (n.money[1] !== undefined && m >= n.money[1])) return false
    }
    if (n.served && this.served(n.served[0]) < n.served[1]) return false
    if (n.under && this.served(n.under[0]) >= n.under[1]) return false
    if (n.weather) {
      const w = this.weather?.()
      if (!w) return false
      if (n.weather.visBelowKm !== undefined && !((w.visibilityKm ?? 99) < n.weather.visBelowKm)) return false
      if (n.weather.windAboveKt !== undefined && !((w.windKt ?? 0) > n.weather.windAboveKt)) return false
    }
    return true
  }

  // Place names by story role, and the callsign, for lines outside a job.
  vars(): Record<string, string> {
    return { ...named(this.c.places), call: callsign, short: shortCall }
  }
  fill(text: string) {
    const v = this.vars()
    return text.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? '')
  }
  // Where a character's radio is, when the line doesn't say.
  from(speaker: Line[0]): Transmitter | undefined {
    const role = homes[speaker]
    if (!role) return undefined
    const p = cast(this.c.places)[role]
    return { x: p.x, z: p.z }
  }

  // Random radio calls stay quiet through the opening week. The ones the story tells its own way
  // wait for the season to end, so nobody hears the same night twice.
  allows(scenarioId: string) {
    if (!this.on) return true
    if (retold.includes(scenarioId)) return this.has('season-one')
    return this.has('opening')
  }

  // Each step of the clock: story slips that ran out, chapters whose time has come, timed scenes.
  tick() {
    if (!this.on) return
    for (const job of this.c.state.board.filter((j) => j.scenario && this.now > j.deadline)) this.c.missed(job)
    this.calls()
    this.cue('tick', {})
  }
  private calls() {
    const busy = this.c.state.active.some((a) => a.job.scenario && a.job.optional)
    for (const ch of chapters) {
      if (ch.id in this.c.state.calls) continue
      if (ch.post === 'radio' && busy) continue
      if (!this.ready(ch.need)) continue
      this.c.call(ch.id)
      return
    }
  }
  // The soonest a radio chapter could call, for waking a sleeping pilot. Scans in game steps.
  next(limit: number): number | undefined {
    if (!this.on || this.c.state.active.some((a) => a.job.scenario && a.job.optional)) return undefined
    const waiting = chapters.filter((ch) => ch.post === 'radio' && !(ch.id in this.c.state.calls) && this.flagsOk(ch.need))
    if (!waiting.length) return undefined
    for (let t = Math.ceil(this.now / 10) * 10 + 10; t <= limit; t += 10)
      if (waiting.some((ch) => this.timely(ch.need, t))) return t
    return undefined
  }

  // Something happened in the world. At most one scene plays per cue, so the radio doesn't pile up;
  // the next one waits for the next time it fits.
  cue(on: Cue, ctx: CueContext) {
    if (!this.on) return
    const roles = cast(this.c.places)
    for (const scene of scenes) {
      if (scene.on !== on) continue
      if (scene.at && roles[scene.at].id !== ctx.place) continue
      if (scene.customer && scene.customer !== ctx.customer) continue
      const last = this.s.flags['seen:' + scene.id]
      if (last !== undefined && (scene.again === undefined || this.now - last < scene.again)) continue
      if (!this.ready(scene.need)) continue
      this.play(scene)
      return
    }
  }
  observe(s: Sample) {
    if (!this.on || s.mode === this.mode) return
    this.mode = s.mode
    const place = placeAt(this.c.places, s.x, s.z, 150)?.id ?? null
    if (s.mode === 'walk') this.cue('walk', { place })
    else if (s.mode === 'flight' && s.ground && s.speed < 1 && !s.running) this.cue('seated', { place })
  }

  private play(scene: Scene) {
    this.s.flags['seen:' + scene.id] = this.now
    for (const line of scene.say ?? []) this.speak(line)
    for (const f of scene.set ?? []) this.set(f)
    if (scene.gives) this.c.own(scene.gives)
    if (scene.note)
      this.c.state.memory.push({ at: this.now, scenario: scene.id, saved: true, text: this.fill(scene.note), place: this.c.base.id, kind: 'story' })
    if (scene.pay) this.c.pay(scene.pay[0], scene.pay[1])
    if (scene.weather) this.c.weatherCue(scene.weather.cue, scene.weather.inMinutes)
    this.c.events.push({ type: 'story', id: scene.id })
  }
  private speak([speaker, text, from]: Line) {
    const base = { x: this.c.base.x, z: this.c.base.z }
    const tx: Transmitter = from === 'person' || from === 'sky' ? from : from === 'base' ? base : (this.from(speaker) ?? base)
    this.c.events.push({ type: 'say', speaker, text: this.fill(text), from: tx, urgent: true })
  }

  // A chapter ended. Only the first ending counts.
  resolve(id: string | undefined, outcome: Outcome, damage = 0) {
    const ch = chapter(id)
    if (!ch || this.has(ch.id)) return
    this.set(ch.id)
    this.set(ch.id + ':' + outcome)
    if (damage > 0.05) this.set(ch.id + ':damaged')
    for (const f of ch.sets?.[outcome] ?? []) this.set(f)
    this.c.events.push({ type: 'story', id: ch.id })
  }
}
