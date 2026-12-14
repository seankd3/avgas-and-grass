import { random } from '../land'

// Bake outside the animation callback. Transfer each stereo pair so the
// main thread only needs to copy the samples into its Web Audio buffers.
self.onmessage = ({ data: rate }: MessageEvent<number>) => {
  const rng = random(2704)
  function loop(seconds: number, fill: (data: Float32Array) => void) {
    const pair = [new Float32Array(Math.floor(rate * seconds)), new Float32Array(Math.floor(rate * seconds))]
    for (const data of pair) fill(data)
    return pair
  }
  function impacts(period: number, hz: number, decay: number, density: number) {
    return loop(period, (data) => {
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
  )
  const beds = { glass, fabric, hail, wind }
  self.postMessage(beds, { transfer: Object.values(beds).flat().map(channel => channel.buffer) })
}
