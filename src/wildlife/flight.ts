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
  /** The colour of the eye round its pupil, where it is pale. */
  iris?: number
  back: number; wing: number; quill: number; tail_: number; belly: number; crown: number
  /** Markings laid over the plain colours of the body. */
  mark?(p: T.Vector3, n: T.Vector3, c: T.Color, head: number): void
}
const tint = new T.Color()
const mix = (c: T.Color, hex: number, t: number) => void c.lerp(tint.set(hex), Math.max(0, Math.min(1, t)))
const raptor: Station[] = [[-1, 0, 0.03, 0.04], [-0.73, 0, 0.21, 0.227], [-0.14, -0.023, 0.327, 0.367], [0.31, -0.023, 0.306, 0.345], [0.59, 0.012, 0.244, 0.249], [0.86, 0.066, 0.2, 0.2], [1.03, 0.064, 0.155, 0.146], [1.14, 0.044, 0.06, 0.06]]

const mallard: Look = {
  body: [[-1.5, 0.08, 0.03, 0.03], [-1.2, 0.05, 0.24, 0.2], [-0.5, -0.03, 0.44, 0.42], [0.25, -0.05, 0.46, 0.46], [0.8, 0.0, 0.32, 0.33], [1.15, 0.07, 0.18, 0.18], [1.5, 0.11, 0.17, 0.17], [1.75, 0.12, 0.2, 0.21], [1.97, 0.1, 0.14, 0.14], [2.07, 0.08, 0.06, 0.05]],
  head: { z: 1.78, y: 0.12, r: 0.2 }, bill: { long: 0.42, deep: 0.05, color: 0xa88f2e }, tips: pointed, chord: 0.82,
  tail: { long: 1.85, wide: 0.34, fork: -0.2 }, legs: { color: 0xc06c2a, trail: 0, long: 0.3 }, neck: 0.75,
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
    tail: { long: 1.46, wide: 0.5, fork: -0.1 }, legs: { color: 0xd9a02c, trail: 0, long: 0.5 }, neck: 0.4,
    back: 0x3a2d25, wing: 0x43352b, quill: 0x292320, tail_: 0xe5e0d2, belly: 0x33271f, crown: 0xe9e5d8,
    mark: (p, n, c, head) => { mix(c, 0xe9e5d8, smooth(0.5, 0.68, p.z + 0.05 * Math.sin(p.x * 60) + 0.04 * Math.sin(p.y * 47)) - head); mix(c, 0xe5e0d2, smooth(-0.68, -0.8, p.z)) },
  },
  raven: {
    body: raptor, head: { z: 0.95, y: 0.07, r: 0.175 }, bill: { long: 0.3, deep: 0.08, color: 0x101011, hook: 0.03 }, tips: corvid, chord: 0.95,
    tail: { long: 1.79, wide: 0.44, fork: -0.42 }, legs: { color: 0x141414, trail: 0, long: 0.45 }, neck: 0.4,
    back: 0x19191b, wing: 0x1c1c1f, quill: 0x151517, tail_: 0x151517, belly: 0x1a1a1c, crown: 0x19191b,
  },
  gull: {
    body: [[-1.0, 0.02, 0.03, 0.03], [-0.75, 0.01, 0.17, 0.16], [-0.2, -0.03, 0.29, 0.31], [0.3, -0.03, 0.3, 0.32], [0.65, 0.01, 0.22, 0.23], [0.9, 0.05, 0.18, 0.18], [1.05, 0.05, 0.14, 0.135], [1.14, 0.035, 0.05, 0.05]],
    head: { z: 0.95, y: 0.05, r: 0.17 }, bill: { long: 0.24, deep: 0.05, color: 0xcfa03a, hook: 0.03 }, tips: pointed, chord: 0.78,
    tail: { long: 1.45, wide: 0.42, fork: 0 }, legs: { color: 0xc08a7c, trail: 0, long: 0.55 }, neck: 0.5,
    back: 0x959ca1, wing: 0x959ca1, quill: 0x7f868b, tail_: 0xe8e8e4, belly: 0xe8e8e4, crown: 0xe8e8e4,
    mark: (p, n, c) => mix(c, 0xe8e8e4, Math.max(smooth(0.1, -0.2, n.y), smooth(0.45, 0.6, p.z), smooth(-0.65, -0.75, p.z))),
  },
  duck: mallard,
  hen: {
    ...mallard, bill: { ...mallard.bill, color: 0x8a6636 },
    back: 0x5d4a37, wing: 0x5f4f3e, tail_: 0xa89a83, belly: 0x86725a, crown: 0x4a3b2c,
    mark: (p, n, c) => {
      // Every feather is dark with a pale edge, which a little way off reads as mottling.
      c.multiplyScalar(0.72 + 0.62 * noise(p.x * 23 + p.y * 19, p.z * 17))
      mix(c, 0x9a866c, smooth(1.2, 1.3, p.z) * smooth(0.3, -0.2, n.y))
    },
  },
  goose: {
    body: [[-1.25, 0.05, 0.03, 0.03], [-0.95, 0.03, 0.23, 0.2], [-0.35, -0.03, 0.38, 0.38], [0.3, -0.05, 0.38, 0.41], [0.75, 0.0, 0.25, 0.28], [1.05, 0.06, 0.12, 0.135], [1.45, 0.1, 0.095, 0.1], [1.75, 0.12, 0.105, 0.115], [1.92, 0.12, 0.13, 0.14], [2.08, 0.1, 0.085, 0.085], [2.14, 0.09, 0.04, 0.035]],
    head: { z: 1.95, y: 0.12, r: 0.13 }, bill: { long: 0.2, deep: 0.05, color: 0x161514 }, tips: pointed, chord: 0.9,
    tail: { long: 1.6, wide: 0.36, fork: -0.08 }, legs: { color: 0x1c1a18, trail: 0, long: 0.6 }, neck: 1.55,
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
    tail: { long: 1.45, wide: 0.34, fork: -0.1 }, legs: { color: 0x151413, trail: 0, long: 0.5 }, neck: 2.1,
    back: 0xe6e4de, wing: 0xe4e2dc, quill: 0xdcd9d1, tail_: 0xe6e4de, belly: 0xdedbd3, crown: 0xe6e3da,
  },
  crane: {
    body: [[-0.95, 0.06, 0.03, 0.03], [-0.7, 0.04, 0.18, 0.18], [-0.15, -0.02, 0.29, 0.31], [0.35, -0.03, 0.27, 0.31], [0.7, 0.0, 0.16, 0.19], [0.95, 0.03, 0.08, 0.09], [1.5, 0.05, 0.058, 0.062], [1.95, 0.07, 0.06, 0.065], [2.1, 0.08, 0.085, 0.085], [2.24, 0.07, 0.055, 0.05], [2.28, 0.065, 0.03, 0.025]],
    head: { z: 2.12, y: 0.08, r: 0.085 }, bill: { long: 0.34, deep: 0.035, color: 0x3a3833 }, tips: fingered, chord: 1.02,
    tail: { long: 1.2, wide: 0.3, fork: -0.05 }, legs: { color: 0x26241f, trail: 1.75, long: 2.1 }, neck: 1.9,
    back: 0x84796b, wing: 0x8a7d6c, quill: 0x3c3834, tail_: 0x6d645a, belly: 0x8f8a80, crown: 0x9a958b,
    mark: (p, n, c) => {
      mix(c, 0x8a5a38, 0.55 * noise(p.x * 9 + 3, p.z * 7) * smooth(-0.3, 0.4, n.y) * smooth(0.8, 0.5, p.z))
      mix(c, 0x7c1f1a, smooth(2.1, 2.14, p.z) * smooth(0.2, 0.5, n.y))
    },
  },
}

