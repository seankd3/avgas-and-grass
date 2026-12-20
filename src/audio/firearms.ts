// Gunfire and gun handling for the walk, synthesized once into sample buffers so a shot at run
// time costs two buffer sources. Plain arithmetic with no WebAudio, so tests and tools can render
// every sound too.
//
// A shot as the shooter hears it, outdoors in a wide valley:
//  - the muzzle blast: a pressure pulse with an instant rise, a broadband crack and the roar of
//    gas behind it, driven into saturation the way the ear (and every microphone) hears it;
//  - the body: a falling low thump you feel in the chest;
//  - the action rattling under recoil;
//  - the tail, a separate buffer: ground, brush and trees close by, then the valley walls
//    answering one after another, duller with distance, over a low rolling rumble.

export const rate = 48000
// The rate of the clip being rendered. Tails hold nothing above 5 kHz, so they render at half rate.
let fs = rate
export type Samples = Float32Array<ArrayBuffer>
export type Clip = { rate: number; channels: Samples[] }

type Rng = () => number
function random(seed: number): Rng {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const vary = (r: Rng, amount: number) => 1 + (r() * 2 - 1) * amount
const samples = (seconds: number) => Math.max(0, Math.round(seconds * fs))

// A second-order filter (RBJ cookbook), in place.
function filter(x: Samples, type: 'lowpass' | 'highpass' | 'bandpass', hz: number, q = Math.SQRT1_2) {
  const w = (2 * Math.PI * Math.min(hz, fs * 0.45)) / fs,
    c = Math.cos(w),
    a = Math.sin(w) / (2 * q)
  let b0: number, b1: number, b2: number
  if (type === 'lowpass') (b0 = (1 - c) / 2), (b1 = 1 - c), (b2 = b0)
  else if (type === 'highpass') (b0 = (1 + c) / 2), (b1 = -(1 + c)), (b2 = b0)
  else (b0 = a), (b1 = 0), (b2 = -a)
  const a0 = 1 + a,
    a1 = (-2 * c) / a0,
    a2 = (1 - a) / a0
  ;(b0 /= a0), (b1 /= a0), (b2 /= a0)
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0
  for (let i = 0; i < x.length; i++) {
    const v = x[i],
      y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
    ;(x2 = x1), (x1 = v), (y2 = y1), (y1 = y)
    x[i] = y
  }
  return x
}
export function peak(x: Samples) {
  let p = 0
  for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i]))
  return p
}
function scale(x: Samples, to: number) {
  const k = to / (peak(x) || 1)
  for (let i = 0; i < x.length; i++) x[i] *= k
  return x
}
// Add y into x from a time on, scaled.
function add(x: Samples, y: Samples, at = 0, gain = 1) {
  const o = samples(at),
    n = Math.min(y.length, x.length - o)
  for (let i = 0; i < n; i++) x[o + i] += y[i] * gain
}
function stereo(seconds: number): Clip {
  return { rate: fs, channels: [new Float32Array(samples(seconds)), new Float32Array(samples(seconds))] }
}
// Place a mono sound in a stereo clip: pan -1 left, 1 right, equal power, unity in the centre.
function place(clip: Clip, x: Samples, at: number, gain: number, pan = 0) {
  const q = ((pan + 1) * Math.PI) / 4
  add(clip.channels[0], x, at, gain * Math.SQRT2 * Math.cos(q))
  add(clip.channels[1], x, at, gain * Math.SQRT2 * Math.sin(q))
}
function normalize(clip: Clip, to: number) {
  const k = to / (Math.max(...clip.channels.map(peak)) || 1)
  for (const c of clip.channels) for (let i = 0; i < c.length; i++) c[i] *= k
  return clip
}

