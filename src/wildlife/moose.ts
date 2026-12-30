import { smooth } from '../land'
import { bone, limb, mirrored, plain, type Frame } from './bones'
import { ears, eye, forms, hooves, mix, mottle, only, shanks, spot, type Design, type Painter } from './features'
import { Axis, Clay, type Skin } from './sculpt'

const frame: Frame = {
  unit: 1,
  hips: [1.5, -0.7], chest: [1.5, 0], neck: [1.6, 0.68], nape: [1.78, 0.92], head: [1.93, 1.14], jaw: [1.82, 1.2],
  tail: [1.62, -1.0], ear: [0.11, 2.0, 1.08],
  hind: [[0.155, 1.46, -0.7], [0.165, 0.76, -0.97], [0.165, 0.17, -0.86]],
  fore: [[0.17, 1.45, 0.62], [0.165, 0.74, 0.66], [0.165, 0.17, 0.645]],
  nose: [1.4, 1.62], face: 0.66, feed: { face: 1.2, height: 0.13 }, girth: 0.36,
}
const spine = new Axis(0, 0, 0), throat = new Axis(1.6, 0.6, 0.56), skull = new Axis(1.95, 1.13, -0.64)

const brown = 0x38271c, black = 0x1a120e, back = 0x4d3725, hump = 0x5f4630, leg = 0x887a68, face = 0x46352a, muzzle = 0x6e5b4b
const nostril = skull.at(0.082, -0.03, 0.665), socket = skull.at(0.107, 0.035, 0.15)

const paint: Painter = (p, n, out) => {
  const { color: c } = out, blotch = mottle(p, 6), fine = mottle(p, 26)
  const s = skull.along(p.y, p.z), h = skull.above(p.y, p.z)
  const head = smooth(-0.06, 0.06, s) * smooth(1.2, 1.32, p.y) * smooth(0.95, 1.1, p.z + 0.4 * (p.y - 1.5))
  c.set(brown)
  // Grizzled along the back and paler over the hump, nearly black below.
  mix(c, back, smooth(-0.1, 0.9, n.y) + blotch * 0.5)
  mix(c, hump, smooth(1.7, 2.0, p.y + 0.1 * blotch) * smooth(-0.35, 0.15, p.z) * smooth(1.05, 0.7, p.z) * 0.8)
  mix(c, black, smooth(1.3, 0.98, p.y + 0.1 * blotch) * 0.8)
  const low = smooth(1.02, 0.78, p.y + 0.1 * blotch)
  if (low) mix(c, leg, low * (0.55 + 0.45 * smooth(0.6, -0.4, n.x * Math.sign(p.x))) * (1 - 0.35 * smooth(0.35, 0.12, p.y)))
  out.fur = 0.05 + 0.05 * smooth(1.75, 2.0, p.y) * smooth(-0.4, 0.2, p.z) + 0.03 * smooth(0.2, -0.7, n.y) * smooth(0.5, 0.8, p.z)
  out.fur += (0.014 - out.fur) * low
  out.density = 1 - 0.3 * low
  out.frost = 0.22 * smooth(0.1, 0.9, n.y) * (1 - low)
  if (head) {
    c.lerp(c.clone().set(face), head)
    mix(c, muzzle, head * smooth(0.36, 0.56, s) * smooth(0.12, 0.0, h))
    mix(c, black, head * 0.55 * smooth(0.02, 0.07, h) * smooth(0.12, 0.4, s))
    mix(c, 0x8a7866, head * smooth(-0.06, -0.12, h) * smooth(0.5, 0.62, s) * 0.7)
    out.fur += (0.017 * smooth(0.68, 0.45, s) + 0.005 - out.fur) * head
    out.frost *= 1 - head
    out.lay.set(0, -0.25, -1)
  }
  // The bare patch between the nostrils is small. The rest of the great nose is furred.
  const wet = Math.max(spot(p, nostril, 0.035), smooth(0.725, 0.745, s) * smooth(-0.12, -0.07, h) * smooth(0.045, 0.02, Math.abs(p.x)))
  mix(c, 0x0d0908, Math.max(wet, spot(p, socket, 0.042)))
  mix(c, 0x140e0b, smooth(0.014, 0.005, Math.abs(h + 0.105 + 0.12 * (s - 0.4))) * smooth(0.36, 0.42, s) * smooth(0.74, 0.68, s) * head)
  out.gloss = wet * 0.3
  c.multiplyScalar(1 + 0.55 * fine + 0.35 * blotch)
}

