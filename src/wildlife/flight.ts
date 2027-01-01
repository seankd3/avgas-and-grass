import * as T from 'three'
import { noise, smooth } from '../land'
import { Coat, type Point } from './coat'
import { corvid, fingered, pointed, type Tips } from './wing'

// Every bird is one body plan with its own measurements. Lengths are in units of the bird's
// `stature`, +Z forward, and all wings hinge at the same places so one shader beats them all.

export type Bird = 'eagle' | 'raven' | Fowl
export const fowl = ['gull', 'duck', 'hen', 'goose', 'swan', 'crane'] as const
export type Fowl = (typeof fowl)[number]
type Station = [along: number, middle: number, wide: number, high: number]
type Look = {
  /** From the tail to the root of the bill: body, neck and head. */
  body: Station[]
  head: { z: number; y: number; r: number }
  bill: { long: number; deep: number; color: number; hook?: number }
  tips: Tips
  chord: number
  tail: { long: number; wide: number; fork: number }
  legs: { color: number; trail: number; long: number }
  neck: number
  /** How plainly each feather of the body shows its edge, and each quill of the wing. */
  scales: number; vanes: number
  /** The colour of the eye round its pupil, where it is pale. */
  iris?: number
  /** The underside of the wing, where it is paler than the top. */
  lining?: number
  back: number; wing: number; quill: number; tail_: number; belly: number; crown: number
  /** Markings laid over the plain colours of the body, as it lies in flight. */
  mark?(p: T.Vector3, n: T.Vector3, c: T.Color): void
}
const tint = new T.Color(), pale = new T.Color()
const mix = (c: T.Color, hex: number, t: number) => void c.lerp(tint.set(hex), Math.max(0, Math.min(1, t)))
const raptor: Station[] = [[-1, 0, 0.03, 0.04], [-0.73, 0, 0.21, 0.227], [-0.14, -0.023, 0.327, 0.367], [0.31, -0.023, 0.306, 0.345], [0.59, 0.012, 0.244, 0.249], [0.86, 0.066, 0.2, 0.2], [1.03, 0.064, 0.155, 0.146], [1.14, 0.044, 0.06, 0.06]]

const mallard: Look = {
  body: [[-1.5, 0.08, 0.03, 0.03], [-1.2, 0.05, 0.24, 0.2], [-0.5, -0.03, 0.44, 0.42], [0.25, -0.05, 0.46, 0.46], [0.8, 0.0, 0.32, 0.33], [1.15, 0.07, 0.18, 0.18], [1.5, 0.11, 0.17, 0.17], [1.75, 0.12, 0.2, 0.21], [1.97, 0.1, 0.14, 0.14], [2.07, 0.08, 0.06, 0.05]],
  head: { z: 1.78, y: 0.12, r: 0.2 }, bill: { long: 0.42, deep: 0.05, color: 0xa88f2e }, tips: pointed, chord: 0.82,
  tail: { long: 1.85, wide: 0.34, fork: -0.2 }, legs: { color: 0xc06c2a, trail: 0, long: 0.3 }, neck: 0.75, scales: 0.22, vanes: 0.3,
  back: 0x6d5f4f, wing: 0x6a6056, quill: 0x4d463f, tail_: 0xc9c2b3, belly: 0x97907f, crown: 0x14301f,
  mark: (p, n, c) => {
    mix(c, 0x14301f, smooth(1.2, 1.24, p.z))
    mix(c, 0xd9d6cc, smooth(1.13, 1.16, p.z) * smooth(1.24, 1.21, p.z))
    mix(c, 0x4a2a1c, smooth(0.6, 0.8, p.z) * smooth(1.15, 1.12, p.z))
    mix(c, 0x1a1918, smooth(-1.05, -1.2, p.z))
  },
}