// White noise under an envelope: a linear attack, then an exponential decay.
function noise(r: Rng, seconds: number, attack: number, tau: number) {
  const x = new Float32Array(samples(seconds)),
    k = Math.exp(-1 / (tau * fs)),
    rise = attack > 0 ? 1 / (attack * fs) : 1
  for (let i = 0, e = 1; i < x.length; i++, e *= k) x[i] = (r() * 2 - 1) * Math.min(1, i * rise) * e
  return x
}
// A low thump: a sine falling from f0 toward f1 over `fall`, decaying with tau.
function thump(f0: number, f1: number, fall: number, tau: number, attack = 0.0008) {
  const x = new Float32Array(samples(tau * 7)),
    k = Math.exp(-1 / (tau * fs)),
    kf = Math.exp(-1 / (fall * fs)),
    rise = 1 / (attack * fs)
  let phase = 0
  for (let i = 0, e = 1, sweep = f0 - f1; i < x.length; i++, e *= k, sweep *= kf) {
    phase += (2 * Math.PI * (f1 + sweep)) / fs
    x[i] = Math.sin(phase) * Math.min(1, i * rise) * e
  }
  return x
}

// Steel, brass or polymer struck: damped modes [Hz, decay s, level] behind a contact click.
type Mode = [number, number, number]
type Hit = { modes: Mode[]; click: number; thump?: [number, number, number, number] }
function strike(r: Rng, h: Hit) {
  const longest = Math.max(0.004, ...h.modes.map((m) => m[1]))
  const x = new Float32Array(samples(longest * 6 + 0.01))
  for (const [hz, tau, level] of h.modes) {
    // A decaying sine by recursion: y[n] = 2k·cos(w)·y[n-1] - k²·y[n-2].
    const w = (2 * Math.PI * hz * vary(r, 0.03)) / fs,
      k = Math.exp(-1 / (tau * vary(r, 0.15) * fs)),
      c = 2 * k * Math.cos(w),
      n = Math.min(x.length, samples(tau * 8))
    let y1 = level * vary(r, 0.2) * k * Math.sin(w),
      y2 = 0
    for (let i = 1; i < n; i++) {
      x[i] += y1
      const y = c * y1 - k * k * y2
      ;(y2 = y1), (y1 = y)
    }
  }
  if (h.click) add(x, filter(noise(r, 0.005, 0, 0.0005), 'highpass', 1200), 0, h.click * 2)
  if (h.thump) {
    const [f0, f1, tau, level] = h.thump
    add(x, thump(f0 * vary(r, 0.05), f1, tau * 0.6, tau), 0, level)
  }
  return x
}
// Parts sliding over each other: band-limited noise roughened by grain, swelling over the stroke.
function scrape(r: Rng, seconds: number, hz: number, q: number) {
  const x = filter(noise(r, seconds, 0, 1e9), 'bandpass', hz * vary(r, 0.08), q)
  const grain = filter(noise(r, seconds, 0, 1e9), 'lowpass', 180)
  scale(grain, 1)
  for (let i = 0; i < x.length; i++) x[i] *= Math.sin((Math.PI * i) / x.length) ** 0.6 * (0.35 + 0.65 * Math.abs(grain[i]))
  return scale(x, 1)
}

