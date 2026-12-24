// The VHF radio, and people talking beside you. Each transmission keys up with a click, plays
// over a band-limited static bed whose level follows signal strength, loses words to dropouts on
// a weak signal, and closes with a squelch tail. Voices are clips rendered with Kokoro
// (src/voice, docs/VOICES.md) played through the radio's own chain into the game's mix; a person
// beside you is heard in the open air, or on the intercom if they are aboard in flight. A line no
// clip covers falls back to speech synthesis, which can't be routed through Web Audio, so there
// the radio colour comes only from what surrounds the voice.
// The static, the voice and its dropouts are scheduled on the audio clock when a transmission
// starts, never per frame, so a slow or stalling frame loop can't chop them up.
//
// Nothing speaks without a source in the world. Radio lines need a powered set within earshot:
// the aircraft radio, its cabin speaker from beside the airplane, or the office set. A person's
// line is heard only near where it was said, or in the cabin if they are aboard in flight.
import { cast, type SpeakerId, type Voice } from './cast'
import type { Transmitter } from './model'
import { signal, type Point } from './signal'
import { mix } from './rng'
import { voices, type VoiceBank } from '../voice/bank'
import { crackle, dropouts, voiceChain, type Strike } from '../voice/fx'
import { absorptionCutoff } from '../audio/space'

export type Ear =
  | { kind: 'cockpit'; at: Point } // headset on
  | { kind: 'office'; at: Point } // the base station speaker on the porch
  | { kind: 'door'; at: Point } // standing by the airplane with the door open
  | { kind: 'none' }
// Where the player is, for people talking in person: their head, and whether they are flying.
export interface Listener {
  at: Point
  airborne: boolean
  seated?: boolean // in the airplane, flying or not
  turn: { x: number; y: number; z: number; w: number } // which way the head faces, -Z ahead
}
export interface Transmission {
  speaker: SpeakerId
  text: string
  from: Transmitter
  urgent: boolean
  repeat?: boolean
  queued: number
  near?: Point | 'cabin' // a person's line: where it was said, or aboard in flight
}
// Where people beside the player are heard (src/audio/mixer.ts): `intercom` is the headset or
// cabin (the radio bus), `outside` is the air around the airplane (the environment bus), which the
// mixer muffles through the cabin when the player is sitting in it.
export interface Voices {
  intercom: AudioNode
  outside: AudioNode
}
export interface RadioDeps {
  altitude: (x: number, z: number) => number
  quiet?: () => boolean // false while the crew radio or the player is talking
  muted?: () => boolean
  // Where the static plays: the game mix's input (shared context, master limiter). Without it the
  // radio opens its own context.
  output?: () => AudioNode | undefined
  people?: () => Voices | undefined // without it people are heard through `output`
  bank?: VoiceBank
  mouth?: (who: SpeakerId) => Point | undefined // where the person who says it is standing now
  aboard?: (who: SpeakerId) => boolean // they are riding in the airplane
}
type Segment = { say: string } | { hiss: number }
type Prepared = { done: boolean; started: number; buffers?: AudioBuffer[] }

const femaleNames = /female|woman|zira|susan|samantha|victoria|karen|moira|tessa|fiona|serena|allison|ava|kate|libby|sonia|jenny|aria|michelle|google us english$/i
const maleNames = /\bmale|david|mark|daniel|alex|fred|george|ryan|guy|tom|aaron|arthur|google uk english male/i
const earshot = 40 // metres from where a person spoke
const personWait = 90000 // ms a person's line waits for the player to be there

export function segments(text: string, q: number, random: () => number): Segment[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lose = Math.max(0, Math.min(0.75, (0.72 - q) * 1.3))
  const out: Segment[] = []
  let dropping = false
  for (const w of words) {
    dropping = dropping ? random() < 0.55 : random() < lose * 0.6
    const last = out[out.length - 1]
    if (dropping) {
      if (last && 'hiss' in last) last.hiss += 0.3
      else out.push({ hiss: 0.3 })
    } else if (last && 'say' in last) last.say += ' ' + w
    else out.push({ say: w })
  }
  return out
}

