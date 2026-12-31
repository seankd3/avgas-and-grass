// The ground at 25 cm, worked out on the spot.
//
// The survey stops at 10 m. Here the last few thousand years of weather run on
// one 120 m square of the real slope: joints split the rock, frost loosens it,
// rubble slides to rest, and rain cuts rills and drops what it carries. Every
// random choice is tied to a place in the world, so squares that overlap do the
// same work twice and agree, and a place looks the same whenever it is visited.
import { plot } from './wedges'

export const fine = 0.25
/** Metres of ground each square answers for, and the margin it shares. */
export const core = 96, margin = 12
export const side = (core + 2 * margin) / fine + 1
const cells = side * side

/** What the land says about a point. Every value but height runs 0 to 1. */
export type Site = {
  /** How much of the ground may change: 0 on runways and open water. */
  free: number
  rock: number
  /** Roots and turf that hold soil. */
  plants: number
  /** Loose gravel left by rivers and ice. */
  gravel: number
  ice: number
  /** Flat ground split by ice wedges. */
  wedges?: number
  /** Water arriving from uphill, 1 for a strong brook. */
  runoff: number
}
export type Ground = {
  /** How many times larger than life this ring sees the land. */
  scale?: number
  height(x: number, z: number): number
  site(x: number, z: number): Site
}
export type Square = {
  /** Change in height, in millimetres. */
  delta: Int16Array
  /** Fresh rubble and sediment, 0 to 255. */
  loose: Uint8Array
}

const hash = (x: number, z: number, k: number) => {
  let n = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(k, 1442695041)
  n = Math.imul(n ^ (n >>> 15), 2246822519)
  n = Math.imul(n ^ (n >>> 13), 3266489917)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
const clamp = (n: number, lo = 0, hi = 1) => (n < lo ? lo : n > hi ? hi : n)
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
function noise(x: number, z: number, k: number) {
  const i = Math.floor(x), j = Math.floor(z)
  const a = x - i, b = z - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b)
  const p = hash(i, j, k), q = hash(i + 1, j, k), r = hash(i, j + 1, k), s = hash(i + 1, j + 1, k)
  return p + u * (q - p) + v * (r + u * (s - r) - p - u * (q - p)) - 0.5
}

/** Blocks between joints. Each has its own height and tilt, and an edge. */
function block(x: number, z: number, size: number, k: number, out: { lift: number; edge: number; far: number }) {
  const u = x / size, v = z / size, i = Math.floor(u), j = Math.floor(v)
  let near = 9, next = 9, lift = 0
  for (let b = j - 1; b <= j + 1; b++)
    for (let a = i - 1; a <= i + 1; a++) {
      const du = u - a - 0.15 - 0.7 * hash(a, b, k), dv = v - b - 0.15 - 0.7 * hash(a, b, k + 1)
      const d = du * du + dv * dv
      if (d < near) {
        next = near
        near = d
        lift = hash(a, b, k + 2) - 0.5 + (hash(a, b, k + 3) - 0.5) * du * 1.1 + (hash(a, b, k + 4) - 0.5) * dv * 1.1
      } else if (d < next) next = d
    }
  out.lift = lift * size
  out.far = Math.sqrt(near)
  out.edge = Math.sqrt(next) - out.far
}

const cubic = (p: number, q: number, r: number, s: number, t: number) =>
  q + 0.5 * t * (r - p + t * (2 * p - 5 * q + 4 * r - s + t * (3 * (q - r) + s - p)))

// One set of buffers per thread. A square takes the same few megabytes each time.
const base = new Float32Array(cells), rock = new Float32Array(cells), loose = new Float32Array(cells)
const soft = new Float32Array(cells), free = new Float32Array(cells), hold = new Float32Array(cells)
const move = new Float32Array(cells)
/** Rock and what lies on it. */
const skyline = new Float32Array(cells)

