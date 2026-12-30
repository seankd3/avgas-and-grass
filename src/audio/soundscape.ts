import { clamp, noise, random, smooth } from '../land'
import type { SeasonName } from '../wilderness/seasons'
import { callers, callRate, variants, type Caller } from './calls'
import type { Baked } from './calls.worker'
import { pointSource, type Ear } from './point'
import type { Vec } from './space'

// Birds, wolves and mosquitoes out in the country, heard and not seen. Each species keeps its own
// seeded round of quiet spells and bouts. One caller holds one spot for a whole bout, so a loon
// stays on its lake while the pilot walks past. When the wild has reason to hush, it does.

/** The ground under a caller or the listener, 0..1 each. */
export type Ground = { y: number; trees: number; brush: number; wet: number; lake: boolean }
export type Scene = {
  season: SeasonName
  /** Hours, 0..24. */
  hour: number
  /** m/s. */
  wind: number
  /** 0..1. */
  rain: number
  /** Air at the listener, °C. */
  temp: number
}
type Habit = {
  seasons: Partial<Record<SeasonName, number>>
  /** How much it calls at an hour, 0..1. */
  hours: (h: number) => number
  /** Wind it falls silent in, m/s. */
  calm: number
  /** Whether it would call from this ground. */
  home: (g: Ground) => boolean
  /** Nearest and farthest a caller sits, m. */
  range: [number, number]
  /** Height above the ground, m. */
  perch: number
  /** Mean quiet between bouts, s, and the seconds between calls in one. */
  quiet: number
  gap: [number, number]
  bout: [number, number]
  /** How loud at 10 m. */
  level: number
}

const around = (h: number, at: number, width: number) => {
  const d = Math.abs(((h - at + 36) % 24) - 12)
  return smooth(width, width * 0.4, d)
}
const night = (h: number) => 1 - smooth(4, 6, h) * smooth(23.5, 21, h)
const day = (h: number) => smooth(5, 8, h) * smooth(21, 18, h)

export const habits: Record<Caller, Habit> = {
  loon: {
    seasons: { 'spring-breakup': 0.7, summer: 1, autumn: 0.35 },
    hours: (h) => Math.max(0.15, night(h), around(h, 5, 3), around(h, 21, 3)),
    calm: 8, home: (g) => g.lake, range: [120, 700], perch: 0.3, quiet: 80, gap: [4, 9], bout: [2, 4], level: 1,
  },
  thrush: {
    seasons: { 'spring-breakup': 1, summer: 0.8, autumn: 0.15 },
    hours: (h) => Math.max(0.05, around(h, 4.5, 3), 0.8 * around(h, 21.5, 2.5)),
    calm: 9, home: (g) => g.trees > 0.35, range: [25, 160], perch: 9, quiet: 32, gap: [3, 8], bout: [3, 6], level: 0.55,
  },
  owl: {
    seasons: { winter: 1, 'spring-breakup': 0.8, autumn: 0.6, summer: 0.15 },
    hours: night,
    calm: 7, home: (g) => g.trees > 0.3, range: [90, 450], perch: 11, quiet: 95, gap: [7, 16], bout: [2, 5], level: 0.8,
  },
  wolf: {
    seasons: { winter: 1, autumn: 0.9, 'spring-breakup': 0.6, summer: 0.35 },
    hours: (h) => Math.max(night(h), 0.6 * around(h, 20, 3), 0.6 * around(h, 6, 3)),
    calm: 11, home: (g) => !g.lake, range: [900, 2600], perch: 0.8, quiet: 240, gap: [5, 11], bout: [2, 5], level: 7,
  },
  chickadee: {
    seasons: { winter: 0.8, 'spring-breakup': 1, summer: 0.8, autumn: 1 },
    hours: day,
    calm: 10, home: (g) => g.trees > 0.2 || g.brush > 0.4, range: [8, 60], perch: 4, quiet: 45, gap: [1, 5], bout: [2, 6], level: 0.3,
  },
  squirrel: {
    seasons: { winter: 0.25, 'spring-breakup': 0.8, summer: 0.8, autumn: 1 },
    hours: day,
    calm: 11, home: (g) => g.trees > 0.45, range: [15, 90], perch: 6, quiet: 95, gap: [3, 9], bout: [2, 3], level: 0.4,
  },
  crane: {
    seasons: { 'spring-breakup': 1, summer: 0.4, autumn: 0.9 },
    hours: (h) => Math.max(0.35 * day(h), around(h, 6, 3)),
    calm: 11, home: (g) => !g.lake && g.wet > 0.35 && g.trees < 0.35, range: [250, 1100], perch: 1.2, quiet: 110, gap: [3, 8], bout: [2, 5], level: 2.2,
  },
}

