import * as T from 'three'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'
import { altitude, bank, clamp, contactHeight, ice, noise, random, smooth, stripDistance, stripsBy, surveyAltitude } from '../../land'
import { coverWidth, inland, region, surveyWidth, type Region } from '../../worldsim'
import type { PbrTerrain } from '../pbrTerrain'
import { loads, moraine } from './flow'
import { castStones, type Block } from '../shade'
import { solidCells } from '../../places/solid'
import type { Obstacle } from '../../world'

// Ice that stands up from the surface: the cliff where a glacier meets the sea,
// the bergs that have fallen from it, and the seracs of an icefall.

const broad = 20

/** Loose ice, floating or standing. `line` is the level of the water it floats in. */
export type Piece = { x: number; y: number; z: number; size: number; shape: number; matrix: T.Matrix4; line: number; tint: number; blue: number }

// ---- Shapes

const shapes = 10, floating = 4 // the first four float, the rest stand
const dry = -1e4

/**
 * A tower of an icefall: a slab that split off along two sets of cracks, and split again higher up.
 * Each side is the plane it broke along, stepped back where a shell has since dropped off, and the sun
 * has hollowed it. Every layer is the same surface, only walked in longer steps.
 */
function tower(shape: number, detail: number) {
  const rng = random(9127 + shape * 2069), points: number[] = [], index: number[] = []
  const close = detail > 9, fine = detail > 2
  const across = close ? 15 : fine ? 7 : 2, rows = close ? 64 : fine ? 26 : 5, caps = close ? 13 : fine ? 6 : 2
  for (let k = 0; k < 3; k++) {
    // The tallest in the middle, with others leaning on it.
    const w = k ? 0.34 + 0.2 * rng() : 0.72, d = k ? 0.4 + 0.25 * rng() : 0.85, top = k ? 0.35 + 0.4 * rng() : 0.98
    const x = k ? (k === 1 ? 0.45 : -0.42) : 0, z = k ? 0.5 * (rng() - 0.5) : 0, at = shape * 7.3 + k * 3.1
    const lean = (k ? 0.22 : 0.1) * (rng() - 0.35), slant = 0.55 * (rng() - 0.5), slope = 0.55 * (rng() - 0.5), turned = 0.35 * (rng() - 0.5)
    // Four sides along the two sets of cracks, and a corner or two knocked off.
    const sides = [0, 1, 2, 3].map(q => ({ a: q * Math.PI / 2 + 0.3 * (rng() - 0.5), r: (q % 2 ? d : w) / 2 * (0.9 + 0.2 * rng()) }))
    for (let q = 0; q < (k ? 1 : 2); q++) {
      const c = Math.floor(4 * rng())
      sides.push({ a: (c + 0.35 + 0.3 * rng()) * Math.PI / 2, r: Math.hypot(w, d) / 2 * (0.74 + 0.12 * rng()) })
    }
    sides.sort((p, q) => p.a - q.a)
    const planes = sides.map(({ a, r }) => ({ a, r, batter: 0.05 + 0.1 * rng(),
      // Where shells have dropped off: from some height up, the side stands further back.
      steps: Array.from({ length: 2 }, () => ({ y: top * (0.15 + 0.8 * rng()), by: 0.02 + 0.07 * rng(), dip: 0.5 * (rng() - 0.5) })) }))
    // A ledge is never narrower than the mesh can follow, or a slanting one would break into stairs.
    const ledge = Math.max(0.02, 1.3 * (top + 0.95) / rows)
    const reach = (a: number, y: number) => {
      let sum = 0
      for (const p of planes) {
        const facing = Math.cos(a - p.a)
        if (facing < 0.12) continue
        const over = clamp(Math.sin(a - p.a) / facing * p.r, -0.45, 0.45)
        let r = p.r * (1.06 - p.batter * y / top)
        for (const t of p.steps) r -= t.by * smooth(-ledge, ledge, y - t.y - t.dip * over)
        sum += Math.exp(-62 * r / facing)
      }
      return -Math.log(sum) / 62
    }
    // Points stand at the corners first and then between them, so no layer cuts a corner off.
    const corners = planes.map((p, q) => {
      const n = planes[(q + 1) % planes.length], e = n.a + (q + 1 === planes.length ? 2 * Math.PI : 0)
      return p.a + Math.atan2(n.r - p.r * Math.cos(e - p.a), p.r * Math.sin(e - p.a))
    })
    const ring = corners.flatMap((c, q) => {
      const e = corners[(q + 1) % corners.length] + (q + 1 === corners.length ? 2 * Math.PI : 0)
      return Array.from({ length: across }, (_, i) => c + (e - c) * i / across)
    })
    const first = points.length / 3
    for (let j = 0; j <= rows + caps; j++) {
      // Up the side, then over the rim to the middle of the top.
      const t = Math.min(1, j / rows), s = Math.max(0, j - rows) / caps, inward = s ** 1.5, rim = 0.045 * (1 - inward) ** 9
      const y = -0.95 + (top - rim + 0.95) * t, up = Math.max(0, y) / top
      for (const a of ring) {
        const c = Math.cos(a), e = Math.sin(a)
        let r = reach(a, y)
        const px = c * r, pz = e * r
        // Plates a hand to an arm across, each on a plane of its own with a crack between, then hollows the sun melted.
        const u = px * 3.1 + pz * 2.3 + at, v = y * 2.7 + 0.6 * (px - pz), plate = blocks(u, v), chip = blocks(u * 2.7 - at, v * 2.3 + at)
        const whole = 1 - smooth(0.9, 1, t) * 0.6
        r += whole * (0.045 * (plate.id - 0.5) + 0.07 * plate.tilt - 0.02 * plate.crack + 0.014 * (chip.id - 0.5) + 0.025 * chip.tilt - 0.008 * chip.crack)
        r += 0.03 * (noise(px * 5 + y * 3.3 + at, pz * 5 - y * 4.1) - 0.5) + 0.012 * (noise(px * 17 - y * 13, pz * 17 + y * 15 + at) - 0.5)
        r *= 1 - inward
        const qx = c * r, qz = e * r
        // The top broke at a slant and carries what snow the wind left on it.
        const h = y + up * (slant * qx + slope * qz) + up * up * (0.1 * (noise(qx * 3.1 + at, qz * 2.7 - at) - 0.5) + 0.035 * (noise(qx * 9.3 - at, qz * 8.7 + at) - 0.5))
        const lx = qx + lean * up, ct = Math.cos(turned), st = Math.sin(turned)
        points.push(lx * ct + qz * st + x, h, qz * ct - lx * st + z)
      }
    }
    const n = ring.length
    for (let j = 0; j < rows + caps; j++) for (let i = 0; i < n; i++) {
      const p = first + j * n + i, q = first + j * n + (i + 1) % n
      index.push(p, p + n, q)
      if (j < rows + caps - 1) index.push(q, p + n, q + n)
    }
  }
  const g = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(points, 3))
  g.setIndex(index)
  if (fine) g.computeVertexNormals()
  // In long steps the sides are flat and only the corners between them are sharp.
  const made = fine ? g : toCreasedNormals(g, 0.6)
  made.computeBoundingSphere()
  return made
}

