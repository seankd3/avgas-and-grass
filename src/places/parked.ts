import * as T from 'three'
import { random } from '../land'
import { turned } from './hardware'
import { loft, rounded, type Spot } from './loft'
import { finish as f } from './materials'
import { balloon } from './vehicles'
import { black, iron, sides, Yard, type Parts } from './yard'

// Other people's airplanes, tied down. Each stands at the origin on its main wheels, nose along +X.

/** Where the fuselage is this long from the wheels: its foot, its top, its width and how round its corners are. */
type Ring = readonly [number, number, number, number, number]
type Row = readonly [out: number, lead: number, trail: number]
type Shape = {
  hull: Ring[]
  cowl: Ring[]
  cabin: Ring[]
  /** Leading edge, height, chord at the root and the tip, half span, thickness and the rise of the tip. */
  wing: { lead: number; high: number; chord: number; tip: number; span: number; thick: number; rise: number; square: number }
  fin: Row[]
  rudder: Row[]
  stabilizer: Row[]
  tail: { at: number; high: number }
  /** Height of the tail wheel with the hull level. None on a nosewheel airplane. */
  sits: number
  prop: number
}

const cub: Shape = {
  hull: [[-4.75, 1.33, 1.5, 0.05, 0.02], [-4, 1.25, 1.57, 0.2, 0.07], [-2.9, 1.13, 1.67, 0.42, 0.12], [-1.7, 1.01, 1.8, 0.62, 0.15], [-0.98, 0.955, 1.92, 0.71, 0.16],
    [-0.94, 0.95, 1.43, 0.72, 0.09], [0.2, 0.92, 1.42, 0.74, 0.09], [0.95, 0.93, 1.42, 0.74, 0.1], [1.2, 0.96, 1.46, 0.73, 0.15]],
  cowl: [[1.205, 0.965, 1.462, 0.735, 0.16], [1.6, 0.98, 1.45, 0.72, 0.19], [1.86, 1.02, 1.4, 0.64, 0.19], [2.0, 1.07, 1.34, 0.5, 0.13], [2.04, 1.11, 1.3, 0.36, 0.09]],
  cabin: [[-0.96, 1.36, 1.93, 0.69, 0.07], [0.05, 1.37, 1.96, 0.71, 0.05], [0.62, 1.37, 1.96, 0.71, 0.05], [1.14, 1.37, 1.47, 0.68, 0.04]],
  wing: { lead: 0.78, high: 1.99, chord: 1.6, tip: 1.6, span: 5.35, thick: 0.13, rise: 0.09, square: 0.86 },
  fin: [[0, -3.95, -4.78], [0.2, -4.1, -4.78], [0.6, -4.42, -4.79], [0.78, -4.62, -4.8]],
  rudder: [[-0.16, -4.81, -5.05], [0, -4.81, -5.22], [0.3, -4.81, -5.34], [0.62, -4.81, -5.24], [0.78, -4.81, -5.06], [0.83, -4.83, -4.94]],
  stabilizer: [[0.08, -3.86, -4.86], [0.7, -4.0, -4.98], [1.15, -4.18, -4.97], [1.38, -4.36, -4.86], [1.44, -4.5, -4.72]],
  tail: { at: -4.95, high: 1.5 },
  sits: 1.0,
  prop: 0.95,
}
const wagon: Shape = {
  hull: [[-5.3, 1.5, 1.72, 0.06, 0.02], [-4.4, 1.36, 1.8, 0.24, 0.09], [-3.2, 1.17, 1.87, 0.52, 0.17], [-2.1, 1.0, 1.95, 0.8, 0.22], [-1.42, 0.92, 2.06, 0.99, 0.24],
    [-1.38, 0.915, 1.57, 1.0, 0.18], [-0.4, 0.87, 1.55, 1.1, 0.17], [0.8, 0.87, 1.5, 1.1, 0.17], [1.26, 0.9, 1.5, 1.06, 0.2]],
  cowl: [[1.265, 0.905, 1.502, 1.065, 0.2], [1.75, 0.92, 1.48, 1.03, 0.24], [2.15, 0.97, 1.42, 0.92, 0.22], [2.36, 1.02, 1.36, 0.74, 0.17], [2.41, 1.07, 1.31, 0.56, 0.12]],
  cabin: [[-1.4, 1.5, 2.06, 0.92, 0.13], [-0.55, 1.48, 2.13, 1.0, 0.09], [0.45, 1.44, 2.13, 1.02, 0.08], [1.2, 1.42, 1.53, 0.98, 0.05]],
  wing: { lead: 0.72, high: 2.17, chord: 1.63, tip: 1.12, span: 5.48, thick: 0.15, rise: 0.17, square: 0.95 },
  fin: [[-0.05, -3.5, -5.04], [0.14, -4.0, -5.05], [0.3, -4.28, -5.1], [0.9, -4.7, -5.22], [1.08, -4.86, -5.26]],
  rudder: [[-0.28, -5.08, -5.42], [0, -5.08, -5.52], [0.9, -5.25, -5.6], [1.06, -5.29, -5.61], [1.12, -5.34, -5.56]],
  stabilizer: [[0.1, -4.18, -5.18], [1.5, -4.4, -5.1], [1.68, -4.5, -5.08], [1.74, -4.62, -5.0]],
  tail: { at: -5.2, high: 1.78 },
  sits: 0.86,
  prop: 1.02,
}