// What sets the two guns apart. Levels are relative; each layer is normalized before mixing.
type Voice = {
  pulse: number // positive phase of the muzzle pressure pulse, s
  crack: [number, number, number] // level, decay s, high-pass Hz: the broadband snap
  sizzle: [number, number, number] // level, decay s, Hz: gas jetting from a revolver's cylinder gap
  roar: [number, number, number] // level, decay s, low-pass Hz: the gas leaving the muzzle
  boom: [number, number, number] // level, decay s, low-pass Hz: the low blast, wide
  body: [number, number, number, number] // level, start Hz, end Hz, decay s: the chest punch
  drive: number // saturation
  length: number // s of the close sound
  rattle: { at: number; level: number; pan: number; hit: Hit }[] // the action under recoil
  tail: number // s
  echo: number // level of the tail
}
export const voices: Record<'shotgun' | 'revolver', Voice> = {
  // A 12-gauge pump: a deep, wide boom, the forend and magazine tube rattling after it.
  shotgun: {
    pulse: 0.0017,
    crack: [0.75, 0.004, 1500],
    sizzle: [0, 0.01, 5000],
    roar: [0.95, 0.025, 2600],
    boom: [0.75, 0.06, 900],
    body: [0.8, 120, 68, 0.07],
    drive: 2.4,
    length: 0.9,
    rattle: [
      { at: 0.005, level: 0.22, pan: 0.3, hit: { modes: [[380, 0.014, 0.5], [920, 0.009, 0.3]], click: 0.05, thump: [180, 90, 0.035, 0.8] } },
      { at: 0.034, level: 0.13, pan: 0.35, hit: { modes: [[1350, 0.03, 0.5], [2480, 0.022, 0.4], [3900, 0.015, 0.3], [5600, 0.01, 0.2]], click: 0.35 } },
      { at: 0.068, level: 0.08, pan: 0.3, hit: { modes: [[1180, 0.025, 0.5], [2650, 0.018, 0.4], [4300, 0.012, 0.25]], click: 0.3 } },
      { at: 0.115, level: 0.04, pan: 0.45, hit: { modes: [[3100, 0.02, 0.5], [6100, 0.012, 0.35]], click: 0.2 } },
    ],
    tail: 3.2,
    echo: 1.6,
  },
  // A big-bore revolver: a harder, brighter crack with the cylinder gap hissing, a shorter body
  // and the steel frame ringing in the hand.
  revolver: {
    pulse: 0.0009,
    crack: [1, 0.0028, 2400],
    sizzle: [0.45, 0.012, 5500],
    roar: [0.75, 0.015, 3400],
    boom: [0.5, 0.04, 1100],
    body: [0.6, 165, 75, 0.045],
    drive: 3.2,
    length: 0.7,
    rattle: [
      { at: 0.004, level: 0.14, pan: 0.25, hit: { modes: [[520, 0.01, 0.4]], click: 0.05, thump: [240, 120, 0.022, 0.8] } },
      { at: 0.024, level: 0.07, pan: 0.3, hit: { modes: [[2900, 0.06, 0.4], [4700, 0.04, 0.35], [7300, 0.025, 0.25]], click: 0.3 } },
      { at: 0.052, level: 0.05, pan: 0.3, hit: { modes: [[1900, 0.015, 0.4], [3600, 0.01, 0.3]], click: 0.4 } },
    ],
    tail: 2.8,
    echo: 1.4,
  },
}

// The close sound of one shot, and the unsaturated blast the tail is built from.
function blast(v: Voice, r: Rng) {
  const n = samples(v.length)
  const mono = new Float32Array(n)
  const layer = (x: Samples, level: number) => add(mono, scale(x, 1), 0, level * vary(r, 0.1))
  // The pressure pulse: an instant rise, a fall through zero and a shallow suction behind it.
  const T = v.pulse * vary(r, 0.12),
    pulse = new Float32Array(samples(T * 10))
  for (let i = 0; i < pulse.length; i++) pulse[i] = (1 - i / fs / T) * Math.exp((-1.8 * i) / fs / T)
  layer(pulse, 1)
  const [crack, crackTau, crackHz] = v.crack
  layer(filter(noise(r, crackTau * 8, 0.00015, crackTau), 'highpass', crackHz * vary(r, 0.1)), crack)
  const [sizzle, sizzleTau, sizzleHz] = v.sizzle
  if (sizzle) layer(filter(noise(r, sizzleTau * 8, 0.0003, sizzleTau), 'bandpass', sizzleHz * vary(r, 0.1), 0.8), sizzle)
  const [roar, roarTau, roarHz] = v.roar
  const gas = noise(r, roarTau * 8, 0.0004, roarTau)
  layer(filter(filter(gas, 'lowpass', roarHz * vary(r, 0.1)), 'lowpass', roarHz), roar)
  const [body, f0, f1, bodyTau] = v.body
  layer(thump(f0 * vary(r, 0.06), f1 * vary(r, 0.06), bodyTau * 0.35, bodyTau * vary(r, 0.1)), body)
  // The low blast is wide: each ear gets its own.
  const [boom, boomTau, boomHz] = v.boom
  const tau = boomTau * vary(r, 0.12),
    hz = boomHz * vary(r, 0.1)
  const channels = [0, 1].map(() => {
    const x = Float32Array.from(mono)
    add(x, scale(filter(filter(noise(r, tau * 7, 0.002, tau), 'lowpass', hz), 'lowpass', hz), 1), 0, boom * vary(r, 0.1))
    // The ground under the gun answers a few milliseconds later, a little duller.
    add(x, filter(Float32Array.from(x), 'lowpass', 2800), 0.0042 * vary(r, 0.1), 0.45)
    return filter(x, 'highpass', 32)
  })
  const k = 1 / Math.max(...channels.map(peak))
  for (const c of channels) for (let i = 0; i < n; i++) c[i] *= k
  const source = new Float32Array(n)
  for (let i = 0; i < n; i++) source[i] = (channels[0][i] + channels[1][i]) / 2
  // Saturate: the crack flattens and the roar and body crowd up under it.
  const d = v.drive * vary(r, 0.08),
    norm = Math.tanh(d)
  for (const c of channels) for (let i = 0; i < n; i++) c[i] = Math.tanh(c[i] * d) / norm
  const clip: Clip = { rate: fs, channels }
  for (const part of v.rattle) place(clip, strike(r, part.hit), part.at * vary(r, 0.15), part.level * vary(r, 0.15), part.pan)
  return { clip: normalize(clip, 0.9), source }
}

