// The airplane's continuous sound, synthesized sample by sample in an AudioWorklet: engine,
// propeller, airframe, ground and stall warning. Everything lives inside `aircraftSynth` so the
// function's source can be loaded into the worklet as a blob (no extra build step, no network),
// and the same code runs in Node for tests, where it simply returns the synth class.

declare const registerProcessor: (name: string, processor: unknown) => void
declare const AudioWorkletProcessor: { new (): { port: MessagePort } }
declare const sampleRate: number

export const processorName = 'gg-aircraft'

// Unsuffixed controls are the left wheel and support single-surface offline renders.
export const wheelSuffixes = ['', 'Right', 'Tail'] as const
const wheelParams = [
  'wheel', 'gravel', 'bumpy', 'brake', 'impact', 'impactLevel',
  'textureHz', 'textureQ', 'textureGain', 'moisture', 'waterRush', 'scrub', 'pressure',
] as const

/** Control inputs, one value per render block. */
export const controls = [
  'rpm', // crankshaft rpm
  'combustion', // power stroke strength, 0 not firing
  'rough', // 0 smooth, 1 misfiring and uneven
  'starter', // starter motor engaged, 0..1
  'cooling', // cooling ticks per second
  'throttle', // throttle opening, 0..1
  'airspeed', // m/s
  'load', // prop thrust loading, 0..1
  'asym', // prop disk asymmetry from yaw and angle of attack, 0..1
  'door', // door or window open, 0..1
  ...wheelSuffixes.flatMap(side => wheelParams.map(key => `${key}${side}` as const)),
  'buffetLeft', 'buffetRight', // separated flow over the fabric of each wing
  'stall', // stall warning vane, 0..1
  'reed', // 0 electric horn, 1 reed whistle
  'rain', // rainfall, 0 dry to 1 a downpour
  'snow', // snowfall, 0..1: hushes the wind and the river
  'wind', // wind over the land, 0 calm to 1 a gale in the spruce
  'river', // a braided river nearby, 0..1
  'agl', // height above the ground, m: trees, river and splashes fade with it
  'shelter', // 1 in the cabin under the wing, 0 in the open away from the airplane
] as const
export type Control = (typeof controls)[number]

/** Output buses, with a channel for each spatial source. */
export const outputs = [
  ['exhaust', 2], // left and right exhaust stacks
  ['mechanical', 1], // valve train, induction, starter, cooling ticks
  ['prop', 1],
  ['air', 2], // wind, fabric, whistles, open door
  ['ground', 3], // tires, gravel, gear rattle, brakes, touchdown
  ['warning', 1], // stall horn
  ['weather', 2], // rain on the airframe and in the open, wind in the trees, the river
] as const

export type Synth = {
  render(out: Float32Array[][], frames: number, values: Record<Control, number>): void
}