export const looks: Record<Bird, Look> = {
  eagle: {
    body: raptor, head: { z: 0.95, y: 0.07, r: 0.19 }, iris: 0xd8cc94, bill: { long: 0.235, deep: 0.078, color: 0xc9962f, hook: 0.105 }, tips: fingered, chord: 1,
    tail: { long: 1.46, wide: 0.5, fork: -0.1 }, legs: { color: 0xd9a02c, trail: 0, long: 0.5 }, neck: 0.4, scales: 0.35, vanes: 0.3,
    back: 0x3a2d25, wing: 0x43352b, quill: 0x292320, tail_: 0xe5e0d2, belly: 0x33271f, crown: 0xe9e5d8,
    mark: (p, n, c) => { mix(c, 0xe9e5d8, smooth(0.5, 0.68, p.z + 0.05 * Math.sin(p.x * 60) + 0.04 * Math.sin(p.y * 47))); mix(c, 0xe5e0d2, smooth(-0.68, -0.8, p.z)) },
  },
  raven: {
    body: raptor, head: { z: 0.95, y: 0.07, r: 0.175 }, bill: { long: 0.3, deep: 0.08, color: 0x101011, hook: 0.03 }, tips: corvid, chord: 0.95,
    tail: { long: 1.79, wide: 0.44, fork: -0.42 }, legs: { color: 0x141414, trail: 0, long: 0.45 }, neck: 0.4, scales: 0.12, vanes: 0.12,
    back: 0x19191b, wing: 0x1c1c1f, quill: 0x151517, tail_: 0x151517, belly: 0x1a1a1c, crown: 0x19191b,
  },
  gull: {
    body: [[-1.0, 0.02, 0.03, 0.03], [-0.75, 0.01, 0.17, 0.16], [-0.2, -0.03, 0.29, 0.31], [0.3, -0.03, 0.3, 0.32], [0.65, 0.01, 0.22, 0.23], [0.9, 0.05, 0.18, 0.18], [1.05, 0.05, 0.14, 0.135], [1.14, 0.035, 0.05, 0.05]],
    head: { z: 0.95, y: 0.05, r: 0.17 }, bill: { long: 0.24, deep: 0.05, color: 0xcfa03a, hook: 0.03 }, tips: pointed, chord: 0.78,
    tail: { long: 1.45, wide: 0.42, fork: 0 }, legs: { color: 0xc08a7c, trail: 0, long: 0.55 }, neck: 0.5, scales: 0.1, vanes: 0.22, lining: 0xdededa,
    back: 0x9b9a96, wing: 0x9b9a96, quill: 0x83827f, tail_: 0xe8e8e4, belly: 0xe8e8e4, crown: 0xe8e8e4,
    mark: (p, n, c) => mix(c, 0xe8e8e4, Math.max(smooth(0.1, -0.2, n.y), smooth(0.45, 0.6, p.z), smooth(-0.65, -0.75, p.z))),
  },
  duck: mallard,
  hen: {
    ...mallard, bill: { ...mallard.bill, color: 0x8a6636 }, scales: 1, vanes: 0.9,
    back: 0x5d4a37, wing: 0x5f4f3e, tail_: 0xa89a83, belly: 0x86725a, crown: 0x4a3b2c,
    mark: (p, n, c) => {
      c.multiplyScalar(0.84 + 0.3 * noise(p.x * 23 + p.y * 19, p.z * 17))
      // A dark cap, a pale face with a dark line through the eye, and streaks down the neck.
      mix(c, 0x9a866c, smooth(1.2, 1.4, p.z) * smooth(0.5, 0, n.y))
      mix(c, 0x3a2d20, smooth(1.6, 1.7, p.z) * smooth(0.25, 0.1, Math.abs(n.y - 0.32)))
    },
  },
  goose: {
    body: [[-1.25, 0.05, 0.03, 0.03], [-0.95, 0.03, 0.23, 0.2], [-0.35, -0.03, 0.38, 0.38], [0.3, -0.05, 0.38, 0.41], [0.75, 0.0, 0.25, 0.28], [1.05, 0.06, 0.12, 0.135], [1.45, 0.1, 0.095, 0.1], [1.75, 0.12, 0.105, 0.115], [1.92, 0.12, 0.13, 0.14], [2.08, 0.1, 0.085, 0.085], [2.14, 0.09, 0.04, 0.035]],
    head: { z: 1.95, y: 0.12, r: 0.13 }, bill: { long: 0.2, deep: 0.05, color: 0x161514 }, tips: pointed, chord: 0.9,
    tail: { long: 1.6, wide: 0.36, fork: -0.08 }, legs: { color: 0x1c1a18, trail: 0, long: 0.6 }, neck: 1.55, scales: 0.6, vanes: 0.55,
    back: 0x5a4b3d, wing: 0x5d4f42, quill: 0x37302a, tail_: 0x191715, belly: 0x9a8b77, crown: 0x171514,
    mark: (p, n, c) => {
      mix(c, 0xcfc6b4, smooth(-0.55, -0.9, p.z) + smooth(0.55, 0.8, p.z) * smooth(0.1, -0.4, n.y) * 0.6)
      mix(c, 0x171514, smooth(0.93, 0.99, p.z))
      mix(c, 0xe3dfd4, smooth(1.83, 1.87, p.z) * smooth(1.99, 1.95, p.z) * smooth(0.35, -0.05, n.y))
    },
  },
  swan: {
    body: [[-1.2, 0.06, 0.03, 0.03], [-0.9, 0.04, 0.24, 0.2], [-0.3, -0.03, 0.4, 0.38], [0.35, -0.05, 0.39, 0.4], [0.8, 0.0, 0.24, 0.26], [1.1, 0.05, 0.12, 0.13], [1.6, 0.09, 0.085, 0.09], [2.1, 0.12, 0.085, 0.09], [2.3, 0.13, 0.115, 0.12], [2.48, 0.11, 0.08, 0.075], [2.53, 0.1, 0.04, 0.035]],
    head: { z: 2.34, y: 0.13, r: 0.115 }, bill: { long: 0.24, deep: 0.055, color: 0x131211 }, tips: pointed, chord: 0.92,
    tail: { long: 1.45, wide: 0.34, fork: -0.1 }, legs: { color: 0x151413, trail: 0, long: 0.5 }, neck: 2.1, scales: 0.1, vanes: 0.1,
    back: 0xe6e4de, wing: 0xe4e2dc, quill: 0xdcd9d1, tail_: 0xe6e4de, belly: 0xdedbd3, crown: 0xe6e3da,
  },
  crane: {
    body: [[-0.95, 0.06, 0.03, 0.03], [-0.7, 0.04, 0.18, 0.18], [-0.15, -0.02, 0.29, 0.31], [0.35, -0.03, 0.27, 0.31], [0.7, 0.0, 0.16, 0.19], [0.95, 0.03, 0.08, 0.09], [1.5, 0.05, 0.058, 0.062], [1.95, 0.07, 0.06, 0.065], [2.1, 0.08, 0.085, 0.085], [2.24, 0.07, 0.055, 0.05], [2.28, 0.065, 0.03, 0.025]],
    head: { z: 2.12, y: 0.08, r: 0.085 }, bill: { long: 0.34, deep: 0.035, color: 0x3a3833 }, tips: fingered, chord: 1.02,
    tail: { long: 1.2, wide: 0.3, fork: -0.05 }, legs: { color: 0x26241f, trail: 1.75, long: 2.1 }, neck: 1.9, scales: 0.3, vanes: 0.3,
    back: 0x84796b, wing: 0x8a7d6c, quill: 0x3c3834, tail_: 0x6d645a, belly: 0x8f8a80, crown: 0x9a958b,
    mark: (p, n, c) => {
      mix(c, 0x8a5a38, 0.55 * noise(p.x * 9 + 3, p.z * 7) * smooth(-0.3, 0.4, n.y) * smooth(0.8, 0.5, p.z))
      mix(c, 0x7c1f1a, smooth(2.1, 2.14, p.z) * smooth(0.2, 0.5, n.y))
    },
  },
}

