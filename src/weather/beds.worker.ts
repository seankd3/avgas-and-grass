import { random } from '../land'
import type { Beds } from './audio'

// Bake the hail bed outside the animation callback. Transfer the stereo pair so the main thread
// only needs to copy the samples into its Web Audio buffer.
self.onmessage = ({ data: rate }: MessageEvent<number>) => {
  const rng = random(2704)
  const period = 6.41,
    hz = 904,
    decay = 0.013,
    density = 23
  const hail = [new Float32Array(Math.floor(rate * period)), new Float32Array(Math.floor(rate * period))]
  // Each stone rings at about `hz` with a sharp tick on impact.
  for (const data of hail) {
    for (let i = 0; i < period * density; i++) {
      const start = Math.floor(rng() * data.length)
      const amplitude = 0.18 + 0.79 * rng() ** 3
      const angular = hz * 2 * Math.PI * (0.76 + rng() * 0.58)
      for (let j = 0; j < decay * 6 * rate; j++) {
        const t = j / rate
        const ring = Math.sin(t * angular) + 0.39 * Math.sin(t * angular * 1.71)
        const tick = (rng() - 0.5) * 2 * Math.exp(-t * 650)
        data[(start + j) % data.length] += amplitude * (ring + tick) * Math.exp(-t / decay)
      }
    }
  }
  const beds: Beds = { hail }
  self.postMessage(beds, { transfer: hail.map((channel) => channel.buffer) })
}