type Design = { shape: Shape; paint: number; under?: number; stripe: number; number: string; nose?: boolean; floats?: boolean; tundra?: number; covers?: number; alloy?: boolean }
const designs = {
  yellow: { shape: cub, paint: 0xd6a02c, stripe: 0x222126, number: 'N1247P', tundra: 0.39 },
  white: { shape: cub, paint: 0xddd8c8, stripe: 0x9a2f24, number: 'N83L', tundra: 0.44, covers: 0x9a5a34 },
  wagon: { shape: wagon, paint: 0xdedbd0, stripe: 0x27496b, number: 'N2705F', tundra: 0.36 },
  tan: { shape: wagon, paint: 0xcfc3a4, stripe: 0x6a3a22, number: 'N9361G', nose: true, tundra: 0.33 },
  bare: { shape: wagon, paint: 0xb3b6b2, stripe: 0x35604a, number: 'N54H', tundra: 0.36, alloy: true, covers: 0x3d5f7c },
  floats: { shape: wagon, paint: 0xe3dfd2, stripe: 0xa03a22, number: 'N7718K', floats: true },
} satisfies Record<string, Design>
export type PlaneKind = keyof typeof designs
/** One airplane at its tiedown, in the frame of its yard. */
export type Parked = { kind: PlaneKind; x: number; y: number; z: number; turn: number }

const between = (rings: readonly Ring[], u: number): Ring => {
  let i = 1
  while (i < rings.length - 1 && rings[i][0] < u) i++
  const a = rings[i - 1], b = rings[i], t = Math.max(0, Math.min(1, (u - a[0]) / (b[0] - a[0])))
  return a.map((n, k) => n + (b[k] - n) * t) as unknown as Ring
}
const ring = ([u, foot, top, w, r]: Ring) => rounded(w, top - foot, r).map(([s, v]): Spot => [u, (foot + top) / 2 + v, s])
/** A thin surface with a round nose, drawn row by row from its root. */
const surface = (rows: readonly Row[], thick: number, at: (u: number, out: number, off: number) => Spot) =>
  loft(rows.map(([out, lead, trail], i) => {
    const t = thick * (i === rows.length - 1 ? 0.3 : 1), long = trail - lead
    return ([[0, 0], [0.03, 0.45], [0.16, 0.95], [0.4, 1], [0.75, 0.6], [1, 0.1], [1, -0.1], [0.75, -0.6], [0.4, -1], [0.16, -0.95], [0.03, -0.45]] as const)
      .map(([c, h]) => at(lead + c * long, out, h * t / 2))
  }))

