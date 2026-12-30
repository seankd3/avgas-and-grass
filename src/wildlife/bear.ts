import { smooth } from '../land'
import { bone, limb, mirrored, plain, type Frame } from './bones'
import { Coat } from './coat'
import { ears, eye, forms, mix, mottle, paws, spot, type Design, type Painter } from './features'
import { Axis, Clay, type Section, type Skin } from './sculpt'

const frame: Frame = {
  unit: 1,
  hips: [0.82, -0.5], chest: [0.84, 0], neck: [0.96, 0.52], nape: [1.0, 0.7], head: [1.04, 0.83], jaw: [0.985, 0.9],
  tail: [0.94, -0.76], ear: [0.118, 1.132, 0.86],
  hind: [[0.2, 0.78, -0.5], [0.2, 0.34, -0.64], [0.2, 0.085, -0.58]],
  fore: [[0.2, 0.8, 0.44], [0.2, 0.36, 0.47], [0.2, 0.085, 0.47]],
  nose: [0.89, 1.165], face: 0.34, feed: { face: 0.72, height: 0.12 }, girth: 0.36,
}
const spine = new Axis(0, 0, 0), throat = new Axis(0.95, 0.5, 0.2), skull = new Axis(1.04, 0.85, -0.32)
// The muzzle is laid out longer than it is, then drawn in.
const short = 0.8, drawn = (s: number) => (s > 0.17 ? 0.17 + (s - 0.17) * short : s)
const face = (x: number, h: number, s: number) => skull.at(x, h, drawn(s))
const brown = 0x523724, dark = 0x2c1d14, saddle = 0x3d291b, gold = 0x7a5a3a, muzzle = 0x7d5f44, black = 0x120e0c
const nostril = face(0.021, -0.026, 0.433), socket = face(0.066, 0.036, 0.158)

const paint: Painter = (p, n, out) => {
  const { color: c } = out, blotch = mottle(p, 7), fine = mottle(p, 30)
  const raw = skull.along(p.y, p.z), s = raw > 0.17 ? 0.17 + (raw - 0.17) / short : raw, h = skull.above(p.y, p.z), head = smooth(-0.04, 0.05, s)
  c.set(brown)
  mix(c, saddle, smooth(0.2, 0.9, n.y) * smooth(0.25, -0.2, p.z) * 0.8 + blotch * 0.7)
  mix(c, gold, smooth(0.02, 0.35, p.z) * smooth(0.95, 1.2, p.y + 0.12 * blotch) * 0.6 * (1 - head))
  const low = smooth(0.7, 0.36, p.y + 0.14 * blotch)
  mix(c, dark, Math.max(low, 0.6 * smooth(-0.1, -0.8, n.y)))
  // Longest over the hump and shoulders, where the wind parts it.
  out.fur = 0.07 + 0.04 * smooth(1.0, 1.25, p.y) * smooth(0, 0.3, p.z) - 0.035 * low
  out.density = 1.05
  out.frost = 0.55 * smooth(0.72, 1.0, p.y + 0.12 * blotch) * smooth(-0.9, 0.2, p.z) * (1 - 0.65 * head)
  if (head) {
    c.lerp(c.clone().set(0x68482f), head * 0.8)
    mix(c, muzzle, head * smooth(0.19, 0.28, s) * smooth(-0.075, -0.05, h))
    mix(c, 0x4a3323, head * 0.6 * smooth(0.02, 0.05, h) * smooth(0.18, 0.3, s))
    mix(c, dark, 0.7 * smooth(0.055, 0.02, Math.hypot(Math.abs(p.x) - 0.062, h - 0.036, s - 0.165)))
    out.fur += (0.04 * smooth(0.22, 0.0, s) + 0.011 * smooth(0.42, 0.34, s) + 0.003 - out.fur) * head
    out.lay.set(0, -0.2, -1)
  }
  // A small grainy pad, more matt than wet, and dark lips.
  const pad = smooth(0.4, 0.412, s + 0.35 * Math.max(0, h + 0.02)) * smooth(-0.062, -0.052, h) * smooth(0.052, 0.044, Math.abs(p.x))
  const lip = smooth(0.011, 0.005, Math.abs(h + 0.066 - 0.02 * smooth(0.2, 0.1, s))) * smooth(0.13, 0.17, s) * head
  mix(c, 0x1b1614, Math.max(pad, lip * 0.9, spot(p, socket, 0.024)))
  mix(c, 0x050404, Math.max(spot(p, nostril, 0.0145), pad * smooth(0.004, 0.0015, Math.abs(p.x)) * smooth(-0.01, -0.03, h)))
  if (pad > 0.5) out.fur = 0
  out.gloss = pad * 0.24
  c.multiplyScalar(1 + (0.45 + pad) * fine + 0.35 * blotch)
}