/** Work one square whose core starts at (left, top), both multiples of `core`. */
export function erode(left: number, top: number, ground: Ground): Square | undefined {
  const x0 = left - margin, z0 = top - margin
  // Survey the slope every metre and what covers it every four.
  const wide = (core + 2 * margin) + 5
  const coarse = new Float32Array(wide * wide)
  const few = (core + 2 * margin) / 4 + 2
  const sites: Site[] = []
  let any = 0
  for (let j = 0; j < few; j++)
    for (let i = 0; i < few; i++) {
      const s = ground.site(x0 + 4 * i, z0 + 4 * j)
      any = Math.max(any, s.free)
      sites.push(s)
    }
  if (!any) return
  for (let j = 0; j < wide; j++)
    for (let i = 0; i < wide; i++) coarse[j * wide + i] = ground.height(x0 + i - 2, z0 + j - 2)

  // Rock breaks alike at every size, so a wide ring may draw it larger. Frost,
  // roots and soil only ever raise lumps of their own size.
  const lumps = (ground.scale ?? 1) ** -0.8
  const cut = { lift: 0, edge: 0, far: 0 }, small = { ...cut }, great = { ...cut }, split = { ...cut }
  const row = new Float32Array(4)
  for (let j = 0, c = 0; j < side; j++) {
    const v = j * fine, b = Math.floor(v), tz = v - b
    for (let i = 0; i < side; i++, c++) {
      const u = i * fine, a = Math.floor(u), tx = u - a
      for (let k = 0; k < 4; k++) {
        const o = (b + 1 + k) * wide + a + 1
        row[k] = cubic(coarse[o], coarse[o + 1], coarse[o + 2], coarse[o + 3], tx)
      }
      const h = cubic(row[0], row[1], row[2], row[3], tz)
      const p = (b + 2) * wide + a + 2
      const slope = Math.hypot(coarse[p + 1] - coarse[p - 1], coarse[p + wide] - coarse[p - wide]) / 2
      const m = Math.floor(v / 4) * few + Math.floor(u / 4), fx = (u % 4) / 4, fz = (v % 4) / 4
      const s0 = sites[m], s1 = sites[m + 1], s2 = sites[m + few], s3 = sites[m + few + 1]
      const w0 = (1 - fx) * (1 - fz), w1 = fx * (1 - fz), w2 = (1 - fx) * fz, w3 = fx * fz
      const stone = w0 * s0.rock + w1 * s1.rock + w2 * s2.rock + w3 * s3.rock
      const plants = w0 * s0.plants + w1 * s1.plants + w2 * s2.plants + w3 * s3.plants
      const gravel = w0 * s0.gravel + w1 * s1.gravel + w2 * s2.gravel + w3 * s3.gravel
      const ice = w0 * s0.ice + w1 * s1.ice + w2 * s2.ice + w3 * s3.ice
      const x = x0 + u, z = z0 + v
      // Rock begins as a wall of jointed blocks, some already lost.
      const bend = 1.4 * noise(x / 5.3, z / 6.1, 11)
      let start = 0, tough = 0.05
      if (stone > 0.02) {
        // Joints are as wide apart up the face as along it, so steep ground
        // is sampled with its height folded in.
        const y = h * 0.8
        block(x + bend + y * 0.35, z + y * 0.6 - bend, 3.4, 21, cut)
        block(x - bend + y * 0.5, z + y * 0.4 + bend, 1.15, 31, small)
        const face = smooth(0.35, 1.1, slope)
        block(x + 2 * bend + y * 0.42, z + y * 0.5 - bend, 9.5, 26, great)
        start += stone * ((0.05 + 0.3 * face) * great.lift * 0.4 + (0.16 + 0.5 * face) * cut.lift * 0.42 + (0.2 + 0.4 * face) * small.lift * 0.4)
        start -= stone * 0.5 * face * (1 - smooth(0, 0.09, great.edge))
        start -= stone * (0.24 * (1 - smooth(0, 0.16, cut.edge)) + 0.09 * (1 - smooth(0, 0.2, small.edge)))
        // Beds of hard and soft rock run through the slope.
        const bed = noise((h + 0.12 * x - 0.08 * z) / 1.7, (x + z) / 31, 41) + 0.5 * noise((h + 0.12 * x - 0.08 * z) / 0.6, (x - z) / 19, 42)
        start += stone * face * 0.7 * bed
        tough = clamp(0.05 + 0.3 * (1 - smooth(0, 0.25, small.edge)) - 0.12 * bed, 0.015, 0.5)
      }
      // Frost heaves turf into hummocks. Ice wears into cups.
      const turf = plants * (1 - smooth(0.25, 0.7, slope)) * (1 - stone), rise = turf * lumps
      if (turf > 0.02) {
        // Heaved ground is rough at every size: swells, then mounds, then lumps,
        // each bent by the larger one. Wet peat fills the lows level between them.
        const swell = noise(x / 6.3, z / 5.4, 52)
        const u = x + 1.9 * noise(x / 2.7, z / 3.3, 53), w = z + 1.9 * noise(x / 3.1, z / 2.6, 58)
        const mound = noise(u / 2.1, w / 1.8, 59), lump = noise(u / 0.83 + 3 * mound, w / 0.95, 60)
        const heave = 0.3 * swell + 0.24 * mound + 0.15 * lump
        const sunk = -0.07
        start += rise * (heave > sunk ? heave : sunk + 0.25 * (heave - sunk))
        // Tussocks stand in some hollows and not in others, no two of a size.
        const crowd = smooth(0.02, 0.24, noise(x / 11, z / 9, 51))
        if (crowd > 0) {
          block(u * 0.6 + x * 0.4, w * 0.6 + z * 0.4, 1.05, 51, small)
          const tall = clamp(small.lift + 0.4)
          start += rise * crowd * 0.26 * tall * (1 - smooth(0.05, 0.3 + 0.3 * tall, small.far + 0.25 * lump))
        }
        // On a slope the thawed turf creeps downhill in lobes with a steep front.
        const creep = smooth(0.1, 0.2, slope)
        if (creep > 0) {
          const step = h / (0.5 + 1.6 * slope) + 1.5 * noise(x / 13, z / 12, 63) + 0.5 * mound, part = step - Math.floor(step)
          start += rise * creep * 0.22 * (part < 0.82 ? 0.5 - part / 0.82 : (part - 0.82) / 0.18 - 0.5)
        }
      }
      const frozen = w0 * (s0.wedges ?? 0) + w1 * (s1.wedges ?? 0) + w2 * (s2.wedges ?? 0) + w3 * (s3.wedges ?? 0)
      if (frozen > 0.02) {
        // Bent as wedges.ts bends them, so the troughs lie under their paint.
        const q = plot * 0.55
        block(x + q * Math.sin(z * 0.021 + 1.7 * Math.sin(x * 0.0083)), z + q * Math.sin(x * 0.019 + 1.3 * Math.sin(z * 0.0097 + 2)), plot, 57, split)
        // A trough over each wedge, and the turf it has pushed up on both sides.
        const e = split.edge + 0.07 * noise(x / 1.7, z / 1.5, 64) + 0.05 * noise(x / 0.7, z / 0.8, 65)
        start += frozen * (0.16 * smooth(0.06, 0.18, e) * (1 - smooth(0.2, 0.42, e)) - 0.46 * (1 - smooth(0.01, 0.1, e)))
      }
      // Bare soil lies unevenly, so runoff gathers instead of sheeting.
      const earth = (1 - stone) * (1 - turf)
      if (earth > 0.02) start += earth * lumps * (0.75 * noise(x / 9, z / 8, 54) + 0.34 * noise(x / 3.4, z / 3.8, 55) + 0.13 * noise(x / 1.3, z / 1.2, 56))
      if (ice > 0.02) start -= ice * (0.5 * Math.abs(noise(x / 1.1, z / 1.3, 61)) + 0.7 * noise(x / 6, z / 4.6, 62))
      // Gravel arrives as low bars with a skin of cobbles.
      let cover = gravel * (0.5 + 0.5 * noise(x / 4.2, z / 3.4, 71)) + (1 - stone) * 0.4 + stone * 0.03
      if (gravel > 0.05) cover += gravel * (0.22 * noise(x / 0.62, z / 0.62, 72) + 0.35 * noise(x / 7, z / 5, 73))
      base[c] = h
      rock[c] = h + start
      loose[c] = Math.max(0, cover)
      soft[c] = (1 - stone) * 0.8 + stone * tough
      hold[c] = 1 - 0.93 * clamp(plants * 1.15)
      const f = w0 * s0.free + w1 * s1.free + w2 * s2.free + w3 * s3.free
      free[c] = f
    }
  }
  boulders(x0, z0, sites, few)
  for (let c = 0; c < cells; c++) skyline[c] = rock[c] + loose[c]
  frost(5)
  for (let round = 0; round < 3; round++) {
    rain(x0, z0, sites, few, round)
    frost(3)
  }

  const delta = new Int16Array(cells), skin = new Uint8Array(cells)
  for (let c = 0; c < cells; c++) {
    const d = (skyline[c] - base[c] - 0.3) * free[c]
    delta[c] = clamp(d * 1000, -32000, 32000)
    skin[c] = clamp(loose[c] * hold[c] * 1.6) * 255
  }
  return { delta, loose: skin }
}

