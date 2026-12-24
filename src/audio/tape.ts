// What is recorded on the pilot's cassettes: five short pieces written for the game and played by
// the code below. Nothing is sampled, and nothing is borrowed from a song or a player. Picked and
// strummed strings are plucked delay lines; the slide guitar and the pads are added sine waves.
//
// A tape comes back as one side: mono samples at `tapeRate`, with a silent leader, the pieces, and
// the hiss, narrow band and worn spots of a cheap cassette recorded onto it. The motor's wow is not
// here: it belongs to the machine that plays it (src/cockpit/tape.ts).

export const tapeRate = 22050
const TAU = Math.PI * 2

export const tapes = [
  { id: 'gravel-bar', title: 'GRAVEL BAR', kind: 'guitar', seconds: 151.76 },
  { id: 'fuel-stop', title: 'FUEL STOP', kind: 'two-step', seconds: 121.51 },
  { id: 'late-light', title: 'LATE LIGHT', kind: 'for night', seconds: 119.4 },
] as const
export type TapeId = (typeof tapes)[number]['id']
/** How long a side runs, s: known before it is recorded, so an unplayed tape can be wound. */
export const sideLength = (id: TapeId) => tapes.find((t) => t.id === id)!.seconds

const random = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
const hertz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

type Mix = Float32Array
type Rng = () => number

/** A plucked string: noise round a delay line that loses its highs, as a real string does. */
function pluck(out: Mix, at: number, midi: number, seconds: number, gain: number, bright: number, rng: Rng) {
  const f = hertz(midi)
  // The averaging filter delays half a sample; the rest of the fraction is an all-pass.
  const period = tapeRate / f - 0.5
  const n = Math.floor(period)
  const frac = period - n
  const tune = (1 - frac) / (1 + frac)
  const line = new Float32Array(n)
  // The pick's position leaves out some harmonics: comb the noise a fifth of the way along.
  let soft = 0
  for (let i = 0; i < n; i++) line[i] = soft += (rng() * 2 - 1 - soft) * bright
  const comb = Math.max(1, Math.floor(n * 0.21))
  const shaped = line.map((v, i) => v - 0.8 * line[(i + n - comb) % n])
  let mean = 0
  for (const v of shaped) mean += v / n
  for (let i = 0; i < n; i++) line[i] = shaped[i] - mean
  const loss = 10 ** (-3 / (f * (1.1 + 260 / f))) // to -60 dB in 1 s high up, 4 s in the bass
  const start = Math.floor(at * tapeRate),
    end = Math.min(out.length, start + Math.floor(seconds * tapeRate))
  const damp = 0.05 * tapeRate
  let j = 0, last = 0, x1 = 0, y1 = 0
  for (let i = start; i < end; i++) {
    const v = line[j]
    const avg = (v + last) * 0.5 * loss
    last = v
    const y = tune * (avg - y1) + x1
    x1 = avg
    y1 = y
    line[j] = y
    if (++j === n) j = 0
    out[i] += v * gain * Math.min(1, (end - i) / damp)
  }
}

/** A sustained tone of a few partials with a slow start: pads, and a slide guitar when it glides. */
function tone(
  out: Mix, at: number, midi: number, seconds: number, gain: number,
  o: { attack: number; release: number; partials: readonly number[]; from?: number; glide?: number; vibrato?: number },
) {
  const start = Math.floor(at * tapeRate),
    n = Math.min(Math.floor(seconds * tapeRate), out.length - start)
  const wave = cycle(o.partials)
  const moving = o.from !== undefined || !!o.vibrato
  let phase = 0,
    step = (hertz(midi) / tapeRate) * CYCLE
  for (let i = 0; i < n; i++) {
    const t = i / tapeRate
    // Pitch moves slowly beside the wave itself, so it is worked out about 700 times a second.
    if (moving && i % 32 === 0) {
      const slide = o.from === undefined ? 0 : (o.from - midi) * Math.exp(-t / (o.glide ?? 0.08))
      const shake = (o.vibrato ?? 0) * Math.min(1, t / 0.5) * Math.sin(TAU * 5.1 * t)
      step = (hertz(midi + slide + shake) / tapeRate) * CYCLE
    }
    phase += step
    if (phase >= CYCLE) phase -= CYCLE
    const j = phase | 0
    const v = wave[j] + (wave[j + 1] - wave[j]) * (phase - j)
    out[start + i] += v * gain * Math.min(1, t / o.attack, (seconds - t) / o.release)
  }
}

