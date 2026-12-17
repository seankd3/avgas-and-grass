// The sounds of the airplane getting hurt (src/sim/damage's events): the crunch of tube and
// fabric folding, a metal groan under load, the rip of doped linen, the clatter of a prop strike,
// a tyre bursting, the engine stopping dead, water slapping the gear, and the scrape of something
// dragging along the ground. Each is synthesized as its own one-shot on the environment bus, so it
// goes through the cabin's walls with the rest of the airframe's sound and leaves the engine and
// cabin mix alone. The scrape and the water rush are loops whose level follows the contact.
import type { Event } from '../sim/damage'

type Out = { ctx: AudioContext; bus: AudioNode }
const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))

export class DamageSound {
  private noise?: AudioBuffer
  private ctx?: AudioContext
  private scrape?: { gain: GainNode; filter: BiquadFilterNode; src: AudioBufferSourceNode; silentAt?: number }
  private rush?: { gain: GainNode; filter: BiquadFilterNode; src: AudioBufferSourceNode; silentAt?: number }
  private last = new Map<Event['kind'], number>()

  constructor(private out: () => Out | undefined) {}

  private ready() {
    const o = this.out()
    if (!o || o.ctx.state === 'closed') return undefined
    if (this.ctx !== o.ctx) {
      this.stopLoops()
      this.ctx = o.ctx
      const n = o.ctx.createBuffer(1, o.ctx.sampleRate * 2, o.ctx.sampleRate)
      const d = n.getChannelData(0)
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
      this.noise = n
    }
    return o
  }
  private source(o: Out, loop = false) {
    const s = o.ctx.createBufferSource()
    s.buffer = this.noise!
    s.loop = loop
    s.loopStart = 0
    s.loopEnd = this.noise!.duration
    return s
  }
  private env(o: Out, peak: number, attack: number, decay: number, at = o.ctx.currentTime) {
    const g = o.ctx.createGain()
    g.gain.setValueAtTime(0.0001, at)
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), at + attack)
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay)
    return g
  }
  private filter(o: Out, type: BiquadFilterType, f: number, q = 0.7) {
    const b = o.ctx.createBiquadFilter()
    b.type = type
    b.frequency.value = f
    b.Q.value = q
    return b
  }
  // A burst of filtered noise.
  private hiss(o: Out, type: BiquadFilterType, f: number, q: number, peak: number, attack: number, decay: number, at = o.ctx.currentTime) {
    const s = this.source(o, true)
    const g = this.env(o, peak, attack, decay, at)
    s.connect(this.filter(o, type, f, q)).connect(g).connect(o.bus)
    s.start(at, Math.random() * 1.5)
    s.stop(at + attack + decay + 0.05)
  }
  // A decaying tone, falling in pitch by `fall`.
  private tone(o: Out, type: OscillatorType, f: number, fall: number, peak: number, decay: number, at = o.ctx.currentTime) {
    const s = o.ctx.createOscillator()
    s.type = type
    s.frequency.setValueAtTime(f, at)
    s.frequency.exponentialRampToValueAtTime(Math.max(10, f * fall), at + decay)
    const g = this.env(o, peak, 0.004, decay, at)
    s.connect(g).connect(o.bus)
    s.start(at)
    s.stop(at + decay + 0.05)
  }

  play(e: Event, rpm: number) {
    const o = this.ready()
    if (!o) return
    const now = o.ctx.currentTime
    // Many contacts in one moment are one sound.
    if (now - (this.last.get(e.kind) ?? -1) < 0.07) return
    this.last.set(e.kind, now)
    const k = clamp(e.strength)
    switch (e.kind) {
      case 'crunch': {
        // A low body thump, a mid crumple and a scatter of cracks as tubes and stringers give.
        this.tone(o, 'sine', 70, 0.5, 0.9 * k, 0.35)
        this.hiss(o, 'lowpass', 900 + 1600 * k, 0.8, 0.8 * k, 0.005, 0.25 + 0.35 * k)
        for (let i = 0; i < 3 + 8 * k; i++)
          this.hiss(o, 'bandpass', 1800 + Math.random() * 3200, 4, 0.35 * k, 0.001, 0.02 + Math.random() * 0.04, now + Math.random() * (0.1 + 0.25 * k))
        break
      }
      case 'stress': {
        // A groan: a buzzing tone through a narrow resonance, bending down as the metal yields,
        // with a ping where something lets go.
        const s = o.ctx.createOscillator()
        s.type = 'sawtooth'
        s.frequency.setValueAtTime(140 + 60 * Math.random(), now)
        s.frequency.linearRampToValueAtTime(85 + 20 * Math.random(), now + 0.7)
        const f = this.filter(o, 'bandpass', 700 + 300 * Math.random(), 9)
        const g = this.env(o, 0.4 * k, 0.08, 0.75)
        s.connect(f).connect(g).connect(o.bus)
        s.start(now)
        s.stop(now + 0.9)
        this.tone(o, 'sine', 1900 + 600 * Math.random(), 0.97, 0.12 * k, 0.5, now + 0.25 + Math.random() * 0.2)
        break
      }
      case 'tear': {
        // Doped linen ripping: bright noise chopped into a zipper that speeds up as it goes.
        const s = this.source(o)
        const hp = this.filter(o, 'highpass', 1400, 0.8)
        const chop = o.ctx.createGain()
        chop.gain.value = 0
        const lfo = o.ctx.createOscillator()
        lfo.type = 'square'
        lfo.frequency.setValueAtTime(45, now)
        lfo.frequency.exponentialRampToValueAtTime(160, now + 0.45)
        const depth = o.ctx.createGain()
        depth.gain.value = 0.5
        lfo.connect(depth).connect(chop.gain)
        const g = this.env(o, 0.55 * (0.4 + 0.6 * k), 0.02, 0.5)
        s.connect(hp).connect(chop).connect(g).connect(o.bus)
        s.start(now, Math.random())
        lfo.start(now)
        s.stop(now + 0.6)
        lfo.stop(now + 0.6)
        break
      }
      case 'prop': {
        // Each blade slapping the ground: a clack at the blade-passing rate that dies as the
        // propeller slows, and the ring of the bent aluminium.
        const pass = clamp((2 * rpm) / 60, 8, 90)
        const n = Math.round(4 + 10 * k)
        for (let i = 0; i < n; i++) {
          const at = now + (i / pass) * (1 + i * 0.08)
          this.hiss(o, 'highpass', 2500, 0.7, 0.7 * k * (1 - i / n), 0.001, 0.025, at)
          this.tone(o, 'triangle', 160, 0.6, 0.35 * k * (1 - i / n), 0.05, at)
        }
        this.tone(o, 'sine', 2300, 0.98, 0.2 * k, 0.6)
        this.tone(o, 'sine', 3700, 0.98, 0.12 * k, 0.45)
        break
      }
      case 'stop':
        // The crank stopping dead: a heavy clunk through the mount and a short metallic bang.
        this.tone(o, 'sine', 55, 0.6, 1, 0.4)
        this.hiss(o, 'bandpass', 900, 1.5, 0.7, 0.002, 0.18)
        this.tone(o, 'square', 300, 0.5, 0.2, 0.08)
        break
      case 'burst':
        this.hiss(o, 'lowpass', 6000, 0.5, 1, 0.001, 0.08)
        this.tone(o, 'sine', 60, 0.5, 0.9, 0.25)
        this.hiss(o, 'lowpass', 700, 0.7, 0.4, 0.05, 0.9)
        break
      case 'splash':
        this.tone(o, 'sine', 90, 0.5, 0.5 * k, 0.25)
        this.hiss(o, 'lowpass', 1300 + 1500 * k, 0.6, 0.7 * k, 0.012, 0.5 + 0.5 * k)
        this.hiss(o, 'bandpass', 3500, 1, 0.25 * k, 0.05, 0.7, now + 0.05)
        break
      case 'scrape':
        this.hiss(o, 'bandpass', 1500 + 1500 * Math.random(), 3, 0.4 * k, 0.01, 0.15)
        break
    }
  }

  // The loops: metal and fabric dragging on the ground, and water rushing past the gear.
  update(scraping: number, wet: number) {
    const o = this.ready()
    if (!o) return
    const now = o.ctx.currentTime
    const loop = (key: 'scrape' | 'rush', level: number, type: BiquadFilterType, f: number, q: number) => {
      let l = this[key]
      if (level < 0.01) {
        if (!l) return
        if (l.silentAt === undefined) {
          l.silentAt = now
          l.gain.gain.setTargetAtTime(0, now, 0.05)
        } else if (now - l.silentAt > 0.35) {
          try {
            l.src.stop()
          } catch {
            /* already stopped */
          }
          l.src.disconnect()
          l.filter.disconnect()
          l.gain.disconnect()
          this[key] = undefined
        }
        return
      }
      if (!l) {
        const src = this.source(o, true)
        const filter = this.filter(o, type, f, q)
        const gain = o.ctx.createGain()
        gain.gain.value = 0
        src.connect(filter).connect(gain).connect(o.bus)
        src.start()
        l = this[key] = { src, filter, gain }
      }
      l.silentAt = undefined
      l.gain.gain.setTargetAtTime(level, now, 0.05)
      return l
    }
    const s = loop('scrape', 0.6 * clamp(scraping), 'bandpass', 1800, 1.6)
    // A harder scrape grinds lower and rougher.
    if (s) s.filter.frequency.setTargetAtTime(2400 - 900 * clamp(scraping), now, 0.1)
    loop('rush', 0.5 * clamp(wet), 'lowpass', 2200, 0.5)
  }

  private stopLoops() {
    for (const key of ['scrape', 'rush'] as const) {
      const l = this[key]
      if (!l) continue
      try {
        l.src.stop()
      } catch {
        /* already stopped */
      }
      l.gain.disconnect()
      this[key] = undefined
    }
  }
  dispose() {
    this.stopLoops()
  }
}
