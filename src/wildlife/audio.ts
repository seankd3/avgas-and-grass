import { clamp, random } from '../land'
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
  const rate = ctx.sampleRate
  const buffer = ctx.createBuffer(1, Math.ceil(duration * rate), rate)
  const data = buffer.getChannelData(0)
  const rng = random(1239)
  function resonance(freq: number) {
    const decay = Math.exp((-Math.PI * freq) / (6 * rate))
    const a = 2 * decay * Math.cos((2 * Math.PI * freq) / rate)
    let y = 0,
      z = 0
    return (x: number) => {
      const next = x + a * y - decay * decay * z
      z = y
      y = next
      return next * freq * freq
    }
  }
  const chest = resonance(low),
    throat = resonance(high)
  let phase = 0,
    peak = 0
  for (let i = 0; i < data.length; i++) {
    const t = i / rate,
      u = t / duration
    const envelope = call === 'snap' ? Math.exp(-u * 7) : Math.min(1, u * 8) * (1 - u ** 2)
    phase += (fundamental * (1 - u * 0.34 + 0.14 * Math.sin(t * 22) + rng() * 0.18)) / rate
    const source = (1 - air) * ((phase % 1) ** 7 - 0.125) + air * (rng() - 0.5)
    data[i] = (chest(source) + 0.38 * throat(source)) * envelope
    peak = Math.max(peak, Math.abs(data[i]))
  }
  for (let i = 0; i < data.length; i++) data[i] /= peak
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