// The valley: walls and spurs at different ranges, [delay s, level, pan]. Each answer comes back
// smeared over a few tens of milliseconds by the rough slope, and duller the farther it went.
const valley: [number, number, number][] = [
  [0.36, 0.34, -0.55],
  [0.61, 0.27, 0.6],
  [0.93, 0.21, -0.2],
  [1.3, 0.16, 0.75],
  [1.71, 0.12, -0.7],
  [2.14, 0.085, 0.3],
  [2.58, 0.055, -0.4],
]
function tail(v: Voice, source: Samples, r: Rng): Clip {
  const clip = stereo(v.tail)
  // Duller copies of the blast for each range: air and ground take the highs first, and the
  // deepest lows of a muzzle blast never make it back off a slope.
  const near = filter(filter(source.slice(0, samples(0.45)), 'highpass', 150), 'highpass', 150)
  const far = [6000, 3500, 2200, 1300].map((hz) => filter(filter(near.slice(), 'lowpass', hz), 'lowpass', hz))
  // Ground, brush, the airplane and the trees nearby: a dense spray of early reflections.
  for (let k = 0; k < 18; k++) {
    const at = 0.009 + 0.2 * ((k + r()) / 18) ** 1.5
    place(clip, far[at < 0.04 ? 0 : at < 0.11 ? 1 : 2], at, 0.17 * Math.sqrt(0.01 / at) * vary(r, 0.35), r() * 1.6 - 0.8)
  }
  for (const [delay, level, pan] of valley) {
    const at = delay * vary(r, 0.04),
      smear = 0.01 + 0.02 * at,
      band = far[at < 0.8 ? 2 : 3]
    for (const [j, share] of [0.45, 0.25, 0.18, 0.12].entries())
      place(clip, band, at + (j ? smear * (j + r()) / 2 : 0), level * share * 1.6 * vary(r, 0.2), Math.max(-1, Math.min(1, pan + (r() - 0.5) * 0.3)))
  }
  // The rumble rolling round the valley under the answers, decorrelated left and right.
  const phases = [r(), r(), r()].map((p) => p * 2 * Math.PI)
  for (const c of clip.channels) {
    const bed = scale(filter(filter(filter(noise(r, v.tail, 0, 1e9), 'lowpass', 700), 'lowpass', 700), 'highpass', 120), 1)
    // The envelope changes slowly: work it out every 64 samples and hold it in between.
    for (let b = 0; b < c.length; b += 64) {
      const t = b / fs
      const rise = Math.min(1, Math.max(0, (t - 0.12) / 0.38)),
        swell = valley.reduce((s, [at, level]) => s + level * Math.exp(-(((t - at - 0.05) / 0.11) ** 2)), 0),
        roll = 0.7 + 0.3 * Math.sin(4.4 * t + phases[0]) * Math.sin(8.2 * t + phases[1]) + 0.1 * Math.sin(13 * t + phases[2]),
        e = 0.075 * (rise * rise * (3 - 2 * rise) * Math.exp(-Math.max(0, t - 0.5) / 0.9) * roll + swell * 0.5)
      for (let i = b; i < Math.min(c.length, b + 64); i++) c[i] += bed[i] * e
    }
    filter(c, 'highpass', 90)
    // Fade the last of it out so the buffer ends in silence.
    const fade = samples(0.6)
    for (let i = 0; i < fade; i++) c[c.length - 1 - i] *= (1 - Math.cos((Math.PI * i) / fade)) / 2
    for (let i = 0; i < c.length; i++) c[i] *= v.echo
  }
  return clip
}