const foil = [[0, 0], [0.015, 0.3], [0.06, 0.58], [0.16, 0.88], [0.3, 1], [0.5, 0.88], [0.75, 0.46], [1, 0.03], [1, -0.03], [0.7, -0.14], [0.4, -0.25], [0.12, -0.3], [0.02, -0.18]] as const
function wingAt({ lead, high, chord, tip, span, thick, rise, square }: Shape['wing'], k: number, t: number, grow = 0) {
  const taper = Math.max(0, (t - 0.46) / 0.54), c = chord + (tip - chord) * taper
  const round = t > square ? Math.sqrt(Math.max(0.03, 1 - ((t - square) / (1.003 - square)) ** 2)) : 1, front = lead - (chord - tip) * 0.28 * taper
  return foil.map(([a, h]): Spot => [front - c * (0.4 + (a - 0.4) * (0.45 + 0.55 * round)) + (a < 0.4 ? grow : -grow), high + rise * t + h * thick * round * (0.8 + 0.2 * c / chord) + Math.sign(h) * grow, k * t * span])
}
/** Height of the upper skin over the wing. */
const above = (wing: Shape['wing'], k: number, t: number, share: number) => {
  const row = wingAt(wing, k, t).slice(0, 8), x = row[0][0] + (row[7][0] - row[0][0]) * share
  const i = Math.max(1, row.findIndex(p => p[0] <= x)), [a, b] = [row[i - 1], row[i]], s = (x - a[0]) / (b[0] - a[0] || 1)
  return [x, a[1] + (b[1] - a[1]) * s, a[2]] as Spot
}

// Strokes of a sign painter's plain letters, on a cell 4 wide and 6 high.
const strokes: Record<string, string> = {
  N: '0006 0640 4046', 0: '0006 0646 4640 4000', 1: '2026 2615', 2: '0040 0003 0343 4346 4606', 3: '0040 4046 4606 1343', 4: '3036 3602 0242', 5: '0040 4043 4303 0306 0646',
  6: '0006 0646 0040 4043 4303', 7: '0646 4610', 8: '0006 0646 4640 4000 0343', 9: '4046 4606 0603 0343', F: '0006 0646 0333', G: '4606 0600 0040 4043 4323', H: '0006 4046 0343', K: '0006 0246 1340', L: '0006 0040', P: '0006 0646 4643 4303',
}

function float(y: Parts, n: Parts, paint: number, stripe: number, k: number) {
  const z = k * 1.24, hull = [[-3.6, 0.28, 0.5, 0.1], [-2.7, 0.12, 0.55, 0.42], [-1.4, 0.0, 0.6, 0.66], [0.04, -0.12, 0.62, 0.74], [0.05, -0.24, 0.62, 0.74], [1.5, -0.24, 0.62, 0.72], [2.5, -0.1, 0.6, 0.56], [3.1, 0.18, 0.55, 0.26], [3.3, 0.36, 0.5, 0.08]]
  y.shape(paint, loft(hull.map(([u, foot, top, w]): Spot[] => [[u, foot, z], [u, foot + 0.17, z + w / 2], [u, top - 0.08, z + w / 2], [u, top, z + w * 0.3], [u, top, z - w * 0.3], [u, top - 0.08, z - w / 2], [u, foot + 0.17, z - w / 2]])), 0, 0, 0, f.alloy)
  y.shape(stripe, loft(([[-2.7, 0.42], [0, 0.746], [1.5, 0.726], [2.5, 0.566]] as const).map(([u, w]): Spot[] => [[u, 0.36, z - w / 2], [u, 0.47, z - w / 2], [u, 0.47, z + w / 2], [u, 0.36, z + w / 2]])), 0, 0, 0, f.body)
  for (const [u, top] of [[1.05, 0.92], [-0.95, 0.94]]) {
    y.rod(paint, [u, 0.6, z], [u - 0.05, top, k * 0.46], 0.032, 0.032, 8, f.body)
    n.rod(paint, [u, 0.6, z], [u - 0.05, top, -k * 0.4], 0.011, 0.011, 5, f.chrome)
    n.rod(paint, [u, 0.62, z], [u - (u > 0 ? 0.95 : -0.95), top, k * 0.46], 0.024, 0.024, 7, f.body)
    if (k > 0) y.rod(paint, [u, 0.6, -1.24], [u, 0.6, 1.24], 0.045, 0.045, 8, f.body)
  }
  n.shape(0x33383b, loft([[-3.62, 0.5], [-3.7, 0.5], [-3.95, 0.4]].map(([u, h]): Spot[] => [[u, 0.02, z - 0.012], [u, h, z - 0.012], [u, h, z + 0.012], [u, 0.02, z + 0.012]])), 0, 0, 0, f.body)
  for (const u of [-1.9, 1.9]) n.rod(iron, [u, 0.6, z - 0.1], [u, 0.68, z + 0.1], 0.02, 0.02, 6, f.paint)
}