// One turn of a tone's partials, with its first sample repeated at the end to read between.
const CYCLE = 1024
const cycles = new Map<string, Float32Array>()
function cycle(partials: readonly number[]) {
  const key = partials.join()
  let wave = cycles.get(key)
  if (!wave) {
    wave = Float32Array.from({ length: CYCLE + 1 }, (_, i) =>
      partials.reduce((sum, p, k) => sum + p * Math.sin((TAU * (k + 1) * i) / CYCLE), 0))
    cycles.set(key, wave)
  }
  return wave
}

/** A brush on a snare, or a foot on the floorboards. */
function brush(out: Mix, at: number, gain: number, rng: Rng) {
  const start = Math.floor(at * tapeRate)
  let low = 0
  for (let i = 0; i < 0.11 * tapeRate && start + i < out.length; i++) {
    const v = rng() * 2 - 1
    low += (v - low) * 0.35
    out[start + i] += (v - low) * gain * Math.min(1, i / 60) * Math.exp(-i / (0.03 * tapeRate))
  }
}
function stomp(out: Mix, at: number, gain: number) {
  const start = Math.floor(at * tapeRate)
  for (let i = 0; i < 0.2 * tapeRate && start + i < out.length; i++) {
    const t = i / tapeRate
    out[start + i] += Math.sin(TAU * (52 * t + 1.6 * (1 - Math.exp(-t / 0.02)))) * gain * Math.exp(-t / 0.05)
  }
}

// Guitar chords as the strings really sound them, low to high.
const shapes: Record<string, readonly number[]> = {
  G: [43, 47, 50, 55, 59, 67], C: [48, 52, 55, 60, 64], D: [50, 57, 62, 66], Em: [40, 47, 52, 55, 59, 64],
  Am: [45, 52, 57, 60, 64], A: [45, 52, 57, 61, 64], E: [40, 47, 52, 56, 59, 64], Bm: [47, 54, 59, 62, 66],
}

/** Notes as [beat, midi, beats], from "beat:midi:beats". */
type Note = readonly [number, number, number]
const line = (s: string): Note[] => s.trim().split(/\s+/).map((n) => n.split(':').map(Number) as unknown as Note)

// 1. Thumb and fingers in G, an alternating bass under a tune that comes round four times.
const barTune = [
  line('0:71:1 1:74:1 2:71:.5 2.5:69:.5 3:67:1  4:64:1.5 5.5:67:.5 6:69:2  8:71:1 9:74:1 10:76:1 11:74:1  12:69:3'),
  line('0:71:1 1:74:1 2:76:.5 2.5:74:.5 3:71:1  4:72:1.5 5.5:71:.5 6:67:2  8:66:1 9:69:1 10:72:.5 10.5:71:.5 11:69:1  12:67:3'),
]
function gravelBar(out: Mix, from: number, rng: Rng) {
  const beat = 60 / 92
  const chords = [['G', 'C', 'G', 'D'], ['G', 'C', 'D', 'G'], ['Em', 'C', 'G', 'D'], ['G', 'C', 'D', 'G']]
  let bar = 0
  for (let verse = 0; verse < 2; verse++)
    for (const [k, phrase] of chords.entries()) {
      for (const [i, name] of phrase.entries()) {
        const s = shapes[name], at = from + (bar + i) * 4 * beat
        const fingers = [0, 3, 1, 4, 0, 3, 2, 4]
        for (const [e, f] of fingers.entries()) {
          // Off-beats swing late and soft, and no two plucks land alike.
          const t = at + (e / 2 + (e % 2 ? 0.05 : 0)) * beat + rng() * 0.008
          pluck(out, t, s[Math.min(f, s.length - 1)], 1.5, (e % 2 ? 0.16 : 0.26) * (0.85 + rng() * 0.3), 0.42, rng)
        }
      }
      // The first time through the second pair, the guitar goes on alone.
      if (verse || k < 2)
        for (const [b, m, d] of barTune[k % 2])
          pluck(out, from + (bar * 4 + b) * beat + rng() * 0.01, m, d * beat + 0.5, 0.34, 0.6, rng)
      bar += 4
    }
  for (const [i, m] of shapes.G.entries()) pluck(out, from + bar * 4 * beat + i * 0.045, m, 3.2, 0.24, 0.4, rng)
  return bar * 4 * beat + 3.4
}

