import * as T from 'three'
import { random, smooth } from '../land'

// Animals are modelled the way a sculptor builds clay: muscle and bone are laid in as simple solid
// shapes that melt into one another, and one continuous skin is drawn over the lot. The same solids
// say which bones move each patch of skin and how much daylight reaches it.

export type Point = [number, number, number]
/** One bone, a blend from one at the start of a solid to another at its end, or a row of them along a tube. */
export type Hold = number | [start: number, end: number] | { at: [along: number, bone: number][]; axis: Axis }
type Solid = {
  /** Metres from the surface, negative inside. */
  d(x: number, y: number, z: number): number
  /** How far along the solid a point is, 0 to 1, for blending its two bones. */
  t?(x: number, y: number, z: number): number
  hold: Hold
  /** How softly it melts into what is already there, m. */
  melt: number
  carve?: boolean
}
/** A section of a tube: distance along, height of its middle, half width, and half height up and down. */
export type Section = [along: number, middle: number, wide: number, up: number, down: number]
/** A line through the middle of the animal to measure along, climbing at `angle` from straight ahead. */
export class Axis {
  private readonly cos: number
  private readonly sin: number
  constructor(readonly y: number, readonly z: number, readonly angle: number) {
    this.cos = Math.cos(angle)
    this.sin = Math.sin(angle)
  }
  along(y: number, z: number) { return (z - this.z) * this.cos + (y - this.y) * this.sin }
  above(y: number, z: number) { return (y - this.y) * this.cos - (z - this.z) * this.sin }
  /** The place `along` it, `above` it and `x` to the right. */
  at(x: number, above: number, along: number): Point {
    return [x, this.y + above * this.cos + along * this.sin, this.z + along * this.cos - above * this.sin]
  }
}

export type Paint = {
  color: T.Color
  /** Length of the coat, m, and how thick it grows. */
  fur: number
  density: number
  /** How pale the tips are bleached, 0 to 1. */
  frost: number
  /** Wet nose, horn and hoof shine. Hair does not. */
  gloss: number
  /** Which way the hair lies. */
  lay: T.Vector3
}

const melt = (a: number, b: number, k: number) => {
  const h = Math.max(0, k - Math.abs(a - b)) / k
  return Math.min(a, b) - h * h * k * 0.25
}

/**
 * Finished skin, and after it in the index loose hairs such as those in the ears. Positions are in
 * metres. `surface` is gloss, how far a hair tip gives, which forms have it, and where a hair
 * comes in the order they thin out with distance (0 on skin). `coat` is length in tenths of a
 * millimetre (two bytes), thickness, frost, then the lay.
 */