// Whether a person's line can be heard from here.
export function inEarshot(near: Transmission['near'], who: Listener | null) {
  if (!who || !near) return false
  if (near === 'cabin') return who.airborne || !!who.seated
  return Math.hypot(near.x - who.at.x, near.z - who.at.z) < earshot
}

// A mouth in the open: which way it is from the ears, how loud and how dull.
interface Path {
  pan: PannerNode
  air: BiquadFilterNode
}
export function heardFrom(who: Listener, mouth: Point, out: Point) {
  const x = mouth.x - who.at.x, y = mouth.y - who.at.y, z = mouth.z - who.at.z
  // Into the head's own axes: turned by the inverse of its rotation.
  const { w } = who.turn, a = -who.turn.x, b = -who.turn.y, c = -who.turn.z
  const tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x)
  out.x = x + w * tx + b * tz - c * ty
  out.y = y + w * ty + c * tx - a * tz
  out.z = z + w * tz + a * ty - b * tx
  return Math.hypot(x, y, z)
}

export class Radio {
  private queue: Transmission[] = []
  private busy = false
  private lastEnd = 0
  private ctx?: AudioContext
  private own = false // the context is ours to resume and close
  private dest?: AudioNode
  private nodes: AudioNode[] = []
  private sources: AudioScheduledSourceNode[] = []
  private master?: GainNode
  private bed?: GainNode
  private crackle?: GainNode
  private burstGain?: GainNode
  private elt?: GainNode
  private vhf?: AudioNode // the voice's way into the receiver
  private intercom?: AudioNode
  private air?: AudioNode
  private spoken?: { who: SpeakerId; from: Point; path: Path; gain: GainNode } // the person talking now
  private playing: AudioBufferSourceNode[] = []
  private prepared = new WeakMap<Transmission, Prepared>()
  private bank: VoiceBank
  private masterLevel = NaN
  private eltLevel = NaN
  private off: (() => void)[] = []
  private synthVoices: SpeechSynthesisVoice[] = []
  private cancelled = false
  ear: Ear = { kind: 'none' }
  listener: Listener | null = null
  beacon: Point | null = null // an ELT transmitting on 121.5

