// The burning gas over a wood fire, as a small volume of fuel and heat. Not a simulation that
// steps: gas at height y left the wood a known time ago, so every row is worked out from what the
// fire was doing then, and the whole volume is a function of the time alone. Headless and pure.
//
// The method (row ages, vents splatted into rows, the two encodings) follows the wood fire in the
// Blueprint Bin notes; the vents and their motion are ours.

import { random, smooth } from '../land'

/** Cells across and up. */
export const ACROSS = 26, UP = 37

/** How long gas takes to climb to a share y of the flame's height, s: the inverse of y = 0.73a + 1.25a². */
export const rowAge = (y: number) => 0.4 * (Math.sqrt(0.5329 + 5 * y) - 0.73)

/** Fuel m and heat e in a cell, as the two bytes the shader reads. */
export const encode = (m: number, e: number): [number, number] =>
  m > 0 ? [Math.min(255, Math.round((255 * m) / (0.681 + 0.83 * m))), Math.min(255, Math.floor((255 * e) / (0.024 + m)))] : [0, 0]

const rng = random(4447)
const gusts = Float32Array.from({ length: 1024 }, () => 2 * rng() - 1)
/** Smooth noise in time, −1 to 1. */
function gust(t: number) {
  const i = Math.floor(t), f = t - i, a = gusts[i & 1023], b = gusts[(i + 1) & 1023]
  return a + (b - a) * f * f * (3 - 2 * f)
}

// Where gas leaves the wood: one place near the middle and two rings of four, in shares of the bed.
const vents = Array.from({ length: 9 }, (_, i) => {
  const ring = i === 0 ? 0 : i < 5 ? 0.13 : 0.25, a = i * 2.4 + 0.5 * rng()
  return {
    x: ring * Math.cos(a), z: ring * Math.sin(a), turn: Math.PI * rng(), phase: 100 * rng(),
    radius: (ring < 0.2 ? 0.095 : 0.062) * (0.85 + 0.3 * rng()), rise: ring < 0.2 ? 0.8 + 0.2 * rng() : 0.4 + 0.35 * rng(),
    fold: 0.9 * rng() - 0.45,
  }
})

const mass = new Float32Array(ACROSS * ACROSS), heat = new Float32Array(ACROSS * ACROSS)
/** Fill `out`, two bytes a cell, x fastest and then height, with the fire as it is at time t, s. */
export function fuelAt(t: number, out: Uint8Array) {
  for (let j = 0; j < UP; j++) {
    const y = (j + 0.5) / UP, age = rowAge(y), born = t - age
    mass.fill(0)
    heat.fill(0)
    for (const v of vents) {
      const past = (age / (0.194 + 0.434 * v.rise)) / (1 + 0.22 * gust(1.3 * born + v.phase))
      if (past >= 1) continue
      const press = gust(1.9 * born + v.phase + 31), feed = 0.76 + 0.24 * gust(2.3 * born + v.phase + 57)
      const m = feed * (1 - 0.29 * past) * (1 - smooth(0.62, 1, past)) * (1 - smooth(0.91, 1, y))
      const h = Math.min(1, Math.max(0, 0.94 - 0.42 * past + 0.18 * gust(3.1 * born + v.phase + 83)))
      const turn = v.turn + 0.9 * gust(0.8 * born + v.phase + 11) + 1.6 * past, c = Math.cos(turn), s = Math.sin(turn)
      // Tongues draw together as they rise, and sway.
      const x = 0.5 + v.x * (1 - 0.5 * y) + 0.1 * y * gust(1.1 * born + v.phase + 7)
      const z = 0.5 + v.z * (1 - 0.5 * y) + 0.1 * y * gust(1.1 * born + v.phase + 19)
      const long = (0.018 + 1.4 * v.radius) * (1 - 0.42 * past), broad = long * (0.68 + 0.18 * press)
      const x0 = Math.max(0, Math.floor((x - long) * ACROSS)), x1 = Math.min(ACROSS - 1, Math.ceil((x + long) * ACROSS))
      const z0 = Math.max(0, Math.floor((z - long) * ACROSS)), z1 = Math.min(ACROSS - 1, Math.ceil((z + long) * ACROSS))
      for (let k = z0; k <= z1; k++)
        for (let i = x0; i <= x1; i++) {
          const dx = (i + 0.5) / ACROSS - x, dz = (k + 0.5) / ACROSS - z
          const p = (dx * c + dz * s) / long, q = (dz * c - dx * s) / broad + v.fold * (p * p - 0.234)
          const d = 1 - p * p - q * q
          if (d <= 0) continue
          mass[i + ACROSS * k] += d * d * m
          heat[i + ACROSS * k] += d * d * m * h
        }
    }
    for (let k = 0; k < ACROSS; k++)
      for (let i = 0; i < ACROSS; i++) {
        const to = 2 * (i + ACROSS * (j + UP * k)), from = i + ACROSS * k, m = mass[from]
        // Same as encode(), without an array a cell.
        out[to] = m > 0 ? Math.min(255, Math.round((255 * m) / (0.681 + 0.83 * m))) : 0
        out[to + 1] = m > 0 ? Math.min(255, Math.floor((255 * heat[from]) / (0.024 + m))) : 0
      }
  }
  return out
}
