import { smooth } from '../land'
import { bone, limb, mirrored, plain, type Frame } from './bones'
import { ears, eye, forms, hooves, mix, mottle, only, shanks, spot, type Design, type Painter } from './features'
import { Axis, Clay, type Point, type Skin } from './sculpt'

const frame: Frame = {
  unit: 0.49,
  hips: [0.76, -0.34], chest: [0.75, 0], neck: [0.8, 0.32], nape: [0.95, 0.45], head: [1.08, 0.54], jaw: [1.02, 0.58],
  tail: [0.84, -0.52], ear: [0.052, 1.1, 0.505],
  hind: [[0.085, 0.72, -0.34], [0.09, 0.36, -0.48], [0.09, 0.085, -0.42]],
  fore: [[0.09, 0.72, 0.31], [0.09, 0.33, 0.34], [0.09, 0.085, 0.335]],
  nose: [0.92, 0.735], face: 0.75, feed: { face: 1.2, height: 0.07 }, girth: 0.19,
}
const spine = new Axis(0, 0, 0), throat = new Axis(0.8, 0.29, 0.86), skull = new Axis(1.09, 0.545, -0.76)
const white = 0xe2dccd, stained = 0xc8b795, shade = 0xb3a896
const nostril = skull.at(0.02, 0.004, 0.226), socket = skull.at(0.053, 0.022, 0.085)

const paint: Painter = (p, n, out) => {
  const { color: c } = out, blotch = mottle(p, 10), fine = mottle(p, 44)
  const s = skull.along(p.y, p.z), h = skull.above(p.y, p.z), head = smooth(-0.03, 0.03, s) * smooth(0.82, 0.88, p.y)
  c.set(white)
  // White, but a mountain leaves its mark on knees, flanks and belly.
  mix(c, stained, 0.35 * smooth(0.62, 0.3, p.y) + 0.5 * Math.max(0, blotch) + 0.25 * smooth(0, -0.8, n.y))
  mix(c, shade, 0.35 * smooth(0.1, -0.3, fine))
  const low = smooth(0.52, 0.42, p.y)
  out.fur = 0.042 - 0.03 * low
  out.density = 1.1
  if (head) {
    out.fur += (0.012 * smooth(0.21, 0.13, s) + 0.003 - out.fur) * head
    out.lay.set(0, -0.35, -1)
    mix(c, 0x8f8071, head * smooth(0.2, 0.235, s) * 0.7)
  }
  const wet = Math.max(spot(p, nostril, 0.011), smooth(0.236, 0.243, s) * smooth(-0.015, 0, h))
  mix(c, 0x241b17, Math.max(wet, 0.8 * spot(p, socket, 0.02)))
  mix(c, 0x4a3d35, smooth(0.005, 0.002, Math.abs(h + 0.024 + 0.12 * (0.22 - s) * smooth(0.12, 0.2, s))) * smooth(0.14, 0.16, s) * smooth(0.24, 0.225, s) * head)
  out.gloss = wet * 0.25
  c.multiplyScalar(1 + 0.22 * fine + 0.12 * blotch)
}

function body(clay: Clay) {
  const { hips, chest, neck, nape, head, tail } = bone
  clay.tube([[-0.28, hips], [0.05, chest]], spine, [
    [-0.55, 0.79, 0.02, 0.03, 0.03], [-0.52, 0.785, 0.085, 0.085, 0.11], [-0.42, 0.765, 0.14, 0.145, 0.17], [-0.26, 0.74, 0.165, 0.17, 0.19],
    [-0.05, 0.71, 0.18, 0.185, 0.215], [0.14, 0.71, 0.175, 0.195, 0.22], [0.31, 0.73, 0.142, 0.19, 0.2], [0.43, 0.75, 0.1, 0.135, 0.145], [0.49, 0.75, 0.03, 0.04, 0.04],
  ], 0.05)
  clay.tube([[-0.02, chest], [0.07, neck], [0.17, neck], [0.25, nape], [0.37, head]], throat, [
    [-0.1, 0, 0.085, 0.11, 0.14], [0.05, 0, 0.096, 0.105, 0.14], [0.18, 0, 0.082, 0.085, 0.115], [0.3, 0, 0.068, 0.068, 0.085], [0.38, 0, 0.055, 0.055, 0.06], [0.41, 0, 0.02, 0.02, 0.02],
  ], 0.045)
  clay.rod(chest, [0.075, 0.86, 0.23], [0.105, 0.68, 0.33], 0.07, 0.062, 0.06, 0.62)
  clay.rod([chest, limb(3, 0)], [0.112, 0.7, 0.29], [0.095, 0.5, 0.31], 0.068, 0.045, 0.04, 0.66)
  clay.rod([hips, limb(1, 0)], [0.075, 0.78, -0.34], [0.105, 0.57, -0.27], 0.135, 0.075, 0.055, 0.62)
  clay.rod([hips, limb(1, 0)], [0.075, 0.74, -0.44], [0.09, 0.5, -0.43], 0.075, 0.038, 0.045, 0.7)
  shanks(clay, frame, [0.097, 0.52, 0.31], [0.1, 0.55, -0.3], { arm: 0.047, wrist: 0.029, cannon: 0.0205, joint: 0.025 }, { arm: 0.06, wrist: 0.029, cannon: 0.021, joint: 0.026 })
  clay.chain(tail, [[0, 0.84, -0.52, 0.025], [0, 0.79, -0.565, 0.022], [0, 0.75, -0.57, 0.01]], 0.02)
  clay.tube([[0, head]], skull, [
    [-0.06, 0, 0.025, 0.03, 0.03], [-0.03, 0, 0.052, 0.056, 0.06], [0.03, 0, 0.062, 0.058, 0.076], [0.09, 0, 0.053, 0.048, 0.072],
    [0.15, -0.002, 0.039, 0.037, 0.054], [0.2, -0.004, 0.034, 0.033, 0.041], [0.232, -0.007, 0.03, 0.026, 0.03], [0.246, -0.01, 0.01, 0.01, 0.01],
  ], 0.03)
  clay.ball(head, skull.at(0.03, -0.034, 0.05), [0.024, 0.04, 0.05], 0.025, 0.2)
  clay.ball(head, skull.at(0.044, 0.034, 0.066), [0.017, 0.012, 0.03], 0.014)
  clay.ball(head, skull.at(0.046, 0.018, 0.084), 0.017, 0.01)
  clay.ball(head, skull.at(0.012, -0.034, 0.2), [0.016, 0.01, 0.028], 0.012)
  clay.carve(skull.at(0.064, 0.02, 0.088), [0.014, 0.0075, 0.0135], 0.003, 0.2)
  clay.carve(nostril, [0.009, 0.007, 0.007], 0.004, 0.6)
}

