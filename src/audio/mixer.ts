// The shared mix. Every game sound goes into one of five buses; the mixer places them inside or
// outside the cabin, through the pilot's headset or not, and keeps the master from clipping.
//
//   engine       engine and propeller (exterior sources)
//   environment  airframe wind, tires, weather on the fabric, wildlife (exterior sources)
//   effects      cockpit sounds: stall horn, switches, clicks (interior sources)
//   radio        radio and dispatcher voices (in the headset, or the cabin speaker without one)
//   people       someone talking beside the player: the path of effects, at the voices level
//
// Inside, exterior sources pass through the fabric and firewall (highs drop), then the small
// cabin (boomy low end, very short reflections). Interior sources skip the transmission and go
// straight into the cabin. A headset muffles the cabin and puts the radio straight in your ears.
// The master runs a gentle high shelf, a compressor, a fast limiter and a soft clipper; `input`
// feeds it directly for sounds that are already placed (the radio's static).

import type { Levels } from '../ui/comfort'

export const buses = ['engine', 'environment', 'effects', 'radio', 'people'] as const
export type Bus = (typeof buses)[number]

export class Mixer {
  readonly bus: Record<Bus, GainNode>
  readonly master: GainNode
  /** `input` at the voices level: the career radio, which places its own sound. */
  readonly voices: GainNode
  /** Straight into the master chain (EQ, compressor, limiter), skipping the cabin. */
  readonly input: GainNode
  /** What the ground does to sound heard outdoors: flat over gravel, duller over snow. */
  readonly ground: BiquadFilterNode
  private outside: GainNode
  private roomOut: GainNode
  private effectsOut: GainNode
  private bare: GainNode
  private muffled: GainNode
  private radioDirect: GainNode
  private speaker: GainNode
  private nodes: AudioNode[] = []
  private inside = 1
  private headset = false
  private appliedInside = NaN
  private appliedHeadset = false
  private appliedMuted = false
  private appliedVolume = NaN
  volume = 1
  muted = false

  constructor(readonly ctx: BaseAudioContext, destination: AudioNode = ctx.destination) {
    const gain = (value = 1) => this.track(ctx.createGain(), (g) => (g.gain.value = value))
    const filter = (type: BiquadFilterType, f: number, q = 0.707, g = 0) =>
      this.track(ctx.createBiquadFilter(), (n) => {
        n.type = type
        n.frequency.value = f
        n.Q.value = q
        n.gain.value = g
      })
    this.bus = { engine: gain(), environment: gain(), effects: gain(), radio: gain(), people: gain() }

    // Master: compressor, limiter, soft clip, volume. Browsers add their own makeup gain after
    // a DynamicsCompressor (3.5 dB and 1.7 dB for these settings, measured in Chrome); the trims
    // take it back out so the compressor only ever turns things down. Peaks land near -3 dBFS.
    const pre = (this.input = gain())
    this.voices = gain()
    this.voices.connect(pre)
    // Below 28 Hz headphones only waste headroom; the firing pulses at idle stay as harmonics.
    const subsonic = filter('highpass', 28, 0.6)
    // A gentle shelf takes the edge off anything still fizzing above 6 kHz.
    const air = filter('highshelf', 6500, 0.707, -3)
    const comp = this.track(ctx.createDynamicsCompressor(), (c) => {
      c.threshold.value = -18
      c.knee.value = 12
      c.ratio.value = 2
      c.attack.value = 0.012
      c.release.value = 0.25
    })
    const limit = this.track(ctx.createDynamicsCompressor(), (c) => {
      c.threshold.value = -3
      c.knee.value = 0
      c.ratio.value = 20
      c.attack.value = 0.001
      c.release.value = 0.08
    })
    const clip = this.track(ctx.createWaveShaper(), (w) => {
      w.curve = softClip()
      w.oversample = '2x'
    })
    this.master = gain()
    pre
      .connect(subsonic)
      .connect(air)
      .connect(comp)
      .connect(gain(decibels(-3.51)))
      .connect(limit)
      .connect(gain(decibels(-1.71)))
      .connect(clip)
      .connect(this.master)
      .connect(destination)

    // Exterior sources heard from outside: straight to the master.
    const exterior = gain()
    this.bus.engine.connect(exterior)
    this.bus.environment.connect(exterior)
    this.outside = gain(0)
    this.ground = filter('highshelf', 1500)
    exterior.connect(this.ground).connect(this.outside).connect(pre)

    // Through the fabric and firewall into the cabin. Doped fabric is light, so its transmission
    // loss climbs with frequency (mass law): the cabin is loud and low, the highs stay outside.
    const room = gain()
    exterior
      .connect(filter('highshelf', 1800, 0.707, -7))
      .connect(filter('lowpass', 6000, 0.6))
      .connect(room)
    this.effectsOut = gain(0)
    this.effectsOut.connect(pre)
    for (const near of [this.bus.effects, this.bus.people]) {
      near.connect(room)
      near.connect(this.effectsOut)
    }
    // The cabin: a cramped tube of fabric and steel. Low end booms, reflections arrive in a few ms.
    const boom = filter('lowshelf', 150, 0.707, 2)
    const mode = filter('peaking', 105, 1.4, 3)
    room.connect(boom).connect(mode)
    const reflections = this.track(ctx.createConvolver(), (c) => {
      c.normalize = false
      c.buffer = cabinResponse(ctx)
    })
    this.roomOut = gain(1)
    mode.connect(this.roomOut)
    mode.connect(reflections).connect(gain(0.32)).connect(this.roomOut)

    // Headset: passive cups take out the mids and highs; low rumble still comes through.
    this.bare = gain(1)
    this.muffled = gain(0)
    this.roomOut.connect(this.bare).connect(pre)
    this.roomOut
      .connect(filter('lowpass', 1500, 0.55))
      .connect(filter('highshelf', 700, 0.707, -6))
      .connect(this.muffled)
      .connect(pre)

    // Radio: in the headset, or through the overhead speaker into the cabin.
    this.radioDirect = gain(0)
    this.bus.radio.connect(this.radioDirect).connect(pre)
    this.speaker = gain(1)
    this.bus.radio
      .connect(filter('highpass', 380, 0.7))
      .connect(filter('peaking', 1800, 1.2, 5))
      .connect(filter('lowpass', 4200, 0.7))
      .connect(this.speaker)
      .connect(room)
    this.set(1, false, true)
  }

