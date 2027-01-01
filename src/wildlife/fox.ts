import { smooth } from '../land'
import { bone, limb, mirrored, plain, type Frame } from './bones'
import { ears, eye, forms, mix, mottle, paws, spot, type Design, type Painter } from './features'
import { Axis, Clay, type Skin } from './sculpt'

const frame: Frame = {
  unit: 0.246,
  hips: [0.345, -0.2], chest: [0.34, 0], neck: [0.365, 0.17], nape: [0.395, 0.23], head: [0.43, 0.285], jaw: [0.412, 0.315],
  tail: [0.365, -0.27], ear: [0.033, 0.457, 0.292],
  hind: [[0.045, 0.32, -0.19], [0.048, 0.145, -0.275], [0.048, 0.026, -0.245]],
  fore: [[0.048, 0.32, 0.165], [0.046, 0.15, 0.175], [0.046, 0.026, 0.178]],
  nose: [0.385, 0.435], face: 0.3, feed: { face: 0.75, height: 0.05 }, girth: 0.075,
}
const spine = new Axis(0, 0, 0), throat = new Axis(0.36, 0.155, 0.5), skull = new Axis(0.435, 0.29, -0.28)
const red = 0x8a4d2a, rust = 0x683820, gold = 0xa36c44, white = 0xe3d8c2, black = 0x1c1613
const nose = skull.at(0, -0.004, 0.142), socket = skull.at(0.03, 0.012, 0.055)

const paint: Painter = (p, n, out) => {
  const { color: c } = out, blotch = mottle(p, 26), fine = mottle(p, 90), side = Math.abs(p.x)
  const s = skull.along(p.y, p.z), h = skull.above(p.y, p.z), head = smooth(-0.02, 0.012, s) * smooth(0.3, 0.33, p.y)
  c.set(red)
  mix(c, rust, smooth(0.35, 0.95, n.y) * 0.75 + blotch * 0.6)
  mix(c, gold, smooth(0.35, -0.25, n.y) * 0.6)
  const bib = smooth(0.12, 0.2, p.z) * smooth(0.15, -0.45, n.y - 0.35 * n.z) * smooth(0.24, 0.27, p.y)
  mix(c, white, Math.max(bib, smooth(0.275, 0.255, p.y) * smooth(0.2, 0.12, Math.abs(p.z)) * smooth(-0.2, -0.7, n.y) * 0.7))
  const low = smooth(0.2, 0.13, p.y + 0.03 * blotch) * smooth(-0.32, -0.29, p.z)
  mix(c, black, low)
  out.fur = 0.032 - 0.024 * low
  out.density = 1.1
  // The brush, darker along its top and white at the tip.
  const brush = smooth(-0.29, -0.36, p.z)
  if (brush) {
    mix(c, 0x9a5a34, brush * 0.6)
    mix(c, black, brush * smooth(-0.1, 0.8, n.y) * 0.45)
    mix(c, white, smooth(-0.585, -0.62, p.z + 0.02 * blotch))
    out.fur += (0.055 - out.fur) * brush
    out.lay.set(0, -0.35, -1)
  }
  if (head) {
    out.fur += (0.012 * smooth(0.12, 0.05, s) + 0.002 - out.fur) * head
    out.lay.set(0, -0.1, -1)
    // White cheeks and muzzle sides, a dark tear line.
    mix(c, white, head * smooth(0.0, -0.012, h - 0.004 * blotch) * smooth(-0.015, 0.02, s))
    mix(c, 0x3a2418, head * 0.75 * smooth(0.013, 0.004, Math.abs(h - 0.002 + 0.25 * (s - 0.06))) * smooth(0.055, 0.075, s) * smooth(0.125, 0.1, s) * smooth(0.006, 0.014, side))
  }
  const wet = smooth(0.0115, 0.0085, Math.hypot(p.x, p.y - nose[1], (p.z - nose[2]) * 0.9))
  mix(c, 0x0c0908, Math.max(wet, spot(p, socket, 0.0125)))
  mix(c, 0x1d1411, smooth(0.0028, 0.001, Math.abs(h + 0.0165)) * smooth(0.06, 0.075, s) * smooth(0.145, 0.138, s) * head)
  out.gloss = wet * 0.5
  if (wet) out.fur = 0
  c.multiplyScalar(1 + 0.4 * fine + 0.35 * blotch)
}

