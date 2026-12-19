import { random } from '../land'
import { clamp } from '../math'
import type { Call } from './behavior'

// A pulsed noise source with two vocal tract resonances. Bake each call once,
// then vary pitch, stereo bearing and attenuation on the shared game context.
function synth(ctx: AudioContext, call: Call) {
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

export function calls() {
  const buffers = new Map<Call, AudioBuffer>()
  const voices = new Set<AudioBufferSourceNode>()
  return {
    play(ctx: AudioContext, call: Call, distance: number, pan: number) {
      if (ctx.state !== 'running' || distance > 130 || voices.size >= 4) return
      if (!buffers.has(call)) buffers.set(call, synth(ctx, call))
      const src = ctx.createBufferSource(),
        gain = ctx.createGain(),
        stereo = ctx.createStereoPanner()
      src.buffer = buffers.get(call)!
      src.playbackRate.value = 0.93 + Math.random() * 0.14
      gain.gain.value = (call === 'roar' ? 0.8 : 0.42) / (1 + distance * 0.08)
      stereo.pan.value = clamp(pan, -1, 1)
      src.connect(gain).connect(stereo).connect(ctx.destination)
      voices.add(src)
      src.onended = () => voices.delete(src)
      src.start()
    },
    stop() {
      for (const voice of voices) voice.stop()
      voices.clear()
    },
  }
}
