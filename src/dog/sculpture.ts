import * as T from 'three'
import { noise, smooth } from '../land'
import { Coat } from '../wildlife/coat'
import { mix } from '../wildlife/features'
import { Axis, Clay, type Paint, type Point, type Skin } from '../wildlife/sculpt'

// The trunk and legs of the dog in one skin, standing square. Head, ruff and tail have their own.
// tools/wildlife/animals.mjs sculpts it into skin.json.

const charcoal = 0x302d30, sable = 0x967353, tan = 0xb98d60, cream = 0xeadabd
/** Where its joints rest: hip, knee, hock and paw of the right hind leg, then of the right fore leg. */
export const joints: Point[][] = [
  [[0.081, 0.421, -0.2], [0.085, 0.262, -0.158], [0.087, 0.116, -0.285], [0.087, 0.029, -0.238]],
  [[0.077, 0.421, 0.17], [0.078, 0.262, 0.104], [0.078, 0.116, 0.171], [0.078, 0.029, 0.183]],
]
/** The bones of the model (model.ts): the trunk, then after the head's, four for each leg. */
export const trunk = 0, firstLeg = 6
const bone = (front: number, part: number) => firstLeg + (front * 2 + 1) * 4 + part
const mirror = (b: number) => (b < firstLeg ? b : firstLeg + (Math.floor((b - firstLeg) / 4) ^ 1) * 4 + ((b - firstLeg) % 4))

function paint(p: T.Vector3, n: T.Vector3, out: Paint) {
  const { color: c } = out, z = p.z + 0.2, brindle = noise(p.x * 24 + p.y * 14, z * 16), fine = noise(p.x * 90, p.y * 70 + z * 80)
  const side = Math.abs(p.x), front = smooth(-0.05, 0.05, p.z), out_ = n.x * Math.sign(p.x)
  c.set(sable)
  mix(c, tan, smooth(0.42, 0.33, p.y) * (0.55 + 0.45 * brindle))
  // A charcoal saddle that spills over the shoulder and thigh, a cream bib, belly and stockings.
  mix(c, charcoal, smooth(-0.15, 0.51, n.y + 0.13 * Math.cos(z * 17) + (brindle - 0.5) * 0.46) * smooth(0.36, 0.44, p.y))
  mix(c, charcoal, 0.62 * smooth(0.31, 0.43, p.y + 0.05 * (brindle - 0.5)) * smooth(0.2, 0.8, out_) * smooth(0.055, 0.075, side))
  const bib = smooth(0.29, 0.48, z + (brindle - 0.5) * 0.052) * smooth(0.43, -0.12, n.y) * smooth(0.3, 0.36, p.y)
  mix(c, cream, Math.max(bib, smooth(-0.38, -0.8, n.y) * smooth(0.27, 0.32, p.y)))
  mix(c, cream, smooth(0.2, 0.1, p.y + 0.03 * (brindle - 0.5)))
  mix(c, cream, 0.55 * smooth(0.1, -0.5, out_) * smooth(0.36, 0.28, p.y))
  out.fur = 0.031 - 0.012 * smooth(0.36, 0.27, p.y) - 0.0125 * smooth(0.27, 0.1, p.y) - 0.003 * smooth(0.07, 0.03, p.y)
  // Longer behind the thigh and the foreleg.
  out.fur += 0.014 * smooth(-0.2, -0.8, n.z) * smooth(0.12, 0.2, p.y) * smooth(0.42, 0.34, p.y) * (0.5 + 0.5 * (1 - front))
  out.density = 1 + 0.4 * smooth(0.3, 0.45, z) + 0.7 * smooth(0.27, 0.15, p.y)
  out.frost = 0.3 * smooth(-0.1, 0.7, n.y) * smooth(0.36, 0.44, p.y)
  if (p.y < 0.3) out.lay.set(0, -1, -0.12)
  if (p.y < 0.06) out.lay.set(0, -0.35, 1)
  // Between the toes and round the pads.
  mix(c, 0x3a2f29, smooth(0.011, 0.004, p.y))
  c.multiplyScalar(0.84 + 0.22 * brindle + 0.14 * fine)
}