function body(clay: Clay) {
  const { hips, chest, neck, nape, head, jaw, tail } = bone
  clay.tube([[-0.42, hips], [0.06, chest]], spine, [
    [-0.83, 0.85, 0.03, 0.04, 0.04], [-0.79, 0.86, 0.17, 0.17, 0.15], [-0.66, 0.855, 0.275, 0.265, 0.26], [-0.42, 0.845, 0.335, 0.3, 0.35],
    [-0.1, 0.83, 0.36, 0.305, 0.37], [0.18, 0.845, 0.35, 0.35, 0.375], [0.42, 0.89, 0.315, 0.41, 0.38], [0.6, 0.92, 0.255, 0.32, 0.33], [0.74, 0.94, 0.15, 0.19, 0.2], [0.8, 0.94, 0.04, 0.05, 0.05],
  ], 0.08)
  clay.tube([[-0.05, chest], [0.08, neck], [0.18, neck], [0.27, nape], [0.4, head]], throat, [
    [-0.12, 0, 0.21, 0.25, 0.27], [0.1, 0, 0.215, 0.21, 0.25], [0.27, 0, 0.185, 0.165, 0.2], [0.38, 0, 0.15, 0.13, 0.15], [0.45, 0, 0.05, 0.05, 0.05],
  ], 0.09)
  clay.rod([chest, limb(3, 0)], [0.17, 0.98, 0.36], [0.215, 0.62, 0.47], 0.2, 0.125, 0.1, 0.72)
  clay.rod(limb(3, 0), [0.215, 0.62, 0.45], [0.2, 0.36, 0.47], 0.12, 0.085, 0.07, 0.92)
  clay.rod([hips, limb(1, 0)], [0.15, 0.84, -0.52], [0.215, 0.54, -0.42], 0.25, 0.15, 0.1, 0.7)
  clay.rod(limb(1, 0), [0.215, 0.54, -0.44], [0.2, 0.32, -0.62], 0.145, 0.085, 0.08, 0.85)
  for (const [leg, [, knee, ankle]] of [[1, frame.hind], [3, frame.fore]] as const) {
    clay.ball([limb(leg, 0), limb(leg, 1)], knee, 0.082, 0.04)
    clay.rod(limb(leg, 1), knee, [ankle[0], ankle[1] + 0.02, ankle[2]], 0.082, 0.074, 0.04, 0.95)
    // A broad flat foot with five toes in a shallow curve.
    clay.ball(limb(leg, 2), [ankle[0], 0.062, ankle[2] + 0.03], [0.085, 0.062, leg === 1 ? 0.14 : 0.11], 0.04)
    for (let i = -2; i <= 2; i++) clay.ball(limb(leg, 2), [ankle[0] + i * 0.036, 0.036, ankle[2] + 0.128 - i * i * 0.007], [0.0215, 0.036, 0.042], 0.012)
  }
  clay.ball(tail, [0, 0.92, -0.81], [0.045, 0.06, 0.04], 0.05)
  // A broad skull, dished between the eyes, and a long straight muzzle.
  clay.tube([[0, head]], skull, [
    [-0.16, 0, 0.05, 0.06, 0.06], [-0.09, 0, 0.13, 0.105, 0.12], [0.01, 0, 0.165, 0.115, 0.135], [0.1, -0.003, 0.143, 0.095, 0.12], [0.17, -0.014, 0.095, 0.068, 0.095],
    [0.24, -0.026, 0.084, 0.056, 0.074], [0.33, -0.028, 0.075, 0.054, 0.058], [0.395, -0.028, 0.061, 0.045, 0.043], [0.425, -0.03, 0.042, 0.036, 0.032], [0.438, -0.032, 0.02, 0.02, 0.015],
  ].map(([s, ...rest]) => [drawn(s), ...rest] as Section), 0.05)
  clay.ball(head, face(0.09, -0.035, 0.03), [0.07, 0.085, 0.1], 0.05)
  clay.ball(head, face(0.056, 0.055, 0.135), [0.04, 0.022, 0.05], 0.03)
  clay.ball(head, face(0, -0.012, 0.42), [0.042, 0.032, 0.024], 0.014, -0.3)
  clay.ball(head, face(0.03, -0.058, 0.37), [0.03, 0.018, 0.045], 0.015)
  clay.rod([jaw, jaw], face(0, -0.09, 0.12), face(0, -0.086, 0.35), 0.055, 0.03, 0.025, 1.25)
  clay.carve(face(0.079, 0.036, 0.168), [0.016, 0.0115, 0.0165], 0.004, 0.25)
  clay.carve(nostril, [0.0105, 0.0085, 0.013], 0.004, 0.3)
}

function sculpt(out: Skin) {
  const clay = new Clay()
  body(clay)
  clay.skin(out, 0.0098, paint, { mirror: mirrored })
  eye(out, face(0.0655, 0.0355, 0.158), 0.0135, 0x24130a, 1)
  ears(out, frame, { long: 0.088, wide: 0.112, up: [0.62, 1, -0.2], open: [0.35, 0.1, 1], back: 0x4a3222, inner: 0x2a1c14, rim: 0x7c5b3d, fur: 0.034, round: 1 })
  paws(out, frame, 0.093, black, 0xa08a68, [0.105, 0.05])
  // The canines, which show when the jaw drops.
  const upper = new Coat(), lower = new Coat()
  upper.tine(face(0.035, -0.055, 0.345), face(0.036, -0.098, 0.34), 0.0085, 0.002, 0xcfc2a0)
  lower.tine(face(0.027, -0.08, 0.34), face(0.029, -0.045, 0.35), 0.0085, 0.002, 0xcfc2a0)
  for (const [part, at] of [[upper, bone.head], [lower, bone.jaw]] as const) {
    const g = part.geometry()
    out.add(g.clone(), at).add(g, at, 0, true)
  }
}

export const bear: Design = {
  frame, sculpt, hair: 48000,
  forms: forms([
    { name: 'bull', share: 0.4, scale: 1.08, shape: plain },
    { name: 'cow', share: 0.6, scale: 0.92, shape: { neck: 0.92, head: 0.95, trunk: 0.96 } },
  ]),
}