  /**
   * Where the listener is: 1 seated in the closed cabin, 0 outside the airplane, in between for
   * an open door or window. `headset` only applies inside.
   */
  set(inside: number, headset: boolean, now = false) {
    const clamped = Math.min(1, Math.max(0, inside))
    this.inside = clamped
    this.headset = headset
    if (
      !now &&
      Math.abs(clamped - this.appliedInside) < 1e-4 &&
      headset === this.appliedHeadset &&
      this.muted === this.appliedMuted &&
      Math.abs(this.volume - this.appliedVolume) < 1e-4
    )
      return
    const t = this.ctx.currentTime,
      tau = now ? 0 : 0.12
    const to = (param: AudioParam, value: number) =>
      now ? param.setValueAtTime(value, t) : param.setTargetAtTime(value, t, tau)
    const insideChanged = now || Math.abs(clamped - this.appliedInside) >= 1e-4
    const prevH = this.appliedHeadset ? this.appliedInside : 0
    const h = headset ? clamped : 0
    const headsetChanged = now || Math.abs(h - prevH) >= 1e-4
    const masterChanged =
      now || this.muted !== this.appliedMuted || Math.abs(this.volume - this.appliedVolume) >= 1e-4
    if (insideChanged) {
      to(this.outside.gain, 1 - clamped)
      to(this.effectsOut.gain, 1 - clamped)
      to(this.roomOut.gain, clamped)
    }
    if (headsetChanged) {
      to(this.bare.gain, 1 - h)
      // The headset takes away about 15 dB of cabin noise; the game gives some of it back so the
      // engine is still the main thing you hear.
      to(this.muffled.gain, h * 0.7)
      to(this.radioDirect.gain, h)
      to(this.speaker.gain, 1 - h)
    }
    if (masterChanged) to(this.master.gain, this.muted ? 0 : this.volume)
    this.appliedInside = clamped
    this.appliedHeadset = headset
    this.appliedMuted = this.muted
    this.appliedVolume = this.volume
  }

  /** The player's own levels, 0..1, set where each kind of sound enters the mix. */
  balance(levels: Readonly<Levels>, now = false) {
    const t = this.ctx.currentTime
    const to = (node: GainNode, value: number) =>
      now ? node.gain.setValueAtTime(value, t) : node.gain.setTargetAtTime(value, t, 0.05)
    to(this.bus.engine, levels.engine)
    for (const node of [this.bus.environment, this.bus.effects]) to(node, levels.world)
    for (const node of [this.bus.radio, this.bus.people, this.voices]) to(node, levels.voices)
  }

  /** Re-applies volume and mute. */
  refresh() {
    this.set(this.inside, this.headset)
  }

  dispose() {
    for (const node of this.nodes) node.disconnect()
    for (const node of Object.values(this.bus)) node.disconnect()
  }

  private track<N extends AudioNode>(node: N, init: (n: N) => void) {
    init(node)
    this.nodes.push(node)
    return node
  }
}

const decibels = (db: number) => Math.pow(10, db / 20)

// Linear to 0.8, then rounds off toward 0.94: never clips, and quiet material is untouched.
function softClip() {
  const n = 2049,
    curve = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1,
      a = Math.abs(x)
    curve[i] = a < 0.8 ? x : Math.sign(x) * (0.8 + 0.18 * Math.tanh((a - 0.8) / 0.18))
  }
  return curve
}

// A synthetic impulse response for a two-seat tandem cabin: a handful of early reflections off
// the windshield, side windows and the seat backs within 15 ms, then a quick, dull tail.
function cabinResponse(ctx: BaseAudioContext) {
  const rate = ctx.sampleRate,
    length = Math.floor(rate * 0.12)
  const buffer = ctx.createBuffer(2, length, rate)
  const taps = [
    [0.0021, 0.55],
    [0.0034, -0.42],
    [0.0049, 0.36],
    [0.0068, -0.3],
    [0.0083, 0.24],
    [0.0109, -0.2],
    [0.0141, 0.15],
  ]
  let seed = 991
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    for (const [time, gain] of taps) {
      const at = Math.floor(time * rate * (ch ? 1.07 : 0.95))
      if (at < length) data[at] += gain
    }
    let lp = 0
    for (let i = 0; i < length; i++) {
      lp += (random() - lp) * 0.25 // dull: fabric and upholstery soak up the highs
      data[i] += lp * 0.18 * Math.exp(-i / (rate * 0.022))
    }
  }
  return buffer
}