export function aircraftSynth(names: readonly string[]): new (rate: number, seed?: number) => Synth {
  const TAU = Math.PI * 2
  const clamp = (x: number, lo = 0, hi = 1) => (x < lo ? lo : x > hi ? hi : x)
  const smoothstep = (a: number, b: number, x: number) => {
    const t = clamp((x - a) / (b - a))
    return t * t * (3 - 2 * t)
  }

  // Every control is held to a physical range, and anything not a number reads as 0, so a bad
  // value from the game can never put NaN into a filter's state, where it would stay for good.
  // Controls not listed run 0..1; the suffixed wheel controls share their base name's range.
  const ranges: Record<string, [number, number]> = {
    rpm: [0, 6000],
    cooling: [0, 60],
    airspeed: [0, 120],
    wheel: [0, 100],
    impact: [-1e9, 1e9],
    impactLevel: [0, 20],
    textureHz: [0, 20000],
    textureQ: [0, 30],
    agl: [0, 1e5],
  }
  const rangeOf = (name: string) => ranges[name.replace(/(Right|Tail)$/, '')] ?? [0, 1]

  // xorshift32. The state lives in a typed array so the audio thread never allocates.
  class Rng {
    s = new Uint32Array(1)
    constructor(seed: number) {
      this.s[0] = seed >>> 0 || 1
    }
    next() {
      let x = this.s[0]
      x ^= x << 13
      x ^= x >>> 17
      x ^= x << 5
      this.s[0] = x
      return this.s[0] / 4294967296
    }
    bi() {
      return this.next() * 2 - 1
    }
  }

  // RBJ biquad, direct form I.
  class Biquad {
    b0 = 1
    b1 = 0
    b2 = 0
    a1 = 0
    a2 = 0
    x1 = 0
    x2 = 0
    y1 = 0
    y2 = 0
    rate: number
    constructor(rate: number, type?: string, f?: number, q?: number, gain?: number) {
      this.rate = rate
      if (type) this.set(type, f!, q ?? 0.707, gain ?? 0)
    }
    set(type: string, f: number, q: number, gain = 0) {
      const w = (TAU * clamp(f, 5, this.rate * 0.45)) / this.rate
      const cos = Math.cos(w),
        alpha = Math.sin(w) / (2 * q)
      let b0 = 0,
        b1 = 0,
        b2 = 0,
        a0 = 1,
        a1 = 0,
        a2 = 0
      if (type === 'lowpass') {
        b0 = b2 = (1 - cos) / 2
        b1 = 1 - cos
        a0 = 1 + alpha
        a1 = -2 * cos
        a2 = 1 - alpha
      } else if (type === 'highpass') {
        b0 = b2 = (1 + cos) / 2
        b1 = -(1 + cos)
        a0 = 1 + alpha
        a1 = -2 * cos
        a2 = 1 - alpha
      } else if (type === 'bandpass') {
        // Constant 0 dB peak gain.
        b0 = alpha
        b2 = -alpha
        a0 = 1 + alpha
        a1 = -2 * cos
        a2 = 1 - alpha
      } else if (type === 'peak') {
        const A = Math.pow(10, gain / 40)
        b0 = 1 + alpha * A
        b1 = -2 * cos
        b2 = 1 - alpha * A
        a0 = 1 + alpha / A
        a1 = -2 * cos
        a2 = 1 - alpha / A
      }
      this.b0 = b0 / a0
      this.b1 = b1 / a0
      this.b2 = b2 / a0
      this.a1 = a1 / a0
      this.a2 = a2 / a0
      return this
    }
    run(x: number) {
      const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2
      this.x2 = this.x1
      this.x1 = x
      this.y2 = this.y1
      this.y1 = y
      // Flush denormals so silent filters stay cheap.
      if (y > -1e-15 && y < 1e-15) this.y1 = 0
      return y
    }
  }

  // A struck mode: a decaying sine you can excite with impulses (ticks, clanks, thumps).
  class Mode {
    re = 0
    im = 0
    cr = 1
    ci = 0
    rate: number
    constructor(rate: number, f: number, decay: number) {
      this.rate = rate
      this.tune(f, decay)
    }
    tune(f: number, decay: number) {
      const r = Math.exp(-1 / (decay * this.rate)),
        w = (TAU * f) / this.rate
      this.cr = r * Math.cos(w)
      this.ci = r * Math.sin(w)
    }
    strike(a: number) {
      this.im += a
    }
    // Starts from zero (sine phase) instead of a step: a thump without a click on top.
    pluck(a: number) {
      this.re += a
    }
    run() {
      if (this.im < 1e-7 && this.im > -1e-7 && this.re < 1e-7 && this.re > -1e-7) return (this.re = this.im = 0)
      const re = this.re * this.cr - this.im * this.ci
      this.im = this.re * this.ci + this.im * this.cr
      this.re = re
      return this.im
    }
  }

  // Paul Kellet's economy pink noise.
  class Pink {
    b0 = 0
    b1 = 0
    b2 = 0
    rng: Rng
    constructor(rng: Rng) {
      this.rng = rng
    }
    run() {
      const w = this.rng.bi()
      this.b0 = 0.99765 * this.b0 + w * 0.099046
      this.b1 = 0.963 * this.b1 + w * 0.2965164
      this.b2 = 0.57 * this.b2 + w * 1.0526913
      return (this.b0 + this.b1 + this.b2 + w * 0.1848) * 0.2
    }
  }

  // A slowly wandering value in 0..1: gusts, turbulence on the fabric, whistle lock-in.
  // Twice low-passed white noise, normalized and squashed into range. None of them moves faster
  // than a few hertz, so each steps once per render block and is interpolated across it.
  const controlBlock = 128
  class Wander {
    a: number
    gain: number
    y1 = 0
    y2 = 0
    rng: Rng
    from = 0.5
    to = 0.5
    constructor(rng: Rng, hz: number, rate: number) {
      this.rng = rng
      this.a = Math.exp((-TAU * hz * controlBlock) / rate)
      this.gain = 1.6 / Math.sqrt((1 - this.a) / (1 + this.a) / 3)
    }
    step() {
      this.from = this.to
      this.y1 = this.a * this.y1 + (1 - this.a) * this.rng.bi()
      this.y2 = this.a * this.y2 + (1 - this.a) * this.y1
      this.to = 0.5 + 0.5 * Math.tanh(this.y2 * this.gain)
    }
    at(f: number) {
      return this.from + (this.to - this.from) * f
    }
  }

  // PolyBLEP correction for a step at phase 0 of a naive waveform.
  const blep = (t: number, dt: number) => {
    if (t < dt) {
      t /= dt
      return t + t - t * t - 1
    }
    if (t > 1 - dt) {
      t = (t - 1) / dt
      return t * t + t + t + 1
    }
    return 0
  }

  const THUMP_GAINS = [1, 0.6, 0.35]

  class Wheel {
    // Ground
    rumble: Biquad
    rumble2: Biquad
    rattle: Mode[]
    stones: Mode[]
    tick: Biquad
    tickEnv = 0
    crunch: Biquad
    crunchLp: Biquad
    crunchEnv = 0
    swish: Biquad
    squealPhase = 0
    squealOn: Wander
    grind: Biquad
    thumpModes: Mode[]
    thumpNoise = 0
    thumpLp: Biquad
    chirp: Biquad
    chirpEnv = 0
    lastImpact = 0
    wet: Biquad
    rng: Rng
    side: string
    active = 0
    // Precomputed control keys and rate-scaled envelope decays (zero alloc per render block).
    kWheel: string
    kImpact: string
    kImpactLevel: string
    kGravel: string
    kBumpy: string
    kBrake: string
    kMoisture: string
    kWaterRush: string
    kScrub: string
    kTextureGain: string
    kTextureHz: string
    kTextureQ: string
    kPressure: string
    crunchDecay: number
    tickDecay: number
    thumpDecay: number
    chirpDecay: number
    lastTexHz = NaN
    lastTexQ = NaN
    lastRoll = NaN
    lastBumpy = NaN

    constructor(rate: number, rng: Rng, side: string) {
      this.rng = rng
      this.side = side
      this.kWheel = 'wheel' + side
      this.kImpact = 'impact' + side
      this.kImpactLevel = 'impactLevel' + side
      this.kGravel = 'gravel' + side
      this.kBumpy = 'bumpy' + side
      this.kBrake = 'brake' + side
      this.kMoisture = 'moisture' + side
      this.kWaterRush = 'waterRush' + side
      this.kScrub = 'scrub' + side
      this.kTextureGain = 'textureGain' + side
      this.kTextureHz = 'textureHz' + side
      this.kTextureQ = 'textureQ' + side
      this.kPressure = 'pressure' + side
      const scale = 44100 / rate
      this.crunchDecay = Math.pow(0.9975, scale)
      this.tickDecay = Math.pow(0.985, scale)
      this.thumpDecay = Math.pow(0.9992, scale)
      this.chirpDecay = Math.pow(0.9994, scale)
      const bq = (type: string, f: number, q: number) => new Biquad(rate, type, f, q)
      this.wet = bq('bandpass', 4600, 0.75)
      this.rumble = bq('lowpass', 60, 0.9)
      this.rumble2 = bq('bandpass', 32, 2)
      // Bungee cord gear legs and brake hardware.
      this.rattle = [430, 615, 980, 1370].map((f) => new Mode(rate, f, 0.022))
      // Stones flicked against the fabric belly: each one retunes a heavily damped panel, so the
      // hits are dull taps, never a run of pitched blips.
      this.stones = [0, 1, 2].map(() => new Mode(rate, 300, 0.005))
      this.tick = bq('lowpass', 2600, 0.7)
      this.crunch = bq('highpass', 350, 0.7)
      this.crunchLp = bq('lowpass', 2200, 0.7)
      this.swish = bq('bandpass', 3200, 0.9)
      this.squealOn = new Wander(rng, 2.5, rate)
      this.grind = bq('bandpass', 900, 2)
      this.thumpModes = [new Mode(rate, 52, 0.11), new Mode(rate, 96, 0.07), new Mode(rate, 175, 0.045)]
      this.thumpLp = bq('lowpass', 700, 0.7)
      this.chirp = bq('bandpass', 1250, 3)
    }

    render(ground: Float32Array, frames: number, v: Record<string, number>, rate: number, time: number) {
      const { side, rng } = this
      const roll = v[this.kWheel], impact = v[this.kImpact]
      // Let resonances die away, then skip unloaded wheels in flight.
      if (roll > 0.05 || impact !== this.lastImpact) this.active = rate * 1.5
      if (this.active <= 0) {
        ground.fill(0)
        return
      }
      this.active -= frames
      const gravel = v[this.kGravel], bumpy = v[this.kBumpy], brake = v[this.kBrake]
      const moisture = v[this.kMoisture], scrub = v[this.kScrub]
      const waterRush = v[this.kWaterRush] ?? 0
      const textureGain = v[this.kTextureGain]
      const texHz = v[this.kTextureHz]
      const texQ = v[this.kTextureQ]
      const pressure = texHz ? v[this.kPressure] : 1
      const { throttle, load } = v
      const swishHz = texHz || 3200
      const swishQ = texQ || 0.9
      if (swishHz !== this.lastTexHz || swishQ !== this.lastTexQ) {
        this.lastTexHz = swishHz
        this.lastTexQ = swishQ
        this.swish.set('bandpass', swishHz, swishQ)
      }
      this.squealOn.step()
      if (roll !== this.lastRoll || bumpy !== this.lastBumpy) {
        this.lastRoll = roll
        this.lastBumpy = bumpy
        this.rumble.set('lowpass', 45 + roll * 4 + bumpy * 30, 0.9)
        this.crunch.set('highpass', 350 + roll * 15, 0.7)
      }
      if (impact !== this.lastImpact) {
        this.lastImpact = impact
        const level = clamp(v[this.kImpactLevel] / 2.5, 0, 1.6)
        for (let i = 0; i < 3; i++) this.thumpModes[i].strike(level * THUMP_GAINS[i])
        this.thumpNoise = level
        for (const m of this.rattle) m.strike(level * 0.25 * rng.next())
        this.chirpEnv = level * clamp(roll / 20) * (1 - gravel * 0.6)
        this.crunchEnv += level * gravel
      }
      for (let i = 0; i < frames; i++) {
        const frac = i / frames
        // ---------- Ground ----------
        let g = 0
        if (roll > 0.05 || this.crunchEnv > 1e-4) {
          const moving = smoothstep(0.05, 3, roll)
          const rumble = this.rumble.run(rng.bi()) * moving * (0.12 + 0.5 * bumpy + 0.15 * gravel) * (0.4 + roll / 25)
          const thud = this.rumble2.run(rng.bi()) * moving * bumpy * 0.8
          // The gear legs and brake hardware clank over a sharp bump now and then: about once a
          // second rolling fast on gravel, a few times a second on rough ground.
          if (rng.next() < ((roll / 30) * (0.15 + bumpy) * 6) / rate) {
            const m = this.rattle[Math.floor(rng.next() * 4)]
            m.strike((0.03 + 0.1 * bumpy) * (0.5 + rng.next()))
          }
          // Gravel under big soft tyres: a dull crunch of stones rolled over, heard through the floor.
          const crunchRate = gravel * roll * 20
          if (rng.next() < crunchRate / rate) this.crunchEnv += 0.04 + 0.08 * rng.next()
          // Stones flicked against the fabric belly by the tyres and the prop wash: a tap and a thump.
          const flung = gravel * (roll * 1.6 + throttle * smoothstep(0.1, 0.5, load) * 6)
          if (rng.next() < flung / rate) {
            const m = this.stones[Math.floor(rng.next() * this.stones.length)]
            m.tune(150 + 350 * rng.next(), 0.003 + 0.004 * rng.next())
            const a = 0.06 + 0.12 * rng.next()
            m.pluck(a)
            this.tickEnv += a * 0.7
          }
          this.crunchEnv *= this.crunchDecay
          const crunch = this.crunchLp.run(this.crunch.run(rng.bi())) * this.crunchEnv * 0.5
          const grain = this.swish.run(rng.bi()) * textureGain * (1 + scrub * 1.5)
          // The water sheet masks some tread noise. Use the same excitation
          // as the thin wet film so the gear rattle keeps its own timing.
          const spray = this.wet.run(rng.bi()) * (moisture * clamp(roll / 22) * 0.115 + .31 * waterRush)
          const swish = (grain * (1 - .48 * waterRush) + spray) * moving
          g = rumble + thud + crunch + swish
        }
        for (const m of this.rattle) g += m.run()
        for (const m of this.stones) g += m.run()
        if (this.tickEnv > 1e-4) {
          g += this.tick.run(rng.bi()) * this.tickEnv
          this.tickEnv *= this.tickDecay
        }
        // Brakes squeal near walking pace and grind faster.
        if (brake > 0.01 && roll > 0.2) {
          const slow = smoothstep(0.2, 1.5, roll) * (1 - smoothstep(6, 14, roll))
          const on = smoothstep(0.45, 0.65, this.squealOn.at(frac))
          this.squealPhase += (2950 + 120 * Math.sin(TAU * 5.3 * (time + i / rate))) / rate
          this.squealPhase -= Math.floor(this.squealPhase)
          const sq = Math.sin(TAU * this.squealPhase) + 0.3 * Math.sin(2 * TAU * this.squealPhase)
          g += sq * brake * slow * on * 0.05 + this.grind.run(rng.bi()) * brake * smoothstep(0.2, 4, roll) * 0.08
        }
        // Touchdown: the airframe thumps on the bungees, the tires chirp or the gravel sprays.
        let thump = 0
        for (const m of this.thumpModes) thump += m.run()
        if (this.thumpNoise > 1e-4) {
          thump += this.thumpLp.run(rng.bi()) * this.thumpNoise
          this.thumpNoise *= this.thumpDecay
        }
        if (this.chirpEnv > 1e-4) {
          thump += this.chirp.run(rng.bi()) * this.chirpEnv * 0.5
          this.chirpEnv *= this.chirpDecay
        }
        // Bound simultaneous hard impacts before the three sources reach the cabin mix.
        ground[i] = Math.tanh(g * pressure + thump * (side === 'Tail' ? 0.19 : 0.42))
      }
    }
  }

  // The weather and the wilderness around the airplane, as a stereo bed for the environment bus
  // (the mixer puts it in the cabin or outside):
  //  - rain on the airframe: sharp ticks on the Plexiglas windshield and skylight and the
  //    aluminium leading edges, harder the faster the airplane flies into it; a drum patter on the
  //    taut doped fabric of the wing overhead and the fuselage; a roar when it pours
  //  - rain in the open: a wash of drops on gravel, moss and spruce, with plinks in the puddles
  //  - wind soughing through the spruce in gusts, and the trunks' low rumble
  //  - snow: a faint whisper of flakes, and a hush that dulls the wind and the river
  //  - a braided river over its gravel bars: a broad rush with bubbling in the riffles
  // Trees, river and ground splashes are heard near the ground and fade with height. It has its
  // own noise generator, so the airplane sounds sample for sample the same in any weather, and it
  // writes exact zeros and does no work once everything is at rest.
  class Weather {
    rng: Rng
    rate: number
    active = 0
    // Rain on the airframe
    glass: Mode[]
    glassPan = new Float64Array(8)
    nextGlass = 0
    panels: Mode[]
    panelPan = [0.25, 0.75, 0.35, 0.65, 0.15, 0.85, 0.45, 0.55]
    tick: Biquad[]
    tickEnv = 0
    sheet: Biquad[]
    // Rain in the open
    washHp: Biquad[]
    washLp: Biquad[]
    plinks: Mode[]
    plinkPan = new Float64Array(6)
    nextPlink = 0
    // Wind in the spruce
    pink: Pink[]
    needles: Biquad[]
    trunks: Biquad[]
    gusts: Wander[]
    swirl: Wander
    // Snow
    flakes: Biquad[]
    // River
    riverBody: Biquad[]
    riverMid: Biquad[]
    riverTop: Biquad[]
    bubbles: Mode[]
    bubblePan = new Float64Array(6)
    nextBubble = 0
    lap: Wander
    // Struck panels all start the same way and would leave the bed a little off centre.
    dcGain: number
    dc = [0, 0, 0, 0] // last input and output, left then right

    constructor(rate: number, rng: Rng) {
      this.rate = rate
      this.rng = rng
      const bq = (type: string, f: number, q: number) => new Biquad(rate, type, f, q)
      const pair = (type: string, f: number, q: number) => [bq(type, f, q), bq(type, f * 1.04, q)]
      this.glass = Array.from({ length: 8 }, () => new Mode(rate, 3000, 0.002))
      // Fabric panels between the wing ribs and the fuselage stringers, tight from the dope.
      this.panels = [128, 161, 196, 237, 282, 333, 391, 452].map((f, i) => new Mode(rate, f, 0.042 - i * 0.003))
      this.tick = pair('highpass', 1800, 0.7)
      this.sheet = pair('bandpass', 620, 0.6)
      this.washHp = pair('highpass', 420, 0.7)
      this.washLp = pair('lowpass', 6200, 0.6)
      this.plinks = Array.from({ length: 6 }, () => new Mode(rate, 2000, 0.01))
      this.pink = [new Pink(rng), new Pink(rng)]
      this.needles = pair('bandpass', 500, 0.7)
      this.trunks = pair('lowpass', 150, 0.8)
      this.gusts = [new Wander(rng, 0.11, rate), new Wander(rng, 0.13, rate)]
      this.swirl = new Wander(rng, 0.6, rate)
      this.flakes = pair('bandpass', 5200, 0.9)
      this.riverBody = pair('lowpass', 240, 0.7)
      this.riverMid = pair('bandpass', 720, 0.7)
      this.riverTop = pair('bandpass', 2600, 0.9)
      this.bubbles = Array.from({ length: 6 }, () => new Mode(rate, 900, 0.012))
      this.lap = new Wander(rng, 0.35, rate)
      this.dcGain = 1 - (TAU * 20) / rate
    }

    render(L: Float32Array, R: Float32Array, frames: number, v: Record<string, number>) {
      const { rng, rate } = this
      const { rain, snow, wind, river, agl, shelter, airspeed } = v
      if (rain > 1e-4 || snow > 1e-4 || wind > 1e-4 || river > 1e-4) this.active = rate * 2
      if (this.active <= 0) {
        L.fill(0)
        R.fill(0)
        return
      }
      this.active -= frames
      // The ground, the trees and the river are heard only low; the airframe's rain anywhere.
      const low = 1 - smoothstep(20, 150, agl)
      const hush = 1 - 0.35 * snow
      const open = low * (1 - 0.75 * shelter)
      // Drops strike the airframe at their fall speed (about 8 m/s) combined with the airspeed.
      const strike = Math.sqrt(Math.hypot(8, airspeed) / 8)
      const glassRate = rain * (90 + 32 * airspeed)
      const panelRate = rain * (650 + 8 * airspeed)
      const plinkRate = rain * 160 * open
      const bubbleRate = river * 140 * (1 - smoothstep(10, 120, agl))
      const sheet = rain ** 1.6 * 0.07 * shelter
      const wash = rain ** 1.2 * 0.06 * open
      const riverLevel = river * (1 - smoothstep(10, 120, agl)) * hush * 0.05
      for (const w of this.gusts) w.step()
      this.swirl.step()
      this.lap.step()
      const gustBlock = 0.6 * this.gusts[0].to + 0.4 * this.swirl.to
      // The needles sing higher in a gust; snow on the boughs dulls them.
      this.needles[0].set('bandpass', (320 + 900 * gustBlock * wind) * hush, 0.7)
      this.needles[1].set('bandpass', (340 + 930 * gustBlock * wind) * hush, 0.7)
      const windLevel = wind ** 1.5 * low * hush * 0.16
      const snowLevel = snow * low * 0.01
      for (let i = 0; i < frames; i++) {
        const frac = i / frames
        let l = 0,
          r = 0
        if (rain > 1e-4) {
          if (rng.next() < glassRate / rate) {
            const m = this.glass[this.nextGlass]
            this.glassPan[this.nextGlass] = rng.next()
            this.nextGlass = (this.nextGlass + 1) & 7
            // Plexiglas pings high and short; aluminium a little lower and longer.
            m.tune(2200 + 3800 * rng.next(), 0.0012 + 0.0035 * rng.next())
            m.strike((0.15 + 0.85 * rng.next() ** 3) * 0.05 * strike * shelter)
          }
          if (rng.next() < panelRate / rate) {
            const k = Math.floor(rng.next() * 8)
            const a = (0.15 + 0.85 * rng.next() ** 3) * 0.06 * shelter
            this.panels[k].pluck(a)
            this.tickEnv += a * 0.35
          }
          if (rng.next() < plinkRate / rate) {
            const m = this.plinks[this.nextPlink]
            this.plinkPan[this.nextPlink] = rng.next()
            this.nextPlink = (this.nextPlink + 1) % 6
            m.tune(900 + 2600 * rng.next(), 0.004 + 0.01 * rng.next())
            m.pluck((0.2 + 0.8 * rng.next() ** 2) * 0.02 * open)
          }
          const nl = rng.bi(),
            nr = rng.bi()
          l += this.sheet[0].run(nl) * sheet + this.washLp[0].run(this.washHp[0].run(nl)) * wash
          r += this.sheet[1].run(nr) * sheet + this.washLp[1].run(this.washHp[1].run(nr)) * wash
        }
        for (let k = 0; k < 8; k++) {
          const g = this.glass[k].run()
          const p = this.panels[k].run()
          const gp = this.glassPan[k],
            pp = this.panelPan[k]
          l += g * (1 - gp) + p * (1 - pp)
          r += g * gp + p * pp
        }
        if (this.tickEnv > 1e-5) {
          l += this.tick[0].run(rng.bi()) * this.tickEnv
          r += this.tick[1].run(rng.bi()) * this.tickEnv
          this.tickEnv *= 0.97
        }
        for (let k = 0; k < 6; k++) {
          const p = this.plinks[k].run()
          const b = this.bubbles[k].run()
          l += p * (1 - this.plinkPan[k]) + b * (1 - this.bubblePan[k])
          r += p * this.plinkPan[k] + b * this.bubblePan[k]
        }
        if (windLevel > 1e-6 || snowLevel > 1e-6) {
          const swirl = this.swirl.at(frac)
          const gl = 0.6 * this.gusts[0].at(frac) + 0.4 * swirl
          const gr = 0.6 * this.gusts[1].at(frac) + 0.4 * swirl
          const pl = this.pink[0].run(),
            pr = this.pink[1].run()
          const wl = windLevel * (0.12 + 0.88 * gl * gl),
            wr = windLevel * (0.12 + 0.88 * gr * gr)
          l += (this.needles[0].run(pl) + this.trunks[0].run(pl) * 0.8) * wl
          r += (this.needles[1].run(pr) + this.trunks[1].run(pr) * 0.8) * wr
          if (snowLevel > 1e-6) {
            l += this.flakes[0].run(rng.bi()) * snowLevel * (0.6 + 0.4 * gl)
            r += this.flakes[1].run(rng.bi()) * snowLevel * (0.6 + 0.4 * gr)
          }
        }
        if (riverLevel > 1e-6) {
          if (rng.next() < bubbleRate / rate) {
            const m = this.bubbles[this.nextBubble]
            this.bubblePan[this.nextBubble] = rng.next()
            this.nextBubble = (this.nextBubble + 1) % 6
            m.tune((450 + 1300 * rng.next()) * hush, 0.005 + 0.012 * rng.next())
            m.pluck((0.3 + 0.7 * rng.next()) * riverLevel * 0.5)
          }
          // Water lapping moves the rush a little from side to side.
          const lap = 0.25 * this.lap.at(frac)
          const nl = rng.bi(),
            nr = rng.bi()
          l += (this.riverBody[0].run(nl) * 0.9 + this.riverMid[0].run(nl) + this.riverTop[0].run(nl) * 0.35 * hush) * riverLevel * (0.75 + lap)
          r += (this.riverBody[1].run(nr) * 0.9 + this.riverMid[1].run(nr) + this.riverTop[1].run(nr) * 0.35 * hush) * riverLevel * (1 - lap)
        }
        // Centred, and bounded however hard it rains.
        const dc = this.dc
        const cl = l - dc[0] + this.dcGain * dc[1],
          cr = r - dc[2] + this.dcGain * dc[3]
        dc[0] = l
        dc[1] = cl
        dc[2] = r
        dc[3] = cr
        L[i] = Math.tanh(cl)
        R[i] = Math.tanh(cr)
      }
    }
  }

  // Firing order 1-3-2-4. The odd cylinders breathe through the right stack, the even ones the
  // left. Each cylinder has its own strength, pulse width and timing so the engine never sounds
  // like a perfect pulse train.
  const order = [0, 2, 1, 3]
  const cylinderGain = [1.0, 0.91, 1.07, 0.95]
  const cylinderWidth = [1.0, 1.12, 0.92, 1.05]
  const cylinderStack = [1, 0, 1, 0]
  // The cylinder whose plug fouls first when the engine runs rough (number 2, on the left stack).
  const weakCylinder = 1

  class Aircraft implements Synth {
    rate: number
    rng: Rng
    v: Record<string, number> = {}
    range: Record<string, [number, number]> = {}
    // Engine
    toFire = 0
    toValve = 0.37
    blade = 0
    revPhase = 0
    harmonics = new Float64Array(10)
    cyl = 0
    valve = 0
    fireEnv: number[] = [0, 0] // fast and slow pulse envelopes per stack
    pulse = [
      [0, 0],
      [0, 0],
    ]
    burst = [0, 0]
    decayFast = [0, 0]
    decaySlow = [0, 0]
    stackLow: Biquad[]
    stackRes: Biquad[][]
    stackHigh: Biquad[]
    stackTop: Biquad[]
    body: Biquad
    induction: Biquad
    hiss: Biquad
    valveModes: Mode[]
    coolModes: Mode[]
    clack: Mode
    starterPhase = 0
    gearPhase = 0
    lastStarter = 0
    pop = 0
    // Misfires: coughing strokes left, the crank's stumble after a skipped stroke, and the engine
    // rocking on its mounts and rattling the cowling.
    cough = 0
    bang = false
    stumble = 0
    stumbleDecay: number
    shudder: Mode
    cowl: Mode[]
    // Prop
    propNoise: Biquad
    propLow: Biquad
    wobble: Wander
    // Air
    pinkL: Pink
    pinkR: Pink
    windL: Biquad
    windR: Biquad
    windHp: Biquad[]
    fabric: Biquad[]
    gust: Wander
    flutter: Wander
    strut: Biquad[]
    wire: Biquad
    gap: Biquad
    lockStrut: Wander
    lockWire: Wander
    doorRush: Biquad
    wingDrum: Biquad[]
    buffetLp: Biquad
    buffetPhase = 0
    wheels: Wheel[]
    // Warning
    hornPhase = 0
    hornRes: Biquad
    hornGate = 0
    chatter: Wander
    wanders: Wander[]
    reedPhase = 0
    weather: Weather
    lastRetuneRpm = NaN
    lastRetuneAir = NaN
    t = 0

    constructor(rate: number, seed = 7341) {
      this.rate = rate
      const rng = (this.rng = new Rng(seed))
      for (const name of names) {
        this.v[name] = 0
        this.range[name] = rangeOf(name)
      }
      const bq = (type: string, f: number, q?: number, g?: number) => new Biquad(rate, type, f, q, g)
      // Short stacks: a quarter-wave pipe resonance in hot gas plus its third harmonic, a little
      // different left and right.
      this.stackLow = [bq('lowpass', 260, 0.8), bq('lowpass', 245, 0.8)]
      this.stackRes = [
        [bq('bandpass', 238, 4.5), bq('bandpass', 715, 6), bq('bandpass', 1480, 5)],
        [bq('bandpass', 257, 4.5), bq('bandpass', 772, 6), bq('bandpass', 1590, 5)],
      ]
      this.stackHigh = [bq('highpass', 900, 0.7), bq('highpass', 950, 0.7)]
      // The rasp of the gas lives between about 1 and 3.5 kHz; above that it is only hiss.
      this.stackTop = [bq('lowpass', 3400, 0.6), bq('lowpass', 3200, 0.6)]
      for (let s = 0; s < 2; s++) {
        this.decayFast[s] = Math.exp(-1 / (0.00018 * rate))
        this.decaySlow[s] = Math.exp(-1 / (0.0011 * rate))
      }
      this.body = bq('lowpass', 140, 1.1)
      this.induction = bq('bandpass', 320, 1.3)
      this.hiss = bq('bandpass', 2300, 4)
      this.valveModes = [2870, 3360, 4620, 5480].map((f) => new Mode(rate, f, 0.0035))
      this.coolModes = [1930, 3170, 4410, 6020, 7650].map((f) => new Mode(rate, f, 0.012))
      this.clack = new Mode(rate, 410, 0.03)
      this.propNoise = bq('bandpass', 1400, 0.8)
      this.propLow = bq('lowpass', 5000, 0.7)
      this.wobble = new Wander(rng, 0.9, rate)
      this.pinkL = new Pink(rng)
      this.pinkR = new Pink(rng)
      this.windL = bq('lowpass', 800, 0.6)
      this.windR = bq('lowpass', 800, 0.6)
      this.windHp = [bq('highpass', 45, 0.7), bq('highpass', 45, 0.7)]
      // Fabric panels drumming between the stringers.
      this.fabric = [bq('bandpass', 78, 7), bq('bandpass', 113, 8), bq('bandpass', 157, 7), bq('bandpass', 212, 6)]
      this.gust = new Wander(rng, 0.35, rate)
      this.flutter = new Wander(rng, 4, rate)
      this.strut = [bq('bandpass', 200, 22), bq('bandpass', 230, 22)]
      this.wire = bq('bandpass', 1500, 28)
      this.gap = bq('bandpass', 2100, 14)
      this.lockStrut = new Wander(rng, 0.25, rate)
      this.lockWire = new Wander(rng, 0.4, rate)
      this.doorRush = bq('lowpass', 1500, 0.6)
      this.wingDrum = [bq('bandpass', 63, 1.8), bq('bandpass', 67, 1.8)]
      this.buffetLp = bq('lowpass', 110, 0.9)
      this.wheels = ['', 'Right', 'Tail'].map((side, i) => new Wheel(rate, new Rng(seed + 17 + i), side))
      this.hornRes = bq('bandpass', 2750, 3)
      this.chatter = new Wander(rng, 6, rate)
      this.wanders = [this.wobble, this.gust, this.flutter, this.lockStrut, this.lockWire, this.chatter]
      this.stumbleDecay = Math.exp(-1 / (0.12 * rate))
      this.shudder = new Mode(rate, 36, 0.11)
      this.cowl = [176, 263, 341].map((f) => new Mode(rate, f, 0.025))
      this.weather = new Weather(rate, new Rng(seed + 101))
    }

    // One power stroke into its stack. Without combustion it is just the compression puff.
    fire(c: number) {
      const v = this.v,
        rng = this.rng
      const rough = v.rough
      const s = cylinderStack[c]
      let a = 0
      let misfire = rough * rough * 0.32 + (v.combustion > 0 && v.combustion < 0.3 ? 0.06 * rough : 0)
      let weak = 1,
        bang = false
      if (rough > 0 && v.combustion > 0) {
        // A fouled plug: its cylinder fires late and weak on the other plug, and skips outright
        // more and more often, once every two turns: the lope you hear and feel in the seat.
        if (c === weakCylinder) {
          misfire = Math.max(misfire, 0.85 * smoothstep(0.08, 0.7, rough))
          weak = 1 - 0.45 * smoothstep(0.05, 0.6, rough)
        }
        // Water or ice in the induction: every cylinder skips for a few strokes, then the engine
        // catches with a bang.
        if (this.cough > 0) {
          misfire = 1
          if (--this.cough === 0) this.bang = true
        } else if (rng.next() < 0.03 * smoothstep(0.3, 1, rough)) {
          this.cough = 1 + Math.floor(rng.next() * 4)
          misfire = 1
        } else if (this.bang) {
          this.bang = false
          bang = true
          misfire = 0
        }
      } else {
        this.cough = 0
        this.bang = false
      }
      if (v.combustion > 0 && rng.next() > misfire) {
        const spread = 0.07 + 0.45 * rough
        a = v.combustion * cylinderGain[c] * (1 + spread * rng.bi()) * weak
        if (bang) {
          a *= 1.4
          if (v.throttle > 0.15) this.pop = Math.max(this.pop, 0.5 * rough)
        }
      } else if (v.combustion > 0 && rough > 0) {
        // The missing power stroke: the crank slows, the engine rocks on its mounts and the cowl
        // rattles, and now and then the unburnt charge goes off in the hot stack.
        this.stumble = Math.min(0.12, this.stumble + 0.015 + 0.04 * rough)
        this.shudder.pluck(0.18 * rough * (0.6 + 0.4 * v.throttle))
        for (const m of this.cowl) m.strike(0.025 * rough * rng.next())
        if (v.throttle > 0.2 && rng.next() < 0.06 * rough) this.pop = Math.max(this.pop, 0.25 + 0.35 * rng.next())
      }
      const puff = 0.05 * clamp(v.rpm / 400)
      a = Math.max(a, puff)
      this.pulse[s][0] += a
      this.pulse[s][1] += a
      this.burst[s] = Math.max(this.burst[s], a * (0.25 + 0.75 * v.throttle))
      // Closed throttle at high rpm: unburnt mixture pops in the stacks now and then.
      if (v.combustion > 0 && v.throttle < 0.08 && v.rpm > 1500 && rng.next() < 0.012) this.pop = 0.9
      const width = cylinderWidth[c] * (1 + 0.15 * rough * rng.bi())
      this.decaySlow[s] = Math.exp(-1 / (0.0011 * width * this.rate))
      // Timing scatter: a degree or two smooth, much more when rough.
      return 1 + (0.012 + 0.05 * rough) * rng.bi()
    }

    retune() {
      const v = this.v
      const rpm = v.rpm
      if (!(this.lastRetuneRpm === this.lastRetuneRpm) || Math.abs(rpm - this.lastRetuneRpm) > 0.5) {
        this.lastRetuneRpm = rpm
        this.induction.set('bandpass', 230 + rpm * 0.09, 1.3)
        const mach = (Math.PI * 1.88 * (rpm / 60)) / 343
        this.propNoise.set('bandpass', 700 + 2100 * mach, 0.8)
      }
      const air = v.airspeed
      if (!(this.lastRetuneAir === this.lastRetuneAir) || Math.abs(air - this.lastRetuneAir) > 0.05) {
        this.lastRetuneAir = air
        const fc = 400 + air * 90
        this.windL.set('lowpass', fc, 0.6)
        this.windR.set('lowpass', fc * 1.06, 0.6)
        // Vortex shedding: frequency follows airspeed over the strut and wire diameters.
        this.strut[0].set('bandpass', 5.6 * air + 20, 22)
        this.strut[1].set('bandpass', 6.3 * air + 25, 22)
        this.wire.set('bandpass', 38 * air + 100, 28)
        this.gap.set('bandpass', 1500 + 30 * air, 14)
        this.doorRush.set('lowpass', 900 + 45 * air, 0.6)
      }
    }

    render(out: Float32Array[][], frames: number, next: Record<Control, number>) {
      const v = this.v,
        rng = this.rng,
        rate = this.rate
      // Controls hold for the block (128 samples); the AudioParams ease them between blocks.
      for (const k in next) {
        const x = next[k as Control]
        const [lo, hi] = (this.range[k] ??= rangeOf(k))
        v[k] = x > lo ? (x < hi ? x : hi) : x === x ? lo : 0
      }
      const exL = out[0][0],
        exR = out[0][1] ?? out[0][0],
        mech = out[1][0],
        prop = out[2][0],
        airL = out[3][0],
        airR = out[3][1] ?? out[3][0],
        warn = out[5][0]
      for (let i = 0; i < this.wheels.length; i++) this.wheels[i].render(out[4][i], frames, v, rate, this.t)
      if (out[6]) this.weather.render(out[6][0], out[6][1] ?? out[6][0], frames, v)
      this.retune()
      const strutGate = smoothstep(18, 28, v.airspeed) * (1 - smoothstep(55, 70, v.airspeed))
      // Prop harmonic weights: richer as the tips near Mach 0.8 and the blades load up.
      const blockMach = (Math.PI * 1.88 * (v.rpm / 60)) / 343
      const tilt = 2.3 - (1.4 * clamp(blockMach - 0.45, 0, 0.4)) / 0.4 - 0.4 * v.load
      for (let h = 1; h <= 10; h++) this.harmonics[h - 1] = Math.pow(h, -tilt)
      for (const w of this.wanders) w.step()
      const { rpm, combustion, rough, starter, cooling, throttle, airspeed, load, asym, door, stall, reed } = v
      if (rough <= 0 || combustion <= 0 || rpm <= 1) {
        this.cough = 0
        this.bang = false
      }
      for (let i = 0; i < frames; i++) {
        this.t += 1 / rate
        const frac = i / frames

        // ---------- Engine ----------
        // Cranking: compression strokes slow the crank and the starter labours.
        const cranking = starter * (1 - clamp(combustion * 2))
        const firePhase = 1 - this.toFire
        const rev = (rpm / 60) * (1 + 0.38 * cranking * Math.sin(TAU * firePhase)) * (1 - this.stumble)
        if (this.stumble > 1e-5) this.stumble *= this.stumbleDecay
        else this.stumble = 0
        const fires = (rev * 2) / rate // power strokes this sample
        this.toFire -= fires
        if (this.toFire <= 0 && rpm > 1) {
          this.toFire += this.fire(order[this.cyl])
          this.cyl = (this.cyl + 1) % 4
        }
        if (this.toFire > 2) this.toFire = 1
        this.toValve -= (rev * 4) / rate
        if (this.toValve <= 0 && rpm > 1) {
          this.toValve += 1 + 0.03 * rng.bi()
          const m = this.valveModes[this.valve % 4]
          // Lash differs valve to valve; the ticks blur together as rpm rises.
          m.strike((0.5 + 0.5 * rng.next()) * (0.6 + 0.4 * ((this.valve * 7) % 3)) * 0.04)
          this.valve = (this.valve + 1) % 8
        }
        this.revPhase += rev / rate
        if (this.revPhase > 1) this.revPhase -= 1
        this.blade = (this.revPhase * 2) % 1

        let left = 0,
          right = 0
        // An afterfire pop goes through the stacks like any other gas, so it is a bang, not a fizz.
        let pop = 0
        if (this.pop > 0.001) {
          pop = this.pop * rng.bi()
          this.pop *= 0.996
        }
        for (let s = 0; s < 2; s++) {
          const pulse = this.pulse[s]
          pulse[0] *= this.decayFast[s]
          pulse[1] *= this.decaySlow[s]
          const p = pulse[1] - pulse[0] // fast rise, short decay blowdown pulse
          this.burst[s] *= 0.9965
          const gas = this.burst[s] * rng.bi() + pop * (s ? 0.7 : 1)
          const res = this.stackRes[s]
          const x = p * 6 + gas * 0.5
          let y = this.stackLow[s].run(p) * 1.1 + res[0].run(x) * 1.3 + res[1].run(x) * 1.0 + res[2].run(x) * 0.7
          y += this.stackTop[s].run(this.stackHigh[s].run(gas + p * 3)) * 0.6
          if (s) right = y
          else left = y
        }
        // Gas flow saturates into a harder rasp at high power.
        const drive = 1.4 + 1.6 * throttle
        exL[i] = Math.tanh(left * drive) / drive
        exR[i] = Math.tanh(right * drive) / drive

        // Induction roar, pulsed by the intake strokes, and the hiss past a nearly closed throttle.
        const intake = 0.55 + 0.45 * Math.sin(TAU * firePhase + 1.2)
        const roar = this.induction.run(rng.bi()) * intake * throttle * clamp(rpm / 2700) ** 1.5 * 0.5
        const vacuum = (1 - throttle) * smoothstep(1000, 2400, rpm) * (combustion > 0 ? 1 : 0.3)
        const hiss = this.hiss.run(rng.bi()) * vacuum * 0.035
        // Block shake: second order of the crank plus the uneven strokes.
        const block = this.body.run(left + right) * 0.6
        let valves = 0
        for (const m of this.valveModes) valves += m.run()
        // Starter: ring-gear mesh whine and commutator buzz, with a solenoid clack on engagement.
        if (starter > 0.3 && this.lastStarter <= 0.3) this.clack.strike(0.25)
        this.lastStarter = starter
        let whine = 0
        if (starter > 0.002) {
          const crankHz = rev
          this.gearPhase += (crankHz * 122) / rate
          this.starterPhase += (crankHz * 13.4 * 12) / rate
          this.gearPhase -= Math.floor(this.gearPhase)
          this.starterPhase -= Math.floor(this.starterPhase)
          whine =
            starter *
            (0.06 * Math.sin(TAU * this.gearPhase) +
              0.025 * Math.sin(2 * TAU * this.gearPhase) +
              0.03 * (this.starterPhase < 0.5 ? 1 : -1) * (0.6 + 0.4 * rng.next()) +
              0.012 * rng.bi())
        }
        // Hot cylinders and exhaust ticking as they cool.
        if (cooling > 0 && rng.next() < cooling / rate) {
          const m = this.coolModes[Math.floor(rng.next() * this.coolModes.length)]
          m.strike(0.02 + 0.1 * rng.next() ** 2)
        }
        let cool = 0
        for (const m of this.coolModes) cool += m.run()
        let shake = this.shudder.run()
        for (const m of this.cowl) shake += m.run()
        mech[i] = roar + hiss + block + valves + whine + cool + this.clack.run() + shake

        // ---------- Propeller ----------
        // Rotational (loading and thickness) noise at blade-pass harmonics, richer as the tips
        // approach Mach 0.8 and the blades load up in a climb; broadband vortex noise pulsed at
        // the blade rate; a once-per-rev wobble when the disk is yawed.
        const mach = (Math.PI * 1.88 * rev) / 343
        const level = (0.15 + load) * clamp(mach / 0.7) ** 3
        let tone = 0
        if (level > 1e-4) {
          const w = TAU * this.blade,
            c2 = 2 * Math.cos(w)
          let s1 = Math.sin(w),
            s0 = 0
          for (let h = 1; h <= 10; h++) {
            tone += s1 * this.harmonics[h - 1]
            const s = c2 * s1 - s0
            s0 = s1
            s1 = s
          }
          const bladeLobe = 0.5 + 0.5 * Math.cos(w)
          const whoosh = this.propNoise.run(rng.bi()) * (0.35 + 0.65 * bladeLobe ** 4)
          const wobble = asym * (0.5 + 0.5 * this.wobble.at(frac))
          const perRev = 1 + 0.35 * wobble * Math.sin(TAU * this.revPhase)
          prop[i] = this.propLow.run(tone * 0.22 + whoosh * 0.6) * level * perRev
        } else prop[i] = this.propLow.run(0)

        // ---------- Airframe ----------
        const q = (airspeed / 40) ** 2
        const gust = this.gust.at(frac)
        let al = 0,
          ar = 0
        if (q > 1e-5) {
          const wind = 0.32 * q ** 1.15 * (0.75 + 0.5 * gust)
          al = this.windHp[0].run(this.windL.run(this.pinkL.run())) * wind
          ar = this.windHp[1].run(this.windR.run(this.pinkR.run())) * wind
          // Fabric drumming, stronger in gusts.
          const n = rng.bi()
          const flutter = 0.4 + 0.6 * this.flutter.at(frac) * (0.5 + gust)
          let drum = 0
          for (let k = 0; k < 4; k++) drum += this.fabric[k].run(n) * (1 - 0.2 * k)
          drum *= 0.55 * q * flutter
          // Low, uneven beats below the ordinary fabric modes. Use the existing
          // excitation so a stall never changes the random sequence of the engine.
          const beat = flutter * Math.min(1, 4 * q) * 2.4
          al += this.wingDrum[0].run(n) * beat * v.buffetLeft
          ar += this.wingDrum[1].run(n) * beat * v.buffetRight
          // Lift strut and brace wire whistles lock in and out.
          let strutL = 0,
            strutR = 0,
            wire = 0
          if (strutGate > 0) {
            const ls = this.lockStrut.at(frac)
            strutL = this.strut[0].run(rng.bi()) * strutGate * smoothstep(0.35, 0.75, ls) * 0.5 * q
            strutR = this.strut[1].run(rng.bi()) * strutGate * smoothstep(0.4, 0.8, 1 - ls) * 0.5 * q
            wire = this.wire.run(rng.bi()) * smoothstep(0.3, 0.7, this.lockWire.at(frac)) * 0.22 * q * strutGate
          }
          const gap = this.gap.run(rng.bi()) * 0.1 * q * (1 - door)
          // Door open: the slipstream rushes in on the right and the cabin buffets.
          let rush = 0,
            buffet = 0
          if (door > 0.001) {
            rush = this.doorRush.run(rng.bi()) * door * q * 0.55
            this.buffetPhase += (0.42 * airspeed) / rate
            this.buffetPhase -= Math.floor(this.buffetPhase)
            buffet = this.buffetLp.run(rng.bi()) * door * q * 2.2 * (0.6 + 0.4 * Math.sin(TAU * this.buffetPhase))
          }
          al += drum + strutL + wire * 0.7 + rush * 0.4 + buffet
          ar += drum * 0.9 + strutR + wire + gap + rush + buffet
        }
        airL[i] = al
        airR[i] = ar

        // ---------- Stall warning ----------
        let w = 0
        if (stall > 0.001 || this.hornGate > 0.001) {
          // The vane switch chatters at the threshold before it holds.
          const trip = stall > 0.25 + 0.5 * this.chatter.at(frac) ? 1 : 0
          this.hornGate += (trip - this.hornGate) * 0.003
          if (reed < 0.5) {
            // The buzzer's square wave, band-limited (polyBLEP) so its harmonics don't fold back
            // below Nyquist as an inharmonic fizz.
            const dt = 410 / rate
            this.hornPhase += dt
            this.hornPhase -= Math.floor(this.hornPhase)
            const ph = this.hornPhase,
              half = ph < 0.5 ? ph + 0.5 : ph - 0.5
            const buzz = (ph < 0.5 ? 1 : -1) + blep(ph, dt) - blep(half, dt)
            w = this.hornRes.run(buzz) * 0.5 * this.hornGate
          } else {
            const f = 1350 + 850 * stall + 40 * Math.sin(TAU * 7 * this.t)
            this.reedPhase += f / rate
            this.reedPhase -= Math.floor(this.reedPhase)
            w = (Math.sin(TAU * this.reedPhase) + 0.25 * Math.sin(2 * TAU * this.reedPhase)) * 0.12 * stall ** 0.7
          }
        }
        warn[i] = w
      }
    }
  }

  if (typeof registerProcessor === 'function') {
    registerProcessor(
      'gg-aircraft',
      class extends AudioWorkletProcessor {
        synth = new Aircraft(sampleRate, 7341)
        static get parameterDescriptors() {
          return names.map((name) => ({ name, defaultValue: 0, automationRate: 'k-rate' }))
        }
        values: Record<string, number> = {}
        process(_inputs: Float32Array[][], out: Float32Array[][], params: Record<string, Float32Array>) {
          for (const k in params) this.values[k] = params[k][0]
          this.synth.render(out, out[0][0].length, this.values as Record<Control, number>)
          return true
        }
      },
    )
  }
  return Aircraft
}

/** The worklet module source, built from the function above. */
export function workletSource() {
  return '(' + aircraftSynth.toString() + ')(' + JSON.stringify(controls) + ')'
}
