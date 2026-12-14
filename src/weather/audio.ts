import { clamp } from '../land'
import type { Atmosphere } from './atmosphere'

// Use the motor's gesture-unlocked context and play into its mix (the cabin bus), so the beds
// get the cabin, the master EQ and the limiter. Generate three independent stereo impact beds
// once instead of allocating nodes for every drop.
type Samples = Record<'glass' | 'fabric' | 'hail' | 'wind', Float32Array<ArrayBuffer>[]>
function voices(out: AudioNode, samples: Samples) {
  const ctx = out.context
  const sources: AudioBufferSourceNode[] = []
  function loop(channels: Float32Array<ArrayBuffer>[], cutoff?: number) {
    const buffer = ctx.createBuffer(2, channels[0].length, ctx.sampleRate)
    for (let ch = 0; ch < 2; ch++) buffer.copyToChannel(channels[ch], ch)
    const source = ctx.createBufferSource(),
      gain = ctx.createGain()
    sources.push(source)
    source.buffer = buffer
    source.loop = true
    gain.gain.value = 0
    if (cutoff) {
      const filter = ctx.createBiquadFilter()
      filter.frequency.value = cutoff
      source.connect(filter).connect(gain)
    } else source.connect(gain)
    gain.connect(out)
    source.start()
    return (level: number) => gain.gain.setTargetAtTime(level, ctx.currentTime, 0.085)
  }
  // The baked impacts carry white-noise ticks up to Nyquist; heard from inside they are patter,
  // not fizz, so each bed is low-passed above its ring.
  const glass = loop(samples.glass, 4200)
  const fabric = loop(samples.fabric, 2400)
  const hail = loop(samples.hail, 5000)
  const wind = loop(samples.wind, 430)
  return {
    out,
    mix(weather: Atmosphere, enabled: boolean) {
      const airflow = enabled ? clamp(weather.wind.length() / 16) : 0
      const impact = enabled ? weather.film * (0.55 + clamp(weather.speed / 54)) : 0
      glass(0.17 * impact)
      fabric(0.22 * impact)
      hail(0.46 * impact * weather.conditions.hail)
      wind(0.31 * airflow)
    },
    stop() {
      for (const source of sources) {
        source.stop()
        source.disconnect()
      }
    },
  }
}

export function weatherAudio(weather: Atmosphere) {
  let beds: ReturnType<typeof voices> | undefined
  let worker: Worker | undefined
  let pending: AudioNode | undefined
  return {
    update(out?: AudioNode) {
      const ctx = out?.context as AudioContext | undefined
      if (out && ctx && out !== beds?.out && out !== pending && ctx.state !== 'closed' &&
          (weather.film || weather.wind.lengthSq())) {
        pending = out
        worker?.terminate()
        worker = new Worker(new URL('./beds.worker.ts', import.meta.url), { type: 'module' })
        worker.onmessage = ({ data }: MessageEvent<Samples>) => {
          worker?.terminate()
          worker = pending = undefined
          if (ctx.state === 'closed') return
          beds?.stop()
          beds = voices(out, data)
        }
        worker.postMessage(ctx.sampleRate)
      }
      beds?.mix(weather, !!out && out === beds?.out)
    },
    dispose() {
      worker?.terminate()
      beds?.stop()
    },
  }
}
