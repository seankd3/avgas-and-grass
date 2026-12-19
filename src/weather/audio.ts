import { clamp } from '../math'
import type { Atmosphere } from './atmosphere'

// Hail on the airframe. Rain on the Plexiglas and fabric, and the wind, are synthesized with the
// airplane (src/audio/synth.ts); hail is not, so it plays from a stereo impact bed baked once, in a
// worker, the first time hail falls. Play into the motor's gesture-unlocked context and its mix (the
// cabin bus), so the bed gets the cabin, the master EQ and the limiter.
export type Beds = { hail: Float32Array<ArrayBuffer>[] }
function voices(out: AudioNode, samples: Beds) {
  const ctx = out.context
  const buffer = ctx.createBuffer(2, samples.hail[0].length, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) buffer.copyToChannel(samples.hail[ch], ch)
  const source = ctx.createBufferSource(),
    filter = ctx.createBiquadFilter(),
    gain = ctx.createGain()
  source.buffer = buffer
  source.loop = true
  gain.gain.value = 0
  // The baked impacts carry white-noise ticks up to Nyquist; heard from inside they are patter,
  // not fizz, so the bed is low-passed above its ring.
  filter.frequency.value = 5000
  source.connect(filter).connect(gain).connect(out)
  source.start()
  return {
    out,
    mix(weather: Atmosphere, enabled: boolean) {
      const impact = enabled ? weather.film * (0.55 + clamp(weather.speed / 54)) : 0
      gain.gain.setTargetAtTime(0.46 * impact * clamp(weather.conditions.hail), ctx.currentTime, 0.085)
    },
    stop() {
      source.stop()
      source.disconnect()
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
      if (out && ctx && out !== beds?.out && out !== pending && ctx.state !== 'closed' && weather.conditions.hail > 0) {
        pending = out
        worker?.terminate()
        worker = new Worker(new URL('./beds.worker.ts', import.meta.url), { type: 'module' })
        worker.onmessage = ({ data }: MessageEvent<Beds>) => {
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