/** Flat feathers with rounded ends, each with a raised shaft and its own two faces. */
class Plumage extends Coat {
  readonly flat = { position: [] as number[], normal: [] as number[], color: [] as number[], index: [] as number[], motion: [] as number[] }
  /** `end` is how much of its length goes into rounding off the tip. */
  quill(from: Point, to: Point, wide: number, color: number, { up = [0, 1, 0] as Point, end = 0.3, sag = 0, steps = 7, motion = 0, edge = 0.86, tip = color } = {}) {
    const a = new T.Vector3(...from), b = new T.Vector3(...to), way = b.clone().sub(a), u = new T.Vector3(...up)
    const side = way.clone().cross(u).normalize(), out = side.clone().cross(way).normalize(), long = way.length()
    const { flat } = this, first = flat.position.length / 3, p = new T.Vector3(), n = new T.Vector3(), c = new T.Color(), last = new T.Color(tip)
    for (let i = 0; i <= steps; i++) {
      // Closer together toward the tip, where the outline curves.
      const t = 1 - (1 - i / steps) ** 1.7, round = Math.max(0, (t - 1 + end) / end)
      const half = Math.max(0.06 * wide, wide * (0.55 + 0.45 * smooth(0, 0.3, t)) * Math.sqrt(Math.max(0, 1 - round * round)))
      const middle = a.clone().addScaledVector(way, t).addScaledVector(out, sag * long * 4 * t * (1 - t))
      // Above: rear edge, shaft, leading edge. Below: the same again.
      for (const [across, lift, face] of [[-1, 0, 1], [0, 0.09, 1], [1, 0, 1], [-1, 0, -1], [0, -0.03, -1], [1, 0, -1]] as const) {
        p.copy(middle).addScaledVector(side, across * half).addScaledVector(out, lift * wide)
        n.copy(out).multiplyScalar(face).addScaledVector(side, across * 0.28).normalize()
        c.set(color).lerp(last, smooth(0.6, 0.85, t)).multiplyScalar((across ? edge : 1) * (face < 0 ? 0.92 : 1))
        flat.position.push(p.x, p.y, p.z)
        flat.normal.push(n.x, n.y, n.z)
        flat.color.push(c.r, c.g, c.b)
        flat.motion.push(motion)
      }
      if (!i) continue
      const v = first + i * 6, w = v - 6
      for (const k of [0, 1]) flat.index.push(w + k, w + k + 1, v + k, w + k + 1, v + k + 1, v + k)
      for (const k of [3, 4]) flat.index.push(w + k, v + k, w + k + 1, w + k + 1, v + k, v + k + 1)
    }
  }
  finish(wings: [from: number, to: number]) {
    const g = super.geometry(), { flat } = this, base = this.vertexCount, whole = new T.BufferGeometry()
    for (const key of ['position', 'normal', 'color'] as const) whole.setAttribute(key, new T.Float32BufferAttribute([...g.attributes[key].array, ...flat[key]], 3))
    const count = base + flat.motion.length, index = [...g.index!.array, ...flat.index.map((i) => i + base)]
    whole.setIndex(new T.BufferAttribute(count > 65535 ? Uint32Array.from(index) : Uint16Array.from(index), 1))
    const motion = new Float32Array(count)
    motion.fill(1, ...wings)
    motion.set(flat.motion, base)
    g.dispose()
    return { g: whole, motion }
  }
}