export type Mesh = {
  position: Float32Array<ArrayBuffer>; normal: Int8Array<ArrayBuffer>; color: Uint8Array<ArrayBuffer>; surface: Uint8Array<ArrayBuffer>
  joints: Uint8Array<ArrayBuffer>; weights: Uint8Array<ArrayBuffer>; coat: Uint8Array<ArrayBuffer>; index: Uint32Array<ArrayBuffer>; skin: number
}
/** Numbers for each vertex in each of a mesh's arrays. */
export const sizes = { position: 3, normal: 4, color: 4, surface: 4, joints: 4, weights: 4, coat: 8 } as const
/** Everything a mesh is made from, as it is built up. */
export class Skin {
  position: number[] = []
  normal: number[] = []
  /** Colour, and how much of the sky reaches it. */
  color: number[] = []
  surface: number[] = []
  joints: number[] = []
  weights: number[] = []
  coat: number[] = []
  index: number[] = []
  hair: number[] = []
  get count() { return this.position.length / 3 }
  vertex(p: T.Vector3, n: T.Vector3, c: T.Color, shade: number, gloss: number, flex: number, form: number, joints: ArrayLike<number>, weights: ArrayLike<number>) {
    this.position.push(p.x, p.y, p.z)
    this.normal.push(n.x, n.y, n.z)
    this.color.push(c.r, c.g, c.b, shade)
    this.surface.push(gloss, flex, form)
    for (let k = 0; k < 4; k++) {
      this.joints.push(joints[k])
      this.weights.push(weights[k])
    }
    return this.count - 1
  }
  /** Fix a finished part to one bone. */
  add(g: T.BufferGeometry, bone: number, form = 0, mirror = false, shade = 1) {
    const { position, normal, color, surface } = g.attributes, base = this.count, p = new T.Vector3(), n = new T.Vector3(), c = new T.Color()
    const flip = mirror ? -1 : 1
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i)
      n.fromBufferAttribute(normal, i)
      p.x *= flip
      n.x *= flip
      c.setRGB(color.getX(i), color.getY(i), color.getZ(i))
      this.vertex(p, n, c, shade, surface.getX(i), surface.getY(i), form, [bone, 0, 0, 0], [1, 0, 0, 0])
      this.coat.push(0, 0, 0, 0, 0, 0)
    }
    const { array } = g.index!, skin = g.userData.skin ?? array.length
    for (let i = 0; i < array.length; i += 3)
      (i < skin ? this.index : this.hair).push(base + array[i], base + array[i + (mirror ? 2 : 1)], base + array[i + (mirror ? 1 : 2)])
    g.dispose()
    return this
  }
  finish(): Mesh {
    const n = this.count, normal = new Int8Array(n * 4), color = new Uint8Array(n * 4), surface = new Uint8Array(n * 4)
    const weights = new Uint8Array(n * 4), coat = new Uint8Array(n * 8), rng = random(41)
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) normal[i * 4 + k] = Math.round(this.normal[i * 3 + k] * 127)
      for (let k = 0; k < 3; k++) color[i * 4 + k] = tone(this.color[i * 4 + k])
      color[i * 4 + 3] = Math.round(this.color[i * 4 + 3] * 255)
      surface[i * 4] = Math.round(this.surface[i * 3] * 255)
      surface[i * 4 + 1] = Math.round(Math.min(1, this.surface[i * 3 + 1]) * 255)
      surface[i * 4 + 2] = this.surface[i * 3 + 2]
      const [fur, density, frost, ...lay] = this.coat.slice(i * 6, i * 6 + 6), long = Math.round(fur * 1e4)
      coat.set([long & 255, long >> 8, Math.round(density * 100), Math.round(Math.min(1, frost) * 255), ...lay.map((v) => Math.round(v * 127) + 128)], i * 8)
      // Whole steps that still add up to one, or the skin creeps toward the origin.
      let left = 255, most = 0
      for (let k = 0; k < 4; k++) {
        const w = Math.round(this.weights[i * 4 + k] * 255)
        weights[i * 4 + k] = w
        left -= w
        if (w > weights[i * 4 + most]) most = k
      }
      weights[i * 4 + most] += left
    }
    for (let i = 0; i < this.hair.length; i += 3) {
      const order = 1 + Math.floor(rng() * 254)
      for (let k = 0; k < 3; k++) surface[this.hair[i + k] * 4 + 3] = order
    }
    return { position: Float32Array.from(this.position), normal, color, surface, joints: Uint8Array.from(this.joints), weights, coat, index: Uint32Array.from(this.index.concat(this.hair)), skin: this.index.length }
  }
}
/** Colours are kept as their square root, which spends the eight bits where the eye does. */
const tone = (v: number) => Math.round(Math.sqrt(Math.min(1, Math.max(0, v))) * 255)

export class Clay {
  private readonly solids: Solid[] = []
  private readonly low = new T.Vector3(Infinity, Infinity, Infinity)
  private readonly high = new T.Vector3(-Infinity, -Infinity, -Infinity)
  private near: Solid[] = []