function assemble(y: Parts, n: Parts, { shape, paint, stripe, number, nose = false, floats = false, tundra = 0.36, covers, alloy = false }: Design) {
  const { hull, cowl, cabin, wing, tail } = shape, skin = alloy ? f.alloy : f.body, frame = 0x26282a, whole = [...hull, ...cowl.slice(1)]
  y.shape(paint, loft(hull.map(ring)), 0, 0, 0, skin)
  y.shape(alloy ? stripe : paint, loft(cowl.map(ring)), 0, 0, 0, f.body)
  y.shape(0x485457, loft(cabin.map(ring)), 0, 0, 0, f.glass)
  const [c0, c1, c2, c3] = cabin, wide = c1[3] / 2 + 0.006
  // The cowl stands a finger proud of the firewall. Air goes in either side of the shaft.
  n.shape(frame, loft([0, 0.012].map(d => ring([cowl[0][0] - 0.004 + d, cowl[0][1] - 0.004, cowl[0][2] + 0.004, cowl[0][3] + 0.008, cowl[0][4]]))), 0, 0, 0)
  const front = cowl.at(-1)!, shaft = (front[1] + front[2]) / 2
  for (const k of sides) {
    const inlet = cowl.at(-2)!
    y.shape(0x0e0f10, loft([0, 0.02].map(d => rounded(0.15, 0.13, 0.05).map(([s, v]): Spot => [(inlet[0] + front[0]) / 2 + 0.012 + d, shaft + 0.03 + v, k * (front[3] / 2 + 0.005) + s]))), 0, 0, 0)
    // Posts between the panes, and the frame round the windscreen.
    const post = (a: Spot, b: Spot, r: number) => y.rod(paint, a, b, r, r, 6, skin)
    const up = c1[2] - 0.02
    post([c2[0] - 0.04, 1.4, k * wide], [c2[0], up, k * wide], 0.024)
    post([c0[0] + 0.04, 1.4, k * (c0[3] / 2 + 0.008)], [c0[0] + 0.05, c0[2] - 0.06, k * (c0[3] / 2 - 0.008)], 0.04)
    post([c1[0] + (shape === cub ? -0.36 : 0.02), 1.4, k * wide], [c1[0] + (shape === cub ? -0.36 : 0.02), up, k * wide], 0.022)
    post([c2[0], up, k * (wide - 0.05)], [c3[0], c3[1] + 0.09, k * (c3[3] / 2 - 0.02)], 0.022)
    n.rod(paint, [c0[0], c0[2] - 0.05, k * (c0[3] / 2 - 0.02)], [c2[0], up, k * (wide - 0.03)], 0.03, 0.03, 6, skin)
    // Door, latch, hinge line and the paint line along the side.
    const door = shape === cub ? [-0.42, 0.55] : [-0.5, 0.52], out = (u: number, v: number) => {
      const [, foot, top, w, r] = between(whole, u), d = Math.max(0, r - Math.min(v - foot, top - v))
      return k * (w / 2 - r + Math.sqrt(Math.max(0, r * r - d * d)))
    }
    for (const u of door) for (let i = 0; i < 4; i++) {
      const v0 = 1.02 + i * 0.1, v1 = v0 + 0.1
      n.rod(frame, [u, v0, out(u, v0)], [u, v1, out(u, v1)], 0.005, 0.005, 4)
    }
    n.rod(frame, [door[0], 1.02, out(door[0], 1.02)], [door[1], 1.02, out(door[1], 1.02)], 0.005, 0.005, 4)
    n.rod(0xb9bab5, [door[0] + 0.1, 1.33, out(door[0], 1.33) + k * 0.012], [door[0] + 0.24, 1.33, out(door[0], 1.33) + k * 0.012], 0.011, 0.011, 6, f.chrome)
    const line = shape === cub ? [[-4.6, 1.41], [-2.9, 1.36], [-1.0, 1.29], [0.2, 1.25], [1.2, 1.22], [1.85, 1.2]] : [[-5.1, 1.64], [-3.2, 1.53], [-1.4, 1.4], [0, 1.3], [1.26, 1.24], [2.3, 1.2]]
    const runs = line.slice(1).flatMap(([u, v], i) => [0, 0.5].map(t => [line[i][0] + (u - line[i][0]) * t, line[i][1] + (v - line[i][1]) * t])).concat([line.at(-1)!])
    for (const [low, high, color] of [[-0.05, 0.045, stripe], [-0.085, -0.066, stripe]] as const) y.shape(color, loft(runs.map(([u, v], i): Spot[] => {
      const thin = Math.min(1, 0.35 + i * 0.16), a = v + low * thin, b = v + high * thin
      return [[u, a, out(u, a)], [u, b, out(u, b)], [u, b, out(u, b) + k * 0.007], [u, a, out(u, a) + k * 0.007]]
    })), 0, 0, 0, f.body)
    // Number on the side, forward to aft on the left and the other way about on the right.
    const size = 0.05, long = number.length * 5 * size, middle = shape === cub ? -2.35 : -2.95
    ;[...number].forEach((c, i) => {
      for (const s of strokes[c].split(' ')) {
        const [a, b, d, e] = [...s].map(Number), at = (p: number, q: number): Spot => {
          const u = middle - k * (long / 2 - (i * 5 + p) * size) * -1, v = (shape === cub ? 1.16 : 1.17) + (middle - u) * (shape === cub ? 0.09 : 0.14) + q * size * 0.75
          return [u, v, out(u, v) + k * 0.004]
        }
        n.rod(stripe, at(a, b), at(d, e), 0.012, 0.012, 4, f.body)
      }
    })
  }
  // Wings, with a line where each flap and aileron hangs.
  for (const k of sides) {
    const stations = [0, 0.25, 0.46, 0.7, wing.square, ...[0.4, 0.7, 0.88, 1].map(t => wing.square + (1 - wing.square) * t)]
    y.shape(paint, loft(stations.map(t => wingAt(wing, k, t))), 0, 0, 0, skin)
    y.shape(stripe, loft([0.9, 0.905].map((t, i) => wingAt(wing, k, t + i * 0.035, 0.004))), 0, 0, 0, f.body)
    const seam = (a: [number, number], b: [number, number], r = 0.006) => n.rod(frame, above(wing, k, ...a), above(wing, k, ...b), r, r, 4)
    seam([0.09, 0.73], [0.46, 0.73])
    seam([0.46, 0.73], [0.93 * wing.square, 0.74])
    for (const t of [0.09, 0.46, 0.93 * wing.square]) seam([t, 0.74], [t, 0.99])
    const cap = above(wing, k, 0.13, 0.3)
    n.rod(0xb23a2c, cap, [cap[0], cap[1] + 0.015, cap[2]], 0.05, 0.05, 12, f.body)
    // Lift struts, streamlined and drawn in where they join.
    const lift = (from: Spot, to: Spot, long: number) => y.shape(paint, loft([0, 0.06, 0.94, 1].map((t, i) => rounded(long * (i % 3 ? 1 : 0.55), 0.034, 0.016)
      .map(([a, b]): Spot => [from[0] + (to[0] - from[0]) * t + a, from[1] + (to[1] - from[1]) * t + b, from[2] + (to[2] - from[2]) * t]))), 0, 0, 0, skin)
    const under = (t: number, share: number): Spot => {
      const p = above(wing, k, t, share)
      return [p[0], p[1] - wing.thick * 1.12, p[2]]
    }
    if (shape === cub) {
      lift([0.5, 0.99, k * 0.36], under(0.55, 0.22), 0.075)
      lift([-0.36, 0.99, k * 0.36], under(0.55, 0.66), 0.06)
      const a = under(0.29, 0.22), b = under(0.29, 0.66)
      n.rod(paint, a, [0.44, 1.5, k * 1.65], 0.01, 0.01, 6, skin)
      n.rod(paint, b, [-0.4, 1.5, k * 1.65], 0.01, 0.01, 6, skin)
    } else lift([0.28, 1.0, k * 0.52], under(0.47, 0.28), 0.1)
    // Navigation lamp at the tip.
    n.shape(k < 0 ? 0xa82a1c : 0x2a7a48, new T.SphereGeometry(0.035, 8, 6), wingAt(wing, k, 0.99)[0][0] - 0.06, wing.high + wing.rise + 0.01, k * (wing.span + 0.005), f.body)
    if (!floats) {
      const [head, , out] = under(0.52, 0.25), eye = under(0.52, 0.25)[1], ground = k * (Math.abs(out) + 0.35), sag = shape.sits && !nose ? head * shape.sits / -tail.at : 0
      n.rod(0xb9a274, [head, eye, out], [head + 0.12, 0.02 - sag, ground], 0.011, 0.011, 5, f.cloth)
      n.rod(iron, [head + 0.12, -0.06 - sag, ground], [head + 0.12, 0.05 - sag, ground], 0.035, 0.03, 8, f.rust)
    }
    y.shape(paint, surface(shape.stabilizer, 0.075, (u, out, off) => [u, tail.high + off, k * out]), 0, 0, 0, skin)
    n.rod(frame, [shape.stabilizer[0][2] * 0.4 + shape.stabilizer[0][1] * 0.6, tail.high + 0.035, k * 0.1], [shape.stabilizer.at(-2)![2] * 0.4 + shape.stabilizer.at(-2)![1] * 0.6, tail.high + 0.034, k * shape.stabilizer.at(-2)![0]], 0.006, 0.006, 4)
    if (shape === cub) for (const h of [0.5, -0.38]) n.rod(paint, [-4.35, tail.high + h, 0], [-4.35, tail.high, k * 0.85], 0.006, 0.006, 5, f.chrome)
  }
  if (covers !== undefined) for (const k of sides) y.shape(covers, loft([0.12, 0.3, 0.5, 0.7, 0.86, 0.93].map((t, i) => wingAt(wing, k, t, 0.016 + 0.008 * (i % 2)))), 0, 0, 0, f.cloth)
  y.shape(paint, surface(shape.fin, 0.08, (u, out, off) => [u, tail.high + 0.06 + out, off]), 0, 0, 0, skin)
  y.shape(stripe, surface(shape.rudder, 0.06, (u, out, off) => [u, tail.high + 0.06 + out, off]), 0, 0, 0, f.body)
  // Propeller, stopped as it was last left.
  const set = number.charCodeAt(2) * 0.7, tip = front[0] + 0.13
  y.shape(alloy ? 0xb3b6b2 : stripe, turned([[0.13, 0], [0.13, 0.05], [0.11, 0.14], [0.06, 0.23], [0.002, 0.27]], 18), front[0] + 0.04, shaft, 0, f.body).rotation.z = -Math.PI / 2
  for (const k of sides) {
    const blade = Array.from({ length: 8 }, (_, i): Spot[] => {
      const r = 0.05 + (i / 7) * (shape.prop - 0.05), c = [0.035, 0.06, 0.082, 0.085, 0.08, 0.07, 0.055, 0.03][i], a = 1.05 - i * 0.12
      return ([[-1, 0], [-0.4, 0.014], [0.6, 0.012], [1, 0], [0.6, -0.004], [-0.4, -0.004]] as const).map(([p, q]) => {
        const across = p * c * Math.cos(a), w = k * r
        return [tip + p * c * Math.sin(a) * 0.8 + q, shaft + w * Math.cos(set) - across * Math.sin(set), w * Math.sin(set) + across * Math.cos(set)]
      })
    })
    y.shape(0x2a2b2d, loft(blade), 0, 0, 0, f.body)
  }
  // Exhaust, aerials, steps.
  n.rod(0x5a4a3c, [cowl[1][0], cowl[1][1] + 0.05, 0.16], [cowl[1][0] - 0.18, cowl[1][1] - 0.16, 0.18], 0.035, 0.035, 10, f.rust)
  n.rod(frame, [-1.3, between(hull, -1.3)[2], 0], [-1.42, between(hull, -1.3)[2] + 0.42, 0], 0.007, 0.004, 5)
  n.rod(0xc9cac4, [wing.lead - 0.02, wing.high - 0.1, 1.9], [wing.lead + 0.18, wing.high - 0.12, 1.9], 0.012, 0.012, 6, f.chrome)
  if (floats) {
    for (const k of sides) float(y, n, 0xb9bcb8, stripe, k)
    return
  }
  if (shape === cub) for (const k of sides) {
    const hub: Spot = [0, tundra, k * 0.84]
    y.rod(paint, [0.5, 0.96, k * 0.33], hub, 0.036, 0.03, 8, skin)
    y.rod(paint, [-0.3, 0.96, k * 0.33], hub, 0.028, 0.026, 8, skin)
    y.rod(0x2c2d2f, [0.12, 0.83, k * 0.02], [0.02, tundra + 0.03, k * 0.72], 0.034, 0.03, 8, f.body)
    n.rod(0x2c2d2f, [0.12, 0.83, k * 0.02], [0.12, 0.94, k * 0.3], 0.018, 0.018, 6)
  } else for (const k of sides) y.shape(paint, loft(([[0.34, 0.95, 0.2], [0.6, 0.82, 0.17], [0.9, 0.62, 0.13], [1.12, tundra + 0.02, 0.09]] as const)
    .map(([w, v, long]): Spot[] => [[-long / 2, v, k * w], [0, v + 0.022, k * w], [long / 2, v, k * w], [0, v - 0.022, k * w]].map(([u, h, z]): Spot => [u - (nose ? 0.55 : 0), h, z]))), 0, 0, 0, skin)
  const legs = nose ? -0.55 : 0, tread = shape === cub ? 0.95 : 1.2
  for (const k of sides) {
    balloon(n, legs, tundra, k * tread, tundra, tundra * 0.62, k, 0xb9bab5)
    y.rod(0x232325, [legs, tundra, k * tread - tundra * 0.3], [legs, tundra, k * tread + tundra * 0.3], tundra * 0.93, tundra * 0.93, 14)
    for (const u of sides) n.box(0xc79a2c, legs + u * (tundra + 0.02), 0.06, k * tread, 0.13, 0.12, 0.34, f.boards).rotation.z = u * -0.2
  }
  if (nose) {
    balloon(n, 1.72, 0.27, 0, 0.27, 0.2, 1, 0xb9bab5)
    y.rod(0x232325, [1.72, 0.27, -0.08], [1.72, 0.27, 0.08], 0.25, 0.25, 12)
    for (const k of sides) y.rod(paint, [1.72, 0.27, k * 0.15], [1.66, 0.66, k * 0.09], 0.024, 0.024, 8, f.body)
    y.rod(0xc6c7c2, [1.67, 0.6, 0], [1.6, 0.98, 0], 0.042, 0.042, 10, f.chrome)
    n.rod(0xb9a274, [tail.at + 0.4, 1.42, 0], [tail.at + 0.2, 0.02, 0], 0.011, 0.011, 5, f.cloth)
  } else {
    const foot = shape.sits
    y.shape(0x2c2d2f, loft([[-0.35, 0.33, 0.07], [-0.05, 0.2, 0.06], [0.12, 0.1, 0.05]].map(([u, v, w]): Spot[] => [[tail.at + 0.1 - u, foot + v, -w / 2], [tail.at + 0.1 - u, foot + v + 0.018, -w / 2], [tail.at + 0.1 - u, foot + v + 0.018, w / 2], [tail.at + 0.1 - u, foot + v, w / 2]])), 0, 0, 0, f.body)
    y.rod(0x232325, [tail.at, foot + 0.1, -0.045], [tail.at, foot + 0.1, 0.045], 0.1, 0.1, 14)
    n.rod(0xb9a274, [tail.at + 0.2, foot + 0.3, 0], [tail.at - 0.4, foot + 0.05, 0.1], 0.011, 0.011, 5, f.cloth)
  }
}