function body(clay: Clay) {
  const { hips, chest, neck, nape, head, jaw, tail } = bone
  clay.tube([[-0.5, hips], [0.1, chest]], spine, [
    [-1.1, 1.52, 0.03, 0.04, 0.05], [-1.05, 1.51, 0.14, 0.15, 0.19], [-0.9, 1.49, 0.255, 0.25, 0.3], [-0.62, 1.47, 0.31, 0.32, 0.36],
    [-0.25, 1.43, 0.345, 0.4, 0.41], [0.1, 1.43, 0.345, 0.47, 0.46], [0.42, 1.47, 0.3, 0.56, 0.48], [0.64, 1.5, 0.235, 0.52, 0.45],
    [0.84, 1.52, 0.16, 0.36, 0.33], [0.95, 1.52, 0.04, 0.08, 0.08],
  ], 0.08)
  clay.tube([[-0.05, chest], [0.12, neck], [0.32, neck], [0.46, nape], [0.66, head]], throat, [
    [-0.2, 0, 0.14, 0.26, 0.3], [0.06, 0, 0.165, 0.27, 0.32], [0.3, 0, 0.145, 0.2, 0.27], [0.5, 0, 0.125, 0.16, 0.22], [0.66, 0, 0.1, 0.12, 0.15], [0.72, 0, 0.04, 0.05, 0.06],
  ], 0.09)
  clay.rod(chest, [0.13, 1.72, 0.42], [0.19, 1.34, 0.64], 0.14, 0.12, 0.12, 0.6)
  clay.rod([chest, limb(3, 0)], [0.2, 1.38, 0.56], [0.175, 1.05, 0.6], 0.13, 0.085, 0.08, 0.66)
  clay.rod([hips, limb(1, 0)], [0.14, 1.55, -0.7], [0.19, 1.16, -0.56], 0.26, 0.14, 0.11, 0.62)
  clay.rod([hips, limb(1, 0)], [0.14, 1.46, -0.9], [0.165, 1.0, -0.88], 0.14, 0.07, 0.09, 0.7)
  shanks(clay, frame, [0.175, 1.08, 0.6], [0.18, 1.1, -0.62], { arm: 0.088, wrist: 0.055, cannon: 0.037, joint: 0.046 }, { arm: 0.112, wrist: 0.056, cannon: 0.039, joint: 0.048 })
  clay.chain(tail, [[0, 1.62, -1.02, 0.04], [0, 1.52, -1.1, 0.03], [0, 1.44, -1.11, 0.012]], 0.04)
  // A long face that falls from the brow and swells into the great overhanging nose.
  clay.tube([[0, head]], skull, [
    [-0.13, 0, 0.04, 0.05, 0.06], [-0.07, 0, 0.1, 0.095, 0.12], [0.05, 0, 0.12, 0.1, 0.165], [0.17, 0, 0.105, 0.088, 0.165],
    [0.32, -0.012, 0.078, 0.075, 0.125], [0.45, -0.018, 0.078, 0.082, 0.1], [0.57, -0.03, 0.096, 0.095, 0.1], [0.67, -0.055, 0.098, 0.09, 0.085], [0.73, -0.085, 0.072, 0.07, 0.06], [0.765, -0.11, 0.02, 0.025, 0.02],
  ], 0.05)
  clay.ball(head, skull.at(0.06, -0.07, 0.1), [0.05, 0.095, 0.12], 0.05, 0.2)
  clay.ball(head, skull.at(0.082, 0.062, 0.12), [0.036, 0.026, 0.065], 0.03)
  clay.ball(head, skull.at(0.092, 0.03, 0.148), 0.034, 0.02)
  clay.rod([head, jaw], skull.at(0, -0.11, 0.2), skull.at(0, -0.128, 0.56), 0.055, 0.05, 0.03, 1.1)
  clay.ball(jaw, skull.at(0, -0.14, 0.58), [0.055, 0.045, 0.07], 0.03)
  clay.carve(skull.at(0.126, 0.034, 0.155), [0.027, 0.015, 0.028], 0.006, 0.2)
  clay.carve(nostril, [0.026, 0.02, 0.03], 0.01, 0.5)
}

/** The flap of skin and long hair under the throat, part of the neck it grows from. */
function bell(out: Skin, form: number, size: number) {
  const clay = new Clay()
  clay.chain([bone.neck, bone.nape], [[0, 1.66, 0.93, 0.075], [0, 1.5, 0.98, 0.07 * size], [0, 1.5 - 0.17 * size, 1.0, 0.055 * size], [0, 1.5 - 0.33 * size, 0.99, 0.02]], 0.05, 0.5)
  clay.skin(out, 0.012, (p, n, look) => {
    look.color.set(black)
    mix(look.color, brown, smooth(1.4, 1.62, p.y))
    look.fur = 0.05 + 0.07 * smooth(1.55, 1.25, p.y)
    look.lay.set(0, -1, 0)
    void n
  }, { form, mirror: mirrored })
}