const shaded = (hex: number, k: number) => tint.set(hex).multiplyScalar(k).getHex()

function trunk(bird: Plumage, look: Look, fine: boolean) {
  bird.loft(look.body.map(([z, y, w, h]) => [z, y, w, h, look.back]), 0, false, (p, n, c) => {
    mix(c, look.belly, smooth(0.35, -0.35, n.y))
    look.mark?.(p, n, c, 0)
    c.multiplyScalar(0.9 + 0.2 * noise(p.x * 31 + p.y * 17, p.z * 23))
  }, false, { sides: fine ? 20 : 8, subdivisions: fine ? 3 : 1 })
  bill(bird, look, 0, look.head.y, look.body[look.body.length - 1][0], fine)
}
function bill(bird: Plumage, { bill: { long, deep, color, hook = 0 }, head, iris, crown }: Look, x: number, y: number, z: number, fine: boolean, down = 0) {
  const at = (u: number, v: number): Point => [x, y + v - u * Math.sin(down), z + u * Math.cos(down)]
  bird.sweep([at(-0.09, -0.01), at(long * 0.45, 0), at(long * 0.85, -deep * 0.35), at(long, -deep * 0.3 - hook)], [deep * 1.25, deep, deep * (hook > 0.1 ? 0.75 : 0.5), deep * 0.08], color, 0, 0.2, undefined, fine ? 8 : 4, fine ? 9 : 3)
  if (fine) for (const d of [-1, 1]) {
    // Set into the side of the face, under a slight brow.
    const { r } = head, out = d * r * 0.83, back = z - Math.max(0.06, r * 0.55), high = y + r * 0.24
    if (iris) bird.oval([x + out, high, back], [r * 0.13, r * 0.155, r * 0.155], iris, 0, 0, 1, [9, 6])
    bird.oval([x + out * (iris ? 1.055 : 1), high, back], iris ? [r * 0.1, r * 0.085, r * 0.085] : [r * 0.13, r * 0.145, r * 0.145], 0x070605, 0, 0, 1, [8, 5])
    bird.oval([x + out * 0.93, high + r * 0.17, back + r * 0.02], [r * 0.19, r * 0.09, r * 0.3], shaded(crown, 0.86), 0.12, 0, 0, [8, 5])
  }
}