/** Stones that ice and falls left standing on the ground. */
function boulders(x0: number, z0: number, sites: Site[], few: number) {
  const pitch = 3
  for (let b = Math.floor((z0 - 2) / pitch); b * pitch < z0 + core + 2 * margin + 2; b++)
    for (let a = Math.floor((x0 - 2) / pitch); a * pitch < x0 + core + 2 * margin + 2; a++) {
      const x = (a + hash(a, b, 81)) * pitch - x0, z = (b + hash(a, b, 82)) * pitch - z0
      const i = clamp(Math.floor(x / 4), 0, few - 1), j = clamp(Math.floor(z / 4), 0, few - 1)
      const s = sites[j * few + i]
      const many = 0.05 * (1 - s.plants) + 0.35 * s.gravel + 0.3 * s.rock * (1 - s.ice)
      if (hash(a, b, 83) > many) continue
      // Far more small stones than large ones.
      const r = 0.22 + 0.75 * hash(a, b, 84) ** 5 + 0.25 * hash(a, b, 85) ** 2, tall = 0.5 + 0.5 * hash(a, b, 86)
      const turn = hash(a, b, 87) * Math.PI, ca = Math.cos(turn), sa = Math.sin(turn), long = 1 + 0.6 * hash(a, b, 88)
      const reach = r * long
      for (let v = Math.max(0, Math.ceil((z - reach) / fine)); v <= Math.min(side - 1, (z + reach) / fine); v++)
        for (let u = Math.max(0, Math.ceil((x - reach) / fine)); u <= Math.min(side - 1, (x + reach) / fine); u++) {
          const dx = u * fine - x, dz = v * fine - z
          const p = (dx * ca + dz * sa) / (r * long), q = (dz * ca - dx * sa) / r
          const d = p * p + q * q
          if (d >= 1) continue
          const c = v * side + u
          // Flat-topped, broken sides.
          rock[c] += r * tall * Math.min(0.75, 1.5 * (1 - d)) * (0.8 + 0.4 * hash(u + a * 7, v + b * 13, 89))
          soft[c] = 0.01
        }
    }
}

