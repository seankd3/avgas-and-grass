// The VHF radio. Each transmission keys up with a click, plays over a band-limited static bed
// whose level follows signal strength, loses words to dropouts on a weak signal, and closes with
// a squelch tail. Speech synthesis can't be routed through Web Audio, so the radio colour comes
// from what surrounds the voice: static, dropouts, clipped volume and the squelch.
import { cast, type SpeakerId, type Voice } from './cast'
import type { Transmitter } from './model'
import { signal, type Point } from './signal'
import { mix } from './rng'

export type Ear =
  | { kind: 'cockpit'; at: Point } // headset on
  | { kind: 'office'; at: Point } // the base station speaker on the porch
  | { kind: 'door'; at: Point } // standing by the airplane with the door open
  | { kind: 'none' }
export interface Transmission {
  speaker: SpeakerId
  text: string
  from: Transmitter
  urgent: boolean
  repeat?: boolean
  queued: number
}
export interface RadioDeps {
  altitude: (x: number, z: number) => number
  quiet?: () => boolean // false while the crew radio or the player is talking
  muted?: () => boolean
}
type Segment = { say: string } | { hiss: number }

const femaleNames = /female|woman|zira|susan|samantha|victoria|karen|moira|tessa|fiona|serena|allison|ava|kate|libby|sonia|jenny|aria|michelle|google us english$/i
const maleNames = /\bmale|david|mark|daniel|alex|fred|george|ryan|guy|tom|aaron|arthur|google uk english male/i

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

export class Radio {
  private queue: Transmission[] = []
  private busy = false
  private lastEnd = 0
  private ctx?: AudioContext
  private master?: GainNode
  private bed?: GainNode
  private elt?: GainNode
  private bedLevel = 0
  private q = 1
  private off: (() => void)[] = []
  private voices: SpeechSynthesisVoice[] = []
  private cancelled = false
  ear: Ear = { kind: 'none' }
  beacon: Point | null = null // an ELT transmitting on 121.5