// Gun handling. Each is a list of struck parts and slides at times; `pan` leans toward the right hand.
type Part = { at: number; level: number; pan?: number } & ({ hit: Hit } | { slide: [number, number, number] })
function handling(r: Rng, seconds: number, level: number, parts: Part[]): Clip {
  const clip = stereo(seconds)
  for (const p of parts) {
    const at = p.at * vary(r, 0.05),
      pan = (p.pan ?? 0.2) + (r() - 0.5) * 0.1
    if ('hit' in p) place(clip, strike(r, p.hit), at, p.level * vary(r, 0.12), pan)
    else place(clip, scrape(r, p.slide[0] * vary(r, 0.08), p.slide[1], p.slide[2]), at, p.level * vary(r, 0.15), pan)
  }
  return normalize(clip, level * vary(r, 0.06))
}
const steel = (hz: number, tau: number, n = 3): Mode[] =>
  [1, 1.62, 2.41, 3.33, 4.5].slice(0, n).map((k, i) => [hz * k, tau / (1 + i * 0.45), 0.5 - i * 0.08])

const handlingSounds = {
  // Rack back: the action unlocks, the hull flicks out, the bolt hits the rear; then forward and lock.
  pump: (r: Rng) =>
    handling(r, 0.6, 0.6, [
      { at: 0, level: 0.35, hit: { modes: steel(3300, 0.008), click: 0.5, thump: [260, 180, 0.012, 0.25] } },
      { at: 0.008, level: 0.11, slide: [0.16, 1600, 1.2] },
      { at: 0.1, level: 0.12, pan: 0.5, hit: { modes: [[1500, 0.006, 0.5], [2700, 0.004, 0.4]], click: 0.3 } },
      { at: 0.185, level: 0.6, hit: { modes: steel(850, 0.02, 4), click: 0.7, thump: [170, 110, 0.03, 0.5] } },
      { at: 0.205, level: 0.08, slide: [0.15, 1300, 1.2] },
      { at: 0.375, level: 0.75, hit: { modes: steel(1050, 0.024, 5), click: 0.8, thump: [150, 95, 0.035, 0.55] } },
    ]),
  // A shell pushed past the loading gate into the magazine.
  insert: (r: Rng) =>
    handling(r, 0.28, 0.34, [
      { at: 0, level: 0.12, slide: [0.07, 2300, 1.5] },
      { at: 0.06, level: 0.35, hit: { modes: steel(2600, 0.007), click: 0.5 } },
      { at: 0.085, level: 0.25, hit: { modes: [[700, 0.01, 0.4], [1400, 0.007, 0.3]], click: 0.2, thump: [220, 150, 0.02, 0.3] } },
    ]),
  // An empty chamber: trigger, then the firing pin snapping forward.
  dryShotgun: (r: Rng) =>
    handling(r, 0.2, 0.4, [
      { at: 0, level: 0.15, hit: { modes: [[4100, 0.004, 0.5]], click: 0.3 } },
      { at: 0.014, level: 0.5, hit: { modes: steel(1900, 0.012), click: 0.6, thump: [300, 200, 0.01, 0.2] } },
    ]),
  // A double-action pull on an empty cylinder: the pawl turns it, the bolt drops, the hammer falls.
  dryRevolver: (r: Rng) =>
    handling(r, 0.4, 0.42, [
      { at: 0, level: 0.1, hit: { modes: [[5200, 0.005, 0.4], [7800, 0.003, 0.3]], click: 0.3 } },
      { at: 0.01, level: 0.025, slide: [0.16, 4200, 3] },
      ...[0.05, 0.088, 0.12].map((at) => ({ at, level: 0.05, hit: { modes: [[6100, 0.003, 0.4]] as Mode[], click: 0.2 } })),
      { at: 0.15, level: 0.2, hit: { modes: [[3800, 0.008, 0.4], [6300, 0.005, 0.3]], click: 0.4 } },
      { at: 0.19, level: 0.55, hit: { modes: steel(1650, 0.02, 4), click: 0.8, thump: [320, 220, 0.012, 0.25] } },
    ]),
  // The latch pushed, the crane swinging out to its stop, the cylinder freewheeling.
  open: (r: Rng) =>
    handling(r, 0.48, 0.3, [
      { at: 0, level: 0.18, hit: { modes: [[3600, 0.006, 0.4], [5900, 0.004, 0.3]], click: 0.4 } },
      { at: 0.02, level: 0.05, slide: [0.16, 1800, 1] },
      { at: 0.19, level: 0.3, hit: { modes: steel(1300, 0.015), click: 0.5 } },
      ...[0, 1, 2, 3, 4, 5].map((k) => ({ at: 0.21 + 0.03 * k * (1 + k * 0.25), level: 0.04 * (1 - k / 7), hit: { modes: [[5400, 0.003, 0.5]] as Mode[], click: 0.2 } })),
    ]),
  // The ejector rod drives the star; the empties tumble out, chiming, and land on the gravel.
  eject: (r: Rng) =>
    handling(r, 0.95, 0.26, [
      { at: 0, level: 0.07, slide: [0.09, 2600, 1.5] },
      { at: 0.085, level: 0.2, hit: { modes: [[2100, 0.01, 0.4], [3900, 0.008, 0.3]], click: 0.4 } },
      ...[0, 1, 2, 3, 4, 5].flatMap((k) => {
        const hz = 4200 + r() * 1000
        return [
          { at: 0.11 + r() * 0.16, level: 0.06 + r() * 0.04, pan: r() - 0.3, hit: { modes: [[hz, 0.04, 0.5], [hz * 2.3, 0.025, 0.35], [hz * 3.9, 0.015, 0.2]] as Mode[], click: 0.3 } },
          { at: 0.44 + k * 0.04 + r() * 0.06, level: 0.04, pan: r() - 0.3, hit: { modes: [[1800 + r() * 600, 0.008, 0.3], [3500, 0.006, 0.2], [hz, 0.02, 0.15]] as Mode[], click: 0.25 } },
        ]
      }),
    ]),
  // A speed loader: six rounds slide into their chambers and the knob lets them go.
  load: (r: Rng) =>
    handling(r, 0.3, 0.26, [
      { at: 0, level: 0.05, slide: [0.06, 3000, 1.2] },
      ...[0, 1, 2, 3, 4, 5].map(() => ({ at: 0.02 + r() * 0.05, level: 0.05, hit: { modes: [[4800 + r() * 800, 0.006, 0.4]] as Mode[], click: 0.2 } })),
      { at: 0.1, level: 0.2, hit: { modes: [[2400, 0.008, 0.4], [4100, 0.006, 0.3]], click: 0.4 } },
    ]),
  // The cylinder swung home: the crane locks and the bolt ticks into a notch.
  close: (r: Rng) =>
    handling(r, 0.3, 0.42, [
      { at: 0, level: 0.05, slide: [0.05, 1500, 1] },
      { at: 0.06, level: 0.5, hit: { modes: steel(1450, 0.018, 4), click: 0.7, thump: [260, 170, 0.015, 0.3] } },
      { at: 0.1, level: 0.08, hit: { modes: [[5100, 0.004, 0.4]], click: 0.3 } },
    ]),
}