/** Frost pries rock off edges, and rubble slides until it lies at rest. */
function frost(rounds: number) {
  const stand = 1.7 * fine, rest = 0.72 * fine
  for (let k = 0; k < rounds; k++) {
    move.fill(0)
    for (let j = 1; j < side - 1; j++)
      for (let c = j * side + 1, end = c + side - 2; c < end; c++) {
        const z = skyline[c], a = z - skyline[c + 1], b = z - skyline[c - 1], d = z - skyline[c + side], e = z - skyline[c - side]
        let steep = a, to = c + 1
        if (b > steep) { steep = b; to = c - 1 }
        if (d > steep) { steep = d; to = c + side }
        if (e > steep) { steep = e; to = c - side }
        // Nothing gentle along the axes is steep across them.
        if (steep <= rest * 0.7) continue
        for (const n of corners) {
          const fall = (z - skyline[c + n]) * Math.SQRT1_2
          if (fall > steep) { steep = fall; to = c + n }
        }
        if (steep <= rest) continue
        // Bare rock stands steeper than rubble and gives way at its joints.
        if (steep > stand && loose[c] < 0.03) {
          const chip = Math.min(0.05, (steep - stand) * soft[c] * 1.4)
          rock[c] -= chip
          loose[c] += chip * 1.25
        }
        const go = Math.min(loose[c], (steep - rest) * 0.32) * hold[c]
        move[c] -= go
        move[to] += go
      }
    for (let c = 0; c < cells; c++) {
      if (move[c]) loose[c] = Math.max(0, loose[c] + move[c])
      skyline[c] = rock[c] + loose[c]
    }
  }
}
const corners = [side + 1, side - 1, -side + 1, -side - 1]