  constructor(private deps: RadioDeps) {
    const wake = () => this.audio()
    addEventListener('pointerdown', wake)
    addEventListener('keydown', wake)
    this.off.push(() => removeEventListener('pointerdown', wake), () => removeEventListener('keydown', wake))
    if (typeof speechSynthesis !== 'undefined') {
      const list = () => (this.voices = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('en')))
      list()
      speechSynthesis.addEventListener('voiceschanged', list)
      this.off.push(() => speechSynthesis.removeEventListener('voiceschanged', list))
    }
  }

  say(t: Omit<Transmission, 'queued'>) {
    this.queue.push({ ...t, queued: performance.now() })
  }
  get idle() {
    return !this.busy && !this.queue.length
  }
  get pending() {
    return this.queue.length
  }

  private audio() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume()
      return
    }
    if (typeof AudioContext === 'undefined') return
    const ctx = (this.ctx = new AudioContext())
    const master = (this.master = ctx.createGain())
    master.connect(ctx.destination)
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    const noise = ctx.createBufferSource()
    noise.buffer = buffer
    noise.loop = true
    const band = ctx.createBiquadFilter()
    band.type = 'bandpass'
    band.frequency.value = 1700
    band.Q.value = 0.7
    const low = ctx.createBiquadFilter()
    low.type = 'highpass'
    low.frequency.value = 320
    const bed = (this.bed = ctx.createGain())
    bed.gain.value = 0
    noise.connect(band).connect(low).connect(bed).connect(master)
    noise.start()
    // ELT: a tone sweeping down about three times a second.
    const tone = ctx.createOscillator()
    tone.type = 'square'
    tone.frequency.value = 1050
    const sweep = ctx.createOscillator()
    sweep.type = 'sawtooth'
    sweep.frequency.value = 2.8
    const depth = ctx.createGain()
    depth.gain.value = -420
    sweep.connect(depth).connect(tone.frequency)
    const eltBand = ctx.createBiquadFilter()
    eltBand.type = 'bandpass'
    eltBand.frequency.value = 1100
    const elt = (this.elt = ctx.createGain())
    elt.gain.value = 0
    tone.connect(eltBand).connect(elt).connect(master)
    tone.start()
    sweep.start()
  }

  private quality(from: Transmitter) {
    const ear = this.ear
    if (ear.kind === 'none') return 0
    if (from === 'person') return 1
    if (from === 'sky') return 0.8
    const antenna = { x: from.x, z: from.z, y: Math.max(0, this.deps.altitude(from.x, from.z)) + 12 }
    if (ear.kind === 'office' && Math.hypot(from.x - ear.at.x, from.z - ear.at.z) < 60) return 0.97
    return signal(antenna, { ...ear.at, y: ear.at.y + (ear.kind === 'cockpit' ? 1 : 0) }, this.deps.altitude)
  }

  update() {
    const now = performance.now()
    this.audio()
    // Lines nobody can hear: urgent ones wait (up to eight minutes), the rest are lost.
    this.queue = this.queue.filter((t) => (t.urgent ? now - t.queued < 480000 : now - t.queued < 20000))
    if (this.ctx && this.master) {
      const t = this.ctx.currentTime
      this.master.gain.setTargetAtTime(this.deps.muted?.() ? 0 : this.ear.kind === 'door' ? 0.45 : 1, t, 0.05)
      // Static crackles more on a weak signal.
      const crackle = this.busy ? (Math.random() < (1 - this.q) * 0.3 ? 0.25 * (1 - this.q) : 0) : 0
      this.bed!.gain.setTargetAtTime(this.bedLevel + crackle, t, 0.015)
      let elt = 0
      if (this.beacon && this.ear.kind === 'cockpit') {
        const d = Math.hypot(this.beacon.x - this.ear.at.x, this.beacon.z - this.ear.at.z)
        const q = signal(this.beacon, this.ear.at, this.deps.altitude)
        elt = (0.07 * q) / (1 + d / 700) * (this.busy ? 0.3 : 1)
      }
      this.elt!.gain.setTargetAtTime(elt, t, 0.1)
    }
    if (this.busy || !this.queue.length || this.ear.kind === 'none') return
    if (typeof speechSynthesis === 'undefined') {
      this.queue.shift()
      return
    }
    if (speechSynthesis.speaking || speechSynthesis.pending || now - this.lastEnd < 1100) return
    if (this.deps.quiet && !this.deps.quiet()) return
    const next = this.queue.findIndex((t) => !t.repeat || this.quality(t.from) > 0.35)
    if (next < 0) return
    const [t] = this.queue.splice(next, 1)
    const q = this.quality(t.from)
    if (q < 0.18 && t.from !== 'person') {
      // Unreadable: a burst of broken static now, and the sender tries again later.
      if (t.urgent && !t.repeat) this.queue.push({ ...t, text: 'I say again. ' + t.text, repeat: true, queued: now })
      this.play(t, [{ hiss: 1.4 }], q)
      return
    }
    const seeded = mix(t.text, Math.floor(now))
    let s = seeded
    const random = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296)
    this.play(t, t.from === 'person' ? [{ say: t.text }] : segments(t.text, q, random), q)
  }

  private voice(v: Voice, id: string) {
    const fit = this.voices.filter((x) => (v.sex === 'f' ? femaleNames : maleNames).test(x.name))
    const accent = (list: SpeechSynthesisVoice[]) =>
      v.accent === 'gb' ? list.filter((x) => /gb|uk/i.test(x.lang + x.name)) : v.accent === 'us' ? list.filter((x) => /us/i.test(x.lang)) : list
    const pool = [accent(fit), fit, accent(this.voices), this.voices].find((l) => l.length) ?? []
    return pool.length ? pool[mix(id) % pool.length] : null
  }

  private play(t: Transmission, parts: Segment[], q: number) {
    this.busy = true
    this.cancelled = false
    this.q = q
    const person = t.from === 'person'
    const ctx = this.ctx
    const burst = (level: number, seconds: number) => {
      if (!ctx || !this.bed) return
      const at = ctx.currentTime
      this.bed.gain.cancelScheduledValues(at)
      this.bed.gain.setValueAtTime(level, at)
      this.bed.gain.setTargetAtTime(this.bedLevel, at + seconds, 0.03)
    }
    const speaker = cast[t.speaker]
    const voice = this.voice(speaker.voice, speaker.id)
    const finish = () => {
      if (!person) burst(0.32, 0.14) // squelch tail
      this.bedLevel = 0
      this.busy = false
      this.lastEnd = performance.now()
    }
    if (!person) {
      this.bedLevel = 0.012 + (1 - q) * 0.1
      burst(0.2, 0.04) // key-up click
    }
    let i = 0
    const next = () => {
      if (this.cancelled) return finish()
      const part = parts[i++]
      if (!part) return finish()
      if ('hiss' in part) {
        burst(0.28, part.hiss)
        setTimeout(next, part.hiss * 1000)
        return
      }
      const u = new SpeechSynthesisUtterance(part.say)
      u.voice = voice
      u.pitch = speaker.voice.pitch
      u.rate = speaker.voice.rate * (t.urgent ? 1.04 : 1)
      u.volume = person ? 1 : 0.55 + 0.45 * q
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
    void this.ctx?.close()
  }
  // What carries over a code swap.
  snapshot() {
    return this.queue.map((t) => ({ ...t, queued: 0 }))
  }
  restore(list: Transmission[]) {
    const now = performance.now()
    this.queue = list.map((t) => ({ ...t, queued: now }))
  }
}