/** A bird in the air. The wing's flap and the bend of its wrist are left to the shader. */
export function plumage(kind: Bird, fine = true) {
  const look = looks[kind], bird = new Plumage(), { chord, tail, tips } = look
  trunk(bird, look, fine)
  const fan = fine ? 5 : 2
  for (let i = -fan; i <= fan; i++) {
    const u = i / fan
    bird.quill([u * 0.1, 0.02 - Math.abs(i) * 0.004, look.body[1][0] + 0.12], [u * tail.wide, -0.012 - Math.abs(u) * 0.03, -tail.long - tail.fork * u * u], tail.wide * (fine ? 0.27 : 0.5), look.tail_, { end: 0.16, steps: fine ? 6 : 2 })
  }
  for (const d of [-1, 1]) {
    if (look.legs.trail) {
      bird.sweep([[d * 0.08, -0.16, -0.5], [d * 0.07, -0.09, -1.3], [d * 0.06, -0.07, -0.9 - look.legs.trail]], [0.045, 0.024, 0.02], look.legs.color, 0, 0, undefined, 5, fine ? 6 : 2)
      bird.sweep([[d * 0.06, -0.07, -0.85 - look.legs.trail], [d * 0.05, -0.07, -1.18 - look.legs.trail]], [0.03, 0.008], look.legs.color, 0, 0, undefined, 4, 1)
    } else if (fine) {
      bird.oval([d * 0.12, -0.2, -0.56], [0.055, 0.045, 0.16], look.legs.color, 0.2)
      if (kind === 'eagle') for (let j = -1; j <= 1; j++) {
        const x = d * (0.114 + j * 0.038)
        bird.sweep([[x, -0.24, -0.66], [x, -0.29, -0.7], [x, -0.31, -0.63]], [0.018, 0.012, 0.001], 0x241e19)
      }
    }
  }
  const start = bird.vertexCount
  for (const d of [-1, 1]) {
    const at = (x: number, y: number, z: number): Point => [x * d, y, z]
    // The arm, thick along its leading edge and clothed in small feathers to the hand.
    bird.sweep([at(0.08, 0.07, 0.14), at(0.62, 0.11, 0.17), at(1.44, 0.088, 0.24), at(1.95, 0.066, 0.26), at(2.5, 0.05, 0.16)], [0.24 * chord, 0.215 * chord, 0.17 * chord, 0.1 * chord, 0.012], look.wing, 0, 0, [0, 1, 0], fine ? 12 : 6, fine ? 16 : 4)
    const inner = fine ? 14 : 5
    for (let j = 0; j < inner; j++) {
      const u = (j + 0.5) / inner, x = 0.24 + u * 1.66, end = -(0.68 + 0.05 * Math.sin(u * 3)) * chord + 0.08 * u
      bird.quill(at(x, 0.05, 0.12), at(x + 0.13, -0.035, end), fine ? 0.115 : 0.24, j % 2 ? look.quill : shaded(look.quill, 1.12), { end: 0.2, steps: fine ? 6 : 2, motion: 1, sag: 0.02, tip: kind === 'gull' ? 0xe8e8e4 : look.quill })
      if (!fine) continue
      // Two rows of coverts lie over the roots, and small ones over the arm.
      bird.quill(at(x - 0.02, 0.1, 0.16), at(x + 0.09, 0.045, end * 0.52), 0.12, shaded(look.wing, 0.9 + 0.1 * (j % 2)), { end: 0.4, steps: 6, motion: 1, tip: shaded(look.wing, 1.12) })
      bird.quill(at(x - 0.03, 0.16, 0.33), at(x + 0.05, 0.1, end * 0.2), 0.115, shaded(look.wing, 1 + 0.08 * (j % 2)), { end: 0.5, steps: 5, motion: 1, tip: shaded(look.wing, 1.15) })
    }
    const outer = tips.map((tip, j) => ({ tip, u: j / 9 })).filter((_, j) => fine || j % 2 || j === 8)
    for (const { tip: [x, z], u } of outer) {
      const curl = 0.015 + 0.13 * u * u, rx = 1.6 + 0.3 * u, rz = 0.17 + 0.05 * u
      const slot = tips === pointed ? 0.075 : 0.088
      bird.quill(at(rx, 0.06 + 0.002 * u, rz), at(x, 0.05 + curl, z), slot * (fine ? 1 : 1.5), look.quill, { end: tips === pointed ? 0.5 : 0.24, steps: fine ? 9 : 3, motion: 1, sag: -0.03, tip: kind === 'swan' ? look.quill : shaded(look.quill, 0.7) })
      if (fine) bird.quill(at(rx - 0.05, 0.095, rz + 0.04), at(rx + (x - rx) * 0.36, 0.085, rz + (z - rz) * 0.36), 0.1, look.wing, { end: 0.45, steps: 5, motion: 1 })
    }
  }
  return bird.finish([start, bird.vertexCount])
}