// Every sound and how many variants of it to keep, shots first so they are ready soonest.
const recipes = {
  shotgun: { variants: 4, render: (r: Rng) => blast(voices.shotgun, r).clip },
  revolver: { variants: 4, render: (r: Rng) => blast(voices.revolver, r).clip },
  shotgunTail: { variants: 2, rate: rate / 2, render: (r: Rng) => tail(voices.shotgun, blast(voices.shotgun, r).source, r) },
  revolverTail: { variants: 2, rate: rate / 2, render: (r: Rng) => tail(voices.revolver, blast(voices.revolver, r).source, r) },
  ...Object.fromEntries(Object.entries(handlingSounds).map(([name, render]) => [name, { variants: name === 'eject' || name === 'load' ? 2 : 3, render }])),
} as Record<'shotgun' | 'revolver' | 'shotgunTail' | 'revolverTail' | keyof typeof handlingSounds, { variants: number; rate?: number; render: (r: Rng) => Clip }>
export type FirearmSound = keyof typeof recipes
export const firearmSounds = Object.keys(recipes) as FirearmSound[]
export const variants = (name: FirearmSound) => recipes[name].variants

// One variant, the same every time.
export function render(name: FirearmSound, variant = 0): Clip {
  let seed = 2166136261
  for (const ch of name) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619)
  const recipe = recipes[name]
  fs = recipe.rate ?? rate
  try {
    return recipe.render(random(seed + variant * 7919))
  } finally {
    fs = rate
  }
}