const built = new Map<PlaneKind, { shell: T.BufferGeometry; near: T.BufferGeometry; length: number; width: number }>()
/** The two meshes of a design: what shows from afar, and the detail. Every airplane of a kind shares them. */
export function planeOf(kind: PlaneKind) {
  let made = built.get(kind)
  if (!made) {
    const frame = { x: 0, y: 0, z: 0, cos: 1, sin: 0, type: 'plane', width: 0, length: 0 }
    const shell = new Yard(frame, []), near = new Yard(frame, []), design: Design = designs[kind]
    const tilt = design.nose || design.floats ? 0 : Math.atan(design.shape.sits / -design.shape.tail.at)
    shell.place(0, 0, 0, 0, y => near.place(0, 0, 0, 0, n => assemble(y, n, design), tilt), tilt)
    built.set(kind, made = { shell: shell.pieces().merged!, near: near.pieces().merged!, length: 7.6, width: 2 * design.shape.wing.span })
  }
  return made
}

/** Stand one in a yard, with what a walker or a wing would meet. */
export function park(shell: Yard, kind: PlaneKind, x: number, y: number, z: number, turn: number) {
  const { shape, floats }: Design = designs[kind], { wing } = shape
  shell.parked.push({ kind, x, y, z, turn })
  const cos = Math.cos(turn), sin = Math.sin(turn), at = (u: number, w: number) => ({ x: x + u * cos + w * sin, z: z - u * sin + w * cos })
  // Boxes in the yard's own axes stand in for the slanted hull and wing.
  const run = (from: [number, number], to: [number, number], step: number, wide: number, low: number, high: number) => {
    const n = Math.max(1, Math.round(Math.hypot(to[0] - from[0], to[1] - from[1]) / step))
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, p = at(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t)
      shell.solid(p.x, p.z, wide, high - low, wide, y + low, false)
    }
  }
  run([-4.6, 0], [2.1, 0], 0.75, 0.8, floats ? 0 : 0.35, 1.7)
  run([0, -wing.span], [0, wing.span], 1.2, 1.35, wing.high - 0.05, wing.high + 0.3)
}

/** A row of tied-down airplanes for a field, never two of a kind side by side. */
export function pick(seed: number, count: number): PlaneKind[] {
  const rng = random(seed), kinds: PlaneKind[] = ['yellow', 'wagon', 'white', 'tan', 'bare']
  for (let i = kinds.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[kinds[i], kinds[j]] = [kinds[j], kinds[i]]
  }
  return kinds.slice(0, count)
}