/** How willing a species is to call right now, 0..1. */
export function willing(caller: Caller, scene: Scene) {
  const h = habits[caller]
  return (h.seasons[scene.season] ?? 0) * h.hours(((scene.hour % 24) + 24) % 24) *
    smooth(h.calm, h.calm * 0.4, scene.wind) * smooth(0.45, 0.1, scene.rain)
}
/** How thick the mosquitoes are about the listener's head, 0..1. */
export const biting = (scene: Scene, ground: Ground) =>
  scene.season === 'summer'
    ? smooth(7, 13, scene.temp) * smooth(2.6, 0.7, scene.wind) * smooth(0.3, 0.05, scene.rain) *
      smooth(900, 500, ground.y) * clamp(0.15 + 0.6 * ground.wet + 0.6 * ground.brush + 0.25 * ground.trees)
    : 0

export type Heard = { caller: Caller; variant: number; at: number; spot: Readonly<Vec>; rate: number; gain: number }

/**
 * The seeded round of calls. `advance` moves the clock to `now` and hands over every call due
 * within `ahead` seconds, each exactly once and never late, however unevenly it is called.
 */
export function rounds(seed: number, ground: (x: number, z: number) => Ground | undefined) {
  const all = callers.map((caller, n) => {
    const r = random(seed + n * 7919)
    // The first few draws of this generator are close for close seeds.
    r(), r(), r()
    return { caller, r, next: -1, left: 0, spot: { x: 0, y: 0, z: 0 } }
  })
  // Exponential, so the wild never keeps time.
  const pause = (r: () => number, mean: number) => -Math.log(1 - 0.98 * r()) * mean
  return {
    advance(now: number, ahead: number, ear: Vec, scene: Scene, hush: number, hear: (call: Heard) => void) {
      for (const c of all) {
        const habit = habits[c.caller],
          { r } = c
        if (c.next < 0) c.next = now + pause(r, habit.quiet) * r()
        while (c.next < now + ahead) {
          const at = c.next
          // Slept through while the game was stopped.
          if (at < now - 0.25) {
            c.left = 0
            c.next = now + pause(r, habit.quiet)
            continue
          }
          if (c.left <= 0) {
            c.next = at + pause(r, habit.quiet)
            // Too far off to have noticed what frightened the near ones.
            const quiet = habit.range[0] > 600 ? 0 : hush
            if (r() >= willing(c.caller, scene) * (1 - quiet)) continue
            let found = false
            for (let i = 0; i < 12 && !found; i++) {
              const angle = r() * 2 * Math.PI,
                [near, far] = habit.range
              const away = near + (far - near) * Math.sqrt(r())
              const x = ear.x + Math.sin(angle) * away,
                z = ear.z + Math.cos(angle) * away
              const g = ground(x, z)
              if (!g || !habit.home(g)) continue
              c.spot = { x, y: g.y + habit.perch, z }
              found = true
            }
            if (!found) continue
            c.left = habit.bout[0] + Math.floor(r() * (habit.bout[1] - habit.bout[0] + 1))
          }
          // Cut short mid-bout by whatever hushed the rest.
          if (hush > 0.6 && habit.range[0] <= 600) {
            c.left = 0
            c.next = at + pause(r, habit.quiet)
            continue
          }
          hear({ caller: c.caller, variant: Math.floor(r() * variants), at, spot: c.spot, rate: 0.96 + 0.08 * r(), gain: 0.85 + 0.15 * r() })
          c.left--
          c.next = at + (c.left ? 2 + habit.gap[0] + r() * (habit.gap[1] - habit.gap[0]) : 4 + pause(r, habit.quiet))
        }
      }
    },
  }
}

/** How frightened the country is, 0..1: at once, and back over a couple of minutes. */
export class Hush {
  level = 0
  startle(how = 1) {
    this.level = Math.max(this.level, how)
  }
  step(dt: number, cause: number) {
    this.level = cause >= this.level ? cause : cause + (this.level - cause) * Math.exp(-dt / 35)
  }
}

type Mix = { readonly context?: AudioContext; muted: boolean; bus(name: 'environment'): AudioNode | undefined }
export type Surroundings = Scene & {
  ear: Ear
  /** A bear close by, 0..1. */
  bear: number
  /** Engine noise at the listener, 0..1. */
  engine: number
}
const most = 5
const ahead = 1.5