/** A block bounded by the planes it broke along, worn by sun and water. */
export function iceBlock(shape: number, detail: number) {
  if (shape >= floating) return tower(shape, detail)
  const rng = random(6151 + shape * 1733), stands = false
  const cuts: { n: T.Vector3; d: number }[] = []
  const cut = (x: number, y: number, z: number, d: number) => cuts.push({ n: new T.Vector3(x, y, z).normalize(), d })
  const sides = 5 + (shape % 3), start = rng() * 6.2832
  for (let k = 0; k < sides; k++) {
    const a = start + ((k + 0.5 * (rng() - 0.5)) / sides) * 6.2832
    cut(Math.cos(a), stands ? 0.05 + 0.12 * rng() : 0.5 * (rng() - 0.35), Math.sin(a), stands ? 0.42 + 0.2 * rng() : 0.62 + 0.3 * rng())
  }
  // Tables lie flat, old bergs have rolled and show slanting faces.
  const lean = shape === 0 ? 0.12 : 0.9
  cut(lean * (rng() - 0.5), 1, lean * (rng() - 0.5), stands ? 0.95 : shape === 0 ? 0.3 : 0.5)
  for (let k = 0; k < (shape === 0 ? 1 : 3); k++) cut(rng() - 0.5, 0.35 + 0.5 * rng(), rng() - 0.5, stands ? 0.62 + 0.2 * rng() : 0.4 + 0.25 * rng())
  cut(0, -1, 0, 0.8)
  const edge = shape === 2 ? 9 : 19, phase = rng() * 40, n = new T.Vector3()
  const reach = (d: T.Vector3) => {
    let sum = Math.exp(-1.2 * edge)
    for (const c of cuts) sum += Math.exp((-edge * c.d) / Math.max(0.1, d.dot(c.n)))
    let r = -Math.log(sum) / edge
    r += 0.075 * (noise(d.x * 3.3 + phase, d.y * 3.3 + d.z * 2.4) - 0.5) + 0.045 * (noise(d.z * 8.1 - phase, d.x * 7.7 + d.y * 6.9) - 0.5)
    // Water eats a groove along the line it laps at.
    const y = r * d.y
    return stands ? r : r * (1 - 0.13 * smooth(0.1, 0.02, Math.abs(y - 0.03)))
  }
  const g = new T.IcosahedronGeometry(1, detail)
  g.deleteAttribute('uv')
  const p = g.getAttribute('position'), normal = g.getAttribute('normal')
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), t = new T.Vector3(), s = new T.Vector3()
  const at = (out: T.Vector3, u: number, v: number) => {
    out.copy(n).addScaledVector(t, u).addScaledVector(s, v).normalize()
    return out.multiplyScalar(reach(out))
  }
  const e = 0.03
  for (let i = 0; i < p.count; i++) {
    n.fromBufferAttribute(p, i).normalize()
    t.set(n.z, 0, -n.x)
    if (t.lengthSq() < 1e-6) t.set(1, 0, 0)
    t.normalize()
    s.crossVectors(n, t)
    at(a, e, 0).sub(at(c, -e, 0))
    at(b, 0, e).sub(at(c, 0, -e))
    a.cross(b).normalize()
    if (a.dot(n) < 0) a.negate()
    normal.setXYZ(i, a.x, a.y, a.z)
    at(c, 0, 0)
    p.setXYZ(i, c.x, c.y, c.z)
  }
  g.computeBoundingSphere()
  return g
}

