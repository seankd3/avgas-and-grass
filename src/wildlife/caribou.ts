import { smooth } from '../land'
import { bone, limb, mirrored, plain, type Frame } from './bones'
import { ears, eye, forms, hooves, mix, mottle, only, shanks, spot, type Design, type Painter } from './features'
import { Axis, Clay, type Point, type Skin } from './sculpt'

const frame: Frame = {
  unit: 0.663,
  hips: [0.96, -0.44], chest: [0.93, -0.02], neck: [1.0, 0.44], nape: [1.17, 0.66], head: [1.33, 0.86], jaw: [1.25, 0.9],
  tail: [1.05, -0.67], ear: [0.062, 1.385, 0.85],
  hind: [[0.1, 0.93, -0.44], [0.112, 0.485, -0.63], [0.112, 0.11, -0.555]],
  fore: [[0.115, 0.93, 0.44], [0.112, 0.42, 0.475], [0.112, 0.11, 0.465]],
  nose: [1.045, 1.18], face: 0.72, feed: { face: 1.15, height: 0.09 }, girth: 0.23,
}
const spine = new Axis(0, 0, 0), throat = new Axis(0.98, 0.4, 0.62), skull = new Axis(1.33, 0.86, -0.72)

const brown = 0x5b4433, dark = 0x3f2e23, umber = 0x75583f, cream = 0xd9cdb8, white = 0xe9e1d0, muzzle = 0xb9a992
const bone0 = 0x6d5138, bone1 = 0xa98c68, tip = 0xd8c7a6

const paint: Painter = (p, n, out) => {
  const { color: c } = out, blotch = mottle(p, 9), fine = mottle(p, 38)
  const s = skull.along(p.y, p.z), h = skull.above(p.y, p.z), up = throat.along(p.y, p.z)
  const head = smooth(-0.02, 0.05, s) * smooth(0.98, 1.05, p.y)
  c.set(brown)
  mix(c, umber, smooth(0.15, 0.9, n.y) * 0.55 + blotch * 0.5)
  // A dark line along the flank over a pale belly, a white rump, and the white cape of autumn.
  mix(c, dark, Math.exp(-(((p.y - 0.76 - 0.05 * blotch) / 0.09) ** 2)) * smooth(0.52, 0.3, p.z) * 0.75)
  const belly = smooth(0.72, 0.63, p.y + 0.05 * blotch) * smooth(0.45, 0.3, Math.abs(p.z + 0.02)) * smooth(0.3, -0.35, n.y)
  const rump = smooth(-0.6, -0.68, p.z + 0.06 * blotch) * smooth(0.6, 0.74, p.y)
  const cape = smooth(-0.06, 0.26, up + 0.16 * blotch) * smooth(0.45, 0.72, p.y) * smooth(0.36, 0.5, p.z + 0.16 * smooth(1.1, 0.85, p.y))
  mix(c, white, Math.max(belly, rump * 0.88))
  mix(c, cream, cape * (0.74 + 0.4 * fine))
  mix(c, umber, cape * smooth(0.2, 0.95, n.y) * 0.62)
  // Dark stockings with a pale ring above each hoof.
  const leg = smooth(0.7, 0.56, p.y)
  if (leg) {
    mix(c, dark, leg * (0.86 + 0.3 * blotch) * (1 - belly))
    mix(c, cream, leg * 0.4 * smooth(0.02, -0.05, n.x * Math.sign(p.x)) * (1 - 0.4 * smooth(0.45, 0.2, p.y)))
    mix(c, cream, 0.6 * smooth(0.095, 0.075, p.y) * smooth(0.03, 0.05, p.y))
  }
  out.fur = 0.032 + 0.075 * cape * smooth(0.35, -0.5, n.y) * smooth(1.25, 0.95, p.y)
  if (leg) out.fur += (0.012 - out.fur) * leg
  out.density = 1 - 0.35 * leg
  if (head) {
    c.lerp(c.clone().set(0x59412f), head)
    mix(c, 0x46332a, head * smooth(0.12, 0.24, s) * smooth(-0.01, 0.03, h))
    mix(c, cream, head * smooth(0.12, 0.02, s) * smooth(0.03, -0.05, h))
    mix(c, muzzle, head * smooth(0.27, 0.325, s))
    mix(c, 0x9c8a74, head * Math.exp(-(((s - 0.115) / 0.03) ** 2) - ((h - 0.012) / 0.022) ** 2))
    out.fur += (0.011 * smooth(0.37, 0.28, s) + 0.003 - out.fur) * head
    out.lay.set(0, -0.35, -1)
  }
  const wet = Math.max(spot(p, nostril, 0.017), smooth(0.366, 0.378, s) * smooth(-0.035, 0, h))
  mix(c, 0x17110e, Math.max(wet, spot(p, socket, 0.026)))
  // The mouth.
  mix(c, 0x241a15, smooth(0.0075, 0.003, Math.abs(h + 0.036 + 0.1 * (0.34 - s) * smooth(0.2, 0.34, s))) * smooth(0.23, 0.26, s) * smooth(0.375, 0.35, s) * head)
  out.gloss = wet * 0.3
  c.multiplyScalar(1 + 0.5 * fine + 0.3 * blotch)
}
const nostril = skull.at(0.03, 0.006, 0.352), socket = skull.at(0.064, 0.028, 0.125)

