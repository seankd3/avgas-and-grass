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
  // Each drop rings at `hz` times low..low+range; `ringing` weighs the tone against the tick.
  function impacts(period: number, hz: number, decay: number, density: number, low = 0.76, range = 0.58, ringing = 1) {
    return loop(period, (data) => {
      for (let i = 0; i < period * density; i++) {
        const start = Math.floor(rng() * data.length)
        const amplitude = 0.18 + 0.79 * rng() ** 3
        const angular = hz * 2 * Math.PI * (low + rng() * range)
        for (let j = 0; j < decay * 6 * rate; j++) {
          const t = j / rate
          const ring = (Math.sin(t * angular) + 0.39 * Math.sin(t * angular * 1.71)) * ringing
          const tick = (rng() - 0.5) * 2 * Math.exp(-t * 650)
          data[(start + j) % data.length] += amplitude * (ring + tick) * Math.exp(-t / decay)
        }
      }
    })
  }
  const glass = impacts(5.73, 2310, 0.0017, 590)
  // Rain on doped fabric is a soft, papery patter. Long rings at one pitch, this dense, bubble.
  const fabric = impacts(4.57, 300, 0.0022, 190, 0.5, 1.4, 0.55)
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