/** Flying, standing with its head up, or with its head down to feed. */
type Stance = 'fly' | 'up' | 'down'
/** How far the middle of a standing bird is above its soles. */
export const lift = (kind: Fowl) => looks[kind].legs.long + 0.36
/** The root of the neck, ahead of the middle of a standing bird and above it. Every neck swings about it. */
export const nape = (kind: Fowl) => [looks[kind].body[chest][0], looks[kind].body[chest][0] * level(kind)] as const
const level = (kind: Bird) => (kind === 'crane' ? 0.12 : 0.06)
/** The last station of the body. The neck and head follow it. */
const chest = 4

/** What moves a part: nothing, the wing's stroke, or a step of the leg. */
const still = 0, stroke = 1, leg = 2

/** Flat feathers with rounded ends, each with a raised shaft and its own two faces. */
class Plumage extends Coat {
  /** `lay` is where on its own feather each point lies, along and across, how plainly that shows, and what moves it. Quills count the last down from nothing. */
  readonly flat = { position: [] as number[], normal: [] as number[], color: [] as number[], index: [] as number[], lay: [] as number[] }
  /** Runs of the round parts, and what moves them. */
  readonly runs: [from: number, to: number, by: number][] = []
  constructor(private readonly vanes: number, private readonly lining?: number) {
    super()
  }
  moving(by: number, build: () => void) {
    const from = this.vertexCount
    build()
    this.runs.push([from, this.vertexCount, by])
  }
  point(p: T.Vector3, n: T.Vector3, c: T.Color, ...lay: [number, number, number, number]) {
    const { flat } = this
    flat.position.push(p.x, p.y, p.z)
    flat.normal.push(n.x, n.y, n.z)
    flat.color.push(c.r, c.g, c.b)
    flat.lay.push(...lay)
  }
  /** `end` is how much of its length goes into rounding off the tip. */
  quill(from: Point, to: Point, wide: number, color: number, { up = [0, 1, 0] as Point, end = 0.3, sag = 0, steps = 7, motion = still, edge = 0.86, tip = color } = {}) {
    const a = new T.Vector3(...from), b = new T.Vector3(...to), way = b.clone().sub(a), u = new T.Vector3(...up)
    const side = way.clone().cross(u).normalize(), out = side.clone().cross(way).normalize(), long = way.length()
    const { flat } = this, first = flat.position.length / 3, p = new T.Vector3(), n = new T.Vector3(), c = new T.Color(), last = new T.Color(tip)
    for (let i = 0; i <= steps; i++) {
      // Closer together toward the tip, where the outline curves.
      const t = 1 - (1 - i / steps) ** 1.7, round = Math.max(0, (t - 1 + end) / end)
      const half = Math.max(0.06 * wide, wide * (0.55 + 0.45 * smooth(0, 0.3, t)) * Math.sqrt(Math.max(0, 1 - round * round)))
      const middle = a.clone().addScaledVector(way, t).addScaledVector(out, sag * long * 4 * t * (1 - t))
      // Above: rear edge, shaft, leading edge. Below: the same again.
      for (const [across, high, face] of [[-1, 0, 1], [0, 0.09, 1], [1, 0, 1], [-1, 0, -1], [0, -0.03, -1], [1, 0, -1]] as const) {
        p.copy(middle).addScaledVector(side, across * half).addScaledVector(out, high * wide)
        n.copy(out).multiplyScalar(face).addScaledVector(side, across * 0.28).normalize()
        c.set(color).lerp(last, smooth(0.6, 0.85, t)).multiplyScalar((across ? edge : 1) * (face < 0 ? 0.92 : 1))
        if (face < 0 && motion === stroke && this.lining !== undefined) mix(c, this.lining, 0.75)
        this.point(p, n, c, (t * long) / wide, across, -this.vanes, motion)
      }
      if (!i) continue
      const v = first + i * 6, w = v - 6
      for (const k of [0, 1]) flat.index.push(w + k, w + k + 1, v + k, w + k + 1, v + k + 1, v + k)
      for (const k of [3, 4]) flat.index.push(w + k, v + k, w + k + 1, w + k + 1, v + k, v + k + 1)
    }
  }
  finish() {
    const g = super.geometry(), { flat, runs } = this, base = this.vertexCount, whole = new T.BufferGeometry()
    if (this.lining !== undefined) for (const [from, to, by] of runs) if (by === stroke) for (let i = from; i < to; i++) {
      const under = smooth(0.1, -0.3, g.attributes.normal.getY(i)), { color } = g.attributes
      pale.fromBufferAttribute(color, i).lerp(tint.set(this.lining), under)
      color.setXYZ(i, pale.r, pale.g, pale.b)
    }
    for (const key of ['position', 'normal', 'color'] as const) whole.setAttribute(key, new T.Float32BufferAttribute([...g.attributes[key].array, ...flat[key]], 3))
    const lay = new Float32Array(base * 4 + flat.lay.length)
    for (const [from, to, by] of runs) for (let i = from; i < to; i++) lay[i * 4 + 3] = by
    lay.set(flat.lay, base * 4)
    whole.setAttribute('lay', new T.BufferAttribute(lay, 4))
    const index = [...g.index!.array, ...flat.index.map((i) => i + base)]
    whole.setIndex(new T.BufferAttribute(lay.length / 4 > 65535 ? Uint32Array.from(index) : Uint16Array.from(index), 1))
    g.dispose()
    return whole
  }
}

