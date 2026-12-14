import { clamp, random } from '../land'
import type { Atmosphere } from './atmosphere'

// Use the motor's gesture-unlocked context. Generate three independent
// stereo impact beds once instead of allocating nodes for every drop.
function voices(ctx: AudioContext) {
  const rng = random(2704)
  const sources: AudioBufferSourceNode[] = []
  function loop(seconds: number, fill: (data: Float32Array) => void, cutoff?: number) {
    const buffer = ctx.createBuffer(2, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate)
    for (let ch = 0; ch < 2; ch++) fill(buffer.getChannelData(ch))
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
    gain.connect(ctx.destination)
    source.start()
    return (level: number) => gain.gain.setTargetAtTime(level, ctx.currentTime, 0.085)
  }
  function impacts(period: number, hz: number, decay: number, density: number) {
    return loop(period, (data) => {
      for (let i = 0; i < period * density; i++) {
        const start = Math.floor(rng() * data.length)
        const amplitude = 0.18 + 0.79 * rng() ** 3
        const angular = hz * 2 * Math.PI * (0.76 + rng() * 0.58)
        for (let j = 0; j < decay * 6 * ctx.sampleRate; j++) {
          const t = j / ctx.sampleRate
          const ring = Math.sin(t * angular) + 0.39 * Math.sin(t * angular * 1.71)
          const tick = (rng() - 0.5) * 2 * Math.exp(-t * 650)
          data[(start + j) % data.length] += amplitude * (ring + tick) * Math.exp(-t / decay)
        }
      }
    })
  }
  const glass = impacts(5.73, 2310, 0.0017, 590)
  const fabric = impacts(4.57, 243, 0.006, 190)
  const hail = impacts(6.41, 904, 0.013, 23)
  const wind = loop(
    4,
    (data) => {
      for (let i = 0; i < data.length; i++) data[i] = rng() * 2 - 1
    },
    430,
  )
  return {
    ctx,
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
  return {
    update(ctx?: AudioContext) {
      if (ctx && ctx !== beds?.ctx && ctx.state !== 'closed' && (weather.film || weather.wind.lengthSq())) {
        beds?.stop()
        beds = voices(ctx)
      }
      beds?.mix(weather, !!ctx)
    },
    dispose() {
      beds?.stop()
    },
  }
}
