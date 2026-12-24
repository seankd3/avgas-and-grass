import { random } from '../land'

// The voices of the wild, baked once each into short mono buffers. Every call is a few pure or
// breathy notes whose pitch slides through the points given.

export const callers = ['loon', 'thrush', 'owl', 'wolf', 'chickadee', 'squirrel', 'crane'] as const
export type Caller = (typeof callers)[number]
export const variants = 3
export const callRate = 22050

/** A note: when it starts, how long it lasts, Hz at evenly spaced points, level. */
type Note = {
  at: number
  long: number
  hz: number[]
  level?: number
  /** Level of the second and third harmonic. */
  over?: [number, number]
  /** Pitch wobble: Hz and share of the pitch. */
  wobble?: [number, number]
  /** Pulses a second, for a purr or a rattle, and how deep they cut. */
  pulse?: [number, number]
  breath?: number
}

// Pitches and timings follow the field-guide descriptions of each species.
function notes(caller: Caller, r: () => number): Note[] {
  const k = 0.96 + 0.08 * r()
  switch (caller) {
    case 'loon':
      // The wail: up a third or so, held, and down. One variant laughs in tremolo instead.
      if (r() < 0.34)
        return Array.from({ length: 3 }, (_, i) => ({
          at: i * 0.72, long: 0.62, hz: [900 * k, 1180 * k, 1020 * k], wobble: [9, 0.13], level: 0.85, over: [0.12, 0.05],
        }))
      return [
        { at: 0, long: 0.55, hz: [610 * k, 640 * k], over: [0.1, 0.03], level: 0.7 },
        { at: 0.52, long: 1.15, hz: [650 * k, 930 * k, 940 * k, 900 * k], over: [0.1, 0.03] },
        { at: 1.64, long: 0.8, hz: [890 * k, 660 * k, 630 * k], over: [0.1, 0.03], level: 0.7 },
      ]
    case 'thrush':
      // The varied thrush of the wet spruce: a single long, burred, haunting note.
      return [{ at: 0, long: 1.5 + 0.5 * r(), hz: [[2350, 3050, 3700][Math.floor(3 * r())] * k], pulse: [92, 0.6], over: [0.04, 0] }]
    case 'owl':
      // Great horned: five deep hoots.
      return [[0, 0.2], [0.55, 0.12], [0.75, 0.12], [1.2, 0.4], [1.95, 0.45]].map(([at, long]) => ({
        at, long, hz: [300 * k, 318 * k, 292 * k], over: [0.12, 0.02], breath: 0.02,
      }))
    case 'wolf': {
      const top = 460 + 130 * r()
      return [
        { at: 0, long: 4.2, hz: [210, top, top * 1.02, top * 0.98, top * 0.9, top * 0.6], over: [0.35, 0.16], wobble: [4.5, 0.008] },
        // Another joins in, a little off its pitch.
        { at: 1.7 + r(), long: 3.4, hz: [260, top * 1.18, top * 1.12, top * 1.08, top * 0.7], over: [0.3, 0.1], level: 0.55, wobble: [5.1, 0.01] },
      ]
    }
    case 'chickadee':
      return [
        { at: 0, long: 0.07, hz: [7200 * k, 6500 * k], level: 0.7 },
        { at: 0.1, long: 0.08, hz: [6400 * k, 5600 * k], level: 0.7 },
        ...Array.from({ length: 2 + Math.floor(3 * r()) }, (_, i) => ({
          at: 0.24 + i * 0.19, long: 0.16, hz: [3450 * k, 3250 * k], pulse: [420, 0.8] as [number, number], over: [0.5, 0.2] as [number, number],
        })),
      ]
    case 'squirrel':
      return [{ at: 0, long: 1.9 + 1.4 * r(), hz: [3900 * k, 3500 * k], pulse: [19, 1], over: [0.5, 0.25], breath: 0.25 }]
    case 'crane':
      return Array.from({ length: 3 + Math.floor(3 * r()) }, (_, i) => ({
        at: i * 0.46, long: 0.34, hz: [620 * k, 790 * k, 700 * k], pulse: [31, 0.75], over: [0.8, 0.6], level: 0.8,
      }))
  }
}

/** One variant of a call, -1..1 at `callRate`. The same variant always comes out the same. */
export function bakeCall(caller: Caller, variant: number) {
  const r = random(callers.indexOf(caller) * 977 + variant * 131 + 17)
  const list = notes(caller, r)
  const data = new Float32Array(Math.ceil((Math.max(...list.map((n) => n.at + n.long)) + 0.05) * callRate))
  for (const n of list) {
    const start = Math.floor(n.at * callRate),
      length = Math.floor(n.long * callRate)
    let phase = 0,
      hiss = 0
    for (let i = 0; i < length; i++) {
      const t = i / callRate,
        u = i / length,
        at = u * (n.hz.length - 1),
        k = Math.min(n.hz.length - 2, Math.floor(at)),
        f = at - k
      const ease = f * f * (3 - 2 * f)
      const pitch = n.hz.length > 1 ? n.hz[k] + (n.hz[k + 1] - n.hz[k]) * ease : n.hz[0]
      phase += (2 * Math.PI * pitch * (1 + (n.wobble ? n.wobble[1] * Math.sin(2 * Math.PI * n.wobble[0] * t) : 0))) / callRate
      let s = Math.sin(phase)
      if (n.over) s += n.over[0] * Math.sin(2 * phase) + n.over[1] * Math.sin(3 * phase)
      if (n.breath) {
        hiss += 0.3 * (2 * r() - 1 - hiss)
        s += 3 * n.breath * hiss
      }
      if (n.pulse) s *= 1 - n.pulse[1] * (0.5 + 0.5 * Math.cos(2 * Math.PI * n.pulse[0] * t)) ** 2
      const edge = Math.min(1, (i / callRate) / Math.min(0.06, n.long / 4), (length - i) / callRate / Math.min(0.12, n.long / 3))
      data[start + i] += s * edge * edge * (n.level ?? 1)
    }
  }
  let peak = 0
  for (const s of data) peak = Math.max(peak, Math.abs(s))
  for (let i = 0; i < data.length; i++) data[i] /= peak
  return data
}

/** A few seconds of mosquitoes round the head: thin, drifting whines that loop without a seam. */
export function bakeSwarm(seconds: number, seed: number) {
  const r = random(seed),
    length = Math.floor(seconds * callRate),
    data = new Float32Array(length)
  for (let m = 0; m < 5; m++) {
    // Whole cycles of everything over the loop close it on itself.
    const cycles = Math.round((520 + 150 * r()) * seconds),
      drift = 1 + Math.floor(3 * r()),
      near = 1 + Math.floor(2 * r()),
      a = r() * 6.28,
      b = r() * 6.28
    for (let i = 0; i < length; i++) {
      const u = (2 * Math.PI * i) / length
      const phase = cycles * u + 9 * Math.sin(drift * u + a)
      const level = Math.max(0, Math.sin(near * u + b)) ** 6
      data[i] += level * (Math.sin(phase) + 0.45 * Math.sin(2 * phase) + 0.2 * Math.sin(3 * phase)) * 0.4
    }
  }
  return data
}