const shaded = (hex: number, k: number) => tint.set(hex).multiplyScalar(k).getHex()

type Spot = { y: number; z: number }
/** The middle of a neck and head from the chest on, by the distance along it, and which way it points. */
function spine(points: Spot[]) {
  // The first two points only lend the curve its direction out of the body.
  const curve = new T.CatmullRomCurve3(points.map(({ y, z }) => new T.Vector3(0, y, z))), dense = curve.getPoints(240)
  let from = 0
  for (let i = 1; i < dense.length; i++) if (Math.abs(dense[i].z - points[1].z) + Math.abs(dense[i].y - points[1].y) < Math.abs(dense[from].z - points[1].z) + Math.abs(dense[from].y - points[1].y)) from = i
  const line = dense.slice(from), far = [0]
  line[0].set(0, points[1].y, points[1].z)
  for (let i = 1; i < line.length; i++) far.push(far[i - 1] + line[i].distanceTo(line[i - 1]))
  const long = far[far.length - 1]
  return {
    long,
    at(d: number) {
      let i = 1
      while (i < far.length - 1 && far[i] < d) i++
      return line[i - 1].clone().lerp(line[i], (d - far[i - 1]) / (far[i] - far[i - 1] || 1))
    },
  }
}

/**
 * Body, neck and head in one skin along the bird's spine. Whatever its stance, the points come in
 * the same order and wear the colours of where they lie in flight. Returns where the head ends and
 * how far it is bent down.
 */