// ---- Where ice meets water

type Seed = { x: number; z: number; sea: boolean }
/** Places on the 20 m lattice where glacier borders the sea or a lake deep enough to float a berg. */
export function* iceShores(land: Pick<Region, 'glacier' | 'shore' | 'water' | 'left' | 'top'>, rows = 160): Generator<Seed[]> {
  const { glacier, shore, water, left, top } = land, wide = coverWidth
  const lake = (i: number, j: number) => {
    const code = water[2 * (j * surveyWidth + i)]
    return code > 25 && code <= 220
  }
  let found: Seed[] = []
  for (let j = 1; j < wide - 1; j++) {
    for (let i = 1, k = j * wide + 1; i < wide - 1; i++, k++) {
      if (glacier[k] < 140) continue
      const x = left + broad * i, z = top + broad * j
      if (shore[k] > 0 && shore[k] < 600 && (shore[k - 1] <= 0 || shore[k + 1] <= 0 || shore[k - wide] <= 0 || shore[k + wide] <= 0)) found.push({ x, z, sea: true })
      else if (!lake(i, j) && (lake(i - 1, j) || lake(i + 1, j) || lake(i, j - 1) || lake(i, j + 1))) found.push({ x, z, sea: false })
    }
    if (j % rows === 0) {
      yield found
      found = []
    }
  }
  yield found
}

const up = new T.Vector3(0, 1, 0), turn = new T.Quaternion(), tilt = new T.Quaternion(), axis = new T.Vector3()
const matrix = (x: number, y: number, z: number, w: number, h: number, d: number, yaw: number, lean: number, toward: number) =>
  new T.Matrix4().compose(new T.Vector3(x, y, z),
    turn.setFromAxisAngle(up, yaw).premultiply(tilt.setFromAxisAngle(axis.set(Math.sin(toward), 0, -Math.cos(toward)), lean)), new T.Vector3(w, h, d))

/** What has fallen from one stretch of front and not melted yet. */
export function bergs(seeds: readonly Seed[]) {
  const pieces: Piece[] = []
  for (const seed of seeds) {
    const rng = random(Math.imul(seed.x, 7919) ^ Math.imul(seed.z, 104729))
    for (let k = 0, all = seed.sea ? 60 : 5; k < all; k++) {
      const pick = rng(), size = seed.sea ? 0.35 + 1.5 * pick ** 3 + (pick > 0.93 ? 11 * rng() ** 2 : 0) : 0.25 + 2.3 * pick ** 4
      // Small ice stays by the wall. Large bergs drift off before they melt.
      const far = (seed.sea ? (k % 3 ? 1500 : 60) : 110) * rng() ** 2.6 * (0.35 + 0.65 * Math.min(1, size / 5)) + (seed.sea ? (k % 3 ? 6 : 0) : 14), a = rng() * 6.2832
      const x = seed.x + Math.cos(a) * far, z = seed.z + Math.sin(a) * far
      const yaw = rng() * 6.2832, lean = 0.22 * (rng() - 0.5), tint = rng(), blue = rng() ** 2, cut = rng(), high = 0.75 + 0.5 * rng()
      if (seed.sea ? bank(x, z) > -(size + 3) : [0, 2.1, 4.2].some(t => inland(x + size * Math.cos(t), z + size * Math.sin(t)) < 0.35)) continue
      const line = seed.sea ? 0 : contactHeight(x, z), shape = size > 5 && cut < 0.4 ? 0 : Math.floor(cut * floating)
      pieces.push({ x, y: line, z, size, shape, line, tint, blue, matrix: matrix(x, line, z, size, size * high, size * (0.7 + 0.3 * tint), yaw, lean, a) })
    }
  }
  return pieces
}

/** Where last winter's snow outlasts the summer. The ground shader draws the same line (ice.ts). */
export const firnLine = (z: number) => clamp(1750 + 0.0065 * z, 420, 2300)