/** The same bird with its wings folded, standing at y 0 or sunk to its belly in water, looking about or with its head down. */
export function perched(kind: Fowl, down: boolean) {
  const look = looks[kind], bird = new Plumage(), { legs, neck } = look
  const chest = look.body.findIndex(([, , w], i) => i > 3 && w < 0.3), body = look.body.slice(0, chest + 1), shoulder = body[body.length - 1]
  // A gull's neck is too short to reach the beach, so the whole bird tips forward.
  const lift = legs.long + 0.36, level = kind === 'crane' ? 0.12 : 0.06, tilt = down && kind === 'gull' ? -0.27 : level
  bird.loft([...body.map(([z, y, w, h]): [number, number, number, number, number] => [z, lift + y * 0.5 + z * tilt, w * 1.04, h * 1.02, look.back]), [shoulder[0] + 0.1, lift + (shoulder[0] + 0.1) * tilt, 0.04, 0.05, look.back]], 0, false, (p, n, c) => {
    mix(c, look.belly, smooth(0.35, -0.35, n.y))
    look.mark?.(p, n, c, 0)
    c.multiplyScalar(0.9 + 0.2 * noise(p.x * 31 + p.y * 17, p.z * 23))
  }, false, { sides: 16, subdivisions: 2 })
  // The neck rises in an S, or reaches down to feed.
  const [sz, , sw] = shoulder, foot = lift + sz * tilt, thick = look.body[look.body.length - 4][2], r = look.head.r
  const reach = neck + 0.25, path: Point[] = down
    ? [[0, foot, sz - 0.2], [0, foot + 0.12, sz + 0.12 * reach], [0, foot * 0.62, sz + 0.42 * reach], [0, Math.max(r * 1.5, look.bill.long, foot - neck * 1.3), sz + 0.52 * reach]]
    : [[0, foot - 0.17, sz - 0.26], [0, foot + 0.12 * neck, sz + 0.12], [0, foot + 0.55 * neck, sz + 0.05], [0, foot + neck, sz + 0.1]]
  bird.sweep(path, neck < 1 ? [sw * 0.8, Math.max(thick, sw * 0.8), thick, Math.max(thick, r * 0.86)] : [sw * 0.85, Math.max(thick, sw * 0.62), thick, thick * 0.92], kind === 'gull' || kind === 'swan' ? look.belly : look.crown, 0, 0, undefined, 10, 12)
  const [, hy, hz] = path[3], lean = down ? 1.15 : 0.12
  bird.oval([0, hy + r * 0.1, hz + r * 0.35], [r * 0.92, r, r * 1.28], kind === 'crane' ? 0x94908a : look.crown, lean, 0, 0, [14, 10])
  if (kind === 'crane') bird.oval([0, hy + r * 0.62, hz + r * 0.85], [r * 0.6, r * 0.5, r * 0.7], 0x7c1f1a, lean, 0, 0, [8, 6])
  if (kind === 'goose') for (const d of [-1, 1]) bird.oval([d * r * 0.62, hy - r * 0.15, hz + r * 0.1], [r * 0.36, r * 0.72, r * 0.6], 0xe3dfd4, lean, 0, 0, [8, 6])
  if (kind === 'duck') bird.sweep([[0, foot + 0.3 * neck, sz + 0.1], [0, foot + 0.4 * neck, sz + 0.08]], [thick * 1.12, thick * 1.1], 0xd9d6cc, 0, 0, undefined, 10, 1)
  bill(bird, look, 0, hy + r * 0.05, hz + r * (down ? 0.8 : 1.45), true, down ? 1.2 : 0.1)
  for (const d of [-1, 1]) {
    const w = 0.4 * (kind === 'duck' || kind === 'hen' ? 1.25 : 1), back = body[0][0]
    // The folded wing: small feathers at the shoulder, then longer, the flight feathers crossed over the tail.
    for (const [row, from, to, y, size, hex] of [
      [5, 0.05, -0.75, 0.02, 0.13, look.quill], [5, 0.3, -0.35, 0.1, 0.14, look.wing], [4, 0.55, 0.0, 0.13, 0.14, look.wing],
    ] as const) for (let j = 0; j < row; j++) {
      const u = j / (row - 1), out = w * (0.9 - 0.5 * u), high = lift - 0.1 + y + u * 0.3
      // Its roots are down among the feathers of the breast.
      const long = hex === look.quill, end = to + (long ? back * 0.45 : 0) - 0.06 * j
      bird.quill([d * out * 0.72, high + from * tilt - 0.02, from + 0.16], [d * out * (long ? 0.5 : 0.92), high + (long ? 0.08 : 0) + (tilt - level) * end, end], size, shaded(hex, 0.92 + 0.1 * (j % 2)), { up: [d * (1 - 0.6 * u), 0.35 + u, 0], end: 0.35, steps: 5, tip: shaded(hex, 1.1) })
    }
    const x = d * 0.15, knee = legs.long * 0.52
    bird.sweep([[x, lift - 0.2, -0.05], [x, knee, -0.12], [x, 0.03, -0.02]], [0.07, 0.028, 0.024], legs.color, 0, 0, undefined, 5, 6)
    for (const k of [-1, 0, 1]) bird.sweep([[x, 0.03, -0.03], [x + k * 0.09, 0.012, 0.17]], [0.02, 0.012], legs.color, 0, 0, undefined, 4, 1)
  }
  for (let i = -2; i <= 2; i++) bird.quill([i * 0.04, lift + body[1][0] * tilt, body[1][0] + 0.2], [i * 0.09, lift - 0.05 + body[0][0] * tilt, -look.tail.long], 0.12, look.tail_, { end: 0.2, steps: 4 })
  return bird.finish([0, 0])
}
