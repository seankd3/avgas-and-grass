import { random } from '../land'
import { pointSource, type Ear } from '../audio/point'
import type { Vec } from '../audio/space'
import type { Call } from './behavior'

// A pulsed noise source with two vocal tract resonances. Bake each call once,
// then vary pitch and place it in the world through the game's mix.
function synth(ctx: BaseAudioContext, call: Call) {
  const [duration, fundamental, low, high, air] = {
    huff: [0.55, 54, 420, 1200, 0.95],
    snap: [0.12, 0, 920, 3100, 1],
    roar: [1.65, 49, 285, 770, 0.48],
    grunt: [0.84, 81, 245, 510, 0.18],
    croak: [0.49, 290, 720, 1790, 0.34],
  }[call]
  // Calls carry all their formants below 4 kHz; 22.05 kHz halves sample work without losing tone.
  const rate = Math.min(22050, ctx.sampleRate)
  const length = Math.ceil(duration * rate)
  const buffer = ctx.createBuffer(1, length, rate)
  const data = buffer.getChannelData(0)
  const rng = random(1239)
  const lowDecay = Math.exp((-Math.PI * low) / (6 * rate))
  const lowA = 2 * lowDecay * Math.cos((2 * Math.PI * low) / rate)
  const lowD2 = lowDecay * lowDecay
  const lowScale = low * low
  const highDecay = Math.exp((-Math.PI * high) / (6 * rate))
  const highA = 2 * highDecay * Math.cos((2 * Math.PI * high) / rate)
  const highD2 = highDecay * highDecay
  const highScale = 0.38 * high * high
  let ly = 0,
    lz = 0,
    hy = 0,
    hz = 0
  let phase = 0,
    peak = 0
  const invRate = 1 / rate,
    invDuration = 1 / duration
  const snap = call === 'snap'
  const voiced = 1 - air
  for (let i = 0; i < length; i++) {
    const t = i * invRate,
      u = t * invDuration
    const envelope = snap ? Math.exp(-u * 7) : (u * 8 < 1 ? u * 8 : 1) * (1 - u * u)
    phase += fundamental * (1 - u * 0.34 + 0.14 * Math.sin(t * 22) + rng() * 0.18) * invRate
    const p = phase - Math.floor(phase)
    const p2 = p * p
    const source = voiced * (p2 * p2 * p2 * p - 0.125) + air * (rng() - 0.5)
    const lNext = source + lowA * ly - lowD2 * lz
    lz = ly
    ly = lNext
    const hNext = source + highA * hy - highD2 * hz
    hz = hy
    hy = hNext
    const sample = (lNext * lowScale + hNext * highScale) * envelope
    data[i] = sample
    const a = sample < 0 ? -sample : sample
    if (a > peak) peak = a
  }
  if (peak > 0) {
    const invPeak = 1 / peak
    for (let i = 0; i < length; i++) data[i] *= invPeak
  }
  return buffer
}

/** How loud a call arrives, before the air takes its highs. */
const loudness = (call: Call, distance: number) => (call === 'roar' ? 0.8 : 0.42) / (1 + distance * 0.08)
const faintest = 0.035
const most = 4

type Voice = {
  source: AudioBufferSourceNode
  point: ReturnType<typeof pointSource>
  call: Call
  /** The animal's own position, followed while it calls. */
  from: Vec
  danger: boolean
}

export function calls() {
  const buffers = new Map<Call, AudioBuffer>()
  const voices = new Set<Voice>()
  const distance = (from: Vec, ear: Ear) =>
    Math.hypot(from.x - ear.position.x, from.y - ear.position.y, from.z - ear.position.z)
  // A warning meant for the pilot outranks any amount of croaking.
  const rank = (call: Call, from: Vec, danger: boolean, ear: Ear) => loudness(call, distance(from, ear)) + Number(danger)
  function drop(v: Voice, now: number) {
    voices.delete(v)
    v.point.fade()
    v.source.stop(now + 0.15)
  }
  return {
    get playing() {
      return Array.from(voices, (v) => v.call)
    },
    /** Sound a call from `from`, which is read again every update. `danger` marks one aimed at the pilot. */
    play(ctx: BaseAudioContext, out: AudioNode, call: Call, from: Vec, danger: boolean, ear: Ear) {
      const away = distance(from, ear)
      if (ctx.state !== 'running' || loudness(call, away) < faintest) return
      if (voices.size >= most) {
        let least: Voice | undefined,
          low = rank(call, from, danger, ear)
        for (const v of voices) {
          const r = rank(v.call, v.from, v.danger, ear)
          if (r < low) {
            low = r
            least = v
          }
        }
        if (!least) return
        drop(least, ctx.currentTime)
      }
      if (!buffers.has(call)) buffers.set(call, synth(ctx, call))
      const source = ctx.createBufferSource(),
        point = pointSource(ctx, out, ear)
      source.buffer = buffers.get(call)!
      source.playbackRate.value = 0.93 + Math.random() * 0.14
      source.connect(point.input)
      const voice = { source, point, call, from, danger }
      point.place(from, ear, loudness(call, away))
      voices.add(voice)
      source.onended = () => {
        voices.delete(voice)
        source.disconnect()
        point.disconnect()
      }
      // Sound takes its time to get here.
      source.start(ctx.currentTime + away / 343)
    },
    update(ear: Ear) {
      for (const v of voices) v.point.place(v.from, ear, loudness(v.call, distance(v.from, ear)))
    },
    stop() {
      for (const v of voices) v.source.stop()
      voices.clear()
    },
  }
}
