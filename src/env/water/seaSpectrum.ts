import { clamp, random, smooth } from '../../land'
import { fftSize as n, spatialFrequency } from './sierraSpectrum'

// Wind waves grown over a stretch of open water: a JONSWAP spectrum limited
// by depth (TMA), spread around the wind after Hasselmann et al. (1980).
const g = 9.81, tau = 2 * Math.PI
export type SeaState = { wind: number; fetch: number; depth: number }

/** Peak rate in rad/s. A long fetch stops mattering once the sea is fully grown. */
export const peakRate = ({ wind, fetch }: SeaState) =>
  Math.max(22 * Math.cbrt(g * g / (wind * fetch)), 0.83 * g / wind)
export const energyScale = ({ wind, fetch }: SeaState) =>
  Math.max(0.0081, 0.076 * (wind * wind / (fetch * g)) ** 0.22)

/** Height variance per rad/s, in m² s. */
export function energy(rate: number, sea: SeaState) {
  const peak = peakRate(sea)
  const off = (rate - peak) / ((rate <= peak ? 0.07 : 0.09) * peak)
  const shallow = Math.min(2, rate * Math.sqrt(sea.depth / g))
  return energyScale(sea) * g * g / rate ** 5 * Math.exp(-1.25 * (peak / rate) ** 4) *
    3.3 ** Math.exp(-0.5 * off * off) *
    (shallow <= 1 ? 0.5 * shallow * shallow : 1 - 0.5 * (2 - shallow) ** 2)
}

/** How tightly waves of one rate hold to the wind: the s in cos(angle / 2)^2s. */
export function focus(rate: number, sea: SeaState) {
  const peak = peakRate(sea), p = rate / peak
  return p <= 1 ? 6.97 * p ** 4.06 : 9.77 * p ** (-2.33 - 1.45 * (sea.wind * peak / g - 1.17))
}
/** Makes cos(angle / 2)^2s integrate to one around the circle. */
export const focusScale = (s: number) => Math.sqrt((s + 0.25 + 1 / (32 * s + 14.64)) / (4 * Math.PI))

// The long tile holds a whole number of short tiles, so foam laid over the
// long one meets both. Each wavelength belongs to exactly one tile, and the
// shortest still spans four texels. Finer ripples come from sierraSpectrum.
export const tiles = [264, 52.8] as const
const finest = 16
const split = tau * finest / tiles[0]
export const bands = [
  { from: tau / tiles[0], to: split },
  { from: split, to: tau * finest / tiles[1] },
] as const

const steps = 40
/** Height variance of each band, and the slope variance of the two together. */
export function bandEnergy(sea: SeaState) {
  const height = [0, 0]
  let slope = 0
  bands.forEach(({ from, to }, band) => {
    const start = Math.sqrt(g * from), step = (Math.sqrt(g * to) - start) / steps
    for (let i = 0; i < steps; i++) {
      const rate = start + (i + 0.5) * step
      const part = energy(rate, sea) * step
      height[band] += part
      slope += part * (rate * rate / g) ** 2
    }
  })
  return { height, slope }
}

// Every rate is a whole number of turns in this many seconds. The clock can
// then wrap without a seam and keeps its precision however long the game runs.
export const cycle = 1024
const rateOf = (k: number) => Math.max(1, Math.round(Math.sqrt(g * k) * cycle / tau)) * tau / cycle

export type Wave = { band: number; index: number; x: number; z: number; kx: number; kz: number; k: number; rate: number }
/** Every wave the two tiles carry, with a fixed random size and phase. */
export const waves: readonly (Wave & { re: number; im: number })[] = (() => {
  const roll = random(51977), list: (Wave & { re: number; im: number })[] = []
  tiles.forEach((length, band) => {
    for (let index = 0; index < n * n; index++) {
      const x = spatialFrequency(index % n, n), z = spatialFrequency(Math.floor(index / n), n)
      const size = Math.sqrt(-2 * Math.log(Math.max(1e-7, roll()))), phase = tau * roll()
      const k = tau * Math.hypot(x, z) / length
      if (k < bands[band].from || k >= bands[band].to) continue
      list.push({
        band, index, x, z, k, kx: tau * x / length, kz: tau * z / length, rate: rateOf(k),
        re: size * Math.cos(phase), im: size * Math.sin(phase),
      })
    }
  })
  return list
})()

/**
 * Wave amplitudes for one sea, two complex numbers per texel. Each band is
 * scaled to one metre RMS. The true size varies from place to place and is
 * applied where the waves are sampled. `towards` is the way the wind blows.
 */
export function seaSeeds(states: readonly [SeaState, SeaState], towards: number, out = new Float32Array(4 * n * n)) {
  const total = [0, 0]
  const amplitude = waves.map(({ band, k, kx, kz, re, im }) => {
    const rate = Math.sqrt(g * k), s = focus(rate, states[band])
    const facing = Math.max(0, 0.5 + 0.5 * Math.cos(Math.atan2(kz, kx) - towards))
    const a = Math.sqrt(energy(rate, states[band]) * g / (2 * rate * k) * focusScale(s) * facing ** s)
    total[band] += 0.5 * a * a * (re * re + im * im)
    return a
  })
  waves.forEach(({ band, index, re, im }, i) => {
    const a = total[band] > 0 ? amplitude[i] / Math.sqrt(total[band]) : 0
    out[4 * index + 2 * band] = a * re
    out[4 * index + 2 * band + 1] = a * im
  })
  return out
}

/**
 * Bilinear table of band sizes in metres RMS and slope, over fetch and depth.
 * Yields between rows so a frame need not wait for all of it.
 */
export function* seaTable(wind: number) {
  const across = 26, down = 9
  const values = new Float32Array(across * down * 3)
  for (let j = 0; j < down; j++) {
    for (let i = 0; i < across; i++) {
      const { height, slope } = bandEnergy({ wind, fetch: 100 * 2 ** (i / 2), depth: 2 ** j })
      values.set([Math.sqrt(height[0]), Math.sqrt(height[1]), Math.sqrt(slope)], (j * across + i) * 3)
    }
    yield
  }
  return (fetch: number, depth: number, out: number[]) => {
    const u = clamp(2 * Math.log2(Math.max(100, fetch) / 100), 0, across - 1.001)
    const v = clamp(Math.log2(Math.max(1, depth)), 0, down - 1.001)
    const a = Math.floor(u), b = Math.floor(v), at = (b * across + a) * 3, row = across * 3
    for (let c = 0; c < 3; c++)
      out[c] = (1 - v + b) * ((1 - u + a) * values[at + c] + (u - a) * values[at + 3 + c]) +
        (v - b) * ((1 - u + a) * values[at + row + c] + (u - a) * values[at + row + 3 + c])
    // Hand over from the art-directed inland ripples as real waves appear.
    out[3] = smooth(300, 1500, fetch) * smooth(0.02, 0.07, out[2])
    return out
  }
}

/**
 * Water squeezed to this share of its area breaks. Open sea then carries as
 * much foam as ships have measured (Monahan and O'Muircheartaigh, 1980).
 */
export const breaking = 0.75
/** How much of a sea breaks, by its RMS slope, against a steeper one. */
export const breakingShare = (slope: number, steeper: number) =>
  Math.min(1, Math.exp(0.5 * (1 - breaking) ** 2 * (1 / Math.max(1e-3, steeper) ** 2 - 1 / Math.max(1e-3, slope) ** 2)))