/** Drops of rain, each followed from where it lands until it stops. */
function rain(x0: number, z0: number, sites: Site[], few: number, round: number) {
  const pitch = 1, last = side - 3
  for (let b = Math.floor(z0 / pitch); b * pitch < z0 + core + 2 * margin; b++)
    for (let a = Math.floor(x0 / pitch); a * pitch < x0 + core + 2 * margin; a++) {
      let x = ((a + hash(a, b, 91 + round)) * pitch - x0) / fine, z = ((b + hash(a, b, 95 + round)) * pitch - z0) / fine
      if (!(x > 2 && z > 2 && x < last && z < last)) continue
      const s = sites[Math.floor(z * fine / 4) * few + Math.floor(x * fine / 4)]
      let water = (1 + 5 * s.runoff) * (hash(a, b, 99 + round) < 0.12 ? 3.2 : 0.8), carried = 0, dx = 0, dz = 0, speed = 0.6
      for (let step = 0; step < 90; step++) {
        const i = x | 0, j = z | 0, c = j * side + i, fx = x - i, fz = z - j
        const h0 = skyline[c], h1 = skyline[c + 1], h2 = skyline[c + side], h3 = skyline[c + side + 1]
        const gx = (h1 - h0) * (1 - fz) + (h3 - h2) * fz, gz = (h2 - h0) * (1 - fx) + (h3 - h1) * fx
        dx = dx * 0.25 - gx * 0.75
        dz = dz * 0.25 - gz * 0.75
        const run = Math.sqrt(dx * dx + dz * dz)
        if (run < 1e-5) break
        dx /= run
        dz /= run
        const was = (h0 * (1 - fx) + h1 * fx) * (1 - fz) + (h2 * (1 - fx) + h3 * fx) * fz
        x += dx
        z += dz
        if (!(x > 2 && z > 2 && x < last && z < last)) break
        const u = x | 0, v = z | 0, e = v * side + u, px = x - u, pz = z - v
        const now = (skyline[e] * (1 - px) + skyline[e + 1] * px) * (1 - pz) + (skyline[e + side] * (1 - px) + skyline[e + side + 1] * px) * pz
        const fall = was - now
        const able = Math.max(fall, 0.003) * speed * water * 1.8
        const w0 = (1 - fx) * (1 - fz), w1 = fx * (1 - fz), w2 = (1 - fx) * fz, w3 = fx * fz
        if (fall < 0 || carried > able) {
          const drop = fall < 0 ? Math.min(-fall, carried) : (carried - able) * 0.25
          carried -= drop
          lay(c, drop * w0)
          lay(c + 1, drop * w1)
          lay(c + side, drop * w2)
          lay(c + side + 1, drop * w3)
        } else {
          const want = Math.min((able - carried) * 0.35, 0.03)
          carried += wear(c, want * w0) + wear(c + 1, want * w1) + wear(c + side, want * w2) + wear(c + side + 1, want * w3)
        }
        speed = Math.sqrt(Math.max(0.05, speed * speed * 0.86 + fall * 6))
        water *= 0.988
      }
    }
}

/** Take up to `want` from one cell: rubble first, then the rock under it. */
function wear(c: number, want: number) {
  const held = want * hold[c]
  const skin = Math.min(loose[c], held)
  loose[c] -= skin
  const bite = (held - skin) * soft[c]
  rock[c] -= bite
  skyline[c] -= skin + bite
  return skin + bite
}
function lay(c: number, amount: number) {
  loose[c] += amount
  skyline[c] += amount
}