function antlers(out: Skin) {
  const clay = new Clay(), { head } = bone
  clay.chain(head, [[0.06, 2.0, 1.12, 0.04], [0.15, 2.055, 1.09, 0.034], [0.27, 2.09, 1.07, 0.034], [0.38, 2.12, 1.05, 0.045]], 0.04)
  // A broad cupped blade lying back from the beam, thickest at its root.
  clay.ball(head, [0.5, 2.17, 0.98], [0.2, 0.021, 0.17], 0.07, 0.1, 0.35)
  clay.ball(head, [0.645, 2.28, 0.93], [0.19, 0.017, 0.21], 0.07, 0.16, 0.85)
  clay.ball(head, [0.56, 2.24, 0.8], [0.15, 0.017, 0.14], 0.07, 0.3, 0.6)
  const point = (x: number, y: number, z: number, u: number, v: number, w: number, r = 0.021) =>
    clay.chain(head, [[x, y, z, r * 1.35], [x + u * 0.55, y + v * 0.45, z + w * 0.55, r], [x + u, y + v, z + w, r * 0.42]], 0.045)
  // A few blunt points round the outer and rear edge.
  point(0.6, 2.23, 1.09, 0.09, 0.09, 0.13)
  point(0.68, 2.3, 1.05, 0.11, 0.14, 0.07)
  point(0.74, 2.37, 0.97, 0.09, 0.17, 0.01, 0.023)
  point(0.74, 2.38, 0.86, 0.08, 0.17, -0.07, 0.023)
  point(0.68, 2.34, 0.76, 0.06, 0.14, -0.13)
  point(0.58, 2.27, 0.69, 0.03, 0.1, -0.14)
  point(0.46, 2.2, 0.7, -0.02, 0.06, -0.12, 0.018)
  // The brow palm reaches forward over the face.
  clay.chain(head, [[0.25, 2.085, 1.08, 0.034], [0.29, 2.12, 1.19, 0.03], [0.29, 2.17, 1.3, 0.026]], 0.04)
  clay.ball(head, [0.29, 2.17, 1.3], [0.075, 0.018, 0.09], 0.05, 0.5, -0.2)
  point(0.32, 2.2, 1.35, 0.05, 0.08, 0.12, 0.018)
  point(0.28, 2.2, 1.37, -0.01, 0.07, 0.15, 0.018)
  point(0.24, 2.17, 1.33, -0.07, 0.05, 0.11, 0.016)
  clay.skin(out, 0.0115, (p, n, look) => {
    const far = Math.abs(p.x) + 0.6 * Math.max(0, p.y - 2.1)
    look.color.set(0x4a3625)
    mix(look.color, 0x8a7355, smooth(0.15, 0.5, far))
    mix(look.color, 0xc9b693, smooth(0.8, 1.05, far) * 0.8 + smooth(1.42, 1.5, p.z) * 0.8)
    // Veins that fed the velvet have left grooves.
    look.color.multiplyScalar(0.95 + 0.45 * mottle(p, 30) + 0.2 * mottle(p, 90))
    look.gloss = 0.2
    void n
  }, { form: only(0) })
}

function sculpt(out: Skin) {
  const clay = new Clay()
  body(clay)
  clay.skin(out, 0.0135, paint, { mirror: mirrored })
  eye(out, skull.at(0.093, 0.034, 0.151), 0.028, 0x1c0f08)
  ears(out, frame, { long: 0.25, wide: 0.12, up: [0.93, 0.2, -0.36], open: [0.3, 0, 1], back: 0x46362a, inner: 0x4d3a2c, rim: 0x94826e, fur: 0.03 })
  hooves(out, frame, 0.108, 0x1d1814)
  bell(out, only(0), 1)
  bell(out, only(1), 0.5)
  antlers(out)
}

export const moose: Design = {
  frame, sculpt, hair: 40000,
  forms: forms([
    { name: 'bull', share: 0.36, scale: 1, shape: plain },
    { name: 'cow', share: 0.44, scale: 0.88, shape: { neck: 0.82, head: 0.96, trunk: 0.97 } },
    { name: 'calf', share: 0.2, scale: 0.6, shape: { neck: 0.72, head: 0.98, trunk: 0.84 } },
  ]),
}
