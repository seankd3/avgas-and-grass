import { altitude, barren, clamp, noise, random, smooth } from '../../land'
import { scatter } from '../scatter'
import { block, type Sink, type Stone } from './stone'
export { block, type Sink, type Stone } from './stone'

// One strike per outcrop. Blocks broken from the same face share it.
export function strike(x: number, z: number) {
  return 0.9 + 4.4 * noise(x / 430 + 7, z / 370 - 3)
}

// Cliff albedo from the terrain shader: blue-grey granite, oxidised on
// sunny aspects, paler where broken material collects. Keep the response
// neutral-cool so blocks match cold surrounding slopes under overcast.
const response = [0.88, 0.86, 0.84]
export function tone(x: number, z: number, south: number, fan: number, rng: () => number) {
  // Neighbouring pieces share the parent bed. Transport mixes cool
  // slate, oxidised blocks and occasional pale quartz in the same bar.
  const mineral = rng(), value = rng()
  const oxide = clamp(0.2 + 0.55 * south + 0.75 * (noise(x / 1610, z / 1610) - 0.5) + (0.36 + 0.65 * fan) * (mineral - 0.5))
  const riverWarm = smooth(0.35, 0.75, fan)
  const lift = riverWarm * (0.35 + 0.65 * value)
  const r = 0.056 + 0.212 * oxide + 0.034 * lift
  const g = 0.066 + 0.130 * oxide + 0.028 * lift
  const b = 0.086 + 0.046 * oxide + 0.014 * riverWarm * (0.25 + 0.75 * value)
  const quartz = fan * smooth(0.72, 0.98, value)
  const v = 0.55 + 0.80 * value
  return [
    v * response[0] * (r + (0.32 - r) * quartz),
    v * response[1] * (g + (0.295 - g) * quartz),
    v * response[2] * (b + (0.25 - b) * quartz),
  ] as const
}

const step = 16,
  margin = 32,
  far = 99

// Sample the slope once per plot at 16 m. A coarse probe skips flat lowland
// and glacier plots, most of the map, without building the grid at all.
// Each node keeps its gradient, curvature and the distance uphill to the
// cliff it sits below, so a site only interpolates.
function survey(left: number, top: number, size: number) {
  let steep = 0, high = 0, ice = 0
  for (let i = 0; i <= 2; i++)
    for (let j = 0; j <= 2; j++) {
      const x = left + (i * size) / 2, z = top + (j * size) / 2
      const y = altitude(x, z)
      high = Math.max(high, y)
      if (barren(x, z)) ice++
      steep = Math.max(steep, Math.abs(altitude(x + 6, z) - y), Math.abs(altitude(x, z + 6) - y))
    }
  if (high < 40 || ice === 9 || (steep < 1.4 && high < 575)) return undefined
  const n = (size + 2 * margin) / step + 1, x0 = left - margin, z0 = top - margin
  const h = new Float32Array(n * n)
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) h[i + j * n] = altitude(x0 + i * step, z0 + j * step)
  const fields = [0, 1, 2, 3, 4].map(() => new Float32Array(n * n))
  const [gx, gz, up, bend, below] = fields
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = i + j * n, at = (u: number, v: number) => h[Math.min(n - 1, Math.max(0, u)) + Math.min(n - 1, Math.max(0, v)) * n]
      gx[k] = (at(i + 1, j) - at(i - 1, j)) / (2 * step)
      gz[k] = (at(i, j + 1) - at(i, j - 1)) / (2 * step)
      up[k] = 1 / Math.sqrt(1 + gx[k] ** 2 + gz[k] ** 2)
      bend[k] = (at(i + 1, j) + at(i - 1, j) + at(i, j + 1) + at(i, j - 1) - 4 * h[k]) / (step * step)
    }
  const sample = (f: Float32Array, x: number, z: number) => {
    const u = clamp((x - x0) / step, 0, n - 1.001), v = clamp((z - z0) / step, 0, n - 1.001)
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = i + j * n
    return (f[k] * (1 - a) + f[k + 1] * a) * (1 - b) + (f[k + n] * (1 - a) + f[k + n + 1] * a) * b
  }
  // Walk uphill to find the wall this slope is shedding from.
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = i + j * n, run = Math.hypot(gx[k], gz[k]), x = x0 + i * step, z = z0 + j * step
      below[k] = far
      if (run > 0.05)
        for (const s of [0, 8, 16, 26, 38, 52, 68])
          if (sample(up, x + (gx[k] / run) * s, z + (gz[k] / run) * s) < 0.68) {
            below[k] = s
            break
          }
    }
  return {
    up: (x: number, z: number) => sample(up, x, z),
    at: (x: number, z: number) => ({
      gx: sample(gx, x, z),
      gz: sample(gz, x, z),
      bend: sample(bend, x, z),
      below: sample(below, x, z),
    }),
  }
}