  private grow(p: Point, r: number) {
    this.low.min(new T.Vector3(...p).subScalar(r))
    this.high.max(new T.Vector3(...p).addScalar(r))
  }
  /** A rounded lump, tipped by `pitch` nose up and `roll` outward. Lay the right side only: the left mirrors it. */
  ball(hold: Hold, [cx, cy, cz]: Point, size: number | Point, melt = 0.03, pitch = 0, roll = 0, carve = false) {
    const [rx, ry, rz] = typeof size === 'number' ? [size, size, size] : size, least = Math.min(rx, ry, rz)
    const cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll)
    if (!carve) this.grow([cx, cy, cz], Math.max(rx, ry, rz) + melt * 0.6)
    this.solids.push({
      hold, melt, carve,
      d(x, y, z) {
        const dx = x - cx, dy = y - cy, dz = z - cz
        const u = dx * cr + dy * sr, h = dy * cr - dx * sr
        const v = h * cp - dz * sp, w = dz * cp + h * sp
        const a = u / rx, b = v / ry, c = w / rz
        return (Math.sqrt(a * a + b * b + c * c) - 1) * least
      },
      t: () => 0.5,
    })
    return this
  }
  carve(at: Point, size: number | Point, melt = 0.01, pitch = 0, roll = 0) {
    return this.ball(0, at, size, melt, pitch, roll, true)
  }
  /** A tapered rod between two joints. `flat` squeezes it from side to side. */
  rod(hold: Hold, a: Point, b: Point, ra: number, rb: number, melt = 0.03, flat = 1) {
    this.grow(a, ra)
    this.grow(b, rb)
    const [ax, ay, az] = a, bx = (b[0] - ax) / flat, by = b[1] - ay, bz = b[2] - az, long = bx * bx + by * by + bz * bz
    const t = (x: number, y: number, z: number) => Math.max(0, Math.min(1, (((x - ax) / flat) * bx + (y - ay) * by + (z - az) * bz) / long))
    this.solids.push({
      hold, melt, t,
      d(x, y, z) {
        const s = t(x, y, z), dx = (x - ax) / flat - bx * s, dy = y - ay - by * s, dz = z - az - bz * s
        return (Math.sqrt(dx * dx + dy * dy + dz * dz) - ra - (rb - ra) * s) * Math.min(1, flat)
      },
    })
    return this
  }
  /** One long limb along a curve: a horn, a tail or a tine. Each point carries its own thickness. */
  chain(hold: Hold, path: [...Point, number][], melt = 0.02, flat = 1) {
    const curve = new T.CatmullRomCurve3(path.map(([x, y, z]) => new T.Vector3(x / flat, y, z)), false, 'centripetal')
    const n = (path.length - 1) * (path.length > 12 ? 2 : 5), at = new Float64Array((n + 1) * 4), p = new T.Vector3()
    for (let i = 0; i <= n; i++) {
      const u = (i / n) * (path.length - 1), k = Math.min(path.length - 2, Math.floor(u))
      curve.getPoint(i / n, p).toArray(at, i * 4)
      at[i * 4 + 3] = path[k][3] + (path[k + 1][3] - path[k][3]) * (u - k)
    }
    for (const [x, y, z, r] of path) this.grow([x, y, z], r + melt * 0.6)
    let along = 0
    const d = (x: number, y: number, z: number) => {
      let least = 1e3
      for (let i = 0; i < n * 4; i += 4) {
        const ax = at[i], ay = at[i + 1], az = at[i + 2], bx = at[i + 4] - ax, by = at[i + 5] - ay, bz = at[i + 6] - az
        const px = x / flat - ax, py = y - ay, pz = z - az, s = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz || 1)))
        const e = Math.hypot(px - bx * s, py - by * s, pz - bz * s) - at[i + 3] - (at[i + 7] - at[i + 3]) * s
        if (e < least) {
          least = e
          along = (i / 4 + s) / n
        }
      }
      return least * Math.min(1, flat)
    }
    this.solids.push({ hold, melt, d, t: (x, y, z) => (d(x, y, z), along) })
    return this
  }
  /** A body, neck or head: oval sections strung along an axis, smooth from one to the next. */
  tube(holds: [along: number, bone: number][], axis: Axis, sections: Section[], melt = 0.05) {
    const first = sections[0][0], last = sections[sections.length - 1][0], n = 160
    const table = new Float64Array((n + 1) * 4)
    for (let i = 0; i <= n; i++) {
      const s = first + ((last - first) * i) / n
      let k = 1
      while (k < sections.length - 1 && sections[k][0] < s) k++
      const a = sections[Math.max(0, k - 2)], b = sections[k - 1], c = sections[k], d = sections[Math.min(sections.length - 1, k + 1)]
      const h = c[0] - b[0], u = (s - b[0]) / h
      for (let j = 0; j < 4; j++) {
        // Slopes that never overshoot, so a narrow waist stays inside its neighbours.
        const m = (c[j + 1] - b[j + 1]) / h
        const before = k > 1 ? (b[j + 1] - a[j + 1]) / (b[0] - a[0]) : m, after = k < sections.length - 1 ? (d[j + 1] - c[j + 1]) / (d[0] - c[0]) : m
        const s0 = before * m > 0 ? (2 * before * m) / (before + m) : 0, s1 = after * m > 0 ? (2 * after * m) / (after + m) : 0
        const u2 = u * u, u3 = u2 * u
        table[i * 4 + j] = (2 * u3 - 3 * u2 + 1) * b[j + 1] + (u3 - 2 * u2 + u) * h * s0 + (3 * u2 - 2 * u3) * c[j + 1] + (u3 - u2) * h * s1
      }
    }
    for (const [s, m, w, up, down] of sections) this.grow(axis.at(0, m, s), Math.max(w, up, down))
    const at = [0, 0, 0, 0]
    const d = (x: number, y: number, z: number) => {
      const s = axis.along(y, z), over = Math.max(first - s, s - last, 0)
      const f = Math.max(0, Math.min(n - 1e-6, ((s - first) / (last - first)) * n)), i = Math.floor(f) * 4, u = f - Math.floor(f)
      for (let j = 0; j < 4; j++) at[j] = table[i + j] + (table[i + 4 + j] - table[i + j]) * u
      const h = axis.above(y, z) - at[0], a = x / at[1], b = h / (h > 0 ? at[2] : at[3])
      const across = (Math.sqrt(a * a + b * b) - 1) * Math.min(at[1], at[2], at[3])
      return over ? Math.hypot(Math.max(0, across), over) : across
    }
    this.solids.push({ hold: { at: holds, axis }, melt, d })
    return this
  }

  private field(x: number, y: number, z: number, solids = this.near) {
    let d = 1e3
    const side = Math.abs(x)
    for (const s of solids) {
      const e = s.d(side, y, z)
      d = s.carve ? -melt(-d, e, s.melt) : melt(d, e, s.melt)
    }
    return d
  }

  /** Draws the skin with a net of `cell` metres, paints it and notes how its hair grows. */
  skin(out: Skin, cell: number, paint: (p: T.Vector3, n: T.Vector3, paint: Paint) => void, { form = 0, mirror = (bone: number) => bone, blend = 0.02 } = {}) {
    const pad = cell * 2.5
    const line = (low: number, high: number, step = cell) => {
      const at = [low]
      while (at[at.length - 1] < high) at.push(at[at.length - 1] + step)
      return Float64Array.from(at)
    }
    // Mirror the sideways lattice about the middle.
    const half = line(cell * 0.42, Math.max(this.high.x, 0.02) + pad, cell * 0.84), xs = new Float64Array(half.length * 2)
    half.forEach((x, i) => {
      xs[half.length + i] = x
      xs[half.length - 1 - i] = -x
    })
    const ys = line(this.low.y - pad, this.high.y + pad), zs = line(this.low.z - pad, this.high.z + pad)
    const nx = xs.length, ny = ys.length, nz = zs.length, id = (i: number, j: number, k: number) => (k * ny + j) * nx + i
    const value = new Float32Array(nx * ny * nz).fill(NaN), cells = new Int32Array(nx * ny * nz).fill(-1)
    const block = 8, points: T.Vector3[] = [], lists: Solid[][] = [], around: Solid[][] = [], seenIn: number[] = []
    const p = new T.Vector3(), n = new T.Vector3()
    const e = cell * 0.18
    const slope = (x: number, y: number, z: number, out: T.Vector3) => {
      // Four samples at the corners of a tetrahedron.
      const a = this.field(x + e, y - e, z - e), b = this.field(x - e, y - e, z + e), c = this.field(x - e, y + e, z - e), d = this.field(x + e, y + e, z + e)
      return out.set(a - b - c + d, c + d - a - b, b + d - a - c).multiplyScalar(1 / (4 * e))
    }
    const settle = (at: T.Vector3, most: number, times = 1) => {
      for (let i = 0; i < times; i++) {
        const d = this.field(at.x, at.y, at.z), steep = Math.max(0.04, slope(at.x, at.y, at.z, n).lengthSq())
        at.addScaledVector(n, -Math.max(-most, Math.min(most, d / steep)))
      }
    }
    for (let bk = 0; bk < nz - 1; bk += block) for (let bj = 0; bj < ny - 1; bj += block) for (let bi = 0; bi < nx - 1; bi += block) {
      const ek = Math.min(nz - 1, bk + block), ej = Math.min(ny - 1, bj + block), ei = Math.min(nx - 1, bi + block)
      const x = (xs[bi] + xs[ei]) / 2, y = (ys[bj] + ys[ej]) / 2, z = (zs[bk] + zs[ek]) / 2
      const reach = Math.hypot(xs[ei] - x, ys[ej] - y, zs[ek] - z) + cell
      let least = Infinity
      const gaps = this.solids.map((s) => {
        const d = s.d(Math.abs(x), y, z)
        if (!s.carve) least = Math.min(least, d)
        return d
      })
      if (least > reach + 0.05) continue
      const list = this.solids.filter((s, i) => (s.carve ? gaps[i] < reach + s.melt : gaps[i] < least + 2 * reach + s.melt + 0.03))
      this.near = list
      if (Math.abs(this.field(x, y, z)) > reach + 0.02) continue
      const seen = lists.push(list) - 1
      around.push(this.solids.filter((s, i) => !s.carve && gaps[i] < reach + 0.2))
      for (let k = bk; k < ek; k++) for (let j = bj; j < ej; j++) for (let i = bi; i < ei; i++) {
        let inside = 0, crossings = 0
        p.set(0, 0, 0)
        for (let c = 0; c < 8; c++) {
          const a = i + (c & 1), b = j + ((c >> 1) & 1), d = k + (c >> 2), at = id(a, b, d)
          if (Number.isNaN(value[at])) value[at] = this.field(xs[a], ys[b], zs[d])
          if (value[at] < 0) inside++
        }
        if (!inside || inside === 8) continue
        for (let c = 0; c < 8; c++) for (let axis = 0; axis < 3; axis++) {
          if ((c >> axis) & 1) continue
          const o = c | (1 << axis), u = value[id(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))], v = value[id(i + (o & 1), j + ((o >> 1) & 1), k + (o >> 2))]
          if (u < 0 === v < 0) continue
          const f = u / (u - v)
          crossings++
          p.x += xs[i + (c & 1)] + (axis === 0 ? f * (xs[i + 1] - xs[i]) : 0)
          p.y += ys[j + ((c >> 1) & 1)] + (axis === 1 ? f * (ys[j + 1] - ys[j]) : 0)
          p.z += zs[k + (c >> 2)] + (axis === 2 ? f * (zs[k + 1] - zs[k]) : 0)
        }
        p.multiplyScalar(1 / crossings)
        settle(p, cell * 0.35)
        cells[id(i, j, k)] = points.push(p.clone()) - 1
        seenIn.push(seen)
      }
    }
    // A square of skin round every edge of the net that passes through the surface.
    const faces: number[] = [], quads: number[] = []
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const at = value[id(i, j, k)]
      if (Number.isNaN(at)) continue
      for (let axis = 0; axis < 3; axis++) {
        const other = value[id(i + +(axis === 0), j + +(axis === 1), k + +(axis === 2))]
        if (Number.isNaN(other) || at < 0 === other < 0) continue
        const q = [0, 1, 2, 3].map((c) => {
          const u = c === 1 || c === 2 ? 1 : 0, v = c > 1 ? 1 : 0
          return cells[axis === 0 ? id(i, j - u, k - v) : axis === 1 ? id(i - v, j, k - u) : id(i - u, j - v, k)]
        })
        if (q.some((c) => c < 0)) continue
        if (at > 0) q.reverse()
        quads.push(...q)
      }
    }
    // Even the net out a little so hair and light fall on it evenly.
    const sum = points.map(() => new T.Vector3()), links = new Uint16Array(points.length)
    for (let pass = 0; pass < 2; pass++) {
      for (const s of sum) s.set(0, 0, 0)
      links.fill(0)
      for (let i = 0; i < quads.length; i += 4) for (let c = 0; c < 4; c++) {
        const a = quads[i + c], b = quads[i + ((c + 1) & 3)]
        sum[a].add(points[b])
        sum[b].add(points[a])
        links[a]++
        links[b]++
      }
      points.forEach((at, i) => {
        if (!links[i]) return
        this.near = lists[seenIn[i]]
        at.lerp(sum[i].multiplyScalar(1 / links[i]), 0.5)
        settle(at, cell * 0.4, 1 + pass)
      })
    }
    for (let i = 0; i < quads.length; i += 4) {
      const a = quads[i], b = quads[i + 1], c = quads[i + 2], d = quads[i + 3]
      if (points[a].distanceToSquared(points[c]) < points[b].distanceToSquared(points[d])) faces.push(a, b, c, a, c, d)
      else faces.push(b, c, d, b, d, a)
    }

    const base = out.count
    const share = new Float64Array(32), joints = [0, 0, 0, 0], weights = [0, 0, 0, 0]
    const look: Paint = { color: new T.Color(), fur: 0, frost: 0, density: 1, gloss: 0, lay: new T.Vector3() }
    points.forEach((at, i) => {
      this.near = lists[seenIn[i]]
      slope(at.x, at.y, at.z, n).normalize()
      // How open the skin is to the light a finger, a hand and a forearm out.
      let shade = 1
      const over = around[seenIn[i]]
      for (const far of [0.03, 0.09, 0.22]) shade *= 1 - 0.45 * Math.max(0, 1 - Math.max(0, this.field(at.x + n.x * far, at.y + n.y * far, at.z + n.z * far, over)) / far)
      const d = this.field(at.x, at.y, at.z), side = Math.abs(at.x)
      share.fill(0)
      for (const s of this.near) {
        if (s.carve) continue
        const w = Math.exp(-Math.max(0, s.d(side, at.y, at.z) - d) / blend)
        if (w < 0.01) continue
        const { hold } = s
        let a: number, b: number, t = 0
        if (typeof hold === 'number') a = b = hold
        else if (Array.isArray(hold)) {
          ;[a, b] = hold
          t = s.t!(side, at.y, at.z)
        } else {
          const along = hold.axis.along(at.y, at.z)
          let k = 0
          while (k < hold.at.length - 2 && along > hold.at[k + 1][0]) k++
          const from = hold.at[k], to = hold.at[Math.min(k + 1, hold.at.length - 1)]
          a = from[1]
          b = to[1]
          t = a === b ? 0 : smooth(from[0], to[0], along)
        }
        share[at.x < 0 ? mirror(a) : a] += w * (1 - t)
        share[at.x < 0 ? mirror(b) : b] += w * t
      }
      let total = 0
      for (let k = 0; k < 4; k++) {
        let most = 0
        for (let b = 1; b < share.length; b++) if (share[b] > share[most]) most = b
        joints[k] = most
        total += weights[k] = share[most]
        share[most] = 0
      }
      for (let k = 0; k < 4; k++) weights[k] /= total
      look.color.set(0xffffff)
      look.fur = look.gloss = look.frost = 0
      look.density = 1
      look.lay.set(0, -0.62, -0.78)
      paint(at, n, look)
      out.vertex(at, n, look.color, shade, look.gloss, 0, form, joints, weights)
      look.lay.normalize()
      out.coat.push(look.fur, look.density, look.frost, look.lay.x, look.lay.y, look.lay.z)
    })
    for (const f of faces) out.index.push(base + f)
    return out
  }
}