/** Horn grown in rings, one for each winter and many small ones between, darker in the grooves. */
function horns(out: Skin, form: number, count: number, at: (t: number) => [...Point, number]) {
  const clay = new Clay(), path: [...Point, number][] = []
  for (let i = 0; i <= count; i++) {
    const t = i / count, [x, y, z, r] = at(t)
    const ring = Math.max(Math.sin(t * 84 + 3 * Math.sin(t * 17)), 0) ** 0.6 * 0.09 + Math.max(0, Math.sin(t * 27)) ** 14 * -0.13
    path.push([x, y, z, r * (1 + ring * (1 - 0.7 * t))])
  }
  clay.chain(bone.head, path, 0.01)
  clay.skin(out, 0.0052, (p, n, look) => {
    let best = 1e3, t = 0
    path.forEach(([x, y, z], i) => {
      const d = Math.hypot(Math.abs(p.x) - x, p.y - y, p.z - z)
      if (d < best) [best, t] = [d, i / count]
    })
    look.color.set(0x7d6547)
    mix(look.color, 0xb39a70, smooth(0, 0.35, t) * 0.8)
    mix(look.color, 0x5c4b36, smooth(0.85, 1, t) * 0.5)
    look.color.multiplyScalar(0.88 + 0.3 * smooth(-0.5, 0.8, Math.sin(t * 84 + 3 * Math.sin(t * 17))) - 0.3 * Math.max(0, Math.sin(t * 27)) ** 14 + 0.35 * mottle(p, 70))
    look.gloss = 0.16
    void n
  }, { form })
}

function sculpt(out: Skin) {
  const clay = new Clay()
  body(clay)
  clay.skin(out, 0.0068, paint, { mirror: mirrored })
  eye(out, skull.at(0.0475, 0.021, 0.086), 0.0145, 0x5e4120, 2.6)
  ears(out, frame, { long: 0.095, wide: 0.044, up: [0.95, 0.02, -0.4], open: [0.3, -0.1, 1], back: 0xcfc6b3, inner: 0x8d7a68, rim: 0xe6dfd0, fur: 0.012 })
  hooves(out, frame, 0.056, 0x3b3026)
  // From a broad base on the brow, back over the ear, down past the jaw and forward to a tip that flares out.
  const [, top, front] = skull.at(0, 0.02, 0.015)
  horns(out, only(0), 90, (t) => {
    const a = 0.7 + t * 5.3, r = 0.118
    return [0.036 + 0.03 * t + 0.125 * t ** 1.7, top - Math.sin(0.7) * r + Math.sin(a) * r, front - Math.cos(0.7) * r + Math.cos(a) * r, 0.035 * (1 - t) ** 0.72 + 0.003]
  })
  horns(out, only(1), 26, (t) => [0.03 + 0.035 * t, top - 0.01 + 0.15 * t - 0.03 * t * t, front - 0.02 * t - 0.09 * t * t, 0.017 * (1 - t) ** 0.8 + 0.002])
}

export const sheep: Design = {
  frame, sculpt, hair: 36000,
  forms: forms([
    { name: 'bull', share: 0.34, scale: 1, shape: plain },
    { name: 'cow', share: 0.44, scale: 0.86, shape: { neck: 0.82, head: 0.94, trunk: 0.93 } },
    { name: 'calf', share: 0.22, scale: 0.58, shape: { neck: 0.78, head: 1.1, trunk: 0.88 } },
  ]),
}