export function talus(
  left: number,
  top: number,
  size: number,
  out: Sink,
  allowed?: (x: number, z: number) => boolean,
) {
  const slope = survey(left, top, size)
  if (!slope) return undefined
  // A coarse, world-anchored lattice keeps the ribs apart. Separate draws
  // from the fall below so an exposed crest never rearranges its apron.
  scatter(left, top, left + size, top + size, 27, (x, z) => {
    const up = slope.up(x, z)
    const { gx, gz, bend } = slope.at(x, z)
    const y = altitude(x, z)
    if (y < 380 || barren(x, z) || (allowed && !allowed(x, z))) return
    const rng = random(Math.imul(Math.floor(x * 100), 1913) ^ Math.imul(Math.floor(z * 100), 8101))
    const wall = smooth(0.82, 0.62, up)
    // Suppress giant dark ribs on gentle snow-blanketed benches above snowline
    // so they belong to genuinely steep bare rocky faces and sharp crags.
    const snowBench = smooth(760, 880, y) * smooth(0.74, 0.90, up)
    const crest = smooth(0.012, 0.05, -bend) * smooth(0.92, 0.78, up) * (1 - 0.85 * snowBench)
    const strength = Math.max(wall, crest) * smooth(380, 680, y) * (1 - 0.75 * snowBench)
    if (up > 0.94 && y < 855 && rng() < 0.19) {
      // Erratics stranded on open benches above the treeline.
      block(out, rng, x, z, altitude, 'boulder', 2.6 + 3.2 * rng(), strike(x, z), tone(x, z, 0.5, 0, rng))
      return
    }
    if (rng() >= strength * (0.38 + 0.6 * noise(x / 94, z / 94))) return
    const angle = Math.atan2(gz, gx) + 0.48 * Math.sin(strike(x, z))
    const span = (5.5 + rng() * 9.5) * (0.55 + 0.45 * strength)
    const stone = tone(x, z, clamp(0.5 - gz * up), 0, rng)
    if (!block(out, rng, x, z, altitude, 'rib', span, angle, stone)) return
    // Offset parallel splinters down the face, leaving deep vertical slots.
    for (const side of [-1, 1]) {
      const across = side * span * (0.27 + 0.15 * rng()), down = span * (0.1 + 0.32 * rng())
      const u = x - down * Math.cos(angle) - across * Math.sin(angle)
      const v = z - down * Math.sin(angle) + across * Math.cos(angle)
      if (barren(u, v) || (allowed && !allowed(u, v))) continue
      block(out, rng, u, v, altitude, 'rib', span * (0.44 + 0.32 * rng()), angle + (rng() - 0.5) * 0.27, stone)
    }
  })
  const rng = random(Math.imul(left, 7919) ^ Math.imul(top, 104729) ^ 5813)
  let blocks = 0
  // Returns true when the site belongs to the rock fall.
  return (x: number, y: number, z: number) => {
    if (blocks > 640) return y > 575
    const up = slope.up(x, z)
    if (up < 0.64) return true
    // Alternate drainages stay open.
    if (noise(x / 74 + 11, z / 61) < 0.4) return y > 575
    const { gx, gz, bend, below } = slope.at(x, z)
    const high = y > 575
    // Hollows below a wall collect the fall.
    const hollow = smooth(0.004, 0.03, bend)
    const shoulder = smooth(0.004, 0.03, -bend) * smooth(0.97, 0.86, up)
    let kind: Stone, size: number, count: number, chance: number
    if (below < far - 1) {
      const fan = smooth(6, 68, below)
      kind = fan < 0.35 ? (hollow > 0.3 ? 'boulder' : 'wedge') : 'chip'
      size = (0.3 + (1 - fan) ** 2 * (0.8 + 2.4 * rng())) * (0.8 + 0.5 * hollow)
      count = 1 + Math.floor(rng() * (4.5 - 2.5 * fan))
      chance = (0.5 - 0.36 * fan) * (0.55 + 0.9 * hollow)
    } else if (shoulder > 0.2) {
      kind = 'slab'
      size = 1.1 + 1.9 * rng()
      count = 1 + Math.floor(rng() * 2.2)
      chance = 0.14 * shoulder
    } else {
      kind = 'chip'
      size = 0.3 + 0.7 * rng()
      count = 1 + Math.floor(rng() * 1.6)
      chance = up > 0.94 ? 0 : 0.05
    }
    if (rng() > chance || barren(x, z)) return high
    const south = clamp(0.5 - gz * up * 1.9)
    const stone = tone(x, z, south, kind === 'chip' ? 0.5 : 0.15, rng)
    const angle = strike(x, z) + (rng() - 0.5) * 0.5
    let px = x, pz = z
    for (let k = 0; k < count; k++) {
      const s = k ? size * (0.28 + 0.48 * rng()) / Math.sqrt(k) : size
      if (k > 0 && (barren(px, pz) || (allowed && !allowed(px, pz)))) break
      const fragment = k ? (s > 0.8 ? 'slab' : 'chip') : kind
      if (block(out, rng, px, pz, altitude, fragment, s, angle + (rng() - 0.5) * 0.35, stone)) blocks++
      // Leave daylight between neighbours, downhill of the first.
      const a = rng() * 6.28, r = size * (0.8 + 0.4 * k + 0.6 * rng())
      px = x + Math.cos(a) * r - gx * r
      pz = z + Math.sin(a) * r - gz * r
    }
    return true
  }
}

// Riverbank cobbles and lowland boulders use the same broken stone.
// Sample terrain at every skirt corner so small cobbles on slopes stay buried.
export function scatterStone(out: Sink, rng: () => number, x: number, z: number, r: number, kind: Stone) {
  const stone = tone(x, z, 0.5, kind === 'cobble' ? 0.7 : 0.4, rng)
  return block(out, rng, x, z, altitude, kind, r * 2, strike(x, z) + rng() * 1.2, stone)
}

// Half-buried river cobbles and imbricated shingle. The long axis follows
// the current, and the caller's ground seats every skirt corner under the
// rendered terrain mesh rather than the smooth altitude field.
export function bedStone(
  out: Sink, rng: () => number, x: number, z: number, r: number,
  kind: 'cobble' | 'slab', flow: number, ground: (x: number, z: number) => number,
) {
  const stone = tone(x, z, 0.5, kind === 'cobble' ? 0.7 : 0.55, rng)
  const form = kind === 'slab' ? 'shingle' : 'cobble'
  return block(out, rng, x, z, ground, form, r * 2, flow + (rng() - 0.5) * 0.5, stone)
}