function trunk(bird: Plumage, kind: Bird, stance: Stance, fine: boolean) {
  const look = looks[kind], { body } = look, [sides, steps] = fine ? [22, 4] : [8, 1], rows = (body.length - 1) * steps
  const curve = (pick: (s: Station) => [number, number]) => new T.CatmullRomCurve3(body.map((s) => new T.Vector3(...pick(s), 0)), false, 'catmullrom')
  const middles = curve(([z, y]) => [z, y]), sizes = curve(([, , w, h]) => [w, h])
  const laid = Array.from({ length: rows + 1 }, (_, i) => {
    const { x: z, y } = middles.getPoint(i / rows), { x: wide, y: high } = sizes.getPoint(i / rows)
    return { z, y, wide: Math.max(0.001, wide), high: Math.max(0.001, high) }
  })
  const center: Spot[] = laid.map(({ y, z }) => ({ y, z })), bent = laid.map(() => ({ y: 0, z: 1, turn: 0 }))
  const end = body[body.length - 1]
  if (stance !== 'fly') {
    const { neck, head, bill, legs } = look, high = legs.long + 0.36, tilt = stance === 'down' && kind === 'gull' ? -0.27 : level(kind)
    for (const c of center) c.y = high + c.y * 0.5 + c.z * tilt
    const first = chest * steps, { y, z } = center[first], reach = neck + 0.25, skull = end[0] - head.z + head.r
    const way: Spot[] = [center[first - steps], { y, z }]
    if (stance === 'up') way.push(
      { z: z + 0.15 + 0.03 * neck, y: y + 0.06 + 0.1 * neck }, { z: z + 0.15, y: y + 0.06 + 0.4 * neck },
      { z: z + 0.09, y: y + 0.06 + 0.72 * neck }, { z: z + 0.11 + 0.1 * head.r, y: y + 0.92 * neck }, { z: z + 0.15 + 0.35 * skull, y: y + 1.01 * neck }, { z: z + 0.16 + skull, y: y + neck },
    )
    else {
      const low = Math.max(head.r * 1.2, bill.long * 0.95)
      way.push({ z: z + 0.14 * reach, y: y + 0.04 }, { z: z + 0.42 * reach, y: low + (y - low) * 0.55 }, { z: z + 0.52 * reach, y: low + skull * 0.9 }, { z: z + 0.54 * reach + skull * 0.35, y: low })
    }
    // The neck stretches or draws in. The head keeps its size.
    const line = spine(way), long = end[0] - body[chest][0], nape = long - skull
    for (let i = first + 1; i <= rows; i++) {
      const d = laid[i].z - body[chest][0]
      center[i] = line.at(d < nape ? (d / nape) * (line.long - skull) : line.long - (long - d))
    }
    for (let i = 0; i <= rows; i++) {
      const a = center[Math.max(0, i - 1)], b = center[Math.min(rows, i + 1)], l = Math.hypot(b.y - a.y, b.z - a.z)
      bent[i] = { y: (b.y - a.y) / l, z: (b.z - a.z) / l, turn: 0 }
    }
    for (let i = 1; i < rows; i++) {
      const a = bent[i - 1], b = bent[i + 1], l = Math.hypot(center[i + 1].y - center[i - 1].y, center[i + 1].z - center[i - 1].z)
      bent[i].turn = Math.atan2(a.z * b.y - a.y * b.z, a.z * b.z + a.y * b.y) / l
    }
  }
  const point = (at: Spot[], i: number, j: number, out: T.Vector3) => {
    const a = (j / sides - 0.25) * 2 * Math.PI, { wide, high } = laid[i], { y, z, turn } = at === center ? bent[i] : { y: 0, z: 1, turn: 0 }
    let up = Math.sin(a) * high
    // Inside a bend the skin gathers instead of folding through itself.
    if (up * turn > 0.75) up = 0.75 / turn
    return out.set(Math.cos(a) * wide, at[i].y + up * z, at[i].z - up * y)
  }
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), d = new T.Vector3()
  const facing = (at: Spot[], i: number, j: number) => {
    point(at, i, j + 1, a).sub(point(at, i, j - 1, b))
    point(at, Math.min(rows, i + 1), j, c).sub(point(at, Math.max(0, i - 1), j, d))
    return a.cross(c).normalize().clone()
  }
  const { flat } = bird, first = flat.position.length / 3, p = new T.Vector3(), rest = new T.Vector3(), color = new T.Color()
  let along = 0
  for (let i = 0; i <= rows; i++) {
    const { wide, high, z } = laid[i]
    // Feathers are as long as the body there is thick, so they stay in shape up the neck.
    if (i) along += (z - laid[i - 1].z) / (0.27 * Math.max(0.09, (wide + high) / 2))
    for (let j = 0; j <= sides; j++) {
      point(laid, i, j, rest)
      const n = facing(laid, i, j)
      color.set(look.back)
      mix(color, look.belly, smooth(0.35, -0.35, n.y))
      look.mark?.(rest, n, color)
      color.multiplyScalar((0.9 + 0.2 * noise(rest.x * 31 + rest.y * 17, z * 23)) * (0.87 + 0.13 * n.y))
      bird.point(point(center, i, j, p), stance === 'fly' ? n : facing(center, i, j), color, along, (j / sides) * 22, look.scales * (1 - 0.55 * smooth(0.6, 1.1, z)), still)
      if (!i || !j) continue
      const v = first + i * (sides + 1) + j, w = v - sides - 1
      flat.index.push(w - 1, w, v - 1, w, v, v - 1)
    }
  }
  return stance === 'fly' ? { y: look.head.y, z: end[0], down: 0 } : { ...center[rows], down: Math.atan2(-bent[rows].y, bent[rows].z) }
}
function face(bird: Plumage, { bill: { long, deep, color, hook = 0 }, head, iris, crown, body }: Look, { y, z, down }: Spot & { down: number }, fine: boolean) {
  const end = body[body.length - 1][0]
  const sin = Math.sin(down), cos = Math.cos(down), at = (u: number, v: number, x = 0): Point => [x, y + v * cos - u * sin, z + u * cos + v * sin]
  bird.sweep([at(-0.09, -0.01), at(long * 0.45, 0), at(long * 0.85, -deep * 0.35), at(long, -deep * 0.3 - hook)], [deep * 1.25, deep, deep * (hook > 0.1 ? 0.75 : 0.5), deep * 0.08], color, 0, 0.2, undefined, fine ? 8 : 4, fine ? 9 : 3)
  if (fine) for (const d of [-1, 1]) {
    // Set into the side of the face, under a slight brow.
    const { r } = head, back = -Math.max(0.06, r * 0.55), high = r * 0.24, after = body.findIndex(([along]) => along > end + back), [near, , narrow] = body[after], [far, , wide] = body[after - 1]
    const out = d * 0.9 * (wide + ((narrow - wide) * (end + back - far)) / (near - far))
    if (iris) bird.oval(at(back, high, out), [r * 0.13, r * 0.155, r * 0.155], iris, down, 0, 1, [9, 6])
    bird.oval(at(back, high, out * (iris ? 1.055 : 1)), iris ? [r * 0.1, r * 0.085, r * 0.085] : [r * 0.13, r * 0.145, r * 0.145], 0x070605, down, 0, 1, [8, 5])
    bird.oval(at(back + r * 0.02, high + r * 0.17, out * 0.93), [r * 0.19, r * 0.09, r * 0.3], shaded(crown, 0.86), 0.12 + down, 0, 0, [8, 5])
  }
}

