import type * as T from 'three'
import { altitude, barren, clamp, noise, random, smooth } from '../../land'

export type Sink = {
  color: T.Color
  vertex(x: number, y: number, z: number, value: number): number
  indices: number[]
}
export type Stone = 'slab' | 'wedge' | 'chip' | 'cobble' | 'boulder'

// Bake the 14:00 sun from the south-south-west, softened so the same faces
// still read under overcast. Top facets stay brightest.
const sun = [-0.3, 0.47, 0.83]
function shade(nx: number, ny: number, nz: number) {
  const d = nx * sun[0] + ny * sun[1] + nz * sun[2]
  return 0.55 + 0.38 * Math.max(-0.4, d) + 0.22 * Math.max(0, ny)
}

// One strike per outcrop. Blocks broken from the same face share it.
export function strike(x: number, z: number) {
  return 0.9 + 4.4 * noise(x / 430 + 7, z / 370 - 3)
}

// Cliff albedo from the terrain shader: blue-grey granite, oxidised on
// sunny aspects, paler where broken material collects. Keep the response
// neutral-cool so blocks match cold surrounding slopes under overcast.
const response = [0.88, 0.86, 0.84]
export function tone(x: number, z: number, south: number, fan: number, rng: () => number) {
  const oxide = clamp(0.2 + 0.55 * south + 0.75 * (noise(x / 1610, z / 1610) - 0.5) + 0.36 * (rng() - 0.5))
  const r = 0.078 + 0.173 * oxide, g = 0.084 + 0.107 * oxide, b = 0.091 + 0.044 * oxide
  const v = 0.75 + 0.55 * rng()
  return [
    v * response[0] * (r + (0.193 - r) * fan),
    v * response[1] * (g + (0.168 - g) * fan),
    v * response[2] * (b + (0.137 - b) * fan),
  ] as const
}