export function soundscape(sound: Mix, seed: number, ground: (x: number, z: number) => Ground | undefined) {
  const cycle = rounds(seed, ground),
    hush = new Hush()
  const calls = new Map<string, Float32Array<ArrayBuffer>>(),
    swarms: Float32Array<ArrayBuffer>[] = [],
    buffers = new Map<Float32Array, AudioBuffer>()
  const voices = new Set<{ source: AudioBufferSourceNode; point: ReturnType<typeof pointSource>; spot: Readonly<Vec>; level: number }>()
  let worker: Worker | undefined
  let bed: { gain: GainNode; sources: AudioBufferSourceNode[]; out: AudioNode } | undefined
  let whine = 0,
    sampled = -Infinity,
    here: Ground | undefined
  const buffer = (ctx: BaseAudioContext, data: Float32Array<ArrayBuffer>) => {
    let b = buffers.get(data)
    if (!b) {
      b = ctx.createBuffer(1, data.length, callRate)
      b.copyToChannel(data, 0)
      buffers.set(data, b)
    }
    return b
  }
  function bake() {
    if (worker || typeof Worker === 'undefined') return
    worker = new Worker(new URL('./calls.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<Baked>) => {
      if ('caller' in data) calls.set(data.caller + data.variant, data.data)
      else swarms[data.swarm] = data.data
    }
  }
  const loudness = (level: number, away: number) => (level * 10) / (10 + away)
  function stop() {
    for (const v of voices) v.source.stop()
    voices.clear()
    if (bed) {
      for (const s of bed.sources) s.stop()
      bed.gain.disconnect()
      bed = undefined
    }
    whine = 0
  }
  return {
    hush,
    /** Once a frame while the game runs; dt is 0 when it is stopped. */
    update(dt: number, s: Surroundings) {
      hush.step(dt, Math.max(s.bear, s.engine))
      const ctx = sound.context,
        out = sound.bus('environment')
      if (!ctx || !out || ctx.state !== 'running') return
      if (!dt || sound.muted) return stop()
      bake()
      const now = ctx.currentTime
      cycle.advance(now, ahead, s.ear.position, s, hush.level, (call) => {
        const data = calls.get(call.caller + call.variant)
        if (!data || voices.size >= most) return
        const { spot } = call,
          p = s.ear.position
        const source = ctx.createBufferSource(),
          point = pointSource(ctx, out, s.ear)
        const level = habits[call.caller].level * call.gain * 0.3
        source.buffer = buffer(ctx, data)
        source.playbackRate.value = call.rate
        source.connect(point.input)
        point.place(spot, s.ear, loudness(level, Math.hypot(spot.x - p.x, spot.y - p.y, spot.z - p.z)))
        const voice = { source, point, spot, level }
        voices.add(voice)
        source.onended = () => {
          voices.delete(voice)
          source.disconnect()
          point.disconnect()
        }
        source.start(Math.max(now, call.at))
      })
      const p = s.ear.position
      for (const v of voices)
        v.point.place(v.spot, s.ear, loudness(v.level, Math.hypot(v.spot.x - p.x, v.spot.y - p.y, v.spot.z - p.z)))
      if (now - sampled > 1) {
        sampled = now
        here = ground(p.x, p.z)
      }
      // Mosquitoes are at the pilot's own ears, and nothing but wind and cold troubles them.
      const thick = here && !s.ear.cabin && p.y - here.y < 3 ? biting(s, here) : 0
      if (thick > 0.02 && !bed && swarms[0] && swarms[1]) {
        const gain = ctx.createGain()
        gain.gain.value = 0
        gain.connect(out)
        bed = {
          gain, out,
          sources: swarms.map((data, i) => {
            const source = ctx.createBufferSource(),
              pan = ctx.createStereoPanner()
            source.buffer = buffer(ctx, data)
            source.loop = true
            pan.pan.value = i ? 0.7 : -0.7
            source.connect(pan).connect(gain)
            source.start(now, noise(seed, i) * data.length / callRate)
            return source
          }),
        }
        whine = 0
      }
      if (bed && Math.abs(thick - whine) > 0.01) {
        whine = thick
        bed.gain.gain.setTargetAtTime(0.05 * thick, now, 1.5)
      }
    },
    stop,
    dispose() {
      worker?.terminate()
      stop()
    },
  }
}