/** Two legs, trailing behind or standing. */
function stand(bird: Plumage, { legs: { color, long, trail } }: Look, stance: Stance, fine: boolean) {
  const flying = stance === 'fly', back = trail ? 0.4 + trail : long * 0.95, high = long + 0.16
  bird.moving(flying ? still : leg, () => {
    for (const d of [-1, 1]) {
      const x = d * (flying ? 0.08 : 0.15)
      const [hip, knee, foot]: Point[] = flying
        ? [[x, -0.16, -0.5], [x * 0.9, trail ? -0.09 : -0.22, -0.5 - back * 0.48], [x * 0.75, trail ? -0.07 : -0.16, -0.5 - back]]
        : [[x, high, -0.05], [x, long * 0.52, -0.12], [x, 0.03, -0.02]]
      bird.sweep([hip, knee, foot], trail ? [0.06, 0.026, 0.022] : [0.07, 0.028, 0.024], color, 0, 0, undefined, 5, fine ? 6 : 2)
      for (const k of fine ? [-1, 0, 1] : [0]) bird.sweep(flying ? [foot, [foot[0] + k * 0.035, foot[1], foot[2] - 0.24]] : [[x, 0.03, -0.03], [x + k * 0.09, 0.012, 0.17]], [0.02, 0.012], color, 0, 0, undefined, 4, 1)
    }
  })
}