function body(clay: Clay) {
  const { hips, chest, neck, nape, head, tail } = bone
  clay.tube([[-0.36, hips], [0.06, chest]], spine, [
    [-0.71, 0.99, 0.02, 0.03, 0.03], [-0.67, 0.985, 0.1, 0.11, 0.13], [-0.56, 0.965, 0.168, 0.165, 0.2], [-0.4, 0.945, 0.2, 0.19, 0.24],
    [-0.18, 0.9, 0.232, 0.225, 0.28], [0.08, 0.89, 0.236, 0.245, 0.31], [0.28, 0.9, 0.206, 0.275, 0.315], [0.45, 0.915, 0.16, 0.24, 0.26],
    [0.58, 0.93, 0.11, 0.17, 0.19], [0.64, 0.93, 0.03, 0.05, 0.05],
  ])
  clay.tube([[-0.02, chest], [0.1, neck], [0.3, neck], [0.42, nape], [0.6, head]], throat, [
    [-0.12, 0, 0.1, 0.12, 0.18], [0.06, 0, 0.112, 0.14, 0.2], [0.25, 0, 0.09, 0.105, 0.17], [0.42, 0, 0.076, 0.088, 0.13], [0.56, 0.0, 0.068, 0.08, 0.1], [0.64, 0, 0.03, 0.04, 0.04],
  ], 0.06)
  // Shoulder and haunch, laid over the ribs.
  clay.rod(chest, [0.09, 1.07, 0.32], [0.128, 0.84, 0.47], 0.085, 0.08, 0.08, 0.62)
  clay.rod([chest, limb(3, 0)], [0.142, 0.86, 0.4], [0.118, 0.64, 0.42], 0.085, 0.056, 0.05, 0.62)
  clay.rod([hips, limb(1, 0)], [0.09, 0.98, -0.45], [0.13, 0.73, -0.36], 0.17, 0.09, 0.07, 0.62)
  clay.rod([hips, limb(1, 0)], [0.09, 0.93, -0.58], [0.112, 0.64, -0.57], 0.09, 0.045, 0.06, 0.7)
  shanks(clay, frame, [0.12, 0.665, 0.425], [0.124, 0.7, -0.4], { arm: 0.058, wrist: 0.033, cannon: 0.0235, joint: 0.029 }, { arm: 0.074, wrist: 0.034, cannon: 0.0245, joint: 0.03 })
  clay.chain(tail, [[0, 1.06, -0.66, 0.035], [0, 0.98, -0.73, 0.03], [0, 0.9, -0.74, 0.012]], 0.03)

  clay.tube([[0, head]], skull, [
    [-0.07, 0, 0.03, 0.04, 0.04], [-0.035, 0, 0.062, 0.068, 0.075], [0.04, 0.0, 0.074, 0.074, 0.096], [0.115, 0, 0.066, 0.064, 0.098],
    [0.19, -0.002, 0.05, 0.048, 0.078], [0.27, -0.004, 0.043, 0.041, 0.056], [0.335, -0.004, 0.048, 0.04, 0.046], [0.37, -0.008, 0.038, 0.03, 0.034], [0.385, -0.012, 0.012, 0.012, 0.012],
  ], 0.04)
  clay.ball(head, skull.at(0.036, -0.045, 0.075), [0.028, 0.05, 0.07], 0.03, 0.2) // cheek
  clay.ball(head, skull.at(0.052, 0.043, 0.1), [0.02, 0.014, 0.036], 0.018) // brow
  clay.ball(head, skull.at(0.056, 0.022, 0.125), 0.0205, 0.012) // lids
  clay.rod(bone.jaw, skull.at(0, -0.06, 0.1), skull.at(0, -0.042, 0.325), 0.03, 0.017, 0.02, 1.3)
  clay.carve(skull.at(0.078, 0.026, 0.131), [0.018, 0.0095, 0.0165], 0.004, 0.2)
  clay.carve(nostril, [0.011, 0.012, 0.009], 0.005, 0.6)
}

/** Antlers, given as places away from the brow. */
function antlers(out: Skin, cell: number, form: number, size: number, shapes: (branch: (...path: [...Point, number][]) => void, web: (at: Point, size: Point, roll?: number) => void) => void) {
  const clay = new Clay(), [, oy, oz] = skull.at(0, 0.06, 0.03)
  const at = ([x, y, z]: Point): Point => [0.036 + x * size, oy + y * size, oz + z * size]
  shapes((...path) => clay.chain(bone.head, path.map(([x, y, z, r]) => [...at([x, y, z]), r * (0.35 + 0.65 * size)]), 0.018),
    (p, r, roll = 0) => clay.ball(bone.head, at(p), [r[0], r[1] * size, r[2] * size], 0.03, 0, roll))
  clay.skin(out, cell, (p, n, look) => {
    const high = (p.y - oy) / (size * 1.05)
    look.color.set(bone0)
    mix(look.color, bone1, smooth(0.1, 0.75, high))
    mix(look.color, tip, smooth(0.75, 1.02, high) * 0.7)
    look.color.multiplyScalar(0.9 + 0.5 * mottle(p, 60))
    look.gloss = 0.26
    void n
  }, { form })
}

