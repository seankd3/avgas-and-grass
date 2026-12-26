import { random } from '../land'

/** Four loops of what snow and mud sound like, one channel each. */
export type SoftBeds = Record<'hiss' | 'creak' | 'squelch' | 'clods', Float32Array<ArrayBuffer>>

/** Baked once, away from the animation frame (soft.worker.ts). */
export function softBeds(rate: number): SoftBeds {
  const rng = random(8317), noise = () => rng() * 2 - 1
  const loop = (seconds: number) => new Float32Array(Math.floor(rate * seconds))
  // One sound laid into a loop, running over its end into its start.
  const lay = (out: Float32Array, seconds: number, sample: (t: number) => number) => {
    const start = Math.floor(rng() * out.length), n = Math.min(out.length, Math.floor(seconds * rate))
    for (let i = 0; i < n; i++) out[(start + i) % out.length] += sample(i / rate)
  }
  /** A resonance at `hz`, `q` cycles wide, which may slide while it rings. */
  const ringer = (q: number) => {
    let low = 0, band = 0
    return (x: number, hz: number) => {
      const f = 2 * Math.sin((Math.PI * Math.min(hz, rate / 6.5)) / rate)
      low += f * band
      band += f * (x - low - band / q)
      return band
    }
  }

  // Dry grains skipping over the crust: a thin, bright rush that comes and goes in waves.
  const hiss = loop(5.3)
  {
    const body = ringer(0.9), edge = ringer(1.4), n = hiss.length
    // Run the filters in, so the end of the loop meets its start.
    for (let i = -Math.floor(rate / 10); i < n; i++) {
      const u = (2 * Math.PI * i) / n
      const wave = 0.62 + 0.2 * Math.sin(2 * u + 0.7) + 0.13 * Math.sin(5 * u + 2.1) + 0.08 * Math.sin(11 * u)
      const x = noise() * (rng() < 0.02 ? 3 : 1)
      const y = 0.55 * body(x, 3100) + 0.5 * edge(x, 5600 + 900 * Math.sin(3 * u))
      if (i >= 0) hiss[i] = 0.5 * wave * y
    }
  }
  // Cold snow does not slide, it sticks and lets go, hundreds of times a second.
  const creak = loop(4.1)
  for (let k = 0; k < 4.1 * 13; k++) {
    const long = 0.05 + 0.09 * rng(), pitch = 210 + 170 * rng(), tone = 1150 + 1300 * rng(), slide = 0.75 + 0.6 * rng()
    const loud = 0.25 + 0.6 * rng() ** 2, ring = ringer(5), crush = ringer(1)
    let phase = 0
    lay(creak, long, (t) => {
      const u = t / long, shape = Math.sin(Math.PI * u) ** 1.4
      phase += (pitch * (1 + (slide - 1) * u) * (1 + 0.06 * noise())) / rate
      const slip = phase >= 1 ? 1 : 0
      phase -= slip
      return loud * shape * (1.5 * ring(slip * 3 + 0.12 * noise(), tone * (1 + 0.25 * (slide - 1) * u)) + 0.22 * crush(noise(), 900))
    })
  }
  // Mud gives way with a wet slap and lets go with a rising suck and a pop.
  const squelch = loop(4.7)
  for (let k = 0; k < 4.7 * 8; k++) {
    const suck = rng() < 0.6, long = suck ? 0.1 + 0.14 * rng() : 0.05 + 0.05 * rng(), loud = 0.3 + 0.6 * rng()
    const from = suck ? 260 + 120 * rng() : 620 + 300 * rng(), to = suck ? from * (2.2 + rng()) : from * 0.45
    const throat = ringer(suck ? 4 : 1.6)
    lay(squelch, long, (t) => {
      const u = t / long
      const bubbles = suck ? 0.55 + 0.45 * Math.sin(2 * Math.PI * (24 + 20 * u) * t) : 1
      return loud * bubbles * (suck ? u ** 0.8 * (1 - u) ** 0.35 * 1.5 : Math.exp(-5 * u) * Math.min(1, 40 * u)) * throat(noise(), from + (to - from) * u * u)
    })
  }
  // Clods on doped fabric and sheet metal: a dull thump with a gritty edge, never a ping.
  const clods = loop(5.9)
  for (let k = 0; k < 5.9 * 15; k++) {
    const hz = 95 + 260 * rng() ** 1.5, loud = 0.12 + 0.85 * rng() ** 3, decay = 0.012 + 0.03 * rng()
    const grit = ringer(1.2)
    lay(clods, decay * 6, (t) => loud * Math.exp(-t / decay) * (Math.sin(2 * Math.PI * hz * t) + 0.35 * Math.exp(-t * 260) * grit(noise(), 1500)))
  }
  const beds: SoftBeds = { hiss, creak, squelch, clods }
  for (const bed of Object.values(beds)) {
    let peak = 0
    for (const x of bed) peak = Math.max(peak, Math.abs(x))
    for (let i = 0; i < bed.length; i++) bed[i] *= 0.9 / peak
  }
  return beds
}