function spread(bird: Plumage, kind: Bird, fine: boolean) {
  const look = looks[kind], { chord, tips } = look
  for (const d of [-1, 1]) {
    const at = (x: number, y: number, z: number): Point => [x * d, y, z]
    // The arm, thick along its leading edge and clothed in small feathers to the hand.
    bird.moving(stroke, () => bird.sweep([at(0.08, 0.07, 0.14), at(0.62, 0.11, 0.17), at(1.44, 0.088, 0.24), at(1.95, 0.066, 0.26), at(2.5, 0.05, 0.16)], [0.24 * chord, 0.215 * chord, 0.17 * chord, 0.1 * chord, 0.012], look.wing, 0, 0, [0, 1, 0], fine ? 12 : 6, fine ? 16 : 4))
    const inner = fine ? 14 : 5
    for (let j = 0; j < inner; j++) {
      const u = (j + 0.5) / inner, x = 0.24 + u * 1.66, end = -(0.68 + 0.05 * Math.sin(u * 3)) * chord + 0.08 * u
      bird.quill(at(x, 0.05, 0.12), at(x + 0.13, -0.035, end), fine ? 0.115 : 0.24, j % 2 ? look.quill : shaded(look.quill, 1.12), { end: 0.2, steps: fine ? 6 : 2, motion: stroke, sag: 0.02, tip: kind === 'gull' ? 0xe8e8e4 : look.quill })
      if (!fine) continue
      // Two rows of coverts lie over the roots, and small ones over the arm.
      bird.quill(at(x - 0.02, 0.1, 0.16), at(x + 0.09, 0.045, end * 0.52), 0.12, shaded(look.wing, 0.9 + 0.1 * (j % 2)), { end: 0.4, steps: 6, motion: stroke, tip: shaded(look.wing, 1.12) })
      bird.quill(at(x - 0.03, 0.16, 0.33), at(x + 0.05, 0.1, end * 0.2), 0.115, shaded(look.wing, 1 + 0.08 * (j % 2)), { end: 0.5, steps: 5, motion: stroke, tip: shaded(look.wing, 1.15) })
    }
    const outer = tips.map((tip, j) => ({ tip, u: j / 9 })).filter((_, j) => fine || j % 2 || j === 8)
    for (const { tip: [x, z], u } of outer) {
      const curl = 0.015 + 0.13 * u * u, rx = 1.6 + 0.3 * u, rz = 0.17 + 0.05 * u
      const slot = tips === pointed ? 0.075 : 0.088
      bird.quill(at(rx, 0.06 + 0.002 * u, rz), at(x, 0.05 + curl, z), slot * (fine ? 1 : 1.5), look.quill, { end: tips === pointed ? 0.5 : 0.24, steps: fine ? 9 : 3, motion: stroke, sag: -0.03, tip: kind === 'swan' ? look.quill : shaded(look.quill, 0.7) })
      if (fine) bird.quill(at(rx - 0.05, 0.095, rz + 0.04), at(rx + (x - rx) * 0.36, 0.085, rz + (z - rz) * 0.36), 0.1, look.wing, { end: 0.45, steps: 5, motion: stroke })
    }
  }
}
/** How far out from the middle a folded wing lies: outside the body at its widest. */
const girth = (kind: Bird) => 0.04 + 1.15 * Math.max(...looks[kind].body.map(([, , wide]) => wide))
/** Lays a spread wing down along the back, its leading edge low on the flank and its tip over the tail. */
function shut(g: T.BufferGeometry, kind: Fowl) {
  const { position, normal, lay } = g.attributes, turn = 0.9, sin = Math.sin(turn), cos = Math.cos(turn), high = lift(kind)
  for (let i = 0; i < position.count; i++) {
    if (lay.getW(i) !== stroke) continue
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i), d = Math.sign(x), out = Math.abs(x)
    const back = 0.42 + 0.6 * z - 0.52 * Math.max(0, out - 0.3), over = smooth(0.15, -0.7, z)
    position.setXYZ(i, d * (girth(kind) * 0.86 + 0.03 * Math.min(out, 1.4)) * (1 - 0.45 * over) * (1 - 0.6 * smooth(-0.3, -1.4, back)), high + 0.02 + 0.24 * over + 0.4 * (y - 0.06) + back * level(kind), back)
    const nx = normal.getX(i), ny = normal.getY(i)
    normal.setXYZ(i, nx * cos + d * ny * sin, ny * cos - d * nx * sin, normal.getZ(i))
  }
}
/** Folded for good: small feathers at the shoulder, then longer, the flight feathers crossed over the tail. */
function folded(bird: Plumage, kind: Fowl, stance: Stance) {
  const look = looks[kind], high = lift(kind), flat = level(kind), tilt = stance === 'down' && kind === 'gull' ? -0.27 : flat, w = girth(kind), back = look.body[0][0]
  for (const d of [-1, 1]) for (const [row, from, to, y, size, hex] of [
    [6, 0.05, -0.75, 0.02, 0.13, look.quill], [6, 0.3, -0.35, 0.1, 0.14, look.wing], [5, 0.55, 0.0, 0.13, 0.14, look.wing],
  ] as const) for (let j = 0; j < row; j++) {
    const u = j / (row - 1), out = w * (0.9 - 0.5 * u), over = high - 0.1 + y + u * 0.3
    // Its roots are down among the feathers of the breast.
    const long = hex === look.quill, end = to + (long ? back * 0.45 : 0) - 0.06 * j
    bird.quill([d * out * 0.72, over + from * tilt - 0.02, from + 0.16], [d * out * (long ? 0.5 : 0.92), over + (long ? 0.08 : 0) + (tilt - flat) * end, end], size, shaded(hex, 0.92 + 0.1 * (j % 2)), { up: [d * (1 - 0.6 * u), 0.35 + u, 0], end: 0.35, steps: 5, tip: shaded(hex, 1.1) })
  }
}