export function sculpt(out: Skin) {
  const clay = new Clay()
  clay.tube([[0, trunk]], new Axis(0.432, -0.2, 0), [
    [-0.115, 0, 0.014, 0.025, 0.025], [-0.075, 0.002, 0.078, 0.092, 0.1], [0.012, 0.007, 0.1, 0.11, 0.11], [0.123, 0.016, 0.086, 0.101, 0.1],
    [0.235, 0, 0.096, 0.122, 0.135], [0.34, -0.005, 0.11, 0.13, 0.155], [0.418, 0, 0.1, 0.13, 0.145], [0.481, 0.004, 0.072, 0.1, 0.115], [0.516, 0.016, 0.008, 0.018, 0.018],
  ], 0.03)
  const [hind, fore] = joints
  clay.rod([trunk, bone(1, 0)], [0.05, 0.5, 0.13], [0.074, 0.385, 0.155], 0.058, 0.047, 0.035, 0.66)
  clay.rod(bone(1, 0), [0.074, 0.39, 0.155], fore[1], 0.047, 0.031, 0.03, 0.8)
  clay.rod([trunk, bone(0, 0)], [0.05, 0.45, -0.2], [0.076, 0.35, -0.175], 0.088, 0.066, 0.04, 0.62)
  clay.rod(bone(0, 0), [0.076, 0.35, -0.175], hind[1], 0.066, 0.041, 0.035, 0.72)
  // The gaskin and the string of the hock.
  clay.rod(bone(0, 1), hind[1], hind[2], 0.039, 0.0185, 0.03, 0.8)
  clay.rod(bone(0, 1), [0.0865, 0.128, -0.296], [0.086, 0.23, -0.225], 0.0095, 0.018, 0.018, 0.75)
  clay.rod(bone(1, 1), fore[1], fore[2], 0.031, 0.0205, 0.02, 0.86)
  for (const [front, [, knee, hock, paw]] of [[0, hind], [1, fore]] as const) {
    clay.ball([bone(front, 0), bone(front, 1)], knee, front ? 0.03 : 0.036, 0.02)
    clay.ball([bone(front, 1), bone(front, 2)], [hock[0], hock[1], hock[2] - (front ? 0 : 0.004)], [0.0205, 0.024, 0.0225], 0.014)
    clay.rod(bone(front, 2), hock, [paw[0], 0.042, paw[2] - 0.004], 0.0185, 0.0195, 0.014, 0.92)
    clay.ball(bone(front, 3), [paw[0], 0.024, paw[2] + 0.01], [0.0275, 0.0235, 0.036], 0.016)
    for (const i of [-1.5, -0.5, 0.5, 1.5]) clay.ball(bone(front, 3), [paw[0] + i * 0.0155, 0.0165, paw[2] + 0.044 - i * i * 0.0045], [0.0092, 0.0165, 0.0185], 0.002)
  }
  clay.skin(out, 0.005, paint, { mirror, blend: 0.014 })
  // Flat soles, for standing on.
  for (let i = 1; i < out.position.length; i += 3) out.position[i] = Math.max(0, out.position[i])
  for (const front of [0, 1]) {
    const [x, , z] = joints[front][3], claws = new Coat()
    for (const i of [-1.5, -0.5, 0.5, 1.5]) claws.sweep([[x + i * 0.0155, 0.018, z + 0.055 - i * i * 0.0045], [x + i * 0.016, 0.015, z + 0.067 - i * i * 0.0045], [x + i * 0.016, 0.005, z + 0.073 - i * i * 0.0045]], [0.0042, 0.0034, 0.0008], 0x453a33, 0, 0.4, undefined, 6, 4)
    const g = claws.geometry()
    out.add(g.clone(), bone(front, 3)).add(g, mirror(bone(front, 3)), 0, true)
  }
}