  constructor(private deps: RadioDeps) {
    this.bank = deps.bank ?? voices
    const wake = () => this.audio()
    addEventListener('pointerdown', wake)
    addEventListener('keydown', wake)
    this.off.push(() => removeEventListener('pointerdown', wake), () => removeEventListener('keydown', wake))
    if (typeof speechSynthesis !== 'undefined') {
      const list = () => (this.synthVoices = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('en')))
      list()
      speechSynthesis.addEventListener('voiceschanged', list)
      this.off.push(() => speechSynthesis.removeEventListener('voiceschanged', list))
    }
  }

  say(t: Omit<Transmission, 'queued'>) {
    const line: Transmission = { ...t, queued: performance.now() }
    this.place(line)
    this.queue.push(line)
    this.prepare(line)
  }
  // A person says it where the player is now, or in the cabin if they're flying together.
  private place(t: Transmission) {
    if (t.from === 'person' && !t.near && this.listener) t.near = this.listener.airborne || this.deps.aboard?.(t.speaker) ? 'cabin' : { ...this.listener.at }
  }
  // Starts fetching the clips for a line, so they're ready when it's its turn.
  private prepare(t: Transmission) {
    if (this.prepared.has(t) || !this.ctx) return
    const p: Prepared = { done: false, started: performance.now() }
    this.prepared.set(t, p)
    const s = cast[t.speaker]
    void this.bank.line(this.ctx, s.id, s.voice.neural, t.text).then((b) => {
      p.buffers = b
      p.done = true
    })
  }
  /** Lightning somewhere about: every set that is switched on and within earshot crackles with it. */
  strike(s: Strike) {
    if (this.ear.kind !== 'none' && this.ctx && this.master && !this.deps.muted?.()) crackle(this.ctx, this.master, s)
  }
  get idle() {
    return !this.busy && !this.queue.length
  }
  get pending() {
    return this.queue.length
  }

  private audio() {
    if (this.deps.output) {
      const out = this.deps.output()
      if (out && out !== this.dest) this.build(out.context as AudioContext, out)
      return
    }
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume()
      return
    }
    if (typeof AudioContext === 'undefined') return
    const ctx = new AudioContext({ latencyHint: 'playback' })
    this.own = true
    this.build(ctx, ctx.destination)
  }

  private build(ctx: AudioContext, dest: AudioNode) {
    this.teardown()
    this.ctx = ctx
    this.dest = dest
    const track = <N extends AudioNode>(n: N) => (this.nodes.push(n), n)
    const gain = (value: number) => track(new GainNode(ctx, { gain: value }))
    const loop = (data: Float32Array) => {
      const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate)
      buffer.copyToChannel(data as Float32Array<ArrayBuffer>, 0)
      const src = track(new AudioBufferSourceNode(ctx, { buffer, loop: true }))
      this.sources.push(src)
      src.start()
      return src
    }
    const rate = ctx.sampleRate
    const master = (this.master = gain(0))
    this.masterLevel = NaN
    master.connect(dest)
    // The voice goes through the same receiver as the static: band-limited, driven, compressed.
    const vhf = voiceChain(ctx, 'vhf')
    this.nodes.push(...vhf.nodes)
    vhf.output.connect(master)
    this.vhf = vhf.input
    const people = this.deps.people?.()
    const intercom = voiceChain(ctx, 'intercom')
    this.nodes.push(...intercom.nodes)
    intercom.output.connect(people?.intercom ?? master)
    this.intercom = intercom.input
    this.air = people?.outside ?? master
    // An AM airband receiver passes roughly 350 Hz to 2.8 kHz, so its hiss is a band, not a fizz.
    const band = track(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 350, Q: 0.7 }))
    band
      .connect(track(new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 2800, Q: 0.7 })))
      .connect(track(new BiquadFilterNode(ctx, { type: 'peaking', frequency: 1400, Q: 0.9, gain: 3 })))
      .connect(master)
    const hiss = loop(staticNoise(rate * 2, 1))
    this.bed = gain(0)
    this.burstGain = gain(0)
    hiss.connect(this.bed).connect(band)
    hiss.connect(this.burstGain).connect(band)
    // Crackle: noise gated in short random bursts, baked once and looped on the audio thread.
    this.crackle = gain(0)
    loop(crackleNoise(rate * 3, 2, rate)).connect(this.crackle).connect(band)
    // ELT: a tone sweeping down about three times a second.
    const tone = track(new OscillatorNode(ctx, { type: 'square', frequency: 1050 }))
    const sweep = track(new OscillatorNode(ctx, { type: 'sawtooth', frequency: 2.8 }))
    this.sources.push(tone, sweep)
    sweep.connect(gain(-420)).connect(tone.frequency)
    const elt = (this.elt = gain(0))
    this.eltLevel = NaN
    tone.connect(track(new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 1100 }))).connect(elt).connect(master)
    tone.start()
    sweep.start()
    for (const t of this.queue) this.prepare(t)
  }

  private teardown() {
    for (const s of this.sources) {
      try {
        s.stop()
      } catch {
        // never started
      }
    }
    for (const n of this.nodes) n.disconnect()
    this.nodes = []
    this.sources = []
    for (const s of this.playing)
      try {
        s.stop()
      } catch {
        // never started
      }
    this.playing = []
    this.master = this.bed = this.crackle = this.burstGain = this.elt = this.vhf = this.intercom = this.air = this.spoken = undefined
  }

  /** Static and squelch for one transmission, all on the audio clock. */
  private key(at: number, q: number) {
    const bed = this.bed?.gain,
      crackle = this.crackle?.gain
    if (!bed || !crackle) return
    hold(bed, at)
    bed.setTargetAtTime(0.006 + (1 - q) * 0.05, at + 0.03, 0.02)
    // A weak signal crackles; a strong one barely at all.
    hold(crackle, at)
    crackle.setTargetAtTime(0.12 * (1 - q) ** 1.5, at + 0.03, 0.02)
    this.burst(0.09, 0.04, at) // key-up click
  }

  private unkey(at: number, squelch: boolean) {
    for (const g of [this.bed?.gain, this.crackle?.gain]) {
      if (!g) continue
      hold(g, at)
      g.setTargetAtTime(0, at, 0.02)
    }
    if (squelch) this.burst(0.11, 0.14, at) // squelch tail
  }

  // A burst of open static: rises in a few milliseconds, holds, and falls away.
  private burst(level: number, seconds: number, at = this.ctx?.currentTime ?? 0) {
    const g = this.burstGain?.gain
    if (!g) return
    hold(g, at)
    g.linearRampToValueAtTime(level, at + 0.004)
    g.setValueAtTime(level, at + seconds)
    g.setTargetAtTime(0, at + seconds, 0.03)
  }

  private quality(from: Transmitter) {
    const ear = this.ear
    if (from === 'person') return 1
    if (ear.kind === 'none') return 0
    if (from === 'sky') return 0.8
    const antenna = { x: from.x, z: from.z, y: Math.max(0, this.deps.altitude(from.x, from.z)) + 12 }
    if (ear.kind === 'office' && Math.hypot(from.x - ear.at.x, from.z - ear.at.z) < 60) return 0.97
    return signal(antenna, { ...ear.at, y: ear.at.y + (ear.kind === 'cockpit' ? 1 : 0) }, this.deps.altitude)
  }

  update() {
    const now = performance.now()
    this.audio()
    this.follow()
    for (const t of this.queue) this.place(t)
    // Lines nobody can hear: urgent ones wait (up to eight minutes), the rest are lost. A person
    // doesn't wait long for you to come back.
    this.queue = this.queue.filter((t) =>
      t.from === 'person' ? now - t.queued < personWait : t.urgent ? now - t.queued < 480000 : now - t.queued < 20000,
    )
    if (this.ctx && this.master && this.elt) {
      const t = this.ctx.currentTime
      const level = this.deps.muted?.() ? 0 : this.ear.kind === 'door' ? 0.45 : 1
      if (level !== this.masterLevel) {
        this.masterLevel = level
        this.master.gain.setTargetAtTime(level, t, 0.05)
      }
      let elt = 0
      if (this.beacon && this.ear.kind === 'cockpit') {
        const d = Math.hypot(this.beacon.x - this.ear.at.x, this.beacon.z - this.ear.at.z)
        const q = signal(this.beacon, this.ear.at, this.deps.altitude)
        elt = (0.07 * q) / (1 + d / 700) * (this.busy ? 0.3 : 1)
      }
      if (Math.abs(elt - this.eltLevel) > 0.002 || (elt === 0 && this.eltLevel !== 0)) {
        this.eltLevel = elt
        this.elt.gain.setTargetAtTime(elt, t, 0.1)
      }
    }
    if (this.busy || !this.queue.length) return
    if (typeof speechSynthesis !== 'undefined' && (speechSynthesis.speaking || speechSynthesis.pending)) return
    if (now - this.lastEnd < 1100) return
    if (this.deps.quiet && !this.deps.quiet()) return
    const next = this.queue.findIndex((t) => this.audible(t))
    if (next < 0) return
    const t = this.queue[next]
    if (this.deps.output && !this.ctx) return // the game's mix comes up with the first flight or walk
    this.prepare(t)
    const ready = this.prepared.get(t)
    // Wait a moment for the clip to load; after that, say it with speech synthesis.
    if (ready && !ready.done && now - ready.started < 4000) return
    if (ready?.buffers && this.ctx?.state === 'suspended') return
    this.queue.splice(next, 1)
    const q = this.quality(t.from)
    if (q < 0.18 && t.from !== 'person') {
      // Unreadable: a burst of broken static now, and the sender tries again later.
      if (t.urgent && !t.repeat) this.queue.push({ ...t, text: 'I say again. ' + t.text, repeat: true, queued: now })
      this.play(t, [{ hiss: 1.4 }], q)
      return
    }
    let s = mix(t.text, Math.floor(now))
    const random = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
    if (ready?.buffers && this.ctx) return this.clips(t, ready.buffers, q, random)
    if (typeof speechSynthesis === 'undefined' || this.deps.muted?.()) return // nothing can say it
    this.play(t, t.from === 'person' ? [{ say: t.text }] : segments(t.text, q, random), q)
  }

  // Whether a line can be heard right now: a person nearby, or a radio set within earshot.
  private audible(t: Transmission) {
    if (t.from === 'person') {
      const mouth = t.near === 'cabin' ? undefined : this.deps.mouth?.(t.speaker)
      return inEarshot(mouth ?? t.near, this.listener)
    }
    return this.ear.kind !== 'none' && (!t.repeat || this.quality(t.from) > 0.35)
  }

  // Rendered clips, back to back as one continuous voice. Over the radio it keys up, loses
  // stretches to dropouts (the voice gated off under a burst of static) and closes with the
  // squelch tail, all on the audio clock.
  private clips(t: Transmission, buffers: AudioBuffer[], q: number, random: () => number) {
    const ctx = this.ctx!
    this.busy = true
    this.cancelled = false
    const person = t.from === 'person'
    const level = person ? 1 : 0.55 + 0.45 * q
    const gain = new GainNode(ctx, { gain: level })
    let path: Path | undefined
    if (!person) gain.connect(this.vhf!)
    else if (t.near === 'cabin' || !t.near) gain.connect(this.intercom!)
    else {
      // Relative to the head, so the context's own listener can stay where it is.
      const pan = new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 2, rolloffFactor: 1 })
      const air = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 20000, Q: 0.5 })
      gain.connect(air).connect(pan).connect(this.air!)
      path = { pan, air }
      this.spoken = { who: t.speaker, from: { ...t.near }, path, gain }
      this.follow(true)
    }
    const key = ctx.currentTime
    const start = key + (person ? 0.05 : 0.16)
    if (!person) this.key(key, q)
    let end = start
    this.playing = buffers.map((b, i) => {
      const src = new AudioBufferSourceNode(ctx, { buffer: b })
      src.connect(gain)
      src.start(end)
      end += b.duration + (i < buffers.length - 1 ? 0.04 : 0)
      return src
    })
    if (!person) {
      for (const [a, b] of dropouts(end - start, q, random)) {
        gain.gain.setValueAtTime(level, start + a)
        gain.gain.linearRampToValueAtTime(0, start + a + 0.02)
        gain.gain.setValueAtTime(0, start + b - 0.02)
        gain.gain.linearRampToValueAtTime(level, start + b)
        this.burst(0.13, b - a, start + a)
      }
      this.unkey(end, true)
    }
    this.playing[this.playing.length - 1].onended = () => {
      gain.disconnect()
      path?.air.disconnect()
      path?.pan.disconnect()
      if (this.spoken?.gain === gain) this.spoken = undefined
      if (this.cancelled) return
      this.playing = []
      this.busy = false
      this.lastEnd = performance.now()
    }
  }

  // The voice stays with the person as they walk and with the ground as you turn your head.
  private readonly bearing: Point = { x: 0, y: 0, z: 0 }
  private follow(now = false) {
    const s = this.spoken
    if (!s || !this.listener || !this.ctx) return
    const mouth = this.deps.mouth?.(s.who)
    if (mouth) {
      s.from.x = mouth.x
      s.from.y = mouth.y
      s.from.z = mouth.z
    }
    const d = heardFrom(this.listener, s.from, this.bearing), t = this.ctx.currentTime
    const to = (p: AudioParam, v: number) => (now ? p.setValueAtTime(v, t) : p.setTargetAtTime(v, t, 0.03))
    to(s.path.pan.positionX, this.bearing.x)
    to(s.path.pan.positionY, this.bearing.y)
    to(s.path.pan.positionZ, this.bearing.z)
    to(s.path.air.frequency, absorptionCutoff(d))
  }

  private synthVoice(v: Voice, id: string) {
    const fit = this.synthVoices.filter((x) => (v.sex === 'f' ? femaleNames : maleNames).test(x.name))
    const accent = (list: SpeechSynthesisVoice[]) =>
      v.accent === 'gb' ? list.filter((x) => /gb|uk/i.test(x.lang + x.name)) : v.accent === 'us' ? list.filter((x) => /us/i.test(x.lang)) : list
    const pool = [accent(fit), fit, accent(this.synthVoices), this.synthVoices].find((l) => l.length) ?? []
    return pool.length ? pool[mix(id) % pool.length] : null
  }

  private play(t: Transmission, parts: Segment[], q: number) {
    this.busy = true
    this.cancelled = false
    const person = t.from === 'person'
    const now = () => this.ctx?.currentTime ?? 0
    const speaker = cast[t.speaker]
    const voice = this.synthVoice(speaker.voice, speaker.id)
    const finish = () => {
      if (!person) this.unkey(now(), true)
      this.busy = false
      this.lastEnd = performance.now()
    }
    if (!person) this.key(now(), q)
    let i = 0
    const next = () => {
      if (this.cancelled) return finish()
      const part = parts[i++]
      if (!part) return finish()
      if ('hiss' in part) {
        this.burst(0.13, part.hiss)
        setTimeout(next, part.hiss * 1000)
        return
      }
      const u = new SpeechSynthesisUtterance(part.say)
      u.voice = voice
      u.pitch = speaker.voice.pitch
      u.rate = speaker.voice.rate * (t.urgent ? 1.04 : 1)
      u.volume = this.deps.muted?.() ? 0 : person ? 1 : 0.55 + 0.45 * q
      let done = false
      const go = () => {
        if (done) return
        done = true
        next()
      }
      u.onend = u.onerror = go
      // Some engines never fire `end` for long lines; move on regardless.
      setTimeout(go, 2500 + part.say.split(' ').length * 650)
      speechSynthesis.speak(u)
    }
    setTimeout(next, person ? 0 : 160)
  }

  dispose() {
    this.cancelled = true
    for (const f of this.off) f()
    if (typeof speechSynthesis !== 'undefined' && this.busy) speechSynthesis.cancel()
    this.teardown()
    if (this.own) void this.ctx?.close()
  }
  // What carries over a code swap.
  snapshot() {
    return this.queue.map((t) => ({ ...t, queued: 0 }))
  }
  restore(list: Transmission[]) {
    const now = performance.now()
    this.queue = list.map((t) => ({ ...t, queued: now }))
    for (const t of this.queue) this.prepare(t)
  }
}

// Holds a gain where it is now and drops what was scheduled after, so a new envelope starts
// from the current level instead of jumping.
function hold(g: AudioParam, at: number) {
  if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(at)
  else {
    g.cancelScheduledValues(at)
    g.setValueAtTime(g.value, at)
  }
}

function staticNoise(length: number, seed: number) {
  const data = new Float32Array(length)
  let s = seed
  for (let i = 0; i < length; i++) data[i] = ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1
  return data
}

/** Noise gated into short bursts (8 to 40 ms, about a third of the time) with soft 2 ms edges. */
export function crackleNoise(length: number, seed: number, rate = 48000) {
  const data = staticNoise(length, seed)
  let s = seed * 7919 + 1
  const random = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
  const edge = Math.max(1, Math.round(0.002 * rate))
  for (let i = 0; i < length; ) {
    const slot = Math.round((0.008 + random() * 0.032) * rate)
    const on = random() < 0.32
    for (let j = 0; j < slot && i + j < length; j++) {
      const ramp = Math.min(1, j / edge, (slot - j) / edge)
      data[i + j] *= on ? ramp : 0
    }
    i += slot
  }
  return data
}