// A buried, broken block on an irregular footprint. The base follows the
// ground below every corner, so the skirt never shows. Large blocks get a
// faceted top, small ones one warped lid. Tops are weathered, sides freshly
// broken and darker toward the ground. Returns the number of sides.
export function block(
  out: Sink,
  rng: () => number,
  x: number,
  z: number,
  ground: (x: number, z: number) => number,
  kind: Stone,
  size: number,
  angle: number,
  stone: readonly [number, number, number],
) {
  const len = size,
    wid = size * (kind === 'slab' ? 0.4 + 0.3 * rng() : kind === 'cobble' ? 0.62 + 0.3 * rng() : 0.56 + 0.34 * rng())
  const tall =
    kind === 'slab'
      ? 0.22 + 0.18 * rng()
      : kind === 'cobble'
        ? 0.17 + 0.1 * rng()
        : kind === 'boulder'
          ? 0.40 + 0.22 * rng()
          : 0.34 + 0.24 * rng()
  const graniteDome = kind === 'boulder' && size >= 1.1
  const exposed = Math.min(graniteDome ? 1.55 : 0.95, size * tall)
  const n = graniteDome ? 7 : size > 0.7 ? (rng() < 0.4 ? 6 : 5) : 4
  const ca = Math.cos(angle), sa = Math.sin(angle)
  // Slab ends and wedges break out of the slope at one end only.
  const raised = rng() < 0.5 ? 1 : -1
  const low = kind === 'wedge' || kind === 'slab' ? 0.05 + 0.35 * rng() : 0.55 + 0.35 * rng()
  const inset = kind === 'cobble' ? 0.3 : graniteDome ? 0.28 + 0.12 * rng() : 0.1 + 0.14 * rng()
  const turn = (rng() * 6.28) / n
  const base: number[][] = [],
    shoulder: number[][] = [],
    rim: number[][] = []
  let floor = Infinity
  for (let k = 0; k < n; k++) {
    const t = turn + (k * 6.283) / n + (rng() - 0.5) * (2.2 / n)
    const a = (Math.cos(t) * len) / 2 * (0.8 + 0.3 * rng()),
      b = (Math.sin(t) * wid) / 2 * (0.8 + 0.3 * rng())
    const u = x + a * ca - b * sa,
      v = z + a * sa + b * ca
    const y = ground(u, v)
    floor = Math.min(floor, y)
    base.push([u, y, v])
    const end = low + ((1 - low) * (Math.cos(t) * raised + 1)) / 2
    const h = exposed * end * (0.85 + 0.3 * rng())
    const k2 = 1 - inset * (0.6 + 0.8 * rng())
    rim.push([x + (u - x) * k2, y + h, z + (v - z) * k2])
    if (graniteDome) {
      const ks = 0.92 + 0.10 * rng()
      shoulder.push([x + (u - x) * ks, y + h * (0.52 + 0.12 * rng()), z + (v - z) * ks])
    }
  }
  const bury = 0.12 + 0.3 * exposed
  const mid = floor + exposed * 0.3
  for (const p of base) p[1] = Math.min(p[1], floor + exposed * 0.5) - bury
  const shift = raised * len * 0.12 * rng()
  const apex = [x + ca * shift, 0, z + sa * shift]
  apex[1] = rim.reduce((y, p) => y + p[1], 0) / n + exposed * (kind === 'slab' ? 0.03 : graniteDome ? 0.14 + 0.10 * rng() : 0.05 + 0.12 * rng())
  const [r, g, b] = stone
  // Lichen, moss caps, and old weathering tint tops; waterlines darken wet feet.
  const crust = rng() < 0.25 ? 0.72 : 1
  const mossCap = graniteDome && floor < 350 && rng() < 0.55 ? 0.28 + 0.22 * rng() : 0
  function face(points: number[][], fresh: number, foot: boolean[]) {
    const [p, q, s] = points
    const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2]
    const vx = s[0] - p[0], vy = s[1] - p[1], vz = s[2] - p[2]
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    // Point the normal away from the block's centre.
    let cx = -x, cy = -mid, cz = -z
    for (const p of points) {
      cx += p[0] / points.length
      cy += p[1] / points.length
      cz += p[2] / points.length
    }
    const m = (nx * cx + ny * cy + nz * cz < 0 ? -1 : 1) * (Math.hypot(nx, ny, nz) || 1)
    nx /= m; ny /= m; nz /= m
    const cool = fresh * 0.35, dark = fresh ? 1 : crust
    const moss = !fresh && mossCap > 0 && ny > 0.55 ? mossCap * smooth(0.55, 0.92, ny) : 0
    let cr = dark * (r + (0.085 * response[0] - r) * cool)
    let cg = dark * (g + (0.09 * response[1] - g) * cool)
    let cb = dark * (b + (0.1 * response[2] - b) * cool)
    if (moss > 0) {
      cr = cr + (0.085 - cr) * moss
      cg = cg + (0.115 - cg) * moss
      cb = cb + (0.048 - cb) * moss
    }
    out.color.setRGB(cr, cg, cb)
    const light = shade(nx, ny, nz) * (1 + 0.1 * fresh)
    const first = points.map((p, k) => {
      // Darken the wet splash band within 0.45 m of water level (Sierra rock-film look).
      const wetFilm = graniteDome && p[1] < 0.55 ? 0.54 + 0.46 * smooth(0.05, 0.52, p[1]) : 1
      return out.vertex(p[0], p[1], p[2], (foot[k] ? light * 0.22 : light * (0.88 + 0.24 * rng())) * wetFilm)
    })
    for (let k = 1; k + 1 < first.length; k++) out.indices.push(first[0], first[k], first[k + 1])
  }
  const lid = [false, false, false]
  if (size > 0.7) for (let k = 0; k < n; k++) face([apex, rim[k], rim[(k + 1) % n]], 0, lid)
  else face([apex, ...rim, rim[0]], 0, [apex, ...rim, rim[0]].map(() => false))
  if (graniteDome) {
    // Emit upper shoulder->rim bevel before the final base->shoulder skirt so
    // the last 4*n vertices remain the buried skirt quads.
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n
      face([shoulder[j], shoulder[k], rim[k], rim[j]], 0.35, [false, false, false, false])
    }
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n
      face([base[j], base[k], shoulder[k], shoulder[j]], 1, [true, true, false, false])
    }
  } else {
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n
      face([base[j], base[k], rim[k], rim[j]], 1, [true, true, false, false])
    }
  }
  return n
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
      kind = fan < 0.35 && hollow > 0.3 ? 'wedge' : 'chip'
      size = (kind === 'wedge' ? 1.1 + 1.3 * rng() : 0.24 + 0.9 * (1 - fan) * rng() + 0.2 * rng()) * (0.75 + 0.5 * hollow)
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
      const s = k ? size * (0.35 + 0.5 * rng()) : size
      if (k > 0 && (barren(px, pz) || (allowed && !allowed(px, pz)))) break
      // Large blocks sample every corner. Chips use the local plane.
      const y0 = k ? altitude(px, pz) : y, cx = px, cz = pz
      const ground = s > 0.7 ? altitude : (u: number, v: number) => y0 + (u - cx) * gx + (v - cz) * gz
      block(out, rng, px, pz, ground, k ? 'chip' : kind, s, angle + (rng() - 0.5) * 0.35, stone)
      blocks++
      // Leave daylight between neighbours, downhill of the first.
      const a = rng() * 6.28, r = (s + size) * (0.7 + 0.6 * rng())
      px = x + Math.cos(a) * r - gx * r
      pz = z + Math.sin(a) * r - gz * r
    }
    return true
  }
}

// Riverbank cobbles and lowland boulders use the same broken stone.
// Small stones on the flat bank sit on the height at their centre.
export function scatterStone(out: Sink, rng: () => number, x: number, z: number, r: number, kind: Stone) {
  const stone = tone(x, z, 0.5, kind === 'cobble' ? 0.7 : 0.4, rng)
  const y = r < 0.35 ? altitude(x, z) : 0
  const ground = r < 0.35 ? () => y : altitude
  block(out, rng, x, z, ground, kind, r * 2, strike(x, z) + rng() * 1.2, stone)
}