// 2. A slow waltz in D for the same guitar.
const waltz = line(
  '0:66:2 2:69:1 3:71:2 5:69:1 6:67:2 8:66:1 9:64:3  12:62:2 14:66:1 15:67:2 17:71:1 18:69:3 21:69:2 23:67:1 ' +
  '24:66:2 26:69:1 27:74:2 29:73:1 30:71:2 32:69:1 33:67:3  36:66:1 37:67:1 38:66:1 39:64:2 41:61:1 42:62:5')
function riverWaltz(out: Mix, from: number, rng: Rng) {
  const beat = 60 / 104
  const chords = ['D', 'G', 'G', 'A', 'D', 'G', 'D', 'A', 'D', 'Bm', 'G', 'G', 'D', 'A', 'D', 'D']
  for (let time = 0; time < 2; time++) {
    const start = from + time * 48 * beat
    for (const [i, name] of chords.entries()) {
      const s = shapes[name], at = start + i * 3 * beat
      pluck(out, at, s[0], 2.2, 0.3, 0.32, rng)
      for (const b of [1, 2]) for (const [j, m] of s.slice(-3).entries()) pluck(out, at + b * beat + j * 0.014 + rng() * 0.006, m, 0.9, 0.12, 0.42, rng)
    }
    for (const [b, m, d] of waltz) {
      pluck(out, start + b * beat, m, d * beat + 0.6, 0.32, 0.6, rng)
      // Second time, a lower string answers the long notes from the chord under them.
      if (!time || d < 2) continue
      const chord = shapes[chords[Math.floor(b / 3)]].map((c) => c % 12)
      let below = m - 5
      while (!chord.includes(below % 12)) below--
      pluck(out, start + b * beat + 0.02, below, d * beat + 0.4, 0.16, 0.45, rng)
    }
  }
  return 96 * beat + 2
}

// 3. A two-step in A: bass on the beat, chop off it, brushes, and a slide guitar.
const slide = [
  line('0:69:1.5 1.5:73:.5 2:76:2 4:78:1 5:76:1 6:73:2  8:74:1.5 9.5:78:.5 10:81:2 12:80:1 13:78:1 14:76:2'),
  line('0:76:1.5 1.5:78:.5 2:76:1 3:73:1 4:69:3 7:71:1  8:73:1 9:71:1 10:68:2 12:69:4'),
]
function fuelStop(out: Mix, from: number, rng: Rng, key = 0, tempo = 118) {
  const beat = 60 / tempo
  const chords = ['A', 'A', 'D', 'E', 'A', 'D', 'E', 'A']
  const steel = [1, 0.42, 0.2, 0.09]
  let bar = 0
  for (let verse = 0; verse < 3; verse++) {
    for (let k = 0; k < 2; k++) {
      const tune = slide[k]
      // The guitar takes the middle verse, an octave down and picked.
      for (const [b, m, d] of tune) {
        const at = from + ((bar + k * 4) * 4 + b) * beat
        if (verse === 1) pluck(out, at, m - 12 + key, d * beat + 0.3, 0.36, 0.7, rng)
        else tone(out, at, m + key, d * beat + 0.12, 0.085, { attack: 0.05, release: 0.12, partials: steel, from: m + key - (d >= 2 ? 2 : 1), glide: 0.07, vibrato: 0.16 })
      }
    }
    for (const [i, name] of chords.entries()) {
      const s = shapes[name].map((m) => m + key), at = from + (bar + i) * 4 * beat
      const root = s[0], fifth = root + (root > 47 ? -5 : 7)
      for (let b = 0; b < 4; b++) {
        const t = at + b * beat
        if (b % 2) {
          for (const [j, m] of s.slice(-4).entries()) pluck(out, t + j * 0.007, m, 0.2, 0.15, 0.62, rng)
          brush(out, t, 0.16, rng)
        } else {
          pluck(out, t, (b ? fifth : root) - (root > 47 ? 12 : 0), 0.62, 0.5, 0.2, rng)
          stomp(out, t, 0.2)
        }
        brush(out, t + beat / 2, 0.06, rng)
      }
    }
    bar += 8
  }
  for (const [i, m] of shapes.A.entries()) pluck(out, from + bar * 4 * beat + i * 0.02, m + key, 2.4, 0.24, 0.5, rng)
  return bar * 4 * beat + 2.6
}