function sculpt(out: Skin) {
  const clay = new Clay()
  body(clay)
  clay.skin(out, 0.0095, paint, { mirror: mirrored })
  eye(out, skull.at(0.0565, 0.025, 0.128), 0.0175, 0x120a06)
  ears(out, frame, { long: 0.135, wide: 0.066, up: [0.86, 0.3, -0.42], open: [0.35, 0, 1], back: 0x85705a, inner: 0x5e4636, rim: cream })
  hooves(out, frame, 0.074)
  antlers(out, 0.0095, only(0), 1, (branch, web) => {
    // One long beam: back and out, then up and forward again into a hand of points.
    branch([0, 0, 0, 0.024], [0.03, 0.05, -0.05, 0.0205], [0.09, 0.17, -0.16, 0.019], [0.17, 0.35, -0.25, 0.018], [0.245, 0.55, -0.26, 0.0165], [0.29, 0.73, -0.16, 0.0155], [0.29, 0.87, -0.01, 0.015], [0.26, 0.96, 0.13, 0.013], [0.225, 1.0, 0.25, 0.006])
    branch([0.29, 0.75, -0.14, 0.013], [0.325, 0.88, -0.23, 0.011], [0.335, 0.97, -0.25, 0.005])
    branch([0.292, 0.85, -0.03, 0.013], [0.315, 0.99, -0.07, 0.01], [0.31, 1.09, -0.05, 0.005])
    branch([0.275, 0.92, 0.07, 0.013], [0.285, 1.04, 0.06, 0.01], [0.27, 1.14, 0.09, 0.005])
    branch([0.25, 0.97, 0.16, 0.012], [0.25, 1.07, 0.2, 0.009], [0.235, 1.14, 0.24, 0.005])
    web([0.293, 0.9, 0.0], [0.009, 0.06, 0.13])
    branch([0.24, 0.53, -0.255, 0.014], [0.26, 0.58, -0.33, 0.01], [0.265, 0.65, -0.37, 0.004])
    // The second branch reaches forward over the brow and ends in a smaller hand.
    branch([0.035, 0.06, -0.06, 0.018], [0.085, 0.13, 0.03, 0.015], [0.115, 0.19, 0.13, 0.014], [0.12, 0.23, 0.22, 0.012], [0.11, 0.24, 0.32, 0.005])
    branch([0.12, 0.21, 0.17, 0.012], [0.125, 0.29, 0.2, 0.009], [0.12, 0.36, 0.23, 0.004])
    branch([0.12, 0.225, 0.2, 0.012], [0.12, 0.29, 0.27, 0.009], [0.11, 0.33, 0.33, 0.004])
    branch([0.115, 0.19, 0.14, 0.011], [0.12, 0.165, 0.23, 0.008], [0.11, 0.15, 0.29, 0.004])
    web([0.12, 0.225, 0.2], [0.008, 0.04, 0.05])
    // The shovel stands on edge over the nose.
    branch([0, 0.005, 0.01, 0.018], [-0.012, 0.02, 0.09, 0.013], [-0.026, 0.045, 0.16, 0.012], [-0.03, 0.09, 0.23, 0.009], [-0.03, 0.12, 0.27, 0.004])
    branch([-0.028, 0.055, 0.18, 0.011], [-0.032, 0.04, 0.25, 0.009], [-0.032, 0.035, 0.3, 0.004])
    web([-0.03, 0.07, 0.2], [0.008, 0.045, 0.055])
  })
  antlers(out, 0.0085, only(1), 0.3, (branch) => {
    branch([0, 0, 0, 0.028], [0.08, 0.2, -0.22, 0.021], [0.2, 0.5, -0.38, 0.018], [0.28, 0.8, -0.3, 0.013], [0.3, 0.98, -0.12, 0.006])
    branch([0.25, 0.65, -0.35, 0.014], [0.29, 0.8, -0.5, 0.006])
    branch([0.05, 0.12, -0.12, 0.016], [0.12, 0.26, 0.06, 0.012], [0.14, 0.38, 0.12, 0.006])
  })
}

export const caribou: Design = {
  frame, sculpt, hair: 34000,
  forms: forms([
    { name: 'bull', share: 0.22, scale: 1, shape: plain },
    { name: 'cow', share: 0.55, scale: 0.82, shape: { neck: 0.78, head: 0.98, trunk: 0.95 } },
    { name: 'calf', share: 0.23, scale: 0.58, shape: { neck: 0.74, head: 1.12, trunk: 0.88 } },
  ]),
}