function body(clay: Clay) {
  const { hips, chest, neck, nape, head, jaw, tail } = bone
  clay.tube([[-0.17, hips], [0.03, chest]], spine, [
    [-0.29, 0.345, 0.012, 0.015, 0.02], [-0.27, 0.343, 0.045, 0.045, 0.055], [-0.19, 0.337, 0.063, 0.063, 0.07], [-0.06, 0.332, 0.064, 0.063, 0.07],
    [0.06, 0.33, 0.068, 0.068, 0.086], [0.16, 0.335, 0.06, 0.07, 0.085], [0.22, 0.342, 0.044, 0.052, 0.06], [0.25, 0.343, 0.012, 0.015, 0.018],
  ], 0.02)
  clay.tube([[-0.01, chest], [0.03, neck], [0.08, neck], [0.12, nape], [0.16, head]], throat, [
    [-0.05, 0, 0.044, 0.05, 0.062], [0.03, 0, 0.05, 0.05, 0.062], [0.1, 0, 0.047, 0.043, 0.053], [0.15, 0, 0.038, 0.034, 0.04], [0.17, 0, 0.012, 0.012, 0.012],
  ], 0.022)
  clay.rod([chest, limb(3, 0)], [0.042, 0.36, 0.13], [0.052, 0.255, 0.165], 0.036, 0.026, 0.025, 0.66)
  clay.rod([hips, limb(1, 0)], [0.036, 0.345, -0.2], [0.052, 0.245, -0.165], 0.06, 0.034, 0.025, 0.62)
  clay.rod(limb(1, 0), [0.052, 0.25, -0.17], [0.048, 0.15, -0.268], 0.03, 0.0125, 0.02, 0.75)
  clay.rod(limb(3, 0), [0.052, 0.255, 0.165], [0.046, 0.15, 0.176], 0.024, 0.0145, 0.016, 0.85)
  for (const [leg, [, knee, ankle]] of [[1, frame.hind], [3, frame.fore]] as const) {
    clay.ball([limb(leg, 0), limb(leg, 1)], knee, 0.0135, 0.008)
    clay.rod(limb(leg, 1), knee, ankle, 0.0125, 0.0125, 0.008, 0.9)
    clay.ball(limb(leg, 2), [ankle[0], 0.018, ankle[2] + 0.014], [0.0175, 0.0165, 0.03], 0.01)
    for (const i of [-1.5, -0.5, 0.5, 1.5]) clay.ball(limb(leg, 2), [ankle[0] + i * 0.0095, 0.0125, ankle[2] + 0.041 - i * i * 0.003], [0.0062, 0.0105, 0.0125], 0.003)
  }
  clay.chain(tail, [[0, 0.365, -0.26, 0.018], [0, 0.335, -0.34, 0.03], [0, 0.275, -0.44, 0.04], [0, 0.215, -0.55, 0.04], [0, 0.185, -0.63, 0.024], [0, 0.18, -0.67, 0.006]], 0.02)
  clay.tube([[0, head]], skull, [
    [-0.036, 0, 0.012, 0.014, 0.014], [-0.02, 0, 0.037, 0.03, 0.032], [0.012, 0, 0.047, 0.034, 0.036], [0.04, -0.001, 0.039, 0.028, 0.032],
    [0.062, -0.004, 0.026, 0.02, 0.024], [0.09, -0.007, 0.0185, 0.0135, 0.0165], [0.12, -0.008, 0.0145, 0.0105, 0.0125], [0.138, -0.0085, 0.0105, 0.009, 0.0085], [0.146, -0.009, 0.004, 0.004, 0.004],
  ], 0.012)
  clay.ball(head, nose, [0.0095, 0.0078, 0.0075], 0.003)
  clay.ball(head, skull.at(0.027, 0.0175, 0.045), [0.011, 0.006, 0.014], 0.006)
  clay.rod(jaw, skull.at(0, -0.021, 0.05), skull.at(0, -0.0185, 0.122), 0.0095, 0.0065, 0.006, 1.1)
  clay.carve(skull.at(0.037, 0.0115, 0.058), [0.0075, 0.0045, 0.0075], 0.002, 0.2)
}

function sculpt(out: Skin) {
  const clay = new Clay()
  body(clay)
  clay.skin(out, 0.0042, paint, { mirror: mirrored, blend: 0.008 })
  eye(out, skull.at(0.0275, 0.0115, 0.057), 0.006, 0x8a5514, 0.62)
  ears(out, frame, { long: 0.064, wide: 0.047, up: [0.36, 1, -0.12], open: [0.42, 0.05, 1], back: black, inner: 0x6b5546, rim: 0xd9c9ac, fur: 0.012 })
  paws(out, frame, 0.017, black, 0x2c241e, [0.011, 0.009])
}

export const fox: Design = {
  frame, sculpt, hair: 36000,
  forms: forms([
    { name: 'bull', share: 0.5, scale: 1, shape: plain },
    { name: 'cow', share: 0.5, scale: 0.92, shape: { neck: 0.95, head: 0.96, trunk: 0.96 } },
  ]),
}
