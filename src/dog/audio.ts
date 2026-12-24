import { sends } from '../audio/space'
import { clamp, random } from '../land'

export type Sound = { readonly context?: AudioContext; muted: boolean; bus(name: 'effects'): AudioNode | undefined }

// Two falling whistle notes, or a short rasp above a voiced, descending woof.
function synth(ctx: AudioContext, whistle: boolean) {
  const rate = Math.min(24000, ctx.sampleRate)
  const buffer = ctx.createBuffer(1, Math.ceil(rate * (whistle ? 0.57 : 0.38)), rate)
  const data = buffer.getChannelData(0), rng = random(82)
  let phase = 0, rasp = 0
  for (let i = 0; i < data.length; i++) {
    const t = i / rate, u = i / data.length
    const note = t < 0.26 ? t / 0.24 : (t - 0.26) / 0.31
    const hz = whistle ? (t < 0.26 ? 2010 : 1660) + 280 * Math.sin(note * 4) :
      164 - u * 84 + 23 * Math.sin(t * 23) + 13 * (rng() - 0.5)
    phase += 2 * Math.PI * hz / rate
    rasp = 0.78 * rasp + 0.22 * (rng() - 0.5)
    data[i] = whistle ? Math.sin(phase) * Math.sin(Math.PI * clamp(note)) ** 2 * 0.23 :
      (0.34 * Math.sin(phase) + 0.25 * Math.sin(phase * 3) + 0.13 * Math.sin(phase * 5) + rasp) *
      Math.min(1, u * 14) * (1 - u) ** 2
  }
  return buffer
}

export function dogAudio(sound?: Sound) {
  const active = new Set<AudioBufferSourceNode>(), buffers = new Map<boolean, AudioBuffer>()
  function play(whistle: boolean, distance = 0, bearing = 0, delay = 0, rate = delay ? 1.23 : 1) {
    const ctx = sound?.context, bus = sound?.bus('effects')
    if (!ctx || !bus || sound?.muted || ctx.state !== 'running' || active.size >= 4) return
    if (!buffers.has(whistle)) buffers.set(whistle, synth(ctx, whistle))
    const source = ctx.createBufferSource(), gain = ctx.createGain(), pan = ctx.createStereoPanner()
    source.buffer = buffers.get(whistle)!
    source.playbackRate.value = rate
    gain.gain.value = (whistle ? 0.32 : 0.83) / (1 + distance * 0.12)
    pan.pan.value = clamp(bearing, -1, 1)
    source.connect(gain).connect(pan).connect(bus)
    gain.connect(sends(ctx).call)
    active.add(source)
    source.onended = () => {
      source.disconnect()
      gain.disconnect()
      pan.disconnect()
      active.delete(source)
    }
    source.start(ctx.currentTime + delay)
  }
  return {
    play,
    yip(distance: number, bearing: number) {
      play(false, distance, bearing, 0, 1.72)
      play(false, distance, bearing, 0.21, 2.04)
    },
    stop() {
      for (const voice of active) voice.stop()
      active.clear()
    },
  }
}