/** The towers of an icefall, in one plot. The same plot always returns the same ones. */
export const plotSize = 32
/** How broken the ice is at a place, 0 to 1, and the way the slope climbs. */
function tornAt(cx: number, cz: number) {
  const reach = 45, h = surveyAltitude(cx, cz)
  const gx = (surveyAltitude(cx + 12, cz) - surveyAltitude(cx - 12, cz)) / 24, gz = (surveyAltitude(cx, cz + 12) - surveyAltitude(cx, cz - 12)) / 24
  const slope = Math.hypot(gx, gz)
  if (slope < 0.2 || slope > 0.95 || [0, 1.6, 3.1, 4.7].some(a => ice(cx + 70 * Math.cos(a), cz + 70 * Math.sin(a)) < 0.95)) return { torn: 0, slope, ux: 0, uz: 0 }
  // Ice breaks up where it pours over a lip.
  const ux = gx / slope, uz = gz / slope
  const bulge = (2 * h - surveyAltitude(cx + ux * reach, cz + uz * reach) - surveyAltitude(cx - ux * reach, cz - uz * reach)) / reach
  // On a dome or a rib it spreads thin instead, and only cracks.
  const side = 120
  const spread = (2 * h - surveyAltitude(cx - uz * side, cz + ux * side) - surveyAltitude(cx + uz * side, cz - ux * side)) / side
  const lies = smooth(0.2, 0.3, slope) * (1 - smooth(0.85, 0.95, slope))
  return { torn: lies * (1 - smooth(-0.08, 0.12, spread)) * smooth(0.16, 0.36, bulge + 0.1 * smooth(0.35, 0.6, slope) + 0.12 * (noise(cx / 90, cz / 90) - 0.5)), slope, ux, uz }
}
export function seracs(i: number, j: number) {
  const pieces: Piece[] = [], x0 = i * plotSize, z0 = j * plotSize, cx = x0 + plotSize / 2, cz = z0 + plotSize / 2
  if (ice(cx, cz) < 0.8) return pieces
  const { slope, ux, uz, torn: middle } = tornAt(cx, cz)
  if (middle < 0.02) return pieces
  // Neighbouring plots share the corners, so a field of towers thins out and never stops at a line.
  const corners = [tornAt(x0, z0), tornAt(x0 + plotSize, z0), tornAt(x0, z0 + plotSize), tornAt(x0 + plotSize, z0 + plotSize)].map(c => c.torn)
  if (Math.max(...corners) < 0.05) return pieces
  const rng = random(Math.imul(i, 28411) ^ Math.imul(j, 91807) ^ 60413), down = Math.atan2(-uz, -ux)
  const torn = (x: number, z: number) => {
    const u = (x - x0) / plotSize, v = (z - z0) / plotSize
    return (corners[0] * (1 - u) + corners[1] * u) * (1 - v) + (corners[2] * (1 - u) + corners[3] * u) * v
  }
  // Shoulder to shoulder in the worst of it, and never alone. None stands on ice that is buried in rock.
  const crowd = (x: number, z: number) => torn(x, z) + 0.3 * (noise(x / 15 + 4, z / 15) - 0.5) - 1.2 * moraine(x, z, surveyAltitude(x, z))
  // They stand in ranks across the flow, a crack between each and the next.
  const rank = 5, file = 3.1, half = plotSize * 0.75
  for (let a = -half; a < half; a += rank) for (let b = -half; b < half; b += file) {
    const p = a + (rng() - 0.5) * 2.4 + 1.6 * Math.sin(b * 0.31 + i + 2 * j), q = b + (rng() - 0.5) * 1.8
    const x = cx + ux * p - uz * q, z = cz + uz * p + ux * q, pick = rng(), yaw = rng(), lean = rng(), tint = rng(), cut = rng(), stay = rng()
    if (x < x0 || z < z0 || x >= x0 + plotSize || z >= z0 + plotSize || crowd(x, z) < 0.34 + 0.3 * stay || ice(x, z) < 0.85 || stripsBy(x, z).some(s => stripDistance(s, x, z) < 160)) continue
    const size = 1 + 2.4 * pick ** 1.7, tall = size * (0.75 + 1.25 * tint) * (0.6 + 0.4 * torn(x, z))
    // Sunk far enough that the slope shows no gap under the low side.
    const y = surveyAltitude(x, z) - size * slope * 0.8 + 0.05 * tall
    pieces.push({ x, y, z, size, shape: floating + Math.floor(cut * (shapes - floating)), line: dry, tint, blue: -1 - smooth(-150, 250, y - firnLine(z)),
      matrix: matrix(x, y, z, size * (1.5 + 0.8 * cut), tall * 1.5, size * (1.1 + 0.5 * lean), Math.atan2(-ux, uz) + 0.7 * (yaw - 0.5), 0.02 + 0.34 * lean * lean, down) })
  }
  return pieces
}

// ---- The cliff

const along = 1.3, wall = 26, crown = 40
/** Cells of broken ice, tall or square: how far inside its own block a point is, and a number for the block. */
function blocks(u: number, v: number) {
  const a = Math.floor(u), b = Math.floor(v)
  let first = 9, second = 9, id = 0, tilt = 0
  for (let j = b - 1; j <= b + 1; j++) for (let i = a - 1; i <= a + 1; i++) {
    const h = (n: number) => {
      let k = Math.imul(i, 374761393) + Math.imul(j, 668265263) + n * 1274126177
      k = Math.imul(k ^ (k >>> 13), 1274126177)
      return ((k ^ (k >>> 16)) >>> 0) / 4294967295
    }
    const r = Math.hypot(i + 0.15 + 0.7 * h(1) - u, j + 0.15 + 0.7 * h(2) - v)
    if (r < first) {
      second = first
      first = r
      id = h(3)
      // Each block broke along a plane of its own.
      tilt = (u - i - 0.15 - 0.7 * h(1)) * (h(4) - 0.5) + (v - j - 0.15 - 0.7 * h(2)) * (h(5) - 0.5)
    } else if (r < second) second = r
  }
  return { crack: smooth(0.16, 0.0, second - first), id, tilt }
}