function build(kind: Bird, stance: Stance, wings: 'spread' | 'shut' | 'folded', fine: boolean) {
  const look = looks[kind], bird = new Plumage(look.vanes, look.lining), { tail, legs } = look, fowls = legs.long > 0 && kind !== 'eagle' && kind !== 'raven'
  face(bird, look, trunk(bird, kind, stance, fine), fine)
  const fan = wings === 'folded' ? 2 : fine ? 5 : 2, high = legs.long + 0.36, tilt = stance === 'down' && kind === 'gull' ? -0.27 : level(kind), root = look.body[1][0]
  for (let i = -fan; i <= fan; i++) {
    const u = i / fan
    if (stance === 'fly') bird.quill([u * 0.1, 0.02 - Math.abs(i) * 0.004, root + 0.12], [u * tail.wide, -0.012 - Math.abs(u) * 0.03, -tail.long - tail.fork * u * u], tail.wide * (fine ? 0.27 : 0.5), look.tail_, { end: 0.16, steps: fine ? 6 : 2 })
    else bird.quill([u * 0.08, high + root * tilt - Math.abs(i) * 0.004, root + 0.2], [u * 0.18, high - 0.05 + look.body[0][0] * tilt - Math.abs(u) * 0.01, -tail.long], 0.12, look.tail_, { end: wings === 'folded' ? 0.2 : 0.16, steps: wings === 'folded' ? 4 : 6 })
  }
  if (fowls && (fine || legs.trail)) stand(bird, look, stance, fine)
  else if (fine) for (const d of [-1, 1]) {
    bird.oval([d * 0.12, -0.2, -0.56], [0.055, 0.045, 0.16], legs.color, 0.2)
    if (kind === 'eagle') for (let j = -1; j <= 1; j++) {
      const x = d * (0.114 + j * 0.038)
      bird.sweep([[x, -0.24, -0.66], [x, -0.29, -0.7], [x, -0.31, -0.63]], [0.018, 0.012, 0.001], 0x241e19)
    }
  }
  if (wings === 'folded') folded(bird, kind as Fowl, stance)
  else spread(bird, kind, fine)
  const g = bird.finish()
  if (wings === 'shut') shut(g, kind as Fowl)
  return g
}
/** One bird in two stances, for the shader to move between. */
function pair(g: T.BufferGeometry, other: T.BufferGeometry, drop = 0) {
  if (drop) other.translate(0, -drop, 0)
  g.setAttribute('other', other.attributes.position)
  g.setAttribute('otherNormal', other.attributes.normal)
  return g
}

/** A bird in the air. The wing's flap and the bend of its wrist are left to the shader, which can also fold it up to stand. */
export function plumage(kind: Bird, fine = true) {
  const g = build(kind, 'fly', 'spread', fine)
  return fine && kind !== 'eagle' && kind !== 'raven' ? pair(g, build(kind, 'up', 'shut', fine), lift(kind)) : g
}
/** A bird too far off to count its feathers. Its span, colours and beat are those of the close one. */
export const silhouette = (kind: Bird) => plumage(kind, false)

/** The same bird with its wings folded, standing at y 0 or sunk to its belly in water, looking about and with its head down to feed. */
export const perched = (kind: Fowl) => pair(build(kind, 'up', 'folded', true), build(kind, 'down', 'folded', true))