/** Grows `hair` thin tapered blades over a finished skin. Each lies down along the coat. */
export function comb(mesh: Mesh, hair: number): Mesh {
  const { position: p, normal: nn, color: cc, coat, index, skin } = mesh, faces = skin / 3, first = p.length / 3
  const rng = random(1562), a = new T.Vector3(), b = new T.Vector3(), cost = new Float64Array(faces), long = (v: number) => (coat[v * 8] + coat[v * 8 + 1] * 256) / 1e4
  let total = 0
  for (let f = 0; f < faces; f++) {
    const i = index[f * 3], j = index[f * 3 + 1], k = index[f * 3 + 2]
    a.set(p[j * 3] - p[i * 3], p[j * 3 + 1] - p[i * 3 + 1], p[j * 3 + 2] - p[i * 3 + 2])
    const area = a.cross(b.set(p[k * 3] - p[i * 3], p[k * 3 + 1] - p[i * 3 + 1], p[k * 3 + 2] - p[i * 3 + 2])).length() / 2
    const h = (long(i) + long(j) + long(k)) / 3, thick = (coat[i * 8 + 2] + coat[j * 8 + 2] + coat[k * 8 + 2]) / 300
    // Short hair covers less, so it takes more of it.
    total += cost[f] = h > 0.002 ? (area * thick) / Math.max(0.012, h) ** 0.8 : 0
  }
  const count = first + hair * 3, grown = {} as Mesh
  for (const [key, each] of Object.entries(sizes) as [keyof typeof sizes, number][]) {
    if (key === 'coat') continue
    const next = new (mesh[key].constructor as new (n: number) => Float32Array<ArrayBuffer>)(count * each)
    next.set(mesh[key])
    Object.assign(grown, { [key]: next })
  }
  const n = new T.Vector3(), root = new T.Vector3(), tip = new T.Vector3(), wide = new T.Vector3(), lay = new T.Vector3()
  const order = new Uint32Array(index.length + hair * 3)
  order.set(index)
  let at = first, end = index.length, owed = 0
  const put = (q: T.Vector3, from: number, r: number, g: number, bl: number, shade: number, flex: number, rank: number) => {
    q.toArray(grown.position, at * 3)
    grown.normal[at * 4] = n.x * 127
    grown.normal[at * 4 + 1] = n.y * 127
    grown.normal[at * 4 + 2] = n.z * 127
    grown.color[at * 4] = tone(r)
    grown.color[at * 4 + 1] = tone(g)
    grown.color[at * 4 + 2] = tone(bl)
    grown.color[at * 4 + 3] = Math.min(255, shade)
    grown.surface[at * 4 + 1] = flex * 255
    grown.surface[at * 4 + 2] = mesh.surface[from * 4 + 2]
    grown.surface[at * 4 + 3] = rank
    for (let k = 0; k < 4; k++) {
      grown.joints[at * 4 + k] = mesh.joints[from * 4 + k]
      grown.weights[at * 4 + k] = mesh.weights[from * 4 + k]
    }
    order[end++] = at++
  }
  for (let f = 0; f < faces; f++) {
    owed += (cost[f] / total) * hair
    for (; owed > 0 && at < count; owed--) {
      let u = rng(), w = rng()
      if (u + w > 1) [u, w] = [1 - u, 1 - w]
      const share = [1 - u - w, u, w]
      root.set(0, 0, 0)
      n.set(0, 0, 0)
      lay.set(0, 0, 0)
      let r = 0, g = 0, bl = 0, shade = 0, h = 0, frost = 0
      for (let k = 0; k < 3; k++) {
        const s = share[k], i = index[f * 3 + k]
        root.x += p[i * 3] * s
        root.y += p[i * 3 + 1] * s
        root.z += p[i * 3 + 2] * s
        n.x += nn[i * 4] * s
        n.y += nn[i * 4 + 1] * s
        n.z += nn[i * 4 + 2] * s
        lay.x += (coat[i * 8 + 4] - 128) * s
        lay.y += (coat[i * 8 + 5] - 128) * s
        lay.z += (coat[i * 8 + 6] - 128) * s
        r += (cc[i * 4] / 255) ** 2 * s
        g += (cc[i * 4 + 1] / 255) ** 2 * s
        bl += (cc[i * 4 + 2] / 255) ** 2 * s
        shade += cc[i * 4 + 3] * s
        frost += (coat[i * 8 + 3] / 255) * s
        h += long(i) * s
      }
      n.normalize()
      lay.multiplyScalar(1 / 127)
      const from = index[f * 3 + share.indexOf(Math.max(...share))], rank = 1 + Math.floor(rng() * 254)
      // Hairs gather in loose locks that part and cross.
      const lock = Math.sin(root.x * 61 + root.y * 47) * Math.sin(root.z * 53 - root.y * 38), guard = rng() < 0.3
      h *= (0.55 + 0.6 * rng() + 0.2 * lock) * (guard ? 1.3 : 1)
      lay.x += (rng() - 0.5) * 0.5 + lock * 0.25
      lay.y += (rng() - 0.5) * 0.4
      lay.z += (rng() - 0.5) * 0.4
      lay.addScaledVector(n, -lay.dot(n)).normalize()
      wide.crossVectors(n, lay).normalize().multiplyScalar(Math.min(0.0016, 0.0004 + h * (guard ? 0.012 : 0.026)))
      const bright = 0.8 + 0.38 * rng() + 0.14 * lock, lift = 0.16 + rng() * 0.3, pale = frost * (guard ? 0.5 + 0.5 * rng() : 0.35 * rng())
      put(tip.copy(root).add(wide), from, r * bright * 0.88, g * bright * 0.88, bl * bright * 0.88, shade * 0.94, 0, rank)
      put(tip.copy(root).sub(wide), from, r * bright * 0.88, g * bright * 0.88, bl * bright * 0.88, shade * 0.94, 0, rank)
      const lit = bright * 1.18
      tip.copy(root).addScaledVector(lay, h * 0.93).addScaledVector(n, h * lift)
      put(tip, from, r * lit + (0.62 - r * lit) * pale, g * lit + (0.5 - g * lit) * pale, bl * lit + (0.35 - bl * lit) * pale, shade * 1.1, Math.min(1, h * 9), rank)
    }
  }
  return { ...grown, coat, index: order.subarray(0, end) as Uint32Array<ArrayBuffer>, skin }
}