// 4. Slow chords that lean into each other, with a few high notes left to ring.
function lateLight(out: Mix, from: number, rng: Rng) {
  const chords = [[38, 57, 62, 66, 69], [43, 55, 59, 66, 71], [35, 54, 62, 66, 69], [40, 55, 59, 64, 71], [43, 55, 62, 66, 69], [45, 57, 61, 64, 71]]
  const bells = [78, 81, 86, 83, 78, 76, 81, 74]
  const each = 9.2
  const count = chords.length * 2
  for (let i = 0; i < count; i++) {
    const at = from + i * each
    for (const [j, m] of chords[i % chords.length].entries())
      // Two voices a hair apart, so the chord breathes.
      for (const cents of [-0.045, 0.05])
        tone(out, at + j * 0.35, m + cents, each + 3.2 - j * 0.35, j ? 0.034 : 0.06, { attack: 3.4, release: 3.6, partials: j ? [1, 0.22, 0.07] : [1, 0.5, 0.18] })
    for (let b = 0; b < 2; b++)
      if (i && rng() < 0.8) pluck(out, at + 2.1 + b * 3.7 + rng(), bells[(i * 2 + b) % bells.length], 4, 0.13, 0.22, rng)
  }
  return count * each + 4
}

const LEADER = 2.5 // s of clear tape before the music and between the pieces

/** One whole side of a tape. About a second of work, so it is done in a worker (tape.worker.ts). */
export function record(id: TapeId): Float32Array<ArrayBuffer> {
  const rng = random(1997 + tapes.findIndex((t) => t.id === id) * 311)
  const out = new Float32Array(200 * tapeRate)
  let at = LEADER
  const add = (length: number) => (at += length + LEADER)
  if (id === 'gravel-bar') add(gravelBar(out, at, rng)), add(riverWaltz(out, at, rng))
  else if (id === 'fuel-stop') add(fuelStop(out, at, rng)), add(fuelStop(out, at, rng, -2, 96))
  else add(lateLight(out, at, rng))
  return print(out.subarray(0, Math.ceil(at * tapeRate)), rng)
}

// Recorded onto a worn cassette: the lows and the top octave thin out, loud notes round off, the
// level sags for a moment where the oxide has rubbed away, and hiss lies under all of it.
function print(music: Float32Array, rng: Rng) {
  let peak = 0
  for (const v of music) peak = Math.max(peak, Math.abs(v))
  const gain = 1.25 / (peak || 1)
  const out = new Float32Array(music.length)
  const drop = Math.floor(0.09 * tapeRate)
  let low = 0, high = 0, hum = 0, sag = 0, next = Math.floor(9 * tapeRate)
  for (let i = 0; i < music.length; i++) {
    if (i === next) (sag = drop), (next += Math.floor((7 + rng() * 21) * tapeRate))
    const worn = sag > 0 ? 1 - 0.45 * Math.sin((Math.PI * sag--) / drop) : 1
    low += (music[i] * gain - low) * 0.021 // about 75 Hz
    high += (music[i] * gain - low - high) * 0.72 // about 4.5 kHz
    const white = rng() * 2 - 1
    hum += (white - hum) * 0.3
    out[i] = 0.62 * Math.tanh(high * 1.1) * worn + (white - hum) * 0.0075
  }
  return out
}

/** A machine's own noises, short and dry: keys going down and up, the lid, a cassette seating. */
export type Clack = 'down' | 'up' | 'lid' | 'seat'
export function clack(kind: Clack, rate: number): Float32Array<ArrayBuffer> {
  // Each is two or three hits of plastic and sprung steel: [when, how hard, ring in Hz, how long].
  const hits = {
    down: [[0, 0.5, 900, 0.006], [0.021, 1, 1750, 0.009], [0.024, 0.6, 420, 0.016]],
    up: [[0, 0.8, 2300, 0.006], [0.013, 0.5, 1100, 0.009]],
    lid: [[0, 0.5, 700, 0.01], [0.09, 0.8, 520, 0.02], [0.13, 0.3, 610, 0.016]],
    seat: [[0, 0.6, 1300, 0.007], [0.06, 0.9, 380, 0.022], [0.071, 0.5, 2000, 0.005]],
  }[kind]
  const rng = random(kind.charCodeAt(0) * 97 + kind.length)
  const out = new Float32Array(Math.floor(0.26 * rate))
  for (const [at, hard, hz, tau] of hits)
    for (let i = Math.floor(at * rate), n = 0; i < out.length; i++, n++) {
      const t = n / rate
      out[i] += hard * Math.exp(-t / tau) * (0.55 * Math.sin(TAU * hz * t) + 0.45 * (rng() * 2 - 1)) * Math.min(1, n / 8)
    }
  return out
}