// The gun bus limiter: straight up to 0.8, then bending smoothly toward 0.99, so a shot over the
// tail of the last one is loud but never clips. As a WaveShaper curve it covers ±clipRange.
export const clipRange = 2
export function softClip(x: number) {
  const a = Math.abs(x)
  return a <= 0.8 ? x : Math.sign(x) * (0.8 + 0.19 * Math.tanh((a - 0.8) / 0.19))
}
export function clipCurve(points = 2049) {
  const c = new Float32Array(points)
  for (let i = 0; i < points; i++) c[i] = softClip(clipRange * ((2 * i) / (points - 1) - 1))
  return c
}

// Warm the first variant of everything, then the rest. Only one clip is in flight at a time.
export type ClipRequest = readonly [name: FirearmSound, variant: number]
const key = (name: FirearmSound, v: number) => `${name}:${v}`
const warmOrder = firearmSounds
  .flatMap((name) => Array.from({ length: variants(name) }, (_, v): ClipRequest => [name, v]))
  .sort((a, b) => a[1] - b[1])
  .map(request => ({ request, id: key(...request) }))

export function firearms() {
  const clips = new Map<string, Clip>(),
    last = new Map<FirearmSound, number>()
  const get = (name: FirearmSound, v: number) => {
    const id = key(name, v)
    let clip = clips.get(id)
    if (!clip) clips.set(id, (clip = render(name, v)))
    return clip
  }
  let cancelWarm: (() => void) | undefined
  return {
    // A variant, not the same one twice running, chosen among those already rendered.
    pick(name: FirearmSound) {
      const all = Array.from({ length: recipes[name].variants }, (_, v) => v)
      const ready = all.filter((v) => clips.has(key(name, v)))
      const choices = (ready.length ? ready : [0]).filter((v, _, list) => list.length < 2 || v !== last.get(name))
      const v = choices[Math.floor(Math.random() * choices.length)]
      last.set(name, v)
      return get(name, v)
    },
    // The worker imports this renderer, so its creator lives with the player.
    warm(createWorker?: () => Worker) {
      if (cancelWarm || clips.size === warmOrder.length) return
      let worker: Worker | undefined
      let timer: ReturnType<typeof setTimeout>
      function release() {
        worker?.terminate()
        worker = undefined
      }
      cancelWarm = () => {
        clearTimeout(timer)
        release()
        cancelWarm = undefined
      }
      function advance() {
        if (clips.size === warmOrder.length) cancelWarm?.()
        else timer = setTimeout(step, 50)
      }
      function fallback() {
        if (!worker) return
        clearTimeout(timer)
        release()
        advance()
      }
      function step() {
        // Skip clips rendered on demand or saved from a previous player instance.
        const next = warmOrder.find(({ id }) => !clips.has(id))
        if (!next) return cancelWarm?.()
        if (!worker) {
          get(...next.request)
          return advance()
        }
        worker.onmessage = ({ data }: MessageEvent<Clip>) => {
          if (!worker) return
          clearTimeout(timer)
          // Playback may have beaten the worker. Keep the object already used by Web Audio.
          if (!clips.has(next.id)) clips.set(next.id, data)
          advance()
        }
        // Release a stalled worker even if it never reports an error.
        timer = setTimeout(fallback, 10000)
        try {
          worker.postMessage(next.request)
        } catch {
          fallback()
        }
      }
      timer = setTimeout(() => {
        try {
          worker = createWorker?.()
        } catch {
          // Workers can be unavailable or blocked. Keep the original paced warm-up.
        }
        if (worker) worker.onerror = worker.onmessageerror = fallback
        step()
      }, 1000)
    },
    stopWarming() {
      cancelWarm?.()
    },
  }
}

// Player rebuilds reuse completed clips until the renderer itself changes.
export const firearmBank = firearms()