type Foot = { x: number; z: number; nx: number; nz: number; s: number }
const target = -2
function seaward(x: number, z: number) {
  const gx = bank(x + 12, z) - bank(x - 12, z), gz = bank(x, z + 12) - bank(x, z - 12), l = Math.hypot(gx, gz) || 1
  return { nx: -gx / l, nz: -gz / l }
}
/** Follow the waterline both ways from a place until the ice ends. */
export function traceFront(seed: { x: number; z: number }): Foot[] {
  const settle = (x: number, z: number) => {
    let n = seaward(x, z)
    for (let k = 0; k < 4; k++) {
      const off = clamp(bank(x, z) - target, -25, 25)
      x += n.nx * off
      z += n.nz * off
      n = seaward(x, z)
    }
    return { x, z, ...n }
  }
  const walk = (way: 1 | -1) => {
    const feet: Foot[] = []
    let at = settle(seed.x, seed.z)
    const first = at
    for (let k = 1; k < 1400; k++) {
      const next = settle(at.x - way * at.nz * along, at.z + way * at.nx * along)
      if (Math.abs(bank(next.x, next.z) - target) > 4 || at.nx * next.nx + at.nz * next.nz < 0.2) break
      // Not once round an island and on again.
      if (k > 40 && Math.hypot(next.x - first.x, next.z - first.z) < 1.5 * along) break
      if (ice(next.x - 25 * next.nx, next.z - 25 * next.nz) < 0.5) break
      feet.push({ ...next, s: way * k * along })
      at = next
    }
    return feet
  }
  const middle = settle(seed.x, seed.z)
  return [...walk(-1).reverse(), { ...middle, s: 0 }, ...walk(1)]
}

/** One length of cliff: up from under the water, over a broken crown, and back down into the glacier. */
export function cliffGeometry(feet: readonly Foot[], from: number, to: number) {
  const cols = to - from + 1, rows = wall + crown
  const position = new Float32Array(3 * cols * rows), look = new Float32Array(3 * cols * rows)
  const back = 68
  for (let c = 0; c < cols; c++) {
    const { x, z, nx, nz, s } = feet[from + c]
    // The land sets how high the ice stands behind its front.
    const land = [0, 1, 2, 3, 4].map(k => surveyAltitude(x - back * k / 4 * nx, z - back * k / 4 * nz))
    const inner = Math.max(6, land[4])
    const ends = smooth(0, 45, Math.min(from + c, feet.length - 1 - from - c) * along)
    const tower = blocks(s / 8.5, 3.5), height = inner * (0.8 + 0.2 * noise(s / 46, 7) + 0.14 * (tower.id - 0.5)) * (0.25 + 0.75 * ends)
    for (let r = 0; r < rows; r++) {
      const o = 3 * (c * rows + r)
      let out: number, y: number, deep: number, fresh: number
      if (r < wall) {
        const t = r / (wall - 1)
        y = -2.5 + (height + 2.5) * t
        const slab = blocks(s / 6.2 + 0.03 * y, y / 24 + 2), chip = blocks(s / 2.6 + 0.04 * y, y / 9)
        out = 3.2 * (slab.id - 0.5) + 5 * slab.tilt + 0.7 * (chip.id - 0.5) + 2 * chip.tilt + 2.2 * (noise(s / 31, y / 40) - 0.5) + 1.6 * t * (noise(s / 17, 3) - 0.2)
        out -= 2.3 * slab.crack + 0.5 * chip.crack
        // The sea undercuts it.
        out -= 1.9 * smooth(3.4, 1.4, y) * smooth(-1.5, 0.6, y)
        deep = Math.max(slab.crack, 0.55 * chip.crack)
        fresh = clamp(slab.id * 1.25 - 0.1)
      } else {
        const t = (r - wall + 1) / crown, d = back * t
        const slab = blocks(s / 8.5, d / 6.5 + 3.5), broken = 1 - smooth(0.45, 0.95, t)
        const level = height + (inner - height) * smooth(0, 1, t)
        y = level + broken * (3.6 * (slab.id - 0.5) + 5 * slab.tilt - 5.5 * slab.crack) + 0.8 * (noise(s / 3.1, d / 3.3) - 0.5) - 3 * smooth(0.88, 1, t)
        // Never under the slope the land itself has here.
        if (t < 0.88) y = Math.max(y, land[Math.floor(4 * t)] * (1 - (4 * t) % 1) + land[Math.floor(4 * t) + 1] * ((4 * t) % 1) + 0.25)
        out = -d + 1.6 * (noise(s / 17, 3) - 0.2) * (1 - t)
        deep = slab.crack * broken
        fresh = 0
      }
      // It thins out and sinks into the shore at either end.
      y -= (1 - ends) * 3
      position[o] = x + out * nx
      position[o + 1] = y
      position[o + 2] = z + out * nz
      look[o] = deep
      look[o + 1] = fresh
      look[o + 2] = 0
    }
  }
  const index: number[] = []
  for (let c = 0; c < cols - 1; c++) for (let r = 0; r < rows - 1; r++) {
    const a = c * rows + r, b = a + rows
    index.push(a, b, a + 1, b, b + 1, a + 1)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(position, 3))
  g.setAttribute('look', new T.BufferAttribute(look, 3))
  g.setIndex(index)
  g.computeVertexNormals()
  g.computeBoundingSphere()
  return g
}

// ---- What it stops

/** Solid ice. Only what is larger than a person counts. */
export function iceBlocks() {
  const { add, clear, near } = solidCells()
  return {
    clear,
    near,
    piece({ x, y, z, size, line }: Piece) {
      if (size < 1.2) return
      const floats = line !== dry, w = (floats ? 1.1 : 1.3) * size
      add({ x, y: y - size, z, w, d: w, h: size * (floats ? 1.45 : 1.8) })
    },
    /** Boxes behind the face, back to where the glacier itself is as high. */
    front(feet: readonly Foot[]) {
      for (let k = 3; k < feet.length - 3; k += 6) {
        const { x, z, nx, nz } = feet[k], ends = smooth(0, 45, Math.min(k, feet.length - 1 - k) * along)
        const h = Math.max(6, surveyAltitude(x - 68 * nx, z - 68 * nz)) * 0.85 * (0.25 + 0.75 * ends)
        for (const back of [5, 14, 24, 34]) add({ x: x - back * nx, y: -3, z: z - back * nz, w: 9, d: 9, h: h + 3 })
      }
    },
  }
}

// ---- How it looks

export function iceMaterial(pbr: Pick<PbrTerrain, 'normal'>, cliff: boolean) {
  const material = new T.MeshLambertMaterial({ side: cliff ? T.DoubleSide : T.FrontSide })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.pbrNormal = pbr.normal
    const vars = 'varying vec3 iceAt, iceUp, iceLook; varying float iceOver, iceSnow;\n'
    shader.vertexShader = vars + (cliff ? 'attribute vec3 look;\n' : '') + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      ${cliff ? `
      iceAt = position;
      iceUp = normal;
      iceLook = look;
      iceSnow = 0.;
      iceOver = position.y;` : `
      // The grain goes with the block, so each shows a different part.
      mat3 turn = mat3(instanceMatrix);
      vec3 span = vec3(length(turn[0]),length(turn[1]),length(turn[2]));
      iceAt = position*span+fract(instanceMatrix[3].xyz*vec3(.137,.211,.173))*9.;
      iceUp = normalize(normal/span);
      // Standing ice wears the snow that fell on it. A share below -1 says how much.
      iceLook = vec3(0.,max(0.,instanceColor.y),instanceColor.x);
      iceSnow = max(0.,-instanceColor.y-1.)*.8+.2*step(instanceColor.y,-1.);
      iceOver = (turn*position).y+instanceMatrix[3].y-instanceColor.z;`}
    `).replace('#include <color_vertex>', '')
    shader.fragmentShader = vars + `
      uniform highp sampler2DArray pbrNormal;
      vec3 iceBump = vec3(0.);
      float iceGlow = 0.;
      // Relief of old snow, laid on from three sides. xyz: slopes, w: height.
      vec4 iceRelief(vec3 q, vec3 dx, vec3 dy, vec3 w){
        vec4 a = textureGrad(pbrNormal,vec3(q.zy,4.),dx.zy,dy.zy), b = textureGrad(pbrNormal,vec3(q.xz,4.),dx.xz,dy.xz), c = textureGrad(pbrNormal,vec3(q.xy,4.),dx.xy,dy.xy);
        a.rg = a.rg-.5; b.rg = b.rg-.5; c.rg = c.rg-.5;
        return vec4(w.x*vec3(0.,-a.g,a.r)+w.y*vec3(b.r,0.,-b.g)+w.z*vec3(c.r,-c.g,0.),w.x*a.b+w.y*b.b+w.z*c.b);
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      vec3 iceN = normalize(iceUp), w = iceN*iceN;
      w *= w;
      w /= w.x+w.y+w.z;
      vec3 qx = dFdx(iceAt), qy = dFdy(iceAt);
      float range = length(vViewPosition);
      vec4 broadIce = iceRelief(iceAt/vec3(13.,9.,13.),qx/vec3(13.,9.,13.),qy/vec3(13.,9.,13.),w);
      vec4 fineIce = vec4(0.,0.,0.,.65);
      if(range<260.) fineIce = mix(iceRelief(iceAt/2.1,qx/2.1,qy/2.1,w),fineIce,smoothstep(120.,260.,range));
      iceBump = broadIce.xyz*1.5+fineIce.xyz*1.3;
      float steepness = 1.-smoothstep(.35,.8,iceN.y);
      float mottled = broadIce.w-.65+.6*(fineIce.w-.65);
      // Tops weather to white crust. Walls keep the blue of dense ice, deepest
      // where a slab has just come away, with a dirty layer for every few winters.
      float dense = clamp(steepness*(.16+.72*iceLook.y)+.55*iceLook.x-1.5*mottled,0.,1.)*(1.-.3*iceSnow);
      vec3 tone = mix(vec3(.74,.80,.845),vec3(.30,.505,.60),dense);
      float bed = iceAt.y*1.15+1.7*sin(iceAt.x*.11+iceAt.z*.09)+2.*mottled;
      float bedPixel = fwidth(bed);
      float soot = pow(.5+.5*sin(bed),7.)*(1.-smoothstep(.8,2.4,bedPixel))*steepness;
      tone = mix(tone,vec3(.30,.33,.34),.34*soot);
      tone *= 1.+.55*mottled+.10*(iceLook.z-.5);
      // A tower of an icefall is the ice around it, broken open: blue inside, and only its top has weathered.
      float broken = step(.1,iceSnow);
      tone = mix(tone,mix(tone*vec3(.74,.79,.86),vec3(.225,.375,.525)*(1.+1.5*mottled),.78*steepness),broken);
      tone = mix(tone,mix(vec3(.80,.845,.885),vec3(.62,.68,.735),broken),iceSnow*smoothstep(mix(.15,.5,broken),mix(.6,.85,broken),iceN.y+.5*mottled));
      // Rain and sun bleach the top of a wall in long runs. Fresh blue shows below.
      tone *= mix(vec3(1.),vec3(1.13,1.07,1.03),steepness*smoothstep(4.,30.,iceOver+14.*mottled)*step(iceOver,200.));
      // Deep in a crack only blue is left.
      tone = mix(tone,vec3(.035,.17,.27),.86*iceLook.x*(.4+.6*steepness));
      // Wet and glassy where water reaches.
      float lapped = 1.-smoothstep(.15,.9,iceOver+.5*mottled);
      if(iceOver>-50.) tone = mix(tone,vec3(.10,.33,.42),.62*lapped*step(-5e3,-iceOver));
      diffuseColor.rgb = tone;
      iceGlow = (.18+.6*dense)*(1.-.5*iceLook.x);
    `).replace('#include <normal_fragment_maps>', `
      iceBump -= iceN*dot(iceN,iceBump);
      ${cliff ? `// Broken ice has flat faces. Lean toward each triangle's own.
      vec3 facet = normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition)));
      facet *= sign(dot(facet,normal)+1e-6);
      normal = normalize(mix(normal,facet,.62)+faceDirection*(viewMatrix*vec4(iceBump,0.)).xyz);` : `
      // Carry the bump through the instance rotation held by the normal.
      vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
      vec3 side = cross(py,normal), over = cross(normal,px);
      float area = dot(px,side);
      normal = normalize(normal+(side*dot(qx,iceBump)+over*dot(qy,iceBump))*sign(area)/max(1e-9,abs(area)));`}
    `).replace('#include <lights_fragment_end>', `
      #include <lights_fragment_end>
      // Light wanders through ice and comes out blue, even on the shaded side.
      reflectedLight.indirectDiffuse += irradiance*iceGlow*vec3(.012,.062,.092);
    `)
  }
  material.customProgramCacheKey = () => cliff ? 'ice-cliff' : 'ice-block'
  return material
}

const capacity = { close: 40, near: 120, far: 1500 }, details = { close: 20, near: 7, far: 2 }
const tile = 640, near2 = 7000

export function calving(scene: T.Scene, pbr: Pick<PbrTerrain, 'normal'>) {
  const loose = iceMaterial(pbr, false), face = iceMaterial(pbr, true)
  const layers = (['close', 'near', 'far'] as const).map(layer => Array.from({ length: shapes }, (_, shape) => {
    const mesh = new T.InstancedMesh(iceBlock(shape, details[layer]), loose, capacity[layer])
    mesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(3 * capacity[layer]), 3)
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    mesh.castShadow = layer !== 'far'
    mesh.receiveShadow = true
    mesh.frustumCulled = mesh.matrixAutoUpdate = mesh.visible = false
    mesh.count = 0
    scene.add(mesh)
    return mesh
  }))
  const all = layers.flat()
  const cliffs = new Map<string, T.Mesh[]>()
  let held: Region | undefined, scan: Generator<Seed[]> | undefined
  let shores = new Map<string, Seed[]>(), floats = new Map<string, Piece[]>(), traced: Foot[][] = []
  let work: (() => void)[] = []
  const plots = new Map<number, Piece[]>()
  const solid = iceBlocks(), towers = iceBlocks()
  const last = new T.Vector3(Infinity, 0, 0)
  let of = loads

  function clear() {
    for (const meshes of cliffs.values()) for (const mesh of meshes) {
      scene.remove(mesh)
      mesh.geometry.dispose()
    }
    cliffs.clear()
    shores = new Map()
    floats = new Map()
    solid.clear()
    traced = []
    work = []
  }
  function raise(seed: Seed) {
    // Its neighbours along the shore have usually built this stretch already.
    if (traced.some(feet => feet.some((f, i) => i % 8 === 0 && Math.hypot(f.x - seed.x, f.z - seed.z) < 75))) return
    const feet = traceFront(seed)
    traced.push(feet)
    if (feet.length * along < 90) return
    solid.front(feet)
    const meshes: T.Mesh[] = []
    cliffs.set(`${seed.x} ${seed.z}`, meshes)
    for (let from = 0; from < feet.length - 1; from += 96) work.push(() => {
      const mesh = new T.Mesh(cliffGeometry(feet, from, Math.min(feet.length - 1, from + 96)), face)
      mesh.name = 'Glacier front'
      mesh.castShadow = mesh.receiveShadow = true
      mesh.matrixAutoUpdate = false
      scene.add(mesh)
      meshes.push(mesh)
    })
  }
  const seenTo = (piece: Piece) => 60 + 260 * piece.size
  function put(piece: Piece, d: number, end: number) {
    const layer = d < 3 + 2.6 * piece.size ? 0 : d < 6 + 14 * piece.size ? 1 : 2
    const mesh = layers.slice(layer).map(l => l[piece.shape]).find(m => m.count < m.instanceMatrix.count)
    if (!mesh) return
    piece.matrix.toArray(mesh.instanceMatrix.array, 16 * mesh.count)
    // Over the last stretch it sinks out of sight, never all at once.
    mesh.instanceMatrix.array[16 * mesh.count + 13] -= 2 * piece.size * smooth(0.8, 1, d / end)
    mesh.instanceColor!.array.set([piece.tint, piece.blue, piece.line], 3 * mesh.count)
    mesh.count++
  }

  let settled = false
  function update(eye: T.Vector3) {
    if (region !== held) {
      held = region
      clear()
      scan = region && iceShores(region)
      settled = false
    }
    // One small job a frame: read some shore, build some cliff, or strew some ice.
    if (scan) {
      const step = scan.next()
      if (step.done) scan = undefined
      else for (const seed of step.value) {
        const key = `${Math.floor(seed.x / tile)} ${Math.floor(seed.z / tile)}`
        const list = shores.get(key)
        if (list) list.push(seed)
        else shores.set(key, [seed])
      }
      settled = false
    } else if (work.length) work.shift()!()
    if (settled && of === loads && last.distanceToSquared(eye) < 36) return
    last.copy(eye)
    for (const mesh of all) mesh.count = 0
    settled = !scan && !work.length
    let fresh = 0
    for (const [key, seeds] of shores) {
      const [i, j] = key.split(' ').map(Number), away = Math.hypot((i + 0.5) * tile - eye.x, (j + 0.5) * tile - eye.z)
      if (away > (seeds[0].sea ? 14000 : near2)) continue
      let ready = floats.get(key)
      if (!ready) {
        if (fresh++) {
          settled = false
          continue
        }
        floats.set(key, ready = bergs(seeds))
        ready.forEach(solid.piece)
        for (const seed of seeds) if (seed.sea) raise(seed)
        if (work.length) settled = false
      }
      for (const piece of ready) {
        const d = Math.hypot(piece.x - eye.x, piece.y - eye.y, piece.z - eye.z)
        if (d < 60 + 520 * piece.size) put(piece, d, 60 + 520 * piece.size)
      }
    }
    // Seracs around the eye, nearest first.
    const a = Math.floor(eye.x / plotSize), b = Math.floor(eye.z / plotSize), until = performance.now() + 1.5
    if (plots.size > 4000 || of !== loads) {
      of = loads
      plots.clear()
      towers.clear()
    }
    const shades: Block[] = []
    const near = eye.y - altitude(eye.x, eye.z) < 700
    let whole = near
    if (near) for (const [i, j] of rounds) {
      const id = (a + i) * 65536 + b + j
      let plot = plots.get(id)
      if (!plot) {
        // What stands already stays in sight while the rest is worked out.
        if (performance.now() > until) {
          settled = whole = false
          continue
        }
        plots.set(id, plot = seracs(a + i, b + j))
        plot.forEach(towers.piece)
      }
      for (const piece of plot) {
        const d = Math.hypot(piece.x - eye.x, piece.y - eye.y, piece.z - eye.z)
        if (d < seenTo(piece)) put(piece, d, seenTo(piece))
        if (Math.hypot(piece.x - eye.x, piece.z - eye.z) < 260) shades.push({ x: piece.x, z: piece.z, w: 1.4 * piece.size, d: 1.4 * piece.size, h: piece.size })
      }
    }
    if (whole) castStones('ice', eye, shades, 220)
    for (const mesh of all) {
      mesh.visible = mesh.count > 0
      if (!mesh.count) continue
      for (const attribute of [mesh.instanceMatrix, mesh.instanceColor!]) {
        attribute.clearUpdateRanges()
        attribute.addUpdateRange(0, mesh.count * attribute.itemSize)
        attribute.needsUpdate = true
      }
    }
  }
  return Object.assign(update, {
    pending: () => !settled,
    firm: (p: T.Vector3, test: (o: Obstacle) => boolean) => solid.near(p, test) || towers.near(p, test),
    dispose() {
      clear()
      for (const mesh of all) {
        scene.remove(mesh)
        mesh.geometry.dispose()
        mesh.dispose()
      }
      loose.dispose()
      face.dispose()
    },
  })
}
const rounds: [number, number][] = []
for (let i = -20; i <= 20; i++) for (let j = -20; j <= 20; j++) if (Math.hypot(i, j) <= 20.5) rounds.push([i, j])
rounds.sort((a, b) => Math.hypot(...a) - Math.hypot(...b))
